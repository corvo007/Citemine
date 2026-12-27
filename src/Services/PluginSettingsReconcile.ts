/**
 * Runtime plugin settings reconciliation, incompatible schema quarantine, fail-closed credential
 * discovery, and optional uninstall purge helpers.
 *
 * Uses Zod lenient envelopes as the single source of truth for external JSON inspection (`CLAUDE.md`).
 */

import { z } from "zod";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import { log } from "@/Lib/Logger";
import {
  flaggedFields,
  keepSecrets,
  missingRequired,
  providerSchema,
  type ProviderUnion,
} from "@/Lib/ProviderRouting/ProviderFields";
import { extractProxyPassword } from "@/Lib/Proxy";
import { CREDENTIAL_KEY } from "@/Lib/Telemetry/Scrub";
import {
  databaseProviderSchema,
  downloadProviderSchema,
  fullTextProviderSchema,
  getLiveDatabaseUnion,
  getLiveDownloadUnion,
  getLiveFullTextUnion,
  getLiveOcrUnion,
  getLivePdfSourceUnion,
  getLiveSearchUnion,
  isKnownReferenceProvider,
  ocrProviderSchema,
  pdfSourceProviderSchema,
  searchProviderSchema,
} from "@/Types/ProviderSettings";
import { llmProviderConfigSchema, storedSettingsSchema, type StoredSettings } from "@/Types/Settings";

// ─── Lenient Zod envelopes for raw stored JSON inspection (no manual `Record<string, unknown>`) ───

const rawProviderEntryEnvelopeSchema = z.object({ provider: z.string().min(1) }).loose();

const rawSettingsEnvelopeSchema = z
  .object({
    llmProviders: z.array(z.object({ apiKey: z.string().optional() }).loose()).optional(),
    embedding: z.object({ apiKey: z.string().optional() }).loose().optional(),
    reranker: z.object({ apiKey: z.string().optional() }).loose().optional(),
    zotero: z.object({ bbtToken: z.string().optional() }).loose().optional(),
    network: z
      .object({
        proxy: z.object({ url: z.string().optional() }).loose().optional(),
      })
      .loose()
      .optional(),
    journalQuality: z
      .object({
        easyScholar: z.object({ secretKey: z.string().optional() }).loose().optional(),
      })
      .loose()
      .optional(),
    pluginSecretFields: z.record(z.string(), z.array(z.string()).catch([])).optional(),
    ocr: z
      .object({
        providers: z.array(z.unknown()).optional(),
      })
      .loose()
      .optional(),
    onlineSearch: z
      .object({
        searchProviders: z.array(z.unknown()).optional(),
        pdfSourceProviders: z.array(z.unknown()).optional(),
        downloadProviders: z.array(z.unknown()).optional(),
        fullTextProviders: z.array(z.unknown()).optional(),
        databaseProviders: z.array(z.unknown()).optional(),
      })
      .loose()
      .optional(),
  })
  .loose();

function quarantineIncompatibleProviderArray(
  items: readonly unknown[] | undefined,
  union: ProviderUnion,
  categoryLabel: string,
): unknown[] | undefined {
  if (items == null) return undefined;
  return items.map((entry): unknown => {
    const env = rawProviderEntryEnvelopeSchema.safeParse(entry);
    if (!env.success) return entry;
    const providerId = env.data.provider;
    const schema = providerSchema(union, providerId);
    if (schema == null) return entry;
    if (schema.safeParse(entry).success) return entry;

    log.warn(
      { module: "Config", provider: providerId, category: categoryLabel },
      `Stored ${categoryLabel} config for "${providerId}" is incompatible with loaded schema; resetting invalid fields and disabling provider`,
    );

    const defaults = Object.fromEntries(Object.entries(schema.parse({ provider: providerId })));
    const entryValues = new Map<string, unknown>(Object.entries(env.data));
    const shape: z.ZodRawShape = schema.shape;
    const salvagedEntries: Array<[string, unknown]> = [...Object.entries(defaults), ["enabled", false]];
    for (const [fieldName, fieldSchema] of Object.entries(shape)) {
      if (fieldName === "provider" || fieldName === "enabled" || !entryValues.has(fieldName)) continue;
      const parsedField = (fieldSchema as z.ZodType).safeParse(entryValues.get(fieldName));
      if (parsedField.success) {
        salvagedEntries.push([fieldName, parsedField.data]);
      }
    }
    return schema.parse(Object.fromEntries(salvagedEntries));
  });
}

