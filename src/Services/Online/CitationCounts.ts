import pMap from "p-map";
import { getOpenAlexWorkByDoi } from "@/Providers/Search/OpenAlex";
import type { SearchProviderConfig } from "@/Types/Settings";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";

const CITATION_LOOKUP_CONCURRENCY = 8;

type OpenAlexConfig = Extract<SearchProviderConfig, { provider: "openalex" }>;

/**
 * Citation counts the sources left blank, for every candidate: arXiv gives none, and the S2 batch in
 * enrichPapers runs only with its API on. Without them a preprint cited 6,000 times ranked as a new one,
 * and never made the enrichment cap, which sorts on citations (11-09 ten-discipline check).
 */
export async function fillMissingCitationCounts(
  papers: NormalizedPaper[],
  providers: SearchProviderConfig[],
  signal?: AbortSignal,
): Promise<void> {
  const openAlex = providers.find((c): c is OpenAlexConfig => c.enabled && c.provider === "openalex");
  const uncounted = papers.filter(
    (p): p is NormalizedPaper & { doi: string } => p.citationCount == null && p.doi != null,
  );
  if (openAlex == null || uncounted.length === 0) return;
  await fillFromOpenAlex(uncounted, openAlex.apiKey.length > 0 ? openAlex.apiKey : undefined, signal);
}

/**
 * Each DOI resolved on its own: OpenAlex maps a preprint's DOI to the merged work, whose DOI may be the
 * published version's, so a batch reply could not be matched back. A failed lookup leaves the count
 * unknown and is reported once; a stop is passed on.
 */
async function fillFromOpenAlex(
  papers: Array<NormalizedPaper & { doi: string }>,
  apiKey: string | undefined,
  signal?: AbortSignal,
): Promise<void> {
  let filled = 0;
  const failures: string[] = [];
  await pMap(
    papers,
    async (paper) => {
      try {
        const work = await getOpenAlexWorkByDoi(paper.doi, signal, apiKey);
        if (work.citationCount != null) {
          paper.citationCount = work.citationCount;
          filled++;
        }
      } catch (err) {
        if (signal?.aborted === true) throw err;
        failures.push(err instanceof Error ? err.message : String(err));
      }
    },
    { concurrency: CITATION_LOOKUP_CONCURRENCY, signal },
  );
  log.info({ module: "Search" }, `OpenAlex filled citation counts for ${filled}/${papers.length} papers`);
  if (failures.length > 0)
    log.warn(
      { module: "Search" },
      `OpenAlex citation lookup failed for ${failures.length}/${papers.length} papers: ${failures[0]}`,
    );
}
