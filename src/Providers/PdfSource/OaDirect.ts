import type { PdfSourceAdapter } from "./Types";
import { raceFirstSuccess } from "@/Lib/Concurrency/RaceFirstSuccess";
import { getPublisherByDoi } from "@/Lib/Paper/DoiPrefix";
import { http } from "@/Lib/HttpClient";
import { log } from "@/Lib/Logger";
import { getEuropePmcPdfUrls, lookupEuropePmcByDoi } from "@/Providers/Clients/EuropePmc";
import { isArticlePdfCandidate } from "@/Lib/Acquisition/ArticlePdfUrl";
import { z } from "zod";

/** Encode DOI for use in URL path segments (encode everything except `/`). */
function encodeDoiPath(doi: string): string {
  return doi.split("/").map(encodeURIComponent).join("/");
}

/** PLOS journal DOI codes (`10.1371/journal.<code>.*`) mapped to their journals.plos.org URL slugs. */
const PLOS_JOURNAL_SLUGS: Record<string, string> = {
  pone: "plosone",
  pbio: "plosbiology",
  pcbi: "ploscompbiol",
  pgen: "plosgenetics",
  pmed: "plosmedicine",
  pntd: "plosntds",
  ppat: "plospathogens",
  pctr: "plosclinicaltrials",
  pclm: "climate",
  pdig: "digitalhealth",
  pgph: "globalpublichealth",
  pstr: "sustainabilitytransformation",
  pwat: "water",
  pmen: "mentalhealth",
  pcsy: "complexsystems",
};

/**
 * Prefix-specific OA PDF templates checked before canonical publisher routing.
 * Needed because `10.1038` (Nature) and `10.1186` (BMC) share the canonical
 * `"springer"` publisher id in `resources/doi-prefixes.json`.
 */
const DOI_PREFIX_TEMPLATES: Record<string, (doi: string) => string | null> = {
  "10.1038": (doi) => {
    const suffix = doi.replace(/^10\.1038\//i, "");
    return suffix.length > 0 ? `https://www.nature.com/articles/${encodeDoiPath(suffix)}.pdf` : null;
  },
  "10.1186": (doi) => `https://link.springer.com/content/pdf/${encodeDoiPath(doi)}.pdf`,
};

const OA_PDF_TEMPLATES: Record<string, (doi: string) => string | null> = {
  plos: (doi) => {
    const m = doi.match(/^10\.1371\/journal\.([a-z]+)\./i);
    const code = m?.[1]?.toLowerCase();
    const slug = code != null ? PLOS_JOURNAL_SLUGS[code] : undefined;
    if (slug == null) return null;
    return `https://journals.plos.org/${slug}/article/file?id=${encodeURIComponent(doi)}&type=printable`;
  },
  frontiers: (doi) => `https://www.frontiersin.org/journals/articles/${encodeDoiPath(doi)}/pdf`,
  mdpi: (doi) => {
    const suffix = doi.replace(/^10\.3390\//i, "");
    return `https://www.mdpi.com/${encodeURIComponent(suffix)}/pdf`;
  },
  pnas: (doi) => `https://www.pnas.org/doi/pdf/${encodeDoiPath(doi)}`,
};

/** Resolve an instant OA PDF URL from DOI-prefix or publisher templates without network calls. */
export function resolveOaTemplateUrl(doi: string): string | null {
  const slash = doi.indexOf("/");
  const prefix = slash > 0 ? doi.slice(0, slash).toLowerCase() : "";
  const prefixTemplate = DOI_PREFIX_TEMPLATES[prefix];
  if (prefixTemplate != null) {
    const url = prefixTemplate(doi);
    if (url != null) return url;
  }
  const publisher = getPublisherByDoi(doi);
  if (publisher != null) {
    const template = OA_PDF_TEMPLATES[publisher];
    if (template != null) return template(doi);
  }
  return null;
}

/**
 * Reuse the same DOI metadata and explicit PDF links as the search provider.
 */
async function tryEuropePmc(doi: string, signal?: AbortSignal): Promise<string | null> {
  try {
    const paper = await lookupEuropePmcByDoi(doi, signal);
    return paper == null ? null : (getEuropePmcPdfUrls(paper)[0] ?? null);
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    signal?.throwIfAborted();
    log.warn({ module: "OaDirect" }, `Europe PMC lookup failed: ${String(err)}`);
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
    const data = z
      .object({ openAccessPdf: z.object({ url: z.string().nullish() }).nullish() })
      .parse(await resp.json());
    const url = data?.openAccessPdf?.url;
    if (url == null || url.length === 0 || !isArticlePdfCandidate(url)) return null;
    return url;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    signal?.throwIfAborted();
    log.warn({ module: "OaDirect" }, `S2 OA lookup failed: ${String(err)}`);
    return null;
  }
}

export const adapter: PdfSourceAdapter<"oa_direct"> = {
  async resolve(_config, doi, signal) {
    // 1. Publisher-specific template (instant, no network)
    const templateUrl = resolveOaTemplateUrl(doi);
    if (templateUrl != null) return [templateUrl];

    // 2. Race EuropePMC and Semantic Scholar OA in parallel; abort the slower source on first hit.
    const raceAc = new AbortController();
    const linkedSignal = signal != null ? AbortSignal.any([signal, raceAc.signal]) : raceAc.signal;
    const hit = await raceFirstSuccess([
      tryEuropePmc(doi, linkedSignal).then((url) => (url != null ? { source: "EuropePMC", url } : null)),
      trySemanticScholarOa(doi, linkedSignal).then((url) => (url != null ? { source: "S2 OA", url } : null)),
    ]);
    raceAc.abort();
    signal?.throwIfAborted();
    if (hit != null) {
      log.debug({ module: "OaDirect" }, `${hit.source} hit for ${doi}`);
      return [hit.url];
    }

    return [];
  },
};
