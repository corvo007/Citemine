import { parseHTML } from "linkedom";
import { normalizeDoiIdentity } from "@/Lib/DoiIdentity";
import { unproxyHostname } from "@/Lib/EzProxy";
import { extractHtmlContent } from "@/Providers/FullText/HtmlContentExtractor";
import { isValidContent } from "@/Providers/FullText/FullTextExtractor";
import { getStrategiesForUrl } from "@/Providers/FullText/PublisherStrategies";
import type { ExtractedFullText } from "@/Providers/FullText/types";
import { getSettings } from "@/Services/Settings";

export const MAX_HTML_BYTES = 8 * 1024 * 1024;

function publisherUrl(value: string, proxyHost: string | undefined): URL {
  const url = new URL(value);
  const hostname = unproxyHostname(url.hostname, proxyHost);
  if (hostname !== url.hostname) {
    // A self-hosted proxy's port belongs to the proxy, not to the publisher origin.
    url.hostname = hostname;
    url.port = "";
  }
  return url;
}

/** Identity and body qualification stay server-side; browser HTML is untrusted input. */
export async function extractBrowserHtml(
  html: string,
  articleUrl: string,
  target: { articleUrl: string; doi?: string },
  proxyHost?: string,
): Promise<ExtractedFullText | null> {
  const { document } = parseHTML(html);
  const doiValues = Array.from(document.querySelectorAll("meta[name]")).filter((node) =>
    ["citation_doi", "dc.identifier", "prism.doi"].includes((node.getAttribute("name") ?? "").toLowerCase()),
  );
  const observed = doiValues.map((node) => normalizeDoiIdentity(node.getAttribute("content") ?? "")).filter(Boolean);
  const expected = normalizeDoiIdentity(target.doi ?? "");
  if (expected != null && observed.length > 0 && !observed.includes(expected))
    throw new Error("HTML article DOI differs from requested DOI");
  if (expected == null || !observed.includes(expected)) {
    const actual = publisherUrl(articleUrl, proxyHost),
      requested = publisherUrl(target.articleUrl, proxyHost);
    if (
      actual.origin !== requested.origin ||
      actual.pathname.replace(/\/$/, "") !== requested.pathname.replace(/\/$/, "") ||
      actual.search !== requested.search
    )
      return null;
  }
  const selector = getStrategiesForUrl(publisherUrl(articleUrl, proxyHost).href).find(
    (strategy) => strategy.type === "html",
  );
  const minWords = getSettings().retrieval.minArticleWords;
  const extracted = await extractHtmlContent(
    html,
    articleUrl,
    minWords,
    selector?.type === "html" ? selector.selectors.body[0] : undefined,
  );
  if (!extracted) return null;
  const content: ExtractedFullText = {
    ...extracted,
    abstract: "",
    figures: [],
    references: [],
    source: "html",
    sourceUrl: articleUrl,
  };
  return isValidContent(content, minWords) ? content : null;
}
