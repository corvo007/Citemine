/**
 * Model capability lookup powered by OpenRouter's /api/v1/models endpoint.
 *
 * Loading strategy (first hit wins):
 * 1. ${DATA_DIR}/model_capabilities.json — user-writable cache, refreshed in
 *    background from OpenRouter at startup
 * 2. resources/model_capabilities.json — bundled snapshot, ships with the
 *    code so first launch / offline operation has a usable model registry
 * 3. Hardcoded FALLBACK below — last-resort safety net for models the project
 *    actively uses
 */

import { z } from "zod";
import { http } from "@/Lib/HttpClient";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_DIR } from "@/DB/Client";
import { log } from "@/Lib/Logger";

const CACHE_PATH = join(DATA_DIR, "model_capabilities.json");
// Resolve bundle relative to this module, not process.cwd() — the daemon
// spawns with arbitrary cwd and packaging will move the binary out of repo root.
const BUNDLE_PATH = fileURLToPath(new URL("../../resources/model_capabilities.json", import.meta.url));
const REMOTE_URL = "https://openrouter.ai/api/v1/models";

const openRouterModelSchema = z.object({
  id: z.string(),
  context_length: z.number(),
  top_provider: z.object({ max_completion_tokens: z.number().nullable().optional() }).optional(),
  pricing: z.object({ prompt: z.string().optional(), completion: z.string().optional() }).optional(),
});

const modelCapabilitiesSchema = z.object({
  contextWindow: z.number(),
  maxOutputTokens: z.number(),
  inputCostPer1k: z.number(),
  outputCostPer1k: z.number(),
  provider: z.string(),
});
export type ModelCapabilities = z.infer<typeof modelCapabilitiesSchema>;

// ── Hardcoded fallback for common models ────────────────────

const FALLBACK: Record<string, ModelCapabilities> = {
  // OpenAI / proxies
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
  // StepFun (project default planner)
  "step-3.5-flash": {
    contextWindow: 262_144,
    maxOutputTokens: 262_144,
    inputCostPer1k: 0.0001,
    outputCostPer1k: 0.0003,
    provider: "stepfun",
  },
  "step-2-mini": {
    contextWindow: 32_768,
    maxOutputTokens: 8_192,
    inputCostPer1k: 0.0001,
    outputCostPer1k: 0.0002,
    provider: "stepfun",
  },
  // DeepSeek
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
  // Qwen
  "qwen-max": {
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    inputCostPer1k: 0.0016,
    outputCostPer1k: 0.0064,
    provider: "qwen",
  },
  // Google Gemini
  "gemini-2.5-pro-preview": {
    contextWindow: 1_000_000,
    maxOutputTokens: 65_536,
    inputCostPer1k: 0.00125,
    outputCostPer1k: 0.01,
    provider: "google",
  },
  "gemini-3-pro-preview": {
    contextWindow: 1_000_000,
    maxOutputTokens: 65_536,
    inputCostPer1k: 0.0015,
    outputCostPer1k: 0.012,
    provider: "google",
  },
  "gemini-3.1-pro-preview": {
    contextWindow: 1_000_000,
    maxOutputTokens: 65_536,
    inputCostPer1k: 0.0015,
    outputCostPer1k: 0.012,
    provider: "google",
  },
  "gemini-3-flash-preview": {
    contextWindow: 1_000_000,
    maxOutputTokens: 32_768,
    inputCostPer1k: 0.000075,
    outputCostPer1k: 0.0003,
    provider: "google",
  },
  "gemini-3.1-flash-lite-preview": {
    contextWindow: 1_000_000,
    maxOutputTokens: 8_192,
    inputCostPer1k: 0.0000375,
    outputCostPer1k: 0.00015,
    provider: "google",
  },
  // Anthropic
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

/** Load synchronously, preferring DATA_DIR cache → bundled snapshot → FALLBACK */
function ensureLoaded(): Map<string, ModelCapabilities> {
  if (cache != null) return cache;

  let bundleCorrupt = false;
  for (const path of [CACHE_PATH, BUNDLE_PATH]) {
    if (!existsSync(path)) continue;
    try {
      const raw = JSON.parse(readFileSync(path, "utf-8")) as { data?: unknown[] };
      if (Array.isArray(raw.data)) {
        cache = buildIndex(raw.data);
        log.info({ module: "ModelCapabilities" }, `Loaded ${cache.size} models from ${path}`);
        return cache;
      }
      log.warn({ module: "ModelCapabilities" }, `${path} has no .data array — skipping`);
      if (path === BUNDLE_PATH) bundleCorrupt = true;
    } catch (err) {
      log.warn({ module: "ModelCapabilities" }, `Failed to parse ${path}: ${err instanceof Error ? err.message : err}`);
      if (path === BUNDLE_PATH) bundleCorrupt = true;
    }
  }

  cache = new Map(Object.entries(FALLBACK));
  const reason = bundleCorrupt ? "bundle unreadable" : "no cache or bundle present";
  log.warn({ module: "ModelCapabilities" }, `Using hardcoded fallback (${cache.size} models) — ${reason}`);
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
      mkdirSync(dirname(CACHE_PATH), { recursive: true });
      writeFileSync(CACHE_PATH, text, "utf-8");
      cache = newIndex;
      log.info({ module: "ModelCapabilities" }, `Updated ${CACHE_PATH} (${newIndex.size} models from OpenRouter)`);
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

    const caps = modelCapabilitiesSchema.parse({
      contextWindow: m.context_length,
      maxOutputTokens: m.top_provider?.max_completion_tokens ?? 4096,
      inputCostPer1k: parseFloat(m.pricing?.prompt ?? "0") * 1000,
      outputCostPer1k: parseFloat(m.pricing?.completion ?? "0") * 1000,
      provider: m.id.split("/")[0] ?? "",
    });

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
