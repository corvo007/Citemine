/**
 * PMC Open Access articles with both a PDF and JATS XML (AWS bucket pmc-oa-opendata, anonymous
 * HTTP), and the PDF's characters traced to the glyphs that draw them. Shared by
 * scripts/glyph-jats.ts (learning glyph rules) and scripts/glyph-dataset.ts (a glyph image dataset).
 */
import { existsSync, readFileSync, renameSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import { extractPage, getPageCount, inspectGlyphs } from "@citemine/docext";
import type { GlyphInfo } from "@citemine/docext";
import { withRetry } from "@/Lib/Concurrency/Retry";

const BUCKET = "https://pmc-oa-opendata.s3.amazonaws.com";
const MAX_PMC_ID = 13_400_000;
// Articles fetched ahead of analysis, and the per-request timeout; lower / raise both on a slow shared network.
export const DOWNLOADS = Number(process.env["PMC_DOWNLOADS"] ?? 8);
const TIMEOUT_MS = Number(process.env["PMC_TIMEOUT_MS"] ?? 120_000);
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
export type Article = z.infer<typeof articleSchema>;
const listingSchema = z.object({
  ListBucketResult: z.object({
    Contents: z.union([z.array(z.object({ Key: z.string() })), z.object({ Key: z.string() })]).optional(),
  }),
});

async function get(url: string): Promise<Response> {
  return withRetry(
    async () => {
      const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      return response;
    },
    { label: "PMC bucket", attempts: 4 },
  );
}

const keyOf = (s3Url: string) => s3Url.replace(/^s3:\/\/pmc-oa-opendata\//, "").replace(/\?.*$/, "");

export function readArticles(workDir: string): Article[] {
  const path = join(workDir, "articles.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => articleSchema.parse(JSON.parse(line)));
}

/** Draw articles at random points of the key space, at most `perPrefix` per DOI prefix; appends to articles.jsonl. */
export async function sample(workDir: string, count: number, perPrefix: number) {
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

export async function download(workDir: string, article: Article): Promise<{ pdf: string; xml: string }> {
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

// ── Tracing characters to glyphs ───────────────────────────────

export const familyOf = (fontName: string) => fontName.replace(/^[A-Z]{6}\+/, "");
const placeKey = (x: number, y: number) => `${Math.round(x * 100)},${Math.round(y * 100)}`;
export const privateUse = (cp: number) => cp >= 0xe000 && cp <= 0xf8ff;
/** Extraction output nobody can read: U+FFFD, private use or a control character. */
export const unusable = (ch: string) => {
  const cp = ch.codePointAt(0) ?? 0;
  return ch.length === 1 && (cp === 0xfffd || privateUse(cp) || cp < 0x20);
};

export interface Traced {
  chars: string[];
  glyphs: Array<GlyphInfo | undefined>;
  claims: number[];
  /** The character's centre lies in a box extractPage reports as suspect glyphs. */
  suspect: boolean[];
  page: number;
  /** The line's box in PDF units, as extractPage reports it. */
  box: { x: number; y: number; w: number; h: number };
}

export interface TracedPdf {
  pages: number;
  lines: Traced[];
  /** A font's characters run on in words (a text font), unlike symbol fonts drawn a character at a time. */
  textFont: (fontName: string) => boolean;
}

/** Every text line of the PDF with the glyph behind each character; `renderSize` > 0 adds glyph bitmaps. */
export function tracePdf(pdf: string, renderSize = 0): TracedPdf {
  const pages = getPageCount(pdf);
  const lines: Traced[] = [];
  for (let page = 0; page < pages; page++) {
    const at = new Map<string, Array<{ glyph: GlyphInfo; claim: number }>>();
    for (const glyph of inspectGlyphs(pdf, page, renderSize))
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
    const data = extractPage(pdf, page, 0.1);
    const inSuspect = (c: { x: number; y: number; w: number; h: number }) =>
      data.suspectGlyphs.some(
        (b) => c.x + c.w / 2 >= b.x1 && c.x + c.w / 2 <= b.x2 && c.y + c.h / 2 >= b.y1 && c.y + c.h / 2 <= b.y2,
      );
    for (const line of data.textLines) {
      const found = line.chars.map(glyphAt);
      lines.push({
        chars: line.chars.map((c) => c.text),
        glyphs: found.map((f) => f?.glyph),
        claims: found.map((f) => f?.claim ?? -1),
        suspect: line.chars.map(inSuspect),
        page,
        box: { x: line.x, y: line.y, w: line.w, h: line.h },
      });
    }
  }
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
  return { pages, lines, textFont };
}

/** A glyph whose meaning is in doubt: unusable claim, rule-changed, outside a text font, or not plain text. */
export function isDoubtful(traced: TracedPdf, line: Traced, i: number): boolean {
  const glyph = line.glyphs[i];
  const ch = line.chars[i]!;
  if (glyph == null || glyph.fingerprint === "" || glyph.ligature || /^[\s\p{Cf}]$/u.test(ch)) return false;
  const claim = line.claims[i]!;
  return (
    claim < 0x20 ||
    claim === 0xfffd ||
    privateUse(claim) ||
    glyph.mapped > 0 ||
    !traced.textFont(glyph.fontName) ||
    !PLAIN.test(ch)
  );
}
