import { db, DATA_DIR } from "@/DB/Client";
import { settings } from "@/DB/Schema";
import {
  storedSettingsSchema,
  resolveAllRoles,
  findModelEntry,
  type StoredSettings,
  type RuntimeSettings,
  type LlmProviderConfig,
  type LlmRoleAssignments,
  type EmbeddingConfig,
  type RerankerConfig,
  type SearchBody,
  type NetworkBody,
  type NetworkProxyConfig,
  type RetrievalBody,
  type IngestionBody,
  type ZoteroConfig,
  pruneRoleAssignments,
} from "@/Types/Settings";
import type { DeepResearchConfig } from "@/Types/DeepResearch";
import { DEFAULT_STORED_SETTINGS } from "@/Lib/DefaultSettings";
import { invalidateProviders } from "@/Services/ProviderInstances";
import { resetHealth } from "@/Lib/Errors/ServiceHealth";
import { invalidateScrubCache } from "@/Lib/Telemetry/Scrub";
import { BadRequestError, NotFoundError, ConflictError, InternalError } from "@/Lib/Errors/ApiError";
import { presetNameSchema } from "@/Types/Preset";
import { setContactEmail, setGlobalHttpProxy } from "@/Lib/HttpClient";
import { setGlobalFetchProxy } from "@/Lib/GlobalFetchProxy";
import { restartLocalModelDownload } from "@/Lib/LocalModels/Download";
import { log } from "@/Lib/Logger";
import { zoteroConfigSchema } from "@/Types/Zotero";
import {
  type BuiltinSearchProviderConfig,
  type SearchProviderConfig,
  getLiveDatabaseUnion,
  getLiveDownloadUnion,
  getLiveFullTextUnion,
  getLiveOcrUnion,
  getLivePdfSourceUnion,
  getLiveSearchUnion,
} from "@/Types/ProviderSettings";
import {
  buildPurgedPluginSettings,
  copyCredentials,
  disableMissingCredentials,
  extractConfiguredSecretsFromRaw,
  reconcileFullSnapshotWithCurrent,
  reconcileProviders,
  reconcileReferenceProviders,
  sanitizeStoredSettingsForRead,
} from "@/Services/PluginSettingsReconcile";
import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync, renameSync } from "node:fs";
import { join } from "node:path";
import { eq, and, sql } from "drizzle-orm";
import { getEmbeddingCompatibility, hasIndexedText } from "@/Services/Ingestion/EmbeddingProvenance";

const PRESET_DIR = join(DATA_DIR, "presets");

// ─── Core CRUD ───

export function getSettings(): RuntimeSettings {
  const stored = storedSettingsSchema.parse(sanitizeStoredSettingsForRead(readRawSettings()));
  pruneStaleRoleAssignments(stored);
  const llm = resolveAllRoles(stored.llmRoleAssignments, stored.llmProviders);
  return { ...stored, llm };
}

/** The user's OpenAlex key, or "" for keyless requests on the shared per-IP budget. */
export function openAlexApiKey(): string {
  return searchProviderConfig("openalex")?.apiKey ?? "";
}

/** A search source's settings entry, typed by its name, for code that uses that source's own API (S2 recommendations, OpenAlex keys). */
export function searchProviderConfig<P extends BuiltinSearchProviderConfig["provider"]>(
  name: P,
  providers: SearchProviderConfig[] = getSettings().onlineSearch.searchProviders,
): Extract<BuiltinSearchProviderConfig, { provider: P }> | undefined {
  return providers.find((p): p is Extract<BuiltinSearchProviderConfig, { provider: P }> => p.provider === name);
}

function readRawSettings(): unknown {
  const row = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (row == null) throw new InternalError("Settings not initialized — run seed first");
  return JSON.parse(row.payload);
}

function pruneStaleRoleAssignments(stored: StoredSettings): void {
  const roleNames = ["planner", "answer", "judge", "summarizer"] as const;
  const drRoleNames = ["coordinator", "researcher", "evaluator", "writer"] as const;
  let pruned = false;
  for (const role of roleNames) {
    const id = stored.llmRoleAssignments[role];
    if (id.length === 0) continue;
    try {
      findModelEntry(stored.llmProviders, id);
    } catch {
      log.warn({ module: "Config" }, `Role "${role}" references unknown model ID "${id}" — cleared`);
      stored.llmRoleAssignments[role] = "";
      pruned = true;
    }
  }
  for (const role of drRoleNames) {
    const id = stored.llmRoleAssignments.deepResearch[role];
    if (id.length === 0) continue;
    try {
      findModelEntry(stored.llmProviders, id);
    } catch {
      log.warn({ module: "Config" }, `Role "dr:${role}" references unknown model ID "${id}" — cleared`);
      stored.llmRoleAssignments.deepResearch[role] = "";
      pruned = true;
    }
  }
  if (pruned) {
    db.update(settings)
      .set({ payload: JSON.stringify(stored), version: sql`version + 1`, updatedAt: new Date().toISOString() })
      .where(eq(settings.id, 1))
      .run();
  }
}

