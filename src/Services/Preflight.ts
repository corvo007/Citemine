import type { LlmProvider, RuntimeSettings } from "@/Types/Settings";
import { roleModelId, unconfiguredRolesDetailsSchema, type LlmRoleName } from "@/Types/ModelRoles";
import { BadRequestError } from "@/Lib/ApiError";
import { getHealthStatus } from "@/Lib/ServiceHealth";
import { getSettings, isReindexRequired } from "@/Services/Settings";

interface PreflightError {
  category: string;
  message: string;
}

type RunMode = "local" | "online" | "hybrid" | "deep_research";

const ROLES_HINT =
  "choose a model for each in Settings → Model roles, or `citemine settings set llm <role> <model id>`";

/** The model roles a run calls. The planner names every run; the summarizer is optional everywhere. */
function rolesCalled(searchMode: RunMode, listOnly: boolean): LlmRoleName[] {
  if (searchMode === "deep_research") return ["planner", "coordinator", "researcher", "evaluator", "writer"];
  return listOnly ? ["planner"] : ["planner", "answer"];
}

function roleConfig(settings: RuntimeSettings, role: LlmRoleName): LlmProvider | undefined {
  if (role === "planner" || role === "answer" || role === "summarizer") return settings.llm[role];
  return settings.llm.deepResearch[role];
}

/**
 * Checks the roles a run calls: each needs a model of its own (nothing falls back to another role's),
 * and that model's provider needs an address and a key. Returns the roles that have no model.
 */
function checkRoles(settings: RuntimeSettings, roles: readonly LlmRoleName[], errors: PreflightError[]): LlmRoleName[] {
  const unconfigured = roles.filter((role) => roleModelId(settings.llmRoleAssignments, role).length === 0);
  if (unconfigured.length > 0) {
    errors.push({ category: "Model roles", message: `no model for ${unconfigured.join(", ")} — ${ROLES_HINT}` });
  }
  for (const role of roles) {
    const config = roleConfig(settings, role);
    if (unconfigured.includes(role) || config == null) continue;
    if (config.apiKey.length === 0 || config.baseUrl.length === 0) {
      errors.push({ category: `LLM (${role})`, message: "API key or baseUrl not configured" });
    }
  }
  return unconfigured;
}

/** One error for everything a run is missing; `details.unconfiguredRoles` lets the client link to the roles. */
function refuse(errors: PreflightError[], unconfigured: LlmRoleName[], what: string): void {
  if (errors.length === 0) return;
  const detail = errors.map((e) => `  - ${e.category}: ${e.message}`).join("\n");
  throw new BadRequestError(
    `Cannot start ${what}:\n${detail}\n\nRun 'citemine settings set <section>' or 'citemine settings preset apply <name>' to configure.`,
    unconfigured.length > 0 ? unconfiguredRolesDetailsSchema.parse({ unconfiguredRoles: unconfigured }) : undefined,
  );
}

/**
 * Validate that required provider categories have at least one enabled provider
 * before starting a query. Throws with a descriptive error listing all issues.
 */
export function preflightCheck(
  settings: RuntimeSettings,
  searchMode: RunMode,
  options?: { listOnly?: boolean; ftsOnly?: boolean },
): void {
  const errors: PreflightError[] = [];
  const isDR = searchMode === "deep_research";

  const enabledLlmProviders = settings.llmProviders.filter((p) => p.enabled !== false);
  if (enabledLlmProviders.length === 0) {
    errors.push({ category: "LLM Providers", message: "No LLM providers configured or enabled" });
  }

  const unconfigured = checkRoles(settings, rolesCalled(searchMode, options?.listOnly === true), errors);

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

  refuse(errors, unconfigured, "query");
}

/** The preflight on the current settings, for a route to refuse a run before it creates or clears anything. */
export function preflightRun(searchMode: RunMode, options: { listOnly: boolean }): void {
  preflightCheck(getSettings(), searchMode, { listOnly: options.listOnly, ftsOnly: isReindexRequired() });
}

/** A follow-up answers with the answer role; it is refused before the turn is created when that has no model. */
export function preflightFollowUp(): void {
  const errors: PreflightError[] = [];
  refuse(errors, checkRoles(getSettings(), ["answer"], errors), "follow-up");
}
