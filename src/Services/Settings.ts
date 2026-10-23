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
  type RetrievalBody,
  type OcrConfig,
  requiredCredentials,
} from "@/Types/Settings";
import type { DeepResearchConfig } from "@/Types/DeepResearch";
import { DEFAULT_STORED_SETTINGS } from "@/Lib/DefaultSettings";
import { invalidateProviders } from "@/Services/ProviderInstances";
import { NotFoundError, ConflictError, InternalError } from "@/Lib/ApiError";
import { setContactEmail } from "@/Lib/HttpClient";
import { log } from "@/Lib/Logger";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync, renameSync } from "node:fs";
import { join } from "node:path";
import { eq, and, sql } from "drizzle-orm";
import { getEmbeddingCompatibility } from "@/Services/Ingestion/EmbeddingProvenance";

const PRESET_DIR = join(DATA_DIR, "presets");

// ─── Core CRUD ───

export function getSettings(): RuntimeSettings {
  const raw = readRawSettings();
  applyLegacyMigration(raw);
  dropRetiredProviders(raw);
  const stored = storedSettingsSchema.parse(raw);
  pruneStaleRoleAssignments(stored);
  const llm = resolveAllRoles(stored.llmRoleAssignments, stored.llmProviders);
  return { ...stored, llm };
}

function readRawSettings(): Record<string, unknown> {
  const row = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (row == null) throw new InternalError("Settings not initialized — run seed first");
  return JSON.parse(row.payload) as Record<string, unknown>;
}

/** Provider ids whose implementation was removed (Patchright browser search/download, 2026-10-23). */
const RETIRED_SEARCH_PROVIDERS = new Set(["google_scholar", "arxiv_browser", "semantic_scholar_browser"]);
const RETIRED_DOWNLOAD_PROVIDERS = new Set(["browser"]);

/** Settings and presets saved before a provider was removed still list it; drop those rows so the schema accepts the rest. */
function dropRetiredProviders(raw: Record<string, unknown>): void {
  const onlineSearch = raw.onlineSearch;
  if (onlineSearch == null || typeof onlineSearch !== "object" || Array.isArray(onlineSearch)) return;
  const section = onlineSearch as Record<string, unknown>;
  const keep = (list: unknown, retired: Set<string>): unknown =>
    Array.isArray(list)
      ? list.filter((entry: unknown) => {
          if (entry == null || typeof entry !== "object") return true;
          const provider = (entry as Record<string, unknown>).provider;
          return typeof provider !== "string" || !retired.has(provider);
        })
      : list;
  section.searchProviders = keep(section.searchProviders, RETIRED_SEARCH_PROVIDERS);
  section.downloadProviders = keep(section.downloadProviders, RETIRED_DOWNLOAD_PROVIDERS);
}

function applyLegacyMigration(raw: Record<string, unknown>): void {
  if (raw.llmRoleAssignments != null || raw.llm == null) return;
  const llm = raw.llm as Record<string, unknown>;
  const providers = (raw.llmProviders ?? []) as Array<{ models: Array<{ id: string; model: string }> }>;
  const findModelId = (role: unknown): string => {
    const r = role as { model?: string } | undefined;
    if (r?.model == null || r.model === "unconfigured") return "";
    for (const p of providers) {
      const m = p.models.find((m) => m.model === r.model);
      if (m != null) return m.id;
    }
    return "";
  };
  const dr = (llm.deepResearch ?? {}) as Record<string, unknown>;
  raw.llmRoleAssignments = {
    planner: findModelId(llm.planner),
    answer: findModelId(llm.answer),
    summarizer: findModelId(llm.summarizer),
    deepResearch: {
      coordinator: findModelId(dr.coordinator),
      researcher: findModelId(dr.researcher),
      evaluator: findModelId(dr.evaluator),
      writer: findModelId(dr.writer),
    },
  };
  delete raw.llm;
}

