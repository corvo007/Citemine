import type { z } from "zod";
import type { ToolCall } from "@/Providers/LLM";
import type { ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import { InternalError, BadRequestError } from "@/Lib/Errors/ApiError";
import { ServiceDownError } from "@/Lib/Errors/ServiceHealth";
import {
  searchOnlineParamsSchema,
  ingestPapersParamsSchema,
  getReferencesParamsSchema,
  findSimilarParamsSchema,
  searchLibraryParamsSchema,
  readPaperParamsSchema,
  READ_PAPER_MAX_CHUNKS,
  getPaperDetailsParamsSchema,
  addToLibraryParamsSchema,
  removePaperParamsSchema,
  askUserParamsSchema,
  batchCallSchema,
  batchEnvelopeSchema,
  manageTodoParamsSchema,
  type BatchResultItem,
} from "@/Types/DrTools";
import { jsonrepair } from "jsonrepair";
import { batchGetAbstracts } from "@/Services/Library/PaperRepository";
import { sanitizeLlmArgs, parseLlmArgs } from "@/Lib/Models/LlmToolArgs";
import { formatEvidenceBlocks, formatChunkLabel } from "@/Lib/Evidence/EvidenceBlocks";
import { refreshPaperEvidence, registerPaperEvidence } from "@/Services/Query/DeepResearch/PaperEvidenceLedger";
import { emitTodoPlan } from "@/Services/Query/DeepResearch/TodoState";
import { log } from "@/Lib/Logger";
import type { AskUserResponse } from "@/Types/DrTools";
import {
  searchTrialsBodySchema,
  getTrialBodySchema,
  getDrugLabelBodySchema,
  getDrugSafetyBodySchema,
} from "@/Types/Domain";
import { formatTrialList } from "@/Providers/Domain/ClinicalTrialsFormat";
import { formatDrugLabelLookup } from "@/Providers/Domain/OpenFdaFormat";
import { databaseSearchSchema, databaseReadSchema } from "@/Types/Database";
import { DATABASE_SOURCE_GUIDE } from "@/Providers/Domain/Databases";
import { prewarmQueryEmbeddings } from "@/Services/Query/LocalRetrieval";
import {
  executeSearchOnline,
  formatCandidateList,
  executeIngestPapers,
  executeGetReferences,
  executeFindSimilar,
  executeSearchLibrary,
  executeReadPaper,
  executeGetPaperDetails,
  executeGetCorpusOverview,
  executeAddToLibrary,
  executeRemovePaper,
} from "@/Services/Query/DeepResearch/PaperTools";

// ── Tool Execution ──────────────────────────────────────────

/**
 * Run one tool call and record its outcome: `ok`, or the error it raised or returned as an
 * `ERROR:` result, and how many characters of result the agent was handed (null when the call raised
 * and returned none), which is what the call adds to the agent's context, and how long the call took.
 * Aborts are not outcomes and pass through unrecorded.
 */
export async function executeTool(call: ToolCall, ctx: ToolContext): Promise<{ result: string; isTerminal: boolean }> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  const startedAt = Date.now();
  const recordOutcome = (error: string | null, resultChars: number | null): void => {
    emit("dr_agent_tool_result", {
      agentId: ctx.agentId,
      tool: call.name,
      callId: call.id,
      ok: error == null,
      error,
      resultChars,
      durationMs: Date.now() - startedAt,
    });
  };
  try {
    const outcome = await runTool(call, ctx);
    recordOutcome(outcome.result.startsWith("ERROR:") ? outcome.result.slice(0, 500) : null, outcome.result.length);
    return outcome;
  } catch (err) {
    if (!(err instanceof Error && err.name === "AbortError"))
      recordOutcome(
        err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 500) : String(err).slice(0, 500),
        null,
      );
    throw err;
  }
}

