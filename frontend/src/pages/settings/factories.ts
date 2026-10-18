import type {
  DownloadProviderConfig,
  FullTextProviderConfig,
  OcrProviderConfig,
  PdfSourceProviderConfig,
  SearchProviderConfig,
} from "@/types/api";

/**
 * Assign a stable client-side id to a freshly added/discovered model. The backend's ensureIds
 * preserves non-empty ids, so a role assignment can target the new model immediately — without
 * waiting for a save round-trip to mint an id (which would otherwise leave the role unbound).
 */
export function newModelId(): string {
  return `model_${crypto.randomUUID().slice(0, 8)}`;
}

export const SEARCH_PROVIDER_OPTIONS: Array<{ value: SearchProviderConfig["provider"]; label: string }> = [
  { value: "semantic_scholar", label: "Semantic Scholar" },
  { value: "semantic_scholar_internal", label: "Semantic Scholar Internal (WAF)" },
  { value: "crossref", label: "CrossRef" },
  { value: "openalex", label: "OpenAlex" },
  { value: "arxiv", label: "arXiv" },
  { value: "pubmed", label: "PubMed" },
  { value: "biorxiv", label: "bioRxiv" },
  { value: "google_scholar", label: "Google Scholar" },
  { value: "core", label: "CORE" },
];

export const PDF_SOURCE_OPTIONS: Array<{ value: PdfSourceProviderConfig["provider"]; label: string }> = [
  { value: "oa_direct", label: "OA Direct" },
  { value: "unpaywall", label: "Unpaywall" },
  { value: "scihub", label: "Sci-Hub" },
  { value: "wiley_tdm", label: "Wiley TDM" },
];

export const DOWNLOAD_PROVIDER_OPTIONS: Array<{ value: DownloadProviderConfig["provider"]; label: string }> = [
  { value: "browser_extension", label: "Edge / Chrome Connector" },
  { value: "fetch", label: "Fetch" },
  { value: "browser", label: "Browser" },
];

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
    case "google_scholar":
      return { provider, enabled: true, timeoutMs: 30000 };
    case "semantic_scholar_browser":
      return { provider, enabled: false, timeoutMs: 30000 };
    case "arxiv_browser":
      return { provider, enabled: false, timeoutMs: 30000 };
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
    timeoutMs: provider === "browser_extension" ? 240000 : provider === "browser" ? 60000 : 30000,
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
      return { provider, enabled: true, serviceUrl: "http://127.0.0.1:8000", token: "", timeoutMs: 30000 };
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