function pruneStaleRoleAssignments(stored: StoredSettings): void {
  const roleNames = ["planner", "answer", "summarizer"] as const;
  const drRoleNames = ["coordinator", "researcher", "evaluator", "writer"] as const;
  let pruned = false;
  if (stored.llmRoleAssignments.defaultModelId.length > 0) {
    try {
      findModelEntry(stored.llmProviders, stored.llmRoleAssignments.defaultModelId);
    } catch {
      log.warn(
        { module: "Config" },
        `Default LLM role model references unknown model ID "${stored.llmRoleAssignments.defaultModelId}" — cleared`,
      );
      stored.llmRoleAssignments.defaultModelId = "";
      pruned = true;
    }
  }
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

/** Unknown legacy provenance is incompatible even when the model name/dimensions match. */
export function isReindexRequired(): boolean {
  const row = db.select({ r: settings.reindexRequired }).from(settings).where(eq(settings.id, 1)).get();
  const current = getSettings();
  return row?.r === 1 || !getEmbeddingCompatibility(current.embedding, current.retrieval.skipImages).compatible;
}

function getStoredWithVersion(): { stored: StoredSettings; version: number } {
  const row = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (row == null) throw new InternalError("Settings not initialized — run seed first");
  const raw = JSON.parse(row.payload) as Record<string, unknown>;
  applyLegacyMigration(raw);
  dropRetiredProviders(raw);
  return {
    stored: storedSettingsSchema.parse(raw),
    version: row.version,
  };
}

function replaceSettings(validated: StoredSettings, expectedVersion?: number): StoredSettings {
  const needsReindex = !getEmbeddingCompatibility(validated.embedding, validated.retrieval.skipImages).compatible;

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
function disableMissingCredentials(rs: StoredSettings): void {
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

/** Reset settings to factory defaults (including credentials). Preserves papers, queries, libraries.
 * Credentials are intentionally cleared — user can `preset save` before reset to backup.
 * CITEMINE_API_KEY env var re-injects on next daemon startup. See architecture lesson #49. */
export function resetSettings(): StoredSettings {
  const fresh = storedSettingsSchema.parse(DEFAULT_STORED_SETTINGS);
  disableMissingCredentials(fresh);
  const result = replaceSettings(fresh);
  invalidateProviders();
  setContactEmail(result.contactEmail);
  return result;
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
  const { stored: current, version } = getStoredWithVersion();
  const withIds = ensureIds(body);
  replaceSettings(storedSettingsSchema.parse({ ...current, llmProviders: withIds }), version);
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
  const patch = Object.fromEntries(Object.entries(body).filter(([_, v]) => v != null));
  replaceSettings(
    storedSettingsSchema.parse({
      ...current,
      onlineSearch: { ...current.onlineSearch, ...patch },
    }),
    version,
  );
  return body;
}

export function saveRetrieval(body: RetrievalBody): RetrievalBody {
  const { stored: current, version } = getStoredWithVersion();
  replaceSettings(
    storedSettingsSchema.parse({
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
  const { stored: current, version } = getStoredWithVersion();
  replaceSettings(storedSettingsSchema.parse({ ...current, ocr: body }), version);
  return body;
}

export function saveDeepResearch(body: DeepResearchConfig): DeepResearchConfig {
  const { stored: current, version } = getStoredWithVersion();
  replaceSettings(storedSettingsSchema.parse({ ...current, deepResearch: body }), version);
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

export function getPreset(name: string): StoredSettings {
  const path = presetPath(name);
  if (!existsSync(path)) throw new NotFoundError(`Preset not found: ${name}`);
  const raw: unknown = JSON.parse(readFileSync(path, "utf-8"));
  if (raw != null && typeof raw === "object" && !Array.isArray(raw))
    dropRetiredProviders(raw as Record<string, unknown>);
  return storedSettingsSchema.parse(raw);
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

  updated.ocr.providers = updated.ocr.providers.map((provider) => {
    const currentProvider = current.ocr.providers.find((p) => p.provider === provider.provider);
    if (currentProvider == null) return provider;
    if (provider.provider === "paddleocr" && currentProvider.provider === "paddleocr") {
      return { ...provider, token: currentProvider.token };
    }
    if (provider.provider === "mineru" && currentProvider.provider === "mineru") {
      return { ...provider, token: currentProvider.token };
    }
    if (provider.provider === "glm_ocr" && currentProvider.provider === "glm_ocr") {
      return { ...provider, apiKey: currentProvider.apiKey };
    }
    return provider;
  });

  updated.onlineSearch.searchProviders = updated.onlineSearch.searchProviders.map((provider) => {
    const currentProvider = current.onlineSearch.searchProviders.find((p) => p.provider === provider.provider);
    if (currentProvider == null) return provider;
    if (provider.provider === "semantic_scholar_internal" && currentProvider.provider === "semantic_scholar_internal") {
      return { ...provider, proxyUrl: currentProvider.proxyUrl };
    }
    if ("apiKey" in provider && "apiKey" in currentProvider) return { ...provider, apiKey: currentProvider.apiKey };
    return provider;
  });

  updated.onlineSearch.pdfSourceProviders = updated.onlineSearch.pdfSourceProviders.map((provider) => {
    const currentProvider = current.onlineSearch.pdfSourceProviders.find((p) => p.provider === provider.provider);
    if (currentProvider == null) return provider;
    if (provider.provider === "unpaywall" && currentProvider.provider === "unpaywall") {
      return { ...provider, email: currentProvider.email };
    }
    if (provider.provider === "wiley_tdm" && currentProvider.provider === "wiley_tdm") {
      return { ...provider, token: currentProvider.token };
    }
    return provider;
  });

  updated.onlineSearch.fullTextProviders = updated.onlineSearch.fullTextProviders.map((provider) => {
    const currentProvider = current.onlineSearch.fullTextProviders.find((p) => p.provider === provider.provider);
    if (currentProvider == null) return provider;
    if (provider.provider === "elsevier_api" && currentProvider.provider === "elsevier_api") {
      return { ...provider, apiKey: currentProvider.apiKey, insttoken: currentProvider.insttoken };
    }
    if (provider.provider === "springer_api" && currentProvider.provider === "springer_api") {
      return { ...provider, apiKey: currentProvider.apiKey };
    }
    if (provider.provider === "html_scraper" && currentProvider.provider === "html_scraper") {
      return { ...provider, capsolverApiKey: currentProvider.capsolverApiKey };
    }
    return provider;
  });

  const presetEasyScholar = updated.journalQuality.easyScholar ?? { enabled: false, secretKey: "" };
  updated.journalQuality.easyScholar = {
    ...presetEasyScholar,
    secretKey: current.journalQuality.easyScholar?.secretKey ?? presetEasyScholar.secretKey,
  };
  return storedSettingsSchema.parse(updated);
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
