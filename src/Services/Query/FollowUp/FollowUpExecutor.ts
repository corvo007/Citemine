import { z } from "zod";
import { jsonrepair } from "jsonrepair";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import { ShortTagRegistry } from "@/Lib/ShortTags";
import { getSettings } from "@/Services/Settings";
import { listLibraries } from "@/Services/Library/Management";
import { batchGetPaperMetadata } from "@/Services/Library/PaperRepository";
import { getQueryWithContexts } from "@/Services/Query/QueryRepository";
import { ctxId } from "@/Services/Query/Evidence";
import { dropUnmappedCitations, extractCanonicalCitationIds, remapShortCitations } from "@/Lib/CitationRepair";
import { runAgentLoop, type ToolContext, type ToolExecutor } from "@/Services/Query/DeepResearch/AgentLoop";
import { WRITER_TOOLS, executeTool } from "@/Services/Query/DeepResearch/Tools";
import { DomainEvidenceStore } from "@/Services/Query/DeepResearch/DomainEvidenceStore";
import type { DrEvidenceItem } from "@/Types/DeepResearch";
import type { SseEvidenceEvent } from "@/Types/Query";
import { finishFollowUp, getFollowUp, listFollowUps, type FollowUpRow } from "./FollowUpRepository";
import {
  FOLLOW_UP_FINAL_PROMPT,
  buildFollowUpSystemPrompt,
  buildFollowUpUserMessage,
  canonicalToShortTags,
  evidenceFromRetrieved,
  type ThreadPassage,
} from "./FollowUpPrompt";

/** Library tools only: a follow-up cites passages, and the page can show passages, not database records. */
const FOLLOW_UP_TOOL_NAMES = new Set(["search_library", "read_paper", "get_paper_details"]);
const FOLLOW_UP_TOOLS = WRITER_TOOLS.filter((tool) => FOLLOW_UP_TOOL_NAMES.has(tool.name));
const MAX_STEPS = 8;

const referenceNumbersSchema = z.array(z.object({ refNum: z.number().int() }).passthrough());
const agentTextSchema = z.object({ text: z.string() });
const toolArgsSchema = z
  .object({ query: z.string().optional(), paperIds: z.array(z.string()).optional() })
  .passthrough();

/**
 * Answer one follow-up turn with the Deep Research agent loop and library tools, then persist it.
 * Streams `status` (tool steps), `evidence` (passages new to the page), `answer_delta` and a final
 * `answer` whose citations are canonical [ctx-…] ids, as a quick-search answer's are.
 */
export async function executeFollowUp(followUpId: string, write: SseWriter, signal: AbortSignal): Promise<void> {
  const turn = getFollowUp(followUpId);
  if (turn == null) throw new Error(`Follow-up ${followUpId} not found`);
  try {
    const { answer, evidence } = await answerFollowUp(turn, write, signal);
    finishFollowUp(turn.id, { status: "done", answer, evidence });
    write("answer", { text: answer });
  } catch (err) {
    if (signal.aborted) finishFollowUp(turn.id, { status: "cancelled" });
    else finishFollowUp(turn.id, { status: "error", error: err instanceof Error ? err.message : String(err) });
    throw err;
  }
}

