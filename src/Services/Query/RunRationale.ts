/** Judging a quick-search run's evidence list in the background and pushing each batch's rationales to the evidence panel. */

import { log } from "@/Lib/Logger";
import { type PipelineContext } from "@/Lib/Pipeline/PipelineContext";
import { PID } from "@/Lib/Pipeline/Tracer";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import type { TokenUsage } from "@/Providers/LLM/Types";
import { setQueryConcepts, setQueryRationaleNotice } from "@/Services/Query/QueryRepository";
import { type EvidenceConcepts, type EvidenceRationaleNotice } from "@/Types/EvidenceRationale";
import type { LlmProvider } from "@/Types/Settings";
import type { QuestionAnalysis } from "@/Types/Query";
import type { CitedPaper } from "@/Types/Library";
import { canExplain, startQuestionAspects, explainEvidence } from "@/Services/Query/EvidenceRationale";

/** A run's explanations: created before retrieval, fed the plan's concepts, run once its passages are saved. */
export interface RunRationale {
  /** Saves and sends the retrieval concepts the client matches in each passage; the planner's reading of the question grades the passages. */
  useConcepts(concepts: EvidenceConcepts, analysis?: QuestionAnalysis): void;
  /**
   * Explains the run's saved passages, sending each batch as it lands; a model that cannot be called or a
   * failed batch is a notice, not a failure, and leaves those passages without a verdict.
   */
  explain(pipeline: PipelineContext, count: number): Promise<void>;
}

/**
 * Saves the notice with the run and sends it for the top of the evidence list, where a reopened run
 * shows it too; the run log keeps it beside the stage it hit.
 */
function notify(pipeline: PipelineContext, queryId: string, write: SseWriter, notice: EvidenceRationaleNotice): void {
  log.warn({ module: "EvidenceRationale" }, notice.message);
  setQueryRationaleNotice(queryId, notice);
  void write("evidence_rationale_notice", notice);
  pipeline.progress.stage(
    "degradation",
    "progress",
    notice.code === "evidence_rationale_failed"
      ? {
          code: notice.code,
          message: notice.message,
          metrics: { count: notice.count },
          ...(notice.error != null ? { error: notice.error } : {}),
        }
      : notice,
  );
}

export function startRunRationale(input: {
  queryId: string;
  question: string;
  cited: readonly CitedPaper[];
  /** The judge role; absent when no model is chosen for it. */
  config: LlmProvider | undefined;
  /** Judge batches in flight at once. */
  concurrency: number;
  write: SseWriter;
  signal: AbortSignal | undefined;
  /** Stops unfinished explanations after the answer without cancelling the search. */
  stopSignal: AbortSignal;
}): RunRationale {
  const signal = input.signal == null ? input.stopSignal : AbortSignal.any([input.signal, input.stopSignal]);
  const tokens = { input: 0, output: 0 };
  const countTokens = (usage: TokenUsage) => {
    tokens.input += usage.inputTokens;
    tokens.output += usage.outputTokens;
  };
  const config = canExplain(input.config) ? input.config : null;
  // Asked once the plan's concepts are known, so the aspects can leave them out; done long before the passages are.
  let aspects: Promise<string[]> | null = null;
  let analysis: QuestionAnalysis | undefined;
  const askAspects = (concepts: EvidenceConcepts) =>
    config != null
      ? startQuestionAspects(input.queryId, input.question, concepts, config, input.write, signal, countTokens)
      : null;
  return {
    useConcepts(concepts, questionAnalysis) {
      analysis = questionAnalysis;
      setQueryConcepts(input.queryId, concepts);
      void input.write("evidence_concepts", { concepts });
      aspects ??= askAspects(concepts);
    },
    async explain(pipeline, count) {
      aspects ??= askAspects([]);
      if (config == null || aspects == null) {
        notify(pipeline, input.queryId, input.write, {
          code: "evidence_rationale_unavailable",
          message: "No judge model configured; passages are listed without explanations",
        });
        return;
      }
      pipeline.checkAbort();
      pipeline.progress.stage("explaining", "start", {
        code: "explaining",
        message: `Explaining why ${count} passages are relevant`,
        metrics: { count },
      });
      const span = pipeline.tracer.startSpan("explaining", { kind: "llm", pid: PID.PIPELINE, tid: 1 });
      pipeline.startTimer("explaining");
      span.setAttr("model", config.model);
      try {
        const outcome = await explainEvidence({
          ...input,
          count,
          config,
          analysis,
          aspects: await aspects,
          signal,
          onUsage: countTokens,
        });
        pipeline.checkAbort();
        span.setAttr("passages", outcome.passages);
        span.setAttr("explained", outcome.explained);
        span.setAttr("failed", outcome.failed);
        if (outcome.failed > 0) {
          span.setStatus("degraded");
          notify(pipeline, input.queryId, input.write, {
            code: "evidence_rationale_failed",
            message: `Could not explain ${outcome.failed} of ${outcome.passages} passages`,
            count: outcome.failed,
            error: outcome.error,
          });
        }
      } finally {
        pipeline.stopTimer("explaining");
        span.setAttr("input_tokens", tokens.input);
        span.setAttr("output_tokens", tokens.output);
        span.end();
      }
    },
  };
}
