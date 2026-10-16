import type { ExtractedFullText } from "./types";

/** Preserve the publisher-supplied PDF text, including degraded symbols, without guessing repairs. */
export function splitJatsPdfText(
  text: string,
  firstPage: string,
  lastPage: string,
  nodeIndex: number,
): ExtractedFullText["sections"] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const first = /^\d+$/.test(firstPage) ? Number(firstPage) : NaN;
  const last = /^\d+$/.test(lastPage) ? Number(lastPage) : NaN;
  const boundaries: Array<{ line: number; page: number }> = [];
  let expected = first;
  if (Number.isSafeInteger(first) && Number.isSafeInteger(last) && last >= first) {
    for (const [line, value] of lines.entries()) {
      if (expected <= last && value.trim() === String(expected)) {
        boundaries.push({ line, page: expected++ });
      }
    }
  }
  // A sequence of bare integers can be table data. Only infer page boundaries
  // when repeated running heads corroborate every marker after the first.
  const headers = boundaries.slice(1).map(({ line }) => lines[line - 1]?.trim() ?? "");
  const repeatedHeaders =
    headers.length >= 2 &&
    headers.every((header) => /[\p{L}]/u.test(header) && headers.filter((other) => other === header).length >= 2);
  if (boundaries.length === 0 || expected !== last + 1 || (boundaries[0]?.line ?? Infinity) > 5 || !repeatedHeaders) {
    return text.trim() ? [{ heading: `PMC PDF text ${nodeIndex} (source lines 1–${lines.length})`, text }] : [];
  }
  return boundaries.map((boundary, i) => {
    const start = i === 0 ? 0 : boundary.line;
    const end = boundaries[i + 1]?.line ?? lines.length;
    return {
      heading: `PMC PDF printed page ${boundary.page} (source lines ${start + 1}–${end})`,
      text: lines.slice(start, end).join("\n"),
    };
  });
}
