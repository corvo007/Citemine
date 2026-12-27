/** Judging a quick-search run's evidence list in the background and pushing each batch's rationales to the evidence panel. */

import { log } from "@/Lib/Logger";
import { NotFoundError } from "@/Lib/Errors/ApiError";
import { AbortError, type PipelineContext } from "@/Lib/Pipeline/PipelineContext";
import { recordRunStage } from "@/Lib/Telemetry/RunAccumulator";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import type { TokenUsage } from "@/Providers/LLM/Types";
import {
  getQueryWithContexts,
  listPassagesToExplain,
  setQueryConcepts,
  setQueryRationaleNotice,
} from "@/Services/Query/QueryRepository";
import { resolvePaperMentions } from "@/Services/Library/PaperMentions";
import { questionNamingCitedPapers } from "@/Lib/Query/PaperMentions";
import { getSettings } from "@/Services/Settings";
import { type EvidenceConcepts, type EvidenceRationaleNotice } from "@/Types/EvidenceRationale";
import type { LlmProvider } from "@/Types/Settings";
import type { ExplainQueryScope, QuestionAnalysis } from "@/Types/Query";
import type { CitedPaper } from "@/Types/Library";
import { canExplain, startQuestionAspects, explainEvidence } from "@/Services/Query/EvidenceRationale";

const MAX_CACHED_ANALYSES = 200;
/**
 * Recent runs' planner question analyses, kept in memory so Stage 2 on-demand judging (`unread` / `missing`)
 * grades passages against the same required/excluded criteria as Stage 1 without changing the DB schema.
 */
const questionAnalysisCache = new Map<string, QuestionAnalysis>();

function cacheQuestionAnalysis(queryId: string, analysis: QuestionAnalysis | undefined): void {
  questionAnalysisCache.delete(queryId);
  if (analysis == null) return;
  if (questionAnalysisCache.size >= MAX_CACHED_ANALYSES) {
    const oldest = questionAnalysisCache.keys().next().value;
    if (oldest !== undefined) questionAnalysisCache.delete(oldest);
  }
  questionAnalysisCache.set(queryId, analysis);
}

/** Drop a run's cached planner analysis (e.g. before regenerating the run in place). */
export function clearCachedQuestionAnalysis(queryId: string): void {
  questionAnalysisCache.delete(queryId);
}

/** Race a promise against an abort signal so cancelled or timed-out judging wakes up immediately. */
function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new AbortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new AbortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/** TaskRegistry key for Stage 2 on-demand passage explanation tasks. */
export function explainTaskId(queryId: string, scope: ExplainQueryScope): string {
  return `explain:${queryId}:${scope}`;
}