/** An index with no recorded embedding identity counts as needing a reindex; an empty corpus never does. */
export function isReindexRequired(): boolean {
  if (!hasIndexedText()) return false;
  const row = db.select({ r: settings.reindexRequired }).from(settings).where(eq(settings.id, 1)).get();
  const current = getSettings();
  return row?.r === 1 || !getEmbeddingCompatibility(current.embedding, current.retrieval.skipImages).compatible;
}

function getStoredWithVersion(): { stored: StoredSettings; version: number } {
  const row = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (row == null) throw new InternalError("Settings not initialized — run seed first");
  return {
    stored: storedSettingsSchema.parse(sanitizeStoredSettingsForRead(JSON.parse(row.payload))),
    version: row.version,
  };
}

function replaceSettings(validated: StoredSettings, expectedVersion?: number): StoredSettings {
  const needsReindex =
    hasIndexedText() && !getEmbeddingCompatibility(validated.embedding, validated.retrieval.skipImages).compatible;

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

  invalidateScrubCache();
  return validated;
}

/** Reset settings to factory defaults (including credentials). Preserves papers, queries, libraries.
 * Credentials are intentionally cleared — user can `preset save` before reset to backup.
 * CITEMINE_API_KEY and the applyStartupEnv variables re-inject on next daemon startup. See architecture lesson #49. */
export function resetSettings(): StoredSettings {
  const fresh = storedSettingsSchema.parse(DEFAULT_STORED_SETTINGS);
  disableMissingCredentials(fresh);
  const result = db.transaction(() => {
    const reset = replaceSettings(fresh);
    db.update(settings).set({ appliedEnv: null }).where(eq(settings.id, 1)).run();
    return reset;
  });
  invalidateProviders();
  resetHealth();
  setContactEmail(result.contactEmail);
  applyGlobalProxy(result.network.proxy);
  return result;
}

// ─── Startup environment ───

const STARTUP_ENV_NAMES = ["CITEMINE_ZOTERO_URL", "CITEMINE_BBT_TOKEN"] as const;
type StartupEnvName = (typeof STARTUP_ENV_NAMES)[number];
const appliedEnvSchema = z.partialRecord(z.enum(STARTUP_ENV_NAMES), z.string());

export function applyStartupEnv(env: NodeJS.ProcessEnv): StartupEnvName[] {
  const row = db.select({ appliedEnv: settings.appliedEnv }).from(settings).where(eq(settings.id, 1)).get();
  if (row == null) throw new InternalError("Settings not initialized — run seed first");
  const previous = appliedEnvSchema.parse(row.appliedEnv == null ? {} : JSON.parse(row.appliedEnv));
  const values: Partial<Record<StartupEnvName, string>> = {};
  const seen: Partial<Record<StartupEnvName, string>> = {};
  for (const name of STARTUP_ENV_NAMES) {
    const value = env[name]?.trim();
    if (value == null || value.length === 0) continue;
    values[name] = value;
    seen[name] = createHash("sha256").update(value).digest("hex");
  }
  if (STARTUP_ENV_NAMES.every((name) => seen[name] === previous[name])) return [];
  const changed = STARTUP_ENV_NAMES.filter((name) => seen[name] != null && seen[name] !== previous[name]);
  db.transaction(() => {
    if (changed.length > 0) {
      const { stored, version } = getStoredWithVersion();
      const zotero = zoteroConfigSchema.safeParse({
        ...stored.zotero,
        ...(changed.includes("CITEMINE_ZOTERO_URL") ? { baseUrl: values.CITEMINE_ZOTERO_URL } : {}),
        ...(changed.includes("CITEMINE_BBT_TOKEN") ? { bbtToken: values.CITEMINE_BBT_TOKEN } : {}),
      });
      if (!zotero.success) throw new Error(`Invalid ${changed.join(" / ")}:\n${z.prettifyError(zotero.error)}`);
      replaceSettings(storedSettingsSchema.parse({ ...stored, zotero: zotero.data }), version);
    }
    db.update(settings)
      .set({ appliedEnv: JSON.stringify(seen) })
      .where(eq(settings.id, 1))
      .run();
  });
  return changed;
}

// ─── Per-page save functions ───

export function applyGlobalProxy(proxy: NetworkProxyConfig): void {
  setGlobalHttpProxy(proxy);
  setGlobalFetchProxy(proxy);
  restartLocalModelDownload();
}