/**
 * Quarantine any stored provider row whose loaded plugin schema upgraded incompatibly (e.g. narrowed
 * an enum) so `getSettings()` / `GET /api/settings` never bricks all settings access (H5).
 * API writes (`POST /api/settings/*`) still validate strictly against the live request body schemas.
 */
export function sanitizeStoredSettingsForRead(raw: unknown): unknown {
  const parsed = rawSettingsEnvelopeSchema.safeParse(raw);
  if (!parsed.success) return raw;
  const data = parsed.data;
  const nextOcrProviders = quarantineIncompatibleProviderArray(data.ocr?.providers, getLiveOcrUnion(), "OCR");
  const os = data.onlineSearch;
  return {
    ...data,
    ...(data.ocr != null
      ? { ocr: { ...data.ocr, ...(nextOcrProviders != null ? { providers: nextOcrProviders } : {}) } }
      : {}),
    ...(os != null
      ? {
          onlineSearch: {
            ...os,
            ...(os.searchProviders != null
              ? {
                  searchProviders: quarantineIncompatibleProviderArray(
                    os.searchProviders,
                    getLiveSearchUnion(),
                    "search",
                  ),
                }
              : {}),
            ...(os.pdfSourceProviders != null
              ? {
                  pdfSourceProviders: quarantineIncompatibleProviderArray(
                    os.pdfSourceProviders,
                    getLivePdfSourceUnion(),
                    "PDF source",
                  ),
                }
              : {}),
            ...(os.downloadProviders != null
              ? {
                  downloadProviders: quarantineIncompatibleProviderArray(
                    os.downloadProviders,
                    getLiveDownloadUnion(),
                    "download",
                  ),
                }
              : {}),
            ...(os.fullTextProviders != null
              ? {
                  fullTextProviders: quarantineIncompatibleProviderArray(
                    os.fullTextProviders,
                    getLiveFullTextUnion(),
                    "full-text",
                  ),
                }
              : {}),
            ...(os.databaseProviders != null
              ? {
                  databaseProviders: quarantineIncompatibleProviderArray(
                    os.databaseProviders,
                    getLiveDatabaseUnion(),
                    "database",
                  ),
                }
              : {}),
          },
        }
      : {}),
  };
}

/**
 * Auto-disable providers missing `.meta({ required: true })` credentials. Mutates `rs` in place.
 * Called ONLY at the boundary where external snapshots land in DB (`resetSettings`, `applyPreset`).
 * In-flight DB-edited settings (`saveSearch` / `saveIngestion`) are trusted per `Services/Settings.ts` design.
 */
export function disableMissingCredentials(rs: StoredSettings): void {
  const check = (config: { enabled: boolean }, name: string, schema: z.ZodObject | null): void => {
    const missing = schema != null ? missingRequired(schema, config) : [];
    if (missing.length > 0 && config.enabled) {
      config.enabled = false;
      log.warn({ module: "Config" }, `${name} disabled — missing: ${missing.join(", ")}`);
    }
  };
  const os = rs.onlineSearch;
  for (const p of rs.llmProviders) check(p, p.type, llmProviderConfigSchema);
  for (const p of rs.ocr.providers) check(p, p.provider, providerSchema(getLiveOcrUnion(), p.provider));
  for (const p of os.searchProviders) check(p, p.provider, providerSchema(getLiveSearchUnion(), p.provider));
  for (const p of os.pdfSourceProviders) check(p, p.provider, providerSchema(getLivePdfSourceUnion(), p.provider));
  for (const p of os.fullTextProviders) check(p, p.provider, providerSchema(getLiveFullTextUnion(), p.provider));
  for (const p of os.downloadProviders) check(p, p.provider, providerSchema(getLiveDownloadUnion(), p.provider));
  for (const p of os.databaseProviders) check(p, p.provider, providerSchema(getLiveDatabaseUnion(), p.provider));
}

