import { toJson, type Json } from "@/Lib/Telemetry/Scrub";
import { getDrReportSource, getQueryWithContexts } from "@/Services/Query/QueryRepository";
import { getFollowUp, listFollowUps } from "@/Services/Query/FollowUp/FollowUpRepository";
import { getDrEvents } from "@/Services/Query/DeepResearch/DrEventRepository";

/**
 * Full run records sent only with opt-in user feedback (`Services/Feedback/Feedback.ts`):
 * - `runInFull`: the run as stored, answer/report, evidence passages, and full DR event log.
 * - `followUpInFull`: a follow-up turn and its preceding thread, answers and evidence included.
 */

function parseEventData(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // A stored event that is not JSON is kept as its text: the file is a record, not a parse.
    return text;
  }
}

function drEventLog(queryId: string): Json {
  return toJson(
    getDrEvents(queryId).map((event) => ({
      seq: event.seq,
      type: event.eventType,
      at: event.createdAt,
      data: toJson(parseEventData(event.data)),
    })),
  );
}

/** The run as stored, with its answer or report, its passages and (Deep Research) its whole event log. */
export function runInFull(queryId: string): Json {
  const stored = getQueryWithContexts(queryId);
  if (stored == null) return null;
  const dr = stored.searchMode === "deep_research";
  return toJson({
    ...stored,
    ...(dr && {
      references: getDrReportSource(queryId)?.references ?? [],
      events: drEventLog(queryId),
    }),
  });
}

/** A follow-up turn and its thread as stored, answers and evidence included. */
export function followUpInFull(followUpId: string): Json {
  const turn = getFollowUp(followUpId);
  if (turn == null) return null;
  return toJson({ turn, thread: listFollowUps(turn.queryId).filter((other) => other.seq < turn.seq) });
}
