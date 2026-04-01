/** Shared pipeline constants and helpers used by OnlineSearch and Library Operations. */

/** Maximum time to wait for search providers before proceeding with available results */
export const SEARCH_DEADLINE_MS = 10_000;

/** Number of embeddings to flush in a single batch */
export const EMBED_FLUSH_SIZE = 64;

/** PDF page rendering zoom factor (2x = 144 DPI). Used by mupdf and coordinate conversion. */
export const PDF_RENDER_ZOOM = 2.0;

/** Max concurrent paper acquisitions (download + fulltext + OCR + embed buffer) */
export const ACQUISITION_CONCURRENCY = 15;

/** Default output directory for downloaded online papers */
export const ONLINE_DIR = "data/papers/online";

/** Promise-based sleep helper */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
