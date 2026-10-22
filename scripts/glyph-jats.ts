/**
 * Learn what mis-encoded glyphs show from PMC articles, whose JATS XML is the publisher's own text.
 *
 * Usage (node --import tsx scripts/glyph-jats.ts ...):
 *   sample <workDir> <count> [--per-prefix N]  draw Open Access articles that have a PDF and JATS from
 *       PMC's AWS bucket (pmc-oa-opendata), at most N (default 40) per DOI prefix so no publisher
 *       dominates; appends to <workDir>/articles.jsonl.
 *   run <workDir> [--again]  download each article, trace every character extractPage emits to its
 *       glyph, read doubtful glyphs against the JATS text (glyph-jats-align.ts) and write
 *       <workDir>/obs/<pmcid>.json. --again re-reads articles already done (after a glyph map change).
 *   report <workDir>  merge observations per outline → report.json and contact sheets
 *       [PDF glyph | what extraction emits | what JATS has]: candidates-NN.png (no rule yet, JATS
 *       consistently reads otherwise) and conflicts-NN.png (a rule's output JATS contradicts).
 *   emit <report.json> <index[=text]...>  print glyph-map.ts entries for candidates verified on the
 *       sheets of that report (copy it before more articles change the numbering); "=text" replaces
 *       JATS's reading where the glyph shows something else.
 * Doubtful glyphs: no outline rule yet the PDF claims nothing usable, any glyph a rule changes,
 * every glyph of a font that never runs on in words (symbol, Pi and math fonts), and any character
 * outside letters, digits and basic punctuation.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import { extractPage, getPageCount, init, inspectGlyphs } from "@citemine/docext";
import type { GlyphInfo } from "@citemine/docext";
import { resolveResource } from "@/Lib/Paths";
import { withRetry } from "@/Lib/Retry";
import { fold, indexArticle, jatsText, readLine } from "./glyph-jats-align";
import { SIZE, writeSheets } from "./glyph-sheet";

const BUCKET = "https://pmc-oa-opendata.s3.amazonaws.com";
const MAX_PMC_ID = 13_400_000;
const DOWNLOADS = 8; // articles fetched ahead of analysis
const PLAIN = /^[A-Za-z0-9.,;:!?()[\]'"/%&-]$/u;

// ── Articles ───────────────────────────────────────────────────

const metadataSchema = z.object({
  pmcid: z.string(),
  doi: z.string().nullish(),
  citation: z.string().nullish(),
  is_manuscript: z.boolean(),
  is_historical_ocr: z.boolean(),
  is_retracted: z.boolean(),
  // Absent outside the Open Access subset (text-mining-only articles have XML alone).
  pdf_url: z.string().nullish(),
  xml_url: z.string().nullish(),
});
const articleSchema = z.object({
  pmcid: z.string(),
  doi: z.string().nullable(),
  citation: z.string().nullable(),
  prefix: z.string(),
  pdfKey: z.string(),
  xmlKey: z.string(),
});
type Article = z.infer<typeof articleSchema>;
const listingSchema = z.object({
  ListBucketResult: z.object({
    Contents: z.union([z.array(z.object({ Key: z.string() })), z.object({ Key: z.string() })]).optional(),
  }),
});

async function get(url: string): Promise<Response> {
  return withRetry(
    async () => {
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      return response;
    },
    { label: "PMC bucket", attempts: 4 },
  );
}

const keyOf = (s3Url: string) => s3Url.replace(/^s3:\/\/pmc-oa-opendata\//, "").replace(/\?.*$/, "");

function readArticles(workDir: string): Article[] {
  const path = join(workDir, "articles.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => articleSchema.parse(JSON.parse(line)));
}

async function sample(workDir: string, count: number, perPrefix: number) {
  const articles = readArticles(workDir);
  const known = new Set(articles.map((a) => a.pmcid));
  const perBucket = new Map<string, number>();
  for (const a of articles) perBucket.set(a.prefix, (perBucket.get(a.prefix) ?? 0) + 1);
  const listing = new XMLParser({ parseTagValue: false });
  let added = 0;
  const draw = async () => {
    // A random point in the key space, a few of the articles after it.
    const after = `metadata/PMC${1 + Math.floor(Math.random() * MAX_PMC_ID)}`;
    const page = await get(`${BUCKET}/?list-type=2&prefix=metadata/PMC&start-after=${after}&max-keys=40`);
    const contents = listingSchema.parse(listing.parse(await page.text())).ListBucketResult.Contents ?? [];
    const keys = (Array.isArray(contents) ? contents : [contents]).map((c) => c.Key);
    const picked = keys.sort(() => Math.random() - 0.5).slice(0, 3);
    const metadata = await Promise.all(
      picked.map(async (key) => metadataSchema.parse(await (await get(`${BUCKET}/${key}`)).json())),
    );
    for (const m of metadata) {
      if (m.pdf_url == null || m.xml_url == null || m.is_historical_ocr || m.is_retracted || known.has(m.pmcid))
        continue;
      const prefix = m.is_manuscript ? "manuscript" : (m.doi?.split("/")[0] ?? "no-doi");
      if ((perBucket.get(prefix) ?? 0) >= perPrefix) continue;
      perBucket.set(prefix, (perBucket.get(prefix) ?? 0) + 1);
      known.add(m.pmcid);
      const article: Article = {
        pmcid: m.pmcid,
        doi: m.doi ?? null,
        citation: m.citation ?? null,
        prefix,
        pdfKey: keyOf(m.pdf_url),
        xmlKey: keyOf(m.xml_url),
      };
      appendFileSync(join(workDir, "articles.jsonl"), JSON.stringify(article) + "\n");
      if (++added >= count) break;
    }
  };
  while (added < count) await Promise.all(Array.from({ length: DOWNLOADS }, draw));
  console.log(`${added} articles added; ${known.size} in total across ${perBucket.size} DOI prefixes`);
}

async function download(workDir: string, article: Article): Promise<{ pdf: string; xml: string }> {
  const pdf = join(workDir, "pdf", `${article.pmcid}.pdf`);
  const xml = join(workDir, "xml", `${article.pmcid}.xml`);
  for (const [path, key] of [
    [pdf, article.pdfKey],
    [xml, article.xmlKey],
  ] as const) {
    if (existsSync(path)) continue;
    const body = Buffer.from(await (await get(`${BUCKET}/${key}`)).arrayBuffer());
    writeFileSync(`${path}.part`, body);
    renameSync(`${path}.part`, path);
  }
  return { pdf, xml };
}

// ── Observation ────────────────────────────────────────────────

const glyphObsSchema = z.object({
  fingerprint: z.string(),
  font: z.string(),
  glyphName: z.string(),
  claimed: z.number(),
  output: z.string(),
  mapped: z.number(),
  readings: z.number(),
  agreed: z.number(),
  truths: z.record(z.string(), z.number()), // JATS readings that disagree, with counts
  examples: z.array(z.string()),
  bitmap: z
    .object({ width: z.number(), height: z.number(), left: z.number(), top: z.number(), data: z.string() })
    .nullable(),
});
type GlyphObs = z.infer<typeof glyphObsSchema>;
const paperObsSchema = z.object({
  pmcid: z.string(),
  prefix: z.string(),
  pages: z.number(),
  characters: z.number(),
  doubtful: z.number(),
  read: z.number(),
  error: z.string().optional(),
  glyphs: z.array(glyphObsSchema),
});
type PaperObs = z.infer<typeof paperObsSchema>;

const familyOf = (fontName: string) => fontName.replace(/^[A-Z]{6}\+/, "");
const placeKey = (x: number, y: number) => `${Math.round(x * 100)},${Math.round(y * 100)}`;
const privateUse = (cp: number) => cp >= 0xe000 && cp <= 0xf8ff;

interface Traced {
  chars: string[];
  glyphs: Array<GlyphInfo | undefined>;
  claims: number[];
  page: number;
}

function analyze(article: Article, pdf: string, xml: string): PaperObs {
  const pages = getPageCount(pdf);
  const lines: Traced[] = [];
  for (let page = 0; page < pages; page++) {
    const at = new Map<string, Array<{ glyph: GlyphInfo; claim: number }>>();
    for (const glyph of inspectGlyphs(pdf, page, 0))
      for (const p of glyph.placements) {
        const key = placeKey(p.x, p.y);
        at.set(key, [...(at.get(key) ?? []), { glyph, claim: p.unicode }]);
      }
    // Glyphs sharing an origin (a zero-width space before a letter) are told apart by what they claim.
    const glyphAt = (c: { text: string; originX: number; originY: number }) => {
      const here = at.get(placeKey(c.originX, c.originY)) ?? [];
      const cp = c.text.codePointAt(0);
      return here.length === 1 ? here[0] : here.find((h) => h.claim === cp || h.glyph.mapped === cp);
    };
    for (const line of extractPage(pdf, page, 0.1).textLines) {
      const found = line.chars.map(glyphAt);
      lines.push({
        chars: line.chars.map((c) => c.text),
        glyphs: found.map((f) => f?.glyph),
        claims: found.map((f) => f?.claim ?? -1),
        page,
      });
    }
  }
  // Fonts whose characters run on in words are text fonts; symbol fonts appear a character at a time.
  const runs = new Map<string, { chars: number; runs: number }>();
  for (const line of lines) {
    let previous: string | undefined;
    line.glyphs.forEach((glyph, i) => {
      if (glyph == null || line.chars[i]!.trim() === "") return;
      const stats = runs.get(glyph.fontName) ?? { chars: 0, runs: 0 };
      runs.set(glyph.fontName, stats);
      stats.chars++;
      if (glyph.fontName !== previous) stats.runs++;
      previous = glyph.fontName;
    });
  }
  const textFont = (font: string) => {
    const stats = runs.get(font);
    return stats != null && stats.chars >= 4 * stats.runs;
  };
  const doubtful = (line: Traced, i: number) => {
    const glyph = line.glyphs[i];
    const ch = line.chars[i]!;
    if (glyph == null || glyph.fingerprint === "" || glyph.ligature || /^[\s\p{Cf}]$/u.test(ch)) return false;
    const claim = line.claims[i]!;
    return (
      claim < 0x20 ||
      claim === 0xfffd ||
      privateUse(claim) ||
      glyph.mapped > 0 ||
      !textFont(glyph.fontName) ||
      !PLAIN.test(ch)
    );
  };

  const jats = indexArticle(jatsText(readFileSync(xml, "utf8")));
  const byFingerprint = new Map<string, GlyphObs & { pages: Set<number>; outputs: Map<string, number> }>();
  let characters = 0,
    doubtfulCount = 0,
    read = 0;
  for (const line of lines) {
    characters += line.chars.length;
    const wanted = new Set(line.chars.flatMap((_, i) => (doubtful(line, i) ? [i] : [])));
    if (wanted.size === 0) continue;
    doubtfulCount += wanted.size;
    for (const reading of readLine(jats, line.chars, wanted)) {
      read++;
      const glyph = line.glyphs[reading.index]!;
      const output = line.chars[reading.index]!;
      // Uses a rule changes and uses it leaves alone (the same outline in another font) stay apart.
      const key = `${glyph.fingerprint}|${glyph.mapped > 0}`;
      let obs = byFingerprint.get(key);
      if (obs == null) {
        obs = {
          fingerprint: glyph.fingerprint,
          font: familyOf(glyph.fontName),
          glyphName: glyph.glyphName,
          claimed: line.claims[reading.index]!,
          output,
          mapped: glyph.mapped,
          readings: 0,
          agreed: 0,
          truths: {},
          examples: [],
          bitmap: null,
          pages: new Set(),
          outputs: new Map(),
        };
        byFingerprint.set(key, obs);
      }
      obs.readings++;
      obs.outputs.set(output, (obs.outputs.get(output) ?? 0) + 1);
      if (reading.agrees) {
        obs.agreed++;
        continue;
      }
      obs.truths[reading.truth] = (obs.truths[reading.truth] ?? 0) + 1;
      obs.pages.add(line.page);
      if (obs.examples.length < 3) {
        const at = reading.index;
        obs.examples.push(
          `${line.chars.slice(Math.max(0, at - 30), at).join("")}⟦${output}→${reading.truth}⟧${line.chars.slice(at + 1, at + 31).join("")}`,
        );
      }
    }
  }
  // Bitmaps for glyphs JATS disagrees with, from a page where they occur.
  const disagreeing = [...byFingerprint.values()].filter((o) => o.agreed < o.readings);
  for (const page of new Set(disagreeing.map((o) => [...o.pages][0]!))) {
    const bitmaps = new Map(inspectGlyphs(pdf, page, SIZE).map((g) => [g.fingerprint, g.bitmap]));
    for (const o of disagreeing) {
      const bitmap = bitmaps.get(o.fingerprint);
      if (o.bitmap == null && bitmap != null) o.bitmap = { ...bitmap, data: bitmap.data.toString("base64") };
    }
  }
  return {
    pmcid: article.pmcid,
    prefix: article.prefix,
    pages,
    characters,
    doubtful: doubtfulCount,
    read,
    glyphs: [...byFingerprint.values()].map(({ pages: _pages, outputs, ...o }) => ({
      ...o,
      output: [...outputs].sort((a, b) => b[1] - a[1])[0]![0],
    })),
  };
}

async function run(workDir: string, again: boolean) {
  for (const dir of ["pdf", "xml", "obs"]) mkdirSync(join(workDir, dir), { recursive: true });
  const todo = readArticles(workDir).filter((a) => again || !existsSync(join(workDir, "obs", `${a.pmcid}.json`)));
  console.log(`${todo.length} articles to read`);
  let next = 0,
    done = 0;
  let analysis = Promise.resolve();
  const worker = async () => {
    while (next < todo.length) {
      const article = todo[next++]!;
      let files: { pdf: string; xml: string } | undefined;
      try {
        files = await download(workDir, article);
      } catch (error) {
        console.warn(`${article.pmcid}: download failed: ${(error as Error).message}`);
      }
      // Analysis is native and synchronous: one article at a time, in download order.
      analysis = analysis.then(() => {
        let obs: PaperObs;
        try {
          if (files == null) throw new Error("not downloaded");
          obs = analyze(article, files.pdf, files.xml);
        } catch (error) {
          obs = {
            pmcid: article.pmcid,
            prefix: article.prefix,
            pages: 0,
            characters: 0,
            doubtful: 0,
            read: 0,
            error: (error as Error).message,
            glyphs: [],
          };
        }
        writeFileSync(join(workDir, "obs", `${article.pmcid}.json`), JSON.stringify(obs));
        const disagree = obs.glyphs.filter((g) => g.agreed < g.readings).length;
        console.log(
          `DONE ${++done}/${todo.length} ${article.pmcid} ${article.prefix} ${obs.error ?? `${obs.read}/${obs.doubtful} read, ${disagree} glyphs disagree`}`,
        );
      });
      await analysis;
    }
  };
  await Promise.all(Array.from({ length: DOWNLOADS }, worker));
}

// ── Report ─────────────────────────────────────────────────────

interface Merged {
  fingerprint: string;
  fonts: Set<string>;
  glyphNames: Set<string>;
  claimed: Set<number>;
  outputs: Map<string, number>;
  mapped: number;
  readings: number;
  agreed: number;
  truths: Map<string, number>;
  papers: Set<string>;
  disagreeingPapers: Set<string>;
  examples: string[];
  bitmap: GlyphObs["bitmap"];
}

function merge(workDir: string): { merged: Merged[]; papers: PaperObs[] } {
  const papers = readdirSync(join(workDir, "obs"))
    .filter((name) => name.endsWith(".json"))
    .map((name) => paperObsSchema.parse(JSON.parse(readFileSync(join(workDir, "obs", name), "utf8"))));
  const byFingerprint = new Map<string, Merged>();
  for (const paper of papers)
    for (const g of paper.glyphs) {
      const key = `${g.fingerprint}|${g.mapped > 0}`;
      let m = byFingerprint.get(key);
      if (m == null) {
        m = {
          fingerprint: g.fingerprint,
          fonts: new Set(),
          glyphNames: new Set(),
          claimed: new Set(),
          outputs: new Map(),
          mapped: g.mapped,
          readings: 0,
          agreed: 0,
          truths: new Map(),
          papers: new Set(),
          disagreeingPapers: new Set(),
          examples: [],
          bitmap: null,
        };
        byFingerprint.set(key, m);
      }
      m.fonts.add(g.font);
      m.glyphNames.add(g.glyphName);
      m.claimed.add(g.claimed);
      m.outputs.set(g.output, (m.outputs.get(g.output) ?? 0) + g.readings);
      m.readings += g.readings;
      m.agreed += g.agreed;
      m.papers.add(paper.pmcid);
      for (const [truth, n] of Object.entries(g.truths)) m.truths.set(truth, (m.truths.get(truth) ?? 0) + n);
      if (g.agreed < g.readings) m.disagreeingPapers.add(paper.pmcid);
      for (const example of g.examples) if (m.examples.length < 4) m.examples.push(`${paper.pmcid}: ${example}`);
      m.bitmap ??= g.bitmap;
    }
  return { merged: [...byFingerprint.values()], papers };
}

// Readings where JATS has nothing (a separator dropped, a label in its own element) say nothing either way.
const topTruth = (m: Merged) => [...m.truths].filter(([truth]) => truth !== "").sort((a, b) => b[1] - a[1])[0];
const blank = (m: Merged) => m.truths.get("") ?? 0;
const disagreed = (m: Merged) => m.readings - m.agreed - blank(m);
const topOutput = (m: Merged) => [...m.outputs].sort((a, b) => b[1] - a[1])[0]![0];
const codePoints = (s: string) => [...s].map((c) => c.codePointAt(0)!);
// Agreeing readings record no truth: their output was the truth. Where that output is the top
// reading, they support it (the same outline already reads right in another font).
const support = (m: Merged, truth: string) =>
  Math.min(
    m.agreed,
    [...m.outputs].filter(([output]) => fold(output) === fold(truth)).reduce((n, [, count]) => n + count, 0),
  );

/** Unmapped glyphs JATS consistently reads as one other character; mapped glyphs JATS contradicts. */
function classify(merged: Merged[]) {
  const candidates = merged
    .filter((m) => {
      const top = topTruth(m);
      if (m.mapped > 0 || top == null) return false;
      return (
        top[1] + support(m, top[0]) >= 0.8 * (m.readings - blank(m)) &&
        disagreed(m) >= 2 &&
        (m.disagreeingPapers.size >= 2 || disagreed(m) >= 3)
      );
    })
    .sort((a, b) => b.disagreeingPapers.size - a.disagreeingPapers.size || b.readings - a.readings);
  const conflicts = merged
    .filter((m) => m.mapped > 0 && m.readings - blank(m) >= 3 && disagreed(m) >= 0.5 * (m.readings - blank(m)))
    .sort((a, b) => disagreed(b) - disagreed(a));
  return { candidates, conflicts };
}

