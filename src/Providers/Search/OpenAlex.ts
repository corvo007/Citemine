import { z } from "zod";
import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
import { getSettings } from "@/Services/Settings";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { extractDomain } from "@/Providers/Search/DomainUtils";
import { getPreprintPdfUrl } from "@/Lib/PreprintUrls";
import { normalizeLanguageCode } from "@/Lib/LanguageNormalize";
import type { SearchAdapter } from "./types";

const OpenAlexWorkSchema = z
  .object({
    id: z.string(),
    doi: z.string().nullable(),
    title: z.string(),
    authorships: z.array(z.object({ author: z.object({ display_name: z.string() }).passthrough() }).passthrough()),
    publication_year: z.number().nullable(),
    cited_by_count: z.number(),
    open_access: z.object({ is_oa: z.boolean(), oa_url: z.string().nullable() }).passthrough(),
    abstract_inverted_index: z.record(z.string(), z.array(z.number())).nullable(),
    primary_location: z
      .object({ source: z.object({ display_name: z.string() }).passthrough().nullable() })
      .passthrough()
      .nullable(),
    is_retracted: z.boolean(),
  })
  .passthrough();

/** OpenAlex work result (simplified fields) */
export type OpenAlexWork = z.infer<typeof OpenAlexWorkSchema>;

const OpenAlexSearchResponseSchema = z
  .object({
    results: z.array(OpenAlexWorkSchema),
    meta: z.object({ count: z.number() }).passthrough(),
  })
  .passthrough();

const OA_BASE = "https://api.openalex.org/works";

/** Search OpenAlex */
export async function searchOpenAlex(query: string, limit: number = 20): Promise<OpenAlexWork[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        search: query,
        per_page: String(limit),
        sort: "relevance_score:desc",
        filter: "type:article|review|preprint",
        select:
          "id,doi,title,authorships,publication_year,cited_by_count,open_access,abstract_inverted_index,primary_location,is_retracted,ids,type,language",
      });

      const email = getSettings().contactEmail || "dev@example.com";
      const response = await http.fetch(`${OA_BASE}?${params.toString()}`, {
        headers: { "User-Agent": `citemine/1.0 (mailto:${email})` },
        timeout: 15_000,
      });

      if (!response.ok) {
        throw new Error(`OpenAlex API error: ${response.status} ${await response.text()}`);
      }

      const data = OpenAlexSearchResponseSchema.parse(await response.json());
      return data.results;
    },
    {
      label: "OpenAlex search",
      attempts: 2,
      baseDelayMs: 2000,
      shouldRetry: (err) => !(err instanceof Error && err.name === "AbortError"),
    },
  );
}

/** Reconstruct abstract from OpenAlex inverted index */
export function invertAbstract(invertedIndex: Record<string, number[]> | null): string | null {
  if (invertedIndex === null) return null;

  const words: Array<[number, string]> = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    for (const pos of positions) {
      words.push([pos, word]);
    }
  }

  words.sort((a, b) => a[0] - b[0]);
  return words.map(([, w]) => w).join(" ");
}

/** Normalize OpenAlex result to NormalizedPaper. */
export function normalizeOpenAlexWork(p: OpenAlexWork): NormalizedPaper {
  const doi = p.doi?.replace(/^https?:\/\/doi\.org\//i, "") ?? null;
  const journal = p.primary_location?.source?.display_name ?? null;
  const landingPageUrl = doi != null ? `https://doi.org/${doi}` : (p.open_access.oa_url ?? null);
  const raw = p as Record<string, unknown>;
  const ids = raw.ids as Record<string, string> | undefined;
  const pmidUrl = ids?.pmid as string | undefined;
  const pmcidUrl = ids?.pmcid as string | undefined;
  return {
    doi,
    title: p.title,
    authors: p.authorships.map((a) => a.author.display_name),
    year: p.publication_year,
    citationCount: p.cited_by_count,
    isRetracted: p.is_retracted,
    pdfUrl: p.open_access.oa_url ?? getPreprintPdfUrl(doi, journal),
    landingPageUrl,
    publisherDomain: extractDomain(landingPageUrl),
    journal,
    abstract: invertAbstract(p.abstract_inverted_index),
    pmid: pmidUrl?.match(/\/(\d+)$/)?.[1] ?? null,
    pmcid: pmcidUrl?.match(/(PMC\d+)/)?.[1] ?? null,
    isOpenAccess: p.open_access.is_oa,
    paperType: typeof raw.type === "string" ? raw.type : null,
    language: typeof raw.language === "string" ? normalizeLanguageCode(raw.language) : null,
    publisher:
      typeof (raw.primary_location as Record<string, unknown>)?.source === "object"
        ? ((((raw.primary_location as Record<string, unknown>).source as Record<string, unknown>)
            ?.publisher as string) ?? null)
        : null,
  };
}

export const adapter: SearchAdapter<"openalex"> = {
  async search(_config, _plan, plain, limit) {
    return (await searchOpenAlex(plain, limit)).map(normalizeOpenAlexWork);
  },
};
