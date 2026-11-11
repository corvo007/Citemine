/* eslint-disable @typescript-eslint/no-non-null-assertion -- grid indices are bounded by validated rows and columns */
import { tableRowsToMarkdown, type TableCell } from "@/Lib/HtmlTable";
import type { NativeTextLine } from "@citemine/docext";
import type { BBox } from "@/Types/Retrieval";
import { z } from "zod";
import {
  inferSharedValueSpans,
  isDuplicateRow,
  isNumericRun,
  isOutsideMarginalLine,
  isStackedValuePair,
  groupBelowGridBands,
  mergeWrappedBands,
  reconstructBands,
  repairVerticalSpans,
  trimBodySpan,
} from "./TableBandRepair";

const tableAttemptSchema = z.object({
  strategy: z.enum(["model", "repaired-model", "aligned-columns", "aligned-grid"]),
  issues: z.array(z.string()),
});
type TableAttempt = z.infer<typeof tableAttemptSchema>;

export class TableReconstructionError extends Error {
  /** The grid with the fewest issues, every text run kept, for output flagged as unverified. */
  constructor(
    readonly attempts: TableAttempt[],
    readonly bestEffort: string | null = null,
  ) {
    super(`Table reconstruction needs further recognition: ${JSON.stringify(attempts)}`);
    this.name = "TableReconstructionError";
  }
}

function createCell(row: number, column: number) {
  return { row, column, rowSpan: 1, colSpan: 1, lines: [] as NativeTextLine[] };
}
type Cell = ReturnType<typeof createCell>;
const hasInk = (char: NativeTextLine["chars"][number]) => char.text.trim().length > 0;

/** A sub-run keeps the source line's identity; its box is the ink of the given characters. */
function runFromChars(line: NativeTextLine, chars: NativeTextLine["chars"]): NativeTextLine | null {
  const ink = chars.filter(hasInk);
  if (ink.length === 0) return null;
  const x = Math.min(...ink.map((c) => c.x)),
    y = Math.min(...ink.map((c) => c.y));
  return {
    ...line,
    x,
    y,
    w: Math.max(...ink.map((c) => c.x + c.w)) - x,
    h: Math.max(...ink.map((c) => c.y + c.h)) - y,
    chars,
    text: chars.map((c) => c.text).join(""),
  };
}

/**
 * Split a run whose words straddle a column edge, only at a word space where the edge falls
 * between the preceding and following ink. An edge through a word is still a reconstruction issue.
 */
function splitAtColumnEdge(line: NativeTextLine, edge: number, zoom: number): NativeTextLine[] | null {
  const chars = line.chars;
  if (chars.map((c) => c.text).join("") !== line.text) return null;
  const center = (c: NativeTextLine["chars"][number]) => (c.x + c.w / 2) * zoom;
  for (let k = 1; k < chars.length - 1; k++) {
    if (hasInk(chars[k]!)) continue;
    const before = chars.slice(0, k).filter(hasInk);
    const after = chars.slice(k + 1).filter(hasInk);
    if (!before.length || !after.length) continue;
    if (Math.max(...before.map(center)) <= edge && Math.min(...after.map(center)) >= edge) {
      const parts = [runFromChars(line, chars.slice(0, k)), runFromChars(line, chars.slice(k + 1))];
      return parts.every((part) => part != null) ? (parts as NativeTextLine[]) : null;
    }
  }
  return null;
}

const BARE_NUMBER = /^[-−+]?\d+(?:[.,]\d+)?%?$/u;

/**
 * Bare numbers set close together come out of the PDF as one run ("21.1 27.3 22.9"). When every word
 * is a bare number and each sits in its own column, the run is that many cells, not a heading that
 * spans them. Words, labels and value ± error pairs never split here.
 */
