import { db } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews, libraryWorks } from "@/DB/Schema";
import { parsePdf } from "@/Services/Ingestion/OCR";
import { projectRegions } from "@/Lib/FullText/ObjectProjection";
import { detectLanguageFromChunks, eastAsianLanguage } from "@/Lib/Query/LanguageDetect";
import { InternalError } from "@/Lib/Errors/ApiError";
import type { ProgressLine } from "@/Types/Progress";
import type { ContentRegion, IngestionInput, IngestionMetadata, IngestCoreResult, SourceMode } from "@/Types/Retrieval";
import type { ExtractedFullText } from "@/Providers/FullText/Types";
import { convertToContentRegions } from "@/Providers/FullText/Types";
import { markdownToRegions } from "@/Providers/OCR/MarkdownToRegions";

import {
  computeFileHash,
  ensureContentAddressed,
  getOcrCache,
  setOcrCache,
  removeContentFiles,
} from "@/Services/Ingestion/ContentStore";
import { log } from "@/Lib/Logger";
import { getSettings } from "@/Services/Settings";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID } from "@/Lib/Pipeline/Tracer";
import { enrichMissingWorkMetadata, findWorkByDoi } from "@/Services/Ingestion/IngestionRepository";
import { computeTitleFingerprint } from "@/Lib/Paper/WorkIdentity";
import { assessBodyPresence, labelledAbstract } from "@/Lib/FullText/BodyPresence";
import { ingestionWorkId, retainAbstractOnly } from "@/Services/Ingestion/MetadataOnly";
import { writeProjectedToSqlite } from "@/Services/Ingestion/IngestionWriter";
import { resolveLocalMetadata } from "@/Services/Ingestion/LocalMetadata";
import { resolveDataDir } from "@/Lib/Paths";
import { requestDiscourseLabelling } from "@/Services/Discourse/DiscourseTagger";

export type { PendingEmbedding, IngestCoreResult } from "@/Types/Retrieval";
import { eq, and, ne } from "drizzle-orm";
import { createHash } from "node:crypto";
import { unlinkSync, rmSync, existsSync } from "node:fs";
import { basename, join } from "node:path";

interface ActiveHashEntry {
  workId: string;
  pendingLibraries: Set<string>;
  waiters: number;
  done: Promise<void>;
}

/** Guard concurrent processing of identical content (same PDF via different search results).
 * Stores workId + pending library tags + active waiter count so a cancelled/failed leader
 * leaves the canonical file intact for a waiting caller to take over (ING1-05). */
const activeHashes = new Map<string, ActiveHashEntry>();

/**
 * Core ingestion: hash → OCR → project → SQLite. No embedding.
 * Returns pending embedding candidates for external batching.
 */
