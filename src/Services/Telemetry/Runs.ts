import { classifyError } from "@/Lib/Errors/ErrorClassifier";
import { detectLanguage } from "@/Lib/Query/LanguageDetect";
import { initRunMetrics, takeRunMetrics } from "@/Lib/Telemetry/RunAccumulator";
import { classifyHostKind, normalizeSubfield } from "@/Lib/Telemetry/Sanitize";
import {
  captureError,
  captureReport,
  errorKind,
  isSentryActive,
  isTelemetryActive,
  track,
} from "@/Lib/Telemetry/Telemetry";
import { getSettings } from "@/Services/Settings";
import { getQueryWithContexts } from "@/Services/Query/QueryRepository";
import { getFollowUp } from "@/Services/Query/FollowUp/FollowUpRepository";
import type { ClientKind } from "@/Types/Telemetry";
import type { SearchMode } from "@/Types/Query";

/**
 * Per-run telemetry lifecycle (`query_started`, `query_completed`, `follow_up_completed`,
 * `papers_ingested`) and Sentry error capture.
 *
 * Usage telemetry sends no research text, library names, paper lists, or raw paths: all per-step /
 * per-call metrics are folded into the end-of-run summary via `RunAccumulator`. Full run context is
 * uploaded to R2 only when the user actively submits feedback (`Services/Feedback/Feedback.ts`).
 */

type Outcome = "ok" | "error" | "cancelled";

/** How a task ended, from what it threw (nothing, an abort, or an error). */
export function taskOutcome(error: unknown): { outcome: Outcome; error_kind: string | null } {
  if (error == null) return { outcome: "ok", error_kind: null };
  if (error instanceof Error && error.name === "AbortError") return { outcome: "cancelled", error_kind: null };
  return { outcome: "error", error_kind: errorKind(error) };
}

interface QueryRun {
  queryId: string;
  mode: SearchMode;
  trigger: "new" | "regenerate" | "resume";
  listOnly: boolean;
  scopeAll: boolean;
  preference: string;
  mentionCount: number;
  client?: ClientKind;
}

/**
 * Initialize in-memory accumulators for a query run and emit `query_started` with a flat
 * whitelisted configuration projection (no raw URLs, library names, or user question text).
 */
export function reportQueryStarted(run: QueryRun): void {
  initRunMetrics(run.queryId);
  if (!isTelemetryActive()) return;
  const s = getSettings();
  const enabled = <T extends { enabled?: boolean }>(entries: T[]) => entries.filter((entry) => entry.enabled !== false);
  const roles = s.llm;
  const isDr = run.mode === "deep_research";
  track("query_started", {
    query_id: run.queryId,
    mode: run.mode,
    trigger: run.trigger,
    list_only: run.listOnly,
    scope_all: run.scopeAll,
    preference: run.preference,
    mention_count: run.mentionCount,
    client: run.client ?? "other",
    has_proxy: s.network.proxy.enabled,
    max_candidates: s.retrieval.maxCandidates,
    answer_passages: s.retrieval.answerPassages,
    dr_max_rounds: s.deepResearch.maxRounds,
    model_planner: roles.planner.model,
    model_answer: roles.answer.model,
    model_judge: roles.judge?.model ?? null,
    model_summarizer: roles.summarizer?.model ?? null,
    model_dr_coordinator: isDr ? roles.deepResearch.coordinator.model : null,
    model_dr_researcher: isDr ? roles.deepResearch.researcher.model : null,
    model_dr_evaluator: isDr ? roles.deepResearch.evaluator.model : null,
    model_dr_writer: isDr ? roles.deepResearch.writer.model : null,
    llm_host_kinds: [...new Set(enabled(s.llmProviders).map((p) => classifyHostKind(p.apiHost)))].sort(),
    enabled_search_providers: enabled(s.onlineSearch.searchProviders).map((p) => p.provider),
    enabled_pdf_sources: enabled(s.onlineSearch.pdfSourceProviders).map((p) => p.provider),
    enabled_download_providers: enabled(s.onlineSearch.downloadProviders).map((p) => p.provider),
    enabled_full_text_providers: enabled(s.onlineSearch.fullTextProviders).map((p) => p.provider),
  });
}

function medianScore(scores: number[]): number | null {
  if (scores.length === 0) return null;
  const sorted = [...scores].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
}

/**
 * `query_completed` and Sentry error capture for a quick search or Deep Research run. Always drains
 * `RunAccumulator` so finished or cancelled runs leave nothing behind in memory.
 */
