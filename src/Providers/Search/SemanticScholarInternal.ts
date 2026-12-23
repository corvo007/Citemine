import pMap from "p-map";
import { normalizeS2Paper, type S2Paper } from "@/Providers/Clients/SemanticScholar";
import { mapInternalResultToS2Paper, parseS2InternalResults } from "@/Providers/Clients/SemanticScholarWebResults";
import {
  S2_ORIGIN,
  s2WebPost,
  withS2WebSession,
  type InternalSearchOptions,
  type S2WebSession,
} from "@/Providers/Clients/SemanticScholarWeb";
import { MOST_CITED_PER_PHRASE, MOST_CITED_PHRASES, type SearchAdapter } from "@/Providers/Search/Types";

const S2_INTERNAL_MAX_PAGE_SIZE = 10;

/**
 * Browserless Semantic Scholar web search.
 *
 * The WAF algorithm is adapted from pytr/xKiian; transport stays in-process
 * through the project's existing impit dependency, preserving SEA packaging.
 */
/** How the website orders search results: by relevance, or by citation count (its "total-citations"). */
type S2WebSort = "relevance" | "total-citations";

function searchPageUrl(query: string, sort: S2WebSort): string {
  const pageUrl = new URL("/search", S2_ORIGIN);
  pageUrl.searchParams.set("q", query);
  pageUrl.searchParams.set("sort", sort);
  return pageUrl.toString();
}

export async function searchS2Internal(
  query: string,
  limit: number,
  options: InternalSearchOptions,
): Promise<S2Paper[]> {
  return withS2WebSession(searchPageUrl(query, "relevance"), options, (session) =>
    requestInternalSearch(session, query, limit, "relevance", null),
  );
}

/**
 * The most cited works for each query, one list per query, the queries side by side on one session.
 * The site matches more narrowly than OpenAlex's title-and-abstract filter (STEP 1, titled "overweight
 * or obesity", is not among "semaglutide weight loss"), but needs no key and no budget.
 */
export async function searchS2InternalMostCited(
  queries: string[],
  limit: number,
  options: InternalSearchOptions,
  /** Only works published from this year on; the site applies a year range only with both ends. */
  sinceYear?: number,
): Promise<S2Paper[][]> {
  if (queries.length === 0) return [];
  const years = sinceYear != null ? { min: sinceYear, max: new Date().getFullYear() } : null;
  return withS2WebSession(searchPageUrl(queries[0] ?? "", "total-citations"), options, (session) =>
    Promise.all(queries.map((query) => requestInternalSearch(session, query, limit, "total-citations", years))),
  );
}

/**
 * Several title searches on one session, a few at a time; each title's outcome is kept apart, so one
 * that fails costs only its own result. A session per title opened ten WAF sessions within seconds
 * whenever OpenAlex was out and citation counts fell to the site (11-10 review).
 */
export async function searchS2InternalTitles(
  titles: string[],
  limit: number,
  options: InternalSearchOptions,
  concurrency: number,
): Promise<PromiseSettledResult<S2Paper[]>[]> {
  if (titles.length === 0) return [];
  return withS2WebSession(searchPageUrl(titles[0] ?? "", "relevance"), options, (session) =>
    pMap(
      titles,
      (title) =>
        requestInternalSearch(session, title, limit, "relevance", null).then(
          (value): PromiseSettledResult<S2Paper[]> => ({ status: "fulfilled", value }),
          (reason: unknown): PromiseSettledResult<S2Paper[]> => {
            options.signal?.throwIfAborted();
            return { status: "rejected", reason };
          },
        ),
      { concurrency, signal: options.signal },
    ),
  );
}

async function requestInternalSearch(
  session: S2WebSession,
  query: string,
  limit: number,
  sort: S2WebSort,
  yearFilter: { min: number; max: number } | null,
): Promise<S2Paper[]> {
  const pageSize = clampInternalPageSize(limit);
  const payload = {
    queryString: query,
    page: 1,
    pageSize,
    sort,
    authors: [],
    coAuthors: [],
    venues: [],
    yearFilter,
    requireViewablePdf: false,
    fieldsOfStudy: [],
    hydrateWithDdb: true,
    includeTldrs: true,
    performTitleMatch: true,
    includeBadges: true,
    getQuerySuggestions: false,
    cues: ["CitedByLibraryPaperCue", "CitesYourPaperCue", "CitesLibraryPaperCue"],
    includePdfVisibility: true,
  };

  const json = await s2WebPost(session, "/api/1/search", payload, "S2 internal search");
  return parseS2InternalResults(json).slice(0, limit).map(mapInternalResultToS2Paper);
}

export function clampInternalPageSize(limit: number): number {
  return Math.max(1, Math.min(limit, S2_INTERNAL_MAX_PAGE_SIZE));
}

export const adapter: SearchAdapter<"semantic_scholar_internal"> = {
  async search(config, _plan, plain, limit, signal) {
    const proxyUrl = config.proxyUrl.length > 0 ? config.proxyUrl : undefined;
    return (
      await searchS2Internal(plain, limit, {
        timeoutMs: config.timeoutMs,
        proxyUrl,
        signal,
      })
    ).map(normalizeS2Paper);
  },
  // The most-cited route OpenAlex also runs, so it survives OpenAlex being out (11-10: its budget ran
  // out, and the soil carbon and remote work questions lost the landmark studies that route brought).
  async searchPlan(config, plan, limit, options, signal) {
    const proxyUrl = config.proxyUrl.length > 0 ? config.proxyUrl : undefined;
    const lists = await searchS2InternalMostCited(
      plan.keyphrases.slice(0, MOST_CITED_PHRASES),
      Math.min(limit, MOST_CITED_PER_PHRASE),
      { timeoutMs: config.timeoutMs, proxyUrl, signal },
      options.sinceYear,
    );
    // The most cited include retracted studies (Wakefield 1998, 3,106 citations); OpenAlex's route filters them out.
    return lists
      .flat()
      .map(normalizeS2Paper)
      .filter((paper) => !paper.isRetracted);
  },
};
