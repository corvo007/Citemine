import { runAgentLoop } from "@/Services/Query/DeepResearch/AgentLoop";
import { type ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { EVALUATOR_TOOLS, resolveTools } from "@/Services/Query/DeepResearch/ToolSpecs";
import { executeTool } from "@/Services/Query/DeepResearch/Tools";
import {
  evaluatorTodoOutputSchema,
  resolvedVerificationTargetSchema,
  type EvaluationResult,
  type ResearchStatus,
  type ResearchTask,
  type UnverifiedClaim,
} from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import type { DeepResearchConfig } from "@/Types/DeepResearch";
import { buildEvaluatorPrompt, buildEvaluatorSummaryPrompt } from "./Prompts";
import { TodoState, emitTodoPlan } from "./TodoState";
import { log } from "@/Lib/Logger";
import { parseLlmArgs } from "@/Lib/Models/LlmToolArgs";
import { domainSourcesInPlay, formatSourceActivity } from "./SourceActivity";

function sanitizeEvaluatorTodoOutput(output: unknown, dimensionId: string): unknown {
  if (typeof output !== "object" || output == null || Array.isArray(output)) return output;
  const record = output as Record<string, unknown>;
  const rawResolvedTargets = record["resolvedVerificationTargets"];
  if (!Array.isArray(rawResolvedTargets)) return output;

  const validResolvedTargets = rawResolvedTargets.filter(
    (candidate) => resolvedVerificationTargetSchema.safeParse(candidate).success,
  );
  if (validResolvedTargets.length !== rawResolvedTargets.length) {
    log.warn(
      { module: "Evaluator" },
      `Ignored ${rawResolvedTargets.length - validResolvedTargets.length} malformed resolved verification target(s) for "${dimensionId}"; unresolved ledger entries remain open`,
    );
  }
  return { ...record, resolvedVerificationTargets: validResolvedTargets };
}

export async function runEvaluator(
  question: string,
  agentStatuses: ResearchStatus[],
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  evaluationDimensions?: ResearchTask[],
  priorUnresolvedClaims?: UnverifiedClaim[],
): Promise<EvaluationResult> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_progress", { phase: "evaluating" });

  const stableDimensions =
    evaluationDimensions != null && evaluationDimensions.length > 0
      ? evaluationDimensions
      : agentStatuses.map((status) => ({ subQuestion: status.subQuestion, searchQueries: [] }));

  // Evaluator dimensions are code-owned. The LLM can check/skip them, but cannot replace the plan
  // with one item per Round-2 report or verification task.
  const todoState = new TodoState();
  if (stableDimensions.length > 0) {
    todoState.initializeFixedPlan(
      stableDimensions.map((dimension, index) => ({ id: `D${index + 1}`, description: dimension.subQuestion })),
    );
    emitTodoPlan(emit, ctx.agentId, todoState);
  }
  const evaluatorCtx: ToolContext = {
    ...ctx,
    todoState,
    todoOutputValidator: (itemId, output) =>
      parseLlmArgs(evaluatorTodoOutputSchema, sanitizeEvaluatorTodoOutput(output, itemId)),
  };

  const domainSources = domainSourcesInPlay(question, ctx.evidenceRegistry ?? new Map());
  const result = await runAgentLoop({
    systemPrompt: buildEvaluatorPrompt(domainSources),
    userMessage: formatEvaluatorTask(
      question,
      agentStatuses,
      formatSourceActivity(
        question,
        ctx.domainEvidenceStore.activity.list(),
        ctx.evidenceRegistry ?? new Map(),
        "",
        ctx.domainEvidenceStore.activity.listPaperSearches(),
      ),
      stableDimensions,
      priorUnresolvedClaims,
    ),
    tools: resolveTools(EVALUATOR_TOOLS),
    config,
    ctx: evaluatorCtx,
    maxSteps: drConfig.maxEvaluatorSteps,
    terminalTools: [],
    executeTool,
    summaryPrompt: buildEvaluatorSummaryPrompt(domainSources),
  });

  // Primary: extract evaluation from todo completedOutputs + free-text assessment
  if (result.todoState != null) {
    const evaluation = extractEvaluation(result.todoState, stableDimensions);
    if (evaluation != null) {
      // Preserve the code-derived blocking/source-gap summary even when the agent provides a
      // richer narrative assessment. The structured suffix is deterministic and cannot omit a
      // blocking claim merely because the free-text summary did not mention it.
      if (result.lastResponse?.text != null && result.lastResponse.text.length > 0) {
        evaluation.overallAssessment = `${result.lastResponse.text}\n\nStructured assessment: ${evaluation.overallAssessment}`;
      }
      emit("dr_agent_done", { agentId: evaluatorCtx.agentId, stats: result.stats });
      emit("dr_evaluation", {
        sufficient: evaluation.sufficient,
        gaps: evaluation.gaps.map((g) => g.subQuestion),
        conflictCount: evaluation.conflicts.length,
        conflicts: evaluation.conflicts,
      });
      return evaluation;
    }
  }

  emit("dr_agent_done", { agentId: evaluatorCtx.agentId, stats: result.stats });
  // Fail-safe: treat as insufficient (triggers re-search)
  log.warn({ module: "Evaluator" }, "Did not produce structured evaluation, treating as insufficient");
  return {
    sufficient: false,
    coverage: {},
    gaps: [{ subQuestion: question, reason: "Evaluator did not complete assessment" }],
    conflicts: [],
    overallAssessment: "Evaluation incomplete",
  };
}

