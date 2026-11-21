import { createHash } from "node:crypto";
import { z } from "zod";
import type { EmbeddingConfig } from "@/Types/Settings";
import { embeddingQueryInstruction, embeddingQueryInstructionSchema } from "@/Lib/Models/EmbeddingInput";

export const embeddingIdentitySchema = z.object({
  version: z.literal(1),
  provider: z.enum(["openai", "vllm", "siliconflow"]),
  baseUrl: z.string(),
  model: z.string(),
  dimensions: z.number().int().positive(),
  maxInputChars: z.number().int().positive(),
  inputFormat: z.enum(["messages-user-content-text-v1", "input-string-array-validated-index-v2"]),
  requestBatchLimit: z.number().int().positive().nullable(),
  visualCoverage: z.enum(["provider-unsupported", "excluded", "requested-with-text-fallback-v1"]),
  requestDimensions: z.boolean(),
  queryInstruction: embeddingQueryInstructionSchema,
  documentInstruction: z.literal("none"),
  documentChunking: z.literal("intl-en-sentence-academic-merge-v1"),
  clientNormalization: z.literal("none"),
  serverInference: z.literal("unspecified"),
  storagePrecision: z.literal("float32"),
});
export type EmbeddingIdentity = z.infer<typeof embeddingIdentitySchema>;

/** Persist the endpoint identity without URL credentials or query-string secrets. */
function publicEndpoint(baseUrl: string): string {
  if (baseUrl.length === 0) return "";
  const endpoint = new URL(baseUrl);
  const queryHash = endpoint.search.length === 0 ? "" : createHash("sha256").update(endpoint.search).digest("hex");
  endpoint.username = "";
  endpoint.password = "";
  endpoint.search = "";
  endpoint.hash = "";
  return `${endpoint.toString()}${queryHash.length === 0 ? "" : `?query-sha256=${queryHash}`}`;
}

/**
 * Whether vectors built under two identities can be compared: the same model at the same dimensions.
 * The model name is compared without its organisation prefix or case, as SiliconFlow serves
 * "Qwen/Qwen3-Embedding-8B" that a local vLLM may call "qwen3-embedding-8b". The rest of an identity
 * (endpoint, request format and batching, input truncation, query instruction, image coverage) is
 * recorded but changes no stored vector's space; a document-side field that becomes configurable
 * (documentInstruction is fixed today) belongs here.
 */
export function sameVectorSpace(a: EmbeddingIdentity, b: EmbeddingIdentity): boolean {
  return modelKey(a.model) === modelKey(b.model) && a.dimensions === b.dimensions;
}

function modelKey(model: string): string {
  return (model.split("/").at(-1) ?? model).trim().toLowerCase();
}

export function embeddingIdentityFingerprint(identity: EmbeddingIdentity): string {
  return createHash("sha256")
    .update(JSON.stringify(embeddingIdentitySchema.parse(identity)))
    .digest("hex");
}

/** This endpoint emits repeated 0..7 indices for larger batches; each request must stay within eight inputs. */
export function embeddingRequestBatchLimit(config: EmbeddingConfig): number | null {
  if (config.provider === "vllm") return 1;
  return config.provider === "siliconflow" && config.model === "Qwen/Qwen3-VL-Embedding-8B" ? 8 : null;
}

/** Update protocol/chunking versions whenever their implementations change. */
export function createEmbeddingIdentity(config: EmbeddingConfig, skipImages: boolean): EmbeddingIdentity {
  return embeddingIdentitySchema.parse({
    version: 1,
    provider: config.provider,
    baseUrl: publicEndpoint(config.baseUrl),
    model: config.model,
    dimensions: config.dimensions,
    maxInputChars: config.maxInputChars,
    inputFormat: config.provider === "vllm" ? "messages-user-content-text-v1" : "input-string-array-validated-index-v2",
    requestBatchLimit: embeddingRequestBatchLimit(config),
    visualCoverage:
      config.provider !== "vllm" ? "provider-unsupported" : skipImages ? "excluded" : "requested-with-text-fallback-v1",
    requestDimensions: config.provider !== "vllm",
    queryInstruction: embeddingQueryInstruction(config),
    documentInstruction: "none",
    documentChunking: "intl-en-sentence-academic-merge-v1",
    clientNormalization: "none",
    serverInference: "unspecified",
    storagePrecision: "float32",
  });
}
