import { z } from "zod";
import { db, sqlite } from "@/DB/Client";
import { contexts, works, evidenceObjects, media } from "@/DB/Schema";
import { ctxId, metaId } from "@/Lib/Evidence/ContextIds";
import { effectiveScore } from "@/Lib/Evidence/EvidenceScore";
import { safeParseAuthors } from "@/Lib/Paper/StoredAuthors";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import type { CandidateEvidence, MetadataFallback } from "@/Types/Query";
import { extractionIssueSchema, type ExtractionIssue, type SectionKind } from "@/Types/Retrieval";
import { eq, inArray, sql } from "drizzle-orm";
import { log } from "@/Lib/Logger";
import { buildContextPrefix, stripContextPrefix } from "@/Lib/Evidence/ContextPrefix";
import { storedPdfUrl } from "@/Lib/Acquisition/StoredPdfUrl";
import { batchGetPaperSummaries } from "@/Services/Library/PaperRepository";
import { buildAbstractEvidence } from "@/Lib/Evidence/AbstractEvidence";
import { enclosingSectionKinds } from "@/Services/Library/SectionKinds";

/**
 * Stored view text carries the "Title > Section: " retrieval header that ObjectProjection prepends.
 * Readers get the passage itself; the section travels as its own field.
 */
export function displayBody(candidate: CandidateEvidence, title: string | null | undefined): string {
  const headers = [
    buildContextPrefix(title ?? undefined, candidate.caption),
    buildContextPrefix(title ?? undefined, null),
    buildContextPrefix(undefined, candidate.caption),
  ];
  for (const header of headers) {
    if (header.length > 0 && candidate.content.startsWith(header)) return candidate.content.slice(header.length);
  }
  // Headers projected before the paper's title was cleaned spell it with markup.
  return stripContextPrefix(candidate.content, title);
}

/**
 * Retrieval-ordered preview so the evidence panel fills while the reranker runs. Nothing is
 * persisted; the reranked set re-sends the same contextIds and the client drops the rest.
 */
export function streamPreliminaryEvidence(
  candidates: CandidateEvidence[],
  docMeta: Map<string, DocMeta>,
  write: SseWriter,
): void {
  const sectionKinds = enclosingSectionKinds(candidates.map((candidate) => ctxId(candidate.objectId)));
  for (const [index, candidate] of candidates.entries()) {
    const doc = docMeta.get(candidate.workId);
    const body = displayBody(candidate, doc?.title);
    write("evidence", {
      contextId: ctxId(candidate.objectId),
      rank: index + 1,
      paperId: candidate.workId,
      summary: body,
      section: candidate.caption,
      preliminary: true,
      score: candidate.rrfScore,
      rrfScore: candidate.rrfScore,
      rerankScore: null,
      strategy: candidate.strategy,
      sourceText: body,
      objectType: candidate.objectType,
      pageNum: candidate.pageNum,
      docTitle: doc?.title ?? null,
      docAuthors: safeParseAuthors(doc?.authors),
      docYear: doc?.year ?? null,
      docJournal: doc?.journal ?? null,
      docDoi: doc?.doi ?? null,
      docQuartile: doc?.quartile ?? null,
      sourceQuality: doc?.sourceQuality ?? null,
      citationCount: doc?.citationCount ?? null,
      fullTextAvailable: true,
      pdfUrl: doc != null ? storedPdfUrl(doc.id, doc.hasLocalPdf) : null,
      fulltextSource: doc?.fulltextSource ?? null,
      externalUrl: doc?.landingPageUrl ?? doc?.pdfUrl ?? (doc?.doi != null ? `https://doi.org/${doc.doi}` : null),
      media: [],
      extractionIssue: null,
      discourseMask: candidate.discourseMask ?? 0,
      ...withSectionKind(sectionKinds, ctxId(candidate.objectId)),
    });
  }
}

export interface DocMeta {
  id: string;
  title: string | null;
  authors: string | null;
  year: number | null;
  journal: string | null;
  doi: string | null;
  pdfUrl: string | null;
  landingPageUrl: string | null;
  fulltextSource: string | null;
  sourceQuality: number | null;
  citationCount: number | null;
  isRetracted: number | null;
  /** JSON-encoded string[] of search providers that returned this paper (provenance) */
  sources: string | null;
  /** article | review | preprint | ... — lets the answer model tell reviews from primary studies */
  paperType: string | null;
  abstract: string | null;
  /** JCR quartile, resolved as the paper library resolves it */
  quartile: string | null;
  hasLocalPdf: boolean;
}

