import { db, DATA_DIR } from "@/DB/Client";
import { settings } from "@/DB/Schema";
import {
  runtimeSettingsSchema,
  type RuntimeSettings,
  type LlmProvider,
  type LlmProviderConfig,
  type LlmRoles,
  type EmbeddingConfig,
  type RerankerConfig,
  type SearchBody,
  type RetrievalBody,
  type OcrConfig,
  requiredCredentials,
} from "@/Types/Settings";
import type { DeepResearchConfig } from "@/Types/DeepResearch";
import { DEFAULT_RUNTIME_SETTINGS } from "@/Lib/DefaultSettings";
import { invalidateProviders } from "@/Services/ProviderInstances";
import { NotFoundError, ConflictError, InternalError } from "@/Lib/ApiError";
import { setContactEmail } from "@/Lib/HttpClient";
import { log } from "@/Lib/Logger";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync, renameSync } from "node:fs";
import { join } from "node:path";
import { eq, and, sql } from "drizzle-orm";

const PRESET_DIR = join(DATA_DIR, "presets");

// ─── Core CRUD ───

export function getSettings(): RuntimeSettings {
  const row = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (row == null) throw new InternalError("Settings not initialized — run seed first");
  return runtimeSettingsSchema.parse(JSON.parse(row.payload));
}

/** Check if embedding model was changed and corpus needs re-indexing. */
export function isReindexRequired(): boolean {
  const row = db.select({ r: settings.reindexRequired }).from(settings).where(eq(settings.id, 1)).get();
  return row?.r === 1;
}

/**
 * Clear the reindex flag and record the model used for embedding.
 * Call after re-indexing completes, or on first DB seed.
 */
export function clearReindexFlag(model?: string, dimensions?: number): void {
  const update: Record<string, unknown> = { reindexRequired: 0 };
  if (model != null) update.embeddedWithModel = model;
  if (dimensions != null) update.embeddedWithDimensions = dimensions;
  db.update(settings).set(update).where(eq(settings.id, 1)).run();
}

function getSettingsWithVersion(): { settings: RuntimeSettings; version: number } {
  const row = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (row == null) throw new InternalError("Settings not initialized — run seed first");
  return {
    settings: runtimeSettingsSchema.parse(JSON.parse(row.payload)),
    version: row.version,
  };
}

