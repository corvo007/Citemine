/**
 * Line images around glyphs extraction cannot decode, for reading them with a line OCR model in context
 * (docs/reports/2026-11-10-glyph-classifier-comparison.md). For every article of <workDir>/articles.jsonl
 * whose PDF is on disk: each text line holding a character that is still U+FFFD, private use or a control
 * character is cropped from the page rendered at ZOOM and saved as <workDir>/lines/<pmcid>/<n>.png, with
 * the line's characters and the positions (and outline fingerprints) of the undecodable ones in
 * <workDir>/lines/<pmcid>.json.
 *
 * Usage: node --import tsx scripts/glyph-line-crops.ts <workDir> [--shard K/N] [--drop-pdf]
 * --drop-pdf deletes each PDF once its lines are cropped (after glyph-dataset.ts has read it).
 */
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cropAndSavePng, extractPage, init } from "@citemine/docext";
import { resolveResource } from "@/Lib/Paths";
import { readArticles, tracePdf } from "./glyph-pmc";

const ZOOM = 4; // a 10 pt line is 40 px tall, close to the recogniser's 48 px input
const PAD = { x: 4, y: 2 }; // PDF units around the line box
const PER_OUTLINE = 3; // lines kept per (article, outline)
const PER_ARTICLE = 40;

const unusable = (ch: string) => {
  const cp = ch.codePointAt(0) ?? 0;
  return ch.length === 1 && (cp === 0xfffd || (cp >= 0xe000 && cp <= 0xf8ff) || cp < 0x20);
};

function crop(workDir: string, pmcid: string, pdf: string) {
  const traced = tracePdf(pdf);
  const perOutline = new Map<string, number>();
  const picked: Array<{ line: (typeof traced.lines)[number]; targets: Array<{ index: number; fingerprint: string }> }> =
    [];
  for (const line of traced.lines) {
    if (picked.length >= PER_ARTICLE) break;
    const targets = line.chars.flatMap((ch, index) => {
      const glyph = line.glyphs[index];
      return glyph != null && glyph.fingerprint !== "" && unusable(ch)
        ? [{ index, fingerprint: glyph.fingerprint }]
        : [];
    });
    const fresh = targets.filter((t) => (perOutline.get(t.fingerprint) ?? 0) < PER_OUTLINE);
    if (fresh.length === 0) continue;
    for (const fp of new Set(targets.map((t) => t.fingerprint))) perOutline.set(fp, (perOutline.get(fp) ?? 0) + 1);
    picked.push({ line, targets });
  }
  const dir = join(workDir, "lines", pmcid);
  mkdirSync(dir, { recursive: true });
  const records = [];
  for (const page of new Set(picked.map((p) => p.line.page))) {
    const data = extractPage(pdf, page, ZOOM);
    for (const { line, targets } of picked.filter((p) => p.line.page === page)) {
      const { x, y, w, h } = line.box;
      const png = join(dir, `${records.length}.png`);
      const x1 = Math.max(0, (x - PAD.x) * ZOOM),
        y1 = Math.max(0, (y - PAD.y) * ZOOM);
      const x2 = Math.min(data.width, (x + w + PAD.x) * ZOOM),
        y2 = Math.min(data.height, (y + h + PAD.y) * ZOOM);
      if (!cropAndSavePng(data.rgbBuffer, data.width, data.height, x1, y1, x2, y2, png)) continue;
      records.push({ page, png: `${pmcid}/${records.length}.png`, chars: line.chars, targets });
    }
  }
  writeFileSync(join(workDir, "lines", `${pmcid}.json`), JSON.stringify({ pmcid, lines: records }));
  return records.length;
}

const [workDir, ...rest] = process.argv.slice(2);
if (workDir == null) throw new Error("Usage: glyph-line-crops.ts <workDir> [--shard K/N] [--drop-pdf]");
const flag = rest.indexOf("--shard");
const [shard, shards] = flag >= 0 ? rest[flag + 1]!.split("/").map(Number) : [0, 1];
const dropPdf = rest.includes("--drop-pdf");
await init({ modelDir: resolveResource("models"), forceCpu: true });
mkdirSync(join(workDir, "lines"), { recursive: true });
let done = 0;
for (const [i, article] of readArticles(workDir).entries()) {
  if (i % shards! !== shard) continue;
  const pdf = join(workDir, "pdf", `${article.pmcid}.pdf`);
  // Only after glyph-dataset.ts has read the article: --drop-pdf must not delete a PDF it still needs.
  if (!existsSync(pdf) || !existsSync(join(workDir, "glyphs", `${article.pmcid}.json`))) continue;
  if (existsSync(join(workDir, "lines", `${article.pmcid}.json`))) continue;
  try {
    const n = crop(workDir, article.pmcid, pdf);
    if (n > 0) console.log(`${++done} ${article.pmcid} ${n} lines`);
    if (dropPdf) unlinkSync(pdf);
  } catch (error) {
    console.warn(`${article.pmcid}: ${(error as Error).message}`);
  }
}
console.log(`shard ${shard}/${shards} done`);
