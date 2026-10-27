import { db } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews, libraryWorks } from "@/DB/Schema";
import { getCurrentLibraryId } from "@/Services/Library";
import { parsePdf } from "@/Services/Ingestion/OCR";
import { projectRegions } from "@/Lib/ObjectProjection";
import { detectLanguageFromChunks } from "@/Lib/LanguageDetect";
import { InternalError } from "@/Lib/ApiError";
import type { ProgressLine } from "@/Types/Progress";
import type { ContentRegion, IngestionInput, IngestionMetadata, IngestCoreResult, SourceMode } from "@/Types/Retrieval";
import type { ExtractedFullText } from "@/Providers/FullText/types";
import { convertToContentRegions } from "@/Providers/FullText/types";
import { markdownToRegions } from "@/Providers/OCR/MarkdownToRegions";

import {
  computeFileHash,
  ensureContentAddressed,
  getOcrCache,
  setOcrCache,
  contentPath,
} from "@/Services/Ingestion/ContentStore";
import { log } from "@/Lib/Logger";
import { getSettings } from "@/Services/Settings";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID } from "@/Lib/Pipeline/Tracer";
import { enrichMissingWorkMetadata, findIndexedWorkByDoi } from "@/Services/Ingestion/IngestionRepository";
import { computeTitleFingerprint } from "@/Lib/WorkIdentity";
import { assessBodyPresence } from "@/Lib/BodyPresence";
import { ingestionWorkId, retainAbstractOnly } from "@/Services/Ingestion/MetadataOnly";
import { writeProjectedToSqlite } from "@/Services/Ingestion/IngestionWriter";
import { resolveLocalMetadata } from "@/Services/Ingestion/LocalMetadata";
import { resolveDataDir } from "@/Lib/Paths";

export type { PendingEmbedding, IngestCoreResult } from "@/Types/Retrieval";
export { batchEmbedChunk, cleanupLanceDbForWorks } from "@/Services/Ingestion/EmbeddingWriter";
import { batchEmbedChunk } from "@/Services/Ingestion/EmbeddingWriter";
import { eq, and, ne } from "drizzle-orm";
import { createHash } from "node:crypto";
import { unlinkSync, rmSync, existsSync } from "node:fs";
import { basename, join } from "node:path";

/** Guard concurrent processing of identical content (same PDF via different search results).
 * Stores workId + pending library tags from concurrent duplicates that arrive before the
 * canonical works row is committed (avoids FK violation on library_works). */
const activeHashes = new Map<string, { workId: string; pendingLibraries: Set<string>; done: Promise<void> }>();

/**
 * Full ingestion pipeline: OCR → project → SQLite → embed → LanceDB.
 * Used for local paper upload where the all-in-one flow is fine.
 */
export async function ingestPaper(input: IngestionInput): Promise<string> {
  const result = await ingestPaperCore(input);
  if (result.isDuplicate) return result.workId;

  if (result.pendingEmbeddings.length > 0) {
    const t = Date.now();
    await batchEmbedChunk(result.pendingEmbeddings);
    result.timings["embed"] = Date.now() - t;
  }

  log.info(
    { module: "Ingestion" },
    `Done: ${input.pdfPath} → ${result.objectCount} objects, ` +
      `${result.pendingEmbeddings.length} embeddings | ` +
      Object.entries(result.timings)
        .map(([k, v]) => `${k}=${v}ms`)
        .join(" "),
  );
  return result.workId;
}

/**
 * Core ingestion: hash → OCR → project → SQLite. No embedding.
 * Returns pending embedding candidates for external batching.
 */
