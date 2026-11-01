import type { NormalizedPaper } from "@/Types/Retrieval";
import type { SearchProviderConfig } from "@/Types/Settings";
import type { QueryPlan } from "@/Types/Query";

/** Unified interface every search provider must implement. Generic param narrows config type. */
export interface SearchAdapter<P extends SearchProviderConfig["provider"] = SearchProviderConfig["provider"]> {
  search(
    config: Extract<SearchProviderConfig, { provider: P }>,
    plan: QueryPlan,
    plain: string,
    limit: number,
    signal?: AbortSignal,
  ): Promise<NormalizedPaper[]>;
  /**
   * One search's rewrites may be sent side by side: set only where the provider's documented rate
   * limit leaves room for them beside the process's other searches. Otherwise they go one at a time.
   */
  parallelRewrites?: boolean;
}
