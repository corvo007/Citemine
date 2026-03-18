import type { PdfSourceProviderConfig } from "@/Types/Settings";
import { getPdfSourceProvider } from "@/Lib/ProviderRegistry";

/**
 * Resolve a paper to a downloadable PDF URL.
 *
 * Priority:
 *   1. Search-result direct URL (arXiv, OA links) — trusted without HEAD check
 *      (if fetch fails, browser download provider will retry)
 *   2. Sci-Hub (DOI → mirror, HEAD validated)
 *   3. Unpaywall (DOI → API, HEAD validated)
 */
export async function resolvePdfUrl(
  paper: { pdfUrl: string | null; doi: string | null },
  providers: PdfSourceProviderConfig[],
  validate?: (url: string) => Promise<boolean>,
  signal?: AbortSignal,
): Promise<string | null> {
  const active = providers.filter((p) => p.enabled);
  const tried = new Set<string>();

  async function tryValidated(url: string | null, source: string): Promise<string | null> {
    if (url == null || url.length === 0 || tried.has(url)) return null;
    tried.add(url);
    if (validate != null && !(await validate(url))) {
      console.warn(`[PdfSource] ${source} URL failed validation: ${url.slice(0, 80)}`);
      return null;
    }
    return url;
  }

  // 1. Direct URL from search results — trust it (browser can handle 403s that HEAD can't)
  if (paper.pdfUrl != null && paper.pdfUrl.length > 0) {
    tried.add(paper.pdfUrl);
    return paper.pdfUrl;
  }

  // 2. First DOI-based provider (typically Sci-Hub)
  const first = active[0];
  if (paper.doi != null && first != null) {
    if (signal != null && signal.aborted) return null;
    try {
      const url = await callPdfSourceProvider(first, paper.doi);
      const valid = skipValidation(first) ? url : await tryValidated(url, first.provider);
      if (valid != null) return valid;
    } catch (err) {
      console.warn(`[PdfSource] ${first.provider} error: ${(err as Error).message}`);
    }
  }

  // 3. Remaining DOI-based providers (typically Unpaywall)
  if (paper.doi != null) {
    for (let i = 1; i < active.length; i++) {
      if (signal != null && signal.aborted) return null;
      const cfg = active[i];
      if (cfg == null) continue;
      try {
        const url = await callPdfSourceProvider(cfg, paper.doi);
        const valid = skipValidation(cfg) ? url : await tryValidated(url, cfg.provider);
        if (valid != null) return valid;
      } catch (err) {
        console.warn(`[PdfSource] ${cfg.provider} error: ${(err as Error).message}`);
      }
    }
  }

  return null;
}

async function callPdfSourceProvider(config: PdfSourceProviderConfig, doi: string): Promise<string | null> {
  return getPdfSourceProvider(config.provider)(config, doi);
}

/** Providers whose URLs should skip HEAD validation:
 *  - wiley_tdm: signed/temporary URLs, HEAD would consume the one-time signature
 *  - unpaywall: url_for_pdf is pre-verified by Unpaywall; HEAD fails on Cloudflare-protected sites (MDPI, OUP)
 */
function skipValidation(config: PdfSourceProviderConfig): boolean {
  return config.provider === "wiley_tdm" || config.provider === "unpaywall";
}
