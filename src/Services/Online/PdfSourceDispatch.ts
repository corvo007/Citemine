import type { PdfSourceProviderConfig } from "@/Types/Settings";
import { getPdfSourceProvider } from "@/Lib/ProviderRegistry";
import { type Result, ok, fail } from "@/Lib/Result";

/**
 * Resolve a paper to a downloadable PDF URL.
 *
 * Priority:
 *   1. Search-result direct URL (arXiv, OA links) — trusted without HEAD check
 *   2. DOI-based providers in config order (Sci-Hub, Unpaywall, etc.)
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

    const result = await tryProvider(cfg, paper.doi, validate, tried);
    if (result.ok) return result.data;
    console.warn(`[PdfSource] ${cfg.provider}: ${result.error.message}`);
  }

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

    // skipHeadValidation is now a config field — no hardcoded provider names
    if (!config.skipHeadValidation && validate != null) {
      const valid = await validate(url);
      if (!valid) return fail(new Error(`URL failed HEAD validation: ${url.slice(0, 80)}`));
    }

    return ok(url);
  } catch (err) {
    return fail(err instanceof Error ? err : new Error(String(err)));
  }
}