/** Extract EvaluationResult by aggregating per-sub-question todo outputs. */
function extractEvaluation(todoState: TodoState, evaluationDimensions?: ResearchTask[]): EvaluationResult | null {
  const rawCompleted = todoState.completedOutputs();
  const stableDimensions = evaluationDimensions ?? [];
  if (rawCompleted.length === 0 && stableDimensions.length === 0) return null;

  type CompletedItem = ReturnType<TodoState["completedOutputs"]>[number];
  const completed: Array<{ id: string; description: string; item?: CompletedItem }> = [];
  if (stableDimensions.length > 0) {
    const claimedItems = new Set<CompletedItem>();
    for (const [index, dimension] of stableDimensions.entries()) {
      const id = `D${index + 1}`;
      const exactDescription = normalizeDescription(dimension.subQuestion);
      const item = rawCompleted.find(
        (candidate) => !claimedItems.has(candidate) && normalizeDescription(candidate.description) === exactDescription,
      );
      if (item != null) claimedItems.add(item);
      completed.push({ id, description: dimension.subQuestion, item });
    }
    const extras = rawCompleted.filter((item) => !claimedItems.has(item));
    if (extras.length > 0) {
      log.warn(
        { module: "Evaluator" },
        `Ignoring ${extras.length} evaluator todo item(s) outside stable dimensions: ${extras.map((item) => item.id).join(", ")}`,
      );
    }
  } else {
    completed.push(...rawCompleted.map((item) => ({ id: item.id, description: item.description, item })));
  }

  const coverage: Record<string, "adequate" | "insufficient" | "missing"> = {};
  const gaps: EvaluationResult["gaps"] = [];
  const conflicts: Array<{ claim: string; papers: string[] }> = [];
  const verifiedClaims: Array<{ claim: string; corroboratingPaperIds: string[] }> = [];
  const unverifiedClaims: UnverifiedClaim[] = [];
  const resolvedVerificationTargets: NonNullable<EvaluationResult["resolvedVerificationTargets"]> = [];
  const allKeyPaperIds = new Set<string>();

  let parsedCount = 0;

  for (const dimension of completed) {
    const item = dimension.item;
    if (item == null) {
      coverage[dimension.id] = "missing";
      gaps.push({ subQuestion: dimension.description, reason: "Evaluator did not assess this stable dimension" });
      continue;
    }
    if (item.status === "skipped") {
      // Skipped sub-question → missing coverage
      coverage[dimension.id] = "missing";
      gaps.push({
        subQuestion: dimension.description,
        reason: item.skipReason ?? "Evaluator skipped this stable dimension",
      });
      continue;
    }
    if (item.output == null) {
      coverage[dimension.id] = "missing";
      gaps.push({ subQuestion: dimension.description, reason: "Evaluator returned no structured output" });
      continue;
    }

    const parsed = evaluatorTodoOutputSchema.safeParse(sanitizeEvaluatorTodoOutput(item.output, dimension.id));
    if (!parsed.success) {
      log.warn(
        { module: "Evaluator" },
        `Failed to parse todo output for "${dimension.id}": ${parsed.error.message.slice(0, 200)}`,
      );
      coverage[dimension.id] = "missing";
      gaps.push({ subQuestion: dimension.description, reason: "Evaluator output failed schema validation" });
      continue;
    }
    parsedCount++;

    const data = parsed.data;
    coverage[dimension.id] = data.covered ? "adequate" : "insufficient";
    for (const pid of data.keyPaperIds) allKeyPaperIds.add(pid);

    if (!data.covered) {
      const verificationTargets = (data.unverifiedClaims ?? []).flatMap((claim) =>
        claim.blocking === true && claim.target != null ? [claim.target] : [],
      );
      gaps.push({
        subQuestion: dimension.description,
        reason: data.missingAspects.join(", ") || "Insufficient coverage",
        verificationTargets: verificationTargets.length > 0 ? verificationTargets : undefined,
      });
    }

    // Collect conflicts
    if (data.conflicts != null) {
      for (const c of data.conflicts) {
        conflicts.push({ claim: c.claim, papers: c.papers });
      }
    }

    // Extended CoVe: collect verified/unverified claims
    if (data.verifiedClaims != null) verifiedClaims.push(...data.verifiedClaims);
    if (data.unverifiedClaims != null) unverifiedClaims.push(...data.unverifiedClaims);
    if (data.resolvedVerificationTargets != null) {
      resolvedVerificationTargets.push(...data.resolvedVerificationTargets);
    }
  }

  if (parsedCount === 0 && stableDimensions.length === 0) return null;

  // Sufficiency is controlled by stable evaluation dimensions and explicit blocking source gaps.
  // Non-blocking unverified claims remain visible to the Writer/audit, but must not create a new
  // research round by themselves.
  const allAdequate =
    Object.keys(coverage).length === completed.length && Object.values(coverage).every((v) => v === "adequate");
  const totalClaims = verifiedClaims.length + unverifiedClaims.length;
  const verifiedRatio = totalClaims > 0 ? verifiedClaims.length / totalClaims : 1;
  const blockingClaims = unverifiedClaims.filter((claim) => claim.blocking === true);
  const sufficient = allAdequate && blockingClaims.length === 0;

  // Build assessment summary
  const assessmentParts = [
    `Coverage: ${Object.entries(coverage)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ")}`,
    gaps.length > 0 ? `Gaps: ${gaps.map((g) => g.subQuestion).join(" | ")}` : "No gaps",
    conflicts.length > 0 ? `${conflicts.length} conflicts found` : "No conflicts",
  ];
  if (totalClaims > 0) {
    assessmentParts.push(
      `Verified ${verifiedClaims.length}/${totalClaims} key claims (${(verifiedRatio * 100).toFixed(0)}%)`,
    );
  }
  if (blockingClaims.length > 0) assessmentParts.push(`${blockingClaims.length} blocking source gap(s)`);

  return {
    sufficient,
    coverage,
    gaps,
    conflicts,
    overallAssessment: assessmentParts.join(". "),
    keyPaperIds: allKeyPaperIds.size > 0 ? [...allKeyPaperIds] : undefined,
    verifiedClaims: verifiedClaims.length > 0 ? verifiedClaims : undefined,
    unverifiedClaims: unverifiedClaims.length > 0 ? unverifiedClaims : undefined,
    resolvedVerificationTargets: resolvedVerificationTargets.length > 0 ? resolvedVerificationTargets : undefined,
  };
}

