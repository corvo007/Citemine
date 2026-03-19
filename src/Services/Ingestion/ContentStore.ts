import { createHash } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  copyFileSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { pipeline } from "node:stream/promises";
import { join, basename } from "node:path";
import { z } from "zod";
import { contentRegionSchema, type ContentRegion } from "@/Types/Retrieval";
import { db, getLanceDb } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews } from "@/DB/Schema";
import { eq } from "drizzle-orm";

const PAPERS_DIR = "data/papers";
const OCR_CACHE_DIR = "data/ocr-cache";

/** SHA-256 hash of file contents, hex-encoded */
export async function computeFileHash(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(filePath), hash);
  return hash.digest("hex");
}

/**
 * Move or deduplicate a PDF into content-addressed storage.
 * Returns the canonical path `data/papers/<hash>.pdf`.
 *
 * - If the hash-based file already exists: deletes `sourcePath`, returns existing.
 * - If not: renames `sourcePath` to hash-based path.
 */
export function ensureContentAddressed(sourcePath: string, contentHash: string): string {
  mkdirSync(PAPERS_DIR, { recursive: true });
  const canonical = join(PAPERS_DIR, `${contentHash}.pdf`);

  if (sourcePath === canonical) return canonical;

  if (existsSync(canonical)) {
    try {
      unlinkSync(sourcePath);
    } catch (err) {
      console.warn(`[ContentStore] Failed to remove duplicate source ${sourcePath}: ${(err as Error).message}`);
    }
    return canonical;
  }

  try {
    renameSync(sourcePath, canonical);
  } catch {
    // Cross-volume fallback
    copyFileSync(sourcePath, canonical);
    try {
      unlinkSync(sourcePath);
    } catch (err) {
      console.warn(`[ContentStore] Failed to remove source after copy ${sourcePath}: ${(err as Error).message}`);
    }
  }
  return canonical;
}

/**
 * Check if a content-addressed PDF exists without having the file.
 * Used for cross-library DOI dedup: we know the hash from another library's work row.
 */
export function hasContentFile(contentHash: string): boolean {
  return existsSync(join(PAPERS_DIR, `${contentHash}.pdf`));
}

/** Canonical path for a content-addressed PDF */
export function contentPath(contentHash: string): string {
  return join(PAPERS_DIR, `${contentHash}.pdf`);
}

// ── OCR Cache ──────────────────────────────────────────────

const ocrCacheSchema = z.array(contentRegionSchema);

/** Load cached OCR result. Returns null on cache miss. */
export function getOcrCache(contentHash: string): ContentRegion[] | null {
  const metaPath = join(OCR_CACHE_DIR, `${contentHash}.json`);
  if (!existsSync(metaPath)) return null;
  try {
    const raw = JSON.parse(readFileSync(metaPath, "utf-8")) as unknown;
    return ocrCacheSchema.parse(raw);
  } catch (err) {
    console.warn(
      `[ContentStore] Corrupt OCR cache for ${contentHash.slice(0, 12)}, will re-OCR: ${(err as Error).message}`,
    );
    return null;
  }
}

/** Persist OCR result to cache. Copies image files into cache dir for self-containment. */
export function setOcrCache(contentHash: string, regions: ContentRegion[]): void {
  const cacheDir = join(OCR_CACHE_DIR, contentHash);
  mkdirSync(cacheDir, { recursive: true });

  const relocated = regions.map((r) => {
    if (r.imagePath == null) return r;
    const imgName = basename(r.imagePath);
    const cachedImg = join(cacheDir, imgName);
    try {
      if (!existsSync(cachedImg)) copyFileSync(r.imagePath, cachedImg);
    } catch (err) {
      console.warn(`[ContentStore] Image cache copy failed for ${imgName}: ${(err as Error).message}`);
      return { ...r, imagePath: null };
    }
    return { ...r, imagePath: cachedImg };
  });

  // Atomic write: temp file + rename prevents corrupt cache on crash
  mkdirSync(OCR_CACHE_DIR, { recursive: true });
  const metaPath = join(OCR_CACHE_DIR, `${contentHash}.json`);
  const tmpPath = `${metaPath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(relocated));
  renameSync(tmpPath, metaPath);
}

// ── Cross-library Paper Copy ────────────────────────────────

/**
 * Copy a paper from one library to another using content-addressed storage.
 * OCR cache hit → ~3s (skips OCR entirely). Returns the new workId.
 *
 * Lazy-imports ingestPaperCore to avoid circular dependency
 * (ContentStore ← Ingestion ← ContentStore).
 */
export async function copyPaperToLibrary(sourceWorkId: string, targetLibraryId: string): Promise<string> {
  const source = db.select().from(works).where(eq(works.id, sourceWorkId)).get();
  if (source == null) throw new Error(`Source work not found: ${sourceWorkId}`);
  if (source.contentHash == null) throw new Error(`Source work has no contentHash: ${sourceWorkId}`);

  const newWorkId = `dr-copy-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  // ① Copy SQLite rows (works + evidenceObjects + retrievalViews)
  const srcObjects = db.select().from(evidenceObjects).where(eq(evidenceObjects.workId, sourceWorkId)).all();
  const srcViews = db.select().from(retrievalViews).where(eq(retrievalViews.workId, sourceWorkId)).all();

  // Build ID remapping: old objectId → new objectId
  const objectIdMap = new Map<string, string>();
  for (const obj of srcObjects) {
    objectIdMap.set(obj.id, `${newWorkId}-obj-${obj.id.slice(-8)}`);
  }

  db.transaction((tx) => {
    // Insert new work row
    tx.insert(works)
      .values({
        ...source,
        id: newWorkId,
        libraryId: targetLibraryId,
        embeddingStatus: "pending",
      })
      .run();

    // Insert evidence objects with new IDs
    for (const obj of srcObjects) {
      const newObjId = objectIdMap.get(obj.id)!;
      tx.insert(evidenceObjects)
        .values({ ...obj, id: newObjId, workId: newWorkId })
        .run();
    }

    // Insert retrieval views with remapped objectIds
    for (const view of srcViews) {
      const newObjId = objectIdMap.get(view.objectId) ?? view.objectId;
      tx.insert(retrievalViews)
        .values({
          ...view,
          id: `${newWorkId}-view-${view.id.slice(-8)}`,
          workId: newWorkId,
          objectId: newObjId,
        })
        .run();
    }
  });

  // ② Copy LanceDB vectors (query source vectors, re-add with new workId + libraryId)
  try {
    const lanceDb = await getLanceDb();
    const tableNames = await lanceDb.tableNames();
    if (tableNames.includes("embeddings")) {
      const table = await lanceDb.openTable("embeddings");
      // Use query() (no vector search) to fetch all rows for this workId
      const srcVectors = await table
        .query()
        .where(`workId = '${sourceWorkId.replace(/'/g, "''")}'`)
        .limit(10000)
        .toArray();

      if (srcVectors.length > 0) {
        const newVectors = srcVectors.map((row, i) => ({
          ...row,
          id: `${newWorkId}-v${i}`,
          workId: newWorkId,
          libraryId: targetLibraryId,
        }));
        await table.add(newVectors);
      }
    }
    // Mark as ready after successful vector copy
    db.update(works).set({ embeddingStatus: "ready" }).where(eq(works.id, newWorkId)).run();
  } catch (err) {
    console.warn(`[ContentStore] LanceDB copy failed for ${sourceWorkId}: ${(err as Error).message}`);
    // SQLite rows are still valid — embedding can be re-run later
  }

  return newWorkId;
}
