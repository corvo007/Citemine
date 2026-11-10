import type { NormalizedPaper } from "@/Types/Retrieval";
import type { SearchProviderConfig } from "@/Types/Settings";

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
   * Many papers' reference lists, as this source's own work IDs, keyed by the paper's DOI in lower
   * case, or by its S2 ID when the source looked it up by the S2 ID it came with (the co-citation path
   * finds each paper's year by the key). Papers the source cannot look up are absent.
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
