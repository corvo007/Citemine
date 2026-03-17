import { db } from "@/DB/Client";
import { getLanceDb } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews, journalQualityCache } from "@/DB/Schema";
import { getCurrentLibraryId } from "@/Services/Library";
import { parsePdf } from "@/Services/Ingestion/OCR";
import { embedTexts } from "@/Providers/LLM";
import { projectRegions } from "@/Services/Ingestion/ObjectProjection";
import { getSettings } from "@/Services/Settings";
import { withRetry } from "@/Lib/Retry";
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

export type { PendingEmbedding, IngestCoreResult } from "@/Types/Retrieval";
import { eq, and, inArray } from "drizzle-orm";
import { createHash } from "node:crypto";
import { unlinkSync, rmSync } from "node:fs";
import { basename } from "node:path";

const EMBED_BATCH_SIZE = 64;

/** Guard concurrent processing of identical content (same PDF via different search results) */
const activeHashes = new Map<string, string>();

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

  // 1. Content hash dedup (within current library)
  let t = Date.now();
  const contentHash = await computeFileHash(pdfPath);
  const existing = db
    .select()
    .from(works)
    .where(and(eq(works.contentHash, contentHash), eq(works.libraryId, libId)))
    .get();
  if (existing !== undefined) {
    console.log(`[Ingestion] Duplicate skipped: ${pdfPath} (hash=${contentHash.slice(0, 12)})`);
    return { workId: existing.id, isDuplicate: true, objectCount: 0, pendingEmbeddings: [], timings };
  }
  const hashKey = `${libId}:${contentHash}`;
  const activeWorkId = activeHashes.get(hashKey);
  if (activeWorkId != null) {
    console.log(`[Ingestion] In-flight duplicate skipped: ${pdfPath}`);
    return { workId: activeWorkId, isDuplicate: true, objectCount: 0, pendingEmbeddings: [], timings };
  }
  activeHashes.set(hashKey, workId);
  timings["hash"] = Date.now() - t;

  try {
    // 2. OCR parse
    t = Date.now();
    const regions = await parsePdf(pdfPath, onDegradation);
    timings["ocr"] = Date.now() - t;

    // 3. Object projection
    t = Date.now();
    const projected = projectRegions(regions);
    timings["projection"] = Date.now() - t;

    if (projected.length === 0) {
      throw new Error(`OCR produced zero usable regions for ${pdfPath}`);
    }

    // 4. SQLite writes (transactional — all-or-nothing for works + objects + views)
    const pendingEmbeddings: PendingEmbedding[] = [];
    t = Date.now();

    db.transaction((tx) => {
      tx.insert(works)
        .values({
          id: workId,
          fileLocation: pdfPath,
          libraryId: libId,
          sourceMode,
          contentHash,
          embeddingStatus: "pending",
          title: metadata?.title ?? null,
          doi: metadata?.doi ?? null,
          authors: metadata?.authors !== undefined ? JSON.stringify(metadata.authors) : null,
          year: metadata?.year ?? null,
          journal: metadata?.journal ?? null,
          pdfUrl: metadata?.pdfUrl ?? null,
          sourceQuality: lookupCachedTier(metadata?.journal),
        })
        .run();

      for (const obj of projected) {
        const objectId = generateId();

        tx.insert(evidenceObjects)
          .values({
            id: objectId,
            workId,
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
              workId,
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
              workId,
              libraryId: libId,
              sourceMode,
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

    timings["sqlite"] = Date.now() - t;

    return { workId, isDuplicate: false, objectCount: projected.length, pendingEmbeddings, timings };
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
    };
  },
  libraryId?: string,
): Promise<IngestCoreResult> {
  const { workId, content, sourceMode, metadata } = input;
  const timings: Record<string, number> = {};
  const libId = libraryId ?? getCurrentLibraryId();

  // 1. Content hash from extracted text (not from a file)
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
    return { workId: existing.id, isDuplicate: true, objectCount: 0, pendingEmbeddings: [], timings };
  }

  const hashKey = `${libId}:${contentHash}`;
  const activeWorkId = activeHashes.get(hashKey);
  if (activeWorkId != null) {
    console.log(`[Ingestion] In-flight duplicate skipped (fulltext): ${workId}`);
    return { workId: activeWorkId, isDuplicate: true, objectCount: 0, pendingEmbeddings: [], timings };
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
      throw new Error(`Full-text extraction produced zero usable regions for ${workId}`);
    }

    // 4. SQLite writes (transactional)
    const pendingEmbeddings: PendingEmbedding[] = [];
    t = Date.now();

    db.transaction((tx) => {
      tx.insert(works)
        .values({
          id: workId,
          fileLocation: metadata?.sourceUrl ?? content.sourceUrl,
          libraryId: libId,
          sourceMode,
          contentHash,
          embeddingStatus: "pending",
          title: metadata?.title ?? content.title ?? null,
          doi: metadata?.doi ?? null,
          authors: metadata?.authors !== undefined ? JSON.stringify(metadata.authors) : null,
          year: metadata?.year ?? null,
          journal: metadata?.journal ?? null,
          pdfUrl: null,
          sourceQuality: lookupCachedTier(metadata?.journal),
        })
        .run();

      for (const obj of projected) {
        const objectId = generateId();

        tx.insert(evidenceObjects)
          .values({
            id: objectId,
            workId,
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
              workId,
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
              workId,
              libraryId: libId,
              sourceMode,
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

    timings["sqlite"] = Date.now() - t;

    return { workId, isDuplicate: false, objectCount: projected.length, pendingEmbeddings, timings };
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
    for (const text of chunkText(emb.text, maxChars)) {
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
      throw new Error(`Embedding count mismatch: expected ${slice.length}, got ${vectors.length}`);
    }

    for (let j = 0; j < slice.length; j++) {
      const item = slice[j];
      const vector = vectors[j];
      if (item === undefined || vector === undefined) {
        throw new Error(`Embedding batch mismatch at index ${j}`);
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
    const { embedVisual } = await import("@/Providers/LLM");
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

  await withRetry(
    async () => {
      const lanceDb = await getLanceDb();
      try {
        const table = await lanceDb.openTable("embeddings");
        await table.add(liveRecords.map((r) => ({ ...r })));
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
}

// --- Internals ---

/**
 * Remove partial DB records + file for a failed ingestion attempt.
 * Called by the online pipeline to achieve eventual consistency.
 */
export function cleanupFailedWork(workId: string, filePath: string): void {
  db.delete(retrievalViews).where(eq(retrievalViews.workId, workId)).run();
  db.delete(evidenceObjects).where(eq(evidenceObjects.workId, workId)).run();
  db.delete(works).where(eq(works.id, workId)).run();

  try {
    unlinkSync(filePath);
  } catch {
    /* file may not exist */
  }

  // Clean up extracted media directory (OCR images/tables)
  const mediaDir = `data/media/${basename(filePath).replace(/\.pdf$/i, "")}`;
  try {
    rmSync(mediaDir, { recursive: true, force: true });
  } catch {
    /* dir may not exist */
  }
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

async function computeFileHash(filePath: string): Promise<string> {
  const { createReadStream } = await import("node:fs");
  const { pipeline } = await import("node:stream/promises");
  const hash = createHash("sha256");
  await pipeline(createReadStream(filePath), hash);
  return hash.digest("hex");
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
