import pMap from "p-map";
import { getOpenAlexWorkByDoi } from "@/Providers/Search/OpenAlex";
import { batchLookupS2, type S2Paper } from "@/Providers/Search/SemanticScholar";
import { searchS2Internal } from "@/Providers/Search/SemanticScholarInternal";
import { normalizedTitleKey } from "@/Lib/WorkIdentity";
import type { SearchProviderConfig } from "@/Types/Settings";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";

const OPENALEX_CONCURRENCY = 8;
/** S2 web search starts a session per query: only a few titles, two at a time. */
const S2_WEB_LOOKUPS = 10;
const S2_WEB_CONCURRENCY = 2;

type Uncounted = NormalizedPaper & { doi: string };
type ProviderConfig<P extends SearchProviderConfig["provider"]> = Extract<SearchProviderConfig, { provider: P }>;

/**
 * Citation counts the sources left blank, for every candidate: arXiv gives none, and the S2 batch in
 * enrichPapers runs only with its API on. Without them a preprint cited 6,000 times ranked as a new one,
 * and never made the enrichment cap, which sorts on citations (11-09 ten-discipline check).
 *
 * OpenAlex first; what it could not resolve (its anonymous search is rate-limited under load, or the DOI
 * is unknown) goes to Semantic Scholar: its API in one batch when that is on, else its web search, a
 * few titles only. Each enabled source is used as the settings allow.
 */
export async function fillMissingCitationCounts(
  papers: NormalizedPaper[],
  providers: SearchProviderConfig[],
  signal?: AbortSignal,
): Promise<void> {
  const enabled = <P extends SearchProviderConfig["provider"]>(name: P): ProviderConfig<P> | undefined =>
    providers.find((c): c is ProviderConfig<P> => c.enabled && c.provider === name);
  const missing = (): Uncounted[] => papers.filter((p): p is Uncounted => p.citationCount == null && p.doi != null);

  const openAlex = enabled("openalex");
  if (openAlex != null && missing().length > 0)
    await fillFromOpenAlex(missing(), openAlex.apiKey.length > 0 ? openAlex.apiKey : undefined, signal);
  const s2Api = enabled("semantic_scholar");
  if (s2Api != null && missing().length > 0) await fillFromS2Api(missing(), s2Api.apiKey, signal);
  const s2Web = enabled("semantic_scholar_internal");
  if (s2Web != null && missing().length > 0) await fillFromS2Web(missing().slice(0, S2_WEB_LOOKUPS), s2Web, signal);
}

/**
 * Each DOI resolved on its own: OpenAlex maps a preprint's DOI to the merged work, whose DOI may be the
 * published version's, so a batch reply could not be matched back.
 */
async function fillFromOpenAlex(papers: Uncounted[], apiKey: string | undefined, signal?: AbortSignal): Promise<void> {
  const failures: string[] = [];
  await pMap(
    papers,
    async (paper) => {
      try {
        const work = await getOpenAlexWorkByDoi(paper.doi, signal, apiKey);
        if (work.citationCount != null) paper.citationCount = work.citationCount;
      } catch (err) {
        if (signal?.aborted === true) throw err;
        failures.push(err instanceof Error ? err.message : String(err));
      }
    },
    { concurrency: OPENALEX_CONCURRENCY, signal },
  );
  report("OpenAlex", papers, failures);
}

/** One batch request; an arXiv paper goes by its arXiv id, which S2 keeps apart from a published DOI. */
async function fillFromS2Api(papers: Uncounted[], apiKey: string | undefined, signal?: AbortSignal): Promise<void> {
  try {
    const found = await batchLookupS2(
      papers.map((p) => (p.arxivId != null ? `ARXIV:${p.arxivId}` : `DOI:${p.doi}`)),
      undefined, // the default fields: the reply schema needs the title
      apiKey,
      signal,
    );
    const byDoi = new Map(
      found.flatMap((s) => (s.externalIds?.DOI != null ? [[s.externalIds.DOI.toLowerCase(), s]] : [])),
    );
    const byArxiv = new Map(found.flatMap((s) => (s.externalIds?.ArXiv != null ? [[s.externalIds.ArXiv, s]] : [])));
    for (const paper of papers) {
      const s2 = (paper.arxivId != null ? byArxiv.get(paper.arxivId) : undefined) ?? byDoi.get(paper.doi.toLowerCase());
      if (s2?.citationCount != null) paper.citationCount = s2.citationCount;
    }
    report("S2 API", papers, []);
  } catch (err) {
    if (signal?.aborted === true) throw err;
    report("S2 API", papers, [err instanceof Error ? err.message : String(err)]);
  }
}

/** Search each title and take the result with the same DOI or the same title. */
async function fillFromS2Web(
  papers: Uncounted[],
  config: ProviderConfig<"semantic_scholar_internal">,
  signal?: AbortSignal,
): Promise<void> {
  const failures: string[] = [];
  const proxyUrl = config.proxyUrl.length > 0 ? config.proxyUrl : undefined;
  await pMap(
    papers,
    async (paper) => {
      try {
        const results = await searchS2Internal(paper.title, 3, { timeoutMs: config.timeoutMs, proxyUrl, signal });
        const match = results.find((s) => sameWork(s, paper));
        if (match?.citationCount != null) paper.citationCount = match.citationCount;
      } catch (err) {
        if (signal?.aborted === true) throw err;
        failures.push(err instanceof Error ? err.message : String(err));
      }
    },
    { concurrency: S2_WEB_CONCURRENCY, signal },
  );
  report("S2 web", papers, failures);
}

function sameWork(s2: S2Paper, paper: Uncounted): boolean {
  if (s2.externalIds?.DOI != null && s2.externalIds.DOI.toLowerCase() === paper.doi.toLowerCase()) return true;
  const key = normalizedTitleKey(paper.title);
  return key != null && key === normalizedTitleKey(s2.title);
}

function report(source: string, papers: Uncounted[], failures: string[]): void {
  const filled = papers.filter((p) => p.citationCount != null).length;
  log.info({ module: "Search" }, `${source} filled citation counts for ${filled}/${papers.length} papers`);
  if (failures.length > 0)
    log.warn(
      { module: "Search" },
      `${source} citation lookup failed for ${failures.length}/${papers.length} papers: ${failures[0]}`,
    );
}
