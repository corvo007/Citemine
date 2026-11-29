import { z } from "zod";
import { toJson, type Json } from "@/Lib/Telemetry/Scrub";
import { getDrReportSource, getQueryWithContexts } from "@/Services/Query/QueryRepository";
import { getFollowUp, listFollowUps } from "@/Services/Query/FollowUp/FollowUpRepository";
import { getDrEvents } from "@/Services/Query/DeepResearch/DrEventRepository";

/**
 * What a run looks like in the two files sent about it (RunUpload.ts):
 *
 * - `runOutline` for the run file sent while telemetry is on: the question, plan, settings, timings,
 *   the papers found with their ranks and scores, and Deep Research's event log without the text the
 *   agents and the writer produced. No answer, report or passage text.
 * - `runInFull` for a feedback file: the run as stored, answer, report, evidence passages and the whole
 *   event log included.
 *
 * Both carry the run's ID, which the collector files them under, so a feedback file is read next to the
 * run file (and its pipeline trace) of the same run.
 */

/** A report reference as the outline keeps it: its number and which paper or record, not its passages. */
const referenceOutlineSchema = z.object({
  refNum: z.number().optional(),
  kind: z.string().optional(),
  paperId: z.string().nullish(),
  paperTitle: z.string().nullish(),
  doi: z.string().nullish(),
  year: z.number().nullish(),
  journal: z.string().nullish(),
  canonicalId: z.string().nullish(),
});

type StoredQuery = NonNullable<ReturnType<typeof getQueryWithContexts>>;
type StoredFollowUp = NonNullable<ReturnType<typeof getFollowUp>>;

/** Deep Research events whose payload is produced text (agent notes, report drafts, sections, facts). */
const TEXT_EVENTS = new Set([
  "dr_agent_text",
  "dr_agent_thinking",
  "answer_delta",
  "answer",
  "dr_writing_facts",
  "dr_ask_user",
]);

/** A passage as the outline keeps it: which paper, where, how it ranked; not what it says. */
function contextOutline(ctx: StoredQuery["contexts"][number]): Json {
  return toJson({
    id: ctx.id,
    rank: ctx.rank,
    paperId: ctx.paperId,
    title: ctx.docTitle,
    year: ctx.docYear,
    journal: ctx.docJournal,
    doi: ctx.docDoi,
    quartile: ctx.docQuartile,
    citationCount: ctx.docCitationCount,
    retracted: ctx.docIsRetracted,
    fullText: ctx.fullTextAvailable,
    fulltextSource: ctx.fulltextSource,
    objectType: ctx.objectType,
    page: ctx.pageNum,
    section: ctx.section,
    sectionKind: ctx.sectionKind,
    strategy: ctx.strategy,
    score: ctx.score,
    rrfScore: ctx.rrfScore,
    rerankScore: ctx.rerankScore,
    readByAnswer: ctx.readByAnswer,
    discourseMask: ctx.discourseMask,
    extractionIssue: ctx.extractionIssue,
    chars: ctx.sourceText?.length ?? null,
  });
}

function parseEventData(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // A stored event that is not JSON is kept as its text: the file is a record, not a parse.
    return text;
  }
}

/** The event log: in full, or with produced text replaced by its length. */
function drEventLog(queryId: string, full: boolean): Json {
  return toJson(
    getDrEvents(queryId).map((event) => {
      const data = parseEventData(event.data);
      const keep = full || !TEXT_EVENTS.has(event.eventType);
      return {
        seq: event.seq,
        type: event.eventType,
        at: event.createdAt,
        ...(keep ? { data } : { chars: event.data.length }),
      };
    }),
  );
}

/** The quick search or Deep Research run without answer, report or passage text. */
export function runOutline(queryId: string): Json {
  const stored = getQueryWithContexts(queryId);
  if (stored == null) return null;
  const { answer, rawAnswer, contexts, ...rest } = stored;
  const dr = stored.searchMode === "deep_research";
  return toJson({
    ...rest,
    answerChars: answer?.length ?? 0,
    rawAnswerChars: rawAnswer?.length ?? 0,
    contexts: contexts.map(contextOutline),
    ...(dr && {
      references: (getDrReportSource(queryId)?.references ?? []).map((ref) => {
        const parsed = referenceOutlineSchema.safeParse(ref);
        return parsed.success ? parsed.data : null;
      }),
      events: drEventLog(queryId, false),
    }),
  });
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
      events: drEventLog(queryId, true),
    }),
  });
}

function turnOutline(turn: StoredFollowUp): Json {
  const { answer, evidence, quote, ...rest } = turn;
  return toJson({
    ...rest,
    quoteChars: quote?.length ?? 0,
    answerChars: answer.length,
    evidence: evidence.map((item) =>
      item.kind === "passage"
        ? { kind: item.kind, contextId: item.contextId, rank: item.rank, title: item.docTitle, doi: item.docDoi }
        : { kind: item.kind, contextId: item.contextId, rank: item.rank },
    ),
  });
}

/** A follow-up turn and the turns before it, without their answers, quotes or passage text. */
export function followUpOutline(followUpId: string): Json {
  const turn = getFollowUp(followUpId);
  if (turn == null) return null;
  return toJson({
    turn: turnOutline(turn),
    thread: listFollowUps(turn.queryId)
      .filter((other) => other.seq < turn.seq)
      .map(turnOutline),
  });
}

/** A follow-up turn and its thread as stored, answers and evidence included. */
export function followUpInFull(followUpId: string): Json {
  const turn = getFollowUp(followUpId);
  if (turn == null) return null;
  return toJson({ turn, thread: listFollowUps(turn.queryId).filter((other) => other.seq < turn.seq) });
}
