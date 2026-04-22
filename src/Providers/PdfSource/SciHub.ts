import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
import { querySelectorAttr } from "@/Lib/HtmlParser";
import type { PdfSourceAdapter } from "./types";

export const adapter: PdfSourceAdapter<"scihub"> = {
  resolve(config, doi) {
    return getScihubPdfUrl(doi, config.mirror);
  },
};

/**
 * Resolve a DOI to a direct PDF URL via Sci-Hub.
 *
 * Fetches the Sci-Hub page for the DOI and extracts the embedded PDF URL
 * from the <iframe id="pdf"> or <embed> element.
 */
export async function getScihubPdfUrl(doi: string, mirror: string): Promise<string | null> {
  return withRetry(
    async () => {
      const pageUrl = `${mirror.replace(/\/+$/, "")}/${encodeURIComponent(doi)}`;
      const response = await http.fetch(pageUrl, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
        redirect: "follow",
        timeout: 10_000,
      });

      if (response.status === 404) return null;
      if (!response.ok) {
        throw new Error(`Sci-Hub error: ${response.status} ${response.statusText}`);
      }

      const html = await response.text();
      return extractPdfUrl(html, mirror);
    },
    {
      label: "Sci-Hub lookup",
      attempts: 2,
      baseDelayMs: 2000,
      shouldRetry: (err) => !(err instanceof Error && err.name === "AbortError"),
    },
  );
}

/** Extract the direct PDF URL from Sci-Hub HTML */
function extractPdfUrl(html: string, mirror: string): string | null {
  // DOM-based extraction (attribute order independent)
  const src =
    querySelectorAttr(html, "iframe#pdf", "src") ??
    querySelectorAttr(html, 'iframe[src*=".pdf"]', "src") ??
    querySelectorAttr(html, 'embed[type="application/pdf"]', "src") ??
    querySelectorAttr(html, 'meta[name="citation_pdf_url"]', "content");
  if (src != null) return normalizeUrl(src, mirror);

  // JS fallback (not HTML — regex is appropriate)
  const buttonMatch = html.match(/location\.href\s*=\s*['"]([^'"]*\.pdf[^'"]*)['"]/i);
  if (buttonMatch?.[1] != null) return normalizeUrl(buttonMatch[1], mirror);

  return null;
}

/** Resolve protocol-relative and relative URLs */
function normalizeUrl(raw: string, mirror: string): string {
  if (raw.startsWith("//")) return `https:${raw}`;
  if (raw.startsWith("/")) {
    const base = new URL(mirror);
    return `${base.origin}${raw}`;
  }
  if (raw.startsWith("http")) return raw;
  return `${mirror.replace(/\/+$/, "")}/${raw}`;
}
