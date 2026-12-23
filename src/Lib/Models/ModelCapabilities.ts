/**
 * Model capability lookup powered by OpenRouter's /api/v1/models endpoint.
 *
 * Loading strategy (first hit wins):
 * 1. ${DATA_DIR}/model_capabilities.json — user-writable cache, refreshed in
 *    background from OpenRouter at startup and daily while the daemon runs
 * 2. resources/model_capabilities.json — bundled snapshot, ships with the
 *    code so first launch / offline operation has a usable model registry
 *
 * If neither file exists or is parseable, the cache is empty and callers
 * get null — they must handle it gracefully (warn + skip dependent behavior).
 */

import { z } from "zod";
import { http } from "@/Lib/HttpClient";
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { log } from "@/Lib/Logger";
import { resolveDataDir, resolveResource } from "@/Lib/Paths";

const CACHE_PATH = join(resolveDataDir(), "model_capabilities.json");
// Resolve bundle relative to this module, not process.cwd() — the daemon
// spawns with arbitrary cwd and packaging will move the binary out of repo root.
const BUNDLE_PATH = resolveResource("model_capabilities.json");
const REMOTE_URL = "https://openrouter.ai/api/v1/models";
export const MODEL_CAPABILITIES_REFRESH_MS = 24 * 60 * 60 * 1000;

const openRouterModelSchema = z.object({
  id: z.string(),
  context_length: z.number(),
  top_provider: z.object({ max_completion_tokens: z.number().int().positive().nullish() }).nullish(),
  pricing: z.object({ prompt: z.string().optional(), completion: z.string().optional() }).optional(),
});

const modelCapabilitiesSchema = z.object({
  contextWindow: z.number(),
  maxOutputTokens: z.number().int().positive().nullable(),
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
  // Native Claude IDs use 5-5 where OpenRouter uses 5.5 (both legacy and family-first names).
  const normalizeClaude = (slug: string) => slug.replace(/^(claude-(?:[a-z]+-)?\d+)-(\d{1,2})(?=-|$)/, "$1.$2");
  const claudeName = normalizeClaude(bare);
  // Anthropic Models API returns dated snapshot IDs (e.g. "claude-sonnet-4-5-20250929");
  // try exact matches first, then fall back to the undated slug.
  const undated = bare.replace(/-\d{8}$/, "");
  const undatedCandidates = undated !== bare ? [undated, normalizeClaude(undated)] : [];
  return [...(MODEL_ALIASES[name] ?? []), name, bare, claudeName, ...undatedCandidates];
}

// ── In-memory cache ─────────────────────────────────────────

let cache: Map<string, ModelCapabilities> | null = null;
let refreshedAt = 0;
let refreshInFlight = false;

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
        const loaded = buildIndex(raw.data);
        if (loaded.size > 0) {
          cache = loaded;
          if (path === CACHE_PATH) refreshedAt = statSync(path).mtimeMs;
          log.info({ module: "ModelCapabilities" }, `Loaded ${cache.size} models from ${path}`);
          return cache;
        }
      }
      log.warn({ module: "ModelCapabilities" }, `${path} has no usable model data — skipping`);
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
 * Call at startup and periodically (fire-and-forget). A fresh disk cache skips the request.
 */
export async function refreshModelCapabilities(): Promise<void> {
  ensureLoaded();
  const age = Date.now() - refreshedAt;
  if (refreshInFlight || (refreshedAt > 0 && age >= 0 && age < MODEL_CAPABILITIES_REFRESH_MS)) return;
  refreshInFlight = true;
  try {
    const resp = await http.fetch(REMOTE_URL, { timeout: 15_000 });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const text = await resp.text();
    const json = capabilityFileSchema.parse(JSON.parse(text));
    if (json.data == null) throw new Error("Model list has no data array");
    const newIndex = buildIndex(json.data);

    if (newIndex.size > 50) {
      mkdirSync(dirname(CACHE_PATH), { recursive: true });
      const pendingPath = `${CACHE_PATH}.tmp`;
      writeFileSync(pendingPath, text, "utf-8");
      renameSync(pendingPath, CACHE_PATH);
      cache = newIndex;
      refreshedAt = Date.now();
      log.info({ module: "ModelCapabilities" }, `Updated ${CACHE_PATH} (${newIndex.size} models from OpenRouter)`);
    } else throw new Error(`Model list has too few usable entries (${newIndex.size})`);
  } catch (err) {
    const detail =
      err instanceof Error
        ? err.cause instanceof Error
          ? `${err.message} (${err.cause.message})`
          : err.message
        : String(err);
    log.warn({ module: "ModelCapabilities" }, `OpenRouter refresh failed: ${detail}`);
  } finally {
    refreshInFlight = false;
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
      maxOutputTokens: m.top_provider?.max_completion_tokens ?? null,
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
  refreshedAt = 0;
}