export function queryRunSettled(run: QueryRun): (error: unknown, durationMs: number) => void {
  return (error, durationMs) => {
    const telemetryOn = isTelemetryActive();
    const thrown = taskOutcome(error);
    const reportError = thrown.outcome === "error" && isSentryActive();

    // Fast path when usage telemetry is off and no error was thrown: drain RunAccumulator without
    // reading the full query + contexts rows from SQLite unless a severe degradation needs reporting.
    if (!telemetryOn && !reportError) {
      const metrics = takeRunMetrics(run.queryId, thrown.outcome);
      const degs = new Set(metrics.degradations);
      const severeDegradation =
        thrown.outcome === "ok" &&
        isSentryActive() &&
        (((degs.has("query_embedding_failed") || degs.has("vector_search_failed")) &&
          degs.has("reranker_unavailable")) ||
          (degs.has("ocr_provider_failed") && (metrics.ingested_ok ?? 0) === 0 && (metrics.ingested_failed ?? 0) > 0));
      if (!severeDegradation) return;
      const stored = getQueryWithContexts(run.queryId);
      if (stored?.status !== "done") return;
      captureReport(new Error(`Query completed with severe degradation: ${[...degs].sort().join(", ")}`), {
        area: "degradation:query",
        level: "warning",
        fingerprint: ["query-degradation", ...[...degs].sort()],
        tags: { query_id: run.queryId, mode: run.mode },
        contexts: {
          degradation: {
            degradations: [...degs].sort(),
            durationMs,
            evidenceCount: stored.contexts.filter((c) => c.rank != null).length,
          },
        },
      });
      return;
    }

    const stored = getQueryWithContexts(run.queryId);
    const outcome: Outcome =
      stored?.status === "done"
        ? "ok"
        : stored?.status === "cancelled"
          ? "cancelled"
          : stored?.status === "error" || thrown.outcome === "error"
            ? "error"
            : thrown.outcome;
    const metrics = takeRunMetrics(run.queryId, outcome);
    const degs = new Set(metrics.degradations);
    const severeDegradation =
      !reportError &&
      outcome === "ok" &&
      isSentryActive() &&
      (((degs.has("query_embedding_failed") || degs.has("vector_search_failed")) && degs.has("reranker_unavailable")) ||
        (degs.has("ocr_provider_failed") && (metrics.ingested_ok ?? 0) === 0 && (metrics.ingested_failed ?? 0) > 0));
    if (!telemetryOn && !reportError && !severeDegradation) return;

    const eventId = reportError
      ? captureError(error, {
          area: `task:${run.mode}`,
          tags: { query_id: run.queryId },
          contexts: {
            run: {
              queryId: run.queryId,
              mode: run.mode,
              trigger: run.trigger,
              listOnly: run.listOnly,
              scopeAll: run.scopeAll,
              preference: run.preference,
              mentionCount: run.mentionCount,
              durationMs,
              lastStage: metrics.last_stage,
            },
            query: { status: stored?.status, errorCode: stored?.errorCode, timings: stored?.timings },
          },
        })
      : severeDegradation
        ? captureReport(new Error(`Query completed with severe degradation: ${[...degs].sort().join(", ")}`), {
            area: "degradation:query",
            level: "warning",
            fingerprint: ["query-degradation", ...[...degs].sort()],
            tags: { query_id: run.queryId, mode: run.mode },
            contexts: {
              degradation: {
                degradations: [...degs].sort(),
                durationMs,
                evidenceCount: (stored?.contexts ?? []).filter((c) => c.rank != null).length,
              },
            },
          })
        : undefined;
    if (!telemetryOn) return;

    const ranked = (stored?.contexts ?? []).filter((c) => c.rank != null);
    const rerankScores = ranked.map((c) => c.rerankScore).filter((s): s is number => s != null);
    const readByAnswerPapers = new Set(ranked.filter((c) => c.readByAnswer === true).map((c) => c.workId)).size;
    const { rerank_top_score, rerank_median_score, ...restMetrics } = metrics;
    track("query_completed", {
      query_id: run.queryId,
      mode: run.mode,
      trigger: run.trigger,
      outcome,
      error_kind: outcome === "error" ? (thrown.error_kind ?? stored?.errorCode ?? "unknown") : null,
      duration_ms: durationMs,
      list_only: run.listOnly,
      scope_all: run.scopeAll,
      preference: run.preference,
      mention_count: run.mentionCount,
      question_chars: stored?.question.length ?? null,
      evidence_count: ranked.length,
      evidence_papers: new Set(ranked.map((c) => c.workId)).size,
      full_text_evidence: ranked.filter((c) => c.fullTextAvailable === 1).length,
      read_by_answer_papers: readByAnswerPapers,
      zero_evidence: ranked.length === 0,
      top_rerank_score: ranked[0]?.rerankScore ?? rerank_top_score,
      median_rerank_score: medianScore(rerankScores) ?? rerank_median_score,
      answer_chars: stored?.answer?.length ?? 0,
      cost_usd: stored?.cost ?? null,
      ...timingProperties(stored?.timings ?? null),
      ...restMetrics,
      source_language: restMetrics.source_language ?? (stored != null ? detectLanguage(stored.question) : null),
      subfield: normalizeSubfield(restMetrics.subfield),
      sentry_event_id: eventId ?? null,
    });
  };
}

