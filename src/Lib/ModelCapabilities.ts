/**
 * Model capability lookup powered by OpenRouter's /api/v1/models endpoint.
 *
 * Loading strategy:
 * 1. Startup: load from local file (presets/model_capabilities.json)
 * 2. Background: fetch latest from OpenRouter, overwrite local file if newer
 * 3. Fallback: hardcoded defaults for common models
 */

import { z } from "zod";
import { http } from "@/Lib/HttpClient";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { log } from "@/Lib/Logger";

const LOCAL_PATH = "presets/model_capabilities.json";
const REMOTE_URL = "https://openrouter.ai/api/v1/models";

const openRouterModelSchema = z.object({
  id: z.string(),
  context_length: z.number(),
  top_provider: z.object({ max_completion_tokens: z.number().nullable().optional() }).optional(),
  pricing: z.object({ prompt: z.string().optional(), completion: z.string().optional() }).optional(),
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
  "gpt-5.4": {
    contextWindow: 1_050_000,
    maxOutputTokens: 128_000,
    inputCostPer1k: 0.00275,
    outputCostPer1k: 0.011,
    provider: "openai",
  },
  "gpt-4o": {
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
    inputCostPer1k: 0.0025,
    outputCostPer1k: 0.01,
    provider: "openai",
  },
  "step-3.5-flash": {
    contextWindow: 262_144,
    maxOutputTokens: 262_144,
    inputCostPer1k: 0.0001,
    outputCostPer1k: 0.0003,
    provider: "stepfun",
  },
  "deepseek-chat": {
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    inputCostPer1k: 0.00014,
    outputCostPer1k: 0.00028,
    provider: "deepseek",
  },
  "deepseek-reasoner": {
    contextWindow: 131_072,
    maxOutputTokens: 16_384,
    inputCostPer1k: 0.00055,
    outputCostPer1k: 0.00219,
    provider: "deepseek",
  },
  "qwen-max": {
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    inputCostPer1k: 0.0016,
    outputCostPer1k: 0.0064,
    provider: "qwen",
  },
  "gemini-2.5-pro-preview": {
    contextWindow: 1_000_000,
    maxOutputTokens: 65_536,
    inputCostPer1k: 0.00125,
    outputCostPer1k: 0.01,
    provider: "google",
  },
  "claude-sonnet-4-20250514": {
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    inputCostPer1k: 0.003,
    outputCostPer1k: 0.015,
    provider: "anthropic",
  },
};

// ── In-memory cache ─────────────────────────────────────────

let cache: Map<string, ModelCapabilities> | null = null;

/**
 * Get model capabilities by name. Tries baseModel first, falls back to model.
 */
export async function getModelCapabilities(model: string, baseModel?: string): Promise<ModelCapabilities | null> {
  const data = ensureLoaded();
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

/** Load from local file synchronously (fast, no network) */
function ensureLoaded(): Map<string, ModelCapabilities> {
  if (cache != null) return cache;

  if (existsSync(LOCAL_PATH)) {
    try {
      const raw = JSON.parse(readFileSync(LOCAL_PATH, "utf-8")) as { data?: unknown[] };
      if (Array.isArray(raw.data)) {
        cache = buildIndex(raw.data);
        log.info({ module: "ModelCapabilities" }, `Loaded ${cache.size} models from ${LOCAL_PATH}`);
        return cache;
      }
    } catch (err) {
      log.warn(
        { module: "ModelCapabilities" },
        `Failed to parse ${LOCAL_PATH}: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  cache = new Map(Object.entries(FALLBACK));
  log.warn({ module: "ModelCapabilities" }, `Using hardcoded fallback (${cache.size} models)`);
  return cache;
}

/**
 * Fetch latest model data from OpenRouter, save to local file, and update cache.
 * Call at startup (fire-and-forget). Does not block the server.
 */
export async function refreshModelCapabilities(): Promise<void> {
  try {
    const resp = await http.fetch(REMOTE_URL, { timeout: 15_000 });
    if (!resp.ok) return;
    const text = await resp.text();
    const json = JSON.parse(text) as { data?: unknown[] };
    if (!Array.isArray(json.data)) return;
    const newIndex = buildIndex(json.data);

    if (newIndex.size > 50) {
      writeFileSync(LOCAL_PATH, text, "utf-8");
      cache = newIndex;
      log.info({ module: "ModelCapabilities" }, `Updated ${LOCAL_PATH} (${newIndex.size} models from OpenRouter)`);
    }
  } catch (err) {
    log.warn({ module: "ModelCapabilities" }, `OpenRouter refresh failed: ${err instanceof Error ? err.message : err}`);
  }
}

/** Build lookup index from OpenRouter model array */
function buildIndex(data: unknown[]): Map<string, ModelCapabilities> {
  const index = new Map<string, ModelCapabilities>();

  for (const item of data) {
    const parsed = openRouterModelSchema.safeParse(item);
    if (!parsed.success) continue;
    const m = parsed.data;
    if (m.context_length <= 0) continue;

    const caps: ModelCapabilities = {
      contextWindow: m.context_length,
      maxOutputTokens: m.top_provider?.max_completion_tokens ?? 4096,
      inputCostPer1k: parseFloat(m.pricing?.prompt ?? "0") * 1000,
      outputCostPer1k: parseFloat(m.pricing?.completion ?? "0") * 1000,
      provider: m.id.split("/")[0] ?? "",
    };

    index.set(m.id, caps);
    const stripped = m.id.replace(/^[^/]+\//, "");
    if (stripped !== m.id && !index.has(stripped)) {
      index.set(stripped, caps);
    }
  }

  for (const [key, caps] of Object.entries(FALLBACK)) {
    if (!index.has(key)) index.set(key, caps);
  }

  return index;
}

/** Force reload from local file */
export function invalidateModelCapabilities(): void {
  cache = null;
}