async function runTool(call: ToolCall, ctx: ToolContext): Promise<{ result: string; isTerminal: boolean }> {
  // Enforce role-based tool access — reject tools not in this role's tool set
  if (ctx.allowedTools != null && !ctx.allowedTools.has(call.name)) {
    log.warn({ module: "DR" }, `${ctx.agentId} tried to call "${call.name}" which is not in its tool set`);
    return {
      result: `ERROR: Tool "${call.name}" is not available to you. Your available tools are: ${[...ctx.allowedTools].join(", ")}. Use only these tools.`,
      isTerminal: false,
    };
  }

  const emit = ctx.emitDrEvent ?? ctx.write;
  // The page shows the arguments the call runs with, repaired from the model's text; text that no
  // repair parses is shown as written, and the call fails. `callId` ties a call's later progress to
  // it: calls in one step or one batch_execute run together.
  let args: unknown;
  try {
    args = sanitizeLlmArgs(JSON.parse(jsonrepair(call.arguments)));
  } finally {
    const detail = args === undefined ? call.arguments : JSON.stringify(args);
    emit("dr_agent_tool", { agentId: ctx.agentId, tool: call.name, callId: call.id, detail });
  }

  switch (call.name) {
    case "search_online": {
      const params = parseLlmArgs(searchOnlineParamsSchema, args);
      const { candidates, diagnostics } = await executeSearchOnline(params, ctx);
      const diag = diagnostics.length > 0 ? `\n\nNote: ${diagnostics.join("; ")}` : "";
      if (candidates.length === 0) {
        const parts = ["No papers found."];
        parts.push(`Searched: ${params.queries.map((q) => `"${q}"`).join(", ")}`);
        if (params.sources != null && params.sources.length > 0) parts.push(`Sources: ${params.sources.join(", ")}`);
        if (params.filters != null) {
          const active = Object.entries(params.filters)
            .filter(([, v]) => v != null)
            .map(([k, v]) => `${k}=${JSON.stringify(v)}`);
          if (active.length > 0) parts.push(`Filters: ${active.join(", ")}`);
        }
        if (diag.length > 0) parts.push(diag.trim());
        parts.push(
          "Try different keywords, remove filters, or use batch_execute with separate search_online calls for different topics.",
        );
        return { result: parts.join("\n"), isTerminal: false };
      }
      return { result: formatCandidateList(candidates) + diag, isTerminal: false };
    }
    case "ingest_papers": {
      const params = parseLlmArgs(ingestPapersParamsSchema, args);
      const result = await executeIngestPapers(params, ctx, call.id);
      return { result, isTerminal: false };
    }
    case "get_references": {
      const params = parseLlmArgs(getReferencesParamsSchema, args);
      const { candidates, notes } = await executeGetReferences(params, ctx);
      if (candidates.length === 0) {
        return {
          result:
            "No references/citations returned by the available sources. This does not establish that the paper has none.",
          isTerminal: false,
        };
      }
      return { result: formatCandidateList(candidates, notes), isTerminal: false };
    }
    case "find_similar": {
      const params = parseLlmArgs(findSimilarParamsSchema, args);
      const candidates = await executeFindSimilar(params, ctx);
      if (candidates.length === 0) {
        return {
          result: "No similar papers found. Try get_references instead, or search_online with different queries.",
          isTerminal: false,
        };
      }
      return { result: formatCandidateList(candidates), isTerminal: false };
    }
    case "search_library": {
      const params = parseLlmArgs(searchLibraryParamsSchema, args);
      const found = await executeSearchLibrary(params, ctx);
      // Registered structurally: the Writer reads evidence from the registry, not message history.
      const chunks = registerPaperEvidence(ctx.evidenceRegistry, found, ctx.domainEvidenceStore.listClinicalTrials());
      if (chunks.length === 0) {
        const parts = [`No evidence found. Query: "${params.query}"`];
        if (params.paperIds != null && params.paperIds.length > 0)
          parts.push(`Paper scope: ${params.paperIds.join(", ")}`);
        if (params.filters != null) {
          const active = Object.entries(params.filters)
            .filter(([, v]) => v != null)
            .map(([k, v]) => `${k}=${JSON.stringify(v)}`);
          if (active.length > 0) parts.push(`Filters: ${active.join(", ")}`);
        }
        if (params.sentenceFunctions != null && params.sentenceFunctions.length > 0) {
          parts.push(
            `Sentence functions: ${params.sentenceFunctions.join(", ")} (only passages labelled by the local classifier on English full-text papers; some fields rarely write explicit limitation sections)`,
          );
        }
        parts.push(
          params.sentenceFunctions != null && params.sentenceFunctions.length > 0
            ? "Try searching again without sentenceFunctions, use different keywords, remove paperIds to search all papers, or check if papers are ingested with full text."
            : "Try different keywords, remove paperIds to search all papers, or check if papers are ingested with full text.",
        );
        return { result: parts.join("\n"), isTerminal: false };
      }
      // Trace how much the repeat collapse saves, so the next E2E can measure it per agent.
      const repeated = chunks.filter((chunk) => ctx.shownEvidence?.has(chunk.objectId) === true);
      if (repeated.length > 0) {
        ctx.tracer?.event("dr_evidence_reuse", {
          attrs: {
            agentId: ctx.agentId,
            returned: chunks.length,
            repeated: repeated.length,
            charsSaved: repeated.reduce((sum, chunk) => sum + chunk.content.length, 0),
          },
        });
      }
      // DR roles get each paper's abstract once, with its first passage (11-15, user); the follow-up does not.
      const given = ctx.givenAbstracts;
      const abstracts =
        given != null
          ? {
              byPaper: batchGetAbstracts([
                ...new Set(chunks.filter((chunk) => !given.has(chunk.paperId)).map((chunk) => chunk.paperId)),
              ]),
              given,
            }
          : undefined;
      return {
        result: formatEvidenceBlocks(chunks, ctx.shortTagRegistry, ctx.shownEvidence, abstracts),
        isTerminal: false,
      };
    }
    case "read_paper": {
      const params = parseLlmArgs(readPaperParamsSchema, args);
      const chunks = registerPaperEvidence(
        ctx.evidenceRegistry,
        executeReadPaper(params, ctx),
        ctx.domainEvidenceStore.listClinicalTrials(),
      );
      if (chunks.length === 0) {
        return { result: "No chunks found for the given paper/page range.", isTerminal: false };
      }
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      const paper = chunks[0]!;
      const studyUnits =
        (paper.linkedNctIds?.length ?? 0) > 0 ? ` | studyUnit:${paper.linkedNctIds?.join(",") ?? ""}` : "";
      const header = `Paper: ${paper.paperTitle} (${paper.year}) | ${paper.journal || "journal n/a"} | DOI:${paper.doi ?? "n/a"} | PMID:${paper.pmid ?? "n/a"} | sourceUnit:${paper.sourceUnit ?? paper.paperId}${studyUnits}\n---`;
      const body = chunks
        .map((c) => {
          const typeTag = c.chunkType !== "text" ? ` [${c.chunkType}]` : "";
          const cl = formatChunkLabel(c.chunkIndex);
          // Match search_library: short [E#] tag when a section registry is active, else the canonical objectId.
          const tag = ctx.shortTagRegistry != null ? ctx.shortTagRegistry.tagFor(c.objectId) : c.objectId;
          return `[${tag}]${cl ? ` ${cl}` : ""}${typeTag}\n${c.content}`;
        })
        .join("\n\n");
      const capNotice =
        params.requestedEnd > params.endChunk
          ? `\n\n[Range capped to ${READ_PAPER_MAX_CHUNKS} chunks: returned ${params.startChunk}-${params.endChunk} of requested ${params.startChunk}-${params.requestedEnd}. Call read_paper again with start=${params.endChunk + 1}, end=${Math.min(params.requestedEnd, params.endChunk + READ_PAPER_MAX_CHUNKS)} for the next slice.]`
          : "";
      return { result: `${header}\n${body}${capNotice}`, isTerminal: false };
    }
    case "get_paper_details": {
      const params = parseLlmArgs(getPaperDetailsParamsSchema, args);
      const details = executeGetPaperDetails(params, ctx);
      return { result: JSON.stringify(details), isTerminal: false };
    }
    case "get_corpus_overview": {
      const overview = executeGetCorpusOverview(ctx);
      return { result: JSON.stringify(overview), isTerminal: false };
    }
    case "database_guide":
      return { result: DATABASE_SOURCE_GUIDE, isTerminal: false };
    case "search_database": {
      const params = parseLlmArgs(databaseSearchSchema, args);
      const page = await ctx.domainEvidenceStore.databases.search(params, ctx.signal);
      return { result: JSON.stringify(page), isTerminal: false };
    }
    case "get_database_record": {
      const params = parseLlmArgs(databaseReadSchema, args);
      const evidence = await ctx.domainEvidenceStore.databases.read(params, ctx.signal);
      ctx.evidenceRegistry?.set(evidence.canonicalId, evidence);
      return {
        result: ctx.domainEvidenceStore.formatForAgent(evidence, ctx.shortTagRegistry, { databaseRead: params }),
        isTerminal: false,
      };
    }
    case "search_clinical_trials": {
      const params = parseLlmArgs(searchTrialsBodySchema, args);
      const { trials, page, cacheHit } = await ctx.domainEvidenceStore.searchTrials(params, ctx.signal);
      const source = cacheHit
        ? "Run snapshot cache hit (no ClinicalTrials.gov request)."
        : "Live ClinicalTrials.gov response cached for this DR run.";
      return { result: `${source}\n\n${formatTrialList(trials, page)}`, isTerminal: false };
    }
    case "get_trial_details": {
      const params = parseLlmArgs(getTrialBodySchema, args);
      const { evidence, cacheHit } = await ctx.domainEvidenceStore.getTrialDetail(params.nctId, ctx.signal);
      ctx.evidenceRegistry?.set(evidence.canonicalId, evidence);
      refreshPaperEvidence(ctx.evidenceRegistry, ctx.domainEvidenceStore.listClinicalTrials());
      const source = cacheHit
        ? "Frozen run snapshot reused; no live request was made."
        : "Live detail frozen into the shared DR run snapshot.";
      return {
        result: `${source}\n\n${ctx.domainEvidenceStore.formatForAgent(evidence, ctx.shortTagRegistry, { trialRead: params })}`,
        isTerminal: false,
      };
    }
    case "get_drug_label": {
      const params = parseLlmArgs(getDrugLabelBodySchema, args);
      const { lookup, evidence, cacheHit } = await ctx.domainEvidenceStore.getDrugLabel(params, ctx.signal);
      if (evidence == null) {
        return { result: formatDrugLabelLookup(lookup, params.sections, params), isTerminal: false };
      }
      ctx.evidenceRegistry?.set(evidence.canonicalId, evidence);
      const source = cacheHit
        ? "Run snapshot cache hit (no openFDA label request)."
        : "Live FDA label frozen for this DR run.";
      return {
        result: `${source}\n\n${ctx.domainEvidenceStore.formatForAgent(evidence, ctx.shortTagRegistry, {
          labelSections: params.sections,
          labelRead: params,
        })}`,
        isTerminal: false,
      };
    }
    case "get_drug_safety": {
      const params = parseLlmArgs(getDrugSafetyBodySchema, args);
      const { evidence, cacheHit } = await ctx.domainEvidenceStore.getDrugSafety(params, ctx.signal);
      if (evidence == null) {
        return {
          result: `No matching FAERS report records were found for ${params.drugName}. Absence of reports is not evidence of absence of risk.`,
          isTerminal: false,
        };
      }
      ctx.evidenceRegistry?.set(evidence.canonicalId, evidence);
      const source = cacheHit
        ? "Run snapshot cache hit (no openFDA FAERS request)."
        : "Live openFDA FAERS aggregate frozen for this DR run.";
      return {
        result: `${source}\n\n${ctx.domainEvidenceStore.formatForAgent(evidence, ctx.shortTagRegistry)}`,
        isTerminal: false,
      };
    }
    case "add_to_library": {
      const params = parseLlmArgs(addToLibraryParamsSchema, args);
      executeAddToLibrary(params, ctx);
      return { result: `Paper ${params.sourceWorkId} tagged to research library.`, isTerminal: false };
    }
    case "remove_paper": {
      const params = parseLlmArgs(removePaperParamsSchema, args);
      executeRemovePaper(params, ctx);
      return { result: `Paper ${params.paperId} removed: ${params.reason}`, isTerminal: false };
    }
    case "ask_user": {
      const params = parseLlmArgs(askUserParamsSchema, args);
      const response = await executeAskUser(params, ctx);
      return { result: JSON.stringify(response), isTerminal: false };
    }
    case "batch_execute": {
      const { calls } = parseLlmArgs(batchEnvelopeSchema, nestFlattenedBatchArguments(args));
      const results = await executeBatchExecute(calls, ctx);
      return { result: JSON.stringify(results), isTerminal: false };
    }
    case "manage_todo": {
      const params = parseLlmArgs(manageTodoParamsSchema, args);
      if (ctx.todoState == null) throw new InternalError("TodoState not initialized for this role");
      switch (params.action) {
        case "plan": {
          if (params.items == null || params.items.length === 0) {
            throw new BadRequestError("manage_todo(plan) requires non-empty 'items' array");
          }
          ctx.todoState.plan(params.items);
          emitTodoPlan(emit, ctx.agentId, ctx.todoState);
          break;
        }
        case "check": {
          if (params.itemId == null) throw new BadRequestError("manage_todo(check) requires 'itemId'");
          const rawOutput = params.output ?? {};
          const validatedOutput = ctx.todoOutputValidator?.(params.itemId, rawOutput) ?? rawOutput;
          ctx.todoState.check(params.itemId, validatedOutput);
          emit("dr_todo_update", { agentId: ctx.agentId, action: "check", item: ctx.todoState.item(params.itemId) });
          break;
        }
        case "skip": {
          if (params.itemId == null) throw new BadRequestError("manage_todo(skip) requires 'itemId'");
          if (params.reason == null) throw new BadRequestError("manage_todo(skip) requires 'reason'");
          ctx.todoState.skip(params.itemId, params.reason);
          emit("dr_todo_update", { agentId: ctx.agentId, action: "skip", item: ctx.todoState.item(params.itemId) });
          break;
        }
      }
      const snapshot = ctx.todoState.snapshot();
      const doneCount = snapshot.filter((i) => i.status === "done").length;
      const skippedCount = snapshot.filter((i) => i.status === "skipped").length;
      return {
        result: `Todo updated. ${ctx.todoState.pendingCount()} pending, ${doneCount} done, ${skippedCount} skipped.`,
        isTerminal: false,
      };
    }
    default:
      throw new InternalError(`Unknown tool: ${call.name}`);
  }
}

