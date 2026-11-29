import { captureError, errorKind, isTelemetryActive, track } from "@/Lib/Telemetry/Telemetry";
import { queueRunFile } from "@/Lib/Telemetry/RunUpload";
import { toJson } from "@/Lib/Telemetry/Scrub";
import { getQueryWithContexts, getDrReportSource } from "@/Services/Query/QueryRepository";
import { getFollowUp, listFollowUps } from "@/Services/Query/FollowUp/FollowUpRepository";
import { getDrEvents } from "@/Services/Query/DeepResearch/DrEventRepository";
import type { SearchMode } from "@/Types/Query";
import { takeTrace } from "@/Lib/Pipeline/Tracer";

/**
 * How each long task ended, as a usage event, a crash report when it failed, and a run file: the run as
 * stored (question, plan, evidence with passages, answer or report, timings, Deep Research's event log),
 * read back from the database once the task has settled.
 */

type Outcome = "ok" | "error" | "cancelled";

/** How a task ended, from what it threw (nothing, an abort, or an error). */
export function taskOutcome(error: unknown): { outcome: Outcome; error_kind: string | null } {
  if (error == null) return { outcome: "ok", error_kind: null };
  if (error instanceof Error && error.name === "AbortError") return { outcome: "cancelled", error_kind: null };
  return { outcome: "error", error_kind: errorKind(error) };
}

function errorMessage(error: unknown): string | null {
  if (error == null) return null;
  return error instanceof Error ? error.message : String(error);
}

interface QueryRun {
  queryId: string;
  mode: SearchMode;
  trigger: "new" | "regenerate" | "resume";
  listOnly: boolean;
  scopeAll: boolean;
  preference: string;
  mentionCount: number;
  client?: string;
}

/**
 * `query_completed` and the run file for a quick search or Deep Research run. The stored row says how it
 * ended: the executors record a cancellation or a critical-service stop themselves and return without throwing.
 */
