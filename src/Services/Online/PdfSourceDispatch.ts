import type { PdfSourceProviderConfig } from "@/Types/Settings";
import { getScihubPdfUrl } from "@/Providers/PdfSource/SciHub";
import { getPdfUrl as getUnpaywallPdfUrl } from "@/Providers/PdfSource/Unpaywall";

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
  switch (config.provider) {
    case "scihub":
      return getScihubPdfUrl(doi, config.mirror);
    case "unpaywall":
      return getUnpaywallPdfUrl(doi, config.email);
    case "wiley_tdm":
      // Wiley TDM returns signed CDN URL — skip HEAD validation (signature may be single-use)
      return getWileyTdmPdfUrl(doi, config.token, config.timeoutMs);
  }
}

/**
 * Wiley TDM API: send DOI + token → get 302 redirect to signed CDN URL.
 * The CDN URL is a direct PDF download link (no auth needed).
 */
async function getWileyTdmPdfUrl(doi: string, token: string, timeoutMs: number): Promise<string | null> {
  if (token.length === 0) return null;

  const encodedDoi = encodeURIComponent(doi);
  const url = `https://api.wiley.com/onlinelibrary/tdm/v1/articles/${encodedDoi}`;

  const response = await fetch(url, {
    headers: { "Wiley-TDM-Client-Token": token },
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (response.status === 302) {
    const location = response.headers.get("location");
    if (location != null && location.length > 0) return location;
  }

  return null;
}

/** Providers returning signed/temporary URLs — HEAD would consume the one-time signature */
function skipValidation(config: PdfSourceProviderConfig): boolean {
  return config.provider === "wiley_tdm";
}
