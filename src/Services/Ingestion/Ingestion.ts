import { db } from "@/DB/Client";
import { getLanceDb } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews, journalQualityCache } from "@/DB/Schema";
import { getCurrentLibraryId } from "@/Services/Library";
import { parsePdf } from "@/Services/Ingestion/OCR";
import { embedTexts, embedVisual } from "@/Providers/LLM";
import { projectRegions } from "@/Services/Ingestion/ObjectProjection";
import { getSettings } from "@/Services/Settings";
import { withRetry } from "@/Lib/Retry";
import { InternalError } from "@/Lib/ApiError";
import type {
  IngestionInput,
  EmbeddingRecord,
  PendingEmbedding,
  IngestCoreResult,
  SourceMode,
} from "@/Types/Retrieval";
import type { EmbeddingConfig } from "@/Types/Settings";
import type { ExtractedFullText } from "@/Providers/FullText/types";
import { convertToContentRegions } from "@/Providers/FullText/types";

import {
  computeFileHash,
  ensureContentAddressed,
  getOcrCache,
  setOcrCache,
  contentPath,
} from "@/Services/Ingestion/ContentStore";

export type { PendingEmbedding, IngestCoreResult } from "@/Types/Retrieval";
import { eq, and, ne, inArray } from "drizzle-orm";
import { createHash } from "node:crypto";
import { unlinkSync, rmSync, existsSync } from "node:fs";
import { basename } from "node:path";
import { Semaphore } from "@/Lib/Semaphore";

const EMBED_BATCH_SIZE = 64;

/** Guard concurrent processing of identical content (same PDF via different search results) */
const activeHashes = new Map<string, string>();

/**
 * Per-library LanceDB write lock. LanceDB add() is not transactional —
 * concurrent writes to the same table can corrupt the index.
 * Different libraries can write in parallel (separate lock per libraryId).
 */
const lanceWriteLocks = new Map<string, Semaphore>();

