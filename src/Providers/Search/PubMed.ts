import { normalizeEuropePmcEntry, searchPubMed } from "@/Providers/Clients/EuropePmc";
import type { SearchAdapter } from "./Types";

export const adapter: SearchAdapter<"pubmed"> = {
  async search(_config, _plan, plain, limit, signal) {
    return (await searchPubMed(plain, limit, signal)).map(normalizeEuropePmcEntry);
  },
};
