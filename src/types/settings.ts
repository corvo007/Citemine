import { z } from "zod";

// --- LLM Provider ---
export const llmProviderSchema = z.object({
  provider: z.enum(["openai", "anthropic", "gemini"]),
  baseUrl: z.string().url(),
  apiKey: z.string(),
  model: z.string().min(1),
});
export type LlmProvider = z.infer<typeof llmProviderSchema>;

// --- Embedding ---
export const embeddingConfigSchema = z.object({
  baseUrl: z.string().url(),
  apiKey: z.string().optional(),
  model: z.string().min(1),
  dimensions: z.number().int().positive().default(1024),
});
export type EmbeddingConfig = z.infer<typeof embeddingConfigSchema>;

// --- Reranker ---
export const rerankerConfigSchema = z.object({
  baseUrl: z.string().url(),
  apiKey: z.string().optional(),
  model: z.string().min(1),
  topN: z.number().int().positive().default(10),
});
export type RerankerConfig = z.infer<typeof rerankerConfigSchema>;

// --- OCR ---
export const ocrConfigSchema = z.object({
  baseUrl: z.string().url(),
});
export type OcrConfig = z.infer<typeof ocrConfigSchema>;

// --- Retrieval ---
export const retrievalConfigSchema = z.object({
  ftsWeight: z.number().positive().default(1.0),
  annWeight: z.number().positive().default(1.0),
  rrfK: z.number().int().positive().default(60),
  maxCandidates: z.number().int().positive().default(50),
});
export type RetrievalConfig = z.infer<typeof retrievalConfigSchema>;

// --- Full RuntimeSettings ---
export const runtimeSettingsSchema = z.object({
  llm: llmProviderSchema,
  embedding: embeddingConfigSchema,
  reranker: rerankerConfigSchema,
  ocr: ocrConfigSchema,
  retrieval: retrievalConfigSchema,
});
export type RuntimeSettings = z.infer<typeof runtimeSettingsSchema>;

// --- Presets ---
export const PRESETS: Record<string, RuntimeSettings> = {
  fast: {
    llm: {
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      model: "gpt-4.1-mini",
    },
    embedding: {
      baseUrl: "http://localhost:8080/v1",
      model: "Qwen/Qwen3-Embedding-0.6B",
      dimensions: 1024,
    },
    reranker: {
      baseUrl: "http://localhost:8081/v1",
      model: "Qwen/Qwen3-Reranker-0.6B",
      topN: 5,
    },
    ocr: { baseUrl: "http://localhost:8000" },
    retrieval: { ftsWeight: 1.0, annWeight: 1.0, rrfK: 60, maxCandidates: 30 },
  },
  balanced: {
    llm: {
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      model: "gpt-4.1",
    },
    embedding: {
      baseUrl: "http://localhost:8080/v1",
      model: "Qwen/Qwen3-Embedding-0.6B",
      dimensions: 1024,
    },
    reranker: {
      baseUrl: "http://localhost:8081/v1",
      model: "Qwen/Qwen3-Reranker-0.6B",
      topN: 10,
    },
    ocr: { baseUrl: "http://localhost:8000" },
    retrieval: { ftsWeight: 1.0, annWeight: 1.0, rrfK: 60, maxCandidates: 50 },
  },
  high_quality: {
    llm: {
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      model: "gpt-4.1",
    },
    embedding: {
      baseUrl: "http://localhost:8080/v1",
      model: "Qwen/Qwen3-Embedding-0.6B",
      dimensions: 1024,
    },
    reranker: {
      baseUrl: "http://localhost:8081/v1",
      model: "Qwen/Qwen3-Reranker-0.6B",
      topN: 15,
    },
    ocr: { baseUrl: "http://localhost:8000" },
    retrieval: { ftsWeight: 1.0, annWeight: 1.0, rrfK: 60, maxCandidates: 80 },
  },
};
