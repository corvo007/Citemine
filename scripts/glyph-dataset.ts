/**
 * A glyph image dataset from PMC articles: every outline drawn in an article's text lines, its
 * bitmap, what extraction emits for it and what the article's JATS text has in the same place.
 * Training and test data for a local glyph classifier (docs/research/2026-11-10-ocr-and-table-models.md §5.1).
 *
 * Usage: node --import tsx scripts/glyph-dataset.ts run <workDir> [--shard K/N] [--drop-pdf]
 *   For each article of <workDir>/articles.jsonl (drawn with glyph-jats.ts sample) that has no
 *   <workDir>/glyphs/<pmcid>.json yet: download it, trace each character to its glyph, read every
 *   character against JATS (glyph-jats-align.ts) and write one record per (outline, font, rule-mapped).
 *   Bitmaps of outlines this run has not stored go to <workDir>/bitmaps/part-K.jsonl, rendered at
 *   glyph-sheet.ts's SIZE pixels per em. --drop-pdf deletes a PDF this run downloaded once it is read.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
  appendFileSync,
} from "node:fs";
import { join } from "node:path";
import { init } from "@citemine/docext";
import type { GlyphBitmap } from "@citemine/docext";
import { localModelsLocation } from "@/Lib/LocalModels/Manifest";
import { IN_NAME, IN_REFERENCES, indexArticle, jatsText, readLine } from "./glyph-jats-align";
import { SIZE } from "./glyph-sheet";
import { DOWNLOADS, download, familyOf, isDoubtful, readArticles, tracePdf, unusable } from "./glyph-pmc";
import type { Article, Traced } from "./glyph-pmc";

interface GlyphRecord {
  fingerprint: string;
  font: string;
  glyphName: string;
  claimed: number;
  mapped: number;
  outputs: Record<string, number>;
  uses: number;
  doubtful: number;
  suspect: number;
  /**
   * JATS text at the glyph's uses, agreeing or not; "" where JATS has nothing there, or the combining
   * marks of the next letter when the glyph is an accent drawn apart from it (glyph-jats-align.ts mark).
   */
  truths: Record<string, number>;
  /**
   * Up to CONTEXTS windows around uses whose output is unusable: CONTEXT characters on each side, a
   * glyph whose output is unusable given as "#" + its fingerprint, the use itself as "@".
   */
  contexts: string[][];
  /**
   * Uses whose output is unusable, by where JATS has them: "references" (inside ref-list), "name" (a
   * person's name or a citation elsewhere), "text", or "unplaced" when the line could not be aligned.
   */
  unusableWhere: Record<string, number>;
}

const CONTEXTS = 20;
const CONTEXT = 10; // characters each side: most words fit whole, for a word-frequency check

interface PaperRecord {
  pmcid: string;
  prefix: string;
  pages: number;
  characters: number;
  read: number;
  error?: string;
  glyphs: GlyphRecord[];
}

const bump = (counts: Record<string, number>, key: string) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

function contextAt(line: Traced, at: number): string[] {
  const window: string[] = [];
  for (let j = at - CONTEXT; j <= at + CONTEXT; j++) {
    const ch = line.chars[j];
    if (ch == null) continue;
    const fingerprint = line.glyphs[j]?.fingerprint ?? "";
    window.push(j === at ? "@" : unusable(ch) && fingerprint !== "" ? `#${fingerprint}` : ch);
  }
  return window;
}

function analyze(
  article: Article,
  pdf: string,
  xml: string,
  newBitmap: (fingerprint: string, bitmap: GlyphBitmap) => void,
): PaperRecord {
  const traced = tracePdf(pdf, SIZE);
  const jats = indexArticle(jatsText(readFileSync(xml, "utf8")));
  const records = new Map<string, GlyphRecord>();
  let characters = 0,
    read = 0;
  for (const line of traced.lines) {
    characters += line.chars.length;
    const usable = new Set<number>();
    // A ligature glyph carries its first character; the rest follow with no glyph of their own ("f", "i").
    // Its output is the whole span, and its JATS reading the span's readings joined.
    const spanEnd = new Map<number, number>();
    const wanted = new Set<number>();
    line.glyphs.forEach((glyph, i) => {
      if (glyph == null || glyph.fingerprint === "" || /^[\s\p{Cf}]$/u.test(line.chars[i]!)) return;
      let end = i + 1;
      if (glyph.ligature) while (end < line.chars.length && line.glyphs[end] == null && line.claims[end] === -1) end++;
      // A ligature whose other characters were matched to glyphs of their own: its span is unknown, and its
      // reading would be the first letter only, so the use is left out.
      if (glyph.ligature && end === i + 1) return;
      if (end > i + 1) spanEnd.set(i, end);
      for (let j = i; j < end; j++) wanted.add(j);
      usable.add(i);
      if (glyph.bitmap != null) newBitmap(glyph.fingerprint, glyph.bitmap);
      const key = `${glyph.fingerprint}|${familyOf(glyph.fontName)}|${glyph.mapped > 0}`;
      let record = records.get(key);
      if (record == null) {
        record = {
          fingerprint: glyph.fingerprint,
          font: familyOf(glyph.fontName),
          glyphName: glyph.glyphName,
          claimed: line.claims[i]!,
          mapped: glyph.mapped,
          outputs: {},
          uses: 0,
          doubtful: 0,
          suspect: 0,
          truths: {},
          contexts: [],
          unusableWhere: {},
        };
        records.set(key, record);
      }
      record.uses++;
      bump(record.outputs, line.chars.slice(i, end).join(""));
      if (isDoubtful(traced, line, i)) record.doubtful++;
      if (line.suspect[i]) record.suspect++;
      if (unusable(line.chars[i]!) && record.contexts.length < CONTEXTS) record.contexts.push(contextAt(line, i));
    });
    if (usable.size === 0) continue;
    const scopeOf = new Map<number, number>();
    const readings = readLine(jats, line.chars, wanted, scopeOf);
    const truthAt = new Map(readings.map((r) => [r.index, r.mark ?? r.truth]));
    for (const i of usable) {
      if (!unusable(line.chars[i]!)) continue;
      const glyph = line.glyphs[i]!;
      const record = records.get(`${glyph.fingerprint}|${familyOf(glyph.fontName)}|${glyph.mapped > 0}`)!;
      const scope = scopeOf.get(i);
      bump(
        record.unusableWhere,
        scope == null ? "unplaced" : scope & IN_REFERENCES ? "references" : scope & IN_NAME ? "name" : "text",
      );
    }
    for (const i of usable) {
      const end = spanEnd.get(i) ?? i + 1;
      const parts: string[] = [];
      for (let j = i; j < end; j++) {
        const truth = truthAt.get(j);
        if (truth == null) break;
        parts.push(truth);
      }
      if (parts.length < end - i) continue; // part of the span not read: no reading
      read++;
      const glyph = line.glyphs[i]!;
      const record = records.get(`${glyph.fingerprint}|${familyOf(glyph.fontName)}|${glyph.mapped > 0}`)!;
      bump(record.truths, parts.join(""));
    }
  }
  return {
    pmcid: article.pmcid,
    prefix: article.prefix,
    pages: traced.pages,
    characters,
    read,
    glyphs: [...records.values()],
  };
}

