/* eslint-disable @typescript-eslint/no-non-null-assertion -- grid/token array access with validated indices */
/**
 * OTSL (Optimized Table Structure Language) decoder.
 * Converts token sequences from TableFormer into Markdown tables.
 *
 * OTSL tokens:
 *   fcel — regular cell with content
 *   ecel — empty cell
 *   ched — column header cell
 *   rhed — row header cell
 *   srow — spanning row marker
 *   lcel — left-merge (horizontal colspan)
 *   ucel — up-merge (vertical rowspan)
 *   xcel — cross-merge (both colspan + rowspan)
 *   nl   — row separator
 *
 * Reference: "Optimized Table Tokenization for Table Structure Recognition" (ICDAR 2023)
 */

/** Token ID → name mapping (from tm_config.json word_map_tag). */
export const TOKEN_MAP: Record<number, string> = {
  0: "<pad>",
  1: "<unk>",
  2: "<start>",
  3: "<end>",
  4: "ecel",
  5: "fcel",
  6: "lcel",
  7: "ucel",
  8: "xcel",
  9: "nl",
  10: "ched",
  11: "rhed",
  12: "srow",
};

export const TOKEN_IDS = {
  PAD: 0,
  UNK: 1,
  START: 2,
  END: 3,
  ECEL: 4,
  FCEL: 5,
  LCEL: 6,
  UCEL: 7,
  XCEL: 8,
  NL: 9,
  CHED: 10,
  RHED: 11,
  SROW: 12,
} as const;

/** Cell types that hold actual content. */
const CONTENT_CELLS = new Set(["fcel", "ecel", "ched", "rhed", "srow"]);
/** Cell types that merge horizontally. */
const HMERGE_CELLS = new Set(["lcel"]);
/** Cell types that merge vertically. */
const VMERGE_CELLS = new Set(["ucel"]);
/** Cell types that merge both ways. */
const CROSS_CELLS = new Set(["xcel"]);

// ── Structure Correction ────────────────────────────────────

/** Apply backward-looking grammar corrections to a token sequence. */
export function correctTokens(tokens: number[]): number[] {
  const corrected = [...tokens];
  let lineNum = 0;
  let prevIsUcel = false;

  for (let i = 0; i < corrected.length; i++) {
    const tok = corrected[i]!;
    const name = TOKEN_MAP[tok];

    // Rule 1: First row cannot have xcel → replace with lcel
    if (lineNum === 0 && name === "xcel") {
      corrected[i] = TOKEN_IDS.LCEL;
    }
    // Rule 2: ucel followed by lcel → replace lcel with fcel
    if (prevIsUcel && name === "lcel") {
      corrected[i] = TOKEN_IDS.FCEL;
    }

    prevIsUcel = name === "ucel";
    if (name === "nl") lineNum++;
  }
  return corrected;
}

// ── Grid Parsing ────────────────────────────────────────────

export interface OtslCell {
  /** Token name (fcel, ecel, ched, etc.) */
  type: string;
  /** Column span (≥1). */
  colspan: number;
  /** Row span (≥1). */
  rowspan: number;
  /** Whether this cell is a header. */
  isHeader: boolean;
  /** Text content (filled by cell matching). */
  text: string;
}

/**
 * Parse OTSL token IDs into a 2D grid of cells.
 * Resolves colspan (lcel) and rowspan (ucel/xcel).
 */
export function parseOtslGrid(tokenIds: number[]): OtslCell[][] {
  // Strip <start>, <end>, <pad>
  const cleaned = tokenIds.filter(
    (t) => t !== TOKEN_IDS.START && t !== TOKEN_IDS.END && t !== TOKEN_IDS.PAD && t !== TOKEN_IDS.UNK,
  );
  const corrected = correctTokens(cleaned);

  // Split into rows by nl
  const rows: string[][] = [];
  let currentRow: string[] = [];
  for (const tok of corrected) {
    const name = TOKEN_MAP[tok] ?? "unk";
    if (name === "nl") {
      if (currentRow.length > 0) rows.push(currentRow);
      currentRow = [];
    } else {
      currentRow.push(name);
    }
  }
  if (currentRow.length > 0) rows.push(currentRow);
  if (rows.length === 0) return [];

  // Ensure all rows have same length (pad with ecel)
  const maxCols = Math.max(...rows.map((r) => r.length));
  for (const row of rows) {
    while (row.length < maxCols) row.push("ecel");
  }

  // Build grid with colspan/rowspan
  const grid: OtslCell[][] = rows.map((row) =>
    row.map((tok) => ({
      type: tok,
      colspan: 1,
      rowspan: 1,
      isHeader: tok === "ched" || tok === "rhed",
      text: "",
    })),
  );

  // Resolve horizontal merges (lcel → extend previous cell's colspan)
  for (let r = 0; r < grid.length; r++) {
    for (let c = 1; c < grid[r]!.length; c++) {
      if (HMERGE_CELLS.has(grid[r]![c]!.type)) {
        // Find the content cell to the left
        let leftC = c - 1;
        while (leftC >= 0 && HMERGE_CELLS.has(grid[r]![leftC]!.type)) leftC--;
        if (leftC >= 0 && CONTENT_CELLS.has(grid[r]![leftC]!.type)) {
          grid[r]![leftC]!.colspan++;
        }
      }
    }
  }

  // Resolve vertical merges (ucel → extend upper cell's rowspan)
  for (let r = 1; r < grid.length; r++) {
    for (let c = 0; c < grid[r]!.length; c++) {
      const cell = grid[r]![c]!;
      if (VMERGE_CELLS.has(cell.type) || CROSS_CELLS.has(cell.type)) {
        // Find the content cell above
        let upR = r - 1;
        while (upR >= 0 && (VMERGE_CELLS.has(grid[upR]![c]!.type) || CROSS_CELLS.has(grid[upR]![c]!.type))) upR--;
        if (upR >= 0 && CONTENT_CELLS.has(grid[upR]![c]!.type)) {
          grid[upR]![c]!.rowspan++;
        }
      }
    }
  }

  return grid;
}

