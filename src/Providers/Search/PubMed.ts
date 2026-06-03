import { z } from "zod";
import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
import { extractDomain } from "@/Providers/Search/DomainUtils";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { buildEuropePmcQuery } from "@/Providers/Search/QueryBuilder";
import { dualSearchHelper } from "@/Providers/Search/SearchHelpers";
import { getPreprintPdfUrl } from "@/Lib/PreprintUrls";
import { normalizeLanguageCode } from "@/Lib/LanguageNormalize";
import { normalizePaperType } from "@/Lib/PaperTypeNormalize";
import type { SearchAdapter } from "./types";

const EuropePmcResultSchema = z
  .object({
    id: z.string(),
    source: z.string(),
    pmid: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    pmcid: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    doi: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    title: z.string(),
    authorString: z.string().optional(),
    journalTitle: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    pubYear: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    citedByCount: z
      .number()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    abstractText: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    isOpenAccess: z
      .string()
      .optional()
      .transform((v) => v ?? "N"),
    journalVolume: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    journalIssueId: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    pageInfo: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    language: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    pubTypeList: z
      .object({ pubType: z.array(z.string()) })
      .nullable()
      .optional()
      .transform((v) => v?.pubType ?? null),
    fullTextUrlList: z
      .object({
        fullTextUrl: z.array(z.object({ url: z.string(), documentStyle: z.string() }).passthrough()),
      })
      .nullable()
      .optional()
      .transform((v) => v ?? null),
  })
  .passthrough();

/** Europe PMC result entry (covers both PubMed and preprint sources) */
export type EuropePmcResult = z.infer<typeof EuropePmcResultSchema>;

const EuropePmcResponseSchema = z
  .object({
    hitCount: z.number(),
    resultList: z
      .object({
        result: z.array(EuropePmcResultSchema).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const EPMC_BASE = "https://www.ebi.ac.uk/europepmc/webservices/rest/search";

/**
 * Search PubMed/MEDLINE via Europe PMC REST API.
 * Europe PMC mirrors the full MEDLINE corpus and provides a clean JSON API
 * with abstracts — avoids NCBI's efetch XML parsing.
 */
export async function searchPubMed(query: string, limit: number, signal?: AbortSignal): Promise<EuropePmcResult[]> {
  return searchEuropePmc(query, limit, "MED", signal);
}

/** Shared Europe PMC search (reused by BioRxiv provider) */
export async function searchEuropePmc(
  query: string,
  limit: number,
  source: string,
  signal?: AbortSignal,
): Promise<EuropePmcResult[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        query: `${query} AND (SRC:${source}) AND (PUB_TYPE:"Journal Article" OR PUB_TYPE:"Review" OR PUB_TYPE:"Preprint")`,
        format: "json",
        pageSize: String(limit),
        resultType: "core",
      });

      const response = await http.fetch(`${EPMC_BASE}?${params.toString()}`, {
        headers: { Accept: "application/json" },
        timeout: 15_000,
        signal,
      });

      if (!response.ok) {
        throw new Error(`Europe PMC API error: ${response.status} ${await response.text()}`);
      }

      const data = EuropePmcResponseSchema.parse(await response.json());
      return data.resultList?.result ?? [];
    },
    {
      label: `Europe PMC search (${source})`,
      attempts: 2,
      baseDelayMs: 2000,
      signal,
    },
  );
}

// ─── Normalizer ───

function pickBestPubType(types: string[] | null): string | null {
  if (types == null || types.length === 0) return null;
  for (const t of types) {
    const n = normalizePaperType(t);
    if (n != null && n !== "other") return n;
  }
  return normalizePaperType(types[0]);
}

/** Convert Europe PMC result to NormalizedPaper */
export function normalizeEuropePmcEntry(p: EuropePmcResult): NormalizedPaper {
  // europepmc pdf=render endpoint is unreliable (HTTP/2 errors), skip PDF URL
  const doi = p.doi ?? null;
  const journal = p.journalTitle ?? null;
  const htmlEntry = p.fullTextUrlList?.fullTextUrl.find((u) => u.documentStyle === "html" || u.documentStyle === "doi");
  const landingPageUrl = doi != null ? `https://doi.org/${doi}` : (htmlEntry?.url ?? null);
  return {
    doi,
    title: p.title ?? "Untitled",
    authors: p.authorString != null ? p.authorString.split(/,\s*/).filter(Boolean) : [],
    year: p.pubYear != null && p.pubYear.length > 0 ? parseInt(p.pubYear, 10) : null,
    citationCount: p.citedByCount ?? null,
    isRetracted: false,
    pdfUrl: getPreprintPdfUrl(doi, journal),
    landingPageUrl,
    publisherDomain: extractDomain(landingPageUrl),
    journal,
    abstract: p.abstractText ?? null,
    pmid: p.pmid,
    pmcid: p.pmcid,
    volume: p.journalVolume,
    issue: p.journalIssueId,
    pages: p.pageInfo,
    isOpenAccess: p.isOpenAccess === "Y",
    language: normalizeLanguageCode(p.language),
    paperType: pickBestPubType(p.pubTypeList),
  };
}

export const adapter: SearchAdapter<"pubmed"> = {
  async search(_config, plan, plain, limit, signal) {
    return dualSearchHelper(
      () => searchPubMed(buildEuropePmcQuery(plan), limit, signal),
      () => searchPubMed(plain, limit, signal),
      normalizeEuropePmcEntry,
    );
  },
};
