import type { RuntimeSettings } from "@/Types/Settings";
import { BadRequestError } from "@/Lib/ApiError";
import { getHealthStatus } from "@/Lib/ServiceHealth";

interface PreflightError {
  category: string;
  message: string;
}

/**
 * Validate that required provider categories have at least one enabled provider
 * before starting a query. Throws with a descriptive error listing all issues.
 */
export function preflightCheck(
  settings: RuntimeSettings,
  searchMode: "local" | "online" | "hybrid" | "deep_research",
  options?: { listOnly?: boolean; ftsOnly?: boolean },
): void {
  const errors: PreflightError[] = [];
  const isDR = searchMode === "deep_research";

  const enabledLlmProviders = settings.llmProviders.filter((p) => p.enabled !== false);
  if (enabledLlmProviders.length === 0) {
    errors.push({ category: "LLM Providers", message: "No LLM providers configured or enabled" });
  }

  const checkLlm = (role: string, cfg: { apiKey: string; baseUrl: string }): void => {
    if (cfg.apiKey.length === 0 || cfg.baseUrl.length === 0) {
      errors.push({ category: `LLM (${role})`, message: "API key or baseUrl not configured" });
    }
  };

  checkLlm("planner", settings.llm.planner);
  if (options?.listOnly !== true) {
    checkLlm("answer", settings.llm.answer);
  }

  if (isDR) {
    checkLlm("summarizer", settings.llm.summarizer);
    checkLlm("dr:coordinator", settings.llm.deepResearch.coordinator);
    checkLlm("dr:researcher", settings.llm.deepResearch.researcher);
    checkLlm("dr:evaluator", settings.llm.deepResearch.evaluator);
    checkLlm("dr:writer", settings.llm.deepResearch.writer);
  }

  // Embedding not needed in FTS-only mode (reindex in progress)
  if (options?.ftsOnly !== true) {
    if (settings.embedding.baseUrl.length === 0) {
      errors.push({ category: "Embedding", message: "baseUrl not configured" });
    }
    const embDown = getHealthStatus("embedding");
    if (embDown != null) errors.push({ category: "Embedding", message: `Service down: ${embDown}` });
  }
  if (settings.reranker.baseUrl.length === 0) {
    errors.push({ category: "Reranker", message: "baseUrl not configured" });
  }
  const rrDown = getHealthStatus("reranker");
  if (rrDown != null) errors.push({ category: "Reranker", message: `Service down: ${rrDown}` });

  // Online/hybrid modes need search + download + OCR
  if (searchMode === "online" || searchMode === "hybrid" || isDR) {
    const enabledSearch = settings.onlineSearch.searchProviders.filter((p) => p.enabled);
    if (enabledSearch.length === 0) {
      errors.push({ category: "Search", message: "No search providers enabled" });
    }

    const enabledDownload = settings.onlineSearch.downloadProviders.filter((p) => p.enabled);
    if (enabledDownload.length === 0) {
      errors.push({ category: "Download", message: "No download providers enabled" });
    }

    const enabledOcr = settings.ocr.providers.filter((p) => p.enabled);
    if (enabledOcr.length === 0) {
      errors.push({ category: "OCR", message: "No OCR providers enabled" });
    }

    const enabledPdfSource = settings.onlineSearch.pdfSourceProviders.filter((p) => p.enabled);
    if (enabledPdfSource.length === 0) {
      errors.push({ category: "PDF Source", message: "No PDF source providers enabled" });
    }

    const enabledFullText = settings.onlineSearch.fullTextProviders.filter((p) => p.enabled);
    if (enabledFullText.length === 0) {
      errors.push({ category: "FullText", message: "No fulltext extraction providers enabled" });
    }
  }

  if (errors.length > 0) {
    const detail = errors.map((e) => `  - ${e.category}: ${e.message}`).join("\n");
    throw new BadRequestError(
      `Cannot start query:\n${detail}\n\nRun 'citemine settings set <section>' or 'citemine settings preset apply <name>' to configure.`,
    );
  }
}