// ── Markdown Output ─────────────────────────────────────────

/**
 * Convert parsed OTSL grid to Markdown table.
 * Cell texts should be pre-filled via cell matching.
 */
export function gridToMarkdown(grid: OtslCell[][]): string {
  if (grid.length === 0) return "";

  // Collect only content cells (skip merge placeholders)
  const outputRows: string[][] = [];
  const colCount = grid[0]!.length;

  // Track which cells are "owned" (skip cells that are merged into another)
  const owned = Array.from({ length: grid.length }, () => new Array<boolean>(colCount).fill(false));

  for (let r = 0; r < grid.length; r++) {
    for (let c = 0; c < grid[r]!.length; c++) {
      const cell = grid[r]![c]!;
      if (CONTENT_CELLS.has(cell.type)) {
        owned[r]![c] = true;
        // Mark spanned cells
        for (let dr = 0; dr < cell.rowspan; dr++) {
          for (let dc = 0; dc < cell.colspan; dc++) {
            if (dr === 0 && dc === 0) continue;
            if (r + dr < grid.length && c + dc < colCount) {
              owned[r + dr]![c + dc] = false;
            }
          }
        }
      }
    }
  }

  // Build row strings
  let headerRowCount = 0;
  for (let r = 0; r < grid.length; r++) {
    const cells: string[] = [];
    let isHeaderRow = false;
    for (let c = 0; c < colCount; c++) {
      const cell = grid[r]![c]!;
      if (owned[r]![c] !== true) continue; // skip merged
      if (HMERGE_CELLS.has(cell.type) || VMERGE_CELLS.has(cell.type) || CROSS_CELLS.has(cell.type)) continue;
      cells.push(cell.text || (cell.type === "ecel" ? "" : " "));
      if (cell.isHeader) isHeaderRow = true;
    }
    if (cells.length > 0) {
      outputRows.push(cells);
      if (isHeaderRow) headerRowCount = outputRows.length;
    }
  }

  if (outputRows.length === 0) return "";

  // Normalize column count
  const outColCount = Math.max(...outputRows.map((r) => r.length));
  for (const row of outputRows) {
    while (row.length < outColCount) row.push("");
  }

  // Remove trailing empty columns (model sometimes generates extra ecel columns)
  while (outputRows[0] != null && outputRows[0].length > 0) {
    const lastCol = outputRows.map((r) => r[r.length - 1] ?? "");
    if (lastCol.every((c) => c.trim() === "")) {
      for (const row of outputRows) row.pop();
    } else {
      break;
    }
  }

  // Remove leading empty columns
  while (outputRows[0] != null && outputRows[0].length > 0) {
    const firstCol = outputRows.map((r) => r[0] ?? "");
    if (firstCol.every((c) => c.trim() === "")) {
      for (const row of outputRows) row.shift();
    } else {
      break;
    }
  }

  // Remove fully empty rows
  const filteredRows = outputRows.filter((row) => row.some((c) => c.trim() !== ""));
  if (filteredRows.length === 0 || filteredRows[0]!.length === 0) return "";

  // Build Markdown
  const lines: string[] = [];
  for (let i = 0; i < filteredRows.length; i++) {
    lines.push("| " + filteredRows[i]!.join(" | ") + " |");
    // Add separator after header row(s)
    if (i === Math.max(0, headerRowCount - 1)) {
      lines.push("| " + filteredRows[i]!.map(() => "---").join(" | ") + " |");
    }
  }

  // If no header detected, add separator after first row
  if (headerRowCount === 0 && lines.length > 0) {
    const sep = "| " + filteredRows[0]!.map(() => "---").join(" | ") + " |";
    lines.splice(1, 0, sep);
  }

  return lines.join("\n");
}
