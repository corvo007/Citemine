import {
  getCrossRefReferenceDois,
  getCrossRefReferences,
  getCrossRefWorksByDoi,
  normalizeCrossRefWork,
  searchCrossRef,
} from "@/Providers/Clients/CrossRef";
import { doisOf, type ReferenceAdapter } from "@/Providers/References/Types";
import type { SearchAdapter } from "./Types";

export const adapter: SearchAdapter<"crossref"> = {
  async search(_config, _plan, plain, limit, signal) {
    return (await searchCrossRef(plain, limit, signal)).map(normalizeCrossRefWork);
  },
};

/** Crossref names works by DOI, and needs no key. */
export const referenceAdapter: ReferenceAdapter = {
  paperReferences: (paper, limit, _config, signal) =>
    paper.doi != null ? getCrossRefReferences(paper.doi, limit, signal) : null,
  referenceIds: (papers, _config, signal) => getCrossRefReferenceDois(doisOf(papers), signal),
  works: (ids, _config, signal) => getCrossRefWorksByDoi(ids, signal),
};
