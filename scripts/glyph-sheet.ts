/**
 * Contact sheets for reviewing glyphs by eye: numbered cells, each a glyph from a PDF followed by
 * reference renderings of the characters it is compared with, on a shared baseline.
 * Used by scripts/glyph-inventory.ts and scripts/glyph-jats.ts.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { cropAndSavePng, renderFontGlyph } from "@citemine/docext";
import type { GlyphBitmap } from "@citemine/docext";

export const SIZE = 40; // render size in pixels per em
// CJK claims are judged against system fonts where present (macOS paths); without one they are skipped.
const CJK_FONTS = [
  "/System/Library/Fonts/Supplemental/Songti.ttc",
  "/System/Library/Fonts/STHeiti Light.ttc",
  "/System/Library/Fonts/Hiragino Sans GB.ttc",
  "/System/Library/Fonts/Supplemental/AppleGothic.ttf",
].filter((path) => existsSync(path));
export const REFERENCE_FONTS = [
  "Times-Roman",
  "Times-Italic",
  "Helvetica",
  "Symbol",
  "noto-math",
  "noto-symbol1",
  "noto-symbol2",
  ...CJK_FONTS,
];

const inked = (bitmap: GlyphBitmap | null) => bitmap != null && bitmap.data.some((v) => v > 40);

/** The first reference font's drawing of a character, or null when none has it. */
export function referenceGlyph(codePoint: number, size = SIZE): GlyphBitmap | null {
  for (const font of REFERENCE_FONTS) {
    const bitmap = renderFontGlyph(font, codePoint, size);
    if (inked(bitmap)) return bitmap;
  }
  return null;
}

export interface SheetCell {
  glyph: GlyphBitmap | null;
  /** Characters drawn after the glyph, one group per column; a group of several shrinks to fit. */
  columns: number[][];
}

const CELL_W = 190,
  CELL_H = 64,
  COLUMNS = 6,
  ROWS = 14,
  BASELINE = 46,
  COLUMN_X = [85, 140];

function blit(canvas: Buffer, canvasW: number, bitmap: GlyphBitmap | null, originX: number, originY: number) {
  if (bitmap == null) return;
  for (let y = 0; y < bitmap.height; y++)
    for (let x = 0; x < bitmap.width; x++) {
      const cx = originX + bitmap.left + x,
        cy = originY + bitmap.top + y;
      const ink = bitmap.data[y * bitmap.width + x] ?? 0;
      if (ink === 0 || cx < 0 || cy < 0 || cx >= canvasW) continue;
      const at = (cy * canvasW + cx) * 3;
      for (let c = 0; c < 3; c++) canvas[at + c] = Math.min(canvas[at + c]!, 255 - ink);
    }
}

/** Write sheet-NN.png files (prefix-NN.png) in outDir; cell numbers are positions in `cells`. */
export function writeSheets(cells: SheetCell[], outDir: string, prefix = "sheet") {
  const perSheet = COLUMNS * ROWS;
  const width = COLUMNS * CELL_W,
    height = ROWS * CELL_H;
  for (let sheet = 0; sheet * perSheet < cells.length; sheet++) {
    const canvas = Buffer.alloc(width * height * 3, 255);
    cells.slice(sheet * perSheet, (sheet + 1) * perSheet).forEach((cell, i) => {
      const cellX = (i % COLUMNS) * CELL_W,
        cellY = Math.floor(i / COLUMNS) * CELL_H;
      for (let x = cellX + 2; x < cellX + CELL_W - 2; x++) {
        const at = ((cellY + BASELINE) * width + x) * 3;
        canvas[at] = 255;
        canvas[at + 1] = 190;
        canvas[at + 2] = 190;
      }
      let digitX = cellX + 2;
      for (const digit of String(sheet * perSheet + i)) {
        blit(canvas, width, renderFontGlyph("Helvetica", digit.codePointAt(0)!, 11), digitX, cellY + 11);
        digitX += 7;
      }
      blit(canvas, width, cell.glyph, cellX + 30, cellY + BASELINE);
      cell.columns.slice(0, COLUMN_X.length).forEach((codePoints, column) => {
        const size = codePoints.length <= 1 ? SIZE : Math.max(12, Math.floor(50 / codePoints.length));
        let x = cellX + COLUMN_X[column]!;
        for (const codePoint of codePoints) {
          const bitmap = referenceGlyph(codePoint, size);
          blit(canvas, width, bitmap, x, cellY + BASELINE);
          x += Math.max(size / 3, (bitmap?.left ?? 0) + (bitmap?.width ?? 0) + 2);
        }
      });
    });
    cropAndSavePng(
      canvas,
      width,
      height,
      0,
      0,
      width,
      height,
      join(outDir, `${prefix}-${String(sheet).padStart(2, "0")}.png`),
    );
  }
}
