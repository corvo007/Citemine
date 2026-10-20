/* eslint-disable @typescript-eslint/no-non-null-assertion -- grid indices are bounded by validated rows and columns */
import { tableRowsToMarkdown, type TableCell } from "@/Lib/HtmlTable";
import type { NativeTextLine } from "@citemine/docext";
import type { BBox } from "@/Types/Retrieval";

function createCell(row: number, column: number) {
  return { row, column, rowSpan: 1, colSpan: 1, lines: [] as NativeTextLine[] };
}
type Cell = ReturnType<typeof createCell>;

/** Reconstruct missing model bands from aligned PDF text runs. */
function reconstructBands(lines: NativeTextLine[], zoom: number) {
  const grouped: NativeTextLine[][] = [];
  for (const line of [...lines].sort((a, b) => a.y + a.h / 2 - b.y - b.h / 2)) {
    const center = line.y + line.h / 2;
    const row = grouped.find((group) => group.some((other) => center >= other.y && center <= other.y + other.h));
    if (row == null) grouped.push([line]);
    else row.push(line);
  }
  const boxes = grouped.map((group) => ({
    x1: Math.min(...group.map((line) => line.x)) * zoom,
    y1: Math.min(...group.map((line) => line.y)) * zoom,
    x2: Math.max(...group.map((line) => line.x + line.w)) * zoom,
    y2: Math.max(...group.map((line) => line.y + line.h)) * zoom,
  }));
  // The row with most separate runs supplies column anchors; spanning titles do not.
  const anchors = [...grouped].sort((a, b) => b.length - a.length)[0] ?? [];
  const columns = [...anchors]
    .sort((a, b) => a.x - b.x)
    .map((line) => ({
      x1: line.x * zoom,
      x2: (line.x + line.w) * zoom,
      y1: boxes[0]?.y1 ?? 0,
      y2: boxes.at(-1)?.y2 ?? 0,
    }));
  return { rows: boxes, columns };
}

/** Reconstruct the grid and assign complete native text runs to single cell owners. */
export function tableStructureToMarkdown(
  sourceRows: BBox[],
  sourceColumns: BBox[],
  headers: BBox[],
  spans: BBox[],
  textIndex: { linesInPdfBox(box: BBox): NativeTextLine[] },
  zoom: number,
  layoutBox: BBox,
): string {
  if (!Number.isFinite(zoom) || zoom <= 0) throw new Error("Invalid table coordinate scale.");
  const pdfBox: BBox = {
    x1: layoutBox.x1 / zoom,
    y1: layoutBox.y1 / zoom,
    x2: layoutBox.x2 / zoom,
    y2: layoutBox.y2 / zoom,
  };
  const lines = textIndex.linesInPdfBox(pdfBox).filter((line) => line.text.trim().length > 0);
  if (lines.length === 0) throw new Error("Table has no readable PDF text; OCR is required to reconstruct it.");
  const validBands = (bands: BBox[], start: "x1" | "y1", end: "x2" | "y2") =>
    bands.filter((b) => Number.isFinite(b[start]) && Number.isFinite(b[end]) && b[end] > b[start]);
  const inferred = reconstructBands(lines, zoom);
  const detectedRows = validBands(sourceRows, "y1", "y2");
  const detectedColumns = validBands(sourceColumns, "x1", "x2");
  const rows = (detectedRows.length > 0 ? detectedRows : inferred.rows).sort((a, b) => a.y1 - b.y1);
  const cols = (detectedColumns.length > 0 ? detectedColumns : inferred.columns).sort((a, b) => a.x1 - b.x1);
  if (!rows.length || !cols.length)
    throw new Error("Table has no readable PDF text; OCR is required to reconstruct it.");
  if (cols.length > 256) throw new Error("Table exceeds the Markdown formatter's 256-column limit.");
  const owners: Cell[][] = rows.map((_, row) => cols.map((_, column) => createCell(row, column)));
  const claimed = new Set<Cell>();
  for (const span of spans) {
    const rr = rows.flatMap((r, i) => ((r.y1 + r.y2) / 2 >= span.y1 && (r.y1 + r.y2) / 2 <= span.y2 ? [i] : []));
    const cc = cols.flatMap((c, i) => ((c.x1 + c.x2) / 2 >= span.x1 && (c.x1 + c.x2) / 2 <= span.x2 ? [i] : []));
    if (!rr.length || !cc.length) continue;
    if (rr.length * cc.length === 1) continue;
    const owner = owners[rr[0]!]![cc[0]!]!;
    // A conflicting span does not invalidate the underlying rows and columns.
    if (rr.some((r) => cc.some((c) => claimed.has(owners[r]![c]!)))) continue;
    owner.rowSpan = rr.length;
    owner.colSpan = cc.length;
    for (const r of rr) for (const c of cc) owners[r]![c] = owner;
    claimed.add(owner);
  }
  const cellAt = (x: number, y: number): Cell => {
    // Partition both overlaps and gaps once, instead of requiring perfect model boxes.
    const ri = rows.findIndex((r, i) => i === rows.length - 1 || y < (r.y2 + rows[i + 1]!.y1) / 2);
    const ci = cols.findIndex((c, i) => i === cols.length - 1 || x < (c.x2 + cols[i + 1]!.x1) / 2);
    return owners[ri]![ci]!;
  };
  for (const line of lines) {
    if (line.chars.length > 0 && line.chars.map((char) => char.text).join("") === line.text) {
      const fragments = new Map<Cell, typeof line.chars>();
      let token: typeof line.chars = [];
      const placeToken = () => {
        const ink = token.filter((c) => c.text.trim().length > 0);
        if (ink.length === 0) return;
        // Native text runs keep labels and value/error pairs together.
        const x = (Math.min(...ink.map((c) => c.x)) + Math.max(...ink.map((c) => c.x + c.w))) / 2;
        const y = (Math.min(...ink.map((c) => c.y)) + Math.max(...ink.map((c) => c.y + c.h))) / 2;
        const cell = cellAt(x * zoom, y * zoom);
        const fragment = fragments.get(cell) ?? [];
        fragment.push(...token);
        fragments.set(cell, fragment);
      };
      for (const char of line.chars) {
        const previous = token.at(-1);
        // Only a physical inter-cell gap splits a native run; ordinary word spaces do not.
        if (previous != null && char.x - (previous.x + previous.w) > Math.max(char.h, previous.h)) {
          placeToken();
          token = [];
        }
        token.push(char);
        if (char.text.trim().length === 0 && char.w > char.h) {
          placeToken();
          token = [];
        }
      }
      placeToken();
      for (const [cell, chars] of fragments) {
        cell.lines.push({ ...line, chars, text: chars.map((c) => c.text).join("") });
      }
      continue;
    }
    const cell = cellAt((line.x + line.w / 2) * zoom, (line.y + line.h / 2) * zoom);
    cell.lines.push(line);
  }
  let headerCount = 0;
  for (const row of rows) {
    if (!headers.some((h) => (row.y1 + row.y2) / 2 >= h.y1 && (row.y1 + row.y2) / 2 <= h.y2)) break;
    headerCount++;
  }
  // Keep ambiguous header rows as ordinary rows instead of rejecting their content.
  while ([...claimed].some((cell) => cell.row < headerCount && cell.row + cell.rowSpan > headerCount)) {
    headerCount--;
  }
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
  const markdown = tableRowsToMarkdown(cells, headerCount);
  if (!markdown) throw new Error("Table grid could not be serialized.");
  return markdown;
}
