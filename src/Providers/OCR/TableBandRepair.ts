import type { NativeTextLine } from "@citemine/docext";
import type { BBox } from "@/Types/Retrieval";

export const isNumericRun = (text: string) => /^[<>≤≥+-]?\d[\d.,%()+−±/:\s]*$/u.test(text.trim());

/**
 * A value the line broke inside: it stops on a list comma, ±, an open range, a slash or a bracket ("72.34 ±" over
 * "10.50", "81.0701 (15), 86.0966 (100)," over "175.1111 (37)"). The next line continues it; it is not another
 * row. A finished value never ends this way ("65+" is finished, so + is not among them).
 */
export const endsMidValue = (text: string) => /[,;±/(\-–—−]\s*$/u.test(text.trim());

/**
 * The detector boxed one row twice: the boxes overlap by more than half the shorter one, or hold exactly the same
 * text lines, all on one visual line. Partly overlapping duplicates left an empty row once each line went to one of
 * them (11-10). Two boxes that both reach over two visual rows are too tall, not duplicates: merging them joined
 * two data rows.
 */
export function isDuplicateRow(upper: BBox, lower: BBox, lines: NativeTextLine[], zoom: number): boolean {
  if (upper.y2 - lower.y1 > Math.min(upper.y2 - upper.y1, lower.y2 - lower.y1) / 2) return true;
  const held = (row: BBox) =>
    lines.filter((line) => (line.y + line.h / 2) * zoom >= row.y1 && (line.y + line.h / 2) * zoom <= row.y2);
  const a = held(upper),
    b = held(lower);
  const oneVisualLine = a.every((l) => a.every((m) => l.y < m.y + m.h && m.y < l.y + l.h));
  return a.length > 0 && oneVisualLine && a.length === b.length && a.every((line) => b.includes(line));
}

/** Two numbers stacked in one cell are separate values, unless the upper one is a value the line broke inside. */
export const isStackedValuePair = (a: NativeTextLine, b: NativeTextLine) =>
  isNumericRun(a.text) && isNumericRun(b.text) && !endsMidValue((a.y <= b.y ? a : b).text);

/**
 * Line bands inside one detected row are the wrapped lines of one table row. Bands stay separate
 * when they stack numeric runs in the same horizontal range (the detector merged two data rows)
 * or when they belong to the closing notes, which keep one row per line.
 */
export function mergeWrappedBands(bands: BBox[], detectedRows: BBox[], lines: NativeTextLine[], zoom: number) {
  if (detectedRows.length === 0) return bands;
  const center = (band: BBox) => (band.y1 + band.y2) / 2;
  const linesIn = (band: BBox) =>
    lines.filter((line) => (line.y + line.h / 2) * zoom >= band.y1 && (line.y + line.h / 2) * zoom <= band.y2);
  const numericIn = (band: BBox) => linesIn(band).filter((line) => isNumericRun(line.text));
  // Two values stacked in a column: the nearest number above a lower one is finished, not broken by the line.
  const stacksNumbers = (upper: BBox, lower: BBox) =>
    numericIn(lower).some((b) => {
      const above = numericIn(upper).filter((a) => Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x));
      const nearest = above.sort((p, q) => q.y - p.y)[0];
      return nearest != null && !endsMidValue(nearest.text);
    });
  const tableWidth = Math.max(...bands.map((band) => band.x2)) - Math.min(...bands.map((band) => band.x1));
  // Notes may be typeset in two text columns; every run is prose-wide, unlike a row of cells.
  const isNote = (band: BBox) => {
    const runs = linesIn(band);
    const widths = runs.map((line) => line.w * zoom);
    return (
      runs.length > 0 &&
      widths.every((w) => w >= tableWidth * 0.3) &&
      widths.reduce((sum, w) => sum + w, 0) >= tableWidth * 0.6
    );
  };
  const sorted = [...bands].sort((a, b) => a.y1 - b.y1);
  // Notes close a table: from the first note band down, no later band carries a numeric cell.
  const firstNote = sorted.findIndex(
    (band, i) => isNote(band) && sorted.slice(i + 1).every((later) => numericIn(later).length === 0),
  );
  const inNotes = (band: BBox) => firstNote >= 0 && sorted.indexOf(band) >= firstNote;
  const groups: { box: BBox; last: BBox }[] = [];
  for (const band of sorted) {
    const group = groups.at(-1);
    const sameRow =
      group != null &&
      !inNotes(group.last) &&
      !inNotes(band) &&
      detectedRows.some(
        (row) =>
          center(group.last) >= row.y1 &&
          center(group.last) <= row.y2 &&
          center(band) >= row.y1 &&
          center(band) <= row.y2,
      );
    if (group != null && sameRow && !stacksNumbers(group.box, band)) {
      group.box = {
        x1: Math.min(group.box.x1, band.x1),
        y1: group.box.y1,
        x2: Math.max(group.box.x2, band.x2),
        y2: Math.max(group.box.y2, band.y2),
      };
      group.last = band;
    } else groups.push({ box: { ...band }, last: band });
  }
  return groups.map((group) => group.box);
}