function getLanceWriteLock(libraryId: string): Semaphore {
  let lock = lanceWriteLocks.get(libraryId);
  if (lock == null) {
    lock = new Semaphore(1);
    lanceWriteLocks.set(libraryId, lock);
  }
  return lock;
}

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

  console.log(
    `[Ingestion] Done: ${input.pdfPath} → ${result.objectCount} objects, ` +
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
): Promise<IngestCoreResult> {
  const { workId, pdfPath, sourceMode, metadata } = input;
  const timings: Record<string, number> = {};
  const libId = libraryId ?? getCurrentLibraryId();

  // 1. Content hash + content-addressed storage
  let t = Date.now();
  const contentHash = await computeFileHash(pdfPath);
  const canonicalPath = ensureContentAddressed(pdfPath, contentHash);

  const existing = db
    .select()
    .from(works)
    .where(and(eq(works.contentHash, contentHash), eq(works.libraryId, libId)))
    .get();
  if (existing !== undefined) {
    console.log(`[Ingestion] Duplicate skipped: ${canonicalPath} (hash=${contentHash.slice(0, 12)})`);
    return { workId: existing.id, isDuplicate: true, contentHash, objectCount: 0, pendingEmbeddings: [], timings };
  }
  const hashKey = `${libId}:${contentHash}`;
  const activeWorkId = activeHashes.get(hashKey);
  if (activeWorkId != null) {
    console.log(`[Ingestion] In-flight duplicate skipped: ${canonicalPath}`);
    return { workId: activeWorkId, isDuplicate: true, contentHash, objectCount: 0, pendingEmbeddings: [], timings };
  }
  activeHashes.set(hashKey, workId);
  timings["hash"] = Date.now() - t;

  try {
    // 2. OCR parse (cache-first)
    t = Date.now();
    const cachedRegions = getOcrCache(contentHash);
    let regions;
    if (cachedRegions != null) {
      regions = cachedRegions;
      console.log(`[Ingestion] OCR cache hit: ${contentHash.slice(0, 12)} (${cachedRegions.length} regions)`);
    } else {
      regions = await parsePdf(canonicalPath, onDegradation);
      setOcrCache(contentHash, regions);
      console.log(`[Ingestion] OCR cached: ${contentHash.slice(0, 12)} (${regions.length} regions)`);
    }
    timings["ocr"] = Date.now() - t;

    // 3. Object projection
    t = Date.now();
    const projected = projectRegions(regions);
    timings["projection"] = Date.now() - t;

    if (projected.length === 0) {
      throw new InternalError(`OCR produced zero usable regions for ${pdfPath}`);
    }

    // 4. SQLite writes (transactional — all-or-nothing for works + objects + views)
    t = Date.now();
    const pendingEmbeddings = writeProjectedToSqlite(projected, {
      id: workId,
      fileLocation: canonicalPath,
      libraryId: libId,
      sourceMode,
      contentHash,
      title: metadata?.title ?? null,
      doi: metadata?.doi ?? null,
      authors: metadata?.authors,
      year: metadata?.year ?? null,
      journal: metadata?.journal ?? null,
      pdfUrl: metadata?.pdfUrl ?? null,
      titleFingerprint: computeTitleFingerprint(metadata?.title, metadata?.authors, metadata?.year),
      abstract: metadata?.abstract ?? null,
      citationCount: metadata?.citationCount ?? null,
      isRetracted: metadata?.isRetracted ?? null,
      s2Id: metadata?.s2Id ?? null,
      landingPageUrl: metadata?.landingPageUrl ?? null,
      publisherDomain: metadata?.publisherDomain ?? null,
      impactFactor: metadata?.impactFactor ?? null,
      sciQuartile: metadata?.sciQuartile ?? null,
    });
    timings["sqlite"] = Date.now() - t;

    return { workId, isDuplicate: false, contentHash, objectCount: projected.length, pendingEmbeddings, timings };
  } finally {
    activeHashes.delete(`${libId}:${contentHash}`);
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
    metadata?: {
      title?: string;
      doi?: string;
      authors?: string[];
      year?: number;
      journal?: string;
      sourceUrl?: string;
      abstract?: string;
      citationCount?: number;
      isRetracted?: boolean;
      s2Id?: string;
      landingPageUrl?: string;
      publisherDomain?: string;
      impactFactor?: number;
      sciQuartile?: string;
    };
  },
  libraryId?: string,
): Promise<IngestCoreResult> {
  const { workId, content, sourceMode, metadata } = input;
  const timings: Record<string, number> = {};
  const libId = libraryId ?? getCurrentLibraryId();
  const fingerprint = computeTitleFingerprint(metadata?.title, metadata?.authors, metadata?.year);

  // 1. Content hash dedup (exact text match)
  let t = Date.now();
  const contentHash = createHash("sha256")
    .update(content.abstract + content.sections.map((s) => s.text).join(""))
    .digest("hex");

  const existing = db
    .select()
    .from(works)
    .where(and(eq(works.contentHash, contentHash), eq(works.libraryId, libId)))
    .get();
  if (existing !== undefined) {
    console.log(`[Ingestion] Duplicate skipped (fulltext): hash=${contentHash.slice(0, 12)}`);
    return { workId: existing.id, isDuplicate: true, contentHash, objectCount: 0, pendingEmbeddings: [], timings };
  }

  const hashKey = `${libId}:${contentHash}`;
  const activeWorkId = activeHashes.get(hashKey);
  if (activeWorkId != null) {
    console.log(`[Ingestion] In-flight duplicate skipped (fulltext): ${workId}`);
    return { workId: activeWorkId, isDuplicate: true, contentHash, objectCount: 0, pendingEmbeddings: [], timings };
  }
  activeHashes.set(hashKey, workId);
  timings["hash"] = Date.now() - t;

  try {
    // 2. Convert ExtractedFullText → ContentRegion[]
    t = Date.now();
    const regions = convertToContentRegions(content);
    timings["convert"] = Date.now() - t;

    // 3. Object projection
    t = Date.now();
    const projected = projectRegions(regions);
    timings["projection"] = Date.now() - t;

    if (projected.length === 0) {
      throw new InternalError(`Full-text extraction produced zero usable regions for ${workId}`);
    }

    // 4. SQLite writes (transactional)
    t = Date.now();
    const pendingEmbeddings = writeProjectedToSqlite(projected, {
      id: workId,
      fileLocation: metadata?.sourceUrl ?? content.sourceUrl,
      libraryId: libId,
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
    });
    timings["sqlite"] = Date.now() - t;

    return { workId, isDuplicate: false, contentHash, objectCount: projected.length, pendingEmbeddings, timings };
  } finally {
    activeHashes.delete(hashKey);
  }
}