function normalizeDescription(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function formatEvaluatorTask(
  question: string,
  statuses: ResearchStatus[],
  sourceActivity: string,
  evaluationDimensions?: ResearchTask[],
  priorUnresolvedClaims?: UnverifiedClaim[],
): string {
  const stableDimensions =
    evaluationDimensions != null && evaluationDimensions.length > 0
      ? evaluationDimensions
      : statuses.map((status) => ({ subQuestion: status.subQuestion, searchQueries: [] }));
  const parts = [`# Research Question\n${question}\n`, `# Stable Evaluation Dimensions\n`];
  for (const [index, dimension] of stableDimensions.entries()) {
    parts.push(`D${index + 1}: ${dimension.subQuestion}`);
  }
  // Reports first: round 2 appends new reports after round 1's, so the prefix cache reuses them. The
  // ledger, which is new each round, follows the reports.
  parts.push(`\n# Research Agent Reports (evidence inputs, not evaluation dimensions)\n`);
  for (const [index, s] of statuses.entries()) {
    parts.push(`## Report R${index + 1}: ${s.subQuestion}\n${s.summary}\n`);
  }
  if (priorUnresolvedClaims != null && priorUnresolvedClaims.length > 0) {
    parts.push(`\n# Prior Unresolved Source Ledger`);
    for (const claim of priorUnresolvedClaims) {
      parts.push(
        `- ${claim.blocking === true ? "BLOCKING" : "non-blocking"} ${JSON.stringify(claim.target ?? null)}: ${claim.claim}`,
      );
    }
    parts.push(
      `For each prior ledger target, either repeat it in unverifiedClaims or emit it in resolvedVerificationTargets with at least one cite-ready corpus paperId. Silence does not resolve a prior source gap.`,
    );
  }
  if (sourceActivity.length > 0) {
    parts.push(`# Source Activity Recorded by Code\n${sourceActivity}\n`);
    parts.push(
      `A source the question names explicitly but this record shows as never queried is a missing-source gap, not an absence of evidence. Query it with the matching tool or report it in missingAspects.\n`,
    );
  }
  parts.push(`# Your Task`);
  parts.push(
    `The fixed todo plan D1..D${stableDimensions.length} is already installed. Do not call manage_todo(plan) and do not create extra items. Check or skip only those preloaded dimensions. Round-2 verification reports are supporting evidence for the original dimensions; never treat a report or verification target as a new evaluation dimension.`,
  );
  parts.push(`For each stable dimension:`);
  parts.push(`1. Check coverage (search_library + get_paper_details)`);
  parts.push(`2. If adequate: extract and cross-verify key claims`);
  parts.push(`3. Call manage_todo(check) with structured output`);
  return parts.join("\n");
}
