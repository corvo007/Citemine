import { db } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews, journalQualityCache, libraryWorks } from "@/DB/Schema";
import { getCurrentLibraryId } from "@/Services/Library";
import { parsePdf } from "@/Services/Ingestion/OCR";
import { projectRegions } from "@/Lib/ObjectProjection";
import type { ObjectProjectionOptions } from "@/Types/SourceUnit";
import { detectLanguageFromChunks } from "@/Lib/LanguageDetect";
import { InternalError } from "@/Lib/ApiError";
import type {
  IngestionInput,
  IngestionMetadata,
  PendingEmbedding,
  IngestCoreResult,
  SourceMode,
  ProjectedObject,
} from "@/Types/Retrieval";
import type { ExtractedFullText } from "@/Providers/FullText/types";
import { convertToContentRegions } from "@/Providers/FullText/types";
import { markdownToRegions } from "@/Providers/OCR/MarkdownToRegions";

import {
  computeFileHash,
  ensureContentAddressed,
  getOcrCache,
  setOcrCache,
  contentPath,
  ensureSourceSnapshot,
} from "@/Services/Ingestion/ContentStore";
import { log } from "@/Lib/Logger";
import { getSettings } from "@/Services/Settings";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID } from "@/Lib/Pipeline/Tracer";
import { enrichMissingWorkMetadata } from "@/Services/Ingestion/IngestionRepository";
import { computeTitleFingerprint } from "@/Services/Ingestion/WorkIdentity";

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
const activeHashes = new Map<string, { workId: string; pendingLibraries: Set<string> }>();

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
  onDegradation?: (msg: string) => void,
  libraryId?: string,
  signal?: AbortSignal,
  traceOpts?: { tracer?: Tracer; tid?: number },
): Promise<IngestCoreResult> {
  const { workId, pdfPath, sourceMode, metadata } = input;
  const timings: Record<string, number> = {};
  const libId = libraryId ?? getCurrentLibraryId();

  // 1. Content hash + content-addressed storage
  let t = Date.now();
  const contentHash = await computeFileHash(pdfPath);
  const canonicalPath = ensureContentAddressed(pdfPath, contentHash);

  // contentHash dedup intentionally does NOT exclude orphans (works with no library_works rows).
  // findExistingWork (acquisition layer) excludes orphans because orphan fileLocations may be stale,
  // but here the works row + chunks + embeddings are intact — reusing them avoids redundant OCR+embed.
  const existing = db.select().from(works).where(eq(works.contentHash, contentHash)).get();
  const _t = traceOpts?.tracer;
  const _tid = traceOpts?.tid ?? 0;
  if (existing !== undefined) {
    const enrichedFields = metadata != null ? enrichMissingWorkMetadata(existing.id, metadata) : [];
    db.insert(libraryWorks).values({ libraryId: libId, workId: existing.id }).onConflictDoNothing().run();
    _t?.event("duplicate_skipped", {
      pid: PID.INGESTION,
      tid: _tid,
      attrs: { workId, contentHash: contentHash.slice(0, 12), metadataEnriched: enrichedFields },
    });
    log.debug({ module: "Ingestion" }, `Duplicate skipped: ${canonicalPath} (hash=${contentHash.slice(0, 12)})`);
    return { workId: existing.id, isDuplicate: true, contentHash, objectCount: 0, pendingEmbeddings: [], timings };
  }
  const hashKey = contentHash;
  const active = activeHashes.get(hashKey);
  if (active != null) {
    // Defer junction insert — the canonical works row hasn't been committed yet.
    // writeProjectedToSqlite will flush all pending libraries after committing.
    active.pendingLibraries.add(libId);
    _t?.event("inflight_duplicate", { pid: PID.INGESTION, tid: _tid, attrs: { workId, activeWorkId: active.workId } });
    log.debug({ module: "Ingestion" }, `In-flight duplicate skipped: ${canonicalPath}`);
    return { workId: active.workId, isDuplicate: true, contentHash, objectCount: 0, pendingEmbeddings: [], timings };
  }
  activeHashes.set(hashKey, { workId, pendingLibraries: new Set() });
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
      setOcrCache(contentHash, regions);
      log.debug({ module: "Ingestion" }, `OCR cached: ${contentHash.slice(0, 12)} (${regions.length} regions)`);
    }
    timings["ocr"] = Date.now() - t;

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

    return { workId, isDuplicate: false, contentHash, objectCount: projected.length, pendingEmbeddings, timings };
  } finally {
    activeHashes.delete(contentHash);
  }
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
  projectionOptions?: ObjectProjectionOptions,
): Promise<IngestCoreResult> {
  const { workId, content, sourceMode, metadata } = input;
  const timings: Record<string, number> = {};
  const libId = libraryId ?? getCurrentLibraryId();
  const fingerprint = computeTitleFingerprint(metadata?.title, metadata?.authors);
  const _t = traceOpts?.tracer;
  const _tid = traceOpts?.tid ?? 0;

  // 1. Content hash dedup (exact text match)
  let t = Date.now();
  const hashInput = content.markdown ?? content.abstract + content.sections.map((s) => s.text).join("");
  const contentHash = createHash("sha256").update(hashInput).digest("hex");

  // See ingestPaperCore for why contentHash dedup intentionally does not exclude orphans.
  const existing = db.select().from(works).where(eq(works.contentHash, contentHash)).get();
  if (existing !== undefined) {
    const enrichedFields = metadata != null ? enrichMissingWorkMetadata(existing.id, metadata) : [];
    db.insert(libraryWorks).values({ libraryId: libId, workId: existing.id }).onConflictDoNothing().run();
    _t?.event("duplicate_skipped", {
      pid: PID.INGESTION,
      tid: _tid,
      attrs: { workId, contentHash: contentHash.slice(0, 12), metadataEnriched: enrichedFields },
    });
    log.debug({ module: "Ingestion" }, `Duplicate skipped (fulltext): hash=${contentHash.slice(0, 12)}`);
    return { workId: existing.id, isDuplicate: true, contentHash, objectCount: 0, pendingEmbeddings: [], timings };
  }

  const hashKey = contentHash;
  const active = activeHashes.get(hashKey);
  if (active != null) {
    active.pendingLibraries.add(libId);
    _t?.event("inflight_duplicate", { pid: PID.INGESTION, tid: _tid, attrs: { workId, activeWorkId: active.workId } });
    log.debug({ module: "Ingestion" }, `In-flight duplicate skipped (fulltext): ${workId}`);
    return { workId: active.workId, isDuplicate: true, contentHash, objectCount: 0, pendingEmbeddings: [], timings };
  }
  activeHashes.set(hashKey, { workId, pendingLibraries: new Set() });
  timings["hash"] = Date.now() - t;

  try {
    // 2-4. Convert + project + SQLite writes (timing merged — convert/projection are pure memory, < 3ms)
    t = Date.now();
    const regions =
      content.markdown != null && content.markdown.length > 0
        ? markdownToRegions(content.markdown, new Map())
        : convertToContentRegions(content);
    const sourceSnapshot = content.sourceSnapshot != null ? ensureSourceSnapshot(content.sourceSnapshot) : null;
    const projected = projectRegions(
      regions,
      metadata?.title ?? content.title,
      sourceSnapshot ?? undefined,
      projectionOptions,
    );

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
  }
}

