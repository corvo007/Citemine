import { z } from "zod";
import type { EmbeddingConfig } from "@/Types/Settings";

export const embeddingQueryInstructionSchema = z.enum(["none", "qwen3-text-retrieval-v1"]);
export type EmbeddingQueryInstruction = z.infer<typeof embeddingQueryInstructionSchema>;

/** Version the identity whenever the tested task prefix changes. */
const QWEN3_TEXT_QUERY_PREFIX =
  "Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery:";

export function embeddingQueryInstruction(config: EmbeddingConfig): EmbeddingQueryInstruction {
  return config.provider === "siliconflow" && config.model === "Qwen/Qwen3-Embedding-8B"
    ? "qwen3-text-retrieval-v1"
    : "none";
}

/** Documents and untested provider/model combinations retain their original bytes. */
export function formatEmbeddingInput(text: string, mode: "query" | "document", config: EmbeddingConfig): string {
  return mode === "query" && embeddingQueryInstruction(config) === "qwen3-text-retrieval-v1"
    ? QWEN3_TEXT_QUERY_PREFIX + text
    : text;
}