function splitNumbersAcrossColumns(
  line: NativeTextLine,
  columnAt: (x: number) => number,
  zoom: number,
): NativeTextLine[] | null {
  if (line.chars.length === 0 || line.chars.map((c) => c.text).join("") !== line.text) return null;
  const words: NativeTextLine["chars"][] = [[]];
  for (const char of line.chars) {
    if (hasInk(char)) words.at(-1)!.push(char);
    else if (words.at(-1)!.length > 0) words.push([]);
  }
  const filled = words.filter((word) => word.length > 0);
  if (filled.length < 2 || !filled.every((word) => BARE_NUMBER.test(word.map((c) => c.text).join("")))) return null;
  const columns = filled.map((word) =>
    columnAt(((Math.min(...word.map((c) => c.x)) + Math.max(...word.map((c) => c.x + c.w))) / 2) * zoom),
  );
  if (columns.some((column, i) => column < 0 || (i > 0 && column <= columns[i - 1]!))) return null;
  const runs = filled.map((word) => runFromChars(line, word));
  return runs.every((run) => run != null) ? (runs as NativeTextLine[]) : null;
}

/** Reconstruct the grid and assign complete native text runs to single cell owners. */
function parseCandidate(
  sourceRows: BBox[],
  sourceColumns: BBox[],
  headers: BBox[],
  spans: BBox[],
  textIndex: { linesInPdfBox(box: BBox): NativeTextLine[] },
  zoom: number,
  layoutBox: BBox,
  strategy: TableAttempt["strategy"],
) {
  if (!Number.isFinite(zoom) || zoom <= 0) throw new Error("Invalid table coordinate scale.");
  const pdfBox: BBox = {
    x1: layoutBox.x1 / zoom,
    y1: layoutBox.y1 / zoom,
    x2: layoutBox.x2 / zoom,
    y2: layoutBox.y2 / zoom,
  };
  let lines = textIndex
    .linesInPdfBox(pdfBox)
    .filter(
      (line) =>
        line.text.trim().length > 0 &&
        !isOutsideMarginalLine(line, pdfBox) &&
        !(/^Table\s+\d+[.:]/i.test(line.text.trim()) && line.y + line.h / 2 < pdfBox.y1),
    );
  if (lines.length === 0) throw new Error("Table has no readable PDF text; OCR is required to reconstruct it.");
  // Deduplicate overlapping header detections from DETR queries. Redundant queries often predict
  // overlapping boxes for the same header band (e.g. one covering row 0, another covering rows 0+1).
  const sortedHeaders = [...headers].sort((a, b) => a.y2 - a.y1 - (b.y2 - b.y1));
  const dedupedHeaders: BBox[] = [];
  for (const h of sortedHeaders) {
    const overlaps = dedupedHeaders.some((existing) => {
      const top = Math.max(h.y1, existing.y1);
      const bottom = Math.min(h.y2, existing.y2);
      const overlap = Math.max(0, bottom - top);
      const minH = Math.min(h.y2 - h.y1, existing.y2 - existing.y1);
      return overlap > minH * 0.5;
    });
    if (!overlaps) dedupedHeaders.push(h);
  }
  headers = dedupedHeaders;
  const validBands = (bands: BBox[], start: "x1" | "y1", end: "x2" | "y2") =>
    bands.filter((b) => Number.isFinite(b[start]) && Number.isFinite(b[end]) && b[end] > b[start]);
  const inferred = reconstructBands(lines, zoom);
  const detectedRows = validBands(sourceRows, "y1", "y2");
  const detectedColumns = validBands(sourceColumns, "x1", "x2");
  const issues: string[] = [];
  const rows = (
    strategy === "aligned-grid" ? mergeWrappedBands(inferred.rows, detectedRows, lines, zoom) : detectedRows
  )
    .map((row) => ({ ...row }))
    .sort((a, b) => a.y1 - b.y1);
  const cols = [...(strategy === "model" || strategy === "repaired-model" ? detectedColumns : inferred.columns)].sort(
    (a, b) => a.x1 - b.x1,
  );
  if (strategy === "model" && rows.some((row, i) => i > 0 && isDuplicateRow(rows[i - 1]!, row, lines, zoom))) {
    issues.push("Duplicate overlapping row detections");
  }
  if (strategy !== "model" && strategy !== "aligned-grid") {
    for (let i = rows.length - 1; i > 0; i--) {
      const previous = rows[i - 1]!,
        current = rows[i]!;
      if (isDuplicateRow(previous, current, lines, zoom)) {
        previous.y2 = Math.max(previous.y2, current.y2);
        rows.splice(i, 1);
      }
    }
    // Missing rows above or inside the detected grid:
    const gridBottom = rows.length > 0 ? Math.max(...rows.map((row) => row.y2)) : Infinity;
    for (const band of inferred.rows) {
      const aboveGrid = rows[0] != null && band.y2 < rows[0].y1;
      const belowGrid = band.y1 >= gridBottom;
      const labels = lines.filter(
        (line) => (line.y + line.h / 2) * zoom >= band.y1 && (line.y + line.h / 2) * zoom <= band.y2,
      );
      if (aboveGrid && labels.length >= 2 && labels.every((line) => !isNumericRun(line.text))) {
        const coveredColumns = new Set(
          labels.map((line) =>
            cols.findIndex(
              (column) => (line.x + line.w / 2) * zoom >= column.x1 && (line.x + line.w / 2) * zoom <= column.x2,
            ),
          ),
        );
        if (!coveredColumns.has(-1) && coveredColumns.size === cols.length) {
          rows.unshift({ ...band });
          headers.unshift({ ...band });
        }
      }
      const numeric = lines.filter(
        (line) =>
          isNumericRun(line.text) && (line.y + line.h / 2) * zoom >= band.y1 && (line.y + line.h / 2) * zoom <= band.y2,
      );
      const center = (band.y1 + band.y2) / 2;
      if (!belowGrid && numeric.length >= 2 && !rows.some((row) => center >= row.y1 && center <= row.y2)) {
        rows.push({ ...band });
      }
    }
    // Bands below the detected rows (closing notes, or data rows the detector missed at the bottom)
    // merge wrapped lines instead of emitting one row per line band.
    const belowBands = inferred.rows.filter((band) => band.y1 >= gridBottom);
    for (const row of groupBelowGridBands(belowBands, lines, cols, zoom)) {
      const center = (row.y1 + row.y2) / 2;
      if (!rows.some((existing) => center >= existing.y1 && center <= existing.y2)) {
        rows.push({ ...row });
      }
    }
    rows.sort((a, b) => a.y1 - b.y1);
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i]!;
      if (!lines.some((line) => (line.y + line.h / 2) * zoom >= row.y1 && (line.y + line.h / 2) * zoom <= row.y2))
        rows.splice(i, 1);
    }
  }
  if (!rows.length || !cols.length)
    throw new Error("Table has no readable PDF text; OCR is required to reconstruct it.");
  if (
    headers.length &&
    !rows.some((row) =>
      headers.some((header) => (row.y1 + row.y2) / 2 >= header.y1 && (row.y1 + row.y2) / 2 <= header.y2),
    )
  ) {
    issues.push("Row grid does not cover the detected header");
  }
  if (cols.length > 256) throw new Error("Table exceeds the Markdown formatter's 256-column limit.");
  const rowEdges = [rows[0]!.y1, ...rows.slice(1).map((r, i) => (rows[i]!.y2 + r.y1) / 2), rows.at(-1)!.y2];
  const colEdges = [cols[0]!.x1, ...cols.slice(1).map((c, i) => (cols[i]!.x2 + c.x1) / 2), cols.at(-1)!.x2];
  if (strategy !== "model") {
    rowEdges[0] = Math.min(rowEdges[0]!, ...lines.map((line) => line.y * zoom));
    rowEdges[rowEdges.length - 1] = Math.max(rowEdges.at(-1)!, ...lines.map((line) => (line.y + line.h) * zoom));
    colEdges[0] = Math.min(colEdges[0]!, ...lines.map((line) => line.x * zoom));
    colEdges[colEdges.length - 1] = Math.max(colEdges.at(-1)!, ...lines.map((line) => (line.x + line.w) * zoom));
  }
  const rowAt = (y: number) => rows.findIndex((_, i) => y >= rowEdges[i]! && y <= rowEdges[i + 1]!);
  const columnAt = (x: number) => cols.findIndex((_, i) => x >= colEdges[i]! && x <= colEdges[i + 1]!);
  if ([rowEdges, colEdges].some((edges) => edges.some((edge, i) => i > 0 && edge <= edges[i - 1]!))) {
    issues.push("Grid boundaries are not strictly ordered");
  }
  lines = lines.flatMap((line) => splitNumbersAcrossColumns(line, columnAt, zoom) ?? [line]);
  const owners: Cell[][] = rows.map((_, row) => cols.map((_, column) => createCell(row, column)));
  const claimed = new Set<Cell>();
  const sharedSpans = inferSharedValueSpans(rows, cols, headers, lines, zoom);
  if (
    strategy === "model" &&
    sharedSpans.some(
      (shared) =>
        !spans.some(
          (span) =>
            span.x1 <= (shared.x1 + shared.x2) / 2 &&
            span.x2 >= (shared.x1 + shared.x2) / 2 &&
            span.y1 <= shared.y1 + 2 &&
            span.y2 >= shared.y2 - 2,
        ),
    )
  ) {
    issues.push("Centered shared values lack row-group spans");
  }
  const resolvedSpans =
    strategy === "model" ? spans : [...repairVerticalSpans(spans, rows, cols, headers, lines, zoom), ...sharedSpans];
  if (strategy !== "model")
    resolvedSpans.sort((a, b) => {
      const coverage = (span: BBox) =>
        rows.flatMap((row, i) => ((row.y1 + row.y2) / 2 >= span.y1 && (row.y1 + row.y2) / 2 <= span.y2 ? [i] : []));
      const aa = coverage(a),
        bb = coverage(b);
      return (aa[0] ?? Infinity) - (bb[0] ?? Infinity) || aa.length - bb.length;
    });
  for (const span of resolvedSpans) {
    let rr = rows.flatMap((r, i) => ((r.y1 + r.y2) / 2 >= span.y1 && (r.y1 + r.y2) / 2 <= span.y2 ? [i] : []));
    const cc = cols.flatMap((c, i) =>
      (
        strategy === "model"
          ? (c.x1 + c.x2) / 2 >= span.x1 && (c.x1 + c.x2) / 2 <= span.x2
          : Math.min(c.x2, span.x2) - Math.max(c.x1, span.x1) > (c.x2 - c.x1) * 0.25
      )
        ? [i]
        : [],
    );
    if (!rr.length || !cc.length) {
      if (strategy === "model") issues.push("Merged span has no matching rows or columns");
      continue;
    }
    if (rr.length * cc.length === 1) continue;
    if (strategy !== "model" && rr.length > 1 && headers.some((h) => span.y1 < h.y2)) {
      const cutsParent = lines.some(
        (line) =>
          rr.includes(rowAt((line.y + line.h / 2) * zoom)) &&
          line.x * zoom < colEdges[cc[0]!]! &&
          (line.x + line.w) * zoom > colEdges[cc[0]!]! &&
          !cc.includes(columnAt((line.x + line.w / 2) * zoom)),
      );
      if (cutsParent) continue;
    }
    // A conflicting span does not invalidate the underlying rows and columns.
    if (rr.some((r) => cc.some((c) => claimed.has(owners[r]![c]!)))) {
      if (strategy === "model") {
        issues.push(`Conflicting span at rows ${rr.join(",")}, columns ${cc.join(",")}`);
        continue;
      }
      rr = rr.filter((r) => cc.every((c) => !claimed.has(owners[r]![c]!)));
      if (!rr.length || rr.some((r, i) => i > 0 && r !== rr[i - 1]! + 1)) continue;
    }
    if (rr.length * cc.length > 1) {
      const crossesRowHeading =
        rr.length > 1 &&
        !sharedSpans.includes(span) &&
        lines.some(
          (line) =>
            rr.includes(rowAt((line.y + line.h / 2) * zoom)) &&
            ((line.x * zoom < colEdges[cc[0]!]! && (line.x + line.w) * zoom > colEdges[cc.at(-1)! + 1]!) ||
              (columnAt((line.x + line.w / 2) * zoom) === 0 &&
                !isNumericRun(line.text) &&
                lines.filter((other) => rowAt((other.y + other.h / 2) * zoom) === rowAt((line.y + line.h / 2) * zoom))
                  .length === 1)),
        );
      if (crossesRowHeading) {
        if (strategy === "model") issues.push("Vertical span crosses an independent row heading");
        continue;
      }
      const contents = lines.filter(
        (line) =>
          rr.includes(rowAt((line.y + line.h / 2) * zoom)) && cc.includes(columnAt((line.x + line.w / 2) * zoom)),
      );
      const withinHeader = span.y2 <= Math.max(0, ...headers.map((h) => h.y2)) + 2;
      if (
        withinHeader &&
        rr.length > 1 &&
        cc.length === 1 &&
        contents.some((line) => line.x * zoom < colEdges[cc[0]!]! || (line.x + line.w) * zoom > colEdges[cc[0]! + 1]!)
      ) {
        if (strategy === "model") issues.push("Vertical header span cuts a parent heading");
        continue;
      }
      if (!withinHeader && rr.length > 1 && contents.length > 0) {
        const trimmed = trimBodySpan(rr, cc[0]!, contents, lines, rowEdges, zoom, rowAt, columnAt);
        if (trimmed.issue != null) {
          if (strategy === "model") {
            issues.push(`${trimmed.issue} at rows ${rr.join(",")}, columns ${cc.join(",")}`);
            continue;
          }
          rr = trimmed.rows;
          if (rr.length * cc.length <= 1) continue;
        }
      }
      const conflicting = contents.some((line, i) =>
        contents.slice(i + 1).some((other) => {
          const separateRows = Math.abs(line.y - other.y) > Math.min(line.h, other.h) / 2;
          const gap = Math.max(line.x, other.x) - Math.min(line.x + line.w, other.x + other.w);
          const independentRows = [line, other].every((member) =>
            lines.some(
              (neighbor) =>
                rowAt((neighbor.y + neighbor.h / 2) * zoom) === rowAt((member.y + member.h / 2) * zoom) &&
                !cc.includes(columnAt((neighbor.x + neighbor.w / 2) * zoom)),
            ),
          );
          return (
            (!withinHeader &&
              separateRows &&
              ((isNumericRun(line.text) && isNumericRun(other.text)) || independentRows)) ||
            (!separateRows && gap > Math.min(line.h, other.h))
          );
        }),
      );
      if (conflicting) {
        if (strategy === "model") issues.push("Merged span combines independently aligned text");
        continue;
      }
    }
    const resolvedOwner = owners[rr[0]!]![cc[0]!]!;
    resolvedOwner.rowSpan = rr.length;
    resolvedOwner.colSpan = cc.length;
    for (const r of rr) for (const c of cc) owners[r]![c] = resolvedOwner;
    claimed.add(resolvedOwner);
  }
  for (const line of lines) {
    const ri = rowAt((line.y + line.h / 2) * zoom);
    let left = columnAt((line.x + Math.min(line.h / 4, line.w / 4)) * zoom);
    let right = columnAt((line.x + line.w - Math.min(line.h / 4, line.w / 4)) * zoom);
    if (ri >= 0 && left >= 0 && headers.some((h) => (line.y + line.h / 2) * zoom <= h.y2)) {
      let start = left,
        end = right;
      const free = (c: number) => owners[ri]![c]!.row === ri && owners[ri]![c]!.rowSpan === 1;
      while (start > 0 && free(start - 1)) start--;
      while (end + 1 < cols.length && free(end + 1)) end++;
      const onlyHeading = !lines.some(
        (other) =>
          other !== line &&
          rowAt((other.y + other.h / 2) * zoom) === ri &&
          columnAt((other.x + other.w / 2) * zoom) >= start &&
          columnAt((other.x + other.w / 2) * zoom) <= end,
      );
      const descendants = new Set(
        lines
          .filter(
            (other) =>
              other.y > line.y + line.h / 2 && (other.y + other.h / 2) * zoom <= Math.max(...headers.map((h) => h.y2)),
          )
          .map((other) => columnAt((other.x + other.w / 2) * zoom))
          .filter((c) => c >= start && c <= end),
      );
      if (onlyHeading && descendants.size > 1 && (start > 0 || end < cols.length - 1)) {
        left = start;
        right = end;
      }
    }
    if (ri < 0 || left < 0 || right <= left) continue;
    const occupied = lines.some(
      (other) =>
        other !== line &&
        rowAt((other.y + other.h / 2) * zoom) === ri &&
        columnAt((other.x + other.w / 2) * zoom) >= left &&
        columnAt((other.x + other.w / 2) * zoom) <= right,
    );
    if (occupied) continue;
    if (left === 0 && !lines.some((other) => other !== line && rowAt((other.y + other.h / 2) * zoom) === ri))
      right = cols.length - 1;
    const owner = owners[ri]![left]!;
    if (owner.rowSpan > 1 || owner.column !== left) continue;
    // A heading extends only over columns no other span holds: two overlapping spans orphan one cell.
    const free = (ci: number) => {
      const other = owners[ri]![ci]!;
      return other === owner || (other.column === ci && other.row === ri && other.colSpan * other.rowSpan === 1);
    };
    let end = left;
    while (end < right && free(end + 1)) end++;
    right = end;
    if (owner.colSpan >= right - left + 1) continue;
    if (strategy === "model") {
      issues.push(`Unresolved horizontal heading span: ${line.text}`);
      continue;
    }
    owner.colSpan = right - left + 1;
    for (let ci = left; ci <= right; ci++) owners[ri]![ci] = owner;
    claimed.add(owner);
  }
  const place = (line: NativeTextLine) => {
    const ri = rowAt((line.y + line.h / 2) * zoom);
    const ci = columnAt((line.x + line.w / 2) * zoom);
    // An issue rejects the candidate; the run still joins its nearest cell for best-effort output.
    const clamp = (i: number, n: number, at: number, edges: number[]) => (i >= 0 ? i : at < edges[0]! ? 0 : n - 1);
    const cell =
      owners[ri]?.[ci] ??
      owners[clamp(ri, rows.length, (line.y + line.h / 2) * zoom, rowEdges)]![
        clamp(ci, cols.length, (line.x + line.w / 2) * zoom, colEdges)
      ]!;
    if (owners[ri]?.[ci] == null) issues.push(`Outside grid: ${line.text}`);
    const ink = line.chars.filter(hasInk);
    const left = ink.length ? Math.min(...ink.map((c) => (c.x + c.w / 2) * zoom)) : line.x * zoom;
    const right = ink.length ? Math.max(...ink.map((c) => (c.x + c.w / 2) * zoom)) : (line.x + line.w) * zoom;
    const start = colEdges[cell.column]!,
      end = colEdges[cell.column + cell.colSpan]!;
    if (left < start || right > end) {
      const parts = splitAtColumnEdge(line, left < start ? start : end, zoom);
      if (parts != null) {
        parts.forEach(place);
        return;
      }
      issues.push(`Column boundary cuts run at row ${ri}, column ${ci}: ${line.text}`);
    }
    cell.lines.push(line);
  };
  for (const line of lines) {
    if (line.chars.length > 0 && line.chars.map((char) => char.text).join("") === line.text) {
      let token: typeof line.chars = [];
      // Native text runs keep labels and value/error pairs together.
      const placeToken = () => {
        const run = runFromChars(line, token);
        if (run != null) place(run);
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
      continue;
    }
    place(line);
  }
  let headerCount = 0;
  const firstHeader = [...headers].sort((a, b) => a.y1 - b.y1)[0];
  for (const row of rows) {
    const header =
      strategy === "aligned-grid" && firstHeader != null
        ? (row.y1 + row.y2) / 2 <= firstHeader.y2
        : headers.some((h) => (row.y1 + row.y2) / 2 >= h.y1 && (row.y1 + row.y2) / 2 <= h.y2);
    if (!header) break;
    headerCount++;
  }
  // Leaf labels need a grouped parent header. A categorical first data row
  // followed by numbers is not evidence of another header level.
  if (
    headerCount > 0 &&
    headerCount + 1 < rows.length &&
    owners[headerCount - 1]!.some((cell) => cell.colSpan > 1 && cell.colSpan < cols.length)
  ) {
    const next = [...new Set(owners[headerCount]!)].flatMap((cell) => cell.lines);
    const following = [...new Set(owners[headerCount + 1]!)].flatMap((cell) => cell.lines);
    const occupied = new Set(next.map((line) => columnAt((line.x + line.w / 2) * zoom))).size;
    if (
      occupied >= Math.ceil(cols.length / 2) &&
      !next.some((line) => isNumericRun(line.text)) &&
      following.filter((line) => isNumericRun(line.text)).length >= Math.ceil(cols.length / 2)
    ) {
      if (strategy === "model") issues.push("Header detection stops before the leaf column labels");
      else headerCount++;
    }
  }
  // Keep ambiguous header rows as ordinary rows instead of rejecting their content.
  while ([...claimed].some((cell) => cell.row < headerCount && cell.row + cell.rowSpan > headerCount)) {
    headerCount--;
  }
  for (const cell of new Set(owners.flat())) {
    for (let i = 0; i < cell.lines.length; i++)
      for (const other of cell.lines.slice(i + 1)) {
        const line = cell.lines[i]!;
        const separated = Math.abs(line.y - other.y) > Math.min(line.h, other.h) / 2;
        const distinctRows = rowAt((line.y + line.h / 2) * zoom) !== rowAt((other.y + other.h / 2) * zoom);
        const supportedRows =
          distinctRows &&
          [line, other].every((member) =>
            lines.some((neighbor) => {
              const column = columnAt((neighbor.x + neighbor.w / 2) * zoom);
              return (
                rowAt((neighbor.y + neighbor.h / 2) * zoom) === rowAt((member.y + member.h / 2) * zoom) &&
                (column < cell.column || column >= cell.column + cell.colSpan)
              );
            }),
          );
        if (cell.row >= headerCount && supportedRows) {
          issues.push(`Independent rows merged at row ${cell.row}, column ${cell.column}`);
        }
        if (
          isNumericRun(line.text) &&
          isNumericRun(other.text) &&
          line.text.trim() !== other.text.trim() &&
          Math.abs(line.x - other.x) < 0.01 &&
          Math.abs(line.y - other.y) < 0.01
        ) {
          issues.push(
            `Overlapping distinct numeric runs at row ${cell.row}, column ${cell.column}: ${line.text} / ${other.text}`,
          );
        }
        if (cell.row >= headerCount && separated && isStackedValuePair(line, other)) {
          issues.push(
            `Distinct numeric rows collapsed in row ${cell.row}, column ${cell.column}: ${line.text} / ${other.text}`,
          );
        }
        if (
          !separated &&
          Math.max(line.x, other.x) > Math.min(line.x + line.w, other.x + other.w) + Math.min(line.h, other.h)
        ) {
          issues.push(`Separate horizontal runs collapsed in row ${cell.row}, column ${cell.column}`);
        }
      }
  }
  // Text in a cell that no grid position emits would vanish from the table without a trace.
  for (const cell of new Set(owners.flat())) {
    if (cell.lines.length > 0 && owners[cell.row]?.[cell.column] !== cell)
      issues.push(`Text dropped by overlapping spans at row ${cell.row}, column ${cell.column}`);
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
  return { markdown, issues: [...new Set(issues)] };
}

/** Each rejected assignment triggers a different reconstruction, never an edge-cell clamp. */
export function reconstructTable(
  rows: BBox[],
  columns: BBox[],
  headers: BBox[],
  spans: BBox[],
  textIndex: { linesInPdfBox(box: BBox): NativeTextLine[] },
  zoom: number,
  layoutBox: BBox,
) {
  const attempts: TableAttempt[] = [];
  let best: { markdown: string; issues: number } | null = null;
  for (const strategy of tableAttemptSchema.shape.strategy.options) {
    try {
      const candidate = parseCandidate(rows, columns, headers, spans, textIndex, zoom, layoutBox, strategy);
      attempts.push(tableAttemptSchema.parse({ strategy, issues: candidate.issues }));
      if (candidate.issues.length === 0) return { markdown: candidate.markdown, attempts };
      if (best == null || candidate.issues.length < best.issues)
        best = { markdown: candidate.markdown, issues: candidate.issues.length };
    } catch (error) {
      attempts.push(
        tableAttemptSchema.parse({ strategy, issues: [error instanceof Error ? error.message : String(error)] }),
      );
    }
  }
  throw new TableReconstructionError(attempts, best?.markdown ?? null);
}
