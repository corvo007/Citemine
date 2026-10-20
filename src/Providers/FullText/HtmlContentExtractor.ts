/**
 * Lightweight HTML content extraction using Defuddle + linkedom.
 *
 * Three-layer fallback (called from FullTextExtractor):
 *   Layer 1: Defuddle with contentSelector (per-publisher precision)
 *   Layer 2: Defuddle generic mode (selector failed / publisher unknown)
 *   Layer 3: Patchright browser (JS rendering / Cloudflare) — handled by HtmlExtractor.ts
 *
 * This module handles Layers 1 & 2 via HTTP fetch + server-side DOM parsing.
 * No browser needed — fast (~200ms) and memory-efficient.
 */

import { http } from "@/Lib/HttpClient";
import { removeElements } from "@/Lib/HtmlParser";
import { log } from "@/Lib/Logger";
import { MIN_ARTICLE_WORDS } from "@/Lib/BodyPresence";
import { prepareArticleHtml } from "@/Lib/ArticleHtmlCleaning";

// Remove publisher navigation and article back matter before readability extraction.
// Paywalled Nature pages expose long reference lists even when the body is absent.
const NON_BODY_SELECTORS = [
  "style",
  "script",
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
  "section.ref-list",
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

  return extractHtmlContent(html, url, contentSelector);
}

/** Parse already-fetched HTML; both selector and generic fallback use cleaned DOM. */
export async function extractHtmlContent(
  html: string,
  url: string,
  contentSelector?: string,
): Promise<ExtractedHtmlContent | null> {
  html = removeElements(html, NON_BODY_SELECTORS);
  const prepared = prepareArticleHtml(html);
  html = prepared.html;

  // Lazy-import Defuddle (ESM, heavy deps — only load when needed)
  const { Defuddle } = await import("defuddle/node");

  // Layer 1: with contentSelector (precise, per-publisher)
  if (contentSelector != null && contentSelector.length > 0) {
    const result = await Defuddle(html, url, { markdown: true, contentSelector });
    if (result.wordCount >= MIN_ARTICLE_WORDS) {
      log.debug({ module: "HtmlContentExtractor" }, `Layer 1 success: ${contentSelector} → ${result.wordCount} words`);
      return toExtractedContent({ ...result, content: prepared.restoreTables(result.content) });
    }
    log.debug(
      { module: "HtmlContentExtractor" },
      `Layer 1 insufficient: ${contentSelector} → ${result.wordCount} words, falling through`,
    );
  }

  // Layer 2: generic mode (no selector, heuristic detection)
  const result = await Defuddle(html, url, { markdown: true });
  if (result.wordCount >= MIN_ARTICLE_WORDS) {
    log.debug({ module: "HtmlContentExtractor" }, `Layer 2 success: generic → ${result.wordCount} words`);
    return toExtractedContent({ ...result, content: prepared.restoreTables(result.content) });
  }

  log.debug({ module: "HtmlContentExtractor" }, `Layer 2 insufficient: generic → ${result.wordCount} words`);
  return null;
}

function toExtractedContent(result: { title?: string; content: string; wordCount: number }): ExtractedHtmlContent {
  // When markdown: true, Defuddle puts Markdown in the `content` field (not `contentMarkdown`)
  const markdown = result.content;
  return {
    title: result.title ?? "",
    markdown,
    sections: parseMarkdownSections(markdown),
    wordCount: result.wordCount,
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
