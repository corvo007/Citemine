import { db } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews } from "@/DB/Schema";
import { and, eq, ne } from "drizzle-orm";
import { existsSync } from "node:fs";
import { z } from "zod";
import { parsePdf } from "@/Services/Ingestion/OCR";
import { contentPath, fromStoredLocation, getOcrCache, setOcrCache } from "@/Services/Ingestion/ContentStore";
import { insertProjectedObjects } from "@/Services/Ingestion/IngestionWriter";
import { batchEmbedChunk, cleanupLanceDbForWorks } from "@/Services/Ingestion/EmbeddingWriter";
import {
  markWorksEmbedded,
  setWorkEmbeddingStatus,
  type WorkEmbeddingStatus,
} from "@/Services/Ingestion/IngestionRepository";
import type { EmbedRun } from "@/Services/Ingestion/EmbedFlusher";
import { fullTextContentHash, fullTextRegions } from "@/Services/Ingestion/Ingestion";
import { demoteToAbstractOnly } from "@/Services/Ingestion/MetadataOnly";
import {
  fetchCacheKey,
  readFetchCache,
  writeFetchCache,
  type FetchCacheOptions,
} from "@/Services/Ingestion/ReextractionCache";
import { tryExtractFullText } from "@/Providers/FullText/FullTextExtractor";
import { projectRegions } from "@/Lib/FullText/ObjectProjection";
import { assessBodyPresence, isPaywallPreview } from "@/Lib/FullText/BodyPresence";
import { diffExtraction, type ExtractedContent, type ExtractionDiff } from "@/Lib/FullText/ExtractionDiff";
import { getSettings } from "@/Services/Settings";
import { NotFoundError } from "@/Lib/Errors/ApiError";
import { log } from "@/Lib/Logger";
import { contentRegionSchema, normalizedPaperSchema, ZERO_BBOX, type ContentRegion } from "@/Types/Retrieval";

/**
 * Re-extract an indexed work with the current pipeline and replace its evidence in place: the works
 * row, library tags and metadata stay; evidence objects, retrieval views and vectors are rebuilt.
 * PDF works are re-parsed from the stored file. Structured full-text works (html_api) are fetched
 * again through the extractor first ingestion uses, so today's routing and parsers apply.
 * Dev entry point (scripts/reextract-works.ts); not wired into routes or MCP.
 */

export interface ReextractOptions {
  /** Extract and diff, but leave the database untouched. */
  dryRun: boolean;
  /**
   * Structured full text only: when the re-fetch yields no full text and the stored text fails
   * today's body gate, turn the work into an abstract-only record. Without it: would_demote.
   */
  demote?: boolean;
  /** Structured full text: reuse fetches stored by an earlier run instead of fetching again. */
  cache?: FetchCacheOptions;
  /** Hand new embeddings to a shared embed run, as the ingestion pipeline does, instead of per work. */
  embedRun?: EmbedRun;
  /** Awaited right before a network fetch (not on cache hits); the caller uses it to space requests. */
  pace?: () => Promise<void>;
  signal?: AbortSignal;
  onStatus?: (message: string) => void;
}

export interface ReextractResult {
  workId: string;
  title: string | null;
  status: "updated" | "dry_run" | "skipped" | "demoted" | "would_demote";
  reason?: string;
  /** Structured full text: host the replacement text came from. */
  source?: string;
  diff?: ExtractionDiff;
  timings: Record<string, number>;
}

type WorkRow = typeof works.$inferSelect;
type Base = Pick<ReextractResult, "workId" | "title" | "timings">;

interface StoredObject extends ExtractedContent {
  caption: string | null;
  pageNum: number | null;
  /** Has a lexical view, i.e. projection kept it as evidence rather than as a non-evidence block. */
  indexed: boolean;
}

/** Provenance of re-fetched structured text. */
interface FetchedSource {
  contentHash: string;
  sourceUrl: string;
  host: string;
  durationMs: number;
}

const rawPayloadSchema = z.object({ content: z.string() }).passthrough();

function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : url;
}

/** Everything a structured re-fetch reads; a change to any of it invalidates a cached fetch. */
function fetchInputs(row: WorkRow, minWords: number): unknown {
  const { onlineSearch } = getSettings();
  const { fileLocation, doi, pmcid, pmid, arxivId, landingPageUrl, publisherDomain, pdfUrl } = row;
  const { title, year, journal, abstract, citationCount, isRetracted } = row;
  return {
    work: { fileLocation, doi, pmcid, pmid, arxivId, landingPageUrl, publisherDomain, pdfUrl },
    metadata: { title, year, journal, abstract, citationCount, isRetracted },
    minWords,
    fullText: onlineSearch.fullText,
    providers: onlineSearch.fullTextProviders,
  };
}

