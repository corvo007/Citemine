/**
 * Unified Progress Reporter - Central middleware for logging and SSE progress updates.
 *
 * Business code calls report() with progress events, and this module handles:
 * 1. Structured logging (with level filtering)
 * 2. SSE streaming to frontend (optional, with level filtering)
 *
 * This decouples business logic from logging/presentation concerns.
 */

import type { SseWriter } from "./SSE";
import { currentLogBindings, log } from "@/Lib/Logger";
import { track } from "@/Lib/Telemetry/Telemetry";

/**
 * Every finished or failed step (stage, paper, tool, provider) as a `pipeline_step` event: which step,
 * how long, its counts and its error, with the run or task it belongs to. Started steps are left out
 * (each ends with done or failed, which carries the same names and the duration).
 */
function trackProgress(event: ProgressEvent): void {
  if (event.status === "start" || event.status === "progress") return;
  const scope = currentLogBindings();
  const metrics: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(event.metrics ?? {})) {
    if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") {
      metrics[
        `m_${key
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .slice(0, 40)}`
      ] = value;
    }
  }
  track("pipeline_step", {
    level: event.level,
    status: event.status,
    code: event.code ?? null,
    stage: event.stage ?? null,
    step: event.paperStep ?? event.toolName ?? null,
    provider: event.provider ?? null,
    attempt: event.attempt ?? null,
    message: event.message,
    error: event.error ?? null,
    paper_title: event.paperTitle ?? null,
    work_id: event.workId ?? null,
    elapsed_ms: event.elapsedMs ?? null,
    query_id: typeof scope["queryId"] === "string" ? scope["queryId"] : null,
    task_id: typeof scope["taskId"] === "string" ? scope["taskId"] : null,
    ...metrics,
  });
}
import type { ProgressLevel, ProgressLine, ProgressStatus, ProgressEvent } from "@/Types/Progress";

// ─── Reporter Configuration ──────────────────────────────────────────────────

export interface ReporterConfig {
  /** Optional SSE writer for streaming to frontend */
  sseWriter?: SseWriter;
  /** Minimum level for SSE events (default: "stage") */
  sseLevel?: ProgressLevel;
  /** Minimum level for detailed logging (default: "paper") */
  logDetailLevel?: ProgressLevel;
}

// ─── Level Hierarchy ─────────────────────────────────────────────────────────
// Granularity axis (NOT severity): request is coarsest (rank 0), provider is finest (rank 4).
// "sseLevel: stage" means: report stage + everything MORE granular (paper, tool, provider).

const LEVEL_ORDER: ProgressLevel[] = ["request", "stage", "paper", "tool", "provider"];

function levelRank(level: ProgressLevel): number {
  return LEVEL_ORDER.indexOf(level);
}

function shouldReport(reportLevel: ProgressLevel, minLevel: ProgressLevel): boolean {
  return levelRank(reportLevel) >= levelRank(minLevel);
}

// ─── Log Formatting ──────────────────────────────────────────────────────────

function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m${Math.floor((ms % 60000) / 1000)}s`;
}

function formatLogPrefix(event: ProgressEvent): string {
  const parts: string[] = [];

  if (event.stage !== undefined && event.stage !== "") parts.push(`stage:${event.stage}`);
  if (event.workId !== undefined && event.workId !== "") parts.push(`paper:${event.workId.slice(0, 8)}`);
  if (event.paperStep !== undefined && event.paperStep !== "") parts.push(event.paperStep);
  if (event.toolName !== undefined && event.toolName !== "") parts.push(`tool:${event.toolName}`);
  if (event.provider !== undefined && event.provider !== "") parts.push(`provider:${event.provider}`);

  return parts.length > 0 ? `[${parts.join("] [")}] ` : "";
}

function logProgress(event: ProgressEvent): void {
  const prefix = formatLogPrefix(event);
  const elapsed = event.elapsedMs !== undefined && event.elapsedMs > 0 ? ` [${formatMs(event.elapsedMs)}]` : "";
  const errorMsg = event.error !== undefined && event.error !== "" ? ` — ${event.error}` : "";
  const output = `${elapsed} ${prefix}${event.message}${errorMsg}`;

  if (event.status === "failed") {
    log.error({ module: "progress" }, output);
  } else if (event.status === "start") {
    log.debug({ module: "progress" }, output);
  } else {
    log.info({ module: "progress" }, output);
  }
}

// ─── Progress Reporter Interface ─────────────────────────────────────────────

/** A line the client words from its code; a plain string is shown as it is. */
export type ProgressText = string | ProgressLine;

function textFields(
  text: ProgressText | undefined,
  fallback: string,
): Pick<ProgressEvent, "message" | "code" | "metrics" | "error"> {
  if (text === undefined) return { message: fallback };
  return typeof text === "string" ? { message: text } : text;
}

export interface ProgressReporter {
  /** Core method: report a progress event */
  report(event: ProgressEvent): void;

  /** Convenience: report stage-level progress */
  stage(name: string, status: ProgressStatus, message?: ProgressText): void;

  /** Convenience: report paper-level progress */
  paper(workId: string, step: string, status: ProgressStatus, message?: ProgressText, title?: string): void;

  /** Convenience: report tool-level progress (for Deep Research) */
  tool(name: string, status: ProgressStatus, message?: ProgressText, callId?: string): void;

  /** Convenience: report provider-level progress */
  provider(name: string, status: ProgressStatus, message?: ProgressText, attempt?: number): void;
}

// ─── Factory Function ────────────────────────────────────────────────────────

export function createProgressReporter(config: ReporterConfig = {}): ProgressReporter {
  const startTime = Date.now();
  const sseLevel = config.sseLevel ?? "stage";

  function report(event: ProgressEvent): void {
    const elapsedMs = Date.now() - startTime;

    // 1. Always log
    logProgress({ ...event, elapsedMs });
    trackProgress({ ...event, elapsedMs });

    // 2. Optionally push to SSE
    if (config.sseWriter && shouldReport(event.level, sseLevel)) {
      config.sseWriter("progress", { ...event, elapsedMs });
    }
  }

  return {
    report,

    stage(name, status, message) {
      report({
        level: "stage",
        stage: name,
        status,
        ...textFields(message, `${name} ${status}`),
      });
    },

    paper(workId, step, status, message, title) {
      report({
        level: "paper",
        workId,
        paperStep: step,
        status,
        ...textFields(message, `${step} ${status}`),
        paperTitle: title,
      });
    },

    tool(name, status, message, callId) {
      report({
        level: "tool",
        toolName: name,
        status,
        ...textFields(message, `${name} ${status}`),
        toolCallId: callId,
      });
    },

    provider(name, status, message, attempt) {
      report({
        level: "provider",
        provider: name,
        status,
        ...textFields(message, `${name} ${status}`),
        attempt,
      });
    },
  };
}

// ─── Null Reporter (for testing/non-SSE contexts) ─────────────────────────────

export const nullReporter: ProgressReporter = {
  report() {},
  stage() {},
  paper() {},
  tool() {},
  provider() {},
};