export async function ingestPaperCore(
  input: IngestionInput,
  onDegradation: ((notice: ProgressLine) => void) | undefined,
  /** The library the paper is tagged with; there is no current library to fall back on. */
  libraryId: string,
  signal?: AbortSignal,
  traceOpts?: { tracer?: Tracer; tid?: number },
): Promise<IngestCoreResult> {
  const { pdfPath, sourceMode } = input;
  let metadata = input.metadata;
  let workId = ingestionWorkId(input);
  const timings: Record<string, number> = {};
  const libId = libraryId;
  const _t = traceOpts?.tracer;
  const _tid = traceOpts?.tid ?? 0;

  // 1. Content hash + content-addressed storage
  let t = Date.now();
  const contentHash = await computeFileHash(pdfPath);
  const canonicalPath = ensureContentAddressed(pdfPath, contentHash);
  const hashKey = contentHash;

  while (true) {
    signal?.throwIfAborted();
    // contentHash dedup intentionally does NOT exclude orphans (works with no library_works rows).
    const byHash = db.select().from(works).where(eq(works.contentHash, contentHash)).get();
    const doiMatch = byHash == null ? resolveDoiCollision(metadata?.doi) : undefined;
    if (doiMatch?.adoptWorkId != null) workId = doiMatch.adoptWorkId;
    const existing = byHash ?? doiMatch?.reuse;
    if (existing !== undefined) {
      const reused = reuseIndexedWork(
        existing,
        { workId, libId, metadata, contentHash, timings, traceOpts },
        canonicalPath,
      );
      if (!activeHashes.has(contentHash)) discardUnkeptContent(contentHash);
      return reused;
    }

    const active = activeHashes.get(hashKey);
    if (active != null) {
      const awaited = await waitForConcurrentHash(active, {
        workId,
        libId,
        contentHash,
        timings,
        source: canonicalPath,
        signal,
        traceOpts,
      });
      if (awaited != null) return awaited;
      if (!existsSync(canonicalPath)) throw new InternalError("Concurrent ingestion failed");
      log.debug({ module: "Ingestion" }, `Taking over after concurrent ingestion stopped: ${canonicalPath}`);
      continue;
    }

    const completion = Promise.withResolvers<void>();
    const entry: ActiveHashEntry = { workId, pendingLibraries: new Set(), waiters: 0, done: completion.promise };
    activeHashes.set(hashKey, entry);
    timings["hash"] = Date.now() - t;

    try {
      // 2. OCR parse (cache-first)
      t = Date.now();
      const cachedRegions = getOcrCache(contentHash);
      let regions;
      if (cachedRegions != null) {
        regions = cachedRegions;
        _t?.event("ocr_cache_hit", {
          pid: PID.INGESTION,
          tid: _tid,
          attrs: { contentHash: contentHash.slice(0, 12), regionCount: cachedRegions.length },
        });
        log.debug(
          { module: "Ingestion" },
          `OCR cache hit: ${contentHash.slice(0, 12)} (${cachedRegions.length} regions)`,
        );
      } else {
        regions = await parsePdf(
          canonicalPath,
          onDegradation,
          signal,
          traceOpts != null ? { tracer: traceOpts.tracer, pid: PID.INGESTION, tid: _tid } : undefined,
        );
        regions = setOcrCache(contentHash, regions);
        log.debug({ module: "Ingestion" }, `OCR cached: ${contentHash.slice(0, 12)} (${regions.length} regions)`);
      }
      timings["ocr"] = Date.now() - t;

      // 2b. Local uploads carry no bibliographic metadata: recover it from the printed DOI or title.
      if (sourceMode === "local" && metadata?.doi == null && metadata?.title == null) {
        t = Date.now();
        const resolved = await resolveLocalMetadata(regions, canonicalPath, signal);
        timings["metadata"] = Date.now() - t;
        if (resolved != null) {
          metadata = { ...resolved, ...metadata };
          const resolvedDoi = resolveDoiCollision(resolved.doi);
          if (resolvedDoi?.reuse !== undefined) {
            entry.workId = resolvedDoi.reuse.id;
            flushPendingLibraries(entry, resolvedDoi.reuse.id);
            return reuseIndexedWork(
              resolvedDoi.reuse,
              { workId, libId, metadata, contentHash, timings, traceOpts },
              canonicalPath,
            );
          }
          workId = resolvedDoi?.adoptWorkId ?? ingestionWorkId({ ...input, metadata });
          entry.workId = workId;
        }
      }

      const assessment = assessBodyPresence(regions, getSettings().retrieval.minArticleWords, metadata?.abstract);
      if (!assessment.bodyPresent) {
        log.warn({ module: "Ingestion" }, `abstract-only: ${workId} (${assessment.reason})`);
        const result = retainAbstractOnly(
          { ...input, metadata, workId, pdfPath: canonicalPath },
          libId,
          contentHash,
          assessment,
          timings,
        );
        entry.workId = result.workId;
        flushPendingLibraries(entry, result.workId);
        return result;
      }

      if (getSettings().retrieval.skipImages) {
        for (const r of regions) r.imagePath = null;
      }

      // 3. Object projection + SQLite writes
      t = Date.now();
      const projected = projectRegions(regions, metadata?.title, "pdf_ocr");

      if (projected.length === 0) {
        _t?.event("zero_regions", { pid: PID.INGESTION, tid: _tid, attrs: { workId, pdfPath } });
        throw new InternalError(`OCR produced zero usable regions for ${pdfPath}`);
      }

      const textChunks = regions.filter((r) => r.type === "text").map((r) => r.content);
      const language = resolveLanguage(metadata?.language, textChunks);

      // Re-check DOI right before synchronous SQLite transaction (another hash may have committed this DOI during OCR).
      const preWriteDoi = resolveDoiCollision(metadata?.doi);
      if (preWriteDoi?.reuse !== undefined) {
        return reuseWithPendingLibraries(
          entry,
          preWriteDoi.reuse,
          { workId, libId, metadata, contentHash, timings, traceOpts },
          canonicalPath,
        );
      }
      if (preWriteDoi?.adoptWorkId != null) {
        workId = preWriteDoi.adoptWorkId;
        entry.workId = workId;
      }

      const written = commitWorkOrReuseDoi(
        entry,
        projected,
        buildWorkRow({
          id: workId,
          fileLocation: canonicalPath,
          sourceMode,
          contentHash,
          metadata,
          title: metadata?.title ?? null,
          pdfUrl: metadata?.pdfUrl ?? null,
          titleFingerprint: computeTitleFingerprint(metadata?.title, metadata?.authors),
          abstract: metadata?.abstract ?? labelledAbstract(regions),
          language,
        }),
        { workId, libId, metadata, contentHash, timings, traceOpts },
        canonicalPath,
      );
      if (written.reused != null) return written.reused;
      timings["sqlite"] = Date.now() - t;

      return {
        workId,
        isDuplicate: false,
        contentHash,
        objectCount: projected.length,
        pendingEmbeddings: written.pendingEmbeddings,
        timings,
        title: metadata?.title,
      };
    } finally {
      activeHashes.delete(hashKey);
      // Keep canonical file if waiting callers are ready to take over after a cancellation/failure.
      if (entry.waiters === 0) discardUnkeptContent(contentHash);
      completion.resolve();
    }
  }
}