/** A run's explanations: created before retrieval, fed the plan's concepts, run once its passages are saved. */
export interface RunRationale {
  /** Saves and sends the retrieval concepts the client matches in each passage; the planner's reading of the question grades the passages. */
  useConcepts(concepts: EvidenceConcepts, analysis?: QuestionAnalysis): void;
  /**
   * Explains the run's saved passages, sending each batch as it lands; a model that cannot be called or a
   * failed batch is a notice, not a failure, and leaves those passages without a verdict.
   */
  explain(
    pipeline: PipelineContext,
    count: number,
    options?: { onlyReadByAnswer?: boolean; graceSignal?: AbortSignal },
  ): Promise<void>;
  /** Cancel any in-flight aspect decomposition or background judging tied to this run. */
  abort(): void;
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
      : notice.code === "evidence_rationale_timed_out"
        ? {
            code: notice.code,
            message: notice.message,
            metrics: { count: notice.count },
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
}): RunRationale {
  const tokens = { input: 0, output: 0 };
  const countTokens = (usage: TokenUsage) => {
    tokens.input += usage.inputTokens;
    tokens.output += usage.outputTokens;
  };
  const config = canExplain(input.config) ? input.config : null;
  const lifecycleAc = new AbortController();
  const baseSignal = input.signal != null ? AbortSignal.any([input.signal, lifecycleAc.signal]) : lifecycleAc.signal;
  // Asked once the plan's concepts are known, so the aspects can leave them out; done long before the passages are.
  let aspects: Promise<string[]> | null = null;
  let analysis: QuestionAnalysis | undefined;
  const askAspects = (concepts: EvidenceConcepts) =>
    config != null
      ? startQuestionAspects(input.queryId, input.question, concepts, config, input.write, baseSignal, countTokens)
      : null;
  return {
    useConcepts(concepts, questionAnalysis) {
      analysis = questionAnalysis;
      cacheQuestionAnalysis(input.queryId, questionAnalysis);
      setQueryConcepts(input.queryId, concepts);
      void input.write("evidence_concepts", { concepts });
      aspects ??= askAspects(concepts);
    },
    abort() {
      lifecycleAc.abort();
    },
    async explain(pipeline, count, options) {
      const onGraceAbort = () => lifecycleAc.abort();
      if (options?.graceSignal != null) {
        if (options.graceSignal.aborted) lifecycleAc.abort();
        else options.graceSignal.addEventListener("abort", onGraceAbort, { once: true });
      }
      aspects ??= askAspects([]);
      if (config == null || aspects == null) {
        options?.graceSignal?.removeEventListener("abort", onGraceAbort);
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
      const span = pipeline.startTimer("explaining");
      span.setAttr("model", config.model);
      let explainFailed = false;
      try {
        const resolvedAspects = await raceAbort(aspects, baseSignal);
        const outcome = await explainEvidence({
          ...input,
          signal: baseSignal,
          count,
          onlyReadByAnswer: options?.onlyReadByAnswer,
          config,
          analysis,
          aspects: resolvedAspects,
          onUsage: countTokens,
        });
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
      } catch (err) {
        explainFailed = true;
        if (options?.graceSignal?.aborted === true && input.signal?.aborted !== true) {
          const remaining = listPassagesToExplain(input.queryId, count, {
            onlyReadByAnswer: options.onlyReadByAnswer,
            onlyUnexplained: true,
          }).length;
          if (remaining === 0) {
            explainFailed = false;
            return;
          }
          span.setStatus("degraded");
          notify(pipeline, input.queryId, input.write, {
            code: "evidence_rationale_timed_out",
            message: `${remaining} passages read by the answer were not explained before the post-answer time limit; request missing explanations on demand`,
            count: remaining,
          });
          return;
        }
        throw err;
      } finally {
        options?.graceSignal?.removeEventListener("abort", onGraceAbort);
        span.setAttr("input_tokens", tokens.input);
        span.setAttr("output_tokens", tokens.output);
        pipeline.stopTimer("explaining");
        recordRunStage(pipeline.queryId, "explaining", explainFailed ? "failed" : "done");
      }
    },
  };
}

/**
 * Stage 2 on-demand explanation for saved passages:
 * - `"unread"`: collapsed unread tail passages (`readByAnswer === false`) revealed when the user expands the fold.
 * - `"missing"`: Stage 1 passages still lacking a rationale (passages the answer read in answer mode,
 *   or all unexplained passages in list-only runs), leaving the collapsed unread tail untouched.
 */
export async function explainSavedPassages(input: {
  queryId: string;
  scope: ExplainQueryScope;
  write: SseWriter;
  signal?: AbortSignal;
}): Promise<void> {
  const query = getQueryWithContexts(input.queryId);
  if (query == null) throw new NotFoundError(`Query not found: ${input.queryId}`);
  const settings = getSettings();
  const config = canExplain(settings.llm.judge) ? settings.llm.judge : null;
  if (config == null) {
    if (query.rationaleNotice == null || input.scope === "missing") {
      const notice: EvidenceRationaleNotice = {
        code: "evidence_rationale_unavailable",
        message: "No judge model configured; passages are listed without explanations",
      };
      setQueryRationaleNotice(input.queryId, notice);
      void input.write("evidence_rationale_notice", notice);
    }
    return;
  }

  const cited = resolvePaperMentions(query.mentions, "skip");
  const judgedQuestion = questionNamingCitedPapers(query.question, cited);
  const analysis = questionAnalysisCache.get(input.queryId);
  const aspects =
    query.aspects ??
    (await startQuestionAspects(
      input.queryId,
      judgedQuestion,
      query.concepts ?? [],
      config,
      input.write,
      input.signal,
      () => undefined,
    ));
  const hasReadPassages = !query.listOnly && query.contexts.some((ctx) => ctx.readByAnswer === true);
  const outcome = await explainEvidence({
    queryId: input.queryId,
    count: query.contexts.length,
    onlyReadByAnswer: input.scope === "missing" && hasReadPassages,
    onlyUnread: input.scope === "unread",
    onlyUnexplained: true,
    concurrency: settings.retrieval.judgeConcurrency,
    question: judgedQuestion,
    analysis,
    aspects,
    cited,
    config,
    write: input.write,
    signal: input.signal,
    onUsage: () => undefined,
  });
  if (outcome.failed > 0) {
    const notice: EvidenceRationaleNotice = {
      code: "evidence_rationale_failed",
      message: `Could not explain ${outcome.failed} of ${outcome.passages} passages`,
      count: outcome.failed,
      error: outcome.error,
    };
    log.warn({ module: "EvidenceRationale" }, notice.message);
    void input.write("evidence_rationale_notice", notice);
  }
}
