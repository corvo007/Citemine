import type { PdfSourceProviderConfig } from "@/Types/Settings";
import { getScihubPdfUrl } from "@/Providers/PdfSource/SciHub";
import { getPdfUrl as getUnpaywallPdfUrl } from "@/Providers/PdfSource/Unpaywall";

/**
 * Resolve a DOI to a direct PDF URL, trying enabled providers in order.
 *
 * Default ordering: Sci-Hub → Unpaywall (Sci-Hub not blocked by GFW).
 * The array order in settings determines priority.
 */
export async function resolvePdfUrl(
  paper: { pdfUrl: string | null; doi: string | null },
  providers: PdfSourceProviderConfig[],
): Promise<string | null> {
  // Direct URL from search metadata — no provider call needed
  if (paper.pdfUrl !== null) return paper.pdfUrl;
  if (paper.doi === null) return null;

  const active = providers.filter((p) => p.enabled);

  for (const config of active) {
    const url = await callPdfSourceProvider(config, paper.doi);
    if (url !== null) return url;
  }

  return null;
}

async function callPdfSourceProvider(config: PdfSourceProviderConfig, doi: string): Promise<string | null> {
  switch (config.provider) {
    case "scihub":
      return getScihubPdfUrl(doi, config.mirror);
    case "unpaywall":
      return getUnpaywallPdfUrl(doi, config.email);
  }
}
