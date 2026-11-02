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
  statSync,
  rmSync,
  readdirSync,
  openSync,
  readSync,
  closeSync,
} from "node:fs";
import { pipeline } from "node:stream/promises";
import { join, basename, resolve, isAbsolute, relative, sep } from "node:path";
import { z } from "zod";
import { contentRegionSchema, type ContentRegion } from "@/Types/Retrieval";
import { DATA_DIR } from "@/DB/Client";
import { log } from "@/Lib/Logger";
import { isLocalPdfLocation } from "@/Lib/StoredPdfUrl";
import { OCR_CACHE_VERSION } from "@/Lib/Pipeline/PipelineConstants";

const PAPERS_DIR = join(DATA_DIR, "papers");
const OCR_CACHE_DIR = join(DATA_DIR, "ocr-cache");

/**
 * Where a PDF waits until ingestion moves it into the store, its first step: online downloads,
 * uploads, Zotero copies, browser-connector imports. One still here when its run is over was never
 * ingested.
 */
export const STAGING_DIRS = {
  online: join(PAPERS_DIR, "online"),
  upload: join(PAPERS_DIR, "local"),
  zotero: join(PAPERS_DIR, "zotero"),
  browser: join(DATA_DIR, "browser-downloads"),
} as const;

/** Remove a staged PDF its run did not ingest. Anything outside the staging dirs (the store) is left alone. */
export function discardStagedPdf(path: string): void {
  if (path === "" || !isStaged(path) || !existsSync(path)) return;
  try {
    rmSync(path, { force: true });
  } catch (err) {
    log.warn({ module: "ContentStore" }, `Could not remove the staged ${path}: ${(err as Error).message}`);
  }
}

/** Empty the staging dirs at startup, when no run is under way to ingest them. Returns how many entries went. */
export function clearStagingDirs(): number {
  let removed = 0;
  for (const dir of Object.values(STAGING_DIRS)) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      try {
        rmSync(join(dir, name), { recursive: true, force: true });
        removed++;
      } catch (err) {
        log.warn({ module: "ContentStore" }, `Could not remove the staged ${name}: ${(err as Error).message}`);
      }
    }
  }
  return removed;
}

function isStaged(path: string): boolean {
  const abs = resolve(path);
  return Object.values(STAGING_DIRS).some((dir) => abs.startsWith(dir + sep));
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

  if (resolve(sourcePath) === resolve(canonical)) return canonical;

  if (existsSync(canonical)) {
    // Aliases (including symlinks and hard links) may refer to the stored PDF itself.
    const sourceInfo = statSync(sourcePath);
    const canonicalInfo = statSync(canonical);
    if (sourceInfo.dev === canonicalInfo.dev && sourceInfo.ino === canonicalInfo.ino) return canonical;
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

const URL_LOCATION = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * A path as works.file_location stores it: inside the data directory, relative to it with "/"
 * separators (papers/<hash>.pdf), so the data directory can move between machines and systems.
 * URLs, empty values and paths outside the data directory are kept as they are.
 */
export function toStoredLocation(path: string): string {
  if (path === "" || URL_LOCATION.test(path) || !isAbsolute(path)) return path;
  const rel = relative(DATA_DIR, path);
  return rel.startsWith("..") || isAbsolute(rel) ? path : rel.split(sep).join("/");
}

/** The file a stored location names, or null when it names none (a URL, or nothing). */
export function fromStoredLocation(location: string): string | null {
  if (location === "" || URL_LOCATION.test(location)) return null;
  return isAbsolute(location) ? location : join(DATA_DIR, ...location.split("/"));
}

/** Whether a work's stored location is a PDF on disk now: a record can outlive its file (one lost in a move). */
export function storedPdfExists(location: string | null): boolean {
  if (location == null || !isLocalPdfLocation(location)) return false;
  const path = fromStoredLocation(location);
  return path != null && existsSync(path);
}

/**
 * Delete a content hash's PDF and extracted media once its work is gone. Returns whether there was a
 * PDF (full-text works hash their text and store none). Its OCR cache stays (user 11-02): keyed by the
 * PDF's content and the extraction version, it serves the same PDF ingested again (a paper removed and
 * re-added, an ingestion retried); entries of earlier versions go at startup (pruneStaleOcrCache).
 */
export function removeContentFiles(contentHash: string): boolean {
  const hadPdf = existsSync(contentPath(contentHash));
  for (const path of [contentPath(contentHash), join(DATA_DIR, "media", contentHash)]) {
    try {
      rmSync(path, { recursive: true, force: true });
    } catch (err) {
      log.warn({ module: "ContentStore" }, `Could not remove ${path}: ${(err as Error).message}`);
    }
  }
  return hadPdf;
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

/**
 * The version a cache file was written with, from its head: setOcrCache writes `{"version":N,` first;
 * the earliest versions wrote `{"version": N,` or pretty-printed JSON with CRLF.
 */
function cachedVersion(metaPath: string): number | null {
  const head = Buffer.alloc(64);
  const fd = openSync(metaPath, "r");
  try {
    readSync(fd, head, 0, head.length, 0);
  } finally {
    closeSync(fd);
  }
  const match = /^\{\s*"version"\s*:\s*(\d+)\s*[,}]/.exec(head.toString("utf8"));
  return match == null ? null : Number(match[1]);
}

/**
 * Remove OCR cache entries from earlier extraction versions: a version mismatch always extracts again
 * (getOcrCache), so they can never be read. Whether a paper holds the content does not matter for the
 * regions. Crops are `<hash>/v<N>/` (the earliest versions wrote them straight into `<hash>/`); earlier
 * ones stay while a work holds the content, since evidence written with images on may point into them.
 * Returns how many entries (cache files, crop folders, loose crops) and bytes went.
 */
export function pruneStaleOcrCache(heldHashes: ReadonlySet<string>): { entries: number; bytes: number } {
  if (!existsSync(OCR_CACHE_DIR)) return { entries: 0, bytes: 0 };
  let entries = 0;
  let bytes = 0;
  const remove = (path: string): void => {
    try {
      const size = sizeOf(path);
      rmSync(path, { recursive: true, force: true });
      entries += 1;
      bytes += size;
    } catch (err) {
      log.warn({ module: "ContentStore" }, `Could not remove stale OCR cache ${path}: ${(err as Error).message}`);
    }
  };
  for (const name of readdirSync(OCR_CACHE_DIR)) {
    const path = join(OCR_CACHE_DIR, name);
    if (name.endsWith(".json")) {
      const version = cachedVersion(path);
      if (version != null && version !== CACHE_VERSION) remove(path);
      continue;
    }
    if (heldHashes.has(name) || !statSync(path).isDirectory()) continue;
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const version = /^v(\d+)$/.exec(entry.name)?.[1];
      const stale = entry.isDirectory() ? version != null && Number(version) !== CACHE_VERSION : true;
      if (stale) remove(join(path, entry.name));
    }
    if (readdirSync(path).length === 0) rmSync(path, { recursive: true, force: true });
  }
  return { entries, bytes };
}

function sizeOf(path: string): number {
  const stat = statSync(path);
  if (!stat.isDirectory()) return stat.size;
  return readdirSync(path).reduce((total, name) => total + sizeOf(join(path, name)), 0);
}
