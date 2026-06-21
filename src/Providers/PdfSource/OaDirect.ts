import type { PdfSourceAdapter } from "./types";
import { getPublisherByDoi } from "@/Lib/DoiPrefix";
import { http } from "@/Lib/HttpClient";
import { log } from "@/Lib/Logger";

/** Encode DOI for use in URL path segments (encode everything except `/`). */
function encodeDoiPath(doi: string): string {
  return doi.split("/").map(encodeURIComponent).join("/");
}

const OA_PDF_TEMPLATES: Record<string, (doi: string) => string | null> = {
  plos: (doi) => {
    const m = doi.match(/^10\.1371\/journal\.([a-z]+)\./);
    if (!m) return null;
    return `https://journals.plos.org/plos${m[1]}/article/file?id=${encodeURIComponent(doi)}&type=printable`;
  },
  frontiers: (doi) => `https://www.frontiersin.org/journals/articles/${encodeDoiPath(doi)}/pdf`,
  mdpi: (doi) => {
    const suffix = doi.replace(/^10\.3390\//, "");
    return `https://www.mdpi.com/${encodeURIComponent(suffix)}/pdf`;
  },
  bmc: (doi) => `https://link.springer.com/content/pdf/${encodeDoiPath(doi)}.pdf`,
  pnas: (doi) => `https://www.pnas.org/doi/pdf/${encodeDoiPath(doi)}`,
  nature: (doi) => `https://www.nature.com/articles/${doi.replace("10.1038/", "")}.pdf`,
};

/**
 * Try EuropePMC for free full-text PDF (covers PMC-deposited articles).
 * Returns a PDF render URL if the paper has a PMCID.
 */
async function tryEuropePmc(doi: string, signal?: AbortSignal): Promise<string | null> {
  try {
    const resp = await http.fetch(
      `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI:${encodeURIComponent(doi)}&format=json&pageSize=1`,
      { timeout: 6_000, signal: signal ?? undefined },
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as { resultList?: { result?: Array<{ pmcid?: string }> } };
    const pmcid = data?.resultList?.result?.[0]?.pmcid;
    if (pmcid == null || pmcid.length === 0) return null;
    return `https://europepmc.org/articles/${pmcid}?pdf=render`;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    return null;
  }
}

/**
 * Try Semantic Scholar for open access PDF URL.
 * S2 returns `openAccessPdf.url` when available — no API key needed.
 */
async function trySemanticScholarOa(doi: string, signal?: AbortSignal): Promise<string | null> {
  try {
    const resp = await http.fetch(
      `https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(doi)}?fields=openAccessPdf`,
      { timeout: 6_000, signal: signal ?? undefined },
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as { openAccessPdf?: { url?: string } };
    const url = data?.openAccessPdf?.url;
    if (url == null || url.length === 0) return null;
    return url;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    return null;
  }
}

export const adapter: PdfSourceAdapter<"oa_direct"> = {
  async resolve(_config, doi, signal) {
    // 1. Publisher-specific template (instant, no network)
    const publisher = getPublisherByDoi(doi);
    if (publisher != null) {
      const template = OA_PDF_TEMPLATES[publisher];
      if (template != null) {
        const url = template(doi);
        if (url != null) return url;
      }
    }

    // 2. EuropePMC — covers PubMed/PMC deposited articles (biomedical)
    const epmcUrl = await tryEuropePmc(doi, signal);
    if (epmcUrl != null) {
      log.debug({ module: "OaDirect" }, `EuropePMC hit for ${doi}`);
      return epmcUrl;
    }

    // 3. Semantic Scholar OA — covers many preprints and green OA
    const s2Url = await trySemanticScholarOa(doi, signal);
    if (s2Url != null) {
      log.debug({ module: "OaDirect" }, `S2 OA hit for ${doi}`);
      return s2Url;
    }

    return null;
  },
};