/** Content identity for structured full text, shared by first ingestion and re-extraction. */
export function fullTextContentHash(content: ExtractedFullText): string {
  const hashInput = content.markdown ?? content.abstract + content.sections.map((s) => s.text).join("");
  return createHash("sha256").update(hashInput).digest("hex");
}

/**
 * Regions for structured full text, shared by first ingestion and re-extraction.
 * API/XML routes always set `markdown`, which holds no figure entries, so `content.figures` is not
 * projected: no image objects, no image URLs, nothing saved under data/media. Intentional for now
 * (2026-10-23): figure images are not extracted or saved until multimodal retrieval is planned.
 * Figure captions and table captions/footnotes are indexed as text instead: the parsers write them
 * into `markdown` (JATS body and floats-group, Elsevier ce:floats). Works ingested before that change
 * keep their old text until re-extracted with scripts/reextract-works.ts.
 * See docs/reports/2026-10-23-fulltext-path-audit.md.
 */
export function fullTextRegions(content: ExtractedFullText): ContentRegion[] {
  return content.markdown != null && content.markdown.length > 0
    ? markdownToRegions(content.markdown, new Map())
    : convertToContentRegions(content);
}

/**
 * Core ingestion from pre-extracted full text (no PDF/OCR needed).
 * Converts ExtractedFullText → ContentRegion[] → project → SQLite.
 * Returns pending embedding candidates for external batching.
 */
