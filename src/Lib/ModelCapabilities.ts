/**
 * Model capability lookup powered by OpenRouter's /api/v1/models endpoint.
 *
 * Loading strategy (first hit wins):
 * 1. ${DATA_DIR}/model_capabilities.json — user-writable cache, refreshed in
 *    background from OpenRouter at startup
 * 2. resources/model_capabilities.json — bundled snapshot, ships with the
 *    code so first launch / offline operation has a usable model registry
 *
 * If neither file exists or is parseable, the cache is empty and callers
 * get null — they must handle it gracefully (warn + skip dependent behavior).
 */

import { z } from "zod";
import { http } from "@/Lib/HttpClient";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DATA_DIR } from "@/DB/Client";
import { log } from "@/Lib/Logger";
import { resolveResource } from "@/Lib/Paths";

const CACHE_PATH = join(DATA_DIR, "model_capabilities.json");
// Resolve bundle relative to this module, not process.cwd() — the daemon
// spawns with arbitrary cwd and packaging will move the binary out of repo root.
const BUNDLE_PATH = resolveResource("model_capabilities.json");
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

// ── Alias table: direct-API model names → OpenRouter stripped names ──
// OpenRouter registers models as "provider/model-name", stripped to "model-name".
// Direct-API users use different names for the same model (e.g. deepseek-flash vs
// deepseek-flash-latest). An alias wins over a direct match: OpenRouter's own
// "deepseek-chat" is the retired V3, not what the DeepSeek API serves under that name.
// Targets are tried in order; "-latest" slugs exist only in the refreshed cache, so a
// dated slug present in the bundled snapshot follows as fallback.
const DEEPSEEK_FLASH = ["deepseek-flash-latest", "deepseek-v4-flash"];
const MODEL_ALIASES: Record<string, string[]> = {
  // DeepSeek API (2026-10): deepseek-flash and deepseek-v4-pro; the legacy
  // deepseek-chat / deepseek-reasoner names still route to the flash model.
  "deepseek-flash": DEEPSEEK_FLASH,
  "deepseek-chat": DEEPSEEK_FLASH,
  "deepseek-reasoner": DEEPSEEK_FLASH,
};

/** Hosted names carry vendor prefixes ("Pro/deepseek-ai/DeepSeek-V4.1-Flash"); keys are bare lowercase slugs. */
function lookupNames(name: string): string[] {
  const bare = name.split("/").pop()?.toLowerCase() ?? name;
  return [...(MODEL_ALIASES[name] ?? []), name, bare];
}

// ── In-memory cache ─────────────────────────────────────────

let cache: Map<string, ModelCapabilities> | null = null;

/**
 * Get model capabilities by name. Tries baseModel first, falls back to model; each name
 * resolves via MODEL_ALIASES first, then as written, then as a bare lowercase slug.
 */
export async function getModelCapabilities(model: string, baseModel?: string): Promise<ModelCapabilities | null> {
  const data = ensureLoaded();
  const candidates = baseModel != null ? [baseModel, model] : [model];
  for (const name of candidates) {
    const found = lookupNames(name)
      .map((key) => data.get(key))
      .find((caps) => caps != null);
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

/** Load synchronously, preferring the DATA_DIR cache over the bundled snapshot; empty when neither is readable. */
const capabilityFileSchema = z.object({ data: z.array(z.unknown()).optional() }).passthrough();

function ensureLoaded(): Map<string, ModelCapabilities> {
  if (cache != null) return cache;

  let bundleCorrupt = false;
  for (const path of [CACHE_PATH, BUNDLE_PATH]) {
    if (!existsSync(path)) continue;
    try {
      const raw = capabilityFileSchema.parse(JSON.parse(readFileSync(path, "utf-8")));
      if (raw.data != null) {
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

  cache = new Map();
  const reason = bundleCorrupt ? "bundle unreadable" : "no cache or bundle present";
  log.warn(
    { module: "ModelCapabilities" },
    `No model capability data available — ${reason}. Token budget and cost estimation disabled.`,
  );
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
    const json = capabilityFileSchema.parse(JSON.parse(text));
    if (json.data == null) return;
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

  return index;
}

/** Force reload from local file */
export function invalidateModelCapabilities(): void {
  cache = null;
}
