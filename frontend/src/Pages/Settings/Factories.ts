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

/**
 * A model entry added by hand ("Add") or picked from a provider's discovered models. It gets a stable
 * client-side id: the backend's ensureIds preserves non-empty ids, so a role assignment can target the
 * new model immediately — without waiting for a save round-trip to mint an id (which would otherwise
 * leave the role unbound).
 */
export function newModelEntry(name: string, model: string): LlmModelEntry {
  return { id: `model_${crypto.randomUUID().slice(0, 8)}`, name, model };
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

export const SEARCH_PROVIDER_OPTIONS: Array<{ value: SearchProviderConfig["provider"]; label: string }> = [
  { value: "semantic_scholar", label: "Semantic Scholar" },
  { value: "semantic_scholar_internal", label: "Semantic Scholar Internal (WAF)" },
  { value: "crossref", label: "CrossRef" },
  { value: "openalex", label: "OpenAlex" },
  { value: "arxiv", label: "arXiv" },
  { value: "pubmed", label: "PubMed" },
  { value: "biorxiv", label: "bioRxiv" },
  { value: "core", label: "CORE" },
];

export const REFERENCE_PROVIDER_OPTIONS: Array<{ value: ReferenceProviderConfig["provider"]; label: string }> = [
  { value: "openalex", label: "OpenAlex" },
  { value: "semantic_scholar_internal", label: "Semantic Scholar Internal (WAF)" },
  { value: "semantic_scholar", label: "Semantic Scholar" },
  { value: "crossref", label: "CrossRef" },
];

export const PDF_SOURCE_OPTIONS: Array<{ value: PdfSourceProviderConfig["provider"]; label: string }> = [
  { value: "oa_direct", label: "OA Direct" },
  { value: "unpaywall", label: "Unpaywall" },
  { value: "scihub", label: "Sci-Hub" },
  { value: "wiley_tdm", label: "Wiley TDM" },
];

/** The connector goes by the name its settings card gives it, in the interface language. */
export function downloadProviderOptions(
  connectorLabel: string,
): Array<{ value: DownloadProviderConfig["provider"]; label: string }> {
  return [
    { value: "browser_extension", label: connectorLabel },
    { value: "fetch", label: "Fetch" },
  ];
}

export const FULLTEXT_PROVIDER_OPTIONS: Array<{ value: FullTextProviderConfig["provider"]; label: string }> = [
  { value: "html_scraper", label: "HTML Scraper" },
  { value: "elsevier_api", label: "Elsevier API" },
  { value: "springer_api", label: "Springer API" },
];

export const OCR_PROVIDER_OPTIONS: Array<{ value: OcrProviderConfig["provider"]; label: string }> = [
  { value: "local_docling", label: "Local Docling" },
  { value: "paddleocr", label: "PaddleOCR" },
  { value: "mineru", label: "MinerU" },
  { value: "glm_ocr", label: "GLM OCR" },
];

export function labelFor<T extends string>(options: Array<{ value: T; label: string }>, value: T): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

export function createSearchProvider(provider: SearchProviderConfig["provider"]): SearchProviderConfig {
  switch (provider) {
    case "semantic_scholar":
      return { provider, enabled: true, apiKey: "", timeoutMs: 15000 };
    case "semantic_scholar_internal":
      return { provider, enabled: false, proxyUrl: "", timeoutMs: 45000 };
    case "core":
      return { provider, enabled: true, apiKey: "", timeoutMs: 15000 };
    default:
      return { provider, enabled: true, timeoutMs: 15000 } as SearchProviderConfig;
  }
}

export function createPdfSourceProvider(provider: PdfSourceProviderConfig["provider"]): PdfSourceProviderConfig {
  switch (provider) {
    case "scihub":
      return { provider, enabled: true, mirror: "https://sci-hub.se", timeoutMs: 10000, skipHeadValidation: false };
    case "unpaywall":
      return { provider, enabled: true, email: "", timeoutMs: 10000, skipHeadValidation: true };
    case "wiley_tdm":
      return { provider, enabled: true, token: "", timeoutMs: 30000, skipHeadValidation: true };
    case "oa_direct":
      return { provider, enabled: true, skipHeadValidation: false };
  }
}

export function createDownloadProvider(provider: DownloadProviderConfig["provider"]): DownloadProviderConfig {
  return {
    provider,
    enabled: true,
    timeoutMs: provider === "browser_extension" ? 45000 : 30000,
  };
}

export function createFullTextProvider(provider: FullTextProviderConfig["provider"]): FullTextProviderConfig {
  switch (provider) {
    case "elsevier_api":
      return { provider, enabled: true, apiKey: "", insttoken: "", timeoutMs: 30000 };
    case "springer_api":
      return { provider, enabled: true, apiKey: "", timeoutMs: 30000 };
    case "html_scraper":
      return { provider, enabled: true, timeoutMs: 30000, capsolverApiKey: "", browserFallback: false };
  }
}

export function createOcrProvider(provider: OcrProviderConfig["provider"]): OcrProviderConfig {
  switch (provider) {
    case "paddleocr":
      return { provider, enabled: true, serviceUrl: "http://127.0.0.1:8000", token: "", timeoutMs: 600000 };
    case "mineru":
      return {
        provider,
        enabled: true,
        token: "",
        modelVersion: "vlm",
        apiUrl: "https://mineru.net/api/v4",
        timeoutMs: 180000,
      };
    case "glm_ocr":
      return { provider, enabled: true, apiKey: "", timeoutMs: 60000 };
    case "local_docling":
      return { provider, enabled: true, confidenceThreshold: 0.25, enableTableRecognition: true };
  }
}
