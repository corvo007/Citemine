import { z } from "zod";
import { jsonrepair } from "jsonrepair";
import { apiErrorCode, ProviderError } from "@/Lib/Errors/ApiError";
import { errorText } from "@/Lib/Errors/ErrorContext";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import { log } from "@/Lib/Logger";
import { extractCanonicalCitationIds } from "@/Lib/Report/CitationRepair";
import { parseLlmArgs, sanitizeLlmArgs } from "@/Lib/Models/LlmToolArgs";
import {
  abstractContextId,
  abstractSourceKey,
  buildAbstractEvidence,
  formatAbstractEvidence,
  metadataFallbackFromPaper,
} from "@/Lib/Evidence/AbstractEvidence";
import { getSettings } from "@/Services/Settings";
import { batchGetPaperSummaries } from "@/Services/Library/PaperRepository";
import { enclosingSectionKinds } from "@/Services/Library/SectionKinds";
import { createLibrary } from "@/Services/Library/Libraries";
import { findCorpusMatches } from "@/Services/Library/CorpusMatches";
import { resolvePaperMentions } from "@/Services/Library/PaperMentions";
import { attachQueryLibrary, getDrReportSource, getQueryWithContexts } from "@/Services/Query/QueryRepository";
import { ctxId } from "@/Lib/Evidence/ContextIds";
import { runAgentLoop } from "@/Services/Query/DeepResearch/AgentLoop";
import { type ToolContext, type ToolExecutor } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { RESEARCH_AGENT_TOOLS, resolveTools } from "@/Services/Query/DeepResearch/ToolSpecs";
import { executeTool } from "@/Services/Query/DeepResearch/Tools";
import { CandidateCache } from "@/Services/Query/DeepResearch/CandidateCache";
import { DomainEvidenceStore } from "@/Services/Query/DeepResearch/DomainEvidenceStore";
import { ingestPapersParamsSchema } from "@/Types/DrTools";
import { type DrEvidenceItem } from "@/Types/DeepResearch";
import { domainReferenceSchema, type DomainReference } from "@/Types/DomainReference";
import type { FollowUpEvidence, FollowUpRecord } from "@/Types/FollowUp";
import { finishFollowUp, getFollowUp, listFollowUps, type FollowUpRow } from "./FollowUpRepository";
import { ThreadNumbering } from "./FollowUpNumbering";
import {
  FOLLOW_UP_FINAL_PROMPT,
  buildFollowUpSystemPrompt,
  buildFollowUpUserMessage,
  evidenceFromRetrieved,
  recordFromEvidence,
  type ThreadPassage,
} from "./FollowUpPrompt";

/** Paper discovery and acquisition, library reads, and the domain tools Deep Research uses. */
const FOLLOW_UP_TOOL_NAMES = new Set([
  "search_online",
  "ingest_papers",
  "search_library",
  "read_paper",
  "get_paper_details",
  "search_clinical_trials",
  "get_trial_details",
  "get_drug_label",
  "get_drug_safety",
  "database_guide",
  "search_database",
  "get_database_record",
]);
const FOLLOW_UP_TOOLS = RESEARCH_AGENT_TOOLS.filter((tool) => FOLLOW_UP_TOOL_NAMES.has(tool.name));
/**
 * Model calls a turn may take; the loop ends sooner, when the model answers, and at the cap it answers
 * from what it has. A library lookup takes one or two (search, then read). A database lookup is a chain
 * of two or three (trial search → details, label candidates → setId, guide → search → record), so a
 * turn that checks the library, a trial and a label needs about eight before it answers.
 */
const MAX_STEPS = 12;

const referenceKindsSchema = z.array(z.object({ refNum: z.number().int(), kind: z.string() }).passthrough());
const agentTextSchema = z.object({ text: z.string() });
/** What a tool step looks up, for the page's activity line. */
const toolArgsSchema = z
  .object({
    query: z.string().optional(),
    queries: z.array(z.string()).optional(),
    candidateIds: ingestPapersParamsSchema.shape.candidateIds.optional(),
    paperIds: z.array(z.string()).optional(),
    condition: z.string().optional(),
    intervention: z.string().optional(),
    term: z.string().optional(),
    nctId: z.string().optional(),
    drugName: z.string().optional(),
    setId: z.string().optional(),
    source: z.string().optional(),
    id: z.string().optional(),
  })
  .passthrough();

/**
 * Answer one follow-up turn with the Deep Research agent loop, the library tools and the database
 * tools, then persist it. Streams `status` (tool steps), `evidence` (passages and records new to the
 * page), `answer_delta` and a final `answer` whose citations are canonical ids, as a quick-search
 * answer's are. A turn cancelled while its answer streams ends with `status: cancelled` carrying the
 * partial answer as stored, and is stored cancelled with it, never as done.
 */
