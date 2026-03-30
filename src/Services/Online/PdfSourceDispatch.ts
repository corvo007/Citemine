import type { PdfSourceProviderConfig } from "@/Types/Settings";
import { getPdfSourceProvider } from "@/Lib/ProviderRegistry";
import { getAllPdfUrls as getUnpaywallUrls } from "@/Providers/PdfSource/Unpaywall";
import { type Result, ok, fail } from "@/Lib/Result";

/**
 * Resolve a paper to a downloadable PDF URL.
 *
 * Priority:
 *   1. Search-result direct URL (arXiv, OA links) — trusted without HEAD check
 *   2. DOI-based providers in config order (Sci-Hub, Unpaywall, etc.)
 *      - Unpaywall: tries ALL oa_locations (repository first), not just best
 *
 * Uses Result<T> internally — each provider returns Result, failures are logged
 * and the next provider is tried automatically.
 */
export async function resolvePdfUrl(
  paper: { pdfUrl: string | null; doi: string | null },
  providers: PdfSourceProviderConfig[],
  validate?: (url: string) => Promise<boolean>,
  signal?: AbortSignal,
): Promise<string | null> {
  // 1. Direct URL from search results — trust it (browser can handle 403s that HEAD can't)
  if (paper.pdfUrl != null && paper.pdfUrl.length > 0) {
    return paper.pdfUrl;
  }

  // 2. DOI-based providers
  if (paper.doi == null) return null;
  const active = providers.filter((p) => p.enabled);
  const tried = new Set<string>();

  for (const cfg of active) {
    if (signal?.aborted) return null;

    if (cfg.provider === "unpaywall") {
      // Unpaywall: iterate all locations (repository > publisher)
      const result = await tryUnpaywallMulti(cfg, paper.doi, validate, tried);
      if (result.ok) return result.data;
      console.warn(`[PdfSource] unpaywall: ${result.error.message}`);
    } else {
      const result = await tryProvider(cfg, paper.doi, validate, tried);
      if (result.ok) return result.data;
      console.warn(`[PdfSource] ${cfg.provider}: ${result.error.message}`);
    }
  }

  console.warn(`[PdfSource] All providers exhausted for DOI ${paper.doi} — no PDF URL found`);
  return null;
}

/** Try a single provider, validate the URL if needed */
async function tryProvider(
  config: PdfSourceProviderConfig,
  doi: string,
  validate: ((url: string) => Promise<boolean>) | undefined,
  tried: Set<string>,
): Promise<Result<string>> {
  try {
    const url = await getPdfSourceProvider(config.provider)(config, doi);
    if (url == null || url.length === 0) return fail(new Error("returned null"));
    if (tried.has(url)) return fail(new Error(`duplicate URL: ${url.slice(0, 60)}`));
    tried.add(url);

    if (!config.skipHeadValidation && validate != null) {
      const valid = await validate(url);
      if (!valid) return fail(new Error(`URL failed HEAD validation: ${url.slice(0, 80)}`));
    }

    return ok(url);
  } catch (err) {
    return fail(err instanceof Error ? err : new Error(String(err)));
  }
}

/** Try all Unpaywall locations sequentially (repository first) */
async function tryUnpaywallMulti(
  config: PdfSourceProviderConfig,
  doi: string,
  validate: ((url: string) => Promise<boolean>) | undefined,
  tried: Set<string>,
): Promise<Result<string>> {
  if (config.provider !== "unpaywall") return fail(new Error("not unpaywall"));
  try {
    const urls = await getUnpaywallUrls(doi, config.email);
    if (urls.length === 0) return fail(new Error("no OA locations found"));

    for (const url of urls) {
      if (tried.has(url)) continue;
      tried.add(url);

      if (!config.skipHeadValidation && validate != null) {
        const valid = await validate(url);
        if (!valid) {
          console.warn(`[PdfSource] unpaywall: HEAD failed for ${url.slice(0, 80)}, trying next`);
          continue;
        }
      }
      return ok(url);
    }

    return fail(new Error(`all ${urls.length} Unpaywall locations failed validation`));
  } catch (err) {
    return fail(err instanceof Error ? err : new Error(String(err)));
  }
}