// --- Internals ---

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
    const dataDir = process.env["CITEMINE_DATA_DIR"] ?? "data";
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

/** Shared SQLite transaction: insert work + objects + views + library tag, collect pending embeddings */
function writeProjectedToSqlite(
  projected: ProjectedObject[],
  libraryId: string,
  workRow: {
    id: string;
    fileLocation: string;
    sourceMode: SourceMode;
    contentHash: string;
    title: string | null;
    doi: string | null;
    authors: string[] | undefined;
    year: number | null;
    journal: string | null;
    pdfUrl: string | null;
    titleFingerprint?: string | null;
    abstract?: string | null;
    citationCount?: number | null;
    isRetracted?: boolean | null;
    s2Id?: string | null;
    landingPageUrl?: string | null;
    publisherDomain?: string | null;
    impactFactor?: number | null;
    sciQuartile?: string | null;
    pmid?: string | null;
    pmcid?: string | null;
    arxivId?: string | null;
    volume?: string | null;
    issue?: string | null;
    pages?: string | null;
    paperType?: string | null;
    isOpenAccess?: boolean | null;
    language?: string | null;
    publisher?: string | null;
    primaryCategory?: string | null;
    sources?: string[] | null;
  },
): PendingEmbedding[] {
  const pendingEmbeddings: PendingEmbedding[] = [];

  const cachedQ = lookupCachedQuality(workRow.journal ?? undefined);

  db.transaction((tx) => {
    tx.insert(works)
      .values({
        id: workRow.id,
        fileLocation: workRow.fileLocation,
        sourceMode: workRow.sourceMode,
        contentHash: workRow.contentHash,
        embeddingStatus: "pending",
        title: workRow.title,
        doi: workRow.doi,
        authors: workRow.authors !== undefined ? JSON.stringify(workRow.authors) : null,
        year: workRow.year,
        journal: workRow.journal,
        pdfUrl: workRow.pdfUrl,
        titleFingerprint: workRow.titleFingerprint ?? null,
        sourceQuality: cachedQ.tier,
        abstract: workRow.abstract ?? null,
        citationCount: workRow.citationCount ?? null,
        isRetracted: workRow.isRetracted === true ? 1 : 0,
        s2Id: workRow.s2Id ?? null,
        landingPageUrl: workRow.landingPageUrl ?? null,
        publisherDomain: workRow.publisherDomain ?? null,
        impactFactor: workRow.impactFactor ?? cachedQ.impactFactor,
        sciQuartile: workRow.sciQuartile ?? cachedQ.sciQuartile,
        pmid: workRow.pmid ?? null,
        pmcid: workRow.pmcid ?? null,
        arxivId: workRow.arxivId ?? null,
        volume: workRow.volume ?? null,
        issue: workRow.issue ?? null,
        pages: workRow.pages ?? null,
        paperType: workRow.paperType ?? null,
        isOpenAccess: workRow.isOpenAccess === true ? 1 : 0,
        language: workRow.language ?? null,
        publisher: workRow.publisher ?? null,
        primaryCategory: workRow.primaryCategory ?? null,
        sources: workRow.sources != null && workRow.sources.length > 0 ? JSON.stringify(workRow.sources) : null,
      })
      .run();

    // Collect all values for batch insert (avoid 500+ individual INSERTs)
    const objValues: Array<typeof evidenceObjects.$inferInsert> = [];
    const viewValues: Array<typeof retrievalViews.$inferInsert> = [];

    for (const obj of projected) {
      const objectId = generateId();
      objValues.push({
        id: objectId,
        workId: workRow.id,
        objectType: obj.objectType,
        pageNum: obj.pageNum,
        sourcePage: obj.sourcePage,
        caption: obj.caption,
        semanticSummary: obj.semanticSummary,
        rawPayload: obj.rawPayload,
      });

      for (const view of obj.views) {
        const viewId = generateId();
        viewValues.push({
          id: viewId,
          workId: workRow.id,
          objectId,
          objectType: obj.objectType,
          viewType: view.viewType,
          pageNum: obj.pageNum,
          content: view.content,
          metadata: view.metadata,
        });

        if (shouldEmbed(view.viewType)) {
          pendingEmbeddings.push({
            viewId,
            objectId,
            workId: workRow.id,
            sourceMode: workRow.sourceMode,
            text: view.content,
            viewType: view.viewType,
            objectType: obj.objectType,
            pageNum: obj.pageNum,
            caption: obj.caption ?? "",
            metadata: view.metadata,
          });
        }
      }
    }

    // Batch insert with SQLite 999-variable guard (8 cols → 112 rows/batch)
    const OBJ_BATCH = 112;
    for (let i = 0; i < objValues.length; i += OBJ_BATCH) {
      tx.insert(evidenceObjects)
        .values(objValues.slice(i, i + OBJ_BATCH))
        .run();
    }
    const VIEW_BATCH = 112; // 8 cols → 112 rows/batch
    for (let i = 0; i < viewValues.length; i += VIEW_BATCH) {
      tx.insert(retrievalViews)
        .values(viewValues.slice(i, i + VIEW_BATCH))
        .run();
    }

    tx.insert(libraryWorks).values({ libraryId, workId: workRow.id }).onConflictDoNothing().run();
  });

  return pendingEmbeddings;
}

function shouldEmbed(viewType: string): boolean {
  return (
    viewType === "lexical_text" ||
    viewType === "caption_text" ||
    viewType === "keywords" ||
    viewType === "visual_embedding"
  );
}

import { generateId } from "@/Lib/IdGenerator";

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

/** Read quality tier from cache (populated during online search). No API call. */
function lookupCachedQuality(journal: string | undefined): {
  tier: number | null;
  impactFactor: number | null;
  sciQuartile: string | null;
} {
  if (journal === undefined) return { tier: null, impactFactor: null, sciQuartile: null };
  const row = db
    .select({
      qualityTier: journalQualityCache.qualityTier,
      impactFactor: journalQualityCache.impactFactor,
      sciQuartile: journalQualityCache.sciQuartile,
    })
    .from(journalQualityCache)
    .where(eq(journalQualityCache.journalName, journal.toLowerCase().trim()))
    .get();
  return {
    tier: row?.qualityTier ?? null,
    impactFactor: row?.impactFactor ?? null,
    sciQuartile: row?.sciQuartile ?? null,
  };
}