export function reconcileProviders<T extends { provider: string; enabled: boolean }>(
  incoming: readonly T[],
  current: readonly T[],
  union: ProviderUnion,
  secretMap: Record<string, string[]>,
  categoryLabel: string,
): T[] {
  return incoming.map((item) => {
    const schema = providerSchema(union, item.provider);
    if (schema != null) {
      const secrets = flaggedFields(schema, "secret");
      if (secrets.length > 0) {
        secretMap[item.provider] = [...new Set([...(secretMap[item.provider] ?? []), ...secrets])].sort();
      }
      return item;
    }
    const existing = current.find((c) => c.provider === item.provider);
    if (existing == null) {
      throw new BadRequestError(`Unknown ${categoryLabel} provider: ${item.provider}`);
    }
    return { ...existing, enabled: item.enabled };
  });
}

export function reconcileReferenceProviders<T extends { provider: string; enabled: boolean }>(
  incoming: readonly T[],
  current: readonly T[],
): T[] {
  return incoming.map((item) => {
    if (isKnownReferenceProvider(item.provider)) return item;
    const existing = current.find((c) => c.provider === item.provider);
    if (existing == null) {
      throw new BadRequestError(`Unknown reference provider: ${item.provider}`);
    }
    return { ...existing, enabled: item.enabled };
  });
}

/** Reconcile a full `StoredSettings` snapshot (such as `savePreset`) against server-side tombstones. */
export function reconcileFullSnapshotWithCurrent(incoming: StoredSettings, current: StoredSettings): StoredSettings {
  const secretMap: Record<string, string[]> = {
    ...(current.pluginSecretFields ?? {}),
    ...(incoming.pluginSecretFields ?? {}),
  };
  return storedSettingsSchema.parse({
    ...incoming,
    ocr: {
      ...incoming.ocr,
      providers: reconcileProviders(incoming.ocr.providers, current.ocr.providers, getLiveOcrUnion(), secretMap, "OCR"),
    },
    onlineSearch: {
      ...incoming.onlineSearch,
      searchProviders: reconcileProviders(
        incoming.onlineSearch.searchProviders,
        current.onlineSearch.searchProviders,
        getLiveSearchUnion(),
        secretMap,
        "search",
      ),
      pdfSourceProviders: reconcileProviders(
        incoming.onlineSearch.pdfSourceProviders,
        current.onlineSearch.pdfSourceProviders,
        getLivePdfSourceUnion(),
        secretMap,
        "PDF source",
      ),
      downloadProviders: reconcileProviders(
        incoming.onlineSearch.downloadProviders,
        current.onlineSearch.downloadProviders,
        getLiveDownloadUnion(),
        secretMap,
        "download",
      ),
      fullTextProviders: reconcileProviders(
        incoming.onlineSearch.fullTextProviders,
        current.onlineSearch.fullTextProviders,
        getLiveFullTextUnion(),
        secretMap,
        "full-text",
      ),
      databaseProviders: reconcileProviders(
        incoming.onlineSearch.databaseProviders,
        current.onlineSearch.databaseProviders,
        getLiveDatabaseUnion(),
        secretMap,
        "database",
      ),
      referenceProviders: reconcileReferenceProviders(
        incoming.onlineSearch.referenceProviders,
        current.onlineSearch.referenceProviders,
      ),
    },
    pluginSecretFields: secretMap,
  });
}

