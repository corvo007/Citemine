import type { DestinationStream } from "pino";
import { isSentryActive, sentryBreadcrumb, sentryLog } from "@/Lib/Telemetry/Sentry";

/**
 * The daemon's own log as crash-report context. Every record the logger writes (each pipeline stage,
 * paper step, provider attempt, request and warning) becomes a Sentry breadcrumb, so a crash report
 * shows what led up to it; warnings and errors are also sent as Sentry Logs, searchable on their own.
 * One stream beside the console and the log file (Logger.ts), not a call at each site.
 */

const LEVEL_NAME: Record<number, "debug" | "info" | "warning" | "error" | "fatal"> = {
  10: "debug",
  20: "debug",
  30: "info",
  40: "warning",
  50: "error",
  60: "fatal",
};

/** Fields pino adds to every record; the rest of a record is its context. */
const PINO_FIELDS = new Set(["level", "time", "pid", "hostname", "msg", "citemineOut"]);
/** Structured fields that may hold user questions, paper titles, or prompt/answer text. */
const RESEARCH_TEXT_FIELDS = new Set([
  "question",
  "title",
  "paperTitle",
  "query",
  "queries",
  "answer",
  "report",
  "content",
  "text",
  "prompt",
  "subQuestion",
  "searchQueries",
  "args",
]);

/** A breadcrumb's data is cut here; the message itself is kept whole. */
const MAX_FIELD_CHARS = 2000;

function shorten(value: unknown): unknown {
  if (typeof value === "string") return value.length > MAX_FIELD_CHARS ? `${value.slice(0, MAX_FIELD_CHARS)}…` : value;
  return value;
}

export function sentryLogStream(): DestinationStream {
  return {
    write(line: string) {
      if (!isSentryActive()) return;
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch {
        // A line pino did not write as JSON (none expected): it stays in the log file.
        return;
      }
      if (record == null || typeof record !== "object") return;
      const fields = Object.fromEntries(Object.entries(record));
      if (fields["citemineOut"] === true) return; // CLI output, not a log record
      const level = LEVEL_NAME[typeof fields["level"] === "number" ? fields["level"] : 30] ?? "info";
      const message = typeof fields["msg"] === "string" ? fields["msg"] : "";
      const category = typeof fields["module"] === "string" ? fields["module"] : "log";
      const data: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(fields)) {
        if (!PINO_FIELDS.has(key) && !RESEARCH_TEXT_FIELDS.has(key)) data[key] = shorten(value);
      }
      sentryBreadcrumb({ type: "default", category, level, message, data, timestamp: Date.now() / 1000 });
      if (level === "warning" || level === "error" || level === "fatal") {
        sentryLog(level === "warning" ? "warn" : level, message, { module: category, ...data });
      }
    },
  };
}
