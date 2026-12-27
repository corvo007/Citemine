/**
 * Snapshot commit helper bridging active runtime plugin slots into `ProviderRegistry`,
 * `ProviderSettings`, `Database`, `SourceScoring`, `ServiceHealth`, and telemetry secret sidecars.
 */

import { resetHealth } from "@/Lib/Errors/ServiceHealth";
import { log } from "@/Lib/Logger";
import { listKnownPublishers } from "@/Lib/Paper/DoiPrefix";
import type { PluginRuntimeHandle } from "@/Lib/Plugins/PluginLoader";
import {
  replacePluginProviders,
  type DatabaseAdapter,
  type DownloadProviderFactory,
  type OcrProviderEntry,
  type PdfSourceProviderFactory,
  type SearchProviderEntry,
} from "@/Lib/ProviderRouting/ProviderRegistry";
import { validatePdfSourceSchemasScope } from "@/Lib/ProviderRouting/ProviderScope";
import { clearSourceScore } from "@/Lib/ProviderRouting/SourceScoring";
import { invalidateScrubCache } from "@/Lib/Telemetry/Scrub";
import type { FullTextAdapter } from "@/Providers/FullText/Types";
import type { ReferenceAdapter } from "@/Providers/References/Types";
import type { ClaimedProviderIds, StagedPluginArtifacts } from "@/Services/Plugins/PluginSdk";
import { recordPluginSecretFields } from "@/Services/Settings";
import { setDynamicDatabaseSources, type RegisteredPluginDatabaseSource } from "@/Types/Database";
import type { PluginManifest, PluginRegisteredProviders } from "@/Types/Plugins";
import {
  BUILTIN_PDF_SOURCE_SCHEMAS,
  setDynamicProviderSchemas,
  type RegisteredPluginReferenceEntry,
  type RegisteredPluginSchemaEntry,
} from "@/Types/ProviderSettings";

export interface LoadedPluginSlot {
  readonly id: string;
  readonly fingerprint: string;
  readonly manifest: PluginManifest;
  readonly isSymlink: boolean;
  readonly handle: PluginRuntimeHandle;
  readonly artifacts: StagedPluginArtifacts;
}

export function collectClaimedByOthers(
  activeSlots: ReadonlyMap<string, LoadedPluginSlot>,
  excludePluginId?: string,
  persistedOwners?: Readonly<Record<string, PluginRegisteredProviders>>,
): ClaimedProviderIds {
  const ocr = new Set<string>();
  const search = new Set<string>();
  const download = new Set<string>();
  const pdfSource = new Set<string>();
  const fullText = new Set<string>();
  const reference = new Set<string>();
  const database = new Set<string>();

  for (const [id, slot] of activeSlots) {
    if (id === excludePluginId) continue;
    for (const k of slot.artifacts.ocr.keys()) ocr.add(k);
    for (const k of slot.artifacts.search.keys()) search.add(k);
    for (const k of slot.artifacts.download.keys()) download.add(k);
    for (const k of slot.artifacts.pdfSource.keys()) pdfSource.add(k);
    for (const k of slot.artifacts.fullText.keys()) fullText.add(k);
    for (const k of slot.artifacts.reference.keys()) reference.add(k);
    for (const k of slot.artifacts.database.keys()) database.add(k);
  }
  if (persistedOwners != null) {
    for (const [id, reg] of Object.entries(persistedOwners)) {
      if (id === excludePluginId || activeSlots.has(id)) continue;
      for (const k of reg.ocr) ocr.add(k);
      for (const k of reg.search) search.add(k);
      for (const k of reg.download) download.add(k);
      for (const k of reg.pdfSource) pdfSource.add(k);
      for (const k of reg.fullText) fullText.add(k);
      for (const k of reg.reference) reference.add(k);
      for (const k of reg.databases) database.add(k);
    }
  }
  return { ocr, search, download, pdfSource, fullText, reference, database };
}

export function allProviderIdsOfSummary(reg: PluginRegisteredProviders): string[] {
  return [
    ...reg.ocr,
    ...reg.search,
    ...reg.download,
    ...reg.pdfSource,
    ...reg.fullText,
    ...reg.reference,
    ...reg.databases,
  ];
}

export function allProviderIdsOfSlot(slot: LoadedPluginSlot): string[] {
  return allProviderIdsOfSummary(slot.artifacts.toRegisteredSummary());
}