export function loadDocMetadata(candidates: CandidateEvidence[]): Map<string, DocMeta> {
  const workIds = [...new Set(candidates.map((c) => c.workId))];
  if (workIds.length === 0) return new Map();

  const rows = db
    .select({
      id: works.id,
      title: works.title,
      authors: works.authors,
      year: works.year,
      journal: works.journal,
      doi: works.doi,
      pdfUrl: works.pdfUrl,
      landingPageUrl: works.landingPageUrl,
      fulltextSource: works.fulltextSource,
      sourceQuality: works.sourceQuality,
      citationCount: works.citationCount,
      isRetracted: works.isRetracted,
      sources: works.sources,
      paperType: works.paperType,
      abstract: works.abstract,
    })
    .from(works)
    .where(inArray(works.id, workIds))
    .all();
  const papers = batchGetPaperSummaries(workIds);

  return new Map(
    rows.map((r) => {
      const paper = papers.get(r.id);
      return [r.id, { ...r, quartile: paper?.quartile ?? null, hasLocalPdf: paper?.hasLocalPdf ?? false }];
    }),
  );
}

export function persistAndStreamEvidence(
  queryId: string,
  topK: CandidateEvidence[],
  docMeta: Map<string, DocMeta>,
  metadataFallbacks: MetadataFallback[],
  /** The context ids (`ctx-…`, `meta-…`) of the items the answer is given; null when the run asks for no answer (list-only). */
  readByAnswer: ReadonlySet<string> | null,
  /** The papers the question cites with @; their passages are marked on the card. */
  mentionedPapers: ReadonlySet<string>,
  write: SseWriter,
): void {
  // Whether the answer was given an item, by its context id: passages and abstracts alike (11-15, tail abstracts
  // fill the answer's budget, so not every abstract is read).
  const readOf = (contextId: string): boolean | null => (readByAnswer == null ? null : readByAnswer.has(contextId));
  // Load media info (table markdown + image paths) and extraction issues from evidence objects
  const mediaInfo = loadMediaInfo(topK);
  const issues = loadExtractionIssues(topK);
  const sectionKinds = enclosingSectionKinds(topK.map((candidate) => ctxId(candidate.objectId)));
  const objectIds = [...new Set(topK.map((candidate) => candidate.objectId))];
  const sourcePages = new Map(
    objectIds.length === 0
      ? []
      : db
          .select({ id: evidenceObjects.id, sourcePage: evidenceObjects.sourcePage })
          .from(evidenceObjects)
          .where(inArray(evidenceObjects.id, objectIds))
          .all()
          .map((row) => [row.id, row.sourcePage]),
  );

  const insertContexts = sqlite.transaction(() => {
    // Collect all context rows for batch insert
    const contextValues: Array<typeof contexts.$inferInsert> = topK.map((candidate, index) => {
      const doc = docMeta.get(candidate.workId);
      const score = Math.round(effectiveScore(candidate) * 10000);
      const body = displayBody(candidate, doc?.title);
      return {
        queryId,
        id: ctxId(candidate.objectId),
        workId: candidate.workId,
        summary: body,
        section: candidate.caption,
        score,
        sourceText: body,
        objectType: candidate.objectType,
        pageNum: sourcePages.get(candidate.objectId) ?? null,
        rank: index + 1,
        docTitle: doc?.title ?? null,
        docAuthors: doc?.authors ?? null,
        docYear: doc?.year ?? null,
        docJournal: doc?.journal ?? null,
        docDoi: doc?.doi ?? null,
        docSourceQuality: doc?.sourceQuality ?? null,
        docCitationCount: doc?.citationCount ?? null,
        docIsRetracted: doc?.isRetracted ?? null,
        fullTextAvailable: 1,
        rrfScore: candidate.rrfScore,
        rerankScore: candidate.rerankScore ?? null,
        strategy: candidate.strategy,
        extractionIssue: issues.has(candidate.objectId) ? JSON.stringify(issues.get(candidate.objectId)) : null,
        readByAnswer: readOf(ctxId(candidate.objectId)),
      };
    });

    for (const [i, fb] of metadataFallbacks.entries()) {
      contextValues.push({
        queryId,
        id: metaId(i),
        summary: fb.abstract,
        score: 0,
        sourceText: fb.abstract,
        objectType: "text",
        pageNum: null,
        rank: topK.length + i + 1,
        docTitle: fb.title,
        docAuthors: fb.authors.length > 0 ? JSON.stringify(fb.authors) : null,
        docYear: fb.year,
        docJournal: fb.journal,
        docDoi: fb.doi,
        docSourceQuality: fb.qualityTier,
        docCitationCount: null,
        docIsRetracted: null,
        fullTextAvailable: 0,
        rrfScore: null,
        rerankScore: null,
        strategy: null,
        extractionIssue: null,
        readByAnswer: readOf(metaId(i)),
      });
    }

    // Batch insert contexts: one parameter per column per row, under SQLite's 999.
    const CTX_BATCH = Math.floor(900 / Math.max(1, Object.keys(contextValues[0] ?? {}).length));
    for (let i = 0; i < contextValues.length; i += CTX_BATCH) {
      db.insert(contexts)
        .values(contextValues.slice(i, i + CTX_BATCH))
        .run();
    }

    // Collect and batch insert media entries
    const mediaValues: Array<{
      queryId: string;
      contextId: string;
      mediaIndex: number;
      mediaType: string;
      filePath: string | null;
      tableMarkdown: string | null;
      description: string | null;
      pageNum: number | null;
    }> = [];
    for (const candidate of topK) {
      const mi = mediaInfo.get(candidate.objectId);
      if (mi != null) {
        for (const [idx, m] of mi.entries()) {
          mediaValues.push({
            queryId,
            contextId: ctxId(candidate.objectId),
            mediaIndex: idx,
            mediaType: m.type,
            filePath: m.filePath,
            tableMarkdown: m.tableMarkdown,
            description: m.description,
            pageNum: sourcePages.get(candidate.objectId) ?? null,
          });
        }
      }
    }
    if (mediaValues.length > 0) {
      const MEDIA_BATCH = 100; // 8 cols × 100 = 800 params < 999
      for (let i = 0; i < mediaValues.length; i += MEDIA_BATCH) {
        db.insert(media)
          .values(mediaValues.slice(i, i + MEDIA_BATCH))
          .run();
      }
    }
  });

  // Persist to DB first — SSE needs media autoincrement IDs for URL generation
  const mediaIdMap = new Map<string, number>();
  try {
    insertContexts();
    const mediaIdRows = db
      .select({ id: media.id, contextId: media.contextId, mediaIndex: media.mediaIndex })
      .from(media)
      .where(eq(media.queryId, queryId))
      .all();
    for (const r of mediaIdRows) {
      mediaIdMap.set(`${r.contextId}:${r.mediaIndex}`, r.id);
    }
  } catch (err) {
    log.warn({ module: "EvidenceBuilder" }, `DB persistence failed: ${(err as Error).message}`);
  }

  // SSE push — evidence with media URLs
  for (const [index, candidate] of topK.entries()) {
    const doc = docMeta.get(candidate.workId);
    const mi = mediaInfo.get(candidate.objectId) ?? [];
    const cid = ctxId(candidate.objectId);
    const body = displayBody(candidate, doc?.title);

    write("evidence", {
      contextId: cid,
      rank: index + 1,
      paperId: candidate.workId,
      summary: body,
      section: candidate.caption,
      score: effectiveScore(candidate),
      rrfScore: candidate.rrfScore,
      rerankScore: candidate.rerankScore,
      strategy: candidate.strategy,
      sourceText: body,
      objectType: candidate.objectType,
      pageNum: sourcePages.get(candidate.objectId) ?? null,
      docTitle: doc?.title ?? null,
      docAuthors: safeParseAuthors(doc?.authors),
      docYear: doc?.year ?? null,
      docJournal: doc?.journal ?? null,
      docDoi: doc?.doi ?? null,
      docQuartile: doc?.quartile ?? null,
      sourceQuality: doc?.sourceQuality ?? null,
      citationCount: doc?.citationCount ?? null,
      fullTextAvailable: true,
      pdfUrl: doc != null ? storedPdfUrl(doc.id, doc.hasLocalPdf) : null,
      fulltextSource: doc?.fulltextSource ?? null,
      externalUrl: doc?.landingPageUrl ?? doc?.pdfUrl ?? (doc?.doi != null ? `https://doi.org/${doc.doi}` : null),
      media: mi.map((m, idx) => {
        const mid = mediaIdMap.get(`${cid}:${idx}`);
        return {
          mediaType: m.type,
          url: mid != null ? `/api/media/${mid}` : null,
          tableMarkdown: m.tableMarkdown,
          description: m.description,
        };
      }),
      extractionIssue: issues.get(candidate.objectId) ?? null,
      discourseMask: candidate.discourseMask ?? 0,
      ...withSectionKind(sectionKinds, cid),
      readByAnswer: readOf(cid),
      ...(mentionedPapers.has(candidate.workId) ? { mentioned: true } : {}),
    });
  }

  for (const [i, fb] of metadataFallbacks.entries()) {
    write("evidence", {
      ...buildAbstractEvidence(fb, metaId(i), topK.length + i + 1),
      readByAnswer: readOf(metaId(i)),
    });
  }
}