/** Each stage's time as its own property (`ms_planning`, `ms_reranking`…), so they chart directly. */
function timingProperties(timings: Record<string, number> | null): Record<string, number> {
  if (timings == null) return {};
  return Object.fromEntries(
    Object.entries(timings)
      .filter(([, ms]) => Number.isFinite(ms))
      .map(([stage, ms]) => [
        `ms_${stage
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .slice(0, 40)}`,
        Math.round(ms),
      ]),
  );
}

export function followUpSettled(followUpId: string): (error: unknown, durationMs: number) => void {
  return (error, durationMs) => {
    const telemetryOn = isTelemetryActive();
    const thrown = taskOutcome(error);
    const turn = getFollowUp(followUpId);
    const outcome: Outcome =
      turn?.status === "done" ? "ok" : turn?.status === "cancelled" ? "cancelled" : thrown.outcome;
    const metrics = takeRunMetrics(followUpId, outcome);
    const reportError = thrown.outcome === "error" && isSentryActive();
    if (!telemetryOn && !reportError) return;

    const eventId = reportError
      ? captureError(error, {
          area: "task:follow_up",
          tags: { follow_up_id: followUpId, ...(turn?.queryId != null && { query_id: turn.queryId }) },
          contexts: { follow_up: { id: followUpId, queryId: turn?.queryId, seq: turn?.seq, durationMs } },
        })
      : undefined;
    if (!telemetryOn) return;

    track("follow_up_completed", {
      follow_up_id: followUpId,
      query_id: turn?.queryId ?? null,
      seq: turn?.seq ?? null,
      outcome,
      error_kind: outcome === "error" ? thrown.error_kind : null,
      question_chars: turn?.question.length ?? null,
      language: turn?.question != null ? detectLanguage(turn.question) : null,
      has_quote: turn?.quote != null,
      mention_count: turn?.mentions.length ?? 0,
      evidence_count: turn?.evidence.length ?? 0,
      answer_chars: turn?.answer.length ?? 0,
      duration_ms: durationMs,
      llm_calls: metrics.llm_calls,
      llm_errors: metrics.llm_errors,
      llm_input_tokens: metrics.llm_input_tokens,
      llm_output_tokens: metrics.llm_output_tokens,
      llm_cached_tokens: metrics.llm_cached_tokens,
      llm_avg_ttft_ms: metrics.llm_avg_ttft_ms,
      sentry_event_id: eventId ?? null,
    });
  };
}

export type IngestSource = "upload" | "zotero_import" | "zotero_sync" | "online_search" | "browser_connector" | "mcp";

export interface IngestCounts {
  total: number;
  ingested: number;
  abstractOnly?: number;
  failed: number;
  /** Retained in-memory for caller summaries; never sent in telemetry events or Sentry attachments. */
  papers: Array<{ title?: string; file?: string; doi?: string; status: string; error?: string }>;
  libraryId?: string;
}

/**
 * `papers_ingested` for an upload or a Zotero import / sync; emits only counts, ingest settings,
 * aggregated OCR/embedding metrics, and coarse path flags (no paper titles, file names, or paths).
 */
