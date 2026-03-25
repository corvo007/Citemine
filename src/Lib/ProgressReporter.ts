/**
 * Unified Progress Reporter - Central middleware for logging and SSE progress updates.
 *
 * Business code calls report() with progress events, and this module handles:
 * 1. Structured logging (with level filtering)
 * 2. SSE streaming to frontend (optional, with level filtering)
 *
 * This decouples business logic from logging/presentation concerns.
 */

import { z } from "zod";
import type { SseWriter } from "./SSE";
import { shouldLog, type LogLevel } from "./Logger";

// ─── Progress Event Schema ───────────────────────────────────────────────────

export const progressLevelSchema = z.enum(["request", "stage", "paper", "tool", "provider"]);
export type ProgressLevel = z.infer<typeof progressLevelSchema>;

export const progressStatusSchema = z.enum(["start", "progress", "done", "failed"]);
export type ProgressStatus = z.infer<typeof progressStatusSchema>;

export const progressEventSchema = z.object({
  level: progressLevelSchema,

  // Common fields
  status: progressStatusSchema,
  message: z.string(),
  elapsedMs: z.number().optional(),
  error: z.string().optional(),

  // Level-specific fields (used based on level)
  stage: z.string().optional(),
  workId: z.string().optional(),
  paperTitle: z.string().optional(),
  paperStep: z.string().optional(),
  toolName: z.string().optional(),
  toolCallId: z.string().optional(),
  provider: z.string().optional(),
  attempt: z.number().optional(),
});

export type ProgressEvent = z.infer<typeof progressEventSchema>;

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

function getLogLevelForEvent(event: ProgressEvent): LogLevel {
  if (event.status === "failed") return "ERROR";
  if (event.status === "start") return "DEBUG";
  return "INFO";
}

function logProgress(event: ProgressEvent): void {
  const level = getLogLevelForEvent(event);
  if (!shouldLog(level)) return;

  const prefix = formatLogPrefix(event);
  const elapsed = event.elapsedMs !== undefined && event.elapsedMs > 0 ? ` [${formatMs(event.elapsedMs)}]` : "";
  const errorMsg = event.error !== undefined && event.error !== "" ? ` — ${event.error}` : "";

  const output = `[${level}]${elapsed} ${prefix}${event.message}${errorMsg}`;

  if (level === "ERROR") {
    console.error(output);
  } else if (level === "WARN") {
    console.warn(output);
  } else {
    console.log(output);
  }
}

// ─── Progress Reporter Interface ─────────────────────────────────────────────

export interface ProgressReporter {
  /** Core method: report a progress event */
  report(event: ProgressEvent): void;

  /** Convenience: report stage-level progress */
  stage(name: string, status: ProgressStatus, message?: string): void;

  /** Convenience: report paper-level progress */
  paper(workId: string, step: string, status: ProgressStatus, message?: string, title?: string): void;

  /** Convenience: report tool-level progress (for Deep Research) */
  tool(name: string, status: ProgressStatus, message?: string, callId?: string): void;

  /** Convenience: report provider-level progress */
  provider(name: string, status: ProgressStatus, message?: string, attempt?: number): void;

  /** Create a child reporter with additional context (e.g., for a specific paper) */
  withContext(ctx: Partial<Pick<ProgressEvent, "workId" | "paperTitle" | "stage">>): ProgressReporter;
}

// ─── Factory Function ────────────────────────────────────────────────────────

export function createProgressReporter(config: ReporterConfig = {}): ProgressReporter {
  const startTime = Date.now();
  const sseLevel = config.sseLevel ?? "stage";

  function report(event: ProgressEvent): void {
    const elapsedMs = Date.now() - startTime;

    // 1. Always log
    logProgress({ ...event, elapsedMs });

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
        message: message ?? `${name} ${status}`,
      });
    },

    paper(workId, step, status, message, title) {
      report({
        level: "paper",
        workId,
        paperStep: step,
        status,
        message: message ?? `${step} ${status}`,
        paperTitle: title,
      });
    },

    tool(name, status, message, callId) {
      report({
        level: "tool",
        toolName: name,
        status,
        message: message ?? `${name} ${status}`,
        toolCallId: callId,
      });
    },

    provider(name, status, message, attempt) {
      report({
        level: "provider",
        provider: name,
        status,
        message: message ?? `${name} ${status}`,
        attempt,
      });
    },

    withContext(ctx) {
      // Create a child reporter that auto-includes the given context
      const parent = this;
      return {
        report(event) {
          parent.report({ ...ctx, ...event });
        },
        stage(name, status, message) {
          parent.report({ ...ctx, level: "stage", stage: name, status, message: message ?? `${name} ${status}` });
        },
        paper(workId, step, status, message, title) {
          parent.report({
            ...ctx,
            level: "paper",
            workId,
            paperStep: step,
            status,
            message: message ?? `${step} ${status}`,
            paperTitle: title,
          });
        },
        tool(name, status, message, callId) {
          parent.report({
            ...ctx,
            level: "tool",
            toolName: name,
            status,
            message: message ?? `${name} ${status}`,
            toolCallId: callId,
          });
        },
        provider(name, status, message, attempt) {
          parent.report({
            ...ctx,
            level: "provider",
            provider: name,
            status,
            message: message ?? `${name} ${status}`,
            attempt,
          });
        },
        withContext(additionalCtx) {
          return parent.withContext({ ...ctx, ...additionalCtx });
        },
      };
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
  withContext() {
    return nullReporter;
  },
};
