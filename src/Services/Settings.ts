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
  llmProviderConfigSchema,
  pruneRoleAssignments,
} from "@/Types/Settings";
import type { DeepResearchConfig } from "@/Types/DeepResearch";
import { DEFAULT_STORED_SETTINGS } from "@/Lib/DefaultSettings";
import { invalidateProviders } from "@/Services/ProviderInstances";
import { BadRequestError, NotFoundError, ConflictError, InternalError } from "@/Lib/Errors/ApiError";
import { presetNameSchema } from "@/Types/Preset";
import { setContactEmail, setGlobalHttpProxy } from "@/Lib/HttpClient";
import { setGlobalFetchProxy } from "@/Lib/GlobalFetchProxy";
import { extractProxyPassword } from "@/Lib/Proxy";
import { restartLocalModelDownload } from "@/Lib/LocalModels/Download";
import { log } from "@/Lib/Logger";
import { track } from "@/Lib/Telemetry/Telemetry";
import { zoteroConfigSchema } from "@/Types/Zotero";
import {
  type SearchProviderConfig,
  downloadProviderSchema,
  fullTextProviderSchema,
  ocrProviderSchema,
  pdfSourceProviderSchema,
  searchProviderSchema,
} from "@/Types/ProviderSettings";
import { flaggedFields, keepSecrets, missingRequired, providerSchema } from "@/Lib/ProviderRouting/ProviderFields";
import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync, renameSync } from "node:fs";
import { join } from "node:path";
import { eq, and, sql } from "drizzle-orm";
import { getEmbeddingCompatibility, hasIndexedText } from "@/Services/Ingestion/EmbeddingProvenance";

const PRESET_DIR = join(DATA_DIR, "presets");

// ─── Core CRUD ───

export function getSettings(): RuntimeSettings {
  const stored = storedSettingsSchema.parse(readRawSettings());
  pruneStaleRoleAssignments(stored);
  const llm = resolveAllRoles(stored.llmRoleAssignments, stored.llmProviders);
  return { ...stored, llm };
}

/** The user's OpenAlex key, or "" for keyless requests on the shared per-IP budget. */
export function openAlexApiKey(): string {
  return searchProviderConfig("openalex")?.apiKey ?? "";
}

/** A search source's settings entry, typed by its name, for code that uses that source's own API (S2 recommendations, OpenAlex keys). */
export function searchProviderConfig<P extends SearchProviderConfig["provider"]>(
  name: P,
  providers: SearchProviderConfig[] = getSettings().onlineSearch.searchProviders,
): Extract<SearchProviderConfig, { provider: P }> | undefined {
  return providers.find((p): p is Extract<SearchProviderConfig, { provider: P }> => p.provider === name);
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
    stored: storedSettingsSchema.parse(JSON.parse(row.payload)),
    version: row.version,
  };
}

function replaceSettings(validated: StoredSettings, expectedVersion?: number): StoredSettings {
  const before = readRawSettings();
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

  trackSettingsChange(before, validated, needsReindex);
  return validated;
}

/**
 * `settings_changed`: each changed setting by its path with its old and new value (`llmProviders.0.apiHost:
 * a → b`). A credential field shows only that it changed; the values never leave.
 */
