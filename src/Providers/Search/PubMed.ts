import { buildEuropePmcQueries } from "@/Providers/Search/QueryBuilder";
import { cascadeSearch } from "@/Providers/Search/CascadeSearch";
import { normalizeEuropePmcEntry, searchPubMed } from "@/Providers/Clients/EuropePmc";
import type { SearchAdapter } from "./Types";

export const adapter: SearchAdapter<"pubmed"> = {
  async search(_config, _plan, plain, limit, signal) {
    return (await searchPubMed(plain, limit, signal)).map(normalizeEuropePmcEntry);
  },
  async searchPlan(_config, plan, limit, _options, signal) {
    const results = await cascadeSearch(
      buildEuropePmcQueries(plan),
      (query) => searchPubMed(query, limit, signal),
      limit,
      (r) => r.id,
    );
    return results.map(normalizeEuropePmcEntry);
  },
};