export async function executeFollowUp(followUpId: string, write: SseWriter, signal: AbortSignal): Promise<void> {
  const turn = getFollowUp(followUpId);
  if (turn == null) throw new Error(`Follow-up ${followUpId} not found`);
  try {
    const outcome = await answerFollowUp(turn, write, signal);
    finishFollowUp(turn.id, outcome);
    if (outcome.status === "done") write("answer", { text: outcome.answer });
    else write("status", { step: "cancelled", answer: outcome.answer });
  } catch (err) {
    if (signal.aborted) finishFollowUp(turn.id, { status: "cancelled" });
    else finishFollowUp(turn.id, { status: "error", error: errorText(err), errorCode: apiErrorCode(err) });
    throw err;
  }
}

type FollowUpQuery = NonNullable<ReturnType<typeof getQueryWithContexts>>;

/** How a turn's answering ended: answered, or cancelled with whatever answer it had streamed by then. */
interface TurnOutcome {
  status: "done" | "cancelled";
  answer: string;
  evidence: FollowUpEvidence[];
}

async function answerFollowUp(turn: FollowUpRow, write: SseWriter, signal: AbortSignal): Promise<TurnOutcome> {
  const query = getQueryWithContexts(turn.queryId);
  if (query == null) throw new Error(`Query ${turn.queryId} not found`);
  const kind = query.searchMode === "deep_research" ? "deep_research" : "quick";
  // Turns after this one are dropped before it is regenerated, so the thread here is the turns before it.
  // Reserve page numbers for every prior turn with persisted evidence (including cancelled turns that kept
  // cited sources), while only passing completed turns into the prompt.
  const priorTurns = listFollowUps(turn.queryId).filter((other) => other.seq < turn.seq);
  const earlier = priorTurns.filter((other) => other.status === "done");

  const numbering = new ThreadNumbering();
  // Records come back frozen: a record already on the page keeps its snapshot and its number.
  const store = new DomainEvidenceStore();
  const passages: ThreadPassage[] = [];
  const records: FollowUpRecord[] = [];
  const abstractIds = new Map<string, string>();
  if (kind === "quick") {
    for (const context of query.contexts) {
      if (context.rank == null) continue;
      numbering.reserveOnPage(context.id, context.rank);
      if (context.fullTextAvailable === 0) {
        abstractIds.set(abstractSourceKey({ doi: context.docDoi, title: context.docTitle ?? "" }), context.id);
      }
      passages.push({
        tag: `E${context.rank}`,
        title: context.docTitle,
        authors: context.docAuthors,
        year: context.docYear,
        journal: context.docJournal,
        section: context.section,
        text: context.sourceText ?? context.summary,
        abstractOnly: context.fullTextAvailable === 0,
        doi: context.docDoi,
        rationale: context.rationale,
      });
    }
  } else {
    restoreReportRecords(getDrReportSource(turn.queryId)?.references ?? [], numbering, store);
  }
  const restoredRecords: FollowUpRecord[] = [];
  for (const other of priorTurns) {
    const includeInPrompt = other.status === "done";
    for (const item of other.evidence) {
      numbering.reserveOnPage(item.contextId, item.rank);
      if (item.kind === "record") {
        restoredRecords.push(item);
        if (includeInPrompt) records.push(item);
        continue;
      }
      if (kind === "quick" && item.fullTextAvailable === false) {
        abstractIds.set(abstractSourceKey({ doi: item.docDoi ?? null, title: item.docTitle ?? "" }), item.contextId);
      }
      if (includeInPrompt) {
        passages.push({
          tag: `E${item.rank}`,
          title: item.docTitle,
          authors: item.docAuthors,
          year: item.docYear,
          journal: item.docJournal,
          section: item.section,
          text: item.sourceText ?? item.summary,
          ...(kind === "quick" ? { abstractOnly: item.fullTextAvailable === false, doi: item.docDoi } : {}),
        });
      }
    }
  }
  store.restoreReportReferences(restoredRecords.map((record) => record.reference));

  const citedPapers = resolvePaperMentions(turn.mentions, "skip");
  const citedIds = new Set(citedPapers.map((paper) => paper.paperId));
  const userMessage = buildFollowUpUserMessage({
    kind,
    originalQuestion: query.question,
    // A list-only search has its evidence and no answer; any other run is followed up on its result.
    result:
      query.listOnly && (query.answer ?? "").trim().length === 0 ? null : numbering.toShortTags(query.answer ?? ""),
    passages,
    records,
    earlierTurns: earlier.map((other) => ({
      question: other.question,
      quote: other.quote,
      answer: numbering.toShortTags(other.answer),
    })),
    quote: turn.quote,
    cited: citedPapers,
    question: turn.question,
  });

  // The loop streams every step's text; the page shows it as the answer and clears it when a tool runs,
  // so `draft` (what a cancel keeps) is the text since the last tool step.
  let draft = "";
  const relay: SseWriter = (event, data) => {
    if (event === "dr_agent_tool" || event === "progress") return write(event, data);
    if (event !== "dr_agent_text") return;
    const { text } = agentTextSchema.parse(data);
    draft += text;
    return write("answer_delta", { text });
  };
  const evidenceRegistry = new Map<string, DrEvidenceItem>();
  const found = new Map<string, FollowUpEvidence>();
  /** An answer as stored, with the sources it cites among those this turn found. */
  const cite = (raw: string): Omit<TurnOutcome, "status"> => {
    const answer = numbering.toStored(raw, found.keys(), userMessage);
    const cited = new Set(extractCanonicalCitationIds(answer));
    const evidence = [...found.values()].filter((item) => cited.has(item.contextId)).sort((a, b) => a.rank - b.rank);
    return { answer, evidence };
  };
  const runTool: ToolExecutor = async (call, toolCtx) => {
    draft = "";
    const args = parseLlmArgs(toolArgsSchema, sanitizeLlmArgs(JSON.parse(jsonrepair(call.arguments))));
    const lookup = [args.condition, args.intervention, args.term].filter((part) => part != null).join(" · ");
    // A label read by its set id is named by its drug: the id means nothing to the reader.
    const label = args.setId != null ? (store.labelDrugName(args.setId) ?? args.setId) : undefined;
    const subject =
      args.query ??
      args.queries?.join(" · ") ??
      args.nctId ??
      args.drugName ??
      label ??
      args.id ??
      (lookup || undefined);
    write("status", {
      step: "tool",
      tool: call.name,
      query: subject,
      source: args.source,
      papers: args.candidateIds?.length ?? args.paperIds?.length,
    });
    // Local all-library searches have no acquisition target. Create one only for a valid ingest,
    // synchronously before tools can run concurrently, and persist it for later turns and retries.
    if (
      call.name === "ingest_papers" &&
      toolCtx.libraryId == null &&
      args.candidateIds?.some((id) => toolCtx.candidateCache?.getCandidate(id) != null) === true
    ) {
      signal.throwIfAborted();
      const library = createLibrary(
        query.title ?? query.question,
        query.question,
        kind === "deep_research" ? "deep_research" : "user",
      );
      attachQueryLibrary(query.id, library.id);
      toolCtx.libraryId = library.id;
    }
    let result = await executeTool(call, toolCtx);
    if (kind === "quick" && call.name === "ingest_papers") {
      const candidates = toolCtx.candidateCache?.getCandidates(args.candidateIds ?? []) ?? [];
      const matches = findCorpusMatches(candidates);
      const abstracts: string[] = [];
      for (const paper of candidates) {
        if (matches.get(paper)?.fullText === true) continue;
        // The agent chose these candidates to ingest from a reranked search; every abstract is evidence.
        const fallback = metadataFallbackFromPaper(paper, abstracts.length + 1);
        if (fallback == null) continue;
        const key = abstractSourceKey(fallback);
        const contextId = abstractIds.get(key) ?? abstractContextId(fallback);
        abstractIds.set(key, contextId);
        const rank = numbering.place(contextId, contextId);
        if (rank != null && !found.has(contextId)) {
          const evidence = { ...buildAbstractEvidence(fallback, contextId, rank), kind: "passage" as const };
          found.set(contextId, evidence);
          write("evidence", evidence);
        }
        abstracts.push(`[${numbering.tags.tagFor(contextId)}]\n${formatAbstractEvidence(fallback)}`);
      }
      if (abstracts.length > 0) {
        result = {
          ...result,
          result: `${result.result}\n\nAbstract-only evidence (full text unavailable):\n${abstracts.join("\n\n")}`,
        };
      }
    }
    // The loop runs one step's read-only calls concurrently, so any of them may add to the registry;
    // `found` alone decides what the page has already been sent.
    const fresh = [...evidenceRegistry].flatMap(([key, item]) => {
      const contextId = item.kind === "paper_chunk" ? ctxId(key) : item.canonicalId;
      return found.has(contextId) ? [] : [{ key, item, contextId }];
    });
    const papers = batchGetPaperSummaries([
      ...new Set(fresh.flatMap(({ item }) => (item.kind === "paper_chunk" ? [item.result.paperId] : []))),
    ]);
    const sectionKinds = enclosingSectionKinds(
      fresh.flatMap(({ item, contextId }) => (item.kind === "paper_chunk" ? [contextId] : [])),
    );
    for (const { key, item, contextId } of fresh) {
      const rank = numbering.place(key, contextId);
      if (rank == null) continue; // already on the reader's page
      const evidence =
        item.kind === "paper_chunk"
          ? {
              ...evidenceFromRetrieved(
                item.result,
                rank,
                papers.get(item.result.paperId)?.hasLocalPdf ?? false,
                sectionKinds.get(contextId) ?? null,
              ),
              ...(citedIds.has(item.result.paperId) ? { mentioned: true } : {}),
            }
          : recordFromEvidence(item, rank);
      found.set(evidence.contextId, evidence);
      write("evidence", evidence);
    }
    return result;
  };

  const settings = getSettings();
  const scope = searchScope(query, kind);
  const ctx: ToolContext = {
    ...scope,
    queryId: query.id,
    agentId: "followup",
    write: relay,
    progress: createProgressReporter({ sseWriter: relay, sseLevel: "paper" }),
    signal,
    allowedTools: FOLLOW_UP_TOOL_NAMES,
    candidateCache: new CandidateCache(),
    summarizer: settings.llm.summarizer,
    evidenceRegistry,
    shortTagRegistry: numbering.tags,
    searchLibraryCache: new Map(),
    domainEvidenceStore: store,
  };
  write("status", { step: "answering" });
  let result: Awaited<ReturnType<typeof runAgentLoop>>;
  try {
    result = await runAgentLoop({
      systemPrompt: buildFollowUpSystemPrompt(kind),
      userMessage,
      tools: resolveTools(FOLLOW_UP_TOOLS, undefined, undefined, scope.searchScope),
      config: settings.llm.answer,
      ctx,
      maxSteps: MAX_STEPS,
      terminalTools: [],
      executeTool: runTool,
      summaryPrompt: FOLLOW_UP_FINAL_PROMPT,
    });
  } catch (err) {
    if (signal.aborted) return { status: "cancelled", ...cite(draft) };
    throw err;
  }

  const raw = result.lastResponse?.text ?? "";
  const stopReason = result.lastResponse?.stopReason ?? "";
  if (raw.trim().length === 0) {
    if (stopReason === "length") {
      throw new ProviderError(
        `Answer model returned no text: output token limit was reached before generation finished`,
        settings.llm.answer.provider,
        false,
        { finishReason: stopReason },
      );
    }
    throw new Error(`The answer model returned no text (loop ended: ${result.reason})`);
  }
  if (stopReason === "length") {
    log.warn({ module: "FollowUpExecutor" }, `Follow-up answer truncated by token limit (${raw.length} chars)`);
  }
  return { status: "done", ...cite(raw) };
}

