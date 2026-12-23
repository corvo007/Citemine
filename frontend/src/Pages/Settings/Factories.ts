import type {
  DownloadProviderConfig,
  FullTextProviderConfig,
  LlmModelEntry,
  LlmProviderConfig,
  LlmRoleAssignments,
  OcrProviderConfig,
  PdfSourceProviderConfig,
  ReferenceProviderConfig,
  SearchProviderConfig,
} from "@/Lib/Api/Types";
import type { GlobalMeta } from "zod";
import {
  downloadProviderSchema,
  fullTextProviderSchema,
  ocrProviderSchema,
  pdfSourceProviderSchema,
  searchProviderSchema,
} from "@/Types/ProviderSettings";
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

/** A provider's display name is its schema's title; a schema may name an interface string to translate instead. */
function choice<T extends string>(value: T, meta: GlobalMeta | undefined, t?: (key: string) => string) {
  const key = meta?.["titleKey"];
  return { value, label: typeof key === "string" && t != null ? t(key) : (meta?.title ?? value) };
}

export const SEARCH_PROVIDER_OPTIONS = searchProviderSchema.options.map((o) =>
  choice(o.shape.provider.value, o.meta()),
);

export const REFERENCE_PROVIDER_OPTIONS: Array<{ value: ReferenceProviderConfig["provider"]; label: string }> = [
  { value: "openalex", label: "OpenAlex" },
  { value: "semantic_scholar_internal", label: "Semantic Scholar Internal (WAF)" },
  { value: "semantic_scholar", label: "Semantic Scholar" },
  { value: "crossref", label: "CrossRef" },
];

export const PDF_SOURCE_OPTIONS = pdfSourceProviderSchema.options.map((o) => choice(o.shape.provider.value, o.meta()));

export function downloadProviderOptions(t: (key: string) => string) {
  return downloadProviderSchema.options.map((o) => choice(o.shape.provider.value, o.meta(), t));
}

export const FULLTEXT_PROVIDER_OPTIONS = fullTextProviderSchema.options.map((o) =>
  choice(o.shape.provider.value, o.meta()),
);

export const OCR_PROVIDER_OPTIONS = ocrProviderSchema.options.map((o) => choice(o.shape.provider.value, o.meta()));

export function labelFor<T extends string>(options: Array<{ value: T; label: string }>, value: T): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

/** A new entry: the provider's schema fills every field with its default. */
export const createSearchProvider = (provider: SearchProviderConfig["provider"]): SearchProviderConfig =>
  searchProviderSchema.parse({ provider });
export const createPdfSourceProvider = (provider: PdfSourceProviderConfig["provider"]): PdfSourceProviderConfig =>
  pdfSourceProviderSchema.parse({ provider });
export const createDownloadProvider = (provider: DownloadProviderConfig["provider"]): DownloadProviderConfig =>
  downloadProviderSchema.parse({ provider });
export const createFullTextProvider = (provider: FullTextProviderConfig["provider"]): FullTextProviderConfig =>
  fullTextProviderSchema.parse({ provider });
export const createOcrProvider = (provider: OcrProviderConfig["provider"]): OcrProviderConfig =>
  ocrProviderSchema.parse({ provider });