/** The event field only when the passage has a section kind, as older runs' events never carried one. */
function withSectionKind(kinds: ReadonlyMap<string, SectionKind>, contextId: string): { sectionKind?: SectionKind } {
  const kind = kinds.get(contextId);
  return kind != null ? { sectionKind: kind } : {};
}

// ─── Media info loader ───

interface MediaEntry {
  type: string; // "table" | "image" | "chart"
  filePath: string | null;
  tableMarkdown: string | null;
  description: string | null;
}

/** Extraction problems recorded on evidence objects (unverified table structure, unmapped glyphs). */
export function loadExtractionIssues(candidates: CandidateEvidence[]): Map<string, ExtractionIssue> {
  const objectIds = [...new Set(candidates.map((c) => c.objectId))];
  if (objectIds.length === 0) return new Map();
  const rows = db
    .select({
      id: evidenceObjects.id,
      issue: sql<string | null>`json_extract(${evidenceObjects.rawPayload}, '$.extractionIssue')`,
    })
    .from(evidenceObjects)
    .where(inArray(evidenceObjects.id, objectIds))
    .all();
  const result = new Map<string, ExtractionIssue>();
  for (const row of rows) {
    if (row.issue == null) continue;
    const parsed = extractionIssueSchema.safeParse(JSON.parse(row.issue));
    if (parsed.success) result.set(row.id, parsed.data);
    else log.warn({ module: "EvidenceBuilder" }, `Invalid extraction issue on ${row.id}: ${parsed.error.message}`);
  }
  return result;
}