/**
 * The detector can box one header twice: once around its first row, once reaching into the first
 * data row (seen after the PubTables-v2 fine-tune, lesson #82). A row inside any header box is read
 * as header, so of two boxes overlapping by more than half of the shorter one, the shorter stays.
 */
export function keepTightestHeaders(headers: BBox[]): BBox[] {
  const kept: BBox[] = [];
  for (const header of [...headers].sort((a, b) => a.y2 - a.y1 - (b.y2 - b.y1))) {
    const duplicate = kept.some((other) => {
      const overlap = Math.max(0, Math.min(header.y2, other.y2) - Math.max(header.y1, other.y1));
      return overlap > 0.5 * Math.min(header.y2 - header.y1, other.y2 - other.y1);
    });
    if (!duplicate) kept.push(header);
  }
  return kept;
}

/**
 * Symmetric horizontal NMS for DETR column boxes (lesson #82): overlapping duplicate column
 * detections create empty phantom columns or split runs across columns. Of two column boxes
 * overlapping by more than half of the narrower one, the narrower stays.
 */
export function keepTightestColumns(columns: BBox[]): BBox[] {
  const kept: BBox[] = [];
  for (const col of [...columns].sort((a, b) => a.x2 - a.x1 - (b.x2 - b.x1) || a.x1 - b.x1)) {
    const duplicate = kept.some((other) => {
      const overlap = Math.max(0, Math.min(col.x2, other.x2) - Math.max(col.x1, other.x1));
      const minWidth = Math.min(col.x2 - col.x1, other.x2 - other.x1);
      return minWidth > 0 && overlap > 0.5 * minWidth;
    });
    if (!duplicate) kept.push(col);
  }
  return kept;
}

/**
 * Bands below the detected grid (notes, or data rows the detector missed at the bottom)
 * should merge wrapped lines instead of emitting one row per line band.
 */