export function saveNetwork(body: NetworkBody): NetworkBody {
  const { stored: current, version } = getStoredWithVersion();
  const next = storedSettingsSchema.parse({ ...current, network: body });
  try {
    setGlobalHttpProxy(next.network.proxy);
    setGlobalFetchProxy(next.network.proxy);
  } catch (err) {
    setGlobalHttpProxy(current.network.proxy);
    setGlobalFetchProxy(current.network.proxy);
    throw err;
  }
  replaceSettings(next, version);
  resetHealth();
  restartLocalModelDownload();
  return body;
}

export function saveZotero(body: ZoteroConfig): ZoteroConfig {
  const { stored: current, version } = getStoredWithVersion();
  replaceSettings(storedSettingsSchema.parse({ ...current, zotero: body }), version);
  return body;
}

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
  const { stored: current, version } = getStoredWithVersion();
  const withIds = ensureIds(body);
  const knownModelIds = new Set(withIds.flatMap((provider) => provider.models.map((model) => model.id)));
  const llmRoleAssignments = pruneRoleAssignments(current.llmRoleAssignments, knownModelIds);
  replaceSettings(storedSettingsSchema.parse({ ...current, llmProviders: withIds, llmRoleAssignments }), version);
  invalidateProviders();
  resetHealth();
  return withIds;
}

export function saveLlm(body: LlmRoleAssignments): LlmRoleAssignments {
  const { stored: current, version } = getStoredWithVersion();
  replaceSettings(storedSettingsSchema.parse({ ...current, llmRoleAssignments: body }), version);
  invalidateProviders();
  resetHealth();
  return body;
}

export function saveEmbedding(body: EmbeddingConfig): EmbeddingConfig {
  const { stored: current, version } = getStoredWithVersion();
  replaceSettings(storedSettingsSchema.parse({ ...current, embedding: body }), version);
  invalidateProviders();
  resetHealth();
  return body;
}

export function saveReranker(body: RerankerConfig): RerankerConfig {
  const { stored: current, version } = getStoredWithVersion();
  replaceSettings(storedSettingsSchema.parse({ ...current, reranker: body }), version);
  invalidateProviders();
  resetHealth();
  return body;
}

export function saveSearch(body: SearchBody): SearchBody {
  const { stored: current, version } = getStoredWithVersion();
  const secretMap: Record<string, string[]> = { ...(current.pluginSecretFields ?? {}) };
  const { contactEmail, journalQuality, ...online } = body;
  const reconciledSearch = reconcileProviders(
    online.searchProviders,
    current.onlineSearch.searchProviders,
    getLiveSearchUnion(),
    secretMap,
    "search",
  );
  const reconciledPdfSource = reconcileProviders(
    online.pdfSourceProviders,
    current.onlineSearch.pdfSourceProviders,
    getLivePdfSourceUnion(),
    secretMap,
    "PDF source",
  );
  const reconciledDownload = reconcileProviders(
    online.downloadProviders,
    current.onlineSearch.downloadProviders,
    getLiveDownloadUnion(),
    secretMap,
    "download",
  );
  const reconciledFullText = reconcileProviders(
    online.fullTextProviders,
    current.onlineSearch.fullTextProviders,
    getLiveFullTextUnion(),
    secretMap,
    "full-text",
  );
  const reconciledReference = reconcileReferenceProviders(
    online.referenceProviders,
    current.onlineSearch.referenceProviders,
  );
  const reconciledDatabase =
    online.databaseProviders != null
      ? reconcileProviders(
          online.databaseProviders,
          current.onlineSearch.databaseProviders,
          getLiveDatabaseUnion(),
          secretMap,
          "database",
        )
      : current.onlineSearch.databaseProviders;
  const patch = Object.fromEntries(Object.entries(online).filter(([_, v]) => v != null));
  const next = storedSettingsSchema.parse({
    ...current,
    onlineSearch: {
      ...current.onlineSearch,
      ...patch,
      searchProviders: reconciledSearch,
      pdfSourceProviders: reconciledPdfSource,
      downloadProviders: reconciledDownload,
      fullTextProviders: reconciledFullText,
      databaseProviders: reconciledDatabase,
      referenceProviders: reconciledReference,
    },
    pluginSecretFields: secretMap,
    ...(contactEmail != null && { contactEmail }),
    ...(journalQuality != null && { journalQuality }),
  });
  replaceSettings(next, version);
  if (contactEmail != null) setContactEmail(contactEmail);
  return body;
}

export function saveRetrieval(body: RetrievalBody): RetrievalBody {
  const { stored: current, version } = getStoredWithVersion();
  replaceSettings(
    storedSettingsSchema.parse({ ...current, retrieval: { ...current.retrieval, ...body.retrieval } }),
    version,
  );
  return body;
}