/** Validate candidate plugin artifacts (such as PdfSource publisher declarations) BEFORE mutating any registry. */
export function validateStagedSlotBeforeCommit(slot: LoadedPluginSlot): void {
  if (slot.artifacts.pdfSourceSchemas.length > 0) {
    validatePdfSourceSchemasScope(
      [...BUILTIN_PDF_SOURCE_SCHEMAS, ...slot.artifacts.pdfSourceSchemas.map((e) => e.schema)],
      listKnownPublishers(),
    );
  }
}

export function commitActiveSlotsToRegistries(
  activeSlots: ReadonlyMap<string, LoadedPluginSlot>,
  touchedProviderIds: ReadonlySet<string>,
): void {
  const search = new Map<string, SearchProviderEntry>();
  const download = new Map<string, DownloadProviderFactory>();
  const ocr = new Map<string, OcrProviderEntry>();
  const pdfSource = new Map<string, PdfSourceProviderFactory>();
  const reference = new Map<string, ReferenceAdapter>();
  const fullText = new Map<string, FullTextAdapter>();
  const database = new Map<string, DatabaseAdapter>();
  const searchPluginOwners = new Map<string, string>();
  const referencePluginOwners = new Map<string, string>();

  const ocrSchemas: RegisteredPluginSchemaEntry[] = [];
  const searchSchemas: RegisteredPluginSchemaEntry[] = [];
  const downloadSchemas: RegisteredPluginSchemaEntry[] = [];
  const pdfSourceSchemas: RegisteredPluginSchemaEntry[] = [];
  const fullTextSchemas: RegisteredPluginSchemaEntry[] = [];
  const databaseSchemas: RegisteredPluginSchemaEntry[] = [];
  const referenceEntries: RegisteredPluginReferenceEntry[] = [];
  const databaseInfos: RegisteredPluginDatabaseSource[] = [];
  const mergedSecretFields: Record<string, Set<string>> = {};

  for (const slot of activeSlots.values()) {
    for (const [k, v] of slot.artifacts.search) {
      search.set(k, v);
      searchPluginOwners.set(k, slot.id);
    }
    for (const [k, v] of slot.artifacts.download) download.set(k, v);
    for (const [k, v] of slot.artifacts.ocr) ocr.set(k, v);
    for (const [k, v] of slot.artifacts.pdfSource) pdfSource.set(k, v);
    for (const [k, v] of slot.artifacts.reference) {
      reference.set(k, v);
      referencePluginOwners.set(k, slot.id);
    }
    for (const [k, v] of slot.artifacts.fullText) fullText.set(k, v);
    for (const [k, v] of slot.artifacts.database) database.set(k, v);

    ocrSchemas.push(...slot.artifacts.ocrSchemas);
    searchSchemas.push(...slot.artifacts.searchSchemas);
    downloadSchemas.push(...slot.artifacts.downloadSchemas);
    pdfSourceSchemas.push(...slot.artifacts.pdfSourceSchemas);
    fullTextSchemas.push(...slot.artifacts.fullTextSchemas);
    databaseSchemas.push(...slot.artifacts.databaseSchemas);
    referenceEntries.push(...slot.artifacts.referenceEntries);
    databaseInfos.push(...slot.artifacts.databaseInfos);

    for (const [prov, keys] of Object.entries(slot.artifacts.secretFieldsByProvider)) {
      const set = mergedSecretFields[prov] ?? new Set<string>();
      for (const k of keys) set.add(k);
      mergedSecretFields[prov] = set;
    }
  }

  // Validate publisher scope against candidate PdfSource schemas BEFORE mutating any global map!
  validatePdfSourceSchemasScope(
    [...BUILTIN_PDF_SOURCE_SCHEMAS, ...pdfSourceSchemas.map((e) => e.schema)],
    listKnownPublishers(),
  );

  setDynamicProviderSchemas({
    ocr: ocrSchemas,
    search: searchSchemas,
    download: downloadSchemas,
    pdfSource: pdfSourceSchemas,
    fullText: fullTextSchemas,
    database: databaseSchemas,
    reference: referenceEntries,
  });
  setDynamicDatabaseSources(databaseInfos);
  replacePluginProviders({
    search,
    download,
    ocr,
    pdfSource,
    reference,
    fullText,
    database,
    searchPluginOwners,
    referencePluginOwners,
  });

  for (const id of touchedProviderIds) {
    clearSourceScore(id);
    resetHealth(id);
  }

  const secretRecord = Object.fromEntries(Object.entries(mergedSecretFields).map(([prov, set]) => [prov, [...set]]));
  try {
    recordPluginSecretFields(secretRecord);
  } catch (err) {
    invalidateScrubCache();
    log.warn({ module: "PluginManager", err }, "Deferred plugin secret-field sidecar persistence (DB not ready)");
  }
}
