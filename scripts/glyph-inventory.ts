/**
 * Glyph inventory: find glyphs whose outline does not look like the character the PDF text layer
 * claims for it, across a set of PDFs.
 * Usage: node --import tsx scripts/glyph-inventory.ts <pdf-list.txt | pdf-dir> <outDir> [--shard K/N]
 *        node --import tsx scripts/glyph-inventory.ts --merge <outDir>
 * A scan writes <outDir>/part-K.json; --merge (or an unsharded scan) writes <outDir>/glyphs.json
 * (distinct mismatched outlines + per-font totals) and numbered contact sheets sheet-NN.png:
 * [glyph from the PDF | claimed character | best reference match] on a shared baseline.
 * Verified rows go into packages/docext/src/glyph-map.ts (outlines) or glyph-encodings.ts (glyph names).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { cropAndSavePng, getPageCount, init, inspectGlyphs, renderFontGlyph } from "@citemine/docext";
import type { GlyphBitmap, GlyphInfo } from "@citemine/docext";
import { resolveResource } from "@/Lib/Paths";

const SIZE = 40; // render size in pixels per em
const REPLACEMENT = 0xfffd; // what MuPDF reports for a glyph it cannot map
const GRID = 32; // shape comparison grid
// CJK claims are judged against system fonts where present (macOS paths); without one they are skipped.
const CJK_FONTS = [
  "/System/Library/Fonts/Supplemental/Songti.ttc",
  "/System/Library/Fonts/STHeiti Light.ttc",
  "/System/Library/Fonts/Hiragino Sans GB.ttc",
  "/System/Library/Fonts/Supplemental/AppleGothic.ttf",
].filter((path) => existsSync(path));
const REFERENCE_FONTS = [
  "Times-Roman",
  "Times-Italic",
  "Helvetica",
  "Symbol",
  "noto-math",
  "noto-symbol1",
  "noto-symbol2",
  ...CJK_FONTS,
];
const CLEAR_MATCH = 0.85; // claimed-character similarity at or above this needs no search
const MARGIN = 0.15; // a mismatch: another character scores at least this much higher than the claimed one
// Characters drawn alike in most fonts; confusing one for another is typography, not a decoding error.
// Compatibility forms (full-width, ligatures) and case are ignored too: small capitals are lowercase letters.
const LOOKALIKES = [
  "-‐‑‒–—―−",
  "'‘’‛`´′",
  '"“”‟″',
  "|∣│/",
  "[⌈⌊",
  "]⌉⌋",
  "℃(⟨",
  "lI1|J",
  "O0Οo○◯◦°θ",
  "oο",
  ".·∙⋅•",
  "*∗",
  "xх×",
  "µμ",
  "AΑ",
  "BΒ8",
  "EΕ",
  "HΗ",
  "IΙ",
  "KΚ",
  "MΜ",
  "NΝ",
  "PΡ",
  "TΤ",
  "XΧ",
  "YΥ",
  "ZΖ",
  "D0",
  "U0",
  "G6",
  "S5",
  "Z2",
];
const lookalike = (a: number, b: number) => {
  const [x, y] = [String.fromCodePoint(a), String.fromCodePoint(b)].map((c) => c.normalize("NFKC"));
  return x!.toLowerCase() === y!.toLowerCase() || LOOKALIKES.some((group) => group.includes(x!) && group.includes(y!));
};

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const CANDIDATES = [
  ...range(0x21, 0x7e),
  ...[0xa2, 0xa3, 0xa5, 0xa7, 0xa9, 0xac, 0xae, 0xb0, 0xb1, 0xb2, 0xb3, 0xb5, 0xb6, 0xb7, 0xb9, 0xbc, 0xbd, 0xd7, 0xf7],
  ...range(0x391, 0x3a9).filter((c) => c !== 0x3a2),
  ...range(0x3b1, 0x3c9),
  ...[0x3d1, 0x3d5, 0x3d6, 0x3f5, 0x131, 0x2113, 0x210f, 0x212b, 0x2103],
  ...[0x2010, 0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2020, 0x2021, 0x2022, 0x2026, 0x2030, 0x2032, 0x2033],
  ...[0x2070, 0x00b9, 0x2074, 0x2075, 0x2076, 0x2077, 0x2078, 0x2079, 0x207a, 0x207b, 0x207c, 0x207d, 0x207e],
  ...range(0x2080, 0x2089),
  ...[0x2190, 0x2191, 0x2192, 0x2193, 0x2194, 0x21d0, 0x21d2, 0x21d4],
  ...[0x2200, 0x2202, 0x2203, 0x2205, 0x2207, 0x2208, 0x2209, 0x220f, 0x2211, 0x2212, 0x2213, 0x2217, 0x2218, 0x2219],
  ...[0x221a, 0x221d, 0x221e, 0x2220, 0x2223, 0x2225, 0x2227, 0x2228, 0x2229, 0x222a, 0x222b, 0x223c, 0x2243, 0x2245],
  ...[0x2248, 0x2260, 0x2261, 0x2264, 0x2265, 0x226a, 0x226b, 0x2272, 0x2273, 0x2282, 0x2283, 0x2286, 0x2287],
  ...[0x2295, 0x2297, 0x2299, 0x22a5, 0x22c5, 0x2308, 0x2309, 0x230a, 0x230b, 0x27e8, 0x27e9],
  ...[0x25a0, 0x25a1, 0x25b2, 0x25b3, 0x25c6, 0x25c7, 0x25cb, 0x25cf, 0x2605, 0x2606, 0x2713, 0x2717],
];

interface Shape {
  grid: Float32Array; // blurred, mean-centred, unit-length coverage
  top: number; // em, y down from the baseline
  bottom: number;
}

function shapeOf(bitmap: GlyphBitmap | null, size: number): Shape | null {
  if (bitmap == null || bitmap.width === 0 || bitmap.height === 0) return null;
  const { width, height, data } = bitmap;
  let x0 = width,
    y0 = height,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if ((data[y * width + x] ?? 0) > 40) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1,
    h = y1 - y0 + 1;
  const scale = (GRID - 4) / Math.max(w, h);
  const offX = (GRID - w * scale) / 2,
    offY = (GRID - h * scale) / 2;
  const raw = new Float32Array(GRID * GRID);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const gx = Math.min(GRID - 1, Math.floor(offX + (x - x0 + 0.5) * scale));
      const gy = Math.min(GRID - 1, Math.floor(offY + (y - y0 + 0.5) * scale));
      raw[gy * GRID + gx]! += (data[y * width + x] ?? 0) / 255;
    }
  const grid = new Float32Array(GRID * GRID);
  for (let y = 0; y < GRID; y++)
    for (let x = 0; x < GRID; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const yy = y + dy,
            xx = x + dx;
          if (yy >= 0 && yy < GRID && xx >= 0 && xx < GRID)
            sum += raw[yy * GRID + xx]! * (dx === 0 && dy === 0 ? 2 : 1);
        }
      grid[y * GRID + x] = sum;
    }
  const mean = grid.reduce((a, b) => a + b, 0) / grid.length;
  let norm = 0;
  for (let i = 0; i < grid.length; i++) {
    grid[i]! -= mean;
    norm += grid[i]! ** 2;
  }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < grid.length; i++) grid[i]! /= norm;
  return { grid, top: (bitmap.top + y0) / size, bottom: (bitmap.top + y1 + 1) / size };
}

function similarity(a: Shape, b: Shape): number {
  let dot = 0;
  for (let i = 0; i < a.grid.length; i++) dot += a.grid[i]! * b.grid[i]!;
  const placement = (Math.abs(a.top - b.top) + Math.abs(a.bottom - b.bottom)) / 2;
  return dot - placement;
}

const references = new Map<number, Array<{ font: string; shape: Shape }>>();
function referenceShapes(codePoint: number) {
  let found = references.get(codePoint);
  if (found == null) {
    found = REFERENCE_FONTS.flatMap((font) => {
      const shape = shapeOf(renderFontGlyph(font, codePoint, SIZE), SIZE);
      return shape == null ? [] : [{ font, shape }];
    });
    references.set(codePoint, found);
  }
  return found;
}
const scoreAgainst = (shape: Shape, codePoint: number) =>
  Math.max(-1, ...referenceShapes(codePoint).map((ref) => similarity(shape, ref.shape)));

function bestMatch(shape: Shape): { codePoint: number; score: number } {
  let best = { codePoint: -1, score: -Infinity };
  for (const codePoint of CANDIDATES) {
    const score = scoreAgainst(shape, codePoint);
    if (score > best.score) best = { codePoint, score };
  }
  return best;
}

interface Mismatch {
  fingerprint: string;
  font: string;
  glyphName: string;
  /** Character extraction emits: the glyph map's when it knows the glyph, else the PDF's. */
  claimed: number;
  mapped: number;
  claimedScore: number;
  best: number;
  bestScore: number;
  uses: number;
  documents: string[];
  bitmap: GlyphBitmap;
}