/**
 * The libraries a turn searches: a quick search's follow-up searches what the search did; a report's,
 * every library, as Deep Research does. The one place a follow-up reads the run's library.
 */
function searchScope(
  query: FollowUpQuery,
  kind: "quick" | "deep_research",
): Pick<ToolContext, "libraryId" | "searchScope"> {
  // A run over every library may have no library of its own (a local search ingests nothing).
  if (kind === "deep_research" || query.libraryScope === "all" || query.libraryId == null) {
    return { libraryId: query.libraryId, searchScope: "all" };
  }
  return { libraryId: query.libraryId, searchScope: [query.libraryId] };
}

/**
 * A report keeps its numbers: new sources continue after its last reference, and the records it cites
 * come back as the report froze them, under the report's number, instead of being looked up again.
 */
function restoreReportRecords(references: unknown[], numbering: ThreadNumbering, store: DomainEvidenceStore): void {
  const numbered = referenceKindsSchema.parse(references);
  numbering.skipPast(Math.max(0, ...numbered.map((reference) => reference.refNum)));
  const records: DomainReference[] = [];
  for (const reference of numbered) {
    if (reference.kind === "paper") continue;
    const parsed = domainReferenceSchema.safeParse(reference);
    if (parsed.success) records.push(parsed.data);
    else
      log.warn(
        { module: "FollowUp" },
        `Report reference [${reference.refNum}] is not a readable record; it is looked up live if asked`,
      );
  }
  store.restoreReportReferences(records);
  for (const record of records) {
    if (store.get(record.canonicalId) != null) numbering.reserveReportRecord(record.canonicalId, record.refNum);
    else
      log.warn(
        { module: "FollowUp" },
        `Report record ${record.canonicalId} was not restored; it is looked up live if asked`,
      );
  }
}
