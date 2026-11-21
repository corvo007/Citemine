/**
 * Lightweight HTML content extraction using Defuddle + linkedom.
 *
 * Shared extraction for HTTP responses and HTML returned by the browser connector:
 *   Layer 1: Defuddle with contentSelector (per-publisher precision)
 *   Layer 2: Defuddle generic mode (selector failed / publisher unknown)
 *
 * Both acquisition paths use the same server-side DOM parsing and body threshold.
 * No browser needed — fast (~200ms) and memory-efficient.
 */

import { http } from "@/Lib/HttpClient";
import { countArticleWords } from "@/Lib/FullText/BodyPresence";
import { removeElements } from "@/Lib/Html/HtmlParser";
import { log } from "@/Lib/Logger";
import { prepareArticleHtml } from "@/Lib/FullText/ArticleHtmlCleaning";
import {
  inlineLinkedTables,
  inlinePlosTables,
  linkedTablePages,
  plosArticleXmlUrl,
  tableFromTablePage,
} from "@/Lib/FullText/LinkedTables";
import { jatsTablesByDoi } from "@/Providers/FullText/ApiExtractor";
import { inlineEmbeddedTables } from "@/Lib/FullText/EmbeddedTables";

/**
 * Most linked tables read for one article page. The library's largest work has 132 table objects,
 * continuation splits of long tables included, and its 10th largest 28; the cap only stops a
 * pathological page from issuing hundreds of requests.
 */
const MAX_LINKED_TABLES = 100;

// Remove publisher navigation and article back matter before readability extraction.
// Paywalled Nature pages expose long reference lists even when the body is absent.
const NON_BODY_SELECTORS = [
  "style",
  "script:not([type^='math/'])",
  "template",
  "dialog",
  "nav",
  "aside",
  '[role="complementary"]',
  '[role="navigation"]',
  ...[
    "References",
    "Rights and permissions",
    "Acknowledgements",
    "Funding",
    "Author information",
    "Ethics declarations",
    "Peer review",
    "Additional information",
    "Supplementary information",
    "About this article",
    "Inline Recommendations",
    "Similar content being viewed by others",
    "Further reading",
    "Data availability",
    "Code availability",
    "Source data",
    "Extended data figures and tables",
  ].map((title) => `section[data-title="${title}"]`),
  ".c-article-references",
  ".ref-list",
  "section.associated-data",
  "section.supplementary-materials",
  "#Bib1",
  "#rightslink-section",
  ".sprcom-buybox-articleDarwin",
  ".c-article-access-provider",
  ".c-article-metrics",
  ".c-article-footer",
  "#article-comments-section",
  '[aria-labelledby="content-related-subjects"]',
  // Figshare's viewer, once rendered in a browser, holds the text of supplementary PDFs (ACS).
  "figshare-widget",
  // Cell Press / The Lancet: every citation carries a hidden preview of the reference it cites.
  ".reference-citations .dropBlock__holder",
  // Atypon's article header (Science, Cell Press, The Lancet): the author list with contact popovers,
  // and the citation, affiliation, history and linked-article panels. Cell Press and The Lancet add
  // an AI-assistant widget. A piece shorter than the word gate inside its body selector is read again
  // from the whole page, where these counted as article text.
  "header > .core-container > .contributors",
  ".core-self-citation",
  ".gen-ai",
  "section#references",
].join(", ");

interface ExtractedHtmlContent {
  title: string;
  sections: Array<{ heading: string; text: string }>;
  markdown: string;
  wordCount: number;
}

/**
 * Fetch HTML via HTTP and extract article content using Defuddle.
 * Returns null if fetch fails (403/Cloudflare/timeout) or content is too short.
 */
export async function extractHtmlViaHttp(
  url: string,
  minWords: number,
  contentSelector?: string,
  timeoutMs = 15000,
  signal?: AbortSignal,
): Promise<ExtractedHtmlContent | null> {
  // Fetch HTML
  let html: string;
  try {
    signal?.throwIfAborted();
    const resp = await http.fetch(url, { timeout: timeoutMs, redirect: "follow", signal });
    if (!resp.ok) {
      log.debug({ module: "FullText" }, `HTML fetch ${resp.status} for ${url}`);
      return null;
    }
    const contentType = resp.headers.get("content-type") ?? "";
    if (!contentType.includes("html")) return null;
    html = await resp.text();
  } catch (err) {
    signal?.throwIfAborted();
    log.debug({ module: "FullText" }, `HTML fetch failed for ${url}: ${err instanceof Error ? err.message : err}`);
    return null;
  }

  // Cloudflare challenge pages are very short HTML with JS challenge
  if (html.length < 2000 && /challenge|Checking your browser/i.test(html)) return null;

  html = await withLinkedTables(html, url, timeoutMs, signal);
  html = await withPlosTables(html, url, timeoutMs, signal);
  return extractHtmlContent(html, url, minWords, contentSelector);
}

/**
 * PLOS pages show tables as images (see Lib/FullText/LinkedTables): read the article XML the page links to,
 * once, and put each table with its notes under its caption. Pages without table images make no
 * request; if the XML cannot be read, the captions stay, with a warning.
 */
