/**
 * Same-family reference matching for glyph-inventory suspects.
 * Usage: node --import tsx scripts/glyph-reference-match.ts <inventory dir> <outDir>
 * A suspect whose font family is installed locally (Office's Windows fonts, macOS Symbol) is compared
 * with every glyph of that family, rendered at the inventory's size and aligned at the origin. Two
 * versions of one design overlap almost exactly while different letters of the same font do not, so
 * this is far safer than matching against unrelated fonts. Writes <outDir>/part-0.json (inventory
 * part format, `best` = proposed character) for review sheets; verified rows go into the docext repo
 * (src/glyph-map.ts).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { fontFingerprints, init, renderFontGlyph } from "@citemine/docext";
import type { GlyphBitmap } from "@citemine/docext";
import { localModelsLocation } from "@/Lib/LocalModels/Manifest";

const SIZE = 40; // pixels per em, as in glyph-inventory.ts
const MIN_IOU = 0.8;
const MIN_LEAD = 0.05; // over the best glyph standing for a different character

const OFFICE = [
  "/Applications/Microsoft Word.app/Contents/Resources/DFonts",
  "/Applications/Microsoft Outlook.app/Contents/Resources/DFonts",
].find(existsSync);
const office = (...names: string[]) => (OFFICE == null ? [] : names.map((name) => join(OFFICE, name)));
// A symbol-encoded font (Windows Symbol) answers Unicode lookups with whatever sits at the same byte
// (asking for "b" returns its β), so only its symbol codes are read, with Unicode from the glyph name.
const FAMILIES: Array<{ pattern: RegExp; sources: string[]; symbolEncoded?: boolean }> = [
  {
    pattern: /Cambria/,
    sources: office("Cambria.ttc#0", "Cambria.ttc#1", "Cambriai.ttf", "Cambriab.ttf", "Cambriaz.ttf"),
  },
  { pattern: /(^|\+)Symbol/, sources: office("symbol.ttf"), symbolEncoded: true },
  {
    pattern: /Calibri/,
    sources: office("Calibri.ttf", "Calibrib.ttf", "Calibrii.ttf", "Calibriz.ttf", "calibril.ttf", "calibrili.ttf"),
  },
  { pattern: /Times/, sources: office("times.ttf", "timesbd.ttf", "timesi.ttf", "timesbi.ttf") },
  { pattern: /Arial/, sources: office("arial.ttf", "arialbd.ttf", "ariali.ttf", "arialbi.ttf") },
];

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const UNICODE = [...range(0x20, 0xfffd), ...range(0x1d400, 0x1d7ff)];
const SYMBOL_CODES = range(0xf020, 0xf0ff);

interface Reference {
  unicodes: number[];
  bitmap: GlyphBitmap;
}

function referenceGlyphs(source: string, symbolEncoded: boolean): Reference[] {
  const byFingerprint = new Map<string, Reference>();
  const add = (codePoints: number[], symbolCodes: boolean) => {
    fontFingerprints(source, codePoints).forEach((fingerprint, i) => {
      if (fingerprint === "") return;
      const glyph = renderFontGlyph(source, codePoints[i]!, SIZE);
      if (glyph == null || glyph.width === 0) return;
      const unicode = symbolCodes ? glyph.nameUnicode : codePoints[i]!;
      if (unicode <= 0) return;
      const known = byFingerprint.get(fingerprint);
      if (known != null) known.unicodes.push(unicode);
      else byFingerprint.set(fingerprint, { unicodes: [unicode], bitmap: glyph });
    });
  };
  if (symbolEncoded) add(SYMBOL_CODES, true);
  else add(UNICODE, false);
  return [...byFingerprint.values()];
}

/** Coverage overlap of two glyph bitmaps placed at the same origin. */
function overlap(a: GlyphBitmap, b: GlyphBitmap): number {
  const x0 = Math.min(a.left, b.left),
    y0 = Math.min(a.top, b.top);
  const x1 = Math.max(a.left + a.width, b.left + b.width),
    y1 = Math.max(a.top + a.height, b.top + b.height);
  const at = (g: GlyphBitmap, x: number, y: number) => {
    const gx = x - g.left,
      gy = y - g.top;
    return gx < 0 || gy < 0 || gx >= g.width || gy >= g.height ? 0 : (g.data[gy * g.width + gx] ?? 0);
  };
  let min = 0,
    max = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const p = at(a, x, y),
        q = at(b, x, y);
      min += Math.min(p, q);
      max += Math.max(p, q);
    }
  return max === 0 ? 0 : min / max;
}