export async function ingestFromFullText(
  input: {
    workId: string;
    content: ExtractedFullText;
    sourceMode: SourceMode;
    metadata?: IngestionMetadata & { sourceUrl?: string };
  },
  libraryId: string,
  traceOpts?: { tracer?: Tracer; tid?: number },
  signal?: AbortSignal,
): Promise<IngestCoreResult> {
  const { content, sourceMode, metadata } = input;
  let workId = ingestionWorkId({ ...input, pdfPath: content.sourceUrl });
  const timings: Record<string, number> = {};
  const libId = libraryId;
  const fingerprint = computeTitleFingerprint(metadata?.title, metadata?.authors);
  const _t = traceOpts?.tracer;
  const _tid = traceOpts?.tid ?? 0;

  let t = Date.now();
  const contentHash = fullTextContentHash(content);
  const hashKey = contentHash;

  while (true) {
    signal?.throwIfAborted();
    const byHash = db.select().from(works).where(eq(works.contentHash, contentHash)).get();
    const doiMatch = byHash == null ? resolveDoiCollision(metadata?.doi) : undefined;
    if (doiMatch?.adoptWorkId != null) workId = doiMatch.adoptWorkId;
    const existing = byHash ?? doiMatch?.reuse;
    if (existing !== undefined) {
      return reuseIndexedWork(existing, { workId, libId, metadata, contentHash, timings, traceOpts }, "fulltext");
    }

    const active = activeHashes.get(hashKey);
    if (active != null) {
      const awaited = await waitForConcurrentHash(active, {
        workId,
        libId,
        contentHash,
        timings,
        source: workId,
        signal,
        traceOpts,
      });
      if (awaited != null) return awaited;
      continue;
    }

    const completion = Promise.withResolvers<void>();
    const entry: ActiveHashEntry = { workId, pendingLibraries: new Set(), waiters: 0, done: completion.promise };
    activeHashes.set(hashKey, entry);
    timings["hash"] = Date.now() - t;

    try {
      t = Date.now();
      const regions = fullTextRegions(content);
      const assessment = assessBodyPresence(
        regions,
        getSettings().retrieval.minArticleWords,
        metadata?.abstract ?? content.abstract,
      );
      if (!assessment.bodyPresent) {
        log.warn({ module: "Ingestion" }, `abstract-only: ${workId} (${assessment.reason})`);
        const result = retainAbstractOnly(
          { ...input, workId, pdfPath: content.sourceUrl },
          libId,
          contentHash,
          assessment,
          timings,
        );
        entry.workId = result.workId;
        flushPendingLibraries(entry, result.workId);
        return result;
      }
      const projected = projectRegions(regions, metadata?.title ?? content.title, "html_api");

      if (projected.length === 0) {
        _t?.event("zero_regions", { pid: PID.INGESTION, tid: _tid, attrs: { workId } });
        throw new InternalError(`Full-text extraction produced zero usable regions for ${workId}`);
      }

      const textChunks = regions.filter((r) => r.type === "text").map((r) => r.content);
      const language = resolveLanguage(metadata?.language, textChunks);

      const written = commitWorkOrReuseDoi(
        entry,
        projected,
        buildWorkRow({
          id: workId,
          fileLocation: metadata?.sourceUrl ?? content.sourceUrl,
          sourceMode,
          contentHash,
          metadata,
          title: metadata?.title ?? content.title ?? null,
          pdfUrl: null,
          titleFingerprint: fingerprint,
          abstract: metadata?.abstract ?? (content.abstract.trim().length > 0 ? content.abstract : null),
          language,
        }),
        { workId, libId, metadata, contentHash, timings, traceOpts },
        "fulltext",
      );
      if (written.reused != null) return written.reused;
      timings["sqlite"] = Date.now() - t;

      return {
        workId,
        isDuplicate: false,
        contentHash,
        objectCount: projected.length,
        pendingEmbeddings: written.pendingEmbeddings,
        timings,
      };
    } finally {
      activeHashes.delete(hashKey);
      completion.resolve();
    }
  }
}

// --- Internals ---

type ReuseContext = {
  workId: string;
  libId: string;
  metadata: IngestionMetadata | undefined;
  contentHash: string;
  timings: Record<string, number>;
  traceOpts?: { tracer?: Tracer; tid?: number };
};

function reuseWithPendingLibraries(
  entry: ActiveHashEntry,
  existing: typeof works.$inferSelect,
  ctx: ReuseContext,
  source: string,
): IngestCoreResult {
  entry.workId = existing.id;
  flushPendingLibraries(entry, existing.id);
  return reuseIndexedWork(existing, ctx, source);
}

function commitWorkOrReuseDoi(
  entry: ActiveHashEntry,
  projected: ReturnType<typeof projectRegions>,
  row: ReturnType<typeof buildWorkRow>,
  ctx: ReuseContext,
  source: string,
):
  | { reused: IngestCoreResult; pendingEmbeddings?: undefined }
  | { reused?: undefined; pendingEmbeddings: ReturnType<typeof writeProjectedToSqlite> } {
  try {
    const pendingEmbeddings = writeProjectedToSqlite(projected, ctx.libId, row);
    flushPendingLibraries(entry, row.id);
    requestDiscourseLabelling(row.id);
    return { pendingEmbeddings };
  } catch (err) {
    const conflicted = isDoiUniqueError(err) ? findWorkByDoi(row.doi) : undefined;
    if (conflicted != null) return { reused: reuseWithPendingLibraries(entry, conflicted, ctx, source) };
    throw err;
  }
}