function trackSettingsChange(before: unknown, after: StoredSettings, needsReindex: boolean): void {
  const changes: string[] = [];
  const walk = (a: unknown, b: unknown, path: string) => {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    const objA = a != null && typeof a === "object" ? Object.entries(a) : null;
    const objB = b != null && typeof b === "object" ? Object.entries(b) : null;
    // An added or removed provider is compared field by field too: as one value, its key would be sent
    // whole, and a removed key is no longer among the configured values the scrubber replaces.
    if (objA != null || objB != null) {
      const mapA = new Map(objA ?? []);
      const mapB = new Map(objB ?? []);
      const keys = new Set([...mapA.keys(), ...mapB.keys()]);
      for (const key of keys) walk(mapA.get(key), mapB.get(key), path.length > 0 ? `${path}.${key}` : key);
      return;
    }
    const field = path.slice(path.lastIndexOf(".") + 1);
    changes.push(
      CREDENTIAL_FIELD.test(field) || path === "network.proxy.url"
        ? `${path}: <credential ${a == null || a === "" ? "set" : b == null || b === "" ? "cleared" : "changed"}>`
        : `${path}: ${JSON.stringify(a) ?? "∅"} → ${JSON.stringify(b) ?? "∅"}`,
    );
  };
  walk(before, after, "");
  if (changes.length === 0) return;
  track("settings_changed", {
    count: changes.length,
    sections: [...new Set(changes.map((c) => c.slice(0, c.search(/[.:]/))))],
    changes: changes.slice(0, 100),
    needs_reindex: needsReindex,
  });
}

/** The fields provider schemas mark secret (`.meta({ secret })`) plus the Zotero and easyScholar keys. */
const CREDENTIAL_FIELD = /^(?:apiKey|token|insttoken|proxyUrl|bbtToken|secretKey|password|authToken)$/i;

/**
 * Auto-disable providers missing required credentials. Mutates `settings` in place.
 * Called only at the boundary where external data lands in DB (resetSettings, applyPreset).
 * In-flight DB-edited settings are trusted; only external snapshots get this pass.
 */
function disableMissingCredentials(rs: StoredSettings): void {
  const check = (config: { enabled: boolean }, name: string, schema: z.ZodObject | null): void => {
    const missing = schema != null ? missingRequired(schema, config) : [];
    if (missing.length > 0 && config.enabled) {
      config.enabled = false;
      log.warn({ module: "Config" }, `${name} disabled — missing: ${missing.join(", ")}`);
    }
  };
  const os = rs.onlineSearch;
  for (const p of rs.llmProviders) check(p, p.type, llmProviderConfigSchema);
  for (const p of rs.ocr.providers) check(p, p.provider, providerSchema(ocrProviderSchema, p.provider));
  for (const p of os.searchProviders) check(p, p.provider, providerSchema(searchProviderSchema, p.provider));
  for (const p of os.pdfSourceProviders) check(p, p.provider, providerSchema(pdfSourceProviderSchema, p.provider));
  for (const p of os.fullTextProviders) check(p, p.provider, providerSchema(fullTextProviderSchema, p.provider));
  for (const p of os.downloadProviders) check(p, p.provider, providerSchema(downloadProviderSchema, p.provider));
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
  setContactEmail(result.contactEmail);
  applyGlobalProxy(result.network.proxy);
  return result;
}

// ─── Startup environment ───

const STARTUP_ENV_NAMES = ["CITEMINE_ZOTERO_URL", "CITEMINE_BBT_TOKEN"] as const;
type StartupEnvName = (typeof STARTUP_ENV_NAMES)[number];
const appliedEnvSchema = z.partialRecord(z.enum(STARTUP_ENV_NAMES), z.string());

/**
 * Seed settings from deployment env vars (Docker `.env`) without making env a second source of
 * truth. A variable is written into the settings only when its value differs from the one seen at
 * the previous start, so edits in Settings → Zotero survive restarts until the env value itself
 * changes. Empty or blank = unset; an unset variable is forgotten, so setting it again re-applies.
 * Values are remembered as SHA-256 to keep the token out of a second column.
 * Returns the variables that were applied.
 */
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
  // Construct and activate proxy clients BEFORE persisting to SQLite so an invalid proxy can never poison startup.
  try {
    setGlobalHttpProxy(next.network.proxy);
    setGlobalFetchProxy(next.network.proxy);
  } catch (err) {
    setGlobalHttpProxy(current.network.proxy);
    setGlobalFetchProxy(current.network.proxy);
    throw err;
  }
  replaceSettings(next, version);
  restartLocalModelDownload();
  return body;
}