export async function ingestPaperCore(
  input: IngestionInput,
  onDegradation?: (notice: ProgressLine) => void,
  libraryId?: string,
  signal?: AbortSignal,
  traceOpts?: { tracer?: Tracer; tid?: number },
): Promise<IngestCoreResult> {
  const { pdfPath, sourceMode } = input;
  let metadata = input.metadata;
  let workId = ingestionWorkId(input);
  const timings: Record<string, number> = {};
  const libId = libraryId ?? getCurrentLibraryId();

  // 1. Content hash + content-addressed storage
  let t = Date.now();
  const contentHash = await computeFileHash(pdfPath);
  const canonicalPath = ensureContentAddressed(pdfPath, contentHash);

  // contentHash dedup intentionally does NOT exclude orphans (works with no library_works rows).
  // findExistingWork (acquisition layer) excludes orphans because orphan fileLocations may be stale,
  // but here the works row + chunks + embeddings are intact — reusing them avoids redundant OCR+embed.
  const byHash = db.select().from(works).where(eq(works.contentHash, contentHash)).get();
  // Browser imports can supply a PDF for a DOI already indexed from HTML.
  // Preserve that usable record and its evidence instead of violating works.doi.
  // Metadata-only records still proceed through the existing upgrade path.
  const existing = byHash ?? findIndexedWorkByDoi(metadata?.doi);
  const _t = traceOpts?.tracer;
  const _tid = traceOpts?.tid ?? 0;
  if (existing !== undefined) {
    return reuseIndexedWork(existing, { workId, libId, metadata, contentHash, timings, traceOpts }, canonicalPath);
  }
  const hashKey = contentHash;
  const active = activeHashes.get(hashKey);
  if (active != null) {
    // Defer junction insert — the canonical works row hasn't been committed yet.
    // writeProjectedToSqlite will flush all pending libraries after committing.
    active.pendingLibraries.add(libId);
    _t?.event("inflight_duplicate", { pid: PID.INGESTION, tid: _tid, attrs: { workId, activeWorkId: active.workId } });
    log.debug({ module: "Ingestion" }, `In-flight duplicate skipped: ${canonicalPath}`);
    await active.done;
    const completed = db.select().from(works).where(eq(works.id, active.workId)).get();
    if (completed == null) throw new InternalError("Concurrent ingestion failed");
    return {
      workId: active.workId,
      isDuplicate: true,
      abstractOnly: completed.fulltextSource === "abstract_only",
      contentHash,
      objectCount: 0,
      pendingEmbeddings: [],
      timings,
    };
  }
  const completion = Promise.withResolvers<void>();
  activeHashes.set(hashKey, { workId, pendingLibraries: new Set(), done: completion.promise });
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
        const indexed = findIndexedWorkByDoi(resolved.doi);
        if (indexed !== undefined) {
          // In-flight duplicates waiting on this hash must resolve to the reused row, not the abandoned id.
          const active = activeHashes.get(hashKey);
          if (active != null) active.workId = indexed.id;
          return reuseIndexedWork(indexed, { workId, libId, metadata, contentHash, timings, traceOpts }, canonicalPath);
        }
        // A metadata-only record for this DOI is upgraded in place, so adopt its id.
        workId = ingestionWorkId({ ...input, metadata });
        const active = activeHashes.get(hashKey);
        if (active != null) active.workId = workId;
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
      for (const libraryId of activeHashes.get(contentHash)?.pendingLibraries ?? [])
        db.insert(libraryWorks).values({ libraryId, workId: result.workId }).onConflictDoNothing().run();
      return result;
    }

    // Strip image paths when skipImages is enabled — prevents visual_embedding views
    // and downstream visual embedding API calls. OCR cache retains full data so
    // toggling the setting doesn't require re-OCR.
    if (getSettings().retrieval.skipImages) {
      for (const r of regions) r.imagePath = null;
    }

    // 3. Object projection + SQLite writes (timing merged — projection is pure memory, < 3ms)
    t = Date.now();
    const projected = projectRegions(regions, metadata?.title);

    if (projected.length === 0) {
      _t?.event("zero_regions", { pid: PID.INGESTION, tid: _tid, attrs: { workId, pdfPath } });
      throw new InternalError(`OCR produced zero usable regions for ${pdfPath}`);
    }

    // 3b. Resolve language: prefer provider-supplied (already normalized to ISO 639-1
    // by search provider normalize functions), fall back to chunk-based heuristic.
    // Heuristic only covers zh/ja/ko/en — provider data covers French/German/etc.
    const textChunks = regions.filter((r) => r.type === "text").map((r) => r.content);
    const language = resolveLanguage(metadata?.language, textChunks);

    // 4. SQLite writes (transactional — all-or-nothing for works + objects + views)
    const pendingEmbeddings = writeProjectedToSqlite(projected, libId, {
      id: workId,
      fileLocation: canonicalPath,
      sourceMode,
      contentHash,
      title: metadata?.title ?? null,
      doi: metadata?.doi ?? null,
      authors: metadata?.authors,
      year: metadata?.year ?? null,
      journal: metadata?.journal ?? null,
      pdfUrl: metadata?.pdfUrl ?? null,
      titleFingerprint: computeTitleFingerprint(metadata?.title, metadata?.authors),
      abstract: metadata?.abstract ?? null,
      citationCount: metadata?.citationCount ?? null,
      isRetracted: metadata?.isRetracted ?? null,
      s2Id: metadata?.s2Id ?? null,
      landingPageUrl: metadata?.landingPageUrl ?? null,
      publisherDomain: metadata?.publisherDomain ?? null,
      impactFactor: metadata?.impactFactor ?? null,
      sciQuartile: metadata?.sciQuartile ?? null,
      volume: metadata?.volume ?? null,
      issue: metadata?.issue ?? null,
      pages: metadata?.pages ?? null,
      paperType: metadata?.paperType ?? null,
      isOpenAccess: metadata?.isOpenAccess ?? null,
      publisher: metadata?.publisher ?? null,
      pmid: metadata?.pmid ?? null,
      pmcid: metadata?.pmcid ?? null,
      arxivId: metadata?.arxivId ?? null,
      primaryCategory: metadata?.primaryCategory ?? null,
      language,
      sources: metadata?.sources ?? null,
    });
    timings["sqlite"] = Date.now() - t;

    // Flush pending library tags from concurrent duplicates that arrived while we were processing
    const pending = activeHashes.get(contentHash)?.pendingLibraries;
    if (pending != null && pending.size > 0) {
      for (const lib of pending) {
        db.insert(libraryWorks).values({ libraryId: lib, workId }).onConflictDoNothing().run();
      }
    }

    return {
      workId,
      isDuplicate: false,
      contentHash,
      objectCount: projected.length,
      pendingEmbeddings,
      timings,
      title: metadata?.title,
    };
  } finally {
    activeHashes.delete(contentHash);
    completion.resolve();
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
  libraryId?: string,
  traceOpts?: { tracer?: Tracer; tid?: number },
): Promise<IngestCoreResult> {
  const { content, sourceMode, metadata } = input;
  const workId = ingestionWorkId({ ...input, pdfPath: content.sourceUrl });
  const timings: Record<string, number> = {};
  const libId = libraryId ?? getCurrentLibraryId();
  const fingerprint = computeTitleFingerprint(metadata?.title, metadata?.authors);
  const _t = traceOpts?.tracer;
  const _tid = traceOpts?.tid ?? 0;

  // 1. Content hash dedup (exact text match)
  let t = Date.now();
  const contentHash = fullTextContentHash(content);

  // See ingestPaperCore for why contentHash dedup intentionally does not exclude orphans.
  const existing =
    db.select().from(works).where(eq(works.contentHash, contentHash)).get() ?? findIndexedWorkByDoi(metadata?.doi);
  if (existing !== undefined) {
    return reuseIndexedWork(existing, { workId, libId, metadata, contentHash, timings, traceOpts }, "fulltext");
  }

  const hashKey = contentHash;
  const active = activeHashes.get(hashKey);
  if (active != null) {
    active.pendingLibraries.add(libId);
    _t?.event("inflight_duplicate", { pid: PID.INGESTION, tid: _tid, attrs: { workId, activeWorkId: active.workId } });
    log.debug({ module: "Ingestion" }, `In-flight duplicate skipped (fulltext): ${workId}`);
    await active.done;
    const completed = db.select().from(works).where(eq(works.id, active.workId)).get();
    if (completed == null) throw new InternalError("Concurrent ingestion failed");
    return {
      workId: active.workId,
      isDuplicate: true,
      abstractOnly: completed.fulltextSource === "abstract_only",
      contentHash,
      objectCount: 0,
      pendingEmbeddings: [],
      timings,
    };
  }
  const completion = Promise.withResolvers<void>();
  activeHashes.set(hashKey, { workId, pendingLibraries: new Set(), done: completion.promise });
  timings["hash"] = Date.now() - t;

  try {
    // 2-4. Convert + project + SQLite writes (timing merged — convert/projection are pure memory, < 3ms)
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
      for (const libraryId of activeHashes.get(hashKey)?.pendingLibraries ?? [])
        db.insert(libraryWorks).values({ libraryId, workId: result.workId }).onConflictDoNothing().run();
      return result;
    }
    const projected = projectRegions(regions, metadata?.title ?? content.title);

    if (projected.length === 0) {
      _t?.event("zero_regions", { pid: PID.INGESTION, tid: _tid, attrs: { workId } });
      throw new InternalError(`Full-text extraction produced zero usable regions for ${workId}`);
    }

    // Resolve language: provider-supplied (normalized) takes precedence over heuristic.
    const textChunks = regions.filter((r) => r.type === "text").map((r) => r.content);
    const language = resolveLanguage(metadata?.language, textChunks);

    // SQLite writes (transactional)
    const pendingEmbeddings = writeProjectedToSqlite(projected, libId, {
      id: workId,
      fileLocation: metadata?.sourceUrl ?? content.sourceUrl,
      sourceMode,
      contentHash,
      title: metadata?.title ?? content.title ?? null,
      doi: metadata?.doi ?? null,
      authors: metadata?.authors,
      year: metadata?.year ?? null,
      journal: metadata?.journal ?? null,
      pdfUrl: null,
      titleFingerprint: fingerprint,
      abstract: metadata?.abstract ?? null,
      citationCount: metadata?.citationCount ?? null,
      isRetracted: metadata?.isRetracted ?? null,
      s2Id: metadata?.s2Id ?? null,
      landingPageUrl: metadata?.landingPageUrl ?? null,
      publisherDomain: metadata?.publisherDomain ?? null,
      impactFactor: metadata?.impactFactor ?? null,
      sciQuartile: metadata?.sciQuartile ?? null,
      volume: metadata?.volume ?? null,
      issue: metadata?.issue ?? null,
      pages: metadata?.pages ?? null,
      paperType: metadata?.paperType ?? null,
      isOpenAccess: metadata?.isOpenAccess ?? null,
      publisher: metadata?.publisher ?? null,
      pmid: metadata?.pmid ?? null,
      pmcid: metadata?.pmcid ?? null,
      arxivId: metadata?.arxivId ?? null,
      primaryCategory: metadata?.primaryCategory ?? null,
      language,
      sources: metadata?.sources ?? null,
    });
    timings["sqlite"] = Date.now() - t;

    const pending = activeHashes.get(hashKey)?.pendingLibraries;
    if (pending != null && pending.size > 0) {
      for (const lib of pending) {
        db.insert(libraryWorks).values({ libraryId: lib, workId }).onConflictDoNothing().run();
      }
    }

    return { workId, isDuplicate: false, contentHash, objectCount: projected.length, pendingEmbeddings, timings };
  } finally {
    activeHashes.delete(hashKey);
    completion.resolve();
  }
}

