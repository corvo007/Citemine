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
  searchMode: "local" | "online" | "hybrid",
  options?: { listOnly?: boolean; ftsOnly?: boolean },
): void {
  const errors: PreflightError[] = [];

  // LLM roles: planner always required; answer only when not list-only mode.
  // Check both apiKey AND baseUrl — empty baseUrl on OpenAI SDK silently falls
  // back to api.openai.com, masking the unconfigured state with a generic 401.
  if (settings.llm.planner.apiKey.length === 0 || settings.llm.planner.baseUrl.length === 0) {
    errors.push({ category: "LLM (planner)", message: "API key or baseUrl not configured" });
  }
  if (
    options?.listOnly !== true &&
    (settings.llm.answer.apiKey.length === 0 || settings.llm.answer.baseUrl.length === 0)
  ) {
    errors.push({ category: "LLM (answer)", message: "API key or baseUrl not configured" });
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
    throw new BadRequestError(
      `Cannot start query:\n${detail}\n\nRun 'citemine settings set <section>' or 'citemine settings preset apply <name>' to configure.`,
    );
  }
}