export function saveZotero(body: ZoteroConfig): ZoteroConfig {
  const { stored: current, version } = getStoredWithVersion();
  replaceSettings(storedSettingsSchema.parse({ ...current, zotero: body }), version);
  return body;
}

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
  const { stored: current, version } = getStoredWithVersion();
  const withIds = ensureIds(body);
  // Deleting a provider (or a model) must not leave a role pointing at nothing.
  const knownModelIds = new Set(withIds.flatMap((provider) => provider.models.map((model) => model.id)));
  const llmRoleAssignments = pruneRoleAssignments(current.llmRoleAssignments, knownModelIds);
  replaceSettings(storedSettingsSchema.parse({ ...current, llmProviders: withIds, llmRoleAssignments }), version);
  invalidateProviders();
  return withIds;
}

export function saveLlm(body: LlmRoleAssignments): LlmRoleAssignments {
  const { stored: current, version } = getStoredWithVersion();
  replaceSettings(storedSettingsSchema.parse({ ...current, llmRoleAssignments: body }), version);
  invalidateProviders();
  return body;
}

export function saveEmbedding(body: EmbeddingConfig): EmbeddingConfig {
  const { stored: current, version } = getStoredWithVersion();
  replaceSettings(storedSettingsSchema.parse({ ...current, embedding: body }), version);
  invalidateProviders();
  return body;
}

export function saveReranker(body: RerankerConfig): RerankerConfig {
  const { stored: current, version } = getStoredWithVersion();
  replaceSettings(storedSettingsSchema.parse({ ...current, reranker: body }), version);
  invalidateProviders();
  return body;
}

export function saveSearch(body: SearchBody): SearchBody {
  const { stored: current, version } = getStoredWithVersion();
  // Contact email and journal quality are top-level settings shown in this section; the rest is onlineSearch.
  const { contactEmail, journalQuality, ...online } = body;
  const patch = Object.fromEntries(Object.entries(online).filter(([_, v]) => v != null));
  replaceSettings(
    storedSettingsSchema.parse({
      ...current,
      onlineSearch: { ...current.onlineSearch, ...patch },
      ...(contactEmail != null && { contactEmail }),
      ...(journalQuality != null && { journalQuality }),
    }),
    version,
  );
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
  replaceSettings(
    storedSettingsSchema.parse({
      ...current,
      ocr: body.ocr,
      retrieval: { ...current.retrieval, minArticleWords: body.minArticleWords, skipImages: body.skipImages },
    }),
    version,
  );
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
  return storedSettingsSchema.parse(JSON.parse(readFileSync(path, "utf-8")));
}

function copyCredentials(current: StoredSettings, target: StoredSettings): StoredSettings {
  const updated = structuredClone(target);
  const currentProviderByKey = new Map(current.llmProviders.map((p) => [p.id || `${p.name}:${p.apiHost}`, p]));
  updated.llmProviders = updated.llmProviders.map((provider) => {
    const currentProvider = currentProviderByKey.get(provider.id || `${provider.name}:${provider.apiHost}`);
    return currentProvider != null ? { ...provider, apiKey: currentProvider.apiKey } : provider;
  });

  updated.embedding.apiKey = current.embedding.apiKey;
  updated.reranker.apiKey = current.reranker.apiKey;
  updated.zotero.bbtToken = current.zotero.bbtToken;

  // Each provider's credentials are the fields its schema marks secret (Lib/ProviderRouting/ProviderFields.ts).
  const os = updated.onlineSearch;
  const was = current.onlineSearch;
  updated.ocr.providers = updated.ocr.providers.map((p) =>
    keepSecrets(
      ocrProviderSchema,
      p,
      current.ocr.providers.find((c) => c.provider === p.provider),
    ),
  );
  os.searchProviders = os.searchProviders.map((p) =>
    keepSecrets(
      searchProviderSchema,
      p,
      was.searchProviders.find((c) => c.provider === p.provider),
    ),
  );
  os.pdfSourceProviders = os.pdfSourceProviders.map((p) =>
    keepSecrets(
      pdfSourceProviderSchema,
      p,
      was.pdfSourceProviders.find((c) => c.provider === p.provider),
    ),
  );
  os.fullTextProviders = os.fullTextProviders.map((p) =>
    keepSecrets(
      fullTextProviderSchema,
      p,
      was.fullTextProviders.find((c) => c.provider === p.provider),
    ),
  );

  const presetEasyScholar = updated.journalQuality.easyScholar ?? { enabled: false, secretKey: "" };
  updated.journalQuality.easyScholar = {
    ...presetEasyScholar,
    secretKey: current.journalQuality.easyScholar?.secretKey ?? presetEasyScholar.secretKey,
  };
  return storedSettingsSchema.parse(updated);
}