function describe(m: Merged, index: number) {
  const top = topTruth(m);
  return {
    index,
    fingerprint: m.fingerprint,
    fonts: [...m.fonts],
    glyphNames: [...m.glyphNames],
    claimed: [...m.claimed].map((c) => (c >= 0 ? String.fromCodePoint(c) : "none")),
    output: topOutput(m),
    truth: top?.[0] ?? "",
    readings: m.readings,
    agreed: m.agreed,
    truths: Object.fromEntries(m.truths),
    papers: m.papers.size,
    disagreeingPapers: m.disagreeingPapers.size,
    examples: m.examples,
  };
}

function report(workDir: string) {
  const { merged, papers } = merge(workDir);
  const { candidates, conflicts } = classify(merged);
  const cell = (m: Merged) => ({
    glyph: m.bitmap && { ...m.bitmap, data: Buffer.from(m.bitmap.data, "base64") },
    columns: [codePoints(topOutput(m)), codePoints(topTruth(m)?.[0] ?? "")],
  });
  writeSheets(candidates.map(cell), workDir, "candidates");
  writeSheets(conflicts.map(cell), workDir, "conflicts");
  const failed = papers.filter((p) => p.error != null);
  const unresolved = merged.filter((m) => m.mapped <= 0 && disagreed(m) > 0 && !candidates.includes(m));
  writeFileSync(
    join(workDir, "report.json"),
    JSON.stringify(
      {
        papers: papers.length,
        failed: failed.map((p) => `${p.pmcid}: ${p.error}`),
        prefixes: Object.fromEntries(
          [...new Set(papers.map((p) => p.prefix))].map((prefix) => [
            prefix,
            papers.filter((p) => p.prefix === prefix).length,
          ]),
        ),
        characters: papers.reduce((n, p) => n + p.characters, 0),
        doubtful: papers.reduce((n, p) => n + p.doubtful, 0),
        read: papers.reduce((n, p) => n + p.read, 0),
        outlinesRead: merged.length,
        candidates: candidates.map(describe),
        conflicts: conflicts.map(describe),
        unresolved: unresolved
          .sort((a, b) => disagreed(b) - disagreed(a))
          .slice(0, 300)
          .map((m, i) => describe(m, i)),
      },
      null,
      1,
    ),
  );
  console.log(
    `${papers.length} papers (${failed.length} failed), ${merged.length} outlines read: ${candidates.length} candidates, ${conflicts.length} conflicts, ${unresolved.length} unresolved → ${workDir}`,
  );
}

