/** Re-decomposition: turning evaluator gaps or user guidance into new research sub-questions. */

import { log } from "@/Lib/Logger";
import { errorText } from "@/Lib/Errors/ErrorContext";
import { ServiceDownError } from "@/Lib/Errors/ServiceHealth";
import { chatWithTools, type ToolSpec } from "@/Providers/LLM";
import { buildCoordinatorPrompt } from "@/Services/Query/DeepResearch/Prompts";
import { capResearchTasks } from "@/Services/Query/DeepResearch/RoundPlanning";
import {
  decompositionResultSchema,
  researchTaskSchema,
  type ResearchStatus,
  type ResearchTask,
  type EvaluationResult,
} from "@/Types/DeepResearch";
import { jsonrepair } from "jsonrepair";
import type { LlmProvider } from "@/Types/Settings";
import { formatVerificationTarget, targetsOverlap } from "@/Services/Query/DeepResearch/VerificationLedger";
import type { VerificationWork } from "@/Services/Query/DeepResearch/VerificationLedger";

// ── Re-decompose ────────────────────────────────────────────

/** Tool spec for structured decomposition output via tool calling. */
const SUBMIT_DECOMPOSITION_TOOL: ToolSpec = {
  name: "submit_decomposition",
  description: "Submit your decomposition of the research gaps into new sub-questions with search strategies.",
  parameters: decompositionResultSchema.toJSONSchema() as Record<string, unknown>,
};

export async function redecompose(
  question: string,
  existingStatuses: ResearchStatus[],
  evaluation: EvaluationResult,
  config: LlmProvider,
  signal?: AbortSignal,
  verificationWork: VerificationWork[] = [],
): Promise<ResearchTask[]> {
  const sections = [
    `# Original Question\n${question}\n`,
    `# Completed Research\n`,
    ...existingStatuses.map((s) => `- ${s.subQuestion}: ${s.papersIngested} papers ingested. ${s.summary}`),
  ];
  if (evaluation.overallAssessment.length > 0) {
    sections.push(`\n# Evaluator Assessment\n${evaluation.overallAssessment}`);
  }
  if (verificationWork.length > 0) {
    sections.push(`\n# Verification Target Manifest`);
    for (const work of verificationWork) {
      const target = formatVerificationTarget(work.target);
      sections.push(
        `- ${work.id} [${work.blocking ? "BLOCKING" : "non-blocking"}] target=${target}`,
        ...work.claims.map((claim) => `  claim: ${claim}`),
        ...work.queries.map((query) => `  exactQuery: ${query}`),
      );
    }
  }
  sections.push(
    `\n# Identified Gaps\n`,
    ...evaluation.gaps.map((g) => `- ${g.subQuestion}: ${g.reason}`),
    `\n# Task`,
    `For each verification manifest target that a task genuinely covers, include its ID in that task's coversVerificationTargets array. Each target ID may be assigned to at most one task. Preserve the listed exactQuery strings in that task's searchQueries. Blocking targets must be covered, whereas non-blocking targets may be omitted when they do not justify another agent. Do not create a second task for a target already covered by a broader gap task.`,
    `Generate new research tasks for the gaps above. You MUST call the submit_decomposition tool, and do NOT output text.`,
  );
  const prompt = sections.join("\n");

  try {
    const resp = await chatWithTools(
      [
        { role: "system", content: buildCoordinatorPrompt() },
        { role: "user", content: prompt },
      ],
      [SUBMIT_DECOMPOSITION_TOOL],
      config,
      signal,
    );
    const toolCall = resp.toolCalls.find((c) => c.name === "submit_decomposition");
    if (toolCall != null) {
      const parsed = decompositionResultSchema.safeParse(JSON.parse(jsonrepair(toolCall.arguments)));
      if (parsed.success) {
        const declaredCounts = new Map<string, number>();
        for (const task of parsed.data.subQuestions) {
          for (const id of new Set(task.coversVerificationTargets ?? [])) {
            declaredCounts.set(id, (declaredCounts.get(id) ?? 0) + 1);
          }
        }
        const invalidBlockingTargets = verificationWork.filter(
          (work) => work.blocking && declaredCounts.get(work.id) !== 1,
        );
        const duplicateTargets = [...declaredCounts.entries()].filter(([, count]) => count > 1);
        if (invalidBlockingTargets.length === 0 && duplicateTargets.length === 0) {
          return capResearchTasks(parsed.data.subQuestions, "Redecompose");
        }
        log.warn(
          { module: "DR" },
          `Redecompose rejected: blocking target coverage invalid (${invalidBlockingTargets.map((work) => work.id).join(", ") || "none"}); duplicate target IDs (${duplicateTargets.map(([id]) => id).join(", ") || "none"})`,
        );
      }
      if (!parsed.success) {
        log.warn(
          { module: "DR" },
          `Redecompose tool call schema validation failed: ${parsed.error.message.slice(0, 100)}`,
        );
      }
    }
  } catch (err) {
    if (
      signal?.aborted === true ||
      (err instanceof Error && err.name === "AbortError") ||
      err instanceof ServiceDownError
    ) {
      throw err;
    }
    log.warn({ module: "DR" }, `Redecompose failed: ${errorText(err).slice(0, 100)}`);
  }

  // Fallback: create tasks from evaluation gaps directly
  log.warn({ module: "DR" }, "Redecompose using gap-based fallback tasks");
  const fallbackTasks = evaluation.gaps.map((gap) => {
    const coversVerificationTargets = verificationWork
      .filter((work) => {
        const workTarget = work.target;
        return (
          workTarget != null && (gap.verificationTargets ?? []).some((target) => targetsOverlap(workTarget, target))
        );
      })
      .map((work) => work.id);
    return researchTaskSchema.parse({
      subQuestion: gap.subQuestion,
      searchQueries: [gap.subQuestion],
      coversVerificationTargets: coversVerificationTargets.length > 0 ? coversVerificationTargets : undefined,
    });
  });
  return capResearchTasks(fallbackTasks, "Redecompose fallback");
}

/** Strip markdown code fences from LLM JSON output */
export function stripMarkdownFences(text: string): string {
  return text.replace(/^```(?:json)?\s*/m, "").replace(/\s*```\s*$/m, "");
}