function replaceSettings(validated: RuntimeSettings, expectedVersion?: number): RuntimeSettings {
  const current = getSettingsWithVersion();

  // Compare new embedding config against what's ACTUALLY in LanceDB (embeddedWith),
  // not against previous settings. This correctly handles A→B→A (switch back = no reindex).
  const row = db
    .select({
      embeddedWithModel: settings.embeddedWithModel,
      embeddedWithDimensions: settings.embeddedWithDimensions,
    })
    .from(settings)
    .where(eq(settings.id, 1))
    .get();

  // If embeddedWith is not recorded yet (first run / pre-migration), fall back to current settings
  const actualModel = row?.embeddedWithModel ?? current.settings.embedding.model;
  const actualDims = row?.embeddedWithDimensions ?? current.settings.embedding.dimensions;

  const needsReindex = validated.embedding.model !== actualModel || validated.embedding.dimensions !== actualDims;

  if (expectedVersion != null) {
    const result = db
      .update(settings)
      .set({
        payload: JSON.stringify(validated),
        version: sql`version + 1`,
        reindexRequired: needsReindex ? 1 : 0,
        updatedAt: new Date().toISOString(),
      })
      .where(and(eq(settings.id, 1), eq(settings.version, expectedVersion)))
      .run();
    if (result.changes === 0) {
      throw new ConflictError("Settings were modified concurrently — retry");
    }
  } else {
    db.update(settings)
      .set({
        payload: JSON.stringify(validated),
        version: sql`version + 1`,
        reindexRequired: needsReindex ? 1 : 0,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(settings.id, 1))
      .run();
  }

  return validated;
}

/**
 * Auto-disable providers missing required credentials. Mutates `settings` in place.
 * Called only at the boundary where external data lands in DB (resetSettings, applyPreset).
 * In-flight DB-edited settings are trusted; only external snapshots get this pass.
 */
function disableMissingCredentials(rs: RuntimeSettings): void {
  const checkAndDisable = (p: { enabled?: boolean; [key: string]: unknown }, providerKey: string): void => {
    const fields = requiredCredentials[providerKey];
    if (fields == null || fields.length === 0) return;
    const missing = fields.filter((f) => {
      const v = p[f];
      return v == null || (typeof v === "string" && v.length === 0);
    });
    if (missing.length > 0 && p.enabled !== false) {
      p.enabled = false;
      log.warn({ module: "Config" }, `${providerKey} disabled — missing: ${missing.join(", ")}`);
    }
  };

  // LLM providers: discriminator field is `type`, not `provider`
  for (const p of rs.llmProviders) checkAndDisable(p, p.type);
  for (const p of rs.ocr.providers) checkAndDisable(p, p.provider);
  for (const p of rs.onlineSearch.searchProviders) checkAndDisable(p, p.provider);
  for (const p of rs.onlineSearch.pdfSourceProviders) checkAndDisable(p, p.provider);
  for (const p of rs.onlineSearch.fullTextProviders) checkAndDisable(p, p.provider);
  for (const p of rs.onlineSearch.downloadProviders) checkAndDisable(p, p.provider);
}

/** Reset settings to DEFAULT_RUNTIME_SETTINGS. Preserves papers, queries, libraries. */
export function resetSettings(): RuntimeSettings {
  const fresh = runtimeSettingsSchema.parse(DEFAULT_RUNTIME_SETTINGS);
  disableMissingCredentials(fresh);
  const result = replaceSettings(fresh);
  invalidateProviders();
  setContactEmail(result.contactEmail);
  return result;
}

// ─── LLM role re-resolution (used after provider list changes) ───

function reResolveLlmRoles(current: RuntimeSettings, newProviders: LlmProviderConfig[]): LlmRoles {
  const reResolveOne = (curRole: LlmProvider): LlmProvider => {
    for (const prov of newProviders) {
      if (prov.type !== curRole.provider) continue;
      const model = prov.models.find((m) => m.model === curRole.model);
      if (model != null) {
        return {
          provider: prov.type,
          baseUrl: prov.apiHost,
          apiKey: prov.apiKey,
          model: model.model,
          baseModel: model.baseModel,
          maxTokens: model.maxTokens,
          temperature: model.temperature,
        };
      }
    }
    log.warn(
      { module: "Config" },
      `Model ${curRole.model} (${curRole.provider}) not found in updated providers — keeping stale config`,
    );
    return curRole;
  };

  return {
    planner: reResolveOne(current.llm.planner),
    answer: reResolveOne(current.llm.answer),
    summarizer: reResolveOne(current.llm.summarizer),
    deepResearch: {
      coordinator: reResolveOne(current.llm.deepResearch.coordinator),
      researcher: reResolveOne(current.llm.deepResearch.researcher),
      evaluator: reResolveOne(current.llm.deepResearch.evaluator),
      writer: reResolveOne(current.llm.deepResearch.writer),
    },
  };
}

// ─── Per-page save functions ───

/** Generate IDs for new providers/models that don't have one */
function ensureIds(providers: LlmProviderConfig[]): LlmProviderConfig[] {
  return providers.map((p) => ({
    ...p,
    id: p.id || `prov_${randomUUID().slice(0, 8)}`,
    models: p.models.map((m) => ({
      ...m,
      id: m.id || `model_${randomUUID().slice(0, 8)}`,
    })),
  }));
}

export function saveLlmProviders(body: LlmProviderConfig[]): LlmProviderConfig[] {
  const { settings: current, version } = getSettingsWithVersion();
  const withIds = ensureIds(body);
  const llm = reResolveLlmRoles(current, withIds);
  replaceSettings(runtimeSettingsSchema.parse({ ...current, llmProviders: withIds, llm }), version);
  invalidateProviders();
  return withIds;
}

export function saveLlm(body: LlmRoles): LlmRoles {
  const { settings: current, version } = getSettingsWithVersion();
  replaceSettings(runtimeSettingsSchema.parse({ ...current, llm: body }), version);
  invalidateProviders();
  return body;
}

export function saveEmbedding(body: EmbeddingConfig): EmbeddingConfig {
  const { settings: current, version } = getSettingsWithVersion();
  replaceSettings(runtimeSettingsSchema.parse({ ...current, embedding: body }), version);
  invalidateProviders();
  return body;
}

export function saveReranker(body: RerankerConfig): RerankerConfig {
  const { settings: current, version } = getSettingsWithVersion();
  replaceSettings(runtimeSettingsSchema.parse({ ...current, reranker: body }), version);
  invalidateProviders();
  return body;
}

export function saveSearch(body: SearchBody): SearchBody {
  const { settings: current, version } = getSettingsWithVersion();
  replaceSettings(
    runtimeSettingsSchema.parse({
      ...current,
      onlineSearch: {
        ...current.onlineSearch,
        searchProviders: body.searchProviders,
        pdfSourceProviders: body.pdfSourceProviders,
        downloadProviders: body.downloadProviders,
        fullTextProviders: body.fullTextProviders,
        fullText: body.fullText,
        ...(body.maxResults != null && { maxResults: body.maxResults }),
        ...(body.overFetchMultiplier != null && { overFetchMultiplier: body.overFetchMultiplier }),
        ...(body.targetIngested != null && { targetIngested: body.targetIngested }),
        ...(body.initialConcurrency != null && { initialConcurrency: body.initialConcurrency }),
        ...(body.maxConcurrency != null && { maxConcurrency: body.maxConcurrency }),
        ...(body.stallThresholdMs != null && { stallThresholdMs: body.stallThresholdMs }),
        ...(body.topCandidates != null && { topCandidates: body.topCandidates }),
      },
    }),
    version,
  );
  return body;
}

export function saveRetrieval(body: RetrievalBody): RetrievalBody {
  const { settings: current, version } = getSettingsWithVersion();
  replaceSettings(
    runtimeSettingsSchema.parse({
      ...current,
      retrieval: body.retrieval,
      journalQuality: body.journalQuality,
      ...(body.contactEmail != null && { contactEmail: body.contactEmail }),
    }),
    version,
  );
  if (body.contactEmail != null) setContactEmail(body.contactEmail);
  return body;
}

export function saveOcr(body: OcrConfig): OcrConfig {
  const { settings: current, version } = getSettingsWithVersion();
  replaceSettings(runtimeSettingsSchema.parse({ ...current, ocr: body }), version);
  return body;
}

export function saveDeepResearch(body: DeepResearchConfig): DeepResearchConfig {
  const { settings: current, version } = getSettingsWithVersion();
  replaceSettings(runtimeSettingsSchema.parse({ ...current, deepResearch: body }), version);
  return body;
}

// ─── Preset operations (file-based at ${DATA_DIR}/presets/<name>.json) ───

function presetPath(name: string): string {
  if (!/^[A-Za-z0-9_.\-]+$/.test(name)) {
    throw new InternalError(`Invalid preset name: ${name} (allowed: alphanumeric, _ . -)`);
  }
  return join(PRESET_DIR, `${name}.json`);
}

export function listPresets(): string[] {
  if (!existsSync(PRESET_DIR)) return [];
  return readdirSync(PRESET_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -5))
    .sort();
}