async function executeAskUser(params: z.infer<typeof askUserParamsSchema>, ctx: ToolContext): Promise<AskUserResponse> {
  if (ctx.userInteraction == null) throw new InternalError("UserInteraction not initialized");
  const interactionId = ctx.userInteraction.nextId(ctx.agentId);
  (ctx.emitDrEvent ?? ctx.write)("dr_ask_user", {
    interactionId,
    agentId: ctx.agentId,
    header: params.header,
    question: params.question,
    options: params.options,
    multiSelect: params.multiSelect,
  });
  return ctx.userInteraction.waitForResponse(interactionId, ctx.signal);
}

/** Compact summary of tool call arguments for batch_execute result attribution. */
function summarizeArgs(args: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(args)) {
    if (v == null) continue;
    const s = typeof v === "string" ? v : JSON.stringify(v);
    parts.push(`${k}=${s.length > 60 ? s.slice(0, 57) + "..." : s}`);
  }
  return parts.join(" ").slice(0, 120);
}

/**
 * Models sometimes write a batched call as {tool, source, id} instead of {tool, arguments: {source, id}}.
 * Only a call with no `arguments` key is rewritten; the schema still validates the result.
 */
export function nestFlattenedBatchArguments(args: unknown): unknown {
  if (args == null || typeof args !== "object" || !("calls" in args) || !Array.isArray(args.calls)) return args;
  const calls: unknown[] = args.calls.map((call: unknown) => {
    if (call == null || typeof call !== "object" || Array.isArray(call) || "arguments" in call) return call;
    const entries = Object.entries(call);
    const tool = entries.find(([key]) => key === "tool")?.[1];
    return { tool, arguments: Object.fromEntries(entries.filter(([key]) => key !== "tool")) };
  });
  return { ...args, calls };
}

