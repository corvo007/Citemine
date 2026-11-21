/**
 * Content type sniffing — distinguish PDF vs HTML response bodies by magic bytes.
 *
 * Why: Servers may misreport Content-Type (HTML login pages claiming
 * application/pdf, especially behind CF/Akamai). Sniffing before write-to-disk
 * fails fast and saves OCR time downstream.
 *
 * Algorithm:
 * - PDF: %PDF- magic anywhere in first 1024 bytes (PDF 1.7 §7.5.2 allows
 *   leading garbage bytes).
 * - HTML: skip BOM + leading whitespace, then case-insensitive match against
 *   common HTML markers in the next ~2KB.
 * - Three-state: "unknown" lets the caller decide (writeable binary blob vs
 *   reject as failure).
 *
 * References:
 * - WHATWG MIME Sniffing Standard: https://mimesniff.spec.whatwg.org/
 * - PDF 1.7 §7.5.2 header tolerance.
 */

const PDF_MAGIC = Uint8Array.of(0x25, 0x50, 0x44, 0x46, 0x2d); // %PDF-
const HTML_MARKERS = ["<!doctype html", "<html", "<head", "<body", "<script", "<meta"];

export type SniffedType = "pdf" | "html" | "unknown";

export function sniffContent(buf: Uint8Array): SniffedType {
  if (buf.length === 0) return "unknown";

  // PDF: magic in first 1024 bytes (PDF spec allows leading garbage)
  const head = buf.subarray(0, Math.min(buf.length, 1024));
  if (indexOfBytes(head, PDF_MAGIC) !== -1) return "pdf";

  // HTML: skip UTF-8 BOM + leading whitespace, lowercase-match next 2KB
  let start = 0;
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) start = 3;
  while (
    start < buf.length &&
    (buf[start] === 0x20 || buf[start] === 0x09 || buf[start] === 0x0a || buf[start] === 0x0d)
  ) {
    start++;
  }

  const sample = new TextDecoder("utf-8", { fatal: false })
    .decode(buf.subarray(start, Math.min(buf.length, start + 2048)))
    .toLowerCase();
  if (HTML_MARKERS.some((m) => sample.includes(m))) return "html";

  return "unknown";
}

function indexOfBytes(hay: Uint8Array, needle: Uint8Array): number {
  if (needle.length === 0 || hay.length < needle.length) return -1;
  outer: for (let i = 0; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}
