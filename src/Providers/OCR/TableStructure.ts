/* eslint-disable @typescript-eslint/no-non-null-assertion -- grid indices are bounded by validated rows and columns */
import { tableRowsToMarkdown, type TableCell } from "@/Lib/HtmlTable";
import type { NativeTextLine } from "@citemine/docext";
import type { BBox } from "@/Types/Retrieval";

function createCell(row: number, column: number) {
  return { row, column, rowSpan: 1, colSpan: 1, lines: [] as NativeTextLine[] };
}
type Cell = ReturnType<typeof createCell>;

/** Every character in the full layout region must have one cell owner. */
export function tableStructureToMarkdown(
  sourceRows: BBox[],
  sourceColumns: BBox[],
  headers: BBox[],
  spans: BBox[],
  textIndex: { linesInPdfBox(box: BBox): NativeTextLine[] },
  zoom: number,
  layoutBox: BBox,
): string {
  const rows = [...sourceRows].sort((a, b) => a.y1 - b.y1);
  const cols = [...sourceColumns].sort((a, b) => a.x1 - b.x1);
  if (!rows.length || !cols.length || cols.length > 256 || !Number.isFinite(zoom) || zoom <= 0) return "";
  const validBands = (bands: BBox[], start: "x1" | "y1", end: "x2" | "y2") =>
    bands.every((b, i) => {
      const previous = bands[i - 1];
      return (
        Number.isFinite(b[start]) &&
        Number.isFinite(b[end]) &&
        b[end] > b[start] &&
        (!previous ||
          Math.max(0, previous[end] - b[start]) <= Math.min(previous[end] - previous[start], b[end] - b[start]) * 0.1)
      );
    });
  if (!validBands(rows, "y1", "y2") || !validBands(cols, "x1", "x2")) return "";
  const owners: Cell[][] = rows.map((_, row) => cols.map((_, column) => createCell(row, column)));
  const claimed = new Set<Cell>();
  for (const span of spans) {
    const rr = rows.flatMap((r, i) => ((r.y1 + r.y2) / 2 >= span.y1 && (r.y1 + r.y2) / 2 <= span.y2 ? [i] : []));
    const cc = cols.flatMap((c, i) => ((c.x1 + c.x2) / 2 >= span.x1 && (c.x1 + c.x2) / 2 <= span.x2 ? [i] : []));
    if (!rr.length || !cc.length) return "";
    if (rr.length * cc.length === 1) continue;
    const owner = owners[rr[0]!]![cc[0]!]!;
    for (const r of rr)
      for (const c of cc) {
        if (claimed.has(owners[r]![c]!)) return "";
      }
    owner.rowSpan = rr.length;
    owner.colSpan = cc.length;
    for (const r of rr) for (const c of cc) owners[r]![c] = owner;
    claimed.add(owner);
  }
  const pdfBox: BBox = {
    x1: layoutBox.x1 / zoom,
    y1: layoutBox.y1 / zoom,
    x2: layoutBox.x2 / zoom,
    y2: layoutBox.y2 / zoom,
  };
  const cellAt = (x: number, y: number): Cell | undefined => {
    const candidates = new Set<Cell>();
    rows.forEach((r, ri) => {
      if (y < r.y1 || y > r.y2) return;
      cols.forEach((c, ci) => {
        if (x >= c.x1 && x <= c.x2) candidates.add(owners[ri]![ci]!);
      });
    });
    return candidates.size === 1 ? [...candidates][0] : undefined;
  };
  let assignedCharacters = 0;
  for (const line of textIndex.linesInPdfBox(pdfBox)) {
    if (line.text.trim().length === 0) continue;
    if (line.chars.length > 0) {
      const fragments = new Map<Cell, typeof line.chars>();
      for (const char of line.chars) {
        const x = char.x + char.w / 2,
          y = char.y + char.h / 2;
        if (x < pdfBox.x1 || x > pdfBox.x2 || y < pdfBox.y1 || y > pdfBox.y2) {
          // Prose extraction may already exclude this whole crossing line.
          if (char.text.trim().length > 0) return "";
          continue;
        }
        const cell = cellAt(x * zoom, y * zoom);
        if (cell == null) {
          if (char.text.trim().length > 0) return "";
          continue;
        }
        const fragment = fragments.get(cell) ?? [];
        fragment.push(char);
        fragments.set(cell, fragment);
        if (char.text.trim().length > 0) assignedCharacters++;
      }
      for (const [cell, chars] of fragments) {
        cell.lines.push({ ...line, chars, text: chars.map((c) => c.text).join("") });
      }
      continue;
    }
    const cell = cellAt((line.x + line.w / 2) * zoom, (line.y + line.h / 2) * zoom);
    if (cell == null) return "";
    const left = cols[cell.column]!.x1 / zoom,
      right = cols[cell.column + cell.colSpan - 1]!.x2 / zoom;
    const top = rows[cell.row]!.y1 / zoom,
      bottom = rows[cell.row + cell.rowSpan - 1]!.y2 / zoom;
    // Whole native lines cannot be split into cells without character coordinates.
    const coveredWidth = Math.max(0, Math.min(right, line.x + line.w) - Math.max(left, line.x));
    const coveredHeight = Math.max(0, Math.min(bottom, line.y + line.h) - Math.max(top, line.y));
    if (coveredWidth < line.w * 0.85 || coveredHeight < line.h * 0.85) return "";
    cell.lines.push(line);
    assignedCharacters += line.text.trim().length;
  }
  if (assignedCharacters === 0) return "";
  let headerCount = 0;
  for (const row of rows) {
    if (!headers.some((h) => (row.y1 + row.y2) / 2 >= h.y1 && (row.y1 + row.y2) / 2 <= h.y2)) break;
    headerCount++;
  }
  // A detected merged cell crossing the header/data boundary is not a safe header interpretation.
  for (const cell of claimed) if (cell.row < headerCount && cell.row + cell.rowSpan > headerCount) return "";
  const cells: TableCell[][] = owners.map((row, ri) =>
    row.flatMap((cell, ci) => {
      if (cell.row !== ri || cell.column !== ci) return [];
      const text = cell.lines
        .sort((a, b) => (Math.abs(a.y - b.y) > 2 ? a.y - b.y : a.x - b.x))
        .map((l) => l.text)
        .join(" ");
      return [{ text, column: ci, rowSpan: cell.rowSpan, colSpan: cell.colSpan }];
    }),
  );
  return tableRowsToMarkdown(cells, headerCount);
}
