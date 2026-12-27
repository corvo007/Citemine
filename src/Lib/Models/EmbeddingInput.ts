import { z } from "zod";
import type { EmbeddingConfig } from "@/Types/Settings";

export const embeddingQueryInstructionSchema = z.enum(["none", "qwen3-text-retrieval-v1"]);
export type EmbeddingQueryInstruction = z.infer<typeof embeddingQueryInstructionSchema>;

/** Version the identity whenever the tested task prefix changes. */
const QWEN3_TEXT_QUERY_PREFIX =
  "Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery:";

/** A model's name without its organisation or gateway prefix and case: "Qwen/Qwen3-Embedding-8B" on SiliconFlow, "opencode-go/qwen3-embedding-8b" behind a gateway. */
export function embeddingModelKey(model: string): string {
  return (model.split("/").at(-1) ?? model).trim().toLowerCase();
}

/** The prefix belongs to the model, whichever OpenAI-compatible endpoint serves it; the vLLM messages format sends none. */
export function embeddingQueryInstruction(config: EmbeddingConfig): EmbeddingQueryInstruction {
  return config.provider !== "vllm" && embeddingModelKey(config.model) === "qwen3-embedding-8b"
    ? "qwen3-text-retrieval-v1"
    : "none";
}

/** Documents and untested models retain their original bytes. */
export function formatEmbeddingInput(text: string, mode: "query" | "document", config: EmbeddingConfig): string {
  return mode === "query" && embeddingQueryInstruction(config) === "qwen3-text-retrieval-v1"
    ? QWEN3_TEXT_QUERY_PREFIX + text
    : text;
}
