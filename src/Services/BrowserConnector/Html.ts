import { parseHTML } from "linkedom";
import { normalizeDoiIdentity } from "@/Lib/DoiIdentity";
import { assessBodyPresence } from "@/Lib/BodyPresence";
import { extractHtmlContent } from "@/Providers/FullText/HtmlContentExtractor";
import { getStrategiesForUrl } from "@/Providers/FullText/PublisherStrategies";
import { convertToContentRegions, type ExtractedFullText } from "@/Providers/FullText/types";
import { getSettings } from "@/Services/Settings";

export const MAX_HTML_BYTES = 8 * 1024 * 1024;

function publisherUrl(value: string): URL {
  const url = new URL(value);
  const suffix = ".kyoto-u.idm.oclc.org";
  if (url.hostname.endsWith(suffix)) url.hostname = url.hostname.slice(0, -suffix.length).replaceAll("-", ".");
  return url;
}

/** Identity and body qualification stay server-side; browser HTML is untrusted input. */
export async function extractBrowserHtml(
  html: string,
  articleUrl: string,
  target: { articleUrl: string; doi?: string },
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
    const actual = publisherUrl(articleUrl),
      requested = publisherUrl(target.articleUrl);
    if (
      actual.origin !== requested.origin ||
      actual.pathname.replace(/\/$/, "") !== requested.pathname.replace(/\/$/, "") ||
      actual.search !== requested.search
    )
      return null;
  }
  const selector = getStrategiesForUrl(publisherUrl(articleUrl).href).find((strategy) => strategy.type === "html");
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
  return assessBodyPresence(convertToContentRegions(content), minWords, content.abstract).bodyPresent ? content : null;
}
