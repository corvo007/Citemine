import { z } from "zod";
import { parseEach } from "@/Lib/ParseEach";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { ProviderError } from "@/Lib/Errors/ApiError";
import { openAlexFetch } from "@/Providers/Clients/OpenAlex";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { plainMetadataText } from "@/Lib/Paper/MetadataText";
import { urlHostname } from "@/Lib/Acquisition/UrlHost";
import { getPreprintPdfUrl } from "@/Lib/Acquisition/PreprintUrls";
import { normalizeLanguageCode } from "@/Lib/Paper/LanguageNormalize";
import { normalizePaperType } from "@/Lib/Paper/PaperTypeNormalize";
import { MOST_CITED_PER_PHRASE, MOST_CITED_PHRASES, type SearchAdapter } from "./Types";
import { apiKeyOf, doisOf, type ReferenceAdapter } from "@/Providers/References/Types";
import { cleanAbstractText } from "@/Lib/Evidence/TextCleaning";
import { retractedByTitle } from "@/Lib/Paper/WorkIdentity";
import { responseError } from "@/Lib/Errors/ResponseError";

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
      .object({
        source: z
          .object({ display_name: z.string(), publisher: z.string().nullable().optional() })
          .passthrough()
          .nullable(),
      })
      .passthrough()
      .nullable(),
    is_retracted: z.boolean(),
    ids: z.object({ pmid: z.string().optional(), pmcid: z.string().optional() }).passthrough().optional(),
    type: z.string().nullable().optional(),
    language: z.string().nullable().optional(),
  })
  .passthrough();

/** OpenAlex work result (simplified fields) */
export type OpenAlexWork = z.infer<typeof OpenAlexWorkSchema>;

/** One malformed work must not discard the rest of a result page. */
function parseOpenAlexWorks(json: unknown, label: string): OpenAlexWork[] {
  const envelope = z
    .object({ results: z.array(z.unknown()) })
    .passthrough()
    .parse(json);
  return parseEach(OpenAlexWorkSchema, envelope.results, label);
}

const OA_BASE = "https://api.openalex.org/works";
const OPENALEX_WORK_SELECT =
  "id,doi,title,authorships,publication_year,cited_by_count,open_access,abstract_inverted_index,primary_location,is_retracted,ids,type,language";
export const OPENALEX_DOIS_PER_BATCH = 50;

/** Exact-DOI metadata; 404 surfaces as a non-retryable ProviderError. */
export async function getOpenAlexWorkByDoi(
  doi: string,
  signal?: AbortSignal,
  apiKey?: string,
): Promise<NormalizedPaper> {
  const payload = await fetchOpenAlexJson(`${OA_BASE}/https://doi.org/${encodeURIComponent(doi)}`, signal, apiKey);
  return normalizeOpenAlexWork(OpenAlexWorkSchema.parse(payload));
}

/**
 * Batch-resolve up to `OPENALEX_DOIS_PER_BATCH` filter-safe DOIs (no `,` or `|`) in one OpenAlex request.
 * Merged preprints return their published work's DOI, so callers should match back by DOI and then `isSameWork`.
 */
export async function getOpenAlexWorksByDois(
  dois: readonly string[],
  signal?: AbortSignal,
  apiKey?: string,
): Promise<NormalizedPaper[]> {
  const usable = [...new Set(dois.map((d) => d.toLowerCase()))].filter((d) => d.length > 0 && !/[,|]/u.test(d));
  if (usable.length === 0) return [];
  const params = new URLSearchParams({
    filter: `doi:${usable.slice(0, OPENALEX_DOIS_PER_BATCH).join("|")}`,
    per_page: "200",
    select: OPENALEX_WORK_SELECT,
  });
  const works = parseOpenAlexWorks(await fetchOpenAlexJson(`${OA_BASE}?${params}`, signal, apiKey), "OpenAlex works");
  return works.map(normalizeOpenAlexWork);
}

/** Resolve outgoing citation IDs, then fetch their metadata in one bounded batch. */
export async function getOpenAlexReferences(
  doi: string,
  limit: number,
  signal?: AbortSignal,
  apiKey?: string,
): Promise<NormalizedPaper[]> {
  const work = z.object({ referenced_works: z.array(z.string().regex(/^https:\/\/openalex\.org\/W\d+$/)) });
  const seed = work.parse(
    await fetchOpenAlexJson(`${OA_BASE}/https://doi.org/${encodeURIComponent(doi)}`, signal, apiKey),
  );
  return getOpenAlexWorksByIds([...new Set(seed.referenced_works)].slice(0, Math.min(limit, 100)), signal, apiKey);
}