export async function reextractWork(workId: string, opts: ReextractOptions): Promise<ReextractResult> {
  const timings: Record<string, number> = {};
  const row = db.select().from(works).where(eq(works.id, workId)).get();
  if (row == null) throw new NotFoundError(`Work not found: ${workId}`);
  const base: Base = { workId, title: row.title, timings };
  const settings = getSettings();
  const minWords = settings.retrieval.minArticleWords;
  const stored = storedObjects(workId);

  let regions: ContentRegion[];
  let fetched: FetchedSource | null = null;
  let t = Date.now();
  if (row.fulltextSource === "pdf_ocr") {
    if (row.contentHash == null) return { ...base, status: "skipped", reason: "no content hash" };
    const pdfPath = existsSync(contentPath(row.contentHash))
      ? contentPath(row.contentHash)
      : (fromStoredLocation(row.fileLocation) ?? row.fileLocation);
    if (!existsSync(pdfPath)) return { ...base, status: "skipped", reason: `PDF missing: ${pdfPath}` };
    // Cache-first: a version bump already invalidates stale caches
    const cached = getOcrCache(row.contentHash);
    regions =
      cached ??
      setOcrCache(row.contentHash, await parsePdf(pdfPath, (notice) => opts.onStatus?.(notice.message), opts.signal));
    timings["ocr"] = Date.now() - t;
  } else if (row.fulltextSource === "html_api") {
    const key = opts.cache != null ? fetchCacheKey(opts.cache.version, fetchInputs(row, minWords)) : "";
    const cached = opts.cache != null ? readFetchCache(opts.cache, workId, key) : null;
    if (cached != null) {
      regions = cached.regions;
      fetched = {
        contentHash: cached.contentHash,
        sourceUrl: cached.sourceUrl,
        host: hostOf(cached.sourceUrl),
        durationMs: cached.durationMs,
      };
    } else {
      await opts.pace?.();
      opts.signal?.throwIfAborted();
      t = Date.now();
      const content = await refetchFullText(row, minWords, opts.signal);
      timings["fetch"] = Date.now() - t;
      if (content == null) return judgeStoredText(row, stored, minWords, opts, base);
      regions = fullTextRegions(content);
      const sourceUrl = content.sourceUrl;
      const contentHash = fullTextContentHash(content);
      fetched = { contentHash, sourceUrl, host: hostOf(sourceUrl), durationMs: timings["fetch"] };
      if (opts.cache != null) {
        const entry = { key, fetchedAt: Date.now(), durationMs: fetched.durationMs, sourceUrl, contentHash, regions };
        writeFetchCache(opts.cache, workId, entry);
      }
    }
  } else {
    return { ...base, status: "skipped", reason: `fulltext_source is ${row.fulltextSource ?? "empty"}` };
  }

  const assessment = assessBodyPresence(regions, minWords, row.abstract ?? undefined);
  if (!assessment.bodyPresent) {
    return { ...base, status: "skipped", reason: `body not present after re-extraction (${assessment.reason})` };
  }
  if (settings.retrieval.skipImages) {
    for (const r of regions) r.imagePath = null;
  }
  const projected = projectRegions(regions, row.title ?? undefined, row.fulltextSource);
  if (projected.length === 0) return { ...base, status: "skipped", reason: "re-extraction produced zero regions" };

  const after: ExtractedContent[] = projected.map((p) => ({
    objectType: p.objectType,
    content: rawPayloadSchema.parse(JSON.parse(p.rawPayload)).content,
  }));
  const diff = diffExtraction(stored, after);
  const source = fetched?.host;
  if (opts.dryRun) return { ...base, status: "dry_run", source, diff };

  // Mark "reextracting" before deleting old vectors: a crash anywhere from here until the new
  // vectors land leaves the work in "reextracting" (not "pending"), so startup upkeep repairs its
  // missing vectors instead of deleting the work and its PDF.
  t = Date.now();
  const priorStatus: WorkEmbeddingStatus =
    row.embeddingStatus === "pending" ||
    row.embeddingStatus === "reextracting" ||
    row.embeddingStatus === "not_required"
      ? row.embeddingStatus
      : "ready";
  setWorkEmbeddingStatus(workId, "reextracting");
  const vectors = await cleanupLanceDbForWorks([workId]);
  if (!vectors.ok) {
    setWorkEmbeddingStatus(workId, priorStatus);
    throw vectors.error;
  }
  const sourceUpdate = fetched == null ? {} : structuredSourceUpdate(workId, fetched);
  const pending = db.transaction((tx) => {
    tx.delete(retrievalViews).where(eq(retrievalViews.workId, workId)).run();
    tx.delete(evidenceObjects).where(eq(evidenceObjects.workId, workId)).run();
    tx.update(works)
      .set({ embeddingStatus: "reextracting", discourseStatus: "pending", ...sourceUpdate })
      .where(eq(works.id, workId))
      .run();
    return insertProjectedObjects(tx, workId, row.sourceMode, projected);
  });
  timings["sqlite"] = Date.now() - t;

  t = Date.now();
  if (opts.embedRun != null) {
    await opts.embedRun.enqueue(workId, pending, opts.signal);
  } else {
    if (pending.length > 0) await batchEmbedChunk(pending, undefined, opts.signal);
    markWorksEmbedded([workId]);
  }
  timings["embed"] = Date.now() - t;

  log.info(
    { module: "Reextraction" },
    `${workId}: ${stored.length} → ${after.length} objects, ${pending.length} embeddings, ` +
      `unchanged ${(diff.unchangedShare * 100).toFixed(0)}%${source != null ? `, via ${source}` : ""}`,
  );
  return { ...base, status: "updated", source, diff };
}