const familyOf = (fontName: string) => fontName.replace(/^[A-Z]{6}\+/, "");

function listPdfs(input: string): string[] {
  if (statSync(input).isDirectory())
    return readdirSync(input, { recursive: true, encoding: "utf8" })
      .filter((name) => name.toLowerCase().endsWith(".pdf"))
      .map((name) => join(input, name));
  return readFileSync(input, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

// ── Contact sheets ─────────────────────────────────────────────

const CELL_W = 190,
  CELL_H = 64,
  COLUMNS = 6,
  ROWS = 14,
  BASELINE = 46;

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

function writeSheets(mismatches: Mismatch[], outDir: string) {
  const perSheet = COLUMNS * ROWS;
  const width = COLUMNS * CELL_W,
    height = ROWS * CELL_H;
  for (let sheet = 0; sheet * perSheet < mismatches.length; sheet++) {
    const canvas = Buffer.alloc(width * height * 3, 255);
    mismatches.slice(sheet * perSheet, (sheet + 1) * perSheet).forEach((m, i) => {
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
        const glyph = renderFontGlyph("Helvetica", digit.codePointAt(0)!, 11);
        blit(canvas, width, glyph, digitX, cellY + 11);
        digitX += 7;
      }
      blit(canvas, width, m.bitmap, cellX + 30, cellY + BASELINE);
      const claimedFont = m.claimed > 0 ? referenceShapes(m.claimed)[0] : undefined;
      if (claimedFont != null)
        blit(canvas, width, renderFontGlyph(claimedFont.font, m.claimed, SIZE), cellX + 85, cellY + BASELINE);
      const ref = referenceShapes(m.best)[0];
      if (ref != null) blit(canvas, width, renderFontGlyph(ref.font, m.best, SIZE), cellX + 140, cellY + BASELINE);
    });
    cropAndSavePng(
      canvas,
      width,
      height,
      0,
      0,
      width,
      height,
      join(outDir, `sheet-${String(sheet).padStart(2, "0")}.png`),
    );
  }
}

// ── Scan ───────────────────────────────────────────────────────

interface ScanResult {
  pdfs: number;
  distinctOutlines: number;
  unfingerprinted: number;
  fontDocuments: Map<string, Set<string>>;
  mismatches: Mismatch[];
}

function scan(pdfs: string[]): ScanResult {
  const seen = new Map<string, Mismatch | null>(); // fingerprint → mismatch, or null when it matches
  const fontDocuments = new Map<string, Set<string>>();
  let unfingerprinted = 0;
  for (const [index, pdf] of pdfs.entries()) {
    let pages: number;
    try {
      pages = getPageCount(pdf);
    } catch (error) {
      console.warn(`skip ${pdf}: ${(error as Error).message}`);
      continue;
    }
    for (let page = 0; page < pages; page++) {
      let glyphs;
      try {
        glyphs = inspectGlyphs(pdf, page, SIZE);
      } catch (error) {
        console.warn(`skip ${pdf} p${page + 1}: ${(error as Error).message}`);
        continue;
      }
      for (const glyph of glyphs) {
        const family = familyOf(glyph.fontName);
        const documents = fontDocuments.get(family) ?? new Set<string>();
        fontDocuments.set(family, documents.add(pdf));
        if (glyph.fingerprint === "") {
          unfingerprinted++;
          continue;
        }
        const known = seen.get(glyph.fingerprint);
        if (known !== undefined) {
          if (known != null) {
            known.uses += glyph.count;
            if (!known.documents.includes(pdf)) known.documents.push(pdf);
          }
          continue;
        }
        seen.set(glyph.fingerprint, classify(glyph, family, pdf));
      }
    }
    if ((index + 1) % 50 === 0) console.log(`${index + 1}/${pdfs.length} PDFs, ${seen.size} distinct outlines`);
  }
  const mismatches = [...seen.values()].filter((m): m is Mismatch => m != null);
  return { pdfs: pdfs.length, distinctOutlines: seen.size, unfingerprinted, fontDocuments, mismatches };
}

function classify(glyph: GlyphInfo, family: string, pdf: string): Mismatch | null {
  const shape = shapeOf(glyph.bitmap, SIZE);
  if (shape == null || glyph.bitmap == null || glyph.unicode === -2 || glyph.ligature) return null;
  // Judge the character extraction will emit: the glyph map's, else the PDF's claim.
  const claim = glyph.mapped > 0 ? glyph.mapped : glyph.unicode;
  // Without a reference drawing (CJK, rare scripts) the claim cannot be judged.
  if (claim > 0 && claim !== REPLACEMENT && referenceShapes(claim).length === 0) return null;
  const claimedScore = claim > 0 && claim !== REPLACEMENT ? scoreAgainst(shape, claim) : -1;
  if (claimedScore >= CLEAR_MATCH) return null;
  const best = bestMatch(shape);
  if (claimedScore > -1 && (best.score - claimedScore < MARGIN || lookalike(claim, best.codePoint))) return null;
  return {
    fingerprint: glyph.fingerprint,
    font: family,
    glyphName: glyph.glyphName,
    claimed: claim,
    mapped: glyph.mapped,
    claimedScore,
    best: best.codePoint,
    bestScore: best.score,
    uses: glyph.count,
    documents: [pdf],
    bitmap: glyph.bitmap,
  };
}

// ── Parts and report ───────────────────────────────────────────

const partSchema = z.object({
  pdfs: z.number(),
  distinctOutlines: z.number(),
  unfingerprinted: z.number(),
  fontDocuments: z.record(z.string(), z.array(z.string())),
  mismatches: z.array(
    z.object({
      fingerprint: z.string(),
      font: z.string(),
      glyphName: z.string(),
      claimed: z.number(),
      mapped: z.number(),
      claimedScore: z.number(),
      best: z.number(),
      bestScore: z.number(),
      uses: z.number(),
      documents: z.array(z.string()),
      bitmap: z.object({ width: z.number(), height: z.number(), left: z.number(), top: z.number(), data: z.string() }),
    }),
  ),
});

function writePart(result: ScanResult, path: string) {
  const part: z.infer<typeof partSchema> = {
    pdfs: result.pdfs,
    distinctOutlines: result.distinctOutlines,
    unfingerprinted: result.unfingerprinted,
    fontDocuments: Object.fromEntries([...result.fontDocuments].map(([family, docs]) => [family, [...docs]])),
    mismatches: result.mismatches.map((m) => ({
      ...m,
      bitmap: { ...m.bitmap, data: m.bitmap.data.toString("base64") },
    })),
  };
  writeFileSync(path, JSON.stringify(part));
}

function readParts(dir: string): ScanResult {
  const merged: ScanResult = {
    pdfs: 0,
    distinctOutlines: 0,
    unfingerprinted: 0,
    fontDocuments: new Map(),
    mismatches: [],
  };
  const byFingerprint = new Map<string, Mismatch>();
  for (const name of readdirSync(dir).filter((n) => /^part-\d+\.json$/.test(n))) {
    const part = partSchema.parse(JSON.parse(readFileSync(join(dir, name), "utf8")));
    merged.pdfs += part.pdfs;
    merged.distinctOutlines += part.distinctOutlines;
    merged.unfingerprinted += part.unfingerprinted;
    for (const [family, docs] of Object.entries(part.fontDocuments)) {
      const set = merged.fontDocuments.get(family) ?? new Set<string>();
      merged.fontDocuments.set(family, set);
      for (const doc of docs) set.add(doc);
    }
    for (const m of part.mismatches) {
      const known = byFingerprint.get(m.fingerprint);
      if (known != null) {
        known.uses += m.uses;
        known.documents = [...new Set([...known.documents, ...m.documents])];
      } else
        byFingerprint.set(m.fingerprint, { ...m, bitmap: { ...m.bitmap, data: Buffer.from(m.bitmap.data, "base64") } });
    }
  }
  merged.mismatches = [...byFingerprint.values()];
  return merged;
}

function report(result: ScanResult, outDir: string) {
  const mismatches = result.mismatches.sort((a, b) => b.documents.length - a.documents.length || b.uses - a.uses);
  writeSheets(mismatches, outDir);
  const chr = (cp: number) => (cp > 0 ? String.fromCodePoint(cp) : "");
  const perFont = new Map<string, { mismatched: number; unmapped: number; uses: number }>();
  for (const m of mismatches) {
    const font = perFont.get(m.font) ?? { mismatched: 0, unmapped: 0, uses: 0 };
    perFont.set(m.font, font);
    if (m.claimed > 0 && m.claimed !== REPLACEMENT) font.mismatched++;
    else font.unmapped++;
    font.uses += m.uses;
  }
  writeFileSync(
    join(outDir, "glyphs.json"),
    JSON.stringify(
      {
        pdfs: result.pdfs,
        distinctOutlines: result.distinctOutlines,
        unfingerprinted: result.unfingerprinted,
        fonts: [...perFont]
          .map(([family, f]) => ({ family, ...f, documents: result.fontDocuments.get(family)?.size ?? 0 }))
          .sort((a, b) => b.uses - a.uses),
        mismatches: mismatches.map(({ bitmap: _bitmap, documents, ...m }, index) => ({
          index,
          ...m,
          claimedChar: chr(m.claimed),
          bestChar: chr(m.best),
          documents: documents.length,
          example: documents[0],
        })),
      },
      null,
      1,
    ),
  );
  console.log(
    `${result.pdfs} PDFs, ${result.distinctOutlines} outlines, ${mismatches.length} mismatched or unmapped → ${outDir}`,
  );
}

// ── Main ───────────────────────────────────────────────────────

const args = process.argv.slice(2);
await init({ modelDir: resolveResource("models"), forceCpu: true });
if (args[0] === "--merge") {
  const dir = args[1];
  if (dir == null) throw new Error("Usage: glyph-inventory.ts --merge <outDir>");
  report(readParts(dir), dir);
} else {
  const [input, outDir, flag, shardSpec] = args;
  if (input == null || outDir == null)
    throw new Error("Usage: glyph-inventory.ts <pdf-list|dir> <outDir> [--shard K/N]");
  mkdirSync(outDir, { recursive: true });
  const [k, n] = flag === "--shard" && shardSpec != null ? shardSpec.split("/").map(Number) : [0, 1];
  if (k == null || n == null || !(n >= 1 && k >= 0 && k < n)) throw new Error("--shard expects K/N with 0 <= K < N");
  const result = scan(listPdfs(input).filter((_, i) => i % n === k));
  if (n === 1) report(result, outDir);
  else writePart(result, join(outDir, `part-${k}.json`));
}