async function run(workDir: string, shard: number, shards: number, dropPdf: boolean) {
  for (const dir of ["pdf", "xml", "glyphs", "bitmaps"]) mkdirSync(join(workDir, dir), { recursive: true });
  const bitmapFile = join(workDir, "bitmaps", `part-${shard}.jsonl`);
  const stored = new Set<string>();
  for (const name of readdirSync(join(workDir, "bitmaps")))
    for (const line of readFileSync(join(workDir, "bitmaps", name), "utf8").split("\n"))
      if (line !== "") stored.add(line.slice(16, 32)); // {"fingerprint":"<16 hex>"…
  const newBitmap = (fingerprint: string, bitmap: GlyphBitmap) => {
    if (stored.has(fingerprint)) return;
    stored.add(fingerprint);
    const { width, height, left, top } = bitmap;
    const row = { fingerprint, width, height, left, top, data: bitmap.data.toString("base64") };
    appendFileSync(bitmapFile, JSON.stringify(row) + "\n");
  };
  const todo = readArticles(workDir).filter(
    (a, i) => i % shards === shard && !existsSync(join(workDir, "glyphs", `${a.pmcid}.json`)),
  );
  console.log(`shard ${shard}/${shards}: ${todo.length} articles to read, ${stored.size} bitmaps stored`);
  let next = 0,
    done = 0;
  let analysis = Promise.resolve();
  const worker = async () => {
    while (next < todo.length) {
      const article = todo[next++]!;
      const pdfPath = join(workDir, "pdf", `${article.pmcid}.pdf`);
      const downloaded = !existsSync(pdfPath);
      let files: { pdf: string; xml: string } | undefined;
      let failure: string | undefined;
      try {
        files = await download(workDir, article);
      } catch (error) {
        failure = `download failed: ${(error as Error).message}`;
      }
      // Analysis is native and synchronous: one article at a time, in download order.
      analysis = analysis.then(() => {
        let record: PaperRecord;
        try {
          if (files == null) throw new Error(failure ?? "not downloaded");
          record = analyze(article, files.pdf, files.xml, newBitmap);
        } catch (error) {
          const message = (error as Error).message;
          record = {
            pmcid: article.pmcid,
            prefix: article.prefix,
            pages: 0,
            characters: 0,
            read: 0,
            error: message,
            glyphs: [],
          };
        }
        writeFileSync(join(workDir, "glyphs", `${article.pmcid}.json`), JSON.stringify(record));
        if (dropPdf && downloaded && files != null && !lstatSync(files.pdf).isSymbolicLink()) unlinkSync(files.pdf);
        console.log(
          `DONE ${++done}/${todo.length} ${article.pmcid} ${article.prefix} ${record.error ?? `${record.read}/${record.characters} read, ${record.glyphs.length} outlines`}`,
        );
      });
      await analysis;
    }
  };
  await Promise.all(Array.from({ length: DOWNLOADS }, worker));
}

const [command, workDir, ...rest] = process.argv.slice(2);
if (command !== "run" || workDir == null)
  throw new Error("Usage: glyph-dataset.ts run <workDir> [--shard K/N] [--drop-pdf]");
const flag = rest.indexOf("--shard");
const [shard, shards] = flag >= 0 ? rest[flag + 1]!.split("/").map(Number) : [0, 1];
if (!(Number.isInteger(shard) && Number.isInteger(shards) && shard! >= 0 && shard! < shards!))
  throw new Error("--shard K/N needs 0 <= K < N");
await init({ modelDir: localModelsLocation().dir, forceCpu: true });
await run(workDir, shard!, shards!, rest.includes("--drop-pdf"));