const reviewedSchema = z.object({
  candidates: z.array(
    z.object({
      index: z.number(),
      fingerprint: z.string(),
      fonts: z.array(z.string()),
      claimed: z.array(z.string()),
      truth: z.string(),
    }),
  ),
});
// Compatibility and lookalike forms JATS uses, written the way glyph-map.ts entries are.
const CANONICAL = new Map([
  ["µ", "μ"],
  ["∗", "*"],
  ["ɛ", "ε"],
]);

/** glyph-map.ts entries for rows of a reviewed report; "16=◦" replaces row 16's reading. */
function emit(reportPath: string, picks: string[]) {
  const { candidates } = reviewedSchema.parse(JSON.parse(readFileSync(reportPath, "utf8")));
  for (const pick of picks) {
    const [index, override] = pick.split("=");
    const row = candidates.find((c) => c.index === Number(index));
    if (row == null) throw new Error(`No candidate ${index} in ${reportPath}`);
    const truth = override ?? [...row.truth].map((ch) => CANONICAL.get(ch) ?? ch).join("");
    const first = row.claimed[0] ?? "none";
    const code = first.codePointAt(0) ?? 0;
    // A claim that would not show (none, U+FFFD, private use, controls) is written as its code.
    const claim =
      first === "none"
        ? "U+FFFD"
        : /^[\p{Co}\p{Cc}\p{Cf}\uFFFD]$/u.test(first)
          ? `U+${code.toString(16).toUpperCase().padStart(4, "0")}`
          : first;
    const value =
      [...truth].length === 1
        ? `codePoint: 0x${truth.codePointAt(0)!.toString(16).padStart(4, "0")}`
        : `text: ${JSON.stringify(truth)}`;
    console.log(
      `  { fingerprint: "${row.fingerprint}", ${value}, source: "${row.fonts[0]} ${claim} (JATS)" }, // ${truth}`,
    );
  }
}

// ── Main ───────────────────────────────────────────────────────

const [command, workDir, ...rest] = process.argv.slice(2);
if (workDir == null) throw new Error("Usage: glyph-jats.ts sample|run|report|emit <workDir> ...");
if (command === "sample") {
  mkdirSync(workDir, { recursive: true });
  const count = Number(rest[0]);
  const flag = rest.indexOf("--per-prefix");
  const perPrefix = flag >= 0 ? Number(rest[flag + 1]) : 40;
  if (!(count > 0 && perPrefix > 0)) throw new Error("Usage: glyph-jats.ts sample <workDir> <count> [--per-prefix N]");
  await sample(workDir, count, perPrefix);
} else if (command === "run") {
  await init({ modelDir: resolveResource("models"), forceCpu: true });
  await run(workDir, rest.includes("--again"));
} else if (command === "report") {
  await init({ modelDir: resolveResource("models"), forceCpu: true });
  report(workDir);
} else if (command === "emit") {
  emit(workDir, rest);
} else throw new Error(`Unknown command ${command}`);
