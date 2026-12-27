import { findModelEntry, type LlmProvider, type RuntimeSettings } from "@/Types/Settings";
import { roleModelId, type LlmRoleName } from "@/Types/ModelRoles";
import { preflightRefusalDetailsSchema, type PreflightProblem } from "@/Types/Preflight";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import { getHealthStatus } from "@/Lib/Errors/ServiceHealth";
import {
  findDownloadProvider,
  findFullTextProvider,
  findOcrProvider,
  findPdfSourceProvider,
  findSearchProvider,
} from "@/Lib/ProviderRouting/ProviderRegistry";
import { getSettings, isReindexRequired } from "@/Services/Settings";

type RunMode = "local" | "online" | "hybrid" | "deep_research";

const ROLES_HINT =
  "choose a model for each in Settings → Model roles, or `citemine settings set llm <role> <model id>`";

const NONE_ENABLED: Record<Extract<PreflightProblem, { kind: "noneEnabled" }>["list"], string> = {
  search: "Search: No search providers enabled",
  download: "Download: No download providers enabled",
  pdfSource: "PDF Source: No PDF source providers enabled",
  fullText: "FullText: No fulltext extraction providers enabled",
  ocr: "OCR: No OCR providers enabled",
};

/** The English line of a problem, for the error text the CLI and MCP show. */
function describe(problem: PreflightProblem): string {
  const service = (name: "embedding" | "reranker") => (name === "embedding" ? "Embedding" : "Reranker");
  switch (problem.kind) {
    case "rolesWithoutModel":
      return `Model roles: no model for ${problem.roles.join(", ")} — ${ROLES_HINT}`;
    case "roleServiceIncomplete":
      return `LLM (${problem.role}): baseUrl not configured`;
    case "roleServiceDisabled":
      return `LLM (${problem.role}): its service "${problem.service}" is disabled — enable it or choose another model`;
    case "noLlmService":
      return "LLM Providers: No LLM providers configured or enabled";
    case "serviceUnconfigured":
      return `${service(problem.service)}: baseUrl not configured`;
    case "serviceDown":
      return `${service(problem.service)}: Service down: ${problem.reason}`;
    case "noneEnabled":
      return NONE_ENABLED[problem.list];
  }
}

/** The model roles a run calls. The planner names every run; the judge and the summarizer are optional everywhere. */
function rolesCalled(searchMode: RunMode, listOnly: boolean): LlmRoleName[] {
  if (searchMode === "deep_research") return ["planner", "coordinator", "researcher", "evaluator", "writer"];
  return listOnly ? ["planner"] : ["planner", "answer"];
}

function roleConfig(settings: RuntimeSettings, role: LlmRoleName): LlmProvider | undefined {
  if (role === "planner" || role === "answer" || role === "judge" || role === "summarizer") return settings.llm[role];
  return settings.llm.deepResearch[role];
}

/**
 * Checks the roles a run calls: each needs a model of its own (nothing falls back to another role's),
 * on a service that is enabled and has an address.
 */
function checkRoles(settings: RuntimeSettings, roles: readonly LlmRoleName[], problems: PreflightProblem[]): void {
  const unconfigured = roles.filter((role) => roleModelId(settings.llmRoleAssignments, role).length === 0);
  if (unconfigured.length > 0) problems.push({ kind: "rolesWithoutModel", roles: unconfigured });
  for (const role of roles) {
    if (unconfigured.includes(role)) continue;
    const { provider } = findModelEntry(settings.llmProviders, roleModelId(settings.llmRoleAssignments, role));
    if (provider.enabled === false) {
      problems.push({ kind: "roleServiceDisabled", role, service: provider.name });
      continue;
    }
    const config = roleConfig(settings, role);
    if (config == null) continue;
    if (config.baseUrl.length === 0) problems.push({ kind: "roleServiceIncomplete", role });
  }
}

/** One error for everything a run is missing; `details.problems` lets the client word and link each. */
function refuse(problems: PreflightProblem[], what: string): void {
  if (problems.length === 0) return;
  const detail = problems.map((problem) => `  - ${describe(problem)}`).join("\n");
  throw new BadRequestError(
    `Cannot start ${what}:\n${detail}\n\nRun 'citemine settings set <section>' or 'citemine settings preset apply <name>' to configure.`,
    preflightRefusalDetailsSchema.parse({ problems }),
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
  const problems: PreflightProblem[] = [];
  const isDR = searchMode === "deep_research";

  const enabledLlmProviders = settings.llmProviders.filter((p) => p.enabled !== false);
  if (enabledLlmProviders.length === 0) problems.push({ kind: "noLlmService" });

  checkRoles(settings, rolesCalled(searchMode, options?.listOnly === true), problems);

  // Embedding is only skippable in FTS-only quick search during reindex; Deep Research always ingests
  // and embeds papers and must not degrade silently (docs/plans/2026-04-29-http-retry-middleware-redesign.md).
  if (isDR || options?.ftsOnly !== true) {
    if (settings.embedding.baseUrl.length === 0) problems.push({ kind: "serviceUnconfigured", service: "embedding" });
    const embDown = getHealthStatus("embedding");
    if (embDown != null) problems.push({ kind: "serviceDown", service: "embedding", reason: embDown });
  }
  if (settings.reranker.baseUrl.length === 0) problems.push({ kind: "serviceUnconfigured", service: "reranker" });
  const rrDown = getHealthStatus("reranker");
  if (rrDown != null) problems.push({ kind: "serviceDown", service: "reranker", reason: rrDown });

  // Online/hybrid modes need search + download + OCR (enabled AND currently registered)
  if (searchMode === "online" || searchMode === "hybrid" || isDR) {
    const online = settings.onlineSearch;
    if (!online.searchProviders.some((p) => p.enabled && findSearchProvider(p.provider) != null)) {
      problems.push({ kind: "noneEnabled", list: "search" });
    }
    if (!online.downloadProviders.some((p) => p.enabled && findDownloadProvider(p.provider) != null)) {
      problems.push({ kind: "noneEnabled", list: "download" });
    }
    if (!settings.ocr.providers.some((p) => p.enabled && findOcrProvider(p.provider) != null)) {
      problems.push({ kind: "noneEnabled", list: "ocr" });
    }
    if (!online.pdfSourceProviders.some((p) => p.enabled && findPdfSourceProvider(p.provider) != null)) {
      problems.push({ kind: "noneEnabled", list: "pdfSource" });
    }
    if (
      !online.fullTextProviders.some(
        (p) => p.enabled && (p.provider === "html_scraper" || findFullTextProvider(p.provider) != null),
      )
    ) {
      problems.push({ kind: "noneEnabled", list: "fullText" });
    }
  }

  refuse(problems, "query");
}

/** The preflight on the current settings, for a route to refuse a run before it creates or clears anything. */
export function preflightRun(searchMode: RunMode, options: { listOnly: boolean }): void {
  preflightCheck(getSettings(), searchMode, { listOnly: options.listOnly, ftsOnly: isReindexRequired() });
}

/** A follow-up answers with the answer role; it is refused before the turn is created when that has no model. */
export function preflightFollowUp(): void {
  const problems: PreflightProblem[] = [];
  checkRoles(getSettings(), ["answer"], problems);
  refuse(problems, "follow-up");
}