async function answerFollowUp(
  turn: FollowUpRow,
  write: SseWriter,
  signal: AbortSignal,
): Promise<{ answer: string; evidence: SseEvidenceEvent[] }> {
  const query = getQueryWithContexts(turn.queryId);
  if (query == null) throw new Error(`Query ${turn.queryId} not found`);
  const kind = query.searchMode === "deep_research" ? "deep_research" : "quick";
  // Turns after this one are dropped before it is regenerated, so the thread here is the turns before it.
  const earlier = listFollowUps(turn.queryId).filter((other) => other.seq < turn.seq && other.status === "done");

  // The thread's numbering: quick-search evidence keeps its rank, earlier follow-up passages keep their
  // number, a report's [n] references are skipped, and passages this turn finds continue after them all.
  const tags = new ShortTagRegistry();
  const tagByContextId = new Map<string, string>();
  const contextIdByKey = new Map<string, string>();
  let lastNumber = 0;
  const passages: ThreadPassage[] = [];
  const reserve = (contextId: string, rank: number) => {
    // Tools tag a passage by its objectId; a context id is ctx-<objectId>.
    const key = contextId.replace(/^ctx-/u, "");
    tags.reserve(key, rank);
    tagByContextId.set(contextId, `E${rank}`);
    contextIdByKey.set(key, contextId);
    lastNumber = Math.max(lastNumber, rank);
  };
  if (kind === "quick") {
    for (const context of query.contexts) {
      if (context.rank == null) continue;
      reserve(context.id, context.rank);
      passages.push({
        tag: `E${context.rank}`,
        title: context.docTitle,
        authors: context.docAuthors,
        year: context.docYear,
        journal: context.docJournal,
        section: context.section,
        text: context.sourceText ?? context.summary,
      });
    }
  } else {
    const references = referenceNumbersSchema.parse(query.references ?? []);
    lastNumber = Math.max(0, ...references.map((reference) => reference.refNum));
    tags.skipPast(lastNumber);
  }
  for (const other of earlier) {
    for (const item of other.evidence) {
      reserve(item.contextId, item.rank);
      passages.push({
        tag: `E${item.rank}`,
        title: item.docTitle,
        authors: item.docAuthors,
        year: item.docYear,
        journal: item.docJournal,
        section: item.section,
        text: item.sourceText ?? item.summary,
      });
    }
  }

  const userMessage = buildFollowUpUserMessage({
    kind,
    originalQuestion: query.question,
    result: canonicalToShortTags(query.answer ?? "", tagByContextId),
    passages,
    earlierTurns: earlier.map((other) => ({
      question: other.question,
      quote: other.quote,
      answer: canonicalToShortTags(other.answer, tagByContextId),
    })),
    quote: turn.quote,
    question: turn.question,
  });

  // The loop streams every step's text; the page shows it as the answer and clears it when a tool runs.
  const relay: SseWriter = (event, data) => {
    if (event === "dr_agent_text") return write("answer_delta", { text: agentTextSchema.parse(data).text });
  };
  const evidenceRegistry = new Map<string, DrEvidenceItem>();
  const found = new Map<string, SseEvidenceEvent>();
  const runTool: ToolExecutor = async (call, toolCtx) => {
    const args = toolArgsSchema.parse(JSON.parse(jsonrepair(call.arguments)));
    write("status", { step: "tool", tool: call.name, query: args.query, papers: args.paperIds?.length });
    const result = await executeTool(call, toolCtx);
    // The loop runs one step's read-only calls concurrently, so any of them may add to the registry;
    // `found` alone decides what the page has already been sent.
    const fresh = [...evidenceRegistry].flatMap(([key, item]) =>
      item.kind === "paper_chunk" && !found.has(ctxId(key)) ? [{ key, result: item.result }] : [],
    );
    const papers = batchGetPaperMetadata([...new Set(fresh.map(({ result }) => result.paperId))]);
    for (const { key, result } of fresh) {
      const rank = Number(tags.tagFor(key).slice(1));
      if (rank <= lastNumber) continue; // already on the reader's page
      const evidence = evidenceFromRetrieved(result, rank, papers.get(result.paperId)?.hasLocalPdf ?? false);
      found.set(evidence.contextId, evidence);
      contextIdByKey.set(key, evidence.contextId);
      write("evidence", evidence);
    }
    return result;
  };

  const settings = getSettings();
  const ctx: ToolContext = {
    libraryId: query.libraryId,
    queryId: query.id,
    agentId: "followup",
    write: relay,
    progress: createProgressReporter({ sseWriter: relay, sseLevel: "paper" }),
    signal,
    // A quick search's follow-up searches what the search did; a report's, every library, as Deep Research does.
    allLibraryIds:
      kind === "deep_research" || query.libraryScope === "all" || query.libraryId == null
        ? listLibraries().map((library) => library.id)
        : [query.libraryId],
    summarizer: settings.llm.summarizer,
    evidenceRegistry,
    shortTagRegistry: tags,
    searchLibraryCache: new Map(),
    domainEvidenceStore: new DomainEvidenceStore(),
  };
  write("status", { step: "answering" });
  const result = await runAgentLoop({
    systemPrompt: buildFollowUpSystemPrompt(kind),
    userMessage,
    tools: FOLLOW_UP_TOOLS,
    config: settings.llm.answer,
    ctx,
    maxSteps: MAX_STEPS,
    terminalTools: [],
    executeTool: runTool,
    summaryPrompt: FOLLOW_UP_FINAL_PROMPT,
  });

  const raw = result.lastResponse?.text ?? "";
  if (raw.trim().length === 0) throw new Error(`The answer model returned no text (loop ended: ${result.reason})`);
  const tagToContextId = new Map(
    [...tags.toCanonicalMap()].map(([tag, key]) => [tag, contextIdByKey.get(key) ?? ctxId(key)]),
  );
  const known = new Set([...tagByContextId.keys(), ...found.keys()]);
  const answer = dropUnmappedCitations(remapShortCitations(raw, tagToContextId), known);
  const cited = new Set(extractCanonicalCitationIds(answer));
  const evidence = [...found.values()].filter((item) => cited.has(item.contextId)).sort((a, b) => a.rank - b.rank);
  return { answer, evidence };
}
