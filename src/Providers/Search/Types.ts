import type { NormalizedPaper } from "@/Types/Retrieval";
import type { SearchProviderConfig } from "@/Types/ProviderSettings";
import type { QueryPlan } from "@/Types/Query";

/** Unified interface every search provider must implement. Generic param narrows config type. */
export interface SearchAdapter<P extends SearchProviderConfig["provider"] = SearchProviderConfig["provider"]> {
  /** One rewrite of the question (`plain`), as the provider's keyword search. */
  search(
    config: Extract<SearchProviderConfig, { provider: P }>,
    plan: QueryPlan,
    plain: string,
    limit: number,
    signal?: AbortSignal,
  ): Promise<NormalizedPaper[]>;
  /**
   * A query built from the plan alone (field-restricted syntax over its concepts), the same whatever
   * the rewrite: sent once per search, beside the rewrites, instead of once with each of them.
   */
  searchPlan?(
    config: Extract<SearchProviderConfig, { provider: P }>,
    plan: QueryPlan,
    limit: number,
    options: SearchPlanOptions,
    signal?: AbortSignal,
  ): Promise<NormalizedPaper[]>;
  /**
   * One search's rewrites may be sent side by side: set only where the provider's documented rate
   * limit leaves room for them beside the process's other searches. Otherwise they go one at a time.
   */
  parallelRewrites?: boolean;
  /**
   * Optional batch title lookup for incomplete candidates that DOI batch lookups could not resolve.
   * Returns one settled result per input title in matching index order.
   */
  lookupTitles?(
    config: Extract<SearchProviderConfig, { provider: P }>,
    titles: string[],
    signal?: AbortSignal,
  ): Promise<PromiseSettledResult<NormalizedPaper[]>[]>;
}

/** What a search's preference asks of a provider's plan query. */
export interface SearchPlanOptions {
  /** The first publication year the most-cited route reads (recent-first); every year when absent. */
  sinceYear?: number;
}

/**
 * The most-cited route of a provider's `searchPlan`: the planner's first key phrases, each bringing
 * its most cited works, so a field's landmark studies reach the pool (11-09 check).
 */
export const MOST_CITED_PHRASES = 3;
export const MOST_CITED_PER_PHRASE = 10;