export function copyCredentials(current: StoredSettings, target: StoredSettings): StoredSettings {
  const updated = structuredClone(target);
  const currentProviderByKey = new Map(current.llmProviders.map((p) => [p.id || `${p.name}:${p.apiHost}`, p]));
  updated.llmProviders = updated.llmProviders.map((provider) => {
    const currentProvider = currentProviderByKey.get(provider.id || `${provider.name}:${provider.apiHost}`);
    return currentProvider != null ? { ...provider, apiKey: currentProvider.apiKey } : provider;
  });

  updated.embedding.apiKey = current.embedding.apiKey;
  updated.reranker.apiKey = current.reranker.apiKey;
  updated.zotero.bbtToken = current.zotero.bbtToken;

  const os = updated.onlineSearch;
  const was = current.onlineSearch;
  const sidecar = current.pluginSecretFields ?? {};
  updated.ocr.providers = updated.ocr.providers.map((p) =>
    keepSecrets(
      getLiveOcrUnion(),
      p,
      current.ocr.providers.find((c) => c.provider === p.provider),
      (v) => ocrProviderSchema.parse(v),
      sidecar[p.provider],
    ),
  );
  os.searchProviders = os.searchProviders.map((p) =>
    keepSecrets(
      getLiveSearchUnion(),
      p,
      was.searchProviders.find((c) => c.provider === p.provider),
      (v) => searchProviderSchema.parse(v),
      sidecar[p.provider],
    ),
  );
  os.pdfSourceProviders = os.pdfSourceProviders.map((p) =>
    keepSecrets(
      getLivePdfSourceUnion(),
      p,
      was.pdfSourceProviders.find((c) => c.provider === p.provider),
      (v) => pdfSourceProviderSchema.parse(v),
      sidecar[p.provider],
    ),
  );
  os.fullTextProviders = os.fullTextProviders.map((p) =>
    keepSecrets(
      getLiveFullTextUnion(),
      p,
      was.fullTextProviders.find((c) => c.provider === p.provider),
      (v) => fullTextProviderSchema.parse(v),
      sidecar[p.provider],
    ),
  );
  os.downloadProviders = os.downloadProviders.map((p) =>
    keepSecrets(
      getLiveDownloadUnion(),
      p,
      was.downloadProviders.find((c) => c.provider === p.provider),
      (v) => downloadProviderSchema.parse(v),
      sidecar[p.provider],
    ),
  );
  os.databaseProviders = os.databaseProviders.map((p) =>
    keepSecrets(
      getLiveDatabaseUnion(),
      p,
      was.databaseProviders.find((c) => c.provider === p.provider),
      (v) => databaseProviderSchema.parse(v),
      sidecar[p.provider],
    ),
  );

  const presetEasyScholar = updated.journalQuality.easyScholar ?? { enabled: false, secretKey: "" };
  updated.journalQuality.easyScholar = {
    ...presetEasyScholar,
    secretKey: current.journalQuality.easyScholar?.secretKey ?? presetEasyScholar.secretKey,
  };
  return storedSettingsSchema.parse(updated);
}

function collectRawProviderSecrets(
  rawEntries: readonly unknown[] | undefined,
  union: ProviderUnion,
  sidecar: Readonly<Record<string, readonly string[]>>,
  out: string[],
): void {
  if (rawEntries == null) return;
  for (const entry of rawEntries) {
    const env = rawProviderEntryEnvelopeSchema.safeParse(entry);
    if (!env.success) continue;
    const providerId = env.data.provider;
    const schema = providerSchema(union, providerId);
    const isUnloaded = schema == null;
    const knownSecrets = new Set<string>([
      ...(schema != null ? flaggedFields(schema, "secret") : []),
      ...(sidecar[providerId] ?? []),
    ]);

    for (const [k, v] of Object.entries(env.data)) {
      if (k === "provider") continue;
      if (typeof v === "string" && v.length > 0) {
        if (knownSecrets.has(k) || CREDENTIAL_KEY.test(k) || isUnloaded) {
          out.push(v);
        }
      }
    }
  }
}

/**
 * Extract all configured secrets directly from the raw SQLite JSON payload via a lenient Zod envelope
 * so incompatible plugin schema upgrades or Zod object key-stripping can never weaken telemetry redaction.
 */