export function ingestSettled(
  source: IngestSource,
  counts: IngestCounts,
  taskId?: string,
): (error: unknown, durationMs: number) => void {
  return (error, durationMs) => {
    const telemetryOn = isTelemetryActive();
    const { outcome: taskState, error_kind: taskErrorKind } = taskOutcome(error);
    const landed = counts.ingested + (counts.abstractOnly ?? 0);
    let outcome: "ok" | "partial" | "error" | "cancelled" = taskState;
    let error_kind = taskErrorKind;
    if (taskState === "ok" && counts.total > 0 && counts.failed > 0) {
      outcome = landed === 0 ? "error" : "partial";
      if (error_kind == null) {
        const firstFailedError = counts.papers.find(
          (paper) => paper.status === "failed" && paper.error != null && paper.error.length > 0,
        )?.error;
        if (firstFailedError != null) {
          const classified = classifyError(new Error(firstFailedError));
          error_kind = classified === "unknown" && outcome === "error" ? "all_papers_failed" : classified;
        } else if (outcome === "error") {
          error_kind = "all_papers_failed";
        }
      }
    }
    const metrics = taskId != null ? takeRunMetrics(taskId, taskState) : null;
    const reportError = error != null && taskState === "error" && isSentryActive();
    if (!telemetryOn && !reportError) return;

    const eventId = reportError
      ? captureError(error, {
          area: `task:${source}`,
          ...(taskId != null && { tags: { task_id: taskId } }),
          contexts: { ingestion: { source, durationMs, ...counts, papers: undefined } },
        })
      : undefined;
    if (!telemetryOn) return;

    const s = getSettings();
    const enabledOcr = s.ocr.providers.filter((p) => p.enabled !== false).map((p) => p.provider);
    track("papers_ingested", {
      source,
      outcome,
      error_kind,
      duration_ms: durationMs,
      total: counts.total,
      ingested: counts.ingested,
      abstract_only: counts.abstractOnly ?? 0,
      failed: counts.failed,
      ocr_mode: s.ocr.ocrMode,
      ocr_providers: enabledOcr,
      has_proxy: s.network.proxy.enabled,
      zotero_bridge: s.zotero.bbtToken.length > 0,
      ocr_calls: metrics?.ocr_calls ?? 0,
      ocr_errors: metrics?.ocr_errors ?? 0,
      ocr_pages: metrics?.ocr_pages ?? 0,
      ocr_total_ms: metrics?.ocr_total_ms ?? 0,
      tables_fallback_count: metrics?.ocr_tables_fallback ?? 0,
      embedding_calls: metrics?.embedding_calls ?? 0,
      embedding_tokens: metrics?.embedding_tokens ?? 0,
      path_has_non_ascii: metrics?.path_has_non_ascii ?? false,
      path_over_260: metrics?.path_over_260 ?? false,
      sentry_event_id: eventId ?? metrics?.ocr_sentry_event_id ?? null,
    });
  };
}

/** `reindex_completed` for a full-corpus embedding reindex task. */
export function reindexSettled(taskId: string): (error: unknown, durationMs: number) => void {
  return (error, durationMs) => {
    const telemetryOn = isTelemetryActive();
    const { outcome, error_kind } = taskOutcome(error);
    const metrics = takeRunMetrics(taskId, outcome);
    const reportError = error != null && outcome === "error" && isSentryActive();
    if (!telemetryOn && !reportError) return;

    const s = getSettings();
    const eventId = reportError
      ? captureError(error, {
          area: "task:reindex",
          tags: { task_id: taskId },
          contexts: {
            reindex: {
              durationMs,
              embeddingProvider: s.embedding.provider,
              embeddingModel: s.embedding.model,
              embeddingCalls: metrics.embedding_calls,
              embeddingErrors: metrics.embedding_errors,
            },
          },
        })
      : undefined;
    if (!telemetryOn) return;

    track("reindex_completed", {
      outcome,
      error_kind,
      duration_ms: durationMs,
      embedding_provider: s.embedding.provider,
      embedding_model: s.embedding.model,
      embedding_calls: metrics.embedding_calls,
      embedding_errors: metrics.embedding_errors,
      embedding_texts: metrics.embedding_texts,
      embedding_tokens: metrics.embedding_tokens,
      sentry_event_id: eventId ?? null,
    });
  };
}

/** `explain_completed` for Stage 2 on-demand passage relevance explanation. */
export function explainSettled(
  queryId: string,
  scope: string,
  taskId: string,
): (error: unknown, durationMs: number) => void {
  return (error, durationMs) => {
    const telemetryOn = isTelemetryActive();
    const { outcome, error_kind } = taskOutcome(error);
    const metrics = takeRunMetrics(taskId, outcome);
    const reportError = error != null && outcome === "error" && isSentryActive();
    if (!telemetryOn && !reportError) return;

    const eventId = reportError
      ? captureError(error, {
          area: "task:explain",
          tags: { query_id: queryId, task_id: taskId, scope },
          contexts: { explain: { queryId, scope, durationMs } },
        })
      : undefined;
    if (!telemetryOn) return;

    track("explain_completed", {
      query_id: queryId,
      scope,
      outcome,
      error_kind,
      duration_ms: durationMs,
      llm_calls: metrics.llm_calls,
      llm_errors: metrics.llm_errors,
      llm_input_tokens: metrics.llm_input_tokens,
      llm_output_tokens: metrics.llm_output_tokens,
      sentry_event_id: eventId ?? null,
    });
  };
}