function buildWorkRow(args: {
  id: string;
  fileLocation: string;
  sourceMode: SourceMode;
  contentHash: string;
  metadata: IngestionMetadata | undefined;
  title: string | null;
  pdfUrl: string | null;
  titleFingerprint: string | null;
  abstract: string | null;
  language: string | null;
}) {
  const m = args.metadata;
  return {
    id: args.id,
    fileLocation: args.fileLocation,
    sourceMode: args.sourceMode,
    contentHash: args.contentHash,
    title: args.title,
    doi: m?.doi ?? null,
    authors: m?.authors,
    year: m?.year ?? null,
    journal: m?.journal ?? null,
    pdfUrl: args.pdfUrl,
    titleFingerprint: args.titleFingerprint,
    abstract: args.abstract,
    citationCount: m?.citationCount ?? null,
    isRetracted: m?.isRetracted ?? null,
    s2Id: m?.s2Id ?? null,
    landingPageUrl: m?.landingPageUrl ?? null,
    publisherDomain: m?.publisherDomain ?? null,
    impactFactor: m?.impactFactor ?? null,
    sciQuartile: m?.sciQuartile ?? null,
    volume: m?.volume ?? null,
    issue: m?.issue ?? null,
    pages: m?.pages ?? null,
    paperType: m?.paperType ?? null,
    isOpenAccess: m?.isOpenAccess ?? null,
    publisher: m?.publisher ?? null,
    pmid: m?.pmid ?? null,
    pmcid: m?.pmcid ?? null,
    arxivId: m?.arxivId ?? null,
    primaryCategory: m?.primaryCategory ?? null,
    language: args.language,
    sources: m?.sources ?? null,
  };
}

/**
 * Resolve a DOI match against works.doi (including orphans, pending, reextracting, and abstract_only):
 * - abstract_only: adopt its id so writeProjectedToSqlite / retainAbstractOnly upgrades in place.
 * - any other row (ready / pending / reextracting): reuse instead of colliding with idx_works_doi.
 */
function resolveDoiCollision(doi: string | null | undefined):
  | {
      reuse?: typeof works.$inferSelect;
      adoptWorkId?: string;
    }
  | undefined {
  const row = findWorkByDoi(doi);
  if (row == null) return undefined;
  return row.fulltextSource === "abstract_only" ? { adoptWorkId: row.id } : { reuse: row };
}

function isDoiUniqueError(err: unknown): boolean {
  return err instanceof Error && /UNIQUE constraint failed: works\.doi/i.test(err.message);
}

function flushPendingLibraries(entry: ActiveHashEntry, workId: string): void {
  for (const libraryId of entry.pendingLibraries) {
    db.insert(libraryWorks).values({ libraryId, workId }).onConflictDoNothing().run();
  }
}

async function waitForConcurrentHash(
  active: ActiveHashEntry,
  ctx: {
    workId: string;
    libId: string;
    contentHash: string;
    timings: Record<string, number>;
    source: string;
    signal?: AbortSignal;
    traceOpts?: { tracer?: Tracer; tid?: number };
  },
): Promise<IngestCoreResult | null> {
  active.pendingLibraries.add(ctx.libId);
  ctx.traceOpts?.tracer?.event("inflight_duplicate", {
    pid: PID.INGESTION,
    tid: ctx.traceOpts.tid ?? 0,
    attrs: { workId: ctx.workId, activeWorkId: active.workId },
  });
  log.debug({ module: "Ingestion" }, `In-flight duplicate waiting: ${ctx.source}`);
  try {
    await waitForActiveHash(active, ctx.signal);
  } catch (err) {
    if (!activeHashes.has(ctx.contentHash)) discardUnkeptContent(ctx.contentHash);
    throw err;
  }
  const completed = db.select().from(works).where(eq(works.id, active.workId)).get();
  if (completed != null) {
    db.insert(libraryWorks).values({ libraryId: ctx.libId, workId: completed.id }).onConflictDoNothing().run();
    return {
      workId: completed.id,
      isDuplicate: true,
      abstractOnly: completed.fulltextSource === "abstract_only",
      contentHash: ctx.contentHash,
      objectCount: 0,
      pendingEmbeddings: [],
      timings: ctx.timings,
    };
  }
  if (ctx.signal?.aborted === true) {
    if (!activeHashes.has(ctx.contentHash)) discardUnkeptContent(ctx.contentHash);
    ctx.signal.throwIfAborted();
  }
  return null;
}

async function waitForActiveHash(entry: ActiveHashEntry, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  entry.waiters++;
  try {
    if (signal == null) {
      await entry.done;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const reason: unknown = signal.reason;
        if (reason instanceof Error && reason.name === "AbortError") {
          reject(reason);
        } else {
          const err = new Error("Ingestion aborted while waiting for concurrent duplicate");
          err.name = "AbortError";
          reject(err);
        }
      };
      signal.addEventListener("abort", onAbort, { once: true });
      void entry.done.then(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      });
    });
  } finally {
    entry.waiters--;
  }
}

