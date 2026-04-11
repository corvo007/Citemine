import { db } from "@/DB/Client";
import { settings, presets } from "@/DB/Schema";
import {
  runtimeSettingsSchema,
  presetDataSchema,
  type RuntimeSettings,
  type PresetData,
  type LlmProviderConfig,
  type EmbeddingConfig,
  type RerankerConfig,
  type SearchBody,
  type RetrievalBody,
  type OcrConfig,
} from "@/Types/Settings";
import { reResolveLlmRoles, applyPresetToSettings, loadAndMergePreset } from "@/Lib/PresetLoader";
import { invalidateProviders } from "@/Services/ProviderInstances";
import { NotFoundError, ConflictError, InternalError } from "@/Lib/ApiError";
import { randomUUID } from "node:crypto";
import { eq, and, sql } from "drizzle-orm";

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

/** Clear the reindex flag (call after re-indexing completes). */
export function clearReindexFlag(): void {
  db.update(settings).set({ reindexRequired: 0 }).where(eq(settings.id, 1)).run();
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
  // Only model + dimensions matter — same model on different hosts produces identical vectors
  const embeddingChanged =
    current.settings.embedding.model !== validated.embedding.model ||
    current.settings.embedding.dimensions !== validated.embedding.dimensions;

  // Preserve existing reindex flag — only set to 1 on embedding change, never clear it
  // (clearing is done explicitly via clearReindexFlag() after re-indexing completes)
  const prevReindex =
    db.select({ r: settings.reindexRequired }).from(settings).where(eq(settings.id, 1)).get()?.r === 1;
  const nextReindex = prevReindex || embeddingChanged ? 1 : 0;

  if (expectedVersion != null) {
    const result = db
      .update(settings)
      .set({
        payload: JSON.stringify(validated),
        version: sql`version + 1`,
        reindexRequired: nextReindex,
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
        reindexRequired: nextReindex,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(settings.id, 1))
      .run();
  }

  return validated;
}

/** Reset settings to fresh "balanced" preset from disk. Preserves papers, queries, libraries. */
export function resetSettings(): RuntimeSettings {
  const preset = loadAndMergePreset("balanced");
  return replaceSettings(preset);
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
    }),
    version,
  );
  return body;
}

export function saveOcr(body: OcrConfig): OcrConfig {
  const { settings: current, version } = getSettingsWithVersion();
  replaceSettings(runtimeSettingsSchema.parse({ ...current, ocr: body }), version);
  return body;
}

// ─── Preset operations ───

export { type PresetData } from "@/Types/Settings";

export function listPresets(): string[] {
  return db
    .select({ name: presets.name })
    .from(presets)
    .all()
    .map((r) => r.name);
}

export function getPreset(name: string): PresetData {
  const row = db.select().from(presets).where(eq(presets.name, name)).get();
  if (row == null) throw new NotFoundError(`Preset not found: ${name}`);
  return presetDataSchema.parse(JSON.parse(row.payload));
}

export function applyPreset(data: PresetData): RuntimeSettings {
  const { settings: current, version } = getSettingsWithVersion();
  const updated = replaceSettings(applyPresetToSettings(data, current), version);
  invalidateProviders();
  return updated;
}

export function savePreset(name: string, data: PresetData): void {
  db.insert(presets)
    .values({ name, payload: JSON.stringify(data) })
    .onConflictDoUpdate({
      target: presets.name,
      set: { payload: JSON.stringify(data), updatedAt: new Date().toISOString() },
    })
    .run();
}

export function deletePreset(name: string): void {
  const deleted = db.delete(presets).where(eq(presets.name, name)).run();
  if (deleted.changes === 0) throw new NotFoundError(`Preset not found: ${name}`);
}