const near = (a: GlyphBitmap, b: GlyphBitmap) =>
  Math.abs(a.top - b.top) <= 6 &&
  Math.abs(a.top + a.height - (b.top + b.height)) <= 6 &&
  Math.abs(a.left - b.left) <= 8 &&
  Math.abs(a.width - b.width) <= 8;

const suspectSchema = z.object({
  fingerprint: z.string(),
  font: z.string(),
  glyphName: z.string(),
  claimed: z.number(),
  mapped: z.number(),
  uses: z.number(),
  documents: z.array(z.string()),
  bitmap: z.object({ width: z.number(), height: z.number(), left: z.number(), top: z.number(), data: z.string() }),
});
const partSchema = z.object({ mismatches: z.array(suspectSchema) }).passthrough();

const [inventory, outDir] = process.argv.slice(2);
if (inventory == null || outDir == null) throw new Error("Usage: glyph-reference-match.ts <inventory dir> <outDir>");
mkdirSync(outDir, { recursive: true });
await init({ modelDir: localModelsLocation().dir, forceCpu: true });

const suspects = new Map<string, z.infer<typeof suspectSchema>>();
for (const name of readdirSync(inventory).filter((n) => /^part-\d+\.json$/.test(n)))
  for (const m of partSchema.parse(JSON.parse(readFileSync(join(inventory, name), "utf8"))).mismatches) {
    const known = suspects.get(m.fingerprint);
    if (known == null) suspects.set(m.fingerprint, m);
    else known.documents = [...new Set([...known.documents, ...m.documents])];
  }

const proposals = [];
for (const family of FAMILIES) {
  const members = [...suspects.values()].filter((m) => family.pattern.test(m.font) && m.mapped < 0);
  const sources = family.sources.filter((source) => existsSync(source.replace(/#\d+$/, "")));
  if (members.length === 0 || sources.length === 0) continue;
  const references = sources.flatMap((source) => referenceGlyphs(source, family.symbolEncoded === true));
  let proposed = 0;
  for (const m of members) {
    const bitmap: GlyphBitmap = { ...m.bitmap, data: Buffer.from(m.bitmap.data, "base64") };
    const scored = references
      .filter((ref) => near(bitmap, ref.bitmap))
      .map((ref) => ({ ref, iou: overlap(bitmap, ref.bitmap) }))
      .sort((a, b) => b.iou - a.iou);
    const best = scored[0];
    if (best == null || best.iou < MIN_IOU || best.ref.unicodes.includes(m.claimed)) continue;
    const rival = scored.find((s) => !s.ref.unicodes.some((u) => best.ref.unicodes.includes(u)));
    if (rival != null && best.iou - rival.iou < MIN_LEAD) continue;
    proposed++;
    proposals.push({ ...m, best: best.ref.unicodes[0]!, bestScore: best.iou, claimedScore: rival?.iou ?? 0 });
  }
  console.log(
    `${family.pattern}: ${references.length} reference glyphs, ${members.length} suspects, ${proposed} proposals`,
  );
}
writeFileSync(join(outDir, "part-0.json"), JSON.stringify({ mismatches: proposals }));
console.log(`${proposals.length} proposals → ${outDir}/part-0.json`);