export function groupBelowGridBands(belowBands: BBox[], lines: NativeTextLine[], cols: BBox[], zoom: number): BBox[] {
  if (belowBands.length <= 1) return belowBands;
  const sorted = [...belowBands].sort((a, b) => a.y1 - b.y1);
  const linesIn = (b: BBox) =>
    lines.filter((line) => (line.y + line.h / 2) * zoom >= b.y1 && (line.y + line.h / 2) * zoom <= b.y2);
  const numericIn = (b: BBox) => linesIn(b).filter((line) => isNumericRun(line.text));
  const stacksNumbers = (upper: BBox, lower: BBox) =>
    numericIn(lower).some((b) => {
      const above = numericIn(upper).filter((a) => Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x));
      const nearest = above.sort((p, q) => q.y - p.y)[0];
      return nearest != null && !endsMidValue(nearest.text);
    });
  const colOf = (line: NativeTextLine) => {
    const cx = (line.x + line.w / 2) * zoom;
    return cols.findIndex((column) => cx >= column.x1 && cx <= column.x2);
  };

  const groups: BBox[] = [];
  for (const band of sorted) {
    const prev = groups.at(-1);
    if (prev == null) {
      groups.push({ ...band });
      continue;
    }
    const prevLines = linesIn(prev);
    const currLines = linesIn(band);

    if (stacksNumbers(prev, band)) {
      groups.push({ ...band });
      continue;
    }

    const prevCols = new Set(prevLines.map(colOf).filter((c) => c >= 0));
    const currCols = new Set(currLines.map(colOf).filter((c) => c >= 0));

    let shouldMerge = false;
    if (prevCols.has(0) && !currCols.has(0) && currCols.size > 0) {
      // Current band continues cells in non-first columns (e.g. multi-line gene lists or descriptions)
      shouldMerge = true;
    } else if (currCols.has(0) && currCols.size === 1 && prevCols.size > 1) {
      // Current band only has continuation text for column 0 (e.g. units or sub-label), while data columns are empty
      shouldMerge = true;
    } else if (prevCols.size <= 1 && currCols.size <= 1 && [...prevCols][0] === [...currCols][0]) {
      // Single-column notes or paragraph text
      const sortedCurr = [...currLines].sort((a, b) => a.x - b.x);
      const firstText = sortedCurr[0]?.text.trim() ?? "";
      if (!/^(\*+|\d+[.)]|[a-z][.)]|Note:|Abbreviations:)/i.test(firstText)) {
        shouldMerge = true;
      }
    }

    if (shouldMerge) {
      prev.x1 = Math.min(prev.x1, band.x1);
      prev.x2 = Math.max(prev.x2, band.x2);
      prev.y2 = Math.max(prev.y2, band.y2);
    } else {
      groups.push({ ...band });
    }
  }
  return groups;
}

/**
 * Rows a vertical body span may keep. Body labels are top- or center-aligned, so a span reaching
 * further above its label than below it has grown over another group's empty cells; and a child
 * group cannot cross its parent's boundary, where a label starts (after an empty row) in the
 * column to the left. Returns the reason when the span had to shrink.
 */
export function trimBodySpan(
  spanRows: number[],
  column: number,
  contents: NativeTextLine[],
  lines: NativeTextLine[],
  rowEdges: number[],
  zoom: number,
  rowAt: (y: number) => number,
  columnAt: (x: number) => number,
): { rows: number[]; issue: string | null } {
  let rows = spanRows;
  let issue: string | null = null;
  const label =
    (Math.min(...contents.map((line) => line.y)) + Math.max(...contents.map((line) => line.y + line.h))) / 2;
  const lowLabel = (r: number[]) => {
    const first = r[0];
    const last = r.at(-1);
    if (first == null || last == null) return false;
    const top = rowEdges[first];
    const bottom = rowEdges[last + 1];
    if (top == null || bottom == null) return false;
    return label * zoom - (top + bottom) / 2 > (bottom - top) / r.length / 4;
  };
  if (lowLabel(rows)) {
    issue = "Vertical span extends above its label";
    while (rows.length > 1 && lowLabel(rows)) rows = rows.slice(1);
  }
  const rowOf = (line: NativeTextLine) => rowAt((line.y + line.h / 2) * zoom);
  const parentRows = new Set(
    column > 0 ? lines.filter((line) => columnAt((line.x + line.w / 2) * zoom) === column - 1).map(rowOf) : [],
  );
  const labelRows = contents.map(rowOf);
  const groupStarts = rows.filter((r, i) => i > 0 && parentRows.has(r) && !parentRows.has(r - 1));
  const firstRow = rows[0];
  const lastRow = rows.at(-1);
  if (firstRow == null || lastRow == null) return { rows, issue };
  const lo = Math.max(firstRow, ...groupStarts.filter((r) => r <= Math.min(...labelRows)));
  const hi = Math.min(lastRow, ...groupStarts.filter((r) => r > Math.max(...labelRows)).map((r) => r - 1));
  if (lo > firstRow || hi < lastRow) {
    issue ??= "Vertical span crosses a parent group";
    rows = rows.filter((r) => r >= lo && r <= hi);
  }
  return { rows, issue };
}

