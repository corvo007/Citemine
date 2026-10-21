import type { ArxivEntry } from "@/Providers/Search/ArXiv";
import { normalizeArxivEntry } from "@/Providers/Search/ArXiv";
import type { Locator } from "patchright";
import { getBrowserContext } from "@/Lib/Browser";
import { buildArxivQueries } from "@/Providers/Search/QueryBuilder";
import { dualSearchHelper, cascadeSearch } from "@/Providers/Search/SearchHelpers";
import type { SearchAdapter } from "./types";

/**
 * Search arXiv via browser (Patchright) — bypasses export API rate limits.
 * DOM scraping pattern, same as GoogleScholar.ts.
 *
 * URL: https://arxiv.org/search/?query=ENCODED&searchtype=all
 * DOM: li.arxiv-result with p.title, p.authors a, span.abstract-full
 * Note: arXiv search does NOT accept &size= or &start= URL params (returns 400).
 * Default page size is 25; sufficient for our use case since dualSearch runs two queries.
 */
export async function searchArxivBrowser(query: string, limit: number, timeoutMs: number): Promise<ArxivEntry[]> {
  const context = await getBrowserContext();
  const page = await context.newPage();

  try {
    const encoded = encodeURIComponent(query);
    await page.goto(`https://arxiv.org/search/?query=${encoded}&searchtype=all`, {
      timeout: timeoutMs,
      waitUntil: "domcontentloaded",
    });

    const entries = await page.locator("li.arxiv-result").all();
    const results: ArxivEntry[] = [];

    for (const entry of entries) {
      if (results.length >= limit) break;
      const parsed = await extractArxivEntry(entry);
      if (parsed !== null) results.push(parsed);
    }

    return results;
  } finally {
    await page.close();
  }
}

async function extractArxivEntry(entry: Locator): Promise<ArxivEntry | null> {
  // Title: p.title
  const title = await entry
    .locator("p.title")
    .textContent()
    .catch(() => null);
  if (title == null || title.trim().length === 0) return null;

  // Authors: p.authors > a elements
  const authorEls = await entry.locator("p.authors a").all();
  const authors: string[] = [];
  for (const a of authorEls) {
    const name = await a.textContent();
    if (name != null) authors.push(name.trim());
  }

  // Abstract: prefer .abstract-full (hidden but complete), fall back to .abstract-short
  const abstractFull = await entry
    .locator("span.abstract-full")
    .textContent()
    .catch(() => null);
  const abstractShort = await entry
    .locator("span.abstract-short")
    .textContent()
    .catch(() => null);
  const rawAbstract = abstractFull ?? abstractShort ?? "";
  const summary = rawAbstract
    .replace(/^\s*Abstract:\s*/i, "")
    .replace(/[▽△]\s*(More|Less)\s*$/g, "")
    .trim();

  // arXiv ID: p.list-title > a (first link text like "arXiv:2602.16327")
  const idText = await entry
    .locator("p.list-title a")
    .first()
    .textContent()
    .catch(() => null);
  const arxivId = idText?.replace(/^arXiv:/, "").trim() ?? "";
  if (arxivId.length === 0) return null;

  const pdfUrl = `https://arxiv.org/pdf/${arxivId}`;

  // Published date: first p.is-size-7 that contains "Submitted" (not "Comments:")
  const dateParagraphs = await entry.locator("p.is-size-7").all();
  let published = "";
  for (const dp of dateParagraphs) {
    const text = await dp.textContent().catch(() => null);
    if (text != null && text.includes("Submitted")) {
      const dateMatch = text.match(/(\d{1,2}\s+\w+,?\s+\d{4})/);
      if (dateMatch?.[1] != null) published = dateMatch[1];
      break;
    }
  }

  // DOI: look for doi link if present
  const doiLink = entry.locator('a[href^="https://doi.org/"]').first();
  const doiHref = await doiLink.getAttribute("href").catch(() => null);
  const doi = doiHref != null ? doiHref.replace("https://doi.org/", "") : null;

  // Journal ref
  const journalP = entry.locator("p:has-text('Journal ref:')");
  const journalText = await journalP.textContent().catch(() => null);
  const journalRef = journalText?.replace(/^Journal ref:\s*/i, "").trim() ?? null;

  return {
    arxivId: `http://arxiv.org/abs/${arxivId}`,
    title: title.trim().replace(/\s+/g, " "),
    summary,
    authors,
    published,
    pdfUrl,
    doi,
    journalRef: journalRef != null && journalRef.length > 0 ? journalRef : null,
    primaryCategory: null,
    comment: null,
  };
}

export const adapter: SearchAdapter<"arxiv_browser"> = {
  async search(config, plan, plain, limit, _signal) {
    return dualSearchHelper(
      () =>
        cascadeSearch(
          buildArxivQueries(plan),
          (query) => searchArxivBrowser(query, limit, config.timeoutMs),
          limit,
          (r) => r.arxivId,
        ),
      () => searchArxivBrowser(plain, limit, config.timeoutMs),
      normalizeArxivEntry,
    );
  },
};