/** Works by OpenAlex ID (at most 100), in the order given; IDs OpenAlex no longer has are left out. */
export async function getOpenAlexWorksByIds(
  ids: string[],
  signal?: AbortSignal,
  apiKey?: string,
): Promise<NormalizedPaper[]> {
  if (ids.length === 0) return [];
  const params = new URLSearchParams({ filter: `openalex_id:${ids.join("|")}`, per_page: String(ids.length) });
  const works = parseOpenAlexWorks(await fetchOpenAlexJson(`${OA_BASE}?${params}`, signal, apiKey), "OpenAlex works");
  const byId = new Map(works.map((paper) => [paper.id, paper]));
  return ids.flatMap((id) => {
    const paper = byId.get(id);
    return paper == null ? [] : [normalizeOpenAlexWork(paper)];
  });
}

const referencedWorksPageSchema = z.object({
  results: z.array(z.object({ doi: z.string().nullable(), referenced_works: z.array(z.string()) }).passthrough()),
});

/**
 * The works each DOI cites, as OpenAlex IDs, keyed by lowercase DOI; DOIs OpenAlex does not know are
 * absent. Fifty DOIs a request, the requests side by side.
 */
export async function getOpenAlexReferencedWorks(
  dois: string[],
  signal?: AbortSignal,
  apiKey?: string,
): Promise<Map<string, string[]>> {
  // In a filter, , and | separate values.
  const usable = [...new Set(dois.map((d) => d.toLowerCase()))].filter((d) => !/[,|]/u.test(d));
  const batches: string[][] = [];
  for (let i = 0; i < usable.length; i += OPENALEX_DOIS_PER_BATCH)
    batches.push(usable.slice(i, i + OPENALEX_DOIS_PER_BATCH));
  const pages = await Promise.all(
    batches.map(async (batch) => {
      // One DOI can belong to more than one work, so a page may hold more works than DOIs asked for.
      const params = new URLSearchParams({
        filter: `doi:${batch.join("|")}`,
        per_page: "200",
        select: "doi,referenced_works",
      });
      return referencedWorksPageSchema.parse(await fetchOpenAlexJson(`${OA_BASE}?${params}`, signal, apiKey));
    }),
  );
  const references = new Map<string, string[]>();
  for (const work of pages.flatMap((page) => page.results))
    if (work.doi != null)
      references.set(work.doi.replace(/^https?:\/\/doi\.org\//i, "").toLowerCase(), work.referenced_works);
  return references;
}

/** Resolve the seed by DOI, then query works that cite its OpenAlex ID. */
export async function getOpenAlexCitations(
  doi: string,
  limit: number,
  signal?: AbortSignal,
  apiKey?: string,
): Promise<NormalizedPaper[]> {
  const seed = z
    .object({ id: z.string().regex(/^https:\/\/openalex\.org\/W\d+$/) })
    .parse(await fetchOpenAlexJson(`${OA_BASE}/https://doi.org/${encodeURIComponent(doi)}`, signal, apiKey));
  const params = new URLSearchParams({
    filter: `cites:${seed.id}`,
    per_page: String(Math.min(z.number().int().positive().parse(limit), 100)),
    sort: "cited_by_count:desc",
  });
  const works = parseOpenAlexWorks(await fetchOpenAlexJson(`${OA_BASE}?${params}`, signal, apiKey), "OpenAlex works");
  return works.map(normalizeOpenAlexWork);
}

async function fetchOpenAlexJson(url: string, signal?: AbortSignal, apiKey?: string): Promise<unknown> {
  return withRetry(
    async () => {
      const response = await openAlexFetch(url, { apiKey, timeoutMs: 15_000, signal });
      if (!response.ok) {
        await response.body?.cancel();
        throw new ProviderError(`OpenAlex lookup: HTTP ${response.status}`, "openalex", response.status >= 500, {
          upstreamStatus: response.status,
        });
      }
      const payload: unknown = await response.json();
      return payload;
    },
    { label: "OpenAlex lookup", attempts: 2, signal },
  );
}

/**
 * Search OpenAlex. `mostCited` takes the most cited works whose title or abstract matches instead of
 * the most relevant: its default search also reads full text, so sorted by citations it returned
 * GPT-4 and a depression rating scale for "working from home productivity".
 */
export async function searchOpenAlex(
  query: string,
  limit: number = 20,
  signal?: AbortSignal,
  apiKey?: string,
  mostCited = false,
  /** With `mostCited`, only works published from this year on. */
  sinceYear?: number,
): Promise<OpenAlexWork[]> {
  // OpenAlex reads ? and * as wildcards and rejects them in its default (stemmed) search with a
  // 400; a question's closing "?" means nothing to the search. In a filter, , and | separate values.
  const terms = query.replace(mostCited ? /[?*,|]/gu : /[?*]/gu, " ").trim();
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        ...(mostCited ? {} : { search: terms }),
        per_page: String(limit),
        sort: mostCited ? "cited_by_count:desc" : "relevance_score:desc",
        filter: mostCited
          ? `title_and_abstract.search:${terms},type:article|review|preprint,is_retracted:false${sinceYear != null ? `,from_publication_date:${sinceYear}-01-01` : ""}`
          : "type:article|review|preprint",
        select: OPENALEX_WORK_SELECT,
      });

      const response = await openAlexFetch(`${OA_BASE}?${params.toString()}`, { apiKey, timeoutMs: 15_000, signal });

      if (!response.ok) {
        throw await responseError("OpenAlex API error", response);
      }

      return parseOpenAlexWorks(await response.json(), "OpenAlex search");
    },
    {
      label: "OpenAlex search",
      attempts: 2,
      baseDelayMs: 2000,
      signal,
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
  return {
    doi,
    title: plainMetadataText(p.title),
    authors: p.authorships.map((a) => a.author.display_name),
    year: p.publication_year,
    citationCount: p.cited_by_count,
    isRetracted: p.is_retracted || retractedByTitle(p.title),
    pdfUrl: p.open_access.oa_url ?? getPreprintPdfUrl(doi, journal),
    landingPageUrl,
    publisherDomain: urlHostname(landingPageUrl),
    journal,
    abstract: cleanAbstractText(invertAbstract(p.abstract_inverted_index)),
    pmid: p.ids?.pmid?.match(/\/(\d+)$/)?.[1] ?? null,
    pmcid: p.ids?.pmcid?.match(/(PMC\d+)/)?.[1] ?? null,
    isOpenAccess: p.open_access.is_oa,
    paperType: normalizePaperType(p.type),
    language: normalizeLanguageCode(p.language),
    publisher: p.primary_location?.source?.publisher ?? null,
  };
}

