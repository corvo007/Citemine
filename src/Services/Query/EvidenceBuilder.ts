import { z } from "zod";
import { db, sqlite } from "@/DB/Client";
import { contexts, works, evidenceObjects, media } from "@/DB/Schema";
import { ctxId, metaId, effectiveScore, summarize, safeParseAuthors } from "@/Lib/Evidence";
import type { SseWriter } from "@/Lib/SSE";
import type { CandidateEvidence, MetadataFallback } from "@/Types/Query";
import { inArray } from "drizzle-orm";

export interface DocMeta {
  title: string | null;
  authors: string | null;
  year: number | null;
  journal: string | null;
  doi: string | null;
  sourceQuality: number | null;
  citationCount: number | null;
  isRetracted: number | null;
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
      sourceQuality: works.sourceQuality,
      citationCount: works.citationCount,
      isRetracted: works.isRetracted,
    })
    .from(works)
    .where(inArray(works.id, workIds))
    .all();

  return new Map(
    rows.map((r) => [
      r.id,
      {
        title: r.title,
        authors: r.authors,
        year: r.year,
        journal: r.journal,
        doi: r.doi,
        sourceQuality: r.sourceQuality,
        citationCount: r.citationCount,
        isRetracted: r.isRetracted,
      },
    ]),
  );
}

export function persistAndStreamEvidence(
  queryId: string,
  topK: CandidateEvidence[],
  docMeta: Map<string, DocMeta>,
  metadataFallbacks: MetadataFallback[],
  write: SseWriter,
): void {
  // Load media info (table markdown + image paths) from evidence objects
  const mediaInfo = loadMediaInfo(topK);

  const insertContexts = sqlite.transaction(() => {
    for (const [rank, candidate] of topK.entries()) {
      const doc = docMeta.get(candidate.workId);
      const score = Math.round(effectiveScore(candidate) * 10000);

      db.insert(contexts)
        .values({
          queryId,
          id: ctxId(candidate.objectId),
          summary: summarize(candidate.content),
          score,
          sourceText: candidate.content,
          objectType: candidate.objectType,
          rank,
          docTitle: doc?.title ?? null,
          docAuthors: doc?.authors ?? null,
          docYear: doc?.year ?? null,
          docJournal: doc?.journal ?? null,
          docDoi: doc?.doi ?? null,
          docSourceQuality: doc?.sourceQuality ?? null,
          docCitationCount: doc?.citationCount ?? null,
          docIsRetracted: doc?.isRetracted ?? null,
          fullTextAvailable: 1,
        })
        .run();

      // Persist media entries (tables + images)
      const mi = mediaInfo.get(candidate.objectId);
      if (mi != null) {
        for (const [idx, m] of mi.entries()) {
          db.insert(media)
            .values({
              queryId,
              contextId: ctxId(candidate.objectId),
              mediaIndex: idx,
              mediaType: m.type,
              filePath: m.filePath,
              tableMarkdown: m.tableMarkdown,
              description: m.description,
              pageNum: candidate.pageNum,
            })
            .run();
        }
      }
    }

    for (const [i, fb] of metadataFallbacks.entries()) {
      db.insert(contexts)
        .values({
          queryId,
          id: metaId(i),
          summary: summarize(fb.abstract),
          score: 0,
          sourceText: fb.abstract,
          objectType: "text",
          rank: topK.length + i,
          docTitle: fb.title,
          docAuthors: fb.authors.length > 0 ? JSON.stringify(fb.authors) : null,
          docYear: fb.year,
          docJournal: fb.journal,
          docDoi: fb.doi,
          docSourceQuality: fb.qualityTier,
          docCitationCount: null,
          docIsRetracted: null,
          fullTextAvailable: 0,
        })
        .run();
    }
  });

  insertContexts();

  // SSE push after persistence
  for (const candidate of topK) {
    const doc = docMeta.get(candidate.workId);
    const mi = mediaInfo.get(candidate.objectId) ?? [];

    write("evidence", {
      contextId: ctxId(candidate.objectId),
      summary: summarize(candidate.content),
      score: effectiveScore(candidate),
      sourceText: candidate.content,
      objectType: candidate.objectType,
      docTitle: doc?.title ?? null,
      docAuthors: safeParseAuthors(doc?.authors),
      docYear: doc?.year ?? null,
      fullTextAvailable: true,
      media: mi.map((m) => ({
        mediaType: m.type,
        filePath: m.filePath,
        tableMarkdown: m.tableMarkdown,
        description: m.description,
      })),
    });
  }

  for (const [i, fb] of metadataFallbacks.entries()) {
    write("evidence", {
      contextId: metaId(i),
      summary: `[Abstract only] ${summarize(fb.abstract)}`,
      score: 0,
      sourceText: fb.abstract,
      objectType: "text",
      docTitle: fb.title,
      docAuthors: fb.authors.length > 0 ? fb.authors : null,
      docYear: fb.year,
      fullTextAvailable: false,
      media: [],
    });
  }
}

// ─── Media info loader ───

interface MediaEntry {
  type: string; // "table" | "image" | "chart"
  filePath: string | null;
  tableMarkdown: string | null;
  description: string | null;
}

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

    try {
      const rawPayloadSchema = z
        .object({
          content: z.string().optional(),
          imagePath: z.string().optional(),
        })
        .passthrough();
      const payload = rawPayloadSchema.parse(JSON.parse(row.rawPayload));

      if (row.objectType === "table" && payload.content != null && payload.content.length > 0) {
        entries.push({
          type: "table",
          filePath: null,
          tableMarkdown: payload.content, // raw HTML or markdown — frontend decides how to render
          description: row.caption,
        });
      }

      if ((row.objectType === "image" || row.objectType === "chart") && payload.imagePath != null) {
        entries.push({
          type: row.objectType,
          filePath: payload.imagePath,
          tableMarkdown: null,
          description: row.caption,
        });
      }
    } catch {
      // malformed JSON, skip
    }

    if (entries.length > 0) result.set(row.id, entries);
  }

  return result;
}
