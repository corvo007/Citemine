import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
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
  // Pattern 1: <iframe id="pdf" src="..."> (classic Sci-Hub)
  const iframeIdMatch = html.match(/<iframe[^>]+id\s*=\s*["']pdf["'][^>]+src\s*=\s*["']([^"']+)["']/i);
  if (iframeIdMatch?.[1] != null) return normalizeUrl(iframeIdMatch[1], mirror);

  // Pattern 2: <iframe src="...pdf..."> without id (Sci-Net / newer Sci-Hub)
  const iframeSrcMatch = html.match(/<iframe[^>]+src\s*=\s*["']([^"']*\.pdf[^"']*?)["']/i);
  if (iframeSrcMatch?.[1] != null) return normalizeUrl(iframeSrcMatch[1], mirror);

  // Pattern 3: <embed type="application/pdf" src="...">
  const embedMatch = html.match(/<embed[^>]+type\s*=\s*["']application\/pdf["'][^>]+src\s*=\s*["']([^"']+)["']/i);
  if (embedMatch?.[1] != null) return normalizeUrl(embedMatch[1], mirror);

  // Pattern 4: <meta name="citation_pdf_url" content="...">
  const metaMatch = html.match(/<meta[^>]+name\s*=\s*["']citation_pdf_url["'][^>]+content\s*=\s*["']([^"']+)["']/i);
  if (metaMatch?.[1] != null) return normalizeUrl(metaMatch[1], mirror);

  // Pattern 5: <button onclick="location.href='...pdf...'">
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
