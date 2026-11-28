import { log } from "@/Lib/Logger";
import { formatExitCode } from "@/Lib/Server/ExitCode";
import { readDaemonExit } from "@/Lib/Server/DaemonExit";
import { isRemoteAccessConfigured } from "@/Lib/Server/LocalServerSecurity";
import { readTelemetryState, updateTelemetryState } from "@/Lib/Telemetry/State";
import { scrubText } from "@/Lib/Telemetry/Scrub";
import { captureError, captureReport, errorKind, isTelemetryActive, track } from "@/Lib/Telemetry/Telemetry";
import { listLibraries } from "@/Services/Library/Libraries";
import { getWorkCountForLibraries } from "@/Services/Library/CorpusStats";
import { getSettings } from "@/Services/Settings";
import { countRankedContexts, getQueryOutcome } from "@/Services/Query/QueryRepository";
import { getFollowUp } from "@/Services/Query/FollowUp/FollowUpRepository";
import type { TelemetryEventProperties } from "@/Types/Telemetry";

/**
 * What the daemon reports about itself: its configuration at start (provider types and counts, never
 * addresses or keys), the native crash the supervisor recorded before this start, and how each long
 * task ended. The Lib layer sends; this layer knows the settings and the database.
 */

type Outcome = TelemetryEventProperties<"query_completed">["outcome"];

function paperBucket(count: number): TelemetryEventProperties<"app_started">["paper_count_bucket"] {
  if (count === 0) return "0";
  if (count <= 10) return "1-10";
  if (count <= 100) return "11-100";
  if (count <= 1000) return "101-1000";
  return "1000+";
}

function systemLocale(): string {
  const locale = Intl.DateTimeFormat().resolvedOptions().locale;
  return /^[A-Za-z-]{2,20}$/.test(locale) ? locale : "unknown";
}

/** `app_started`: what this installation is set up with. */
export function reportStartup(): void {
  if (!isTelemetryActive()) return;
  const s = getSettings();
  const enabled = <T extends { enabled?: boolean }>(entries: T[]) => entries.filter((entry) => entry.enabled !== false);
  track({
    event: "app_started",
    properties: {
      library_count: listLibraries("user").length,
      paper_count_bucket: paperBucket(getWorkCountForLibraries("all")),
      llm_provider_types: [...new Set(enabled(s.llmProviders).map((p) => p.type))].sort(),
      embedding_provider: s.embedding.provider,
      reranker_provider: s.reranker.provider,
      ocr_providers: enabled(s.ocr.providers).map((p) => p.provider),
      search_providers: enabled(s.onlineSearch.searchProviders).map((p) => p.provider),
      zotero_configured: s.zotero.bbtToken.length > 0,
      remote_access: isRemoteAccessConfigured(),
      locale: systemLocale(),
    },
  });
}

/**
 * A daemon killed by a native library (exit code, signal) sends nothing itself; the supervisor recorded
 * how it ended. Reported once, by the next daemon, with its stderr tail cleaned.
 */
export function reportPreviousCrash(): void {
  if (!isTelemetryActive()) return;
  const exit = readDaemonExit();
  if (exit == null || readTelemetryState().reportedExitAt === exit.exitedAt) return;
  const how =
    exit.exitCode != null ? `exit code ${formatExitCode(exit.exitCode)}` : `signal ${exit.signal ?? "unknown"}`;
  const error = new Error(`Daemon ended unexpectedly (${how})\n\n${scrubText(exit.stderrTail)}`);
  error.name = "DaemonCrash";
  // The stack would be this reporting code's, not the crash's; the stderr tail is the evidence.
  error.stack = `${error.name}: ${error.message}`;
  captureReport(error, { area: "native_crash", fingerprint: ["daemon-crash", how], level: "fatal" });
  updateTelemetryState({ reportedExitAt: exit.exitedAt });
  log.info({ module: "Telemetry" }, `Reported the previous daemon crash (${how})`);
}

/** How a task ended, from what it threw (nothing, an abort, or an error). */
export function taskOutcome(error: unknown): { outcome: Outcome; error_kind: string | null } {
  if (error == null) return { outcome: "ok", error_kind: null };
  if (error instanceof Error && error.name === "AbortError") return { outcome: "cancelled", error_kind: null };
  return { outcome: "error", error_kind: errorKind(error) };
}

/** A failed task's error, when it is a defect rather than input, configuration or an upstream service. */
function reportTaskFailure(area: string, error: unknown): void {
  if (taskOutcome(error).outcome === "error") captureError(error, { area });
}

interface QueryRun {
  queryId: string;
  mode: TelemetryEventProperties<"query_completed">["mode"];
  trigger: TelemetryEventProperties<"query_completed">["trigger"];
  listOnly: boolean;
  scopeAll: boolean;
  preference: TelemetryEventProperties<"query_completed">["preference"];
  mentionCount: number;
}

/**
 * `query_completed` for a quick search or Deep Research run. The stored row says how it ended: the
 * executors record a cancellation or a critical-service stop themselves and return without throwing.
 */
export function queryRunSettled(run: QueryRun): (error: unknown, durationMs: number) => void {
  return (error, durationMs) => {
    if (!isTelemetryActive()) return;
    reportTaskFailure(`task:${run.mode}`, error);
    const stored = getQueryOutcome(run.queryId);
    const thrown = taskOutcome(error);
    const outcome: Outcome =
      stored?.status === "done"
        ? "ok"
        : stored?.status === "cancelled"
          ? "cancelled"
          : stored?.status === "error" || thrown.outcome === "error"
            ? "error"
            : thrown.outcome;
    track({
      event: "query_completed",
      properties: {
        mode: run.mode,
        trigger: run.trigger,
        outcome,
        error_kind: outcome === "error" ? (thrown.error_kind ?? stored?.errorCode ?? "unknown") : null,
        duration_ms: durationMs,
        list_only: run.listOnly,
        scope_all: run.scopeAll,
        preference: run.preference,
        mention_count: run.mentionCount,
        evidence_count: run.mode === "deep_research" ? 0 : countRankedContexts(run.queryId),
        cost_usd: stored?.cost ?? null,
      },
    });
  };
}

export function followUpSettled(followUpId: string): (error: unknown, durationMs: number) => void {
  return (error, durationMs) => {
    if (!isTelemetryActive()) return;
    reportTaskFailure("task:follow_up", error);
    const stored = getFollowUp(followUpId)?.status;
    const thrown = taskOutcome(error);
    const outcome: Outcome = stored === "done" ? "ok" : stored === "cancelled" ? "cancelled" : thrown.outcome;
    track({
      event: "follow_up_completed",
      properties: { outcome, error_kind: outcome === "error" ? thrown.error_kind : null, duration_ms: durationMs },
    });
  };
}

type IngestSource = TelemetryEventProperties<"papers_ingested">["source"];

/**
 * `papers_ingested` for an upload or a Zotero import / sync; `counts` is read when the task ends (the
 * executor fills it in as it learns the result).
 */
export function ingestSettled(
  source: IngestSource,
  counts: { total: number; ingested: number; failed: number },
): (error: unknown, durationMs: number) => void {
  return (error, durationMs) => {
    if (!isTelemetryActive()) return;
    reportTaskFailure(`task:${source}`, error);
    const { outcome, error_kind } = taskOutcome(error);
    track({
      event: "papers_ingested",
      properties: { source, outcome, error_kind, duration_ms: durationMs, ...counts },
    });
  };
}