export function getPreset(name: string): RuntimeSettings {
  const path = presetPath(name);
  if (!existsSync(path)) throw new NotFoundError(`Preset not found: ${name}`);
  return runtimeSettingsSchema.parse(JSON.parse(readFileSync(path, "utf-8")));
}

/** Apply preset = replace ENTIRE RuntimeSettings with the preset snapshot. */
export function applyPreset(data: RuntimeSettings): RuntimeSettings {
  const { version } = getSettingsWithVersion();
  const validated = runtimeSettingsSchema.parse(data);
  disableMissingCredentials(validated);
  const updated = replaceSettings(validated, version);
  invalidateProviders();
  setContactEmail(updated.contactEmail);
  return updated;
}

export function savePreset(name: string, data: RuntimeSettings): void {
  const path = presetPath(name);
  mkdirSync(PRESET_DIR, { recursive: true });
  // Atomic write: writeFileSync isn't atomic — a crash mid-write leaves the
  // preset half-written. Stage to .tmp, then rename (atomic on POSIX/NTFS).
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(runtimeSettingsSchema.parse(data), null, 2), "utf-8");
  renameSync(tmp, path);
}

export function deletePreset(name: string): void {
  const path = presetPath(name);
  if (!existsSync(path)) throw new NotFoundError(`Preset not found: ${name}`);
  unlinkSync(path);
}