/** Reconstruct missing model bands from aligned PDF text runs. */
export function reconstructBands(lines: NativeTextLine[], zoom: number) {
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
  const aligned = grouped
    .filter((group) => group.length === anchors.length)
    .map((group) => [...group].sort((a, b) => a.x - b.x));
  const columns = anchors.map((_, i) => ({
    x1: Math.min(...aligned.flatMap((group) => (group[i] != null ? [group[i].x] : []))) * zoom,
    x2: Math.max(...aligned.flatMap((group) => (group[i] != null ? [group[i].x + group[i].w] : []))) * zoom,
    y1: boxes[0]?.y1 ?? 0,
    y2: boxes.at(-1)?.y2 ?? 0,
  }));
  // Wrapped headings can be wider than numeric body cells. Extend only into a
  // measured gutter, anchored by the same horizontal text position.
  for (let i = 0; i < columns.length; i++) {
    const column = columns[i];
    if (column == null) continue;
    const next = columns[i + 1];
    const anchored = lines.filter(
      (line) =>
        line.x * zoom >= column.x1 &&
        line.x * zoom <= column.x2 &&
        (next == null || (line.x + line.w) * zoom < next.x1),
    );
    column.x2 = Math.max(column.x2, ...anchored.map((line) => (line.x + line.w) * zoom));
  }
  return { rows: boxes, columns };
}

/** Exclude orthogonal marginal text whose center lies outside the table. */
export function isOutsideMarginalLine(line: NativeTextLine, box: BBox): boolean {
  const x = line.x + line.w / 2,
    y = line.y + line.h / 2;
  return (
    Math.abs(line.direction.y) > Math.abs(line.direction.x) && (x < box.x1 || x > box.x2 || y < box.y1 || y > box.y2)
  );
}

/** Independently spaced numeric columns can reveal two side-by-side tables. */
export function splitIndependentTableBoxes(
  columns: BBox[],
  spans: BBox[],
  lines: NativeTextLine[],
  zoom: number,
  box: BBox,
) {
  const sorted = [...columns].sort((a, b) => a.x1 - b.x1);
  const numeric = (column: BBox) =>
    lines.filter(
      (line) =>
        /^\d+(?:\.\d+)?$/.test(line.text.trim()) &&
        Math.abs(line.direction.y) < 0.5 &&
        (line.x + line.w / 2) * zoom >= column.x1 &&
        (line.x + line.w / 2) * zoom <= column.x2,
    );
  for (let i = 2; i <= sorted.length - 2; i++) {
    const leftCol = sorted[i - 1],
      rightCol = sorted[i];
    if (leftCol == null || rightCol == null) continue;
    const left = numeric(leftCol),
      right = numeric(rightCol);
    if (
      Math.min(left.length, right.length) < 5 ||
      Math.abs(left.length - right.length) < 2 ||
      Math.min(left.length, right.length) / Math.max(left.length, right.length) < 0.65
    )
      continue;
    const aligned = right.filter((line) =>
      left.some((other) => Math.abs(line.y + line.h / 2 - other.y - other.h / 2) < Math.min(line.h, other.h) * 0.2),
    );
    if (aligned.length >= Math.min(left.length, right.length) / 2) continue;
    const boundary =
      ((Math.max(...left.map((line) => line.x + line.w)) + Math.min(...right.map((line) => line.x))) * zoom) / 2;
    if (spans.some((span) => span.x1 < boundary && span.x2 > boundary)) continue;
    const ink = lines.filter((line) => Math.abs(line.direction.y) < 0.5);
    if (ink.some((line) => line.x * zoom < boundary && (line.x + line.w) * zoom > boundary)) continue;
    return [
      { ...box, x2: boundary },
      { ...box, x1: boundary },
    ];
  }
  return [box];
}