export function saveIngestion(body: IngestionBody): IngestionBody {
  const { stored: current, version } = getStoredWithVersion();
  const secretMap: Record<string, string[]> = { ...(current.pluginSecretFields ?? {}) };
  const reconciledOcr = reconcileProviders(
    body.ocr.providers,
    current.ocr.providers,
    getLiveOcrUnion(),
    secretMap,
    "OCR",
  );
  const next = storedSettingsSchema.parse({
    ...current,
    ocr: { ...body.ocr, providers: reconciledOcr },
    pluginSecretFields: secretMap,
    retrieval: { ...current.retrieval, minArticleWords: body.minArticleWords, skipImages: body.skipImages },
  });
  replaceSettings(next, version);
  return body;
}

export function saveDeepResearch(body: DeepResearchConfig): DeepResearchConfig {
  const { stored: current, version } = getStoredWithVersion();
  replaceSettings(storedSettingsSchema.parse({ ...current, deepResearch: body }), version);
  return body;
}

// ─── Preset operations (file-based at ${DATA_DIR}/presets/<name>.json) ───

function presetPath(name: string): string {
  if (!presetNameSchema.safeParse(name).success) {
    throw new BadRequestError(`Invalid preset name: ${name} (allowed: letters, digits, _ . -)`);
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

export function getPreset(name: string): StoredSettings {
  const path = presetPath(name);
  if (!existsSync(path)) throw new NotFoundError(`Preset not found: ${name}`);
  return storedSettingsSchema.parse(sanitizeStoredSettingsForRead(JSON.parse(readFileSync(path, "utf-8"))));
}

/**
 * Every credential configured on this machine, read directly from the raw SQLite JSON payload so
 * incompatible plugin schema upgrades can never degrade secret redaction.
 */
export function configuredSecrets(): string[] {
  return extractConfiguredSecretsFromRaw(readRawSettings());
}

/** Apply preset = replace ENTIRE settings with the preset snapshot. */
export function applyPreset(data: StoredSettings, opts?: { keepCredentials?: boolean }): StoredSettings {
  const { stored: current, version } = getStoredWithVersion();
  const parsedPreset = storedSettingsSchema.parse(sanitizeStoredSettingsForRead(data));
  const validated = opts?.keepCredentials === true ? copyCredentials(current, parsedPreset) : parsedPreset;
  disableMissingCredentials(validated);
  const updated = replaceSettings(validated, version);
  invalidateProviders();
  resetHealth();
  setContactEmail(updated.contactEmail);
  applyGlobalProxy(updated.network.proxy);
  return updated;
}

export function savePreset(name: string, data: StoredSettings): void {
  const path = presetPath(name);
  const { stored: current } = getStoredWithVersion();
  const reconciled = reconcileFullSnapshotWithCurrent(storedSettingsSchema.parse(data), current);
  mkdirSync(PRESET_DIR, { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(reconciled, null, 2), "utf-8");
  renameSync(tmp, path);
}

export function deletePreset(name: string): void {
  const path = presetPath(name);
  if (!existsSync(path)) throw new NotFoundError(`Preset not found: ${name}`);
  unlinkSync(path);
}

export function recordPluginSecretFields(secretFields: Readonly<Record<string, readonly string[]>>): void {
  const entries = Object.entries(secretFields).filter(([, keys]) => keys.length > 0);
  if (entries.length === 0) {
    invalidateScrubCache();
    return;
  }
  const { stored: current, version } = getStoredWithVersion();
  const nextMap: Record<string, string[]> = { ...(current.pluginSecretFields ?? {}) };
  let changed = false;
  for (const [provider, keys] of entries) {
    const sorted = [...new Set([...(nextMap[provider] ?? []), ...keys])].sort();
    const prev = nextMap[provider];
    if (prev == null || prev.length !== sorted.length || prev.some((k, idx) => k !== sorted[idx])) {
      nextMap[provider] = sorted;
      changed = true;
    }
  }
  if (changed) {
    replaceSettings(storedSettingsSchema.parse({ ...current, pluginSecretFields: nextMap }), version);
  } else {
    invalidateScrubCache();
  }
}

export function purgePluginProvidersFromSettings(providers: {
  ocr: readonly string[];
  search: readonly string[];
  download: readonly string[];
  pdfSource: readonly string[];
  fullText: readonly string[];
  reference: readonly string[];
  databases?: readonly string[];
}): void {
  const { stored: current, version } = getStoredWithVersion();
  const next = buildPurgedPluginSettings(current, providers);
  if (next != null) {
    replaceSettings(next, version);
  }
}
