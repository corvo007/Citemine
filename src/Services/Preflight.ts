import type { RuntimeSettings } from "@/Types/Settings";
import { BadRequestError } from "@/Lib/ApiError";

interface PreflightError {
  category: string;
  message: string;
}

/**
 * Validate that required provider categories have at least one enabled provider
 * before starting a query. Throws with a descriptive error listing all issues.
 */
export function preflightCheck(settings: RuntimeSettings, searchMode: "local" | "online" | "hybrid"): void {
  const errors: PreflightError[] = [];

  // LLM roles: planner + answer always required; classifier needed for online/hybrid
  if (settings.llm.planner.apiKey.length === 0) {
    errors.push({ category: "LLM (planner)", message: "API key not configured" });
  }
  if (settings.llm.answer.apiKey.length === 0) {
    errors.push({ category: "LLM (answer)", message: "API key not configured" });
  }
  if ((searchMode === "online" || searchMode === "hybrid") && settings.llm.classifier.apiKey.length === 0) {
    errors.push({ category: "LLM (classifier)", message: "API key not configured" });
  }

  // Embedding + reranker base URLs
  if (settings.embedding.baseUrl.length === 0) {
    errors.push({ category: "Embedding", message: "baseUrl not configured" });
  }
  if (settings.reranker.baseUrl.length === 0) {
    errors.push({ category: "Reranker", message: "baseUrl not configured" });
  }

  // Online/hybrid modes need search + download + OCR
  if (searchMode === "online" || searchMode === "hybrid") {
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
  }

  if (errors.length > 0) {
    const detail = errors.map((e) => `  - ${e.category}: ${e.message}`).join("\n");
    throw new BadRequestError(`Cannot start query:\n${detail}`);
  }
}
