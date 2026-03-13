import { db } from "@/DB/Client";
import { getLanceDb } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews, journalQualityCache } from "@/DB/Schema";
import { parsePdf } from "@/Services/Ingestion/OCR";
import { embedTexts } from "@/Providers/LLM";
import { projectRegions } from "@/Services/Ingestion/ObjectProjection";
import { getSettings } from "@/Services/Settings";
import { withRetry } from "@/Lib/Retry";
import type { IngestionInput, EmbeddingRecord } from "@/Types/Retrieval";
import { eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { unlinkSync } from "node:fs";

const EMBED_BATCH_SIZE = 64;
const MAX_EMBED_CHARS = 6000;

/** Guard concurrent processing of identical content (same PDF via different search results) */
const activeHashes = new Set<string>();

/** Embedding candidate with paper context (for cross-paper batching) */
export interface PendingEmbedding {
  viewId: string;
  objectId: string;
  workId: string;
  sourceMode: string;
  text: string;
  viewType: string;
  objectType: string;
  pageNum: number;
  caption: string;
}

/** Result from core ingestion (without embedding) */
export interface IngestCoreResult {
  workId: string;
  isDuplicate: boolean;
  objectCount: number;
  pendingEmbeddings: PendingEmbedding[];
  timings: Record<string, number>;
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
): Promise<IngestCoreResult> {
  const { workId, pdfPath, sourceMode, metadata } = input;
  const timings: Record<string, number> = {};

  // 1. Content hash dedup
  let t = Date.now();
  const contentHash = await computeFileHash(pdfPath);
  const existing = db.select().from(works).where(eq(works.contentHash, contentHash)).get();
  if (existing !== undefined) {
    console.log(`[Ingestion] Duplicate skipped: ${pdfPath} (hash=${contentHash.slice(0, 12)})`);
    return { workId: existing.id, isDuplicate: true, objectCount: 0, pendingEmbeddings: [], timings };
  }
  if (activeHashes.has(contentHash)) {
    console.log(`[Ingestion] In-flight duplicate skipped: ${pdfPath}`);
    return { workId, isDuplicate: true, objectCount: 0, pendingEmbeddings: [], timings };
  }
  activeHashes.add(contentHash);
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

    // 4. SQLite writes (no transaction — eventual consistency, orphans cleaned by caller)
    const pendingEmbeddings: PendingEmbedding[] = [];
    t = Date.now();

    db.insert(works)
      .values({
        id: workId,
        fileLocation: pdfPath,
        sourceMode,
        contentHash,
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

      db.insert(evidenceObjects)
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

        db.insert(retrievalViews)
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
            sourceMode,
            text: view.content,
            viewType: view.viewType,
            objectType: obj.objectType,
            pageNum: obj.pageNum,
            caption: obj.caption ?? "",
          });
        }
      }
    }

    timings["sqlite"] = Date.now() - t;

    return { workId, isDuplicate: false, objectCount: projected.length, pendingEmbeddings, timings };
  } finally {
    activeHashes.delete(contentHash);
  }
}

/**
 * Embed a batch of candidates and write to LanceDB.
 * Handles candidates from multiple papers (mixed workIds).
 */
export async function batchEmbedChunk(embeddings: PendingEmbedding[]): Promise<void> {
  const expanded: { emb: PendingEmbedding; text: string }[] = [];
  for (const emb of embeddings) {
    for (const text of chunkText(emb.text, MAX_EMBED_CHARS)) {
      expanded.push({ emb, text });
    }
  }

  const allRecords: EmbeddingRecord[] = [];

  for (let i = 0; i < expanded.length; i += EMBED_BATCH_SIZE) {
    const slice = expanded.slice(i, i + EMBED_BATCH_SIZE);
    const vectors = await withRetry(
      () =>
        embedTexts(
          slice.map((e) => e.text),
          getSettings().embedding,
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
        viewType: item.emb.viewType,
        objectType: item.emb.objectType,
        pageNum: item.emb.pageNum,
        caption: item.emb.caption,
        sourceMode: item.emb.sourceMode,
      });
    }
  }

  await withRetry(
    async () => {
      const lanceDb = await getLanceDb();
      const tableNames = await lanceDb.tableNames();
      if (tableNames.includes("embeddings")) {
        const table = await lanceDb.openTable("embeddings");
        await table.add(allRecords.map((r) => ({ ...r })));
      } else {
        await lanceDb.createTable(
          "embeddings",
          allRecords.map((r) => ({ ...r })),
        );
      }
    },
    { label: "LanceDB write" },
  );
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
}

function shouldEmbed(viewType: string): boolean {
  return (
    viewType === "lexical_text" ||
    viewType === "caption_text" ||
    viewType === "structure_summary" ||
    viewType === "keywords"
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

async function computeFileHash(path: string): Promise<string> {
  const buffer = await readFile(path);
  const hash = createHash("sha256");
  hash.update(buffer);
  return hash.digest("hex");
}

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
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
