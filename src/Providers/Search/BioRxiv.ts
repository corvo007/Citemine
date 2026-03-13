import { searchEuropePmc, type EuropePmcResult } from "@/Providers/Search/PubMed";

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