/** The values of the fields a provider's schema marks secret. */
function providerSecrets(
  union: Parameters<typeof providerSchema>[0],
  configs: ReadonlyArray<{ provider: string }>,
): string[] {
  return configs.flatMap((config) => {
    const schema = providerSchema(union, config.provider);
    if (schema == null) return [];
    const secret = new Set(flaggedFields(schema, "secret"));
    return Object.entries(config).flatMap(([name, value]) =>
      secret.has(name) && typeof value === "string" ? [value] : [],
    );
  });
}

/**
 * Every credential configured on this machine, for diagnostics to redact by value: the settings
 * fields copyCredentials carries over (keep the two in step) and the credential environment variables.
 */
export function configuredSecrets(): string[] {
  const { stored } = getStoredWithVersion();
  const os = stored.onlineSearch;
  return [
    ...stored.llmProviders.map((p) => p.apiKey),
    stored.embedding.apiKey,
    stored.reranker.apiKey,
    stored.zotero.bbtToken,
    extractProxyPassword(stored.network.proxy.url),
    stored.journalQuality.easyScholar?.secretKey ?? "",
    ...providerSecrets(ocrProviderSchema, stored.ocr.providers),
    ...providerSecrets(searchProviderSchema, os.searchProviders),
    ...providerSecrets(pdfSourceProviderSchema, os.pdfSourceProviders),
    ...providerSecrets(downloadProviderSchema, os.downloadProviders),
    ...providerSecrets(fullTextProviderSchema, os.fullTextProviders),
    ...["CITEMINE_AUTH_TOKEN", "CITEMINE_API_KEY", "CITEMINE_BBT_TOKEN", "CITEMINE_OPENFDA_API_KEY"].map(
      (name) => process.env[name] ?? "",
    ),
  ].filter((value) => value.length > 0);
}

/** Apply preset = replace ENTIRE settings with the preset snapshot. */
export function applyPreset(data: StoredSettings, opts?: { keepCredentials?: boolean }): StoredSettings {
  const { stored: current, version } = getStoredWithVersion();
  const validated =
    opts?.keepCredentials === true
      ? copyCredentials(current, storedSettingsSchema.parse(data))
      : storedSettingsSchema.parse(data);
  disableMissingCredentials(validated);
  const updated = replaceSettings(validated, version);
  invalidateProviders();
  setContactEmail(updated.contactEmail);
  applyGlobalProxy(updated.network.proxy);
  return updated;
}

export function savePreset(name: string, data: StoredSettings): void {
  const path = presetPath(name);
  mkdirSync(PRESET_DIR, { recursive: true });
  // Atomic write: writeFileSync isn't atomic — a crash mid-write leaves the
  // preset half-written. Stage to .tmp, then rename (atomic on POSIX/NTFS).
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(storedSettingsSchema.parse(data), null, 2), "utf-8");
  renameSync(tmp, path);
}

export function deletePreset(name: string): void {
  const path = presetPath(name);
  if (!existsSync(path)) throw new NotFoundError(`Preset not found: ${name}`);
  unlinkSync(path);
}
