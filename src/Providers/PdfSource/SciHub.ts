import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
import { querySelectorAttr } from "@/Lib/HtmlParser";
import type { PdfSourceAdapter } from "./types";
import { log } from "@/Lib/Logger";

const FALLBACK_MIRRORS = ["https://sci-hub.mk", "https://sci-hub.vg", "https://sci-hub.ru"];

export const adapter: PdfSourceAdapter<"scihub"> = {
  resolve(config, doi) {
    return getScihubPdfUrl(doi, config.mirror);
  },
};

/**
 * Resolve a DOI to a direct PDF URL via Sci-Hub.
 *
 * Tries the configured mirror first, then falls back through known-good mirrors
 * that don't require DDoS-Guard bypass (no Cloudflare/JS challenge).
 */
export async function getScihubPdfUrl(doi: string, mirror: string): Promise<string | null> {
  if (shouldSkipDoi(doi)) {
    log.debug({ module: "SciHub" }, `Skipping low-value DOI: ${doi}`);
    return null;
  }

  const mirrors = [mirror, ...FALLBACK_MIRRORS.filter((m) => m !== mirror)];

  for (const m of mirrors) {
    const result = await tryMirror(doi, m);
    if (result != null) return result;
  }
  return null;
}

/**
 * Skip DOIs that SciHub is unlikely to have.
 * Adapted from scihub-cli (Oxidane-bot) — validated patterns with near-zero recovery.
 */
function shouldSkipDoi(doi: string): boolean {
  const lower = doi.toLowerCase();
  if (!lower.startsWith("10.")) return true;
  if (!lower.includes("/")) return true;

  const suffix = lower.split("/", 2)[1] ?? "";
  if (suffix.length < 4) return true;
  if (suffix.includes(".pdf")) return true;
  if (suffix.includes("978-")) return true;

  // Preprint servers — already OA, SciHub doesn't mirror them
  if (lower.startsWith("10.26434/")) return true; // chemRxiv
  if (lower.startsWith("10.1101/")) return true; // bioRxiv/medRxiv
  if (lower.startsWith("10.48550/")) return true; // arXiv

  // Conference abstracts — very short, SciHub rarely has them
  if (lower.includes("supplement") || lower.includes("abstract") || lower.includes("meeting")) return true;

  return false;
}

async function tryMirror(doi: string, mirror: string): Promise<string | null> {
  try {
    return await withRetry(
      async () => {
        const pageUrl = `${mirror.replace(/\/+$/, "")}/${doi}`;
        const response = await http.fetch(pageUrl, { redirect: "follow", timeout: 10_000 });

        if (response.status === 404) return null;
        if (!response.ok) {
          throw new Error(`Sci-Hub error: ${response.status} ${response.statusText}`);
        }

        const html = await response.text();
        if (html.length < 500) return null;
        return extractPdfUrl(html, mirror, response.url);
      },
      {
        label: `Sci-Hub ${new URL(mirror).hostname}`,
        attempts: 1,
        baseDelayMs: 0,
        shouldRetry: () => false,
      },
    );
  } catch (err) {
    log.debug({ module: "SciHub" }, `${mirror} failed for ${doi}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** Extract the direct PDF URL from Sci-Hub HTML */
function extractPdfUrl(html: string, mirror: string, pageUrl: string): string | null {
  const src =
    querySelectorAttr(html, "iframe#pdf", "src") ??
    querySelectorAttr(html, 'iframe[src*=".pdf"]', "src") ??
    querySelectorAttr(html, 'embed[type="application/pdf"]', "src") ??
    querySelectorAttr(html, 'meta[name="citation_pdf_url"]', "content");
  if (src != null) return normalizeUrl(src, mirror, pageUrl);

  const linkMatch = html.match(/<a[^>]+href=["']([^"']*\.pdf[^"']*)["']/i);
  if (linkMatch?.[1] != null) return normalizeUrl(linkMatch[1], mirror, pageUrl);

  const buttonMatch = html.match(/location\.href\s*=\s*['"]([^'"]*\.pdf[^'"]*)['"]/i);
  if (buttonMatch?.[1] != null) return normalizeUrl(buttonMatch[1], mirror, pageUrl);

  return null;
}

/** Resolve protocol-relative and relative URLs */
function normalizeUrl(raw: string, mirror: string, pageUrl: string): string {
  if (raw.startsWith("//")) return `https:${raw}`;
  if (raw.startsWith("/")) {
    try {
      return `${new URL(pageUrl).origin}${raw}`;
    } catch {
      return `${new URL(mirror).origin}${raw}`;
    }
  }
  if (raw.startsWith("http")) return raw;
  return `${mirror.replace(/\/+$/, "")}/${raw}`;
}
