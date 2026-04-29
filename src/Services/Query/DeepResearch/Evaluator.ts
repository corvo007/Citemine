import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { EVALUATOR_TOOLS, executeTool } from "./Tools";
import { evaluatorTodoOutputSchema, type EvaluationResult, type ResearchStatus } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import type { DeepResearchConfig } from "@/Types/DeepResearch";
import { buildEvaluatorPrompt } from "./Prompts";
import { TodoState } from "./TodoState";
import { log } from "@/Lib/Logger";

export async function runEvaluator(
  question: string,
  agentStatuses: ResearchStatus[],
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
): Promise<EvaluationResult> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_progress", { phase: "evaluating" });

  // Create a fresh TodoState for this agent
  const todoState = new TodoState();
  ctx.todoState = todoState;

  const evaluatorSummaryPrompt =
    "SYSTEM: All tasks complete. Write a synthesis readiness assessment for the Writer agent. " +
    "Help it understand which claims are solid, which are disputed, and what narrative structure the evidence supports. " +
    "Include: (1) per-sub-question coverage and confidence, (2) cross-cutting contradictions or debates, " +
    "(3) recommendations for emphasis and narrative arc. Be specific — cite paper IDs.";

  const result = await runAgentLoop({
    systemPrompt: buildEvaluatorPrompt(),
    userMessage: formatEvaluatorTask(question, agentStatuses),
    tools: EVALUATOR_TOOLS,
    config,
    ctx,
    maxSteps: drConfig.maxEvaluatorSteps,
    terminalTools: [],
    executeTool,
    summaryPrompt: evaluatorSummaryPrompt,
  });

  // Primary: extract evaluation from todo completedOutputs + free-text assessment
  if (result.todoState != null) {
    const evaluation = extractEvaluation(result.todoState);
    if (evaluation != null) {
      // Use agent's free-text assessment if available (richer than code-generated summary)
      if (result.lastResponse?.text != null && result.lastResponse.text.length > 0) {
        evaluation.overallAssessment = result.lastResponse.text;
      }
      emit("dr_agent_done", { agentId: ctx.agentId, stats: result.stats });
      emit("dr_evaluation", {
        sufficient: evaluation.sufficient,
        gaps: evaluation.gaps.map((g) => g.subQuestion),
        conflictCount: evaluation.conflicts.length,
      });
      return evaluation;
    }
  }

  emit("dr_agent_done", { agentId: ctx.agentId, stats: result.stats });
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
function extractEvaluation(todoState: TodoState): EvaluationResult | null {
  const completed = todoState.completedOutputs();
  if (completed.length === 0) return null;

  const coverage: Record<string, "adequate" | "insufficient" | "missing"> = {};
  const gaps: Array<{ subQuestion: string; reason: string }> = [];
  const conflicts: Array<{ claim: string; supportingEvidence: string[]; contradictingEvidence: string[] }> = [];
  const verifiedClaims: Array<{ claim: string; corroboratingPaperIds: string[] }> = [];
  const unverifiedClaims: Array<{ claim: string; verificationQuery?: string; reason?: string }> = [];
  const allKeyPaperIds = new Set<string>();

  let parsedCount = 0;

  for (const item of completed) {
    if (item.status === "skipped") {
      // Skipped sub-question → missing coverage
      coverage[item.id] = "missing";
      gaps.push({ subQuestion: item.id, reason: item.skipReason ?? "Evaluator skipped this sub-question" });
      continue;
    }
    if (item.output == null) continue;

    const parsed = evaluatorTodoOutputSchema.safeParse(item.output);
    if (!parsed.success) {
      log.warn(
        { module: "Evaluator" },
        `Failed to parse todo output for "${item.id}": ${parsed.error.message.slice(0, 100)}`,
      );
      continue;
    }
    parsedCount++;

    const data = parsed.data;
    coverage[item.id] = data.covered ? "adequate" : "insufficient";
    for (const pid of data.keyPaperIds) allKeyPaperIds.add(pid);

    if (!data.covered) {
      gaps.push({
        subQuestion: item.id,
        reason: data.missingAspects.join("; ") || "Insufficient coverage",
      });
    }

    // Collect conflicts
    if (data.conflicts != null) {
      for (const c of data.conflicts) {
        conflicts.push({
          claim: c.claim,
          supportingEvidence: c.papers.slice(0, Math.ceil(c.papers.length / 2)),
          contradictingEvidence: c.papers.slice(Math.ceil(c.papers.length / 2)),
        });
      }
    }

    // Extended CoVe: collect verified/unverified claims
    if (data.verifiedClaims != null) verifiedClaims.push(...data.verifiedClaims);
    if (data.unverifiedClaims != null) unverifiedClaims.push(...data.unverifiedClaims);
  }

  if (parsedCount === 0) return null;

  // Sufficiency: all sub-questions adequate + verified claims ratio
  const allAdequate = Object.values(coverage).every((v) => v === "adequate");
  const totalClaims = verifiedClaims.length + unverifiedClaims.length;
  const verifiedRatio = totalClaims > 0 ? verifiedClaims.length / totalClaims : 1;
  const sufficient = allAdequate && verifiedRatio >= 0.5;

  // Build assessment summary
  const assessmentParts = [
    `Coverage: ${Object.entries(coverage)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ")}`,
    gaps.length > 0 ? `Gaps: ${gaps.map((g) => g.subQuestion).join("; ")}` : "No gaps",
    conflicts.length > 0 ? `${conflicts.length} conflicts found` : "No conflicts",
  ];
  if (totalClaims > 0) {
    assessmentParts.push(
      `Verified ${verifiedClaims.length}/${totalClaims} key claims (${(verifiedRatio * 100).toFixed(0)}%)`,
    );
  }

  return {
    sufficient,
    coverage,
    gaps,
    conflicts,
    overallAssessment: assessmentParts.join(". "),
    keyPaperIds: allKeyPaperIds.size > 0 ? [...allKeyPaperIds] : undefined,
    verifiedClaims: verifiedClaims.length > 0 ? verifiedClaims : undefined,
    unverifiedClaims: unverifiedClaims.length > 0 ? unverifiedClaims : undefined,
  };
}

function formatEvaluatorTask(question: string, statuses: ResearchStatus[]): string {
  const parts = [`# Research Question\n${question}\n`, `# Research Agent Reports\n`];
  for (const s of statuses) {
    parts.push(`## ${s.subQuestion}\n${s.summary}\n`);
  }
  parts.push(`# Your Task`);
  parts.push(`Create a todo plan with one item per sub-question. For each item:`);
  parts.push(`1. Check coverage (search_library + get_paper_details)`);
  parts.push(`2. If adequate: extract and cross-verify key claims`);
  parts.push(`3. Call manage_todo(check) with structured output`);
  return parts.join("\n");
}
