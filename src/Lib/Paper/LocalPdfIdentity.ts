import type { ContentRegion } from "@/Types/Retrieval";
import { normalizeDoiIdentity } from "@/Lib/Paper/DoiIdentity";

/**
 * OCR sometimes inserts a space inside a DOI after a separator ("10.1039/ c9nr09347h",
 * "10.1172/jci. insight.143283"). A continuation is glued on only when it starts in lower case or
 * with a digit; a capitalised word after "doi. " is the next sentence.
 */
const DOI_PATTERN = /\b10\.\d{4,9}\/ ?[^\s"'<>]+(?: (?=[\p{Ll}\d])[^\s"'<>]+)?/gu;
const TRAILING_PUNCTUATION = /[.,;:)\]]+$/u;

/** Text of the first `pageCount` physical pages in reading order (page numbering base does not matter). */
export function leadingPagesText(regions: readonly ContentRegion[], pageCount = 2): string {
  const pages = [...new Set(regions.map((r) => r.pageNum))].sort((a, b) => a - b).slice(0, pageCount);
  const leading = new Set(pages);
  return regions
    .filter((r) => leading.has(r.pageNum))
    .map((r) => r.content)
    .join("\n");
}

/**
 * DOIs printed for the article itself, best candidate first (at most two). Front matter usually
 * prints the article DOI more than once (running head, footer, citation line) while cited DOIs
 * appear once, so the most frequent DOI wins and ties go to the earliest occurrence. When the
 * winner was glued across an OCR space, the unglued form follows as the fallback.
 */
export function extractLeadingDoiCandidates(text: string): string[] {
  const groups = new Map<string, { count: number; first: number; glued: string | null }>();
  for (const match of text.matchAll(DOI_PATTERN)) {
    const raw = match[0];
    const base = normalizeDoiIdentity((raw.split(" ")[0] ?? raw).replace(TRAILING_PUNCTUATION, ""));
    if (base == null) continue;
    const glued = /[./-] [^\s"'<>]+$/u.test(raw)
      ? normalizeDoiIdentity(raw.replace(/ (?=[^\s"'<>]+$)/u, "").replace(TRAILING_PUNCTUATION, ""))
      : null;
    const entry = groups.get(base);
    if (entry == null) groups.set(base, { count: 1, first: match.index, glued });
    else {
      entry.count++;
      entry.glued ??= glued;
    }
  }
  let best: { base: string; count: number; first: number; glued: string | null } | null = null;
  for (const [base, entry] of groups) {
    if (best == null || entry.count > best.count || (entry.count === best.count && entry.first < best.first))
      best = { base, ...entry };
  }
  if (best == null) return [];
  return best.glued == null || best.glued === best.base ? [best.base] : [best.glued, best.base];
}

/** Title regions of the first page that has one, joined; layout models split long titles by line. */
export function extractLayoutTitle(regions: readonly ContentRegion[]): string | null {
  const first = regions.find((r) => r.layoutLabel === "Title");
  if (first == null) return null;
  const title = regions
    .filter((r) => r.layoutLabel === "Title" && r.pageNum === first.pageNum)
    .map((r) => r.content.replace(/\s+/gu, " ").trim())
    .filter((s) => s.length > 0)
    .join(" ");
  return title.length >= 10 ? title : null;
}

/**
 * When the layout model labelled no Title, the article title is often its first Section-header
 * on the first page. Only a search candidate, never a guard: "INTRODUCTION" must not veto a DOI.
 */
export function extractHeadingFallback(regions: readonly ContentRegion[]): string | null {
  const firstPage = Math.min(...regions.map((r) => r.pageNum));
  const heading = regions.find((r) => r.pageNum === firstPage && r.layoutLabel === "Section-header");
  if (heading == null) return null;
  const text = heading.content.replace(/\s+/gu, " ").trim();
  return titleTokens(text).size >= 4 ? text : null;
}

function titleTokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((token) => token.length > 1),
  );
}

/** Token Jaccard similarity in [0, 1]; tolerant of OCR hyphenation and punctuation differences. */
export function titleSimilarity(a: string, b: string): number {
  const ta = titleTokens(a);
  const tb = titleTokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const token of ta) if (tb.has(token)) shared++;
  return shared / (ta.size + tb.size - shared);
}

/**
 * Whether a record title is embedded in the layout title: layout models often glue the article
 * type ("Review Article", "RESEARCH HIGHLIGHT") or the author line onto the title block. Short
 * record titles are excluded because they embed in too many strings to identify a paper.
 */
export function titleContains(layoutTitle: string, recordTitle: string, minTokens = 6): boolean {
  const layout = titleTokens(layoutTitle);
  const record = titleTokens(recordTitle);
  if (record.size < minTokens) return false;
  let shared = 0;
  for (const token of record) if (layout.has(token)) shared++;
  return shared / record.size >= 0.9;
}