export const adapter: SearchAdapter<"openalex"> = {
  async search(config, _plan, plain, limit, signal) {
    return (await searchOpenAlex(plain, limit, signal, config.apiKey)).map(normalizeOpenAlexWork);
  },
  // Relevance search fills the pool with recent papers that repeat the question's words; a field's
  // landmark studies (Lewis 2020 on RAG, Yeager 2019 on growth mindset) never entered it (11-09 check).
  // The most cited works per key phrase join it; the reranker still decides whether each is on topic.
  // The phrases go out side by side, like the rewrites (six requests, within the ten a second): one
  // after another they kept OpenAlex past the 10 s search deadline once, and every OpenAlex result
  // was dropped with them (11-09 landmark check).
  async searchPlan(config, plan, limit, options, signal) {
    const lists = await Promise.all(
      plan.keyphrases
        .slice(0, MOST_CITED_PHRASES)
        .map((phrase) =>
          searchOpenAlex(
            phrase,
            Math.min(limit, MOST_CITED_PER_PHRASE),
            signal,
            config.apiKey,
            true,
            options.sinceYear,
          ),
        ),
    );
    return lists.flat().map(normalizeOpenAlexWork);
  },
  // 10 requests a second in the polite pool; a search's three rewrites take three of them.
  parallelRewrites: true,
};

export const referenceAdapter: ReferenceAdapter = {
  paperReferences: (paper, limit, config, signal) =>
    paper.doi != null ? getOpenAlexReferences(paper.doi, limit, signal, apiKeyOf(config)) : null,
  referenceIds: (papers, config, signal) => getOpenAlexReferencedWorks(doisOf(papers), signal, apiKeyOf(config)),
  // At most 100 IDs a request; the co-citation path asks for a few.
  works: (ids, config, signal) => getOpenAlexWorksByIds(ids.slice(0, 100), signal, apiKeyOf(config)),
};
