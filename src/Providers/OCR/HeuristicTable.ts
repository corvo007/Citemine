/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Heuristic table extraction from PDF text layer.
 * Detects column alignment from text positions and builds Markdown table.
 * No ML model needed — works in <1ms per table.
 *
 * Use for simple grid tables (90% of academic papers).
 * Fall back to TableFormer only when colspan/rowspan detected.
 */

import type { BBox } from "@/Lib/ImagePreprocess";

interface TextLine {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Try to extract a table from text lines using column alignment heuristics.
 * Returns Markdown string, or null if the table structure is too complex.
 */
export function tryHeuristicTable(textLines: TextLine[], tableBox: BBox): string | null {
  const zoom = 2.0;
  const pdfBox = {
    x1: tableBox.x1 / zoom,
    y1: tableBox.y1 / zoom,
    x2: tableBox.x2 / zoom,
    y2: tableBox.y2 / zoom,
  };

  // Collect text lines within the table region
  const inTable: TextLine[] = [];
  for (const line of textLines) {
    const lr = line.x + line.w;
    const lb = line.y + line.h;
    if (line.x < pdfBox.x2 && lr > pdfBox.x1 && line.y < pdfBox.y2 && lb > pdfBox.y1) {
      inTable.push(line);
    }
  }

  if (inTable.length < 2) return null; // Not enough text for a table

  // Group lines into rows by Y coordinate (lines within 3pt are same row)
  const ROW_THRESHOLD = 3;
  inTable.sort((a, b) => a.y - b.y);

  const rows: TextLine[][] = [];
  let currentRow: TextLine[] = [inTable[0]!];

  for (let i = 1; i < inTable.length; i++) {
    if (Math.abs(inTable[i]!.y - currentRow[0]!.y) < ROW_THRESHOLD) {
      currentRow.push(inTable[i]!);
    } else {
      rows.push(currentRow);
      currentRow = [inTable[i]!];
    }
  }
  rows.push(currentRow);

  if (rows.length < 2) return null; // Need at least header + 1 data row

  // Sort items within each row by X
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
  }

  // Detect columns: find consistent X positions across rows
  // Collect all X start positions
  const allXPositions: number[] = [];
  for (const row of rows) {
    for (const item of row) {
      allXPositions.push(item.x);
    }
  }

  // Cluster X positions into columns (within 5pt = same column)
  const COL_THRESHOLD = 5;
  allXPositions.sort((a, b) => a - b);
  const colBoundaries: number[] = [allXPositions[0]!];
  for (let i = 1; i < allXPositions.length; i++) {
    if (allXPositions[i]! - colBoundaries[colBoundaries.length - 1]! > COL_THRESHOLD) {
      colBoundaries.push(allXPositions[i]!);
    }
  }

  const numCols = colBoundaries.length;
  if (numCols < 2) return null; // Not a real table
  if (numCols > 20) return null; // Too many columns, likely not a table

  // Check consistency: most rows should have similar number of items
  const rowItemCounts = rows.map((r) => r.length);
  const medianItems = rowItemCounts.sort((a, b) => a - b)[Math.floor(rowItemCounts.length / 2)]!;
  const consistentRows = rows.filter((r) => Math.abs(r.length - medianItems) <= 1).length;

  if (consistentRows < rows.length * 0.6) {
    return null; // Inconsistent — likely complex table with merged cells, use TableFormer
  }

  // Assign items to columns
  const grid: string[][] = [];
  for (const row of rows) {
    const cells = new Array<string>(numCols).fill("");
    for (const item of row) {
      // Find nearest column
      let bestCol = 0;
      let bestDist = Infinity;
      for (let c = 0; c < numCols; c++) {
        const dist = Math.abs(item.x - colBoundaries[c]!);
        if (dist < bestDist) {
          bestDist = dist;
          bestCol = c;
        }
      }
      cells[bestCol] = cells[bestCol]! ? cells[bestCol] + " " + item.text : item.text;
    }
    grid.push(cells);
  }

  // Build Markdown
  if (grid.length === 0) return null;

  const lines: string[] = [];
  lines.push("| " + grid[0]!.join(" | ") + " |");
  lines.push("| " + grid[0]!.map(() => "---").join(" | ") + " |");
  for (let i = 1; i < grid.length; i++) {
    lines.push("| " + grid[i]!.join(" | ") + " |");
  }

  return lines.join("\n");
}