/**
 * Embed a batch of candidates and write to LanceDB.
 * Handles candidates from multiple papers (mixed workIds).
 * Accepts optional embeddingConfig to use a consistent snapshot across the pipeline.
 */
export async function batchEmbedChunk(
  embeddings: PendingEmbedding[],
  embeddingConfig?: EmbeddingConfig,
): Promise<void> {
  const embedding = embeddingConfig ?? getSettings().embedding;
  const maxChars = embedding.maxInputChars;

  // Separate visual embeddings from text embeddings
  const textEmbeddings = embeddings.filter((e) => e.viewType !== "visual_embedding");
  const visualEmbeddings = embeddings.filter((e) => e.viewType === "visual_embedding");

  const expanded: { emb: PendingEmbedding; text: string }[] = [];
  for (const emb of textEmbeddings) {
    if (emb.text.trim().length === 0) continue;
    for (const text of chunkText(emb.text, maxChars)) {
      // Strip all whitespace and pipe separators — vLLM rejects strings with no real content
      if (text.trim().length === 0 || text.replace(/[|\s\-]/g, "").length === 0) continue;
      expanded.push({ emb, text });
    }
  }

  const allRecords: EmbeddingRecord[] = [];

  // Text embeddings (batched)
  for (let i = 0; i < expanded.length; i += EMBED_BATCH_SIZE) {
    const slice = expanded.slice(i, i + EMBED_BATCH_SIZE);
    const vectors = await withRetry(
      () =>
        embedTexts(
          slice.map((e) => e.text),
          embedding,
        ),
      { label: `embed batch ${Math.floor(i / EMBED_BATCH_SIZE) + 1}` },
    );

    if (vectors.length !== slice.length) {
      throw new InternalError(`Embedding count mismatch: expected ${slice.length}, got ${vectors.length}`);
    }

    for (let j = 0; j < slice.length; j++) {
      const item = slice[j];
      const vector = vectors[j];
      if (item === undefined || vector === undefined) {
        throw new InternalError(`Embedding batch mismatch at index ${j}`);
      }
      allRecords.push({
        id: item.emb.viewId,
        vector,
        objectId: item.emb.objectId,
        workId: item.emb.workId,
        libraryId: item.emb.libraryId,
        viewType: item.emb.viewType,
        objectType: item.emb.objectType,
        pageNum: item.emb.pageNum,
        caption: item.emb.caption,
        sourceMode: item.emb.sourceMode,
      });
    }
  }

  // Visual embeddings (one at a time — each needs image loading).
  // Best-effort: failures are silently skipped. Text embeddings are sufficient for retrieval;
  // visual embedding is additive. This also handles non-VL models gracefully.
  if (visualEmbeddings.length > 0) {
    for (const emb of visualEmbeddings) {
      try {
        const meta = emb.metadata != null ? (JSON.parse(emb.metadata) as { imagePath?: string }) : null;
        const imagePath = meta?.imagePath;
        if (imagePath == null) continue;

        const vector = await embedVisual(emb.text, imagePath, embedding);
        allRecords.push({
          id: emb.viewId,
          vector,
          objectId: emb.objectId,
          workId: emb.workId,
          libraryId: emb.libraryId,
          viewType: emb.viewType,
          objectType: emb.objectType,
          pageNum: emb.pageNum,
          caption: emb.caption,
          sourceMode: emb.sourceMode,
        });
      } catch (err) {
        console.warn(`[Embed] Visual embedding failed for ${emb.viewId}: ${(err as Error).message}`);
        // Fallback: text-only embedding with caption
        try {
          const vector = (await embedTexts([emb.text], embedding))[0];
          if (vector != null) {
            allRecords.push({
              id: emb.viewId,
              vector,
              objectId: emb.objectId,
              workId: emb.workId,
              libraryId: emb.libraryId,
              viewType: emb.viewType,
              objectType: emb.objectType,
              pageNum: emb.pageNum,
              caption: emb.caption,
              sourceMode: emb.sourceMode,
            });
          }
        } catch {
          /* visual embedding is best-effort — skip entirely */
        }
      }
    }
  }

  // Guard: filter out records whose works were deleted (e.g. library deleted mid-pipeline).
  // Check SQLite — if the work row is gone, skip LanceDB write for those records.
  const liveWorkIds = new Set(
    db
      .select({ id: works.id })
      .from(works)
      .where(inArray(works.id, [...new Set(allRecords.map((r) => r.workId))]))
      .all()
      .map((r) => r.id),
  );
  const liveRecords = allRecords.filter((r) => liveWorkIds.has(r.workId));
  if (liveRecords.length === 0) return;
  if (liveRecords.length < allRecords.length) {
    console.warn(`[Embed] Skipped ${allRecords.length - liveRecords.length} records for deleted works`);
  }

  // Per-library LanceDB write lock — prevents concurrent index corruption
  const libraryIds = [...new Set(liveRecords.map((r) => r.libraryId))];
  const locks = libraryIds.map((lid) => getLanceWriteLock(lid));
  for (const lock of locks) await lock.acquire();

  try {
    await withRetry(
      async () => {
        const lanceDb = await getLanceDb();
        try {
          const table = await lanceDb.openTable("embeddings");
          // mergeInsert: dedup by viewId — retry-safe (no duplicate vectors on retry)
          await table
            .mergeInsert("id")
            .whenMatchedUpdateAll()
            .whenNotMatchedInsertAll()
            .execute(liveRecords.map((r) => ({ ...r })));
        } catch {
          // Table doesn't exist yet — create it
          await lanceDb.createTable(
            "embeddings",
            liveRecords.map((r) => ({ ...r })),
          );
        }
      },
      { label: "LanceDB write" },
    );

    // Mark works as embedding-ready after successful LanceDB write
    const embeddedWorkIds = [...new Set(liveRecords.map((r) => r.workId))];
    if (embeddedWorkIds.length > 0) {
      db.update(works).set({ embeddingStatus: "ready" }).where(inArray(works.id, embeddedWorkIds)).run();
    }
  } finally {
    for (const lock of locks) lock.release();
  }
}

