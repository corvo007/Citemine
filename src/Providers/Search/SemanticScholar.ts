import {
  batchLookupS2,
  batchS2ReferenceIds,
  getS2References,
  normalizeS2Paper,
  searchSemanticScholar,
} from "@/Providers/Clients/SemanticScholar";
import { apiKeyOf, doisOf, type ReferenceAdapter } from "@/Providers/References/Types";
import type { SearchAdapter } from "./Types";

/** Adapter for ProviderRegistry — new providers implement this interface. */
export const adapter: SearchAdapter<"semantic_scholar"> = {
  async search(config, _plan, plain, limit, signal) {
    return (await searchSemanticScholar(plain, limit, config.apiKey, signal)).map(normalizeS2Paper);
  },
};

export const referenceAdapter: ReferenceAdapter = {
  paperReferences: (paper, limit, config, signal) =>
    paper.s2Id != null
      ? getS2References(paper.s2Id, limit, apiKeyOf(config), signal).then((refs) => refs.map(normalizeS2Paper))
      : null,
  referenceIds: (papers, config, signal) => batchS2ReferenceIds(doisOf(papers), apiKeyOf(config), signal),
  works: async (ids, config, signal) => {
    const found = await batchLookupS2(ids, undefined, apiKeyOf(config), signal);
    const byId = new Map(found.map((paper) => [paper.paperId, paper]));
    return ids.flatMap((id) => {
      const paper = byId.get(id);
      return paper == null ? [] : [normalizeS2Paper(paper)];
    });
  },
};
