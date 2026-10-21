import type { Locator } from "patchright";
import { getBrowserContext } from "@/Lib/Browser";
import { extractDomain } from "@/Providers/Search/DomainUtils";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { buildGoogleScholarQueries } from "@/Providers/Search/QueryBuilder";
import { dualSearchHelper, cascadeSearch } from "@/Providers/Search/SearchHelpers";
import type { SearchAdapter } from "./types";

/** Raw result scraped from Google Scholar DOM */
export interface GoogleScholarResult {
  title: string;
  url: string | null;
  authors: string;
  year: number | null;
  journal: string | null;
  snippet: string | null;
  citationCount: number | null;
  pdfUrl: string | null;
}

/**
 * Search Google Scholar via browser (Patchright).
 *
 * ⚠️ DISABLED (2026-04-15) — Google Scholar 无官方 API，所有自动化方案均不可靠：
 *   - HTTP 请求（requests/impit/curl）：页面是客户端 JS 渲染，服务端返回空壳 HTML，
 *     无论 TLS 指纹/headers 多真实都拿不到搜索结果。
 *   - Headless 浏览器（Patchright）：能执行 JS，但 Google 基于 IP 频率 + 行为分析
 *     弹 reCAPTCHA，persistent context cookie 也无法绕过。
 *   - 真实浏览器（用户的 Chrome + Google 登录态）：唯一可用方案，但依赖用户登录态，
 *     不适合作为后台自动化 provider。
 *
 * 结论：Google Scholar 搜索结果与 S2 + CrossRef + OpenAlex + PubMed 高度重叠，
 * 边际收益不值得维护一个不可靠的爬虫。保持 disabled。
 *
 * 如需恢复，可行方向：
 *   1. SerpAPI/ScraperAPI 等付费代理（~$50/月）
 *   2. 用户浏览器连接模式（类似 Zotero Connector，用户的真实登录态）
 *
 * 详见 docs/research/2026-04-15-google-scholar-investigation.md
 */
export async function searchGoogleScholar(
  query: string,
  limit: number,
  timeoutMs: number,
): Promise<GoogleScholarResult[]> {
  const context = await getBrowserContext();
  const page = await context.newPage();

  try {
    const encodedQuery = encodeURIComponent(query);
    await page.goto(`https://scholar.google.com/scholar?q=${encodedQuery}&hl=en`, {
      timeout: timeoutMs,
      waitUntil: "domcontentloaded",
    });

    const entries = await page.locator(".gs_r.gs_or.gs_scl").all();
    const results: GoogleScholarResult[] = [];

    for (const entry of entries) {
      if (results.length >= limit) break;
      const parsed = await extractEntry(entry);
      if (parsed !== null) results.push(parsed);
    }

    return results;
  } finally {
    await page.close();
  }
}

/** Extract one search result from a Patchright locator */
async function extractEntry(entry: Locator): Promise<GoogleScholarResult | null> {
  const titleLink = entry.locator("h3.gs_rt a");
  const titleText = entry.locator("h3.gs_rt");
  const meta = entry.locator(".gs_a");
  const snippet = entry.locator(".gs_rs");
  const pdfLink = entry.locator(".gs_or_ggsm a, .gs_ggs a").first();
  const citeLinks = entry.locator(".gs_fl a");

  const title = (await titleLink.textContent().catch(() => null)) ?? (await titleText.textContent()) ?? "";
  if (title.trim().length === 0) return null;

  const url = await titleLink.getAttribute("href").catch(() => null);
  const metaText = (await meta.textContent()) ?? "";
  const snippetText = await snippet.textContent().catch(() => null);
  const pdfUrl = await pdfLink.getAttribute("href").catch(() => null);

  // Find citation count from footer links
  let citationCount: number | null = null;
  const citeCount = await citeLinks.count();
  for (let i = 0; i < citeCount; i++) {
    const text = await citeLinks.nth(i).textContent();
    const match = text?.match(/Cited by (\d+)/);
    if (match?.[1] != null) {
      citationCount = parseInt(match[1], 10);
      break;
    }
  }

  return parseMetadata(title.trim(), url, metaText.trim(), snippetText?.trim() ?? null, citationCount, pdfUrl);
}

/** Parse the metadata string: "Author1, Author2 - Journal, Year - Publisher" */
function parseMetadata(
  title: string,
  url: string | null,
  meta: string,
  snippet: string | null,
  citationCount: number | null,
  pdfUrl: string | null,
): GoogleScholarResult {
  const parts = meta.split(" - ");
  const authors = parts[0]?.trim() ?? "";

  let year: number | null = null;
  let journal: string | null = null;

  for (let i = 1; i < parts.length; i++) {
    const segment = parts[i];
    if (segment == null) continue;
    const trimmed = segment.trim();
    const yearMatch = trimmed.match(/\b(19|20)\d{2}\b/);
    const yearStr = yearMatch?.[0];
    if (yearStr != null) {
      year = parseInt(yearStr, 10);
      const journalPart = trimmed.replace(yearStr, "").replace(/,\s*$/, "").trim();
      if (journalPart.length > 0) journal = journalPart;
      break;
    }
  }

  return { title, url, authors, year, journal, snippet, citationCount, pdfUrl };
}

// ─── Normalizer ───

/** Convert Google Scholar result to NormalizedPaper */
export function normalizeGoogleScholarEntry(p: GoogleScholarResult): NormalizedPaper {
  const landingPageUrl = p.url ?? null;
  return {
    doi: null,
    title: p.title ?? "Untitled",
    authors: p.authors != null ? p.authors.split(/,\s*/).filter(Boolean) : [],
    year: p.year ?? null,
    citationCount: p.citationCount ?? null,
    isRetracted: false,
    pdfUrl: p.pdfUrl ?? null,
    landingPageUrl,
    publisherDomain: extractDomain(landingPageUrl),
    journal: p.journal ?? null,
    abstract: p.snippet ?? null,
  };
}

export const adapter: SearchAdapter<"google_scholar"> = {
  async search(config, plan, plain, limit, _signal) {
    return dualSearchHelper(
      () =>
        cascadeSearch(
          buildGoogleScholarQueries(plan),
          (query) => searchGoogleScholar(query, limit, config.timeoutMs),
          limit,
          (r) => r.title,
        ),
      () => searchGoogleScholar(plain, limit, config.timeoutMs),
      normalizeGoogleScholarEntry,
    );
  },
};