// --- Internals ---

/**
 * Remove partial DB records + file for a failed ingestion attempt.
 * Content-addressed files are only deleted if no other work references the same hash.
 */
export function cleanupFailedWork(workId: string, filePath: string, contentHash?: string): void {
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
      console.warn(`[Ingestion] Failed to delete content file ${canonical}: ${(err as Error).message}`);
    }
  } else if (resolvedHash == null) {
    // Hash unknown (ensureContentAddressed never ran) — use original path
    try {
      if (existsSync(filePath)) unlinkSync(filePath);
    } catch (err) {
      console.warn(`[Ingestion] Failed to delete source file ${filePath}: ${(err as Error).message}`);
    }
  }
  // resolvedHash != null && isContentShared → shared file, don't delete

  // Clean up extracted media directory (OCR images/tables)
  const mediaDir = `data/media/${basename(filePath).replace(/\.pdf$/i, "")}`;
  try {
    rmSync(mediaDir, { recursive: true, force: true });
  } catch {
    /* dir may not exist */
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
 * Remove orphan LanceDB vectors for works whose embedding failed partway.
 * Collects viewIds from SQLite before deletion, then deletes from LanceDB.
 */
export async function cleanupLanceDbForWorks(workIds: string[]): Promise<void> {
  if (workIds.length === 0) return;

  // Collect viewIds BEFORE they're deleted from SQLite
  const viewIds = db
    .select({ id: retrievalViews.id })
    .from(retrievalViews)
    .where(inArray(retrievalViews.workId, workIds))
    .all()
    .map((r) => r.id);

  if (viewIds.length === 0) return;

  try {
    const lanceDb = await getLanceDb();
    const tableNames = await lanceDb.tableNames();
    if (!tableNames.includes("embeddings")) return;

    const table = await lanceDb.openTable("embeddings");
    const BATCH_SIZE = 500;
    for (let i = 0; i < viewIds.length; i += BATCH_SIZE) {
      const safe = viewIds.slice(i, i + BATCH_SIZE).filter((id) => /^[\w-]+$/.test(id));
      if (safe.length === 0) continue;
      const inClause = safe.map((id) => `'${id}'`).join(", ");
      await table.delete(`id IN (${inClause})`);
    }
    console.log(`[Ingestion] Cleaned ${viewIds.length} orphan LanceDB vectors for ${workIds.length} failed works`);
  } catch (err) {
    // Best-effort — startup orphan cleanup will catch anything we miss
    console.warn(`[Ingestion] LanceDB orphan cleanup failed: ${(err as Error).message}`);
  }
}

/** Shared SQLite transaction: insert work + objects + views, collect pending embeddings */
function writeProjectedToSqlite(
  projected: import("@/Types/Retrieval").ProjectedObject[],
  workRow: {
    id: string;
    fileLocation: string;
    libraryId: string;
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
  },
): PendingEmbedding[] {
  const pendingEmbeddings: PendingEmbedding[] = [];

  db.transaction((tx) => {
    tx.insert(works)
      .values({
        id: workRow.id,
        fileLocation: workRow.fileLocation,
        libraryId: workRow.libraryId,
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
        sourceQuality: lookupCachedTier(workRow.journal ?? undefined),
        abstract: workRow.abstract ?? null,
        citationCount: workRow.citationCount ?? null,
        isRetracted: workRow.isRetracted ? 1 : 0,
        s2Id: workRow.s2Id ?? null,
        landingPageUrl: workRow.landingPageUrl ?? null,
        publisherDomain: workRow.publisherDomain ?? null,
        impactFactor: workRow.impactFactor ?? null,
        sciQuartile: workRow.sciQuartile ?? null,
      })
      .run();

    for (const obj of projected) {
      const objectId = generateId();

      tx.insert(evidenceObjects)
        .values({
          id: objectId,
          workId: workRow.id,
          objectType: obj.objectType,
          pageNum: obj.pageNum,
          caption: obj.caption,
          semanticSummary: obj.semanticSummary,
          rawPayload: obj.rawPayload,
        })
        .run();

      for (const view of obj.views) {
        const viewId = generateId();

        tx.insert(retrievalViews)
          .values({
            id: viewId,
            workId: workRow.id,
            objectId,
            objectType: obj.objectType,
            viewType: view.viewType,
            pageNum: obj.pageNum,
            content: view.content,
            metadata: view.metadata,
          })
          .run();

        if (shouldEmbed(view.viewType)) {
          pendingEmbeddings.push({
            viewId,
            objectId,
            workId: workRow.id,
            libraryId: workRow.libraryId,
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
  });

  return pendingEmbeddings;
}

function shouldEmbed(viewType: string): boolean {
  return (
    viewType === "lexical_text" ||
    viewType === "caption_text" ||
    viewType === "structure_summary" ||
    viewType === "keywords" ||
    viewType === "visual_embedding"
  );
}

function chunkText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const OVERLAP = 200;
  const chunks: string[] = [];
  let pos = 0;
  while (pos < text.length) {
    const end = Math.min(pos + maxChars, text.length);
    chunks.push(text.slice(pos, end));
    if (end >= text.length) break;
    pos = end - OVERLAP;
  }
  return chunks;
}

/**
 * Compute a title-based fingerprint for cross-source dedup.
 * Normalizes title (lowercase, strip non-alphanumeric) + year + first author last name.
 * Returns null if title is missing/empty or too short.
 */
export function computeTitleFingerprint(
  title: string | null | undefined,
  authors: string[] | undefined,
  year: number | null | undefined,
): string | null {
  if (title == null || title.length === 0) return null;
  const norm = title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  if (norm.length < 10) return null;
  const firstAuthor = authors?.[0]?.split(/\s+/).pop()?.toLowerCase() ?? "";
  return createHash("sha256")
    .update(`${norm}:${year ?? ""}:${firstAuthor}`)
    .digest("hex")
    .slice(0, 24);
}

function generateId(): string {
  return crypto.randomUUID();
}

/** Read quality tier from cache (populated during online search). No API call. */
function lookupCachedTier(journal: string | undefined): number | null {
  if (journal === undefined) return null;
  const row = db
    .select({ qualityTier: journalQualityCache.qualityTier })
    .from(journalQualityCache)
    .where(eq(journalQualityCache.journalName, journal.toLowerCase().trim()))
    .get();
  return row?.qualityTier ?? null;
}
