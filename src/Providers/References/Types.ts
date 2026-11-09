import type { NormalizedPaper } from "@/Types/Retrieval";

/** The identifiers a paper can be looked up by. */
export interface ReferenceLookupIds {
  doi: string | null;
  s2Id: string | null;
}

/**
 * A source of reference lists. Each source names works by its own IDs (OpenAlex W-IDs, S2 paper IDs,
 * DOIs), so lists from different sources are never counted together.
 */
export interface ReferenceAdapter {
  /** The works one paper cites, with metadata; null when the paper lacks the identifier this source needs. */
  paperReferences(
    paper: ReferenceLookupIds,
    limit: number,
    apiKey: string | undefined,
    signal?: AbortSignal,
  ): Promise<NormalizedPaper[]> | null;
  /** Many papers' reference lists by DOI, as this source's own work IDs, keyed by lowercase DOI. */
  referenceIds(dois: string[], apiKey: string | undefined, signal?: AbortSignal): Promise<Map<string, string[]>>;
  /** Works by this source's own IDs, in the order given; IDs it cannot resolve are left out. */
  works(ids: string[], apiKey: string | undefined, signal?: AbortSignal): Promise<NormalizedPaper[]>;
}
