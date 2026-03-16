import { db } from "@/DB/Client";
import { settings, presets } from "@/DB/Schema";
import { runtimeSettingsSchema, presetDataSchema, type RuntimeSettings, type PresetData } from "@/Types/Settings";
import { extractProviders, type ProviderConfig } from "@/Lib/ProviderConfig";
import { reResolveLlmRoles, applyPresetToSettings } from "@/Lib/PresetLoader";
import { eq, and, sql } from "drizzle-orm";

// ─── Core CRUD ───

export function getSettings(): RuntimeSettings {
  const row = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (row == null) throw new Error("Settings not initialized — run seed first");
  return runtimeSettingsSchema.parse(JSON.parse(row.payload));
}

export function getSettingsWithVersion(): { settings: RuntimeSettings; version: number } {
  const row = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (row == null) throw new Error("Settings not initialized — run seed first");
  return {
    settings: runtimeSettingsSchema.parse(JSON.parse(row.payload)),
    version: row.version,
  };
}

export function replaceSettings(validated: RuntimeSettings, expectedVersion?: number): RuntimeSettings {
  const current = getSettingsWithVersion();
  const embeddingChanged =
    current.settings.embedding.baseUrl !== validated.embedding.baseUrl ||
    current.settings.embedding.model !== validated.embedding.model;

  if (expectedVersion != null) {
    const result = db
      .update(settings)
      .set({
        payload: JSON.stringify(validated),
        version: sql`version + 1`,
        reindexRequired: embeddingChanged ? 1 : 0,
        updatedAt: new Date().toISOString(),
      })
      .where(and(eq(settings.id, 1), eq(settings.version, expectedVersion)))
      .run();
    if (result.changes === 0) throw new ConcurrentModificationError();
  } else {
    db.update(settings)
      .set({
        payload: JSON.stringify(validated),
        version: sql`version + 1`,
        reindexRequired: embeddingChanged ? 1 : 0,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(settings.id, 1))
      .run();
  }

  return validated;
}

// ─── Provider operations ───

export function getProviders(): ProviderConfig {
  return extractProviders(getSettings());
}

export function saveProviders(body: ProviderConfig): ProviderConfig {
  const { settings: current, version } = getSettingsWithVersion();

  const llm = reResolveLlmRoles(current, body.llmConnections, body.llmModels);

  const searchProviders = current.onlineSearch.searchProviders.map((sp) => {
    const cfg = body.search[sp.provider];
    if (cfg == null) return sp;
    const { provider: _p, enabled: _e, ...rest } = cfg as Record<string, unknown>;
    return { ...sp, ...rest };
  });
  const pdfSourceProviders = current.onlineSearch.pdfSourceProviders.map((ps) => {
    const cfg = body.pdfSources[ps.provider];
    if (cfg == null) return ps;
    const { provider: _p, enabled: _e, ...rest } = cfg as Record<string, unknown>;
    return { ...ps, ...rest };
  });

  const updated = replaceSettings(
    runtimeSettingsSchema.parse({
      ...current,
      llmConnections: body.llmConnections,
      llmModels: body.llmModels,
      llm,
      embedding: body.embedding,
      reranker: { ...current.reranker, ...body.reranker },
      ocr: { ...current.ocr, providers: body.ocr },
      onlineSearch: { ...current.onlineSearch, searchProviders, pdfSourceProviders },
    }),
    version,
  );
  return extractProviders(updated);
}

// ─── Global operations ───

export interface GlobalsConfig {
  retrieval: RuntimeSettings["retrieval"];
  journalQuality: RuntimeSettings["journalQuality"];
  ocr: { ocrMode: RuntimeSettings["ocr"]["ocrMode"] };
}

export function getGlobals(): GlobalsConfig {
  const s = getSettings();
  return { retrieval: s.retrieval, journalQuality: s.journalQuality, ocr: { ocrMode: s.ocr.ocrMode } };
}

export function saveGlobals(body: GlobalsConfig): GlobalsConfig {
  const { settings: current, version } = getSettingsWithVersion();
  const updated = replaceSettings(
    runtimeSettingsSchema.parse({
      ...current,
      retrieval: body.retrieval,
      journalQuality: body.journalQuality,
      ocr: { ...current.ocr, ocrMode: body.ocr.ocrMode },
    }),
    version,
  );
  return {
    retrieval: updated.retrieval,
    journalQuality: updated.journalQuality,
    ocr: { ocrMode: updated.ocr.ocrMode },
  };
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
  return replaceSettings(applyPresetToSettings(data, current), version);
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

// ─── Errors ───

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

export class ConcurrentModificationError extends Error {
  constructor() {
    super("Settings were modified concurrently — retry");
    this.name = "ConcurrentModificationError";
  }
}

/** @deprecated Kept for init scripts */
export function updateSettings(patch: Record<string, unknown>): RuntimeSettings {
  const current = getSettings();
  const merged = deepMerge(current as Record<string, unknown>, patch);
  return replaceSettings(runtimeSettingsSchema.parse(merged));
}

function deepMerge(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = { ...target };
  for (const key of Object.keys(source)) {
    const t = target[key];
    const s = source[key];
    if (isPlainObject(t) && isPlainObject(s)) result[key] = deepMerge(t, s);
    else result[key] = s;
  }
  return result;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}
