import pMap from "p-map";
import { getOpenAlexWorkByDoi, getOpenAlexWorksByDois, OPENALEX_DOIS_PER_BATCH } from "@/Providers/Search/OpenAlex";
import { normalizeS2Paper } from "@/Providers/Clients/SemanticScholar";
import { searchS2InternalTitles } from "@/Providers/Search/SemanticScholarInternal";
import { fillFromLookup, fillFromS2Batch } from "@/Services/Online/SearchDispatch";
import { compareEnrichPriority } from "@/Lib/Query/OnlineRankScoring";
import { isSameWork, prefersVersion } from "@/Lib/Paper/WorkIdentity";
import type { SearchProviderConfig } from "@/Types/ProviderSettings";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";

const OPENALEX_BATCH_CONCURRENCY = 4;
const OPENALEX_FALLBACK_CONCURRENCY = 4;
/** S2 web search is a scraped site: a few titles, the most promising candidates, on one session. */
const S2_WEB_LOOKUPS = 10;
const S2_WEB_CONCURRENCY = 2;

type Incomplete = NormalizedPaper & { doi: string };
type ProviderConfig<P extends SearchProviderConfig["provider"]> = Extract<SearchProviderConfig, { provider: P }>;

/**
 * Candidates the sources left without a citation count or an abstract, looked up by DOI: those, and
 * every other field the lookup's record has and the candidate lacks (its journal, for one, which
 * journal quality needs). arXiv gives no counts, Crossref seldom an abstract, and the S2 batch in
 * enrichPapers runs only with its API on. Without counts a preprint cited 6,000 times ranked as a new
 * one, and never made the enrichment cap, which sorts on citations (11-09 ten-discipline check);
 * without an abstract a candidate is ranked on its title alone and cannot be listed by its abstract
 * (11-15: 205 of 286 Crossref-only papers stored with none; OpenAlex had 7 of 12 sampled, the S2
 * website 8, together 11).
 *
 * OpenAlex first; what it could not resolve (its anonymous search is rate-limited under load, the DOI
 * is unknown, or it withholds the abstract, as for older Elsevier papers) goes to Semantic Scholar: its
 * API in one batch when that is on, else its web search, a few titles only. Each enabled source is
 * used as the settings allow.
 */
export async function fillIncompleteCandidates(
  papers: NormalizedPaper[],
  providers: SearchProviderConfig[],
  signal?: AbortSignal,
): Promise<void> {
  const enabled = <P extends SearchProviderConfig["provider"]>(name: P): ProviderConfig<P> | undefined =>
    providers.find((c): c is ProviderConfig<P> => c.enabled && c.provider === name);
  const missing = (): Incomplete[] => papers.filter((p): p is Incomplete => isIncomplete(p) && p.doi != null);

  const openAlex = enabled("openalex");
  if (openAlex != null && missing().length > 0)
    await fillFromOpenAlex(missing(), openAlex.apiKey.length > 0 ? openAlex.apiKey : undefined, signal);
  const s2Api = enabled("semantic_scholar");
  if (s2Api != null && missing().length > 0) await fillFromS2Api(missing(), s2Api.apiKey, signal);
  const s2Web = enabled("semantic_scholar_internal");
  // The few web lookups go to the candidates the enrichment would take first, not the first to arrive.
  if (s2Web != null && missing().length > 0)
    await fillFromS2Web(missing().sort(compareEnrichPriority).slice(0, S2_WEB_LOOKUPS), s2Web, signal);
}

/** Missing as fillFromLookup reads it: a null field is filled, a present one kept. */
function isIncomplete(paper: NormalizedPaper): boolean {
  return paper.citationCount == null || paper.abstract == null;
}

/**
 * Batch-resolve DOIs 50 at a time (`filter=doi:d1|d2|...`). OpenAlex maps a preprint's DOI to the
 * merged published work whose `doi` differs from the queried preprint DOI, so each batch matches:
 *   1. exact lowercase DOI (handles published papers and unmerged preprints),
 *   2. `isSameWork` against orphan returned works whose DOI was not in the query (merged preprints),
 *   3. single-DOI fallback only for filter-unsafe DOIs (containing `,`/`|`) or rare title-changed
 *      preprints when orphan works remain unmatched.
 */