async function withPlosTables(html: string, url: string, timeoutMs: number, signal?: AbortSignal): Promise<string> {
  const xmlUrl = plosArticleXmlUrl(html, url);
  if (xmlUrl == null) return html;
  try {
    const resp = await http.fetch(xmlUrl, { timeout: timeoutMs, redirect: "follow", signal });
    const tables = resp.ok ? jatsTablesByDoi(await resp.text()) : new Map<string, string>();
    if (tables.size > 0) return inlinePlosTables(html, tables);
    log.warn({ module: "FullText" }, `No tables in ${xmlUrl} (HTTP ${resp.status}); keeping table captions only`);
  } catch (err) {
    signal?.throwIfAborted();
    log.warn({ module: "FullText" }, `Article XML failed ${xmlUrl}: ${err instanceof Error ? err.message : err}`);
  }
  return html;
}

/**
 * Springer Nature and HighWire pages keep each table in a resource of its own (see Lib/FullText/LinkedTables).
 * Read those one at a time and put the tables back, so tables and table notes are extracted with the
 * article.
 * Links are taken from the article body only: paywalled pages render no body tables, so they cost
 * no extra requests. A table page that cannot be read keeps its caption, with a warning.
 */
async function withLinkedTables(html: string, url: string, timeoutMs: number, signal?: AbortSignal): Promise<string> {
  const body = removeElements(html, NON_BODY_SELECTORS);
  const pages = linkedTablePages(body, url);
  if (pages.length === 0) return html;
  if (pages.length > MAX_LINKED_TABLES) {
    log.warn({ module: "FullText" }, `${pages.length} linked tables on ${url}; reading the first ${MAX_LINKED_TABLES}`);
  }
  const tables = new Map<string, string>();
  for (const page of pages.slice(0, MAX_LINKED_TABLES)) {
    signal?.throwIfAborted();
    try {
      const resp = await http.fetch(page, { timeout: timeoutMs, redirect: "follow", signal });
      const table = resp.ok ? tableFromTablePage(await resp.text()) : null;
      if (table != null) tables.set(page, table);
      else log.warn({ module: "FullText" }, `No table at ${page} (HTTP ${resp.status}); keeping its caption only`);
    } catch (err) {
      signal?.throwIfAborted();
      log.warn({ module: "FullText" }, `Table page failed ${page}: ${err instanceof Error ? err.message : err}`);
    }
  }
  return tables.size > 0 ? inlineLinkedTables(body, url, tables) : html;
}

/** Parse already-fetched HTML; both selector and generic fallback use cleaned DOM. */
export async function extractHtmlContent(
  html: string,
  url: string,
  minWords: number,
  contentSelector?: string,
): Promise<ExtractedHtmlContent | null> {
  // Tables kept in script data must come out before scripts are removed.
  html = removeElements(inlineEmbeddedTables(html, url), NON_BODY_SELECTORS);
  const prepared = prepareArticleHtml(html, url);
  html = prepared.html;

  // Lazy-import Defuddle (ESM, heavy deps — only load when needed)
  const { Defuddle } = await import("defuddle/node");

  // Layer 1: with contentSelector (precise, per-publisher). Inside a known article body the
  // low-score pass only finds article text that shares words with navigation ("related",
  // "recommended", "terms"): table titles and whole short sections went missing. Non-body parts of
  // the page are removed by NON_BODY_SELECTORS instead.
  if (contentSelector != null && contentSelector.length > 0) {
    const result = await Defuddle(html, url, { markdown: true, contentSelector, removeLowScoring: false });
    const content = toExtractedContent(result.title, prepared.restoreContent(result.content));
    if (content.wordCount >= minWords) {
      log.debug({ module: "HtmlContentExtractor" }, `Layer 1 success: ${contentSelector} → ${content.wordCount} words`);
      return content;
    }
    log.debug(
      { module: "HtmlContentExtractor" },
      `Layer 1 insufficient: ${contentSelector} → ${content.wordCount} words, falling through`,
    );
  }

  // Layer 2: generic mode (no selector, heuristic detection)
  const result = await Defuddle(html, url, { markdown: true });
  const content = toExtractedContent(result.title, prepared.restoreContent(result.content));
  if (content.wordCount >= minWords) {
    log.debug({ module: "HtmlContentExtractor" }, `Layer 2 success: generic → ${content.wordCount} words`);
    return content;
  }

  log.debug({ module: "HtmlContentExtractor" }, `Layer 2 insufficient: generic → ${content.wordCount} words`);
  return null;
}

/**
 * When markdown: true, Defuddle puts Markdown in the `content` field (not `contentMarkdown`).
 * Words are counted on the restored Markdown, as the body gate counts them: readability's own count
 * sees each preserved table, figure caption and inline element as one placeholder word.
 */
function toExtractedContent(title: string | undefined, markdown: string): ExtractedHtmlContent {
  return {
    title: title ?? "",
    markdown,
    sections: parseMarkdownSections(markdown),
    wordCount: countArticleWords(markdown),
  };
}

/** Parse Markdown into heading-text section pairs */
function parseMarkdownSections(md: string): Array<{ heading: string; text: string }> {
  const lines = md.split("\n");
  const sections: Array<{ heading: string; text: string }> = [];
  let currentHeading = "Body";
  let currentText: string[] = [];

  for (const line of lines) {
    const match = line.match(/^#{1,6}\s+(.+)/);
    if (match) {
      if (currentHeading && currentText.length > 0) {
        const text = currentText.join("\n").trim();
        if (text.length > 50) sections.push({ heading: currentHeading, text });
      }
      currentHeading = (match[1] ?? "").trim();
      currentText = [];
    } else {
      currentText.push(line);
    }
  }
  if (currentHeading && currentText.length > 0) {
    const text = currentText.join("\n").trim();
    if (text.length > 50) sections.push({ heading: currentHeading, text });
  }

  return sections;
}
