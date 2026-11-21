import type { NormalizedPaper } from "@/Types/Retrieval";
import type { SearchProviderConfig } from "@/Types/ProviderSettings";

/** The identifiers a paper can be looked up by. */
export interface ReferenceLookupIds {
  doi: string | null;
  s2Id: string | null;
}

/**
 * The settings a reference source uses: those of the search source for the same service (its key,
 * proxy and timeout), undefined when that search source is not configured.
 */
export type ReferenceSourceConfig = SearchProviderConfig | undefined;

/**
 * A source of reference lists. Each source names works by its own IDs (OpenAlex W-IDs, S2 paper IDs,
 * DOIs), so lists from different sources are never counted together.
 */
export interface ReferenceAdapter {
  /** The works one paper cites, with metadata; null when the paper lacks the identifier this source needs. */
  paperReferences(
    paper: ReferenceLookupIds,
    limit: number,
    config: ReferenceSourceConfig,
    signal?: AbortSignal,
  ): Promise<NormalizedPaper[]> | null;
  /**
   * Many papers' reference lists, as this source's own work IDs, keyed by the identifier the source
   * looked each paper up by. Papers without that identifier, or unknown to the source, are absent.
   * A source that pays a request per paper (the S2 website) reads only the first ones: callers pass
   * the papers best first.
   */
  referenceIds(
    papers: ReferenceLookupIds[],
    config: ReferenceSourceConfig,
    signal?: AbortSignal,
  ): Promise<Map<string, string[]>>;
  /** Works by this source's own IDs, in the order given; IDs it cannot resolve are left out. */
  works(ids: string[], config: ReferenceSourceConfig, signal?: AbortSignal): Promise<NormalizedPaper[]>;
}

/** The DOIs of the papers that have one. */
export function doisOf(papers: ReferenceLookupIds[]): string[] {
  return papers.flatMap((p) => (p.doi != null ? [p.doi] : []));
}

/** The API key set on the search source, when it has one. */
export function apiKeyOf(config: ReferenceSourceConfig): string | undefined {
  const key = config != null && "apiKey" in config ? config.apiKey : undefined;
  return key != null && key.length > 0 ? key : undefined;
}
