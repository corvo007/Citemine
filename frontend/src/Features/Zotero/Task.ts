import type { SseEnvelope } from "@/Lib/Sse/Events";
import type { UiMessage } from "@/Lib/I18n/Message";
import { asRecord } from "@/Lib/Records";
import {
  zoteroExportResultSchema,
  zoteroImportResultSchema,
  zoteroSyncResultSchema,
  type ZoteroExportResult,
  type ZoteroImportResult,
  type ZoteroSyncResult,
} from "@/Types/Zotero";

export type ZoteroTaskAction = "import" | "sync" | "export";

export type ZoteroTaskResult =
  | { action: "import"; counts: ZoteroImportResult }
  | { action: "sync"; counts: ZoteroSyncResult }
  | { action: "export"; counts: ZoteroExportResult };

/** A paper's line in a task's log: its latest progress event. */
export interface ZoteroPaperLine {
  key: string;
  /** Null for a paper without a title: it still has its line. */
  title: string | null;
  event: Record<string, unknown>;
}

/** A Zotero background task as a page follows it: progress lines while it runs, then its counts. */
export interface ZoteroTaskState {
  /** Known from the start, or from the task's first status event when a page follows it again. */
  action: ZoteroTaskAction | null;
  taskId: string | null;
  running: boolean;
  done: boolean;
  /** Followed again after the page was left or reloaded; nothing has arrived yet. */
  resumed: boolean;
  /** The user asked to stop it; the task says when it has. */
  cancelRequested: boolean;
  cancelError: UiMessage | null;
  /** Ended with an error, or this page lost the task. */
  failed: boolean;
  /**
   * This page stopped hearing from the task without seeing it end (a dropped connection, or the page
   * unloading, which drops the stream too): the task may still run, so its id is kept to follow again.
   */
  lost: boolean;
  error: UiMessage | null;
  /** The latest task-wide progress event ("6 papers in Zotero, 5 to import"), worded by lib/progress. */
  stage: Record<string, unknown> | null;
  /** One line per paper with its latest event, the most recently updated last. */
  papers: ZoteroPaperLine[];
  result: ZoteroTaskResult | null;
}

export const initialZoteroTaskState: ZoteroTaskState = {
  action: null,
  taskId: null,
  running: false,
  done: false,
  resumed: false,
  cancelRequested: false,
  cancelError: null,
  failed: false,
  lost: false,
  error: null,
  stage: null,
  papers: [],
  result: null,
};

function isTaskAction(value: unknown): value is ZoteroTaskAction {
  return value === "import" || value === "sync" || value === "export";
}

export function reduceZoteroTaskEvent(state: ZoteroTaskState, envelope: SseEnvelope): ZoteroTaskState {
  const data = asRecord(envelope.data);
  switch (envelope.type) {
    case "status":
      // The task's own first line names its action (`step`), so a page that follows it again knows it.
      return {
        ...state,
        taskId: typeof data.taskId === "string" ? data.taskId : state.taskId,
        action: isTaskAction(data.step) ? data.step : state.action,
        running: !state.done,
        resumed: false,
      };
    case "progress": {
      // A paper's events are paper-level and name its work (or Zotero item); an untitled paper is still one
      const key = data.level === "paper" && typeof data.workId === "string" ? data.workId : null;
      if (key == null) return { ...state, resumed: false, stage: data };
      const title = typeof data.paperTitle === "string" && data.paperTitle.length > 0 ? data.paperTitle : null;
      // A paper's events (queued, OCR, ingested…) replace its one line, so the log names every paper
      // once however many there are; ingestion keys them by the work id it started with.
      const papers = state.papers.filter((line) => line.key !== key);
      return { ...state, resumed: false, papers: [...papers, { key, title, event: data }] };
    }
    case "zotero_result":
      return { ...state, ...readResult(state.action, envelope.data) };
    case "error":
      return { ...state, running: false, done: true, failed: true, error: readMessage(data) };
    case "done":
      return { ...state, running: false, done: true, resumed: false };
    default:
      return state;
  }
}

/** The page lost the task (refused request, dropped connection); the task itself may still run. */
export function lostZoteroTask(state: ZoteroTaskState, error: UiMessage): ZoteroTaskState {
  return { ...state, running: false, done: true, resumed: false, failed: true, lost: true, error };
}

function readResult(action: ZoteroTaskAction | null, data: unknown): Partial<ZoteroTaskState> {
  const bad = (message: string): Partial<ZoteroTaskState> => ({
    failed: true,
    error: { key: "zotero.badResult", values: { message } },
  });
  switch (action) {
    case "import": {
      const parsed = zoteroImportResultSchema.safeParse(data);
      return parsed.success ? { result: { action, counts: parsed.data } } : bad(parsed.error.message);
    }
    case "sync": {
      const parsed = zoteroSyncResultSchema.safeParse(data);
      return parsed.success ? { result: { action, counts: parsed.data } } : bad(parsed.error.message);
    }
    case "export": {
      const parsed = zoteroExportResultSchema.safeParse(data);
      return parsed.success ? { result: { action, counts: parsed.data } } : bad(parsed.error.message);
    }
    case null:
      return bad("result before the task named its action");
  }
}

function readMessage(data: Record<string, unknown>): UiMessage {
  for (const key of ["detail", "message", "error"]) {
    const value = data[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return { key: "zotero.unknownError" };
}

export type SummaryTone = "ok" | "warn" | "danger" | "neutral";

export interface ZoteroSummary {
  counts: Array<{ text: UiMessage; tone: SummaryTone }>;
  notes: UiMessage[];
}

const count = (key: string, value: number, tone: SummaryTone) => ({
  text: { key, values: { count: value } },
  tone: value > 0 ? tone : "neutral",
});

/**
 * What a finished task reports, in the order the user reads it. A stopped sync that read no changes
 * stopped before reading them, so it does not say nothing changed.
 */
export function summarizeZoteroResult(result: ZoteroTaskResult, stopped = false): ZoteroSummary {
  switch (result.action) {
    case "import":
    case "sync": {
      const c = result.counts;
      const counts = [
        count("zotero.imported", c.imported, "ok"),
        ...(result.action === "sync" ? [count("zotero.updated", result.counts.updated, "ok")] : []),
        count("zotero.alreadyPresent", c.alreadyPresent, "neutral"),
        count("zotero.noPdf", c.noPdf, "warn"),
        count("zotero.failedCount", c.failed, "danger"),
      ];
      const notes: UiMessage[] = [];
      if (result.action === "sync" && !stopped && c.total === 0 && c.otherTypes === 0)
        notes.push({ key: "zotero.nothingChanged" });
      if (c.otherTypes > 0) notes.push({ key: "zotero.otherTypes", values: { count: c.otherTypes } });
      return { counts, notes };
    }
    case "export": {
      const c = result.counts;
      return {
        counts: [
          count("zotero.exported", c.exported, "ok"),
          count("zotero.matched", c.matched, "ok"),
          ...(c.skipped > 0 ? [count("zotero.exportSkipped", c.skipped, "neutral")] : []),
          count("zotero.failedCount", c.failed, "danger"),
        ],
        notes: c.metadataOnly > 0 ? [{ key: "zotero.metadataOnly", values: { count: c.metadataOnly } }] : [],
      };
    }
  }
}
