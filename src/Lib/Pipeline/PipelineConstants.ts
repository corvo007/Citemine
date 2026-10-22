/** Shared pipeline constants and helpers used by OnlineSearch and Library Operations. */

import { join } from "node:path";
import { DATA_DIR } from "@/DB/Client";

/** Maximum time to wait for search providers before proceeding with available results */
export const SEARCH_DEADLINE_MS = 10_000;

/** PDF page rendering zoom factor (2x = 144 DPI). Used by mupdf and coordinate conversion. */
export const PDF_RENDER_ZOOM = 2.0;

/** Extraction semantics and media namespace: wrapped-cell rows, bounded spans, flagged (never discarded) unresolved tables and glyphs, glyph-map symbol and ligature repair, composed accents, suspect symbol-font flags, Windows-1252 punctuation and ring degree signs, JATS-verified glyph map, font text over U+FFFD ActualText, layout-model reading order, line-break hyphens rejoined from the paper's own usage, unmapped text layers left to OCR, layout boxes from the fp32 CoreML ML Program path. */
export const OCR_CACHE_VERSION = 20;

/** Max concurrent paper acquisitions (download + fulltext + OCR + embed buffer) */
export const ACQUISITION_CONCURRENCY = 15;

/** Default output directory for downloaded online papers */
export const ONLINE_DIR = join(DATA_DIR, "papers", "online");

/** Promise-based sleep helper */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
