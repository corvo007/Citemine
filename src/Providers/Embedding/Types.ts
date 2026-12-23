export interface EmbeddingUsage {
  inputTokens: number;
}

/** Embedding provider interface — behavior contract, not a Zod schema */
export interface EmbeddingProvider {
  /**
   * Batch-embed texts. Provider decides batching/concurrency strategy internally.
   * @param texts - texts to embed (any length; provider chunks internally)
   * @param mode  - 'query' for retrieval time, 'document' for ingestion time
   * @param onUsage - optional callback with accumulated token usage
   */
  embedBatch(
    texts: string[],
    mode: "query" | "document",
    signal?: AbortSignal,
    onUsage?: (usage: EmbeddingUsage) => void,
  ): Promise<number[][]>;

  embedVisual?(text: string, imagePath: string, signal?: AbortSignal): Promise<number[]>;

  readonly supportsVisual: boolean;
}