/** Tag an already indexed work into the library and fill its missing metadata instead of re-ingesting. */
function reuseIndexedWork(existing: typeof works.$inferSelect, ctx: ReuseContext, source: string): IngestCoreResult {
  const enrichedFields = ctx.metadata != null ? enrichMissingWorkMetadata(existing.id, ctx.metadata) : [];
  db.insert(libraryWorks).values({ libraryId: ctx.libId, workId: existing.id }).onConflictDoNothing().run();
  ctx.traceOpts?.tracer?.event("duplicate_skipped", {
    pid: PID.INGESTION,
    tid: ctx.traceOpts.tid ?? 0,
    attrs: { workId: ctx.workId, contentHash: ctx.contentHash.slice(0, 12), metadataEnriched: enrichedFields },
  });
  log.debug({ module: "Ingestion" }, `Duplicate skipped: ${source} (hash=${ctx.contentHash.slice(0, 12)})`);
  return {
    workId: existing.id,
    isDuplicate: true,
    abstractOnly: existing.fulltextSource === "abstract_only",
    contentHash: existing.contentHash ?? ctx.contentHash,
    objectCount: 0,
    pendingEmbeddings: [],
    timings: ctx.timings,
  };
}

/**
 * Remove partial DB records + file for a failed ingestion attempt.
 * Content-addressed files are only deleted if no other work references the same hash.
 */
export function cleanupFailedWork(workId: string, filePath?: string, contentHash?: string): void {
  // Resolve hash: prefer passed value, fall back to DB lookup
  const resolvedHash =
    contentHash ??
    db.select({ contentHash: works.contentHash }).from(works).where(eq(works.id, workId)).get()?.contentHash;

  // Atomic deletion: all three tables in one transaction (consistency fix #3)
  db.transaction((tx) => {
    tx.delete(retrievalViews).where(eq(retrievalViews.workId, workId)).run();
    tx.delete(evidenceObjects).where(eq(evidenceObjects.workId, workId)).run();
    tx.delete(works).where(eq(works.id, workId)).run();
  });

  if (resolvedHash != null) {
    // Content-addressed: its PDF and media go only when no other work references the same content
    if (!isContentHeld(resolvedHash, workId)) removeContentFiles(resolvedHash);
    return;
  }
  if (filePath == null) return;
  try {
    if (existsSync(filePath)) unlinkSync(filePath);
  } catch (err) {
    log.warn({ module: "Ingestion" }, `Failed to delete source file ${filePath}: ${(err as Error).message}`);
  }
  const mediaDir = join(resolveDataDir(), "media", basename(filePath).replace(/\.pdf$/i, ""));
  try {
    rmSync(mediaDir, { recursive: true, force: true });
  } catch (err) {
    log.warn({ module: "Ingestion" }, `Media dir cleanup failed: ${(err as Error).message}`);
  }
}

/** Whether a work (other than `excludeWorkId`) holds this content hash */
function isContentHeld(contentHash: string, excludeWorkId?: string): boolean {
  const holder = db
    .select({ id: works.id })
    .from(works)
    .where(and(eq(works.contentHash, contentHash), excludeWorkId != null ? ne(works.id, excludeWorkId) : undefined))
    .get();
  return holder != null;
}

/** Remove the PDF and media an ingestion moved into the store when no work kept them. */
function discardUnkeptContent(contentHash: string): void {
  if (!isContentHeld(contentHash)) removeContentFiles(contentHash);
}

/**
 * Resolve final language code for storage, in this order:
 * 1. Chinese, Japanese or Korean when most of the text is in that script. The script settles it, and search
 *    sources get it wrong (OpenAlex marks a Chinese paper in Scientia Sinica as English).
 * 2. The provider-supplied language (already normalized to ISO 639-1 by search provider normalizers): it covers
 *    languages the script cannot tell apart (French/German/Spanish etc).
 * 3. The chunk-based heuristic, when the provider supplied nothing. It samples only the first chunks, so it
 *    is not used to overrule the provider (a Chinese thesis with an English abstract read as English).
 */
function resolveLanguage(providerLang: string | undefined, textChunks: string[]): string | null {
  const eastAsian = eastAsianLanguage(textChunks);
  if (eastAsian != null) return eastAsian;
  if (providerLang != null && providerLang.length > 0) return providerLang;
  const detected = detectLanguageFromChunks(textChunks);
  return detected !== "other" ? detected : null;
}