export function extractConfiguredSecretsFromRaw(raw: unknown): string[] {
  const out: string[] = [
    ...["CITEMINE_AUTH_TOKEN", "CITEMINE_API_KEY", "CITEMINE_BBT_TOKEN", "CITEMINE_OPENFDA_API_KEY"].map(
      (name) => process.env[name] ?? "",
    ),
  ];
  const parsed = rawSettingsEnvelopeSchema.safeParse(raw);
  if (!parsed.success) return out.filter((v) => v.length > 0);
  const data = parsed.data;
  const sidecar = data.pluginSecretFields ?? {};

  for (const p of data.llmProviders ?? []) {
    if (p.apiKey != null) out.push(p.apiKey);
  }
  if (data.embedding?.apiKey != null) out.push(data.embedding.apiKey);
  if (data.reranker?.apiKey != null) out.push(data.reranker.apiKey);
  if (data.zotero?.bbtToken != null) out.push(data.zotero.bbtToken);
  if (data.network?.proxy?.url != null) out.push(extractProxyPassword(data.network.proxy.url));
  if (data.journalQuality?.easyScholar?.secretKey != null) out.push(data.journalQuality.easyScholar.secretKey);

  collectRawProviderSecrets(data.ocr?.providers, getLiveOcrUnion(), sidecar, out);
  collectRawProviderSecrets(data.onlineSearch?.searchProviders, getLiveSearchUnion(), sidecar, out);
  collectRawProviderSecrets(data.onlineSearch?.pdfSourceProviders, getLivePdfSourceUnion(), sidecar, out);
  collectRawProviderSecrets(data.onlineSearch?.downloadProviders, getLiveDownloadUnion(), sidecar, out);
  collectRawProviderSecrets(data.onlineSearch?.fullTextProviders, getLiveFullTextUnion(), sidecar, out);
  collectRawProviderSecrets(data.onlineSearch?.databaseProviders, getLiveDatabaseUnion(), sidecar, out);

  return out.filter((v) => v.length > 0);
}

/** Build a purged `StoredSettings` object safely without violating `.min(1)` array constraints (M4). */
export function buildPurgedPluginSettings(
  current: StoredSettings,
  providers: {
    ocr: readonly string[];
    search: readonly string[];
    download: readonly string[];
    pdfSource: readonly string[];
    fullText: readonly string[];
    reference: readonly string[];
    databases?: readonly string[];
  },
): StoredSettings | null {
  const ocrSet = new Set(providers.ocr);
  const searchSet = new Set(providers.search);
  const downloadSet = new Set(providers.download);
  const pdfSet = new Set(providers.pdfSource);
  const ftSet = new Set(providers.fullText);
  const refSet = new Set(providers.reference);
  const dbSet = new Set(providers.databases ?? []);
  const allIds = new Set([
    ...providers.ocr,
    ...providers.search,
    ...providers.download,
    ...providers.pdfSource,
    ...providers.fullText,
    ...(providers.databases ?? []),
  ]);
  if (allIds.size === 0 && refSet.size === 0) return null;

  const nextSidecar = Object.fromEntries(
    Object.entries(current.pluginSecretFields ?? {}).filter(([k]) => !allIds.has(k)),
  );
  const os = current.onlineSearch;
  const filteredSearch = os.searchProviders.filter((p) => !searchSet.has(p.provider));
  const filteredDownload = os.downloadProviders.filter((p) => !downloadSet.has(p.provider));

  return storedSettingsSchema.parse({
    ...current,
    ocr: {
      ...current.ocr,
      providers: current.ocr.providers.filter((p) => !ocrSet.has(p.provider)),
    },
    onlineSearch: {
      ...os,
      searchProviders:
        filteredSearch.length > 0
          ? filteredSearch
          : [{ provider: "openalex" as const, enabled: false, apiKey: "", timeoutMs: 15000 }],
      downloadProviders:
        filteredDownload.length > 0
          ? filteredDownload
          : [{ provider: "fetch" as const, enabled: false, timeoutMs: 30000 }],
      pdfSourceProviders: os.pdfSourceProviders.filter((p) => !pdfSet.has(p.provider)),
      fullTextProviders: os.fullTextProviders.filter((p) => !ftSet.has(p.provider)),
      databaseProviders: os.databaseProviders.filter((p) => !dbSet.has(p.provider)),
      referenceProviders: os.referenceProviders.filter((p) => !refSet.has(p.provider)),
    },
    pluginSecretFields: nextSidecar,
  });
}