async function fillFromOpenAlex(papers: Incomplete[], apiKey: string | undefined, signal?: AbortSignal): Promise<void> {
  const failures: string[] = [];
  const batchable: Incomplete[] = [];
  const fallbackPapers: Incomplete[] = [];

  for (const paper of papers) {
    if (/[,|]/u.test(paper.doi)) {
      fallbackPapers.push(paper);
    } else {
      batchable.push(paper);
    }
  }

  const batches: Incomplete[][] = [];
  for (let i = 0; i < batchable.length; i += OPENALEX_DOIS_PER_BATCH) {
    batches.push(batchable.slice(i, i + OPENALEX_DOIS_PER_BATCH));
  }

  await pMap(
    batches,
    async (batch) => {
      let works: NormalizedPaper[];
      try {
        works = await getOpenAlexWorksByDois(
          batch.map((p) => p.doi),
          signal,
          apiKey,
        );
      } catch (err) {
        if (signal?.aborted === true) throw err;
        failures.push(err instanceof Error ? err.message : String(err));
        return;
      }

      const queriedDois = new Set(batch.map((p) => p.doi.toLowerCase()));
      const byDoi = new Map<string, NormalizedPaper[]>();
      const orphanWorks: NormalizedPaper[] = [];

      for (const work of works) {
        const key = work.doi?.toLowerCase();
        if (key != null && queriedDois.has(key)) {
          const list = byDoi.get(key);
          if (list != null) {
            list.push(work);
          } else {
            byDoi.set(key, [work]);
          }
        } else {
          orphanWorks.push(work);
        }
      }

      // Pass 1: exact lowercase DOI match (apply preferred work first, then any sibling fills remaining nulls)
      const unmatched: Incomplete[] = [];
      for (const paper of batch) {
        const matches = byDoi.get(paper.doi.toLowerCase());
        if (matches != null && matches.length > 0) {
          matches.sort((a, b) => (prefersVersion(a, b) ? -1 : prefersVersion(b, a) ? 1 : 0));
          for (const match of matches) fillFromLookup(paper, match);
        } else {
          unmatched.push(paper);
        }
      }

      // Pass 2: match merged preprint -> published works via isSameWork
      const stillUnmatched: Incomplete[] = [];
      for (const paper of unmatched) {
        const idx = orphanWorks.findIndex((work) => isSameWork(work, paper));
        const match = idx !== -1 ? orphanWorks[idx] : undefined;
        if (match != null) {
          fillFromLookup(paper, match);
          orphanWorks.splice(idx, 1);
        } else {
          stillUnmatched.push(paper);
        }
      }

      // Pass 3: rare title-changed merged preprints (only when orphan works remain in the reply)
      if (orphanWorks.length > 0 && stillUnmatched.length > 0) {
        for (const paper of stillUnmatched) {
          if (paper.paperType === "preprint" || stillUnmatched.length <= 3) {
            fallbackPapers.push(paper);
          }
        }
      }
    },
    { concurrency: OPENALEX_BATCH_CONCURRENCY, signal },
  );

  if (fallbackPapers.length > 0) {
    await pMap(
      fallbackPapers,
      async (paper) => {
        try {
          fillFromLookup(paper, await getOpenAlexWorkByDoi(paper.doi, signal, apiKey));
        } catch (err) {
          if (signal?.aborted === true) throw err;
          failures.push(err instanceof Error ? err.message : String(err));
        }
      },
      { concurrency: OPENALEX_FALLBACK_CONCURRENCY, signal },
    );
  }

  report("OpenAlex", papers, failures);
}

async function fillFromS2Api(papers: Incomplete[], apiKey: string | undefined, signal?: AbortSignal): Promise<void> {
  try {
    await fillFromS2Batch(papers, apiKey, signal);
    report("S2 API", papers, []);
  } catch (err) {
    if (signal?.aborted === true) throw err;
    report("S2 API", papers, [err instanceof Error ? err.message : String(err)]);
  }
}

/** Search each title on one web session and take the result that is the same work. */
async function fillFromS2Web(
  papers: Incomplete[],
  config: ProviderConfig<"semantic_scholar_internal">,
  signal?: AbortSignal,
): Promise<void> {
  const failures: string[] = [];
  const proxyUrl = config.proxyUrl.length > 0 ? config.proxyUrl : undefined;
  try {
    const outcomes = await searchS2InternalTitles(
      papers.map((paper) => paper.title),
      3,
      { timeoutMs: config.timeoutMs, proxyUrl, signal },
      S2_WEB_CONCURRENCY,
    );
    for (const [i, outcome] of outcomes.entries()) {
      const paper = papers[i];
      if (paper == null) continue;
      if (outcome.status === "rejected") {
        failures.push(outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason));
        continue;
      }
      const match = outcome.value.map(normalizeS2Paper).find((record) => isSameWork(record, paper));
      if (match != null) fillFromLookup(paper, match);
    }
  } catch (err) {
    if (signal?.aborted === true) throw err;
    failures.push(err instanceof Error ? err.message : String(err));
  }
  report("S2 web", papers, failures);
}

/** Counted after the source: how many of the papers it was asked about now have each field. */
function report(source: string, papers: Incomplete[], failures: string[]): void {
  const counted = papers.filter((p) => p.citationCount != null).length;
  const abstracts = papers.filter((p) => p.abstract != null).length;
  log.info(
    { module: "Search" },
    `${source} lookup: ${counted}/${papers.length} papers with citation counts, ${abstracts}/${papers.length} with abstracts`,
  );
  if (failures.length > 0)
    log.warn(
      { module: "Search" },
      `${source} candidate lookup failed for ${failures.length}/${papers.length} papers: ${failures[0]}`,
    );
}
