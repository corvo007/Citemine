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
import { enrichMissingWorkMetadata, findIndexedWorkByDoi } from "@/Services/Ingestion/IngestionRepository";
import { computeTitleFingerprint } from "@/Lib/Paper/WorkIdentity";
import { assessBodyPresence, labelledAbstract } from "@/Lib/FullText/BodyPresence";
import { ingestionWorkId, retainAbstractOnly } from "@/Services/Ingestion/MetadataOnly";
import { writeProjectedToSqlite } from "@/Services/Ingestion/IngestionWriter";
import { resolveLocalMetadata } from "@/Services/Ingestion/LocalMetadata";
import { resolveDataDir } from "@/Lib/Paths";
import { requestDiscourseLabelling } from "@/Services/Discourse/DiscourseTagger";

export type { PendingEmbedding, IngestCoreResult } from "@/Types/Retrieval";
export { batchEmbedChunk, cleanupLanceDbForWorks } from "@/Services/Ingestion/EmbeddingWriter";
import { eq, and, ne } from "drizzle-orm";
import { createHash } from "node:crypto";
import { unlinkSync, rmSync, existsSync } from "node:fs";
import { basename, join } from "node:path";

/** Guard concurrent processing of identical content (same PDF via different search results).
 * Stores workId + pending library tags from concurrent duplicates that arrive before the
 * canonical works row is committed (avoids FK violation on library_works). */
const activeHashes = new Map<string, { workId: string; pendingLibraries: Set<string>; done: Promise<void> }>();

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
    const reused = reuseIndexedWork(
      existing,
      { workId, libId, metadata, contentHash, timings, traceOpts },
      canonicalPath,
    );
    // Found by DOI under another hash: no work keeps the PDF just stored (unless an ingestion of it
    // is under way)
    if (!activeHashes.has(contentHash)) discardUnkeptContent(contentHash);
    return reused;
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
    const projected = projectRegions(regions, metadata?.title, "pdf_ocr");

    if (projected.length === 0) {
      _t?.event("zero_regions", { pid: PID.INGESTION, tid: _tid, attrs: { workId, pdfPath } });
      throw new InternalError(`OCR produced zero usable regions for ${pdfPath}`);
    }

    // 3b. Resolve language: text that is mostly Chinese/Japanese/Korean first, then the provider's, then a
    // chunk-based heuristic (resolveLanguage).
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
      // The paper's own abstract when the search record had none (11-15: 112 of 221 PDFs stored without one).
      abstract: metadata?.abstract ?? labelledAbstract(regions),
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

    requestDiscourseLabelling(workId);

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
    discardUnkeptContent(contentHash); // it failed, was stopped, or reused another work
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
  libraryId: string,
  traceOpts?: { tracer?: Tracer; tid?: number },
): Promise<IngestCoreResult> {
  const { content, sourceMode, metadata } = input;
  const workId = ingestionWorkId({ ...input, pdfPath: content.sourceUrl });
  const timings: Record<string, number> = {};
  const libId = libraryId;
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
    const projected = projectRegions(regions, metadata?.title ?? content.title, "html_api");

    if (projected.length === 0) {
      _t?.event("zero_regions", { pid: PID.INGESTION, tid: _tid, attrs: { workId } });
      throw new InternalError(`Full-text extraction produced zero usable regions for ${workId}`);
    }

    // Resolve language: mostly East Asian text first, then the provider's, then the heuristic (resolveLanguage).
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
      // As with the title: the full text's own abstract when the search record had none (11-15: 367 of 432
      // structured full texts stored without one, though their text began with it).
      abstract: metadata?.abstract ?? (content.abstract.trim().length > 0 ? content.abstract : null),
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

    requestDiscourseLabelling(workId);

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
