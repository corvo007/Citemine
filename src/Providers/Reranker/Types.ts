export interface RerankerUsage {
  inputTokens: number;
}

/** Reranker provider interface — behavior contract, not a Zod schema */
export interface RerankerProvider {
  /**
   * Score documents against a query.
   * Returns a score array in the same order as the input documents.
   * Sorting and top-N truncation are the caller's responsibility.
   */
  rerank(
    query: string,
    documents: string[],
    signal?: AbortSignal,
    onUsage?: (usage: RerankerUsage) => void,
  ): Promise<number[]>;
}
