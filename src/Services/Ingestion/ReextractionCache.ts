import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { contentRegionSchema } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";

/**
 * Fetch cache for structured re-extraction: a dry run stores what it fetched and the real run that
 * follows reads it instead of fetching the same article a second time. It holds content regions,
 * as the OCR cache does for PDFs. Only successful fetches are stored, so a work that had no full
 * text is always checked again. The key covers everything that changes the fetched text: a code
 * version the caller supplies, the full-text settings and the work's identifiers.
 */

export interface FetchCacheOptions {
  dir: string;
  /** Caller-supplied code identity; any change invalidates every entry. */
  version: string;
  maxAgeMs: number;
}

const fetchCacheEntrySchema = z.object({
  key: z.string(),
  fetchedAt: z.number(),
  durationMs: z.number(),
  sourceUrl: z.string(),
  contentHash: z.string(),
  regions: z.array(contentRegionSchema),
});
export type FetchCacheEntry = z.infer<typeof fetchCacheEntrySchema>;

export function fetchCacheKey(version: string, inputs: unknown): string {
  return createHash("sha256").update(JSON.stringify({ version, inputs })).digest("hex");
}

function entryPath(opts: FetchCacheOptions, workId: string): string {
  return join(opts.dir, `${encodeURIComponent(workId)}.json`);
}

/** A fresh entry for this key, or null. An unreadable entry is a miss: the work is fetched again. */
export function readFetchCache(opts: FetchCacheOptions, workId: string, key: string): FetchCacheEntry | null {
  const file = entryPath(opts, workId);
  if (!existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    log.warn({ module: "ReextractionCache" }, `Unreadable entry ${file}, fetching again: ${(err as Error).message}`);
    return null;
  }
  const parsed = fetchCacheEntrySchema.safeParse(raw);
  if (!parsed.success) {
    log.warn({ module: "ReextractionCache" }, `Invalid entry ${file}, fetching again: ${parsed.error.message}`);
    return null;
  }
  if (parsed.data.key !== key || Date.now() - parsed.data.fetchedAt > opts.maxAgeMs) return null;
  return parsed.data;
}

export function writeFetchCache(opts: FetchCacheOptions, workId: string, entry: FetchCacheEntry): void {
  mkdirSync(opts.dir, { recursive: true });
  writeFileSync(entryPath(opts, workId), JSON.stringify(fetchCacheEntrySchema.parse(entry)));
}
