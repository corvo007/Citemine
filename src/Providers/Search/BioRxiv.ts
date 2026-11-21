import { searchEuropePmc, normalizeEuropePmcEntry, type EuropePmcResult } from "@/Providers/Clients/EuropePmc";
import { buildEuropePmcQueries } from "@/Providers/Search/QueryBuilder";
import { cascadeSearch } from "@/Providers/Search/CascadeSearch";
import type { SearchAdapter } from "./Types";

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
  async search(_config, _plan, plain, limit, signal) {
    return (await searchBioRxiv(plain, limit, signal)).map(normalizeEuropePmcEntry);
  },
  async searchPlan(_config, plan, limit, _options, signal) {
    const results = await cascadeSearch(
      buildEuropePmcQueries(plan),
      (query) => searchBioRxiv(query, limit, signal),
      limit,
      (r) => r.id,
    );
    return results.map(normalizeEuropePmcEntry);
  },
};
