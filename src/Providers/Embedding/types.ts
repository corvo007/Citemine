/** Embedding provider interface — behavior contract, not a Zod schema */
export interface EmbeddingProvider {
  /**
   * Batch-embed texts. Provider decides batching/concurrency strategy internally.
   * @param texts - texts to embed (any length; provider chunks internally)
   * @param mode  - 'query' for retrieval time, 'document' for ingestion time
   */
  embedBatch(texts: string[], mode: "query" | "document", signal?: AbortSignal): Promise<number[][]>;

  /**
   * Multimodal embedding (text + image). Only supported by some providers.
   * Call only after checking supportsVisual.
   */
  embedVisual?(text: string, imagePath: string, signal?: AbortSignal): Promise<number[]>;

  readonly supportsVisual: boolean;
}