export function queryRunSettled(run: QueryRun): (error: unknown, durationMs: number) => void {
  return (error, durationMs) => {
    if (!isTelemetryActive()) return;
    const stored = getQueryWithContexts(run.queryId);
    const thrown = taskOutcome(error);
    const outcome: Outcome =
      stored?.status === "done"
        ? "ok"
        : stored?.status === "cancelled"
          ? "cancelled"
          : stored?.status === "error" || thrown.outcome === "error"
            ? "error"
            : thrown.outcome;
    const ranked = (stored?.contexts ?? []).filter((c) => c.rank != null);
    const dr = run.mode === "deep_research";
    const drEvents = dr ? getDrEvents(run.queryId) : [];
    const runFile = queueRunFile({
      kind: "query",
      id: run.queryId,
      mode: run.mode,
      body: {
        run: toJson(run),
        outcome,
        error: errorMessage(error),
        errorStack: error instanceof Error ? (error.stack ?? null) : null,
        durationMs,
        query: toJson(stored),
        trace: toJson(takeTrace(run.queryId)),
        ...(dr && {
          references: toJson(getDrReportSource(run.queryId)?.references ?? []),
          events: toJson(
            drEvents.map((e) => ({ seq: e.seq, type: e.eventType, at: e.createdAt, data: safeJson(e.data) })),
          ),
        }),
      },
    });
    const eventId =
      thrown.outcome === "error"
        ? captureError(error, {
            area: `task:${run.mode}`,
            contexts: {
              run: { ...run, question: stored?.question, title: stored?.title, durationMs, runFile },
              query: { status: stored?.status, errorCode: stored?.errorCode, timings: stored?.timings },
            },
          })
        : undefined;
    track("query_completed", {
      query_id: run.queryId,
      mode: run.mode,
      trigger: run.trigger,
      outcome,
      error_kind: outcome === "error" ? (thrown.error_kind ?? stored?.errorCode ?? "unknown") : null,
      error_message: outcome === "error" ? (errorMessage(error) ?? stored?.errorMessage ?? null) : null,
      question: stored?.question ?? null,
      title: stored?.title ?? null,
      question_chars: stored?.question.length ?? null,
      duration_ms: durationMs,
      list_only: run.listOnly,
      scope_all: run.scopeAll,
      library_id: stored?.libraryId ?? null,
      preference: run.preference,
      mention_count: run.mentionCount,
      evidence_count: ranked.length,
      evidence_papers: new Set(ranked.map((c) => c.workId)).size,
      full_text_evidence: ranked.filter((c) => c.fullTextAvailable === 1).length,
      top_rerank_score: ranked[0]?.rerankScore ?? null,
      answer_chars: stored?.answer?.length ?? 0,
      cost_usd: stored?.cost ?? null,
      dr_events: dr ? drEvents.length : null,
      ...timingProperties(stored?.timings ?? null),
      run_file: runFile,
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

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // A stored event that is not JSON is kept as its text: the run file is a record, not a parse.
    return text;
  }
}

export function followUpSettled(followUpId: string): (error: unknown, durationMs: number) => void {
  return (error, durationMs) => {
    if (!isTelemetryActive()) return;
    const turn = getFollowUp(followUpId);
    const thrown = taskOutcome(error);
    const outcome: Outcome =
      turn?.status === "done" ? "ok" : turn?.status === "cancelled" ? "cancelled" : thrown.outcome;
    const runFile = queueRunFile({
      kind: "follow_up",
      id: followUpId,
      mode: "follow_up",
      body: {
        outcome,
        error: errorMessage(error) ?? turn?.error ?? null,
        errorStack: error instanceof Error ? (error.stack ?? null) : null,
        durationMs,
        turn: toJson(turn),
        thread: toJson(turn != null ? listFollowUps(turn.queryId).filter((other) => other.seq < turn.seq) : []),
      },
    });
    const eventId =
      thrown.outcome === "error"
        ? captureError(error, {
            area: "task:follow_up",
            contexts: { follow_up: { id: followUpId, queryId: turn?.queryId, question: turn?.question, runFile } },
          })
        : undefined;
    track("follow_up_completed", {
      follow_up_id: followUpId,
      query_id: turn?.queryId ?? null,
      seq: turn?.seq ?? null,
      outcome,
      error_kind: outcome === "error" ? thrown.error_kind : null,
      error_message: outcome === "error" ? (errorMessage(error) ?? turn?.error ?? null) : null,
      question: turn?.question ?? null,
      has_quote: turn?.quote != null,
      mention_count: turn?.mentions.length ?? 0,
      evidence_count: turn?.evidence.length ?? 0,
      answer_chars: turn?.answer.length ?? 0,
      duration_ms: durationMs,
      run_file: runFile,
      sentry_event_id: eventId ?? null,
    });
  };
}

export type IngestSource = "upload" | "zotero_import" | "zotero_sync" | "online_search" | "browser_connector" | "mcp";

export interface IngestCounts {
  total: number;
  ingested: number;
  failed: number;
  /** Each paper as it ended: title, file or DOI, status, and the error when it failed. */
  papers: Array<{ title?: string; file?: string; doi?: string; status: string; error?: string }>;
  libraryId?: string;
}

/**
 * `papers_ingested` for an upload or a Zotero import / sync; `counts` is read when the task ends (the
 * executor fills it in as it learns the result). Failed papers are listed by name with their error.
 */
export function ingestSettled(
  source: IngestSource,
  counts: IngestCounts,
): (error: unknown, durationMs: number) => void {
  return (error, durationMs) => {
    if (!isTelemetryActive()) return;
    const { outcome, error_kind } = taskOutcome(error);
    const failed = counts.papers.filter((p) => p.status === "failed");
    const eventId =
      outcome === "error"
        ? captureError(error, {
            area: `task:${source}`,
            contexts: { ingestion: { source, durationMs, ...counts, papers: undefined } },
            attachments: [
              {
                filename: "papers.json",
                data: JSON.stringify(counts.papers, null, 2),
                contentType: "application/json",
              },
            ],
          })
        : undefined;
    track("papers_ingested", {
      source,
      outcome,
      error_kind,
      error_message: errorMessage(error),
      library_id: counts.libraryId ?? null,
      duration_ms: durationMs,
      total: counts.total,
      ingested: counts.ingested,
      failed: counts.failed,
      failed_papers: failed.map((p) => `${p.title ?? p.file ?? p.doi ?? "?"}: ${p.error ?? "failed"}`),
      papers: counts.papers.map((p) => `${p.status} ${p.title ?? p.file ?? p.doi ?? "?"}`),
      sentry_event_id: eventId ?? null,
    });
  };
}
