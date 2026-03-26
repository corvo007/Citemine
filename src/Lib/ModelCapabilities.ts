/**
 * Model capability lookup powered by LiteLLM's model_prices_and_context_window.json.
 *
 * Lazy-loads on first use: fetch from GitHub → memory cache.
 * Fallback to hardcoded defaults if fetch fails.
 */

import { z } from "zod";

const LITELLM_URL = "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";

const modelEntrySchema = z.object({
  max_input_tokens: z.number().optional(),
  max_output_tokens: z.number().optional(),
  input_cost_per_token: z.number().optional(),
  output_cost_per_token: z.number().optional(),
  litellm_provider: z.string().optional(),
  mode: z.string().optional(),
});

export interface ModelCapabilities {
  contextWindow: number;
  maxOutputTokens: number;
  inputCostPer1k: number;
  outputCostPer1k: number;
  provider: string;
}

// ── Hardcoded fallback for common models ────────────────────

const FALLBACK: Record<string, ModelCapabilities> = {
  "gemini-2.5-pro-preview": {
    contextWindow: 1_000_000,
    maxOutputTokens: 65_536,
    inputCostPer1k: 0.00125,
    outputCostPer1k: 0.01,
    provider: "google",
  },
  "gemini-2.5-flash-preview": {
    contextWindow: 1_000_000,
    maxOutputTokens: 65_536,
    inputCostPer1k: 0.00015,
    outputCostPer1k: 0.0006,
    provider: "google",
  },
  "gemini-2.0-flash": {
    contextWindow: 1_000_000,
    maxOutputTokens: 8_192,
    inputCostPer1k: 0.000075,
    outputCostPer1k: 0.0003,
    provider: "google",
  },
  "claude-sonnet-4-20250514": {
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    inputCostPer1k: 0.003,
    outputCostPer1k: 0.015,
    provider: "anthropic",
  },
  "claude-opus-4-20250514": {
    contextWindow: 200_000,
    maxOutputTokens: 32_000,
    inputCostPer1k: 0.015,
    outputCostPer1k: 0.075,
    provider: "anthropic",
  },
  "gpt-4o": {
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
    inputCostPer1k: 0.0025,
    outputCostPer1k: 0.01,
    provider: "openai",
  },
  "gpt-4o-mini": {
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
    inputCostPer1k: 0.00015,
    outputCostPer1k: 0.0006,
    provider: "openai",
  },
};

// ── In-memory cache ─────────────────────────────────────────

let cache: Map<string, ModelCapabilities> | null = null;
let fetchAttempted = false;

/**
 * Get model capabilities by name. Tries baseModel first, falls back to model.
 *
 * Lookup order:
 * 1. Exact match in litellm data (e.g. "gemini-2.5-pro-preview")
 * 2. With provider prefix (e.g. "google/gemini-2.5-pro-preview")
 * 3. Hardcoded fallback
 * 4. null (unknown model)
 */
export async function getModelCapabilities(model: string, baseModel?: string): Promise<ModelCapabilities | null> {
  const data = await ensureLoaded();
  // Try baseModel first (the real underlying model), then model (the request name)
  const candidates = baseModel != null ? [baseModel, model] : [model];
  for (const name of candidates) {
    const found = data.get(name);
    if (found != null) return found;
  }
  return null;
}

/** Convenience: get just the context window size */
export async function getContextWindow(model: string, baseModel?: string): Promise<number | null> {
  const caps = await getModelCapabilities(model, baseModel);
  return caps?.contextWindow ?? null;
}

// ── Loading ─────────────────────────────────────────────────

async function ensureLoaded(): Promise<Map<string, ModelCapabilities>> {
  if (cache != null) return cache;

  if (!fetchAttempted) {
    fetchAttempted = true;
    try {
      const resp = await fetch(LITELLM_URL, { signal: AbortSignal.timeout(10_000) });
      if (resp.ok) {
        const raw = (await resp.json()) as Record<string, unknown>;
        cache = buildIndex(raw);
        console.log(`[ModelCapabilities] Loaded ${cache.size} models from LiteLLM`);
        return cache;
      }
    } catch (err) {
      console.warn(
        `[ModelCapabilities] Fetch failed, using hardcoded fallback: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  // Fallback
  cache = new Map(Object.entries(FALLBACK));
  return cache;
}

/** Build lookup index: strip provider prefixes so "gemini-2.5-pro" matches "google/gemini-2.5-pro" */
function buildIndex(raw: Record<string, unknown>): Map<string, ModelCapabilities> {
  const index = new Map<string, ModelCapabilities>();

  for (const [key, value] of Object.entries(raw)) {
    if (value == null || typeof value !== "object") continue;
    const parsed = modelEntrySchema.safeParse(value);
    if (!parsed.success) continue;
    const entry = parsed.data;
    if (entry.max_input_tokens == null) continue; // skip entries without context window

    const caps: ModelCapabilities = {
      contextWindow: entry.max_input_tokens,
      maxOutputTokens: entry.max_output_tokens ?? 4096,
      inputCostPer1k: (entry.input_cost_per_token ?? 0) * 1000,
      outputCostPer1k: (entry.output_cost_per_token ?? 0) * 1000,
      provider: entry.litellm_provider ?? "",
    };

    // Index under full key
    index.set(key, caps);

    // Also index under stripped name (remove provider/ prefix)
    const stripped = key.replace(/^[^/]+\//, "");
    if (stripped !== key && !index.has(stripped)) {
      index.set(stripped, caps);
    }
  }

  // Merge hardcoded fallback for models not in litellm
  for (const [key, caps] of Object.entries(FALLBACK)) {
    if (!index.has(key)) index.set(key, caps);
  }

  return index;
}

/** Force reload (e.g. after settings change) */
export function invalidateModelCapabilities(): void {
  cache = null;
  fetchAttempted = false;
}