const rawPayloadMediaSchema = z
  .object({
    content: z.string().optional(),
    imagePath: z.string().nullish(),
  })
  .passthrough();

/** Load rawPayload from evidence_objects to extract imagePath and table content for each candidate */
function loadMediaInfo(candidates: CandidateEvidence[]): Map<string, MediaEntry[]> {
  const result = new Map<string, MediaEntry[]>();
  const objectIds = [...new Set(candidates.map((c) => c.objectId))];
  if (objectIds.length === 0) return result;

  const rows = db
    .select({
      id: evidenceObjects.id,
      objectType: evidenceObjects.objectType,
      rawPayload: evidenceObjects.rawPayload,
      caption: evidenceObjects.caption,
    })
    .from(evidenceObjects)
    .where(inArray(evidenceObjects.id, objectIds))
    .all();

  for (const row of rows) {
    if (row.rawPayload == null) continue;
    const entries: MediaEntry[] = [];
    let json: unknown;
    try {
      json = JSON.parse(row.rawPayload);
    } catch (err) {
      log.warn({ module: "EvidenceBuilder" }, `Malformed raw payload on ${row.id}: ${(err as Error).message}`);
      continue;
    }
    const parsed = rawPayloadMediaSchema.safeParse(json);
    if (!parsed.success) {
      log.warn({ module: "EvidenceBuilder" }, `Unexpected raw payload on ${row.id}: ${parsed.error.message}`);
      continue;
    }
    const payload = parsed.data;

    if (row.objectType === "table" && payload.content != null && payload.content.length > 0) {
      entries.push({
        type: "table",
        filePath: null,
        tableMarkdown: payload.content, // raw HTML or markdown — frontend decides how to render
        description: row.caption,
      });
    }

    if (["image", "chart", "table"].includes(row.objectType) && payload.imagePath != null) {
      entries.push({
        type: row.objectType === "table" ? "image" : row.objectType,
        filePath: payload.imagePath,
        tableMarkdown: null,
        description:
          row.objectType === "table" ? `Source table${row.caption != null ? `: ${row.caption}` : ""}` : row.caption,
      });
    }

    if (entries.length > 0) result.set(row.id, entries);
  }

  return result;
}