// --- Internals ---

/** Tag an already indexed work into the library and fill its missing metadata instead of re-ingesting. */
function reuseIndexedWork(
  existing: typeof works.$inferSelect,
  ctx: {
    workId: string;
    libId: string;
    metadata: IngestionMetadata | undefined;
    contentHash: string;
    timings: Record<string, number>;
    traceOpts?: { tracer?: Tracer; tid?: number };
  },
  source: string,
): IngestCoreResult {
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

  if (resolvedHash != null && !isContentShared(resolvedHash, workId)) {
    // Content-addressed path — no other work references it, safe to delete
    const canonical = contentPath(resolvedHash);
    try {
      if (existsSync(canonical)) unlinkSync(canonical);
    } catch (err) {
      log.warn({ module: "Ingestion" }, `Failed to delete content file ${canonical}: ${(err as Error).message}`);
    }
  } else if (resolvedHash == null && filePath != null) {
    try {
      if (existsSync(filePath)) unlinkSync(filePath);
    } catch (err) {
      log.warn({ module: "Ingestion" }, `Failed to delete source file ${filePath}: ${(err as Error).message}`);
    }
  }
  // resolvedHash != null && isContentShared → shared file, don't delete

  const mediaDirKey = resolvedHash ?? (filePath != null ? basename(filePath).replace(/\.pdf$/i, "") : null);
  if (mediaDirKey != null) {
    const dataDir = resolveDataDir();
    const mediaDir = join(dataDir, "media", mediaDirKey);
    try {
      rmSync(mediaDir, { recursive: true, force: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        log.warn({ module: "Ingestion" }, `Media dir cleanup failed: ${(err as Error).message}`);
      }
    }
  }
}

/** Check if any OTHER work references the same contentHash (cross-library shared file) */
function isContentShared(contentHash: string, excludeWorkId: string): boolean {
  const other = db
    .select({ id: works.id })
    .from(works)
    .where(and(eq(works.contentHash, contentHash), ne(works.id, excludeWorkId)))
    .get();
  return other != null;
}

/**
 * Resolve final language code for storage. Provider-supplied language (already
 * normalized to ISO 639-1 by search provider normalizers) takes precedence;
 * fall back to chunk-based heuristic only when provider didn't supply.
 *
 * Trust order rationale: provider data covers languages the heuristic can't
 * (French/German/Spanish etc), and the heuristic itself was unreliable on
 * mixed-language papers (e.g. Chinese thesis with English abstract was being
 * classified as English).
 */
function resolveLanguage(providerLang: string | undefined, textChunks: string[]): string | null {
  if (providerLang != null && providerLang.length > 0) return providerLang;
  const detected = detectLanguageFromChunks(textChunks);
  return detected !== "other" ? detected : null;
}
