import { createHash, randomUUID } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  copyFileSync,
  renameSync,
  unlinkSync,
  linkSync,
} from "node:fs";
import { pipeline } from "node:stream/promises";
import { join, basename } from "node:path";
import { z } from "zod";
import { contentRegionSchema, type ContentRegion } from "@/Types/Retrieval";
import { DATA_DIR } from "@/DB/Client";
import { log } from "@/Lib/Logger";
import { validateSourceSnapshot, sourceSnapshotHash } from "@/Lib/SourceProvenance";
import { sourceHashSchema, type SourceSnapshot } from "@/Types/SourceProvenance";
import { OCR_CACHE_VERSION } from "@/Lib/Pipeline/PipelineConstants";

const PAPERS_DIR = join(DATA_DIR, "papers");
const OCR_CACHE_DIR = join(DATA_DIR, "ocr-cache");
const SOURCE_SNAPSHOTS_DIR = join(DATA_DIR, "source-snapshots");

/** Read only a digest-derived local path; malformed or changed snapshots cannot supply parents. */
export function readSourceSnapshot(
  sourceSha256: string,
  version: SourceSnapshot["version"] = 1,
): SourceSnapshot | null {
  if (!sourceHashSchema.safeParse(sourceSha256).success || ![1, 2, 3].includes(version)) return null;
  try {
    const value: unknown = JSON.parse(
      readFileSync(join(SOURCE_SNAPSHOTS_DIR, `${sourceSha256}.v${version}.json`), "utf8"),
    );
    const snapshot = validateSourceSnapshot(value);
    return snapshot?.sourceSha256 === sourceSha256 && snapshot.version === version ? snapshot : null;
  } catch {
    return null;
  }
}

/** Atomic no-replace publication: one source/version sidecar, never one copy per child. */
export function ensureSourceSnapshot(value: unknown): SourceSnapshot | null {
  const snapshot = validateSourceSnapshot(value);
  if (snapshot == null) return null;
  const canonical = join(SOURCE_SNAPSHOTS_DIR, `${snapshot.sourceSha256}.v${snapshot.version}.json`);
  const temporary = `${canonical}.${randomUUID()}.tmp`;
  try {
    mkdirSync(SOURCE_SNAPSHOTS_DIR, { recursive: true });
    if (!existsSync(canonical)) {
      writeFileSync(temporary, JSON.stringify(snapshot), { flag: "wx", mode: 0o600 });
      try {
        linkSync(temporary, canonical);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
    }
    const stored = readSourceSnapshot(snapshot.sourceSha256, snapshot.version);
    if (stored != null && sourceSnapshotHash(stored) === sourceSnapshotHash(snapshot)) return stored;
    log.warn({ module: "ContentStore" }, "Conflicting source snapshot; retaining children without parent links");
    return null;
  } catch (err) {
    log.warn(
      { module: "ContentStore" },
      `Source snapshot unavailable; retaining children without parent links: ${(err as Error).message}`,
    );
    return null;
  } finally {
    try {
      unlinkSync(temporary);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT")
        log.warn({ module: "ContentStore" }, "Source snapshot temporary-file cleanup failed");
    }
  }
}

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
      log.warn(
        { module: "ContentStore" },
        `Failed to remove duplicate source ${sourcePath}: ${(err as Error).message}`,
      );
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
      log.warn(
        { module: "ContentStore" },
        `Failed to remove source after copy ${sourcePath}: ${(err as Error).message}`,
      );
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

// ── OCR Cache (extracted regions + media, versioned) ─────

/** Bump when extraction or post-processing changes. A mismatch reruns the full OCR pipeline. */
const CACHE_VERSION = OCR_CACHE_VERSION;

const ocrRawPageSchema = z.object({
  pageNum: z.number(),
  pageSize: z.object({ width: z.number(), height: z.number() }),
  detections: z.array(
    z.object({
      label: z.string(),
      box: z.tuple([z.number(), z.number(), z.number(), z.number()]),
      confidence: z.number(),
    }),
  ),
  textLines: z.array(
    z.object({
      text: z.string(),
      x: z.number(),
      y: z.number(),
      w: z.number(),
      h: z.number(),
    }),
  ),
});
// ocrRawPageSchema kept in envelope for forward-compat reading

const ocrCacheEnvelopeSchema = z.object({
  version: z.number(),
  raw: z.object({ pages: z.array(ocrRawPageSchema) }).optional(),
  processed: z.array(contentRegionSchema),
});

/** Load cached OCR result. Returns null on version mismatch or cache miss. */
export function getOcrCache(contentHash: string): ContentRegion[] | null {
  const metaPath = join(OCR_CACHE_DIR, `${contentHash}.json`);
  if (!existsSync(metaPath)) return null;
  try {
    const data = JSON.parse(readFileSync(metaPath, "utf-8")) as unknown;
    const envelope = ocrCacheEnvelopeSchema.parse(data);
    if (envelope.version !== CACHE_VERSION) {
      log.info(
        { module: "ContentStore" },
        `Cache version mismatch (${envelope.version} vs ${CACHE_VERSION}) for ${contentHash.slice(0, 12)}, will re-OCR`,
      );
      return null;
    }
    return envelope.processed;
  } catch (err) {
    log.warn(
      { module: "ContentStore" },
      `Corrupt OCR cache for ${contentHash.slice(0, 12)}, will re-OCR: ${(err as Error).message}`,
    );
    return null;
  }
}

/** Persist OCR results and return regions pointing to the same versioned media used by cache hits. */
export function setOcrCache(contentHash: string, regions: ContentRegion[]): ContentRegion[] {
  // Old evidence may still reference previous images. Isolate new media instead
  // of reusing same-named crops from an earlier extraction version.
  const cacheDir = join(OCR_CACHE_DIR, contentHash, `v${CACHE_VERSION}`);
  mkdirSync(cacheDir, { recursive: true });

  const relocated = regions.map((r) => {
    if (r.imagePath == null) return r;
    const imgName = basename(r.imagePath);
    const cachedImg = join(cacheDir, imgName);
    try {
      if (!existsSync(cachedImg)) copyFileSync(r.imagePath, cachedImg);
    } catch (err) {
      log.warn({ module: "ContentStore" }, `Image cache copy failed for ${imgName}: ${(err as Error).message}`);
      return { ...r, imagePath: null };
    }
    return { ...r, imagePath: cachedImg };
  });

  const envelope = {
    version: CACHE_VERSION,
    processed: relocated,
  };

  mkdirSync(OCR_CACHE_DIR, { recursive: true });
  const metaPath = join(OCR_CACHE_DIR, `${contentHash}.json`);
  const tmpPath = `${metaPath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(envelope));
  renameSync(tmpPath, metaPath);
  return relocated;
}
