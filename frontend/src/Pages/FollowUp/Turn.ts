import { z } from "zod";
import { providerWaitingMessage, runErrorMessage } from "@/Lib/Errors";
import type { SseEnvelope } from "@/Lib/Sse/Events";
import { followUpPassageSchema, followUpRecordSchema } from "@/Types/FollowUp";
import type { FollowUp, FollowUpEvidence, FollowUpStatus } from "@/Lib/Api/Types";
import type { UiMessage } from "@/Lib/I18n/Message";
import { asRecord } from "@/Lib/Records";
import { progressDetailMessage, progressMessage } from "@/Lib/Progress";
import { citedRecord, type CitedEvidence } from "@/Lib/References";

/** The tool step a running turn is on, shown in place of the answer until text arrives. */
export interface FollowUpActivity {
  tool: string;
  /** What the step looks up: the search terms, a trial's NCT id, a drug, a record's id. */
  query: string | null;
  /** The database a search_database or get_database_record step queries. */
  source: string | null;
  papers: number | null;
  message?: UiMessage;
}

/** One turn as the page shows it: a stored follow-up, or one streaming now. */
export interface FollowUpTurn {
  /** Stable React key: the follow-up id, or a local key until the stream names the turn. */
  key: string;
  id: string | null;
  question: string;
  quote: string | null;
  answer: string;
  /** The passages and records this turn found, numbered after everything already on the page. */
  evidence: CitedEvidence[];
  status: FollowUpStatus;
  error: UiMessage | null;
  activity: FollowUpActivity | null;
}

/** Lenient SSE parser for follow-up evidence events (records or passages, including partial test fixtures). */
const followUpPassageEventSchema = followUpPassageSchema
  .extend({
    kind: z.literal("passage").default("passage"),
    summary: followUpPassageSchema.shape.summary.default(""),
    score: followUpPassageSchema.shape.score.default(0),
    sourceText: followUpPassageSchema.shape.sourceText.default(null),
    docTitle: followUpPassageSchema.shape.docTitle.default(null),
    docAuthors: followUpPassageSchema.shape.docAuthors.default(null),
    docYear: followUpPassageSchema.shape.docYear.default(null),
    docQuartile: followUpPassageSchema.shape.docQuartile.default(null),
    fullTextAvailable: followUpPassageSchema.shape.fullTextAvailable.default(false),
    media: followUpPassageSchema.shape.media.default([]),
    sectionKind: followUpPassageSchema.shape.sectionKind.default(null),
  })
  .passthrough();

function parseFollowUpEvidenceEvent(data: Record<string, unknown>): FollowUpEvidence | null {
  if (data.kind === "record") {
    const parsed = followUpRecordSchema.safeParse(data);
    return parsed.success ? parsed.data : null;
  }
  const parsed = followUpPassageEventSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

/** A follow-up source as the page shows it: a passage as is, a record read like a report reference. */
function citedEvidence(item: FollowUpEvidence): CitedEvidence | null {
  return item.kind === "record" ? citedRecord(item) : item;
}

export function turnFromFollowUp(followUp: FollowUp): FollowUpTurn {
  return {
    key: followUp.id,
    id: followUp.id,
    question: followUp.question,
    quote: followUp.quote,
    answer: followUp.answer,
    evidence: followUp.evidence.flatMap((item) => citedEvidence(item) ?? []),
    status: followUp.status,
    // The stored code says what to fix when the turn failed on the provider's key, as the live error does.
    error: followUp.error == null ? null : runErrorMessage({ code: followUp.errorCode }, followUp.error),
    activity: null,
  };
}

export function pendingTurn(key: string, question: string, quote: string | null): FollowUpTurn {
  return { key, id: null, question, quote, answer: "", evidence: [], status: "running", error: null, activity: null };
}

/** The same question asked again: its answer, passages and outcome cleared. */
export function restartTurn(turn: FollowUpTurn): FollowUpTurn {
  return { ...turn, answer: "", evidence: [], status: "running", error: null, activity: null };
}

/** A turn's answer as stored, keeping only the passages and records it cites, as the stored turn does. */
function settle(turn: FollowUpTurn, answer: string): FollowUpTurn {
  return { ...turn, answer, evidence: turn.evidence.filter((item) => answer.includes(`[${item.contextId}]`)) };
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const numberOrNull = (value: unknown): number | null => (typeof value === "number" ? value : null);

export function reduceFollowUpTurn(turn: FollowUpTurn, event: SseEnvelope): FollowUpTurn {
  const data = asRecord(event.data);
  switch (event.type) {
    case "progress":
      if (turn.status !== "running" || turn.activity == null) return turn;
      return { ...turn, activity: { ...turn.activity, message: progressDetailMessage(data) } };
    case "dr_agent_tool": {
      if (turn.status !== "running" || turn.activity == null || data.progress == null) return turn;
      return { ...turn, activity: { ...turn.activity, message: progressMessage(asRecord(data.progress)) } };
    }
    // The next call's tool step or answer text replaces it.
    case "dr_agent_waiting": {
      if (turn.status !== "running") return turn;
      const activity = turn.activity ?? { tool: "", query: null, source: null, papers: null };
      return { ...turn, activity: { ...activity, message: providerWaitingMessage(data) } };
    }
    case "status":
      if (data.step === "init") return { ...turn, id: text(data.followUpId) || turn.id };
      // A tool step: whatever text streamed before it was the model thinking aloud, not the answer.
      if (data.step === "tool") {
        return {
          ...turn,
          answer: "",
          activity: {
            tool: text(data.tool),
            query: text(data.query) || null,
            source: text(data.source) || null,
            papers: numberOrNull(data.papers),
          },
        };
      }
      // The backend's cancel carries the partial answer as stored; the page's own (on the click) does not.
      if (data.step === "cancelled") {
        const cancelled = { ...turn, status: "cancelled" as const, error: text(data.detail) || null, activity: null };
        return typeof data.answer === "string" ? settle(cancelled, data.answer) : cancelled;
      }
      return { ...turn };
    case "evidence": {
      const parsed = parseFollowUpEvidenceEvent(data);
      if (parsed == null) return turn;
      const item = citedEvidence(parsed);
      if (item == null) return turn;
      const rest = turn.evidence.filter((existing) => existing.contextId !== item.contextId);
      return { ...turn, evidence: [...rest, item].sort((a, b) => a.rank - b.rank) };
    }
    case "answer_delta":
      return { ...turn, answer: turn.answer + text(data.text), activity: null };
    case "answer":
      return settle({ ...turn, status: "done", activity: null }, text(data.text) || turn.answer);
    case "error":
      return {
        ...turn,
        status: "error",
        error: runErrorMessage(data, text(data.message) || { key: "errors.unknown" }),
        activity: null,
      };
    // A turn that finished sent its answer first; one still running here was stopped.
    case "done":
      return { ...turn, status: turn.status === "running" ? "cancelled" : turn.status, activity: null };
    default:
      return turn;
  }
}
