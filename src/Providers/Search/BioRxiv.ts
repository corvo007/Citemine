import { searchEuropePmc, normalizeEuropePmcEntry, type EuropePmcResult } from "@/Providers/Search/PubMed";
import { buildEuropePmcQueries } from "@/Providers/Search/QueryBuilder";
import { dualSearchHelper, firstNonEmptySearch } from "@/Providers/Search/SearchHelpers";
import type { SearchAdapter } from "./types";

export type { EuropePmcResult };

/**
 * Search bioRxiv/medRxiv preprints via Europe PMC REST API.
 *
 * bioRxiv has no text search API — only date-range listing via api.biorxiv.org.
 * Europe PMC indexes all bioRxiv + medRxiv preprints (SRC:PPR) and provides
 * full-text search with abstracts.
 */
export async function searchBioRxiv(query: string, limit: number, signal?: AbortSignal): Promise<EuropePmcResult[]> {
  return searchEuropePmc(query, limit, "PPR", signal);
}

export const adapter: SearchAdapter<"biorxiv"> = {
  async search(_config, plan, plain, limit, signal) {
    return dualSearchHelper(
      () => firstNonEmptySearch(buildEuropePmcQueries(plan), (query) => searchBioRxiv(query, limit, signal)),
      () => searchBioRxiv(plain, limit, signal),
      normalizeEuropePmcEntry,
    );
  },
};