function normalizeBatchToolName(toolName: string, allowedTools?: ReadonlySet<string>): string {
  if (allowedTools == null || allowedTools.has(toolName)) return toolName;

  const proxyPrefix = "default_api:";
  if (toolName.startsWith(proxyPrefix)) {
    const unprefixed = toolName.slice(proxyPrefix.length);
    if (allowedTools.has(unprefixed)) return unprefixed;
  }

  return toolName;
}

async function executeBatchExecute(rawCalls: unknown[], ctx: ToolContext): Promise<BatchResultItem[]> {
  const FORBIDDEN = new Set(["batch_execute", "manage_todo"]);
  const LOCAL_READONLY = new Set(["get_paper_details", "get_corpus_overview", "read_paper", "search_library"]);
  // Each call is checked on its own: a malformed call is answered with its error and the others still
  // run, so one slip does not discard the evidence the rest would have returned.
  const entries = rawCalls.map((raw, i) => {
    const parsed = batchCallSchema.safeParse(raw);
    if (parsed.success) {
      return { call: { ...parsed.data, tool: normalizeBatchToolName(parsed.data.tool, ctx.allowedTools) } };
    }
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "call"}: ${issue.message}`);
    return {
      tool:
        raw != null && typeof raw === "object" && "tool" in raw && typeof raw.tool === "string" ? raw.tool : "unknown",
      error: `Call ${i + 1} was not run. Every call needs {"tool": string, "arguments": object} (${issues.join("; ")})`,
    };
  });
  const calls = entries.flatMap((entry) => (entry.call != null ? [entry.call] : []));
  const nonLocalSem = new Semaphore(10);

  const searchQueries: string[] = [];
  for (const call of calls) {
    if (call.tool !== "search_library") continue;
    const rawQuery = call.arguments["query"];
    if (typeof rawQuery === "string" && rawQuery.trim().length > 0) searchQueries.push(rawQuery.trim());
  }
  if (searchQueries.length >= 2) await prewarmQueryEmbeddings(searchQueries, ctx.signal);

  const results = await Promise.allSettled(
    calls.map(async (call) => {
      if (FORBIDDEN.has(call.tool)) throw new BadRequestError(`Cannot nest ${call.tool} inside batch_execute`);
      // Enforce role-based tool access per independent call: one invalid member must not discard
      // successful evidence returned by the rest of the batch.
      if (ctx.allowedTools != null && !ctx.allowedTools.has(call.tool)) {
        throw new BadRequestError(
          `Tool "${call.tool}" is not available to this role. Available: ${[...ctx.allowedTools].join(", ")}`,
        );
      }
      const isLocal = LOCAL_READONLY.has(call.tool);
      if (!isLocal) await nonLocalSem.acquire(ctx.signal);
      try {
        const toolCall: ToolCall = {
          id: `batch-${call.tool}-${Math.random().toString(36).slice(2, 8)}`,
          name: call.tool,
          arguments: JSON.stringify(call.arguments),
        };
        const outcome = await executeTool(toolCall, ctx);
        return { tool: call.tool, args: summarizeArgs(call.arguments), result: outcome.result };
      } finally {
        if (!isLocal) nonLocalSem.release();
      }
    }),
  );

  for (const r of results) {
    if (r.status === "rejected" && r.reason instanceof Error) {
      if (r.reason.name === "AbortError") throw r.reason;
      if (r.reason instanceof ServiceDownError) throw r.reason;
    }
  }

  let ran = 0;
  return entries.map((entry): BatchResultItem => {
    if (entry.call == null) return { tool: entry.tool, args: "", error: entry.error };
    const r = results[ran++];
    if (r?.status === "fulfilled") return r.value;
    return {
      tool: entry.call.tool,
      args: summarizeArgs(entry.call.arguments),
      error: r?.reason instanceof Error ? r.reason.message : String(r?.reason),
    };
  });
}

/** Pre-batch query embeddings for concurrent native `search_library` tool calls emitted in one turn. */
export async function prewarmToolCallGroupQueries(group: readonly ToolCall[], signal?: AbortSignal): Promise<void> {
  if (group.length < 2) return;
  const queries: string[] = [];
  for (const call of group) {
    if (call.name !== "search_library") continue;
    try {
      const parsed: unknown = sanitizeLlmArgs(JSON.parse(jsonrepair(call.arguments)));
      if (parsed != null && typeof parsed === "object" && !Array.isArray(parsed) && "query" in parsed) {
        const rawQuery = parsed.query;
        if (typeof rawQuery === "string" && rawQuery.trim().length > 0) queries.push(rawQuery.trim());
      }
    } catch {
      /* malformed arguments still surface normally when the individual tool call runs */
    }
  }
  if (queries.length >= 2) await prewarmQueryEmbeddings(queries, signal);
}
