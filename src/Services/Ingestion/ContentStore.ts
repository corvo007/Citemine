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
import { db } from "@/DB/Client";
import { works } from "@/DB/Schema";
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
  if (!hasContentFile(source.contentHash)) throw new Error(`Content file missing for hash: ${source.contentHash}`);

  const pdfPath = contentPath(source.contentHash);
  const newWorkId = `dr-copy-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const { ingestPaperCore } = await import("@/Services/Ingestion/Ingestion");
  const result = await ingestPaperCore(
    {
      workId: newWorkId,
      pdfPath,
      sourceMode: source.sourceMode as "local" | "online",
      metadata: {
        title: source.title ?? undefined,
        doi: source.doi ?? undefined,
        authors: source.authors != null ? (JSON.parse(source.authors) as string[]) : undefined,
        year: source.year ?? undefined,
        journal: source.journal ?? undefined,
      },
    },
    undefined,
    targetLibraryId,
  );

  return result.workId;
}
