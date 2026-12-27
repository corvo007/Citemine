import type {
  DatabaseProviderConfig,
  DownloadProviderConfig,
  FullTextProviderConfig,
  LlmModelEntry,
  LlmProviderConfig,
  LlmRoleAssignments,
  OcrProviderConfig,
  PdfSourceProviderConfig,
  ProviderCatalog,
  ProviderUiDescriptor,
  ReferenceProviderConfig,
  SearchProviderConfig,
} from "@/Lib/Api/Types";
import type { GlobalMeta } from "zod";
import {
  BUILTIN_DOWNLOAD_SCHEMAS,
  BUILTIN_FULLTEXT_SCHEMAS,
  BUILTIN_OCR_SCHEMAS,
  BUILTIN_PDF_SOURCE_SCHEMAS,
  BUILTIN_REFERENCE_PROVIDERS,
  BUILTIN_SEARCH_SCHEMAS,
  builtinDownloadProviderSchema,
  builtinFullTextProviderSchema,
  builtinOcrProviderSchema,
  builtinPdfSourceProviderSchema,
  builtinSearchProviderSchema,
} from "@/Types/ProviderSettings";
import { BUILTIN_DATABASE_SOURCES } from "@/Types/Database";
import { extractProviderUiDescriptor } from "@backend/Lib/ProviderRouting/ProviderFields";
import { randomShortId } from "@/Lib/RandomId";

/**
 * A model entry added by hand ("Add") or picked from a provider's discovered models. It gets a stable
 * client-side id: the backend's ensureIds preserves non-empty ids, so a role assignment can target the
 * new model immediately — without waiting for a save round-trip to mint an id (which would otherwise
 * leave the role unbound).
 */
export function newModelEntry(name: string, model: string): LlmModelEntry {
  return { id: `model_${randomShortId(8)}`, name, model };
}

/** Results apply only to the same service entry and connection values. Never display this key. */
export function providerConnectionKey(provider: LlmProviderConfig): string {
  return JSON.stringify([provider.id, provider.type, provider.apiHost, provider.apiKey]);
}

/**
 * Role assignments with every model these providers no longer offer unset, as the backend's
 * pruneRoleAssignments does when a provider save removes it — so no role points at nothing.
 */
export function keepOfferedModels(roles: LlmRoleAssignments, providers: LlmProviderConfig[]): LlmRoleAssignments {
  const offered = new Set(providers.flatMap((provider) => provider.models.map((model) => model.id)));
  const keep = (modelId: string) => (offered.has(modelId) ? modelId : "");
  return {
    planner: keep(roles.planner),
    answer: keep(roles.answer),
    judge: keep(roles.judge),
    summarizer: keep(roles.summarizer),
    deepResearch: {
      coordinator: keep(roles.deepResearch.coordinator),
      researcher: keep(roles.deepResearch.researcher),
      evaluator: keep(roles.deepResearch.evaluator),
      writer: keep(roles.deepResearch.writer),
    },
  };
}

/** Built-in fallback catalog used before daemon catalog loads or inside unit tests. */
export const DEFAULT_BUILTIN_PROVIDER_CATALOG: ProviderCatalog = {
  registryVersion: 0,
  ocr: BUILTIN_OCR_SCHEMAS.map((s) => extractProviderUiDescriptor(s, "builtin")),
  search: BUILTIN_SEARCH_SCHEMAS.map((s) => extractProviderUiDescriptor(s, "builtin")),
  download: BUILTIN_DOWNLOAD_SCHEMAS.map((s) => extractProviderUiDescriptor(s, "builtin")),
  pdfSource: BUILTIN_PDF_SOURCE_SCHEMAS.map((s) => extractProviderUiDescriptor(s, "builtin")),
  fullText: BUILTIN_FULLTEXT_SCHEMAS.map((s) => extractProviderUiDescriptor(s, "builtin")),
  databaseConfigs: [],
  reference: BUILTIN_REFERENCE_PROVIDERS.map((p) => ({
    provider: p.provider,
    title: p.title,
    origin: "builtin" as const,
  })),
  databases: Object.entries(BUILTIN_DATABASE_SOURCES).map(([source, d]) => ({
    source,
    displayName: d.displayName,
    category: d.category,
    origin: "builtin" as const,
  })),
};

export function optionsFromDescriptors(
  descriptors: readonly ProviderUiDescriptor[],
  t: (key: string) => string,
): Array<{ value: string; label: string }> {
  return descriptors.map((d) => ({
    value: d.provider,
    label: d.titleKey != null && d.titleKey.length > 0 ? t(d.titleKey) : d.title,
  }));
}

/** A provider's display name is its schema's title; a schema may name an interface string to translate instead. */
function choice<T extends string>(value: T, meta: GlobalMeta | undefined, t?: (key: string) => string) {
  const key = meta?.["titleKey"];
  return { value, label: typeof key === "string" && t != null ? t(key) : (meta?.title ?? value) };
}