function storedObjects(workId: string): StoredObject[] {
  const indexed = new Set(
    db
      .select({ objectId: retrievalViews.objectId })
      .from(retrievalViews)
      .where(and(eq(retrievalViews.workId, workId), eq(retrievalViews.viewType, "lexical_text")))
      .all()
      .map((v) => v.objectId),
  );
  return db
    .select({
      id: evidenceObjects.id,
      objectType: evidenceObjects.objectType,
      rawPayload: evidenceObjects.rawPayload,
      caption: evidenceObjects.caption,
      pageNum: evidenceObjects.pageNum,
    })
    .from(evidenceObjects)
    .where(eq(evidenceObjects.workId, workId))
    .all()
    .map((o) => ({
      objectType: o.objectType,
      content: o.rawPayload == null ? "" : rawPayloadSchema.parse(JSON.parse(o.rawPayload)).content,
      caption: o.caption,
      pageNum: o.pageNum,
      indexed: indexed.has(o.id),
    }));
}

/** Fetch a structured work again through the extractor first ingestion uses. */
async function refetchFullText(row: WorkRow, minWords: number, signal?: AbortSignal) {
  const { onlineSearch } = getSettings();
  const paper = normalizedPaperSchema.parse({
    doi: row.doi,
    title: row.title ?? "",
    authors: [], // not read by full-text extraction
    year: row.year,
    citationCount: row.citationCount,
    isRetracted: row.isRetracted === 1,
    pdfUrl: row.pdfUrl,
    landingPageUrl: row.landingPageUrl,
    publisherDomain: row.publisherDomain,
    journal: row.journal,
    abstract: row.abstract,
    pmid: row.pmid,
    pmcid: row.pmcid,
    arxivId: row.arxivId,
  });
  return tryExtractFullText(paper, onlineSearch.fullText, onlineSearch.fullTextProviders, minWords, undefined, signal);
}

/**
 * The re-fetch found no full text. A transient failure must not touch the work, so judge the indexed
 * text already stored: if it passes today's body gate and is no paywall preview, keep it; otherwise
 * (a paywalled page that showed only the abstract and notes) demote the work to abstract-only, or
 * report would_demote without --demote.
 */
async function judgeStoredText(
  row: WorkRow,
  stored: StoredObject[],
  minWords: number,
  opts: ReextractOptions,
  base: Base,
): Promise<ReextractResult> {
  const regions = stored
    .filter((o) => o.objectType === "text" && o.indexed)
    .map((o) =>
      contentRegionSchema.parse({
        type: "text",
        pageNum: o.pageNum ?? 0,
        sourcePage: null,
        content: o.content,
        caption: o.caption,
        imagePath: null,
        bbox: ZERO_BBOX,
        layoutLabel: "Text",
        lines: [],
      }),
    );
  const judged = assessBodyPresence(regions, minWords, row.abstract ?? undefined);
  const preview = isPaywallPreview(regions, minWords);
  if (judged.bodyPresent && !preview) {
    return {
      ...base,
      status: "skipped",
      reason: `re-fetch returned no full text; stored text passes the body gate (${judged.bodyWords} words)`,
    };
  }
  const reason = preview
    ? "re-fetch returned no full text; stored text is a paywall preview"
    : `re-fetch returned no full text; stored text fails the body gate (${judged.bodyWords} < ${minWords} words)`;
  if (opts.dryRun || opts.demote !== true) return { ...base, status: "would_demote", reason };
  const vectors = await cleanupLanceDbForWorks([row.id]);
  if (!vectors.ok) throw vectors.error;
  demoteToAbstractOnly(row.id, judged);
  log.info({ module: "Reextraction" }, `${row.id}: demoted to abstract-only (${reason})`);
  return { ...base, status: "demoted", reason };
}

/** New provenance for re-fetched structured text; keeps the old content hash if another work owns it. */
function structuredSourceUpdate(workId: string, fetched: FetchedSource): Partial<typeof works.$inferInsert> {
  const owner = db
    .select({ id: works.id })
    .from(works)
    .where(and(eq(works.contentHash, fetched.contentHash), ne(works.id, workId)))
    .get();
  if (owner != null) {
    log.warn({ module: "Reextraction" }, `${workId}: new content hash belongs to ${owner.id}; keeping the old hash`);
  }
  return {
    fileLocation: fetched.sourceUrl,
    acquisitionTrace: JSON.stringify([
      { provider: `fulltext:${fetched.host}`, success: true, durationMs: fetched.durationMs },
    ]),
    ...(owner == null ? { contentHash: fetched.contentHash } : {}),
  };
}