/** Centered values repeated at the same sparse columns describe whole row groups. */
export function inferSharedValueSpans(
  rows: BBox[],
  columns: BBox[],
  headers: BBox[],
  lines: NativeTextLine[],
  zoom: number,
) {
  const first = columns[0];
  if (!first) return [];
  const inside = (line: NativeTextLine, band: BBox) =>
    (line.y + line.h / 2) * zoom >= band.y1 && (line.y + line.h / 2) * zoom <= band.y2;
  const starts = rows.flatMap((row, i) => {
    const content = lines.filter((line) => inside(line, row));
    const only = content[0];
    return row.y1 >= Math.max(0, ...headers.map((h) => h.y2)) &&
      content.length === 1 &&
      only != null &&
      (only.x + only.w / 2) * zoom <= first.x2
      ? [i]
      : [];
  });
  if (starts.length < 2) return [];
  const groups = starts.map((start, i) => rows.slice(start, starts[i + 1] ?? rows.length));
  const spans: BBox[] = [];
  for (const column of columns.slice(1)) {
    const candidates = groups.map((group) => {
      const top = group[0],
        bottom = group.at(-1);
      if (!top || !bottom || group.length < 3) return null;
      const band = { ...column, y1: top.y1, y2: bottom.y2 };
      const content = lines.filter(
        (line) =>
          inside(line, band) && (line.x + line.w / 2) * zoom >= column.x1 && (line.x + line.w / 2) * zoom <= column.x2,
      );
      const line = content[0];
      if (content.length !== 1 || line == null) return null;
      const rowHeight = group.map((row) => row.y2 - row.y1).sort((a, b) => a - b)[Math.floor(group.length / 2)] ?? 0;
      return Math.abs((line.y + line.h / 2) * zoom - (band.y1 + band.y2) / 2) <= rowHeight ? band : null;
    });
    if (candidates.every((band): band is BBox => band != null)) spans.push(...candidates);
  }
  return spans;
}

function fitLabelBands(rows: BBox[], centers: number[]) {
  let states = new Map<number, { cost: number; bands: BBox[] }>([[0, { cost: 0, bands: [] }]]);
  for (const center of centers) {
    const next = new Map<number, { cost: number; bands: BBox[] }>();
    for (const [start, state] of states) {
      const first = rows[start];
      if (!first || center < first.y1) continue;
      for (let end = start + 1; end <= rows.length; end++) {
        const last = rows[end - 1];
        if (!last || center > last.y2) continue;
        const cost = state.cost + ((first.y1 + last.y2) / 2 - center) ** 2;
        if (cost >= (next.get(end)?.cost ?? Infinity)) continue;
        next.set(end, { cost, bands: [...state.bands, { ...first, y2: last.y2 }] });
      }
    }
    states = next;
  }
  return states.get(rows.length)?.bands;
}

/** Resolve overlapping vertical detections by fitting cell centers to visible labels. */
export function repairVerticalSpans(
  spans: BBox[],
  rows: BBox[],
  columns: BBox[],
  headers: BBox[],
  lines: NativeTextLine[],
  zoom: number,
): BBox[] {
  const result = [...spans];
  for (const column of columns) {
    const center = (column.x1 + column.x2) / 2;
    const candidates = spans
      .filter(
        (span) =>
          span.x1 <= center &&
          span.x2 >= center &&
          span.x2 - span.x1 < (column.x2 - column.x1) * 1.5 &&
          span.y2 > Math.max(0, ...headers.map((header) => header.y2)) + 2,
      )
      .sort((a, b) => a.y1 - b.y1);
    const groups: BBox[][] = [];
    for (const span of candidates) {
      const group = groups.at(-1);
      if (group && span.y1 <= Math.max(...group.map((item) => item.y2))) group.push(span);
      else groups.push([span]);
    }
    for (const group of groups) {
      if (group.length < 2) continue;
      const top = Math.min(...group.map((span) => span.y1));
      const bottom = Math.max(...group.map((span) => span.y2));
      const bands = rows.filter((row) => (row.y1 + row.y2) / 2 >= top && (row.y1 + row.y2) / 2 <= bottom);
      const labels = lines
        .filter(
          (line) =>
            (line.x + line.w / 2) * zoom >= column.x1 &&
            (line.x + line.w / 2) * zoom <= column.x2 &&
            (line.y + line.h / 2) * zoom >= top &&
            (line.y + line.h / 2) * zoom <= bottom,
        )
        .sort((a, b) => a.y - b.y);
      if (labels.length < 2 || bands.length < labels.length) continue;
      const fitted = fitLabelBands(
        bands,
        labels.map((line) => (line.y + line.h / 2) * zoom),
      );
      if (!fitted) continue;
      for (const span of group) result.splice(result.indexOf(span), 1);
      result.push(...fitted.map((band) => ({ ...column, y1: band.y1, y2: band.y2 })));
    }
  }
  return result;
}
