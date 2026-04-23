import { searchEuropePmc, normalizeEuropePmcEntry, type EuropePmcResult } from "@/Providers/Search/PubMed";
import { buildEuropePmcQuery } from "@/Providers/Search/QueryBuilder";
import { dualSearchHelper } from "@/Providers/Search/SearchHelpers";
import type { SearchAdapter } from "./types";

export type { EuropePmcResult };

/**
 * Search bioRxiv/medRxiv preprints via Europe PMC REST API.
 *
 * bioRxiv has no text search API — only date-range listing via api.biorxiv.org.
 * Europe PMC indexes all bioRxiv + medRxiv preprints (SRC:PPR) and provides
 * full-text search with abstracts.
 */
export async function searchBioRxiv(query: string, limit: number): Promise<EuropePmcResult[]> {
  return searchEuropePmc(query, limit, "PPR");
}

export const adapter: SearchAdapter<"biorxiv"> = {
  async search(_config, plan, plain, limit) {
    return dualSearchHelper(
      () => searchBioRxiv(buildEuropePmcQuery(plan), limit),
      () => searchBioRxiv(plain, limit),
      normalizeEuropePmcEntry,
    );
  },
};