export const SEARCH_PROVIDER_OPTIONS = builtinSearchProviderSchema.options.map((o) =>
  choice(o.shape.provider.value, o.meta()),
);

export const REFERENCE_PROVIDER_OPTIONS: Array<{ value: ReferenceProviderConfig["provider"]; label: string }> =
  BUILTIN_REFERENCE_PROVIDERS.map((p) => ({ value: p.provider, label: p.title }));

export const PDF_SOURCE_OPTIONS = builtinPdfSourceProviderSchema.options.map((o) =>
  choice(o.shape.provider.value, o.meta()),
);

export function downloadProviderOptions(t: (key: string) => string) {
  return builtinDownloadProviderSchema.options.map((o) => choice(o.shape.provider.value, o.meta(), t));
}

export const FULLTEXT_PROVIDER_OPTIONS = builtinFullTextProviderSchema.options.map((o) =>
  choice(o.shape.provider.value, o.meta()),
);

export const OCR_PROVIDER_OPTIONS = builtinOcrProviderSchema.options.map((o) =>
  choice(o.shape.provider.value, o.meta()),
);

export function labelFor<T extends string>(options: Array<{ value: T; label: string }>, value: T): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

function defaultNumber(record: Record<string, unknown>, key: string, fallback: number): number {
  const v = record[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function defaultBoolean(record: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const v = record[key];
  return typeof v === "boolean" ? v : fallback;
}

/** A new entry: uses the live catalog descriptor defaults (supporting runtime plugins), or built-in schema fallback. */
export function createSearchProvider(
  provider: string,
  catalog: ProviderCatalog = DEFAULT_BUILTIN_PROVIDER_CATALOG,
): SearchProviderConfig {
  const desc = catalog.search.find((d) => d.provider === provider);
  if (desc != null) {
    return {
      ...desc.defaultConfig,
      provider,
      enabled: defaultBoolean(desc.defaultConfig, "enabled", true),
      timeoutMs: defaultNumber(desc.defaultConfig, "timeoutMs", 15000),
    };
  }
  return builtinSearchProviderSchema.parse({ provider });
}

export function createPdfSourceProvider(
  provider: string,
  catalog: ProviderCatalog = DEFAULT_BUILTIN_PROVIDER_CATALOG,
): PdfSourceProviderConfig {
  const desc = catalog.pdfSource.find((d) => d.provider === provider);
  if (desc != null) {
    return {
      ...desc.defaultConfig,
      provider,
      enabled: defaultBoolean(desc.defaultConfig, "enabled", true),
      skipHeadValidation: defaultBoolean(desc.defaultConfig, "skipHeadValidation", false),
    };
  }
  return builtinPdfSourceProviderSchema.parse({ provider });
}

export function createDownloadProvider(
  provider: string,
  catalog: ProviderCatalog = DEFAULT_BUILTIN_PROVIDER_CATALOG,
): DownloadProviderConfig {
  const desc = catalog.download.find((d) => d.provider === provider);
  if (desc != null) {
    return {
      ...desc.defaultConfig,
      provider,
      enabled: defaultBoolean(desc.defaultConfig, "enabled", true),
      timeoutMs: defaultNumber(desc.defaultConfig, "timeoutMs", 30000),
    };
  }
  return builtinDownloadProviderSchema.parse({ provider });
}

export function createFullTextProvider(
  provider: string,
  catalog: ProviderCatalog = DEFAULT_BUILTIN_PROVIDER_CATALOG,
): FullTextProviderConfig {
  const desc = catalog.fullText.find((d) => d.provider === provider);
  if (desc != null) {
    return {
      ...desc.defaultConfig,
      provider,
      enabled: defaultBoolean(desc.defaultConfig, "enabled", true),
      timeoutMs: defaultNumber(desc.defaultConfig, "timeoutMs", 30000),
    };
  }
  return builtinFullTextProviderSchema.parse({ provider });
}

export function createOcrProvider(
  provider: string,
  catalog: ProviderCatalog = DEFAULT_BUILTIN_PROVIDER_CATALOG,
): OcrProviderConfig {
  const desc = catalog.ocr.find((d) => d.provider === provider);
  if (desc != null) {
    return {
      ...desc.defaultConfig,
      provider,
      enabled: defaultBoolean(desc.defaultConfig, "enabled", true),
    };
  }
  return builtinOcrProviderSchema.parse({ provider });
}

export function createDatabaseProvider(
  provider: string,
  catalog: ProviderCatalog = DEFAULT_BUILTIN_PROVIDER_CATALOG,
): DatabaseProviderConfig {
  const desc = catalog.databaseConfigs.find((d) => d.provider === provider);
  if (desc != null) {
    return {
      ...desc.defaultConfig,
      provider,
      enabled: defaultBoolean(desc.defaultConfig, "enabled", true),
    };
  }
  return { provider, enabled: true };
}
