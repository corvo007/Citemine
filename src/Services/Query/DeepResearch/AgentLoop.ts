import {
  chatWithTools,
  type ChatMessage,
  type ToolSpec,
  type ToolCall,
  type LlmToolResponse,
  type OnTextChunk,
  type OnReasoningChunk,
} from "@/Providers/LLM";
import { z } from "zod";
import type { LlmProvider } from "@/Types/Settings";
import { getContextWindow, getModelCapabilities } from "@/Lib/Models/ModelCapabilities";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import type { ProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import { compactMessages } from "@/Services/Query/DeepResearch/ContextCompression";
import type { CandidateCache } from "./CandidateCache";
import type { UserInteractionRegistry } from "./UserInteraction";
import type { TodoState, TodoItem } from "./TodoState";
import type { DrEventEmitter } from "./DrEventRepository";
import type { QueryFilters } from "@/Types/Query";
import type { RetrieveResult, LibraryScope } from "@/Types/Library";
import type { DrEvidenceItem } from "@/Types/DeepResearch";
import type { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import type { DomainEvidenceStore } from "./DomainEvidenceStore";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";
import { ServiceDownError } from "@/Lib/Errors/ServiceHealth";
import { isRetryable } from "@/Lib/Errors/ApiError";
import {
  DEFAULT_SUMMARY_PROMPT,
  STEP_BUDGET_USED_NOTE,
  TOOL_CALL_AS_TEXT_PROMPT,
  TOOL_CALL_NOT_RUN_PROMPT,
} from "./Prompts";
import { splitToolCallMarkup } from "@/Lib/Models/ToolCallMarkup";
import { runToolCallGroup, scheduleToolCalls } from "./ToolCallSchedule";

export interface ToolContext {
  /** The run's own library: a DR collection, a follow-up's searched library; null for a follow-up over every library. */
  libraryId: string | null;
  queryId: string;
  agentId: string;
  write: SseWriter;
  progress: ProgressReporter;
  signal?: AbortSignal;
  /** The libraries search_library reads; without it, the run's own library (see searchedLibraries). */
  searchScope?: LibraryScope;
  candidateCache?: CandidateCache;
  userInteraction?: UserInteractionRegistry;
  /** LLM config for context summarization (cheap/fast model) */
  summarizer?: LlmProvider;
  /** Tool names this role is allowed to call (batch_execute enforces this) */
  allowedTools?: Set<string>;
  /** Event emitter that SSE-pushes + DB-persists. Falls back to ctx.write if absent. */
  emitDrEvent?: DrEventEmitter;
  /** User-specified query filters — merged into every search_online call */
  userFilters?: QueryFilters;
  /** Todo state for structured task tracking + auto-termination */
  todoState?: TodoState;
  /** Papers this agent's ingest_papers calls ingested (new to the store), for its own count. */
  ingestedPaperIds?: Set<string>;
  /** Optional role-specific validator for manage_todo(check) output. Validation runs before the
   *  item can transition to done, so malformed structured handoffs cannot fail only at phase end. */
  todoOutputValidator?: (itemId: string, output: Record<string, unknown>) => Record<string, unknown>;
  /** Structured mixed evidence registry — paper tools and domain tools write here, Writer reads.
   *  Avoids fragile regex parsing of message history and keeps domain data out of the paper corpus. */
  evidenceRegistry?: Map<string, DrEvidenceItem>;
  /** Run-scoped live-query cache + frozen domain snapshots, shared by all DR roles. */
  domainEvidenceStore: DomainEvidenceStore;
  /** Section-scoped stable objectId→[E#] tags for the Writer. Present only in a writer-section context;
   *  when set, evidence is shown to the LLM with short [E#] tags that are remapped to canonical ids after
   *  the section (copy-reliable citations). Absent elsewhere → evidence shows canonical [ctx-…] as before. */
  shortTagRegistry?: ShortTagRegistry;
  /** Per-run search_library result cache — avoids redundant localRetrieval + batchGetPaperSummaries for identical queries within one DR run. */
  searchLibraryCache: Map<string, RetrieveResult[]>;
  /** How search_library fills a result page for this role when the call names no paperIds. The writer
   *  wants breadth: a page no smaller than minTopK, from as many distinct papers as possible, so a
   *  claim that several studies support can cite all of them. Absent → the tool's own defaults. */
  searchLibraryPolicy?: SearchLibraryPolicy;
  /** Evidence objectIds already shown to this agent in full. A repeat is rendered as one line, since the
   *  text is already in the agent's context and every repeated chunk is a fresh cache miss. Reset per loop. */
  shownEvidence?: Set<string>;
  /** Present for DR roles only (11-15, user): the first passage of each paper this agent sees carries the
   *  paper's abstract (species, design, population), later ones point back; paperId → that passage's reference.
   *  Reset per loop. The follow-up leaves it unset. */
  givenAbstracts?: Map<string, string>;
  tracer?: Tracer;
}

export interface SearchLibraryPolicy {
  /** Page floor. The agent may ask for more, never less: writers asked for 6-8 whatever the default was. */
  minTopK: number;
  maxChunksPerPaper: number;
}

export interface ToolExecutor {
  (call: ToolCall, ctx: ToolContext): Promise<{ result: string; isTerminal: boolean }>;
}

/** Cumulative stats for an agent loop run */
export interface AgentLoopStats {
  steps: number;
  toolCalls: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  cachedInputTokens: number;
  cacheCreationTokens: number;
  totalDurationMs: number;
  /** Model's context window size (null if unknown) */
  contextWindow: number | null;
  /** Peak context utilization (0-1, null if contextWindow unknown) */
  peakUtilization: number | null;
  /** Estimated cost in USD (null if model pricing unknown) */
  estimatedCost: number | null;
  stepTimings: Array<{ step: number; tool: string; durationMs: number; inputTokens: number; outputTokens: number }>;
}

export interface AgentLoopResult {
  messages: ChatMessage[];
  terminalCall?: ToolCall;
  lastResponse?: LlmToolResponse;
  reason: "terminal" | "no_tools" | "max_steps" | "todo_complete";
  stats: AgentLoopStats;
  /** Present when todo-based termination occurred — Orchestrator reads completedOutputs() */
  todoState?: TodoState;
}

// ── Agent Loop ──────────────────────────────────────────────

const LLM_GATE_RETRIES = 2;
const LLM_GATE_RETRY_DELAY_MS = 30_000;
// chatWithTools makes three attempts about 10-15 s apart. A provider outage longer than that ended
// the 2026-10-19 semaglutide DR after 66 minutes of research. The agent keeps its messages in
// memory, so it waits the outage out instead, without holding an LLM slot.
const LLM_OUTAGE_WAITS_MS = [60_000, 120_000];

/** Call chatWithTools with step-level waits. If the LLM semaphore can't be acquired within
 *  5 minutes (gate timeout), wait 30s and retry — releasing the queue slot so other agents can
 *  proceed. If the provider still fails with a retryable error after chatWithTools' own retries,
 *  wait for an outage to pass. Distinguishes both from user abort. */
async function callWithGateRetry(
  fn: () => Promise<LlmToolResponse>,
  signal: AbortSignal | undefined,
  agentId: string,
): Promise<LlmToolResponse> {
  let gateAttempt = 0;
  let outageAttempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      if (signal?.aborted === true) throw err;
      const isGateTimeout = err instanceof Error && err.name === "AbortError";
      let delayMs: number | undefined;
      if (isGateTimeout) {
        gateAttempt++;
        if (gateAttempt <= LLM_GATE_RETRIES) delayMs = LLM_GATE_RETRY_DELAY_MS;
      } else if (isRetryable(err)) {
        delayMs = LLM_OUTAGE_WAITS_MS[outageAttempt];
        outageAttempt++;
      }
      if (delayMs == null) throw err;
      log.warn(
        { module: "AgentLoop" },
        isGateTimeout
          ? `${agentId} LLM gate timeout (attempt ${gateAttempt}/${LLM_GATE_RETRIES}), retrying in ${delayMs / 1000}s`
          : `${agentId} LLM provider still failing after retries (wait ${outageAttempt}/${LLM_OUTAGE_WAITS_MS.length}), retrying in ${delayMs / 1000}s: ${err instanceof Error ? err.message : String(err)}`,
      );
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delayMs);
        signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new Error("aborted"));
          },
          { once: true },
        );
      });
    }
  }
}

/**
 * Generic tool-calling agent loop shared by all 4 DR roles.
 *
 * Runs chatWithTools in a loop until:
 * - A terminal tool is called (via terminalTools list)
 * - TodoState.isComplete() returns true (todo-based termination, followed by a summary step)
 * - The LLM stops calling tools (text-only response)
 * - maxSteps is reached
 *
 * Features:
 * - Automatic context compression (old tool results truncated)
 * - Token usage + timing tracking per step
 */
export async function runAgentLoop(opts: {
  systemPrompt: string;
  userMessage: string;
  tools: ToolSpec[];
  config: LlmProvider;
  ctx: ToolContext;
  maxSteps: number;
  terminalTools: string[];
  executeTool: ToolExecutor;
  /** Extra LLM turn injected after todo-complete but BEFORE the summary step.
   *  Use for section writers: ask the model to output prose before asking for handoff. */
  preSummaryPrompt?: string;
  /** Optional code-level validation for the pre-summary response. Return a correction message when
   *  invalid; the loop gives the model one bounded rewrite with the same evidence context. */
  preSummaryValidator?: (text: string) => string | null | Promise<string | null>;
  /** Custom prompt for the final summary step. Set to `false` to skip summary entirely. */
  summaryPrompt?: string | false;
  /** Do not accept a text-only completion until at least one of these tools has been called.
   *  Writer sections use this to prevent evidence-free prose that invents citation IDs from context. */
  requiredAnyTools?: string[];
}): Promise<AgentLoopResult> {
  const { systemPrompt, userMessage, tools, config, ctx, maxSteps, terminalTools, executeTool } = opts;
  // Read the mutable signal afresh after awaits rather than retaining a narrowed flag.
  const isAborted = (): boolean => ctx.signal?.aborted === true;
  // Populate allowedTools from the role's tool set so batch_execute enforces role restrictions
  ctx.allowedTools = new Set(tools.map((t) => t.name));
  ctx.shownEvidence = new Set();
  if (ctx.givenAbstracts != null) ctx.givenAbstracts = new Map();
  const loopStart = Date.now();
  const agentTid = ctx.tracer?.allocateTid(PID.DR_AGENTS, ctx.agentId) ?? 0;
  const contextWindow = await getContextWindow(config.model, config.baseModel);
  const modelCaps = await getModelCapabilities(config.model, config.baseModel);
  if (modelCaps == null) {
    log.warn(
      { module: "AgentLoop" },
      `No model capabilities found for "${config.model}"${config.baseModel != null && config.baseModel.length > 0 ? ` / "${config.baseModel}"` : ""}. ` +
        `Token budget enforcement and cost estimation disabled for ${ctx.agentId}. ` +
        `Set baseModel in LLM config or update resources/model_capabilities.json.`,
    );
  }

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userMessage },
  ];
  const requiredAnyTools = new Set(opts.requiredAnyTools ?? []);
  const usedToolNames = new Set<string>();
  const initialShortTagCount = ctx.shortTagRegistry?.size ?? 0;
  const satisfiesRequiredAnyTools = (): boolean => {
    if (requiredAnyTools.size === 0) return true;
    // Writer sections have a fresh short-tag registry. Its growth proves that cite-ready evidence
    // was actually returned, including evidence tools invoked through batch_execute.
    if (ctx.shortTagRegistry != null) return ctx.shortTagRegistry.size > initialShortTagCount;
    return [...requiredAnyTools].some((name) => usedToolNames.has(name));
  };
  let lastTodoStateKey = "";

  const stats: AgentLoopStats = {
    steps: 0,
    toolCalls: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    totalDurationMs: 0,
    contextWindow,
    peakUtilization: null,
    estimatedCost: null,
    stepTimings: [],
  };

  const defaultSummaryPrompt = DEFAULT_SUMMARY_PROMPT;

  /** One streamed LLM call. This agent's buffered text and reasoning are persisted when the call
   * ends, before any tool runs, so a replay places them ahead of the tool calls they led to. The
   * summary step's text is marked: it is the agent's handoff, which the report's research notes show. */
  async function streamLlmCall(toolSpecs: ToolSpec[], summary = false): Promise<LlmToolResponse> {
    const emit = ctx.emitDrEvent ?? ctx.write;
    const marker = summary ? { summary: true } : {};
    const onChunk: OnTextChunk = (text) => emit("dr_agent_text", { agentId: ctx.agentId, text, ...marker });
    const onReasoning: OnReasoningChunk = (text) => emit("dr_agent_thinking", { agentId: ctx.agentId, text });
    try {
      return await callWithGateRetry(
        () => chatWithTools(messages, toolSpecs, config, ctx.signal, onChunk, onReasoning),
        ctx.signal,
        ctx.agentId,
      );
    } finally {
      ctx.emitDrEvent?.flush(ctx.agentId);
    }
  }

  /** A step whose reply must be text: compaction before a summary, the call, and its reply with any
   *  tool-call markup removed. A reply that called a tool, as a call or written into the text, gets
   *  one more turn; calls are never run here. */
  async function runTextStep(prompt: string, step: "prose" | "summary"): Promise<LlmToolResponse> {
    const label = `(${step})`;
    const stepStart = Date.now();
    messages.push({ role: "user", content: prompt });
    if (step === "summary") {
      const compacted = await compactMessages(messages, {
        utilization: stats.peakUtilization,
        summarizer: ctx.summarizer,
        tracer: ctx.tracer,
        signal: ctx.signal,
        compactionFailures,
      });
      if (compacted) compactionFailures = 0;
      else if (stats.peakUtilization != null && stats.peakUtilization >= 0.75) compactionFailures++;
    }
    let resp = await runTextCall(step, stepStart);
    const markupCall = splitToolCallMarkup(resp.text).endedOnCall;
    if (resp.toolCalls.length > 0 || markupCall) {
      // What the model meant to write after the call is missing: tell it the call was not run, once
      // (docs/research/2026-11-02-tool-call-markup-leak.md). A structured call is answered by its
      // results, which runTextCall has added; a call written into the text by a user message.
      log.warn(
        { module: "AgentLoop" },
        `${ctx.agentId} ${label}: reply called a tool, which is not run here; asking once more`,
      );
      if (resp.toolCalls.length === 0) messages.push({ role: "user", content: TOOL_CALL_NOT_RUN_PROMPT });
      resp = await runTextCall(step, Date.now());
    }
    const markup = splitToolCallMarkup(resp.text);
    if (markup.found) {
      log.warn(
        { module: "AgentLoop" },
        `${ctx.agentId} ${label}: stripped tool-call markup (${resp.text.length} → ${markup.text.length} chars)`,
      );
    }
    // Calls in the reply were not run, so the reply is its text alone.
    return { ...resp, type: "text", text: markup.text, toolCalls: [] };
  }

  /** One LLM call of a text step, appended to the history as sent back and counted in the stats.
   *  It sends the agent's tools like every other step. The tool list is rendered after the system
   *  prompt, so dropping it misses the prefix cache for the whole history (4.5% vs 99.6% at 60K
   *  tokens), and DeepSeek then writes the calls it still makes into the text. Measured with tools
   *  sent: handoffs 15/15 and section prose 6/6 came back as text with no call. Any call is
   *  answered as not run, which keeps the history valid. */
  async function runTextCall(step: "prose" | "summary", stepStart: number): Promise<LlmToolResponse> {
    const label = `(${step})`;
    const llmStart = Date.now();
    const resp = await streamLlmCall(tools, step === "summary");
    const llmMs = Date.now() - llmStart;
    messages.push({
      role: "assistant",
      content: resp.text,
      toolCalls: resp.toolCalls.length > 0 ? resp.toolCalls : undefined,
      reasoningContent: resp.reasoningContent,
      openAIReasoning: resp.openAIReasoning,
    });
    for (const call of resp.toolCalls) {
      messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: TOOL_CALL_NOT_RUN_PROMPT });
    }
    const tokIn = resp.usage?.inputTokens ?? 0;
    const tokOut = resp.usage?.outputTokens ?? 0;
    stats.steps++;
    stats.totalInputTokens += tokIn;
    stats.totalOutputTokens += tokOut;
    stats.cachedInputTokens += resp.usage?.cachedInputTokens ?? 0;
    stats.cacheCreationTokens += resp.usage?.cacheCreationTokens ?? 0;
    if (contextWindow != null && tokIn > 0) {
      const utilization = tokIn / contextWindow;
      if (stats.peakUtilization == null || utilization > stats.peakUtilization) stats.peakUtilization = utilization;
    }
    stats.stepTimings.push({
      step: stats.steps,
      tool: label,
      durationMs: Date.now() - stepStart,
      inputTokens: tokIn,
      outputTokens: tokOut,
    });
    // Same record as a tool step's call: without it these calls' cache misses never showed when
    // misses were attributed per agent and step (docs/architecture-lessons.md #75).
    const cachedIn = resp.usage?.cachedInputTokens ?? 0;
    const cacheCreation = resp.usage?.cacheCreationTokens ?? 0;
    const called = resp.toolCalls.map((tc) => tc.name).join("+");
    log.info(
      { module: "AgentLoop" },
      `${ctx.agentId} ${label}: LLM ${(llmMs / 1000).toFixed(1)}s${called.length > 0 ? ` → ${called} (not run)` : ""} | ${tokIn.toLocaleString()} in (${cachedIn.toLocaleString()} cached) + ${tokOut.toLocaleString()} out`,
    );
    ctx.tracer?.addCompletedSpan("dr_llm_call", llmStart, llmMs, {
      kind: "llm",
      pid: PID.DR_AGENTS,
      tid: agentTid,
      attrs: {
        role: ctx.agentId,
        step: stats.steps,
        model: config.model,
        inputTokens: tokIn,
        outputTokens: tokOut,
        tools: called.length > 0 ? `${label} ${called}` : label,
        ...(cachedIn > 0 ? { cache_read_tokens: cachedIn } : {}),
        ...(cacheCreation > 0 ? { cache_creation_tokens: cacheCreation } : {}),
      },
    });
    return resp;
  }

  async function runOptionalPreSummaryStep(
    context: string,
    initialResponse?: LlmToolResponse,
  ): Promise<LlmToolResponse | undefined> {
    if (opts.preSummaryPrompt == null) return initialResponse;
    let response = initialResponse;
    let prompt = opts.preSummaryPrompt;
    // A natural text-only completion counts as the first attempt. Validate it in place, then give
    // the model exactly one bounded correction turn if it violates the atomic prose envelope.
    let proseAttempt = 0;
    for (; proseAttempt < 2; proseAttempt++) {
      try {
        response ??= await runTextStep(prompt, "prose");
        const validationIssue =
          response.text.length < 100
            ? `response is only ${response.text.length} characters`
            : ((await opts.preSummaryValidator?.(response.text)) ?? null);
        if (validationIssue == null) return response;
        log.warn(
          { module: "AgentLoop" },
          `${ctx.agentId} ${context}prose step failed validation (attempt ${proseAttempt + 1}/2): ${validationIssue}`,
        );
        prompt =
          `${opts.preSummaryPrompt}\n\n` +
          `SYSTEM CORRECTION: Code rejected the previous prose because ${validationIssue}. ` +
          `Rewrite the complete section now using only the evidence already retrieved. Preserve supported claims, ` +
          `but satisfy every output invariant exactly, and do not explain the correction.`;
        if (proseAttempt < 1) response = undefined;
      } catch (err) {
        if (isAborted()) throw err;
        if (err instanceof ServiceDownError) throw err;
        log.warn(
          { module: "AgentLoop" },
          `${ctx.agentId} ${context}prose step failed (attempt ${proseAttempt + 1}/2): ${err instanceof Error ? err.message : String(err)}`,
        );
        response = undefined;
      }
    }
    return response;
  }

  /** Final summary step: one more text turn (tools sent, calls not run) for the free-text handoff to the next
   *  agent. When it is skipped (`summaryPrompt: false`) or fails, `fallback` stays the last response.
   *  After a step-budget exit the prompt first says the todo list was left unfinished. */
  async function runFinalSummaryStep(
    context: string,
    fallback: LlmToolResponse | undefined,
    stepBudgetUsed = false,
  ): Promise<LlmToolResponse | undefined> {
    const prompt = opts.summaryPrompt ?? defaultSummaryPrompt;
    if (prompt === false) return fallback;
    const unfinished = stepBudgetUsed && ctx.todoState != null && !ctx.todoState.isComplete();
    try {
      return await runTextStep(unfinished ? `${STEP_BUDGET_USED_NOTE}\n\n${prompt}` : prompt, "summary");
    } catch (err) {
      if (isAborted()) throw err;
      if (err instanceof ServiceDownError) throw err;
      log.warn(
        { module: "AgentLoop" },
        `${ctx.agentId} ${context}summary step failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return fallback;
    }
  }

  // Duplicate detection: track tool call signatures to prevent loops
  const seenToolCalls = new Set<string>();

  // Consecutive error tracking: detect same-tool repeated failures
  const consecutiveErrors: Array<{ tool: string; error: string }> = [];

  // ABAB oscillation detection: track recent tool call names
  const recentToolNames: string[] = [];

  // Monologue detection: track consecutive text-only steps (no tool calls)
  let consecutiveTextSteps = 0;

  // Circuit breaker: consecutive compaction failures disable further attempts
  let compactionFailures = 0;

  // Token budget hard cap: 80% of context window to prevent runaway agents
  const tokenBudget = contextWindow != null ? Math.floor(contextWindow * 0.8) : null;

  for (let step = 0; step < maxSteps; step++) {
    if (isAborted()) {
      const err = new Error(`Agent ${ctx.agentId} aborted`);
      err.name = "AbortError";
      throw err;
    }

    // Token budget: force output when last step's input tokens approach context window limit
    const lastInputTokens = stats.stepTimings.at(-1)?.inputTokens ?? 0;
    if (tokenBudget != null && lastInputTokens > tokenBudget) {
      log.warn(
        { module: "AgentLoop" },
        `${ctx.agentId} hit token budget (last step ${lastInputTokens.toLocaleString()} input > ${tokenBudget.toLocaleString()}), forcing output`,
      );
      if (terminalTools.length > 0) {
        messages.push({
          role: "user",
          content: `SYSTEM: Token budget exceeded. You MUST call ${terminalTools.join(" or ")} NOW with whatever you have found so far. Do not make any other tool calls.`,
        });
      } else if (ctx.todoState != null) {
        messages.push({
          role: "user",
          content: `SYSTEM: Token budget exceeded. Immediately check/skip all remaining todo items and finish.`,
        });
      }
      if (step >= maxSteps - 1) {
        stats.totalDurationMs = Date.now() - loopStart;
        finalizeStats(stats, modelCaps);
        logStats(ctx.agentId, stats, ctx.tracer, agentTid);
        return { messages, reason: "max_steps", stats, todoState: ctx.todoState };
      }
    }

    // Penultimate step: inject reminder
    if (step === maxSteps - 2) {
      if (terminalTools.length > 0) {
        messages.push({
          role: "user",
          content: `SYSTEM: You have 2 steps remaining. You MUST call ${terminalTools.join(" or ")} on your next action.`,
        });
      } else if (ctx.todoState != null && !ctx.todoState.isComplete()) {
        messages.push({
          role: "user",
          content: `SYSTEM: You have 2 steps remaining. Check or skip all remaining todo items NOW.`,
        });
      }
    }

    // ── Todo-specific injections (deduplicated — skip if state unchanged) ──
    if (ctx.todoState != null) {
      // Opening check: if step 0 completed but agent didn't create a plan, force it
      if (step === 1 && ctx.todoState.snapshot().length === 0) {
        messages.push({
          role: "user",
          content: `SYSTEM: You MUST call manage_todo with action "plan" to create your task list BEFORE taking any other action. This is required.`,
        });
      }

      // Tick step counter for stuck detection
      ctx.todoState.tickStep();

      // Build consolidated state key for dedup — only inject if changed
      const stuck = ctx.todoState.stuckItems(3);
      const budgetTier = getBudgetTier(step, maxSteps);
      const snapshot = ctx.todoState.snapshot();
      const stateKey = `${budgetTier}|${stuck.map((i) => i.id).join(",")}|${snapshot.map((s) => `${s.id}:${s.status}`).join(",")}`;

      if (stateKey !== lastTodoStateKey) {
        lastTodoStateKey = stateKey;

        if (stuck.length > 0) {
          const stuckNames = stuck.map((i) => i.id).join(", ");
          messages.push({
            role: "user",
            content: `SYSTEM: You have spent 3+ steps on "${stuckNames}" without checking it off. Either check it with your current findings, or skip it with a reason.`,
          });
        }

        if (budgetTier !== "HIGH") {
          const guidance: Record<string, string> = {
            MEDIUM: "Budget note: Focus on high-priority todo items. Reduce exploratory searches.",
            LOW: "Budget WARNING: Only essential actions. Skip low-priority items with reason.",
            CRITICAL: "Budget CRITICAL: Immediately check/skip all remaining items.",
          };
          messages.push({ role: "user", content: `SYSTEM: ${guidance[budgetTier]}` });
        }

        if (snapshot.length > 0) {
          injectTodoReminder(messages, formatTodoStatus(snapshot));
        }
      }
    }

    const stepStart = Date.now();
    const compacted = await compactMessages(messages, {
      utilization: stats.peakUtilization,
      summarizer: ctx.summarizer,
      tracer: ctx.tracer,
      signal: ctx.signal,
      compactionFailures,
    });
    if (compacted) compactionFailures = 0;
    else if (stats.peakUtilization != null && stats.peakUtilization >= 0.75) compactionFailures++;
    const llmStart = Date.now();
    const resp = await streamLlmCall(tools);
    const llmMs = Date.now() - llmStart;

    // Track usage
    stats.steps = step + 1;
    const inputTokens = resp.usage?.inputTokens ?? 0;
    const outputTokens = resp.usage?.outputTokens ?? 0;
    stats.totalInputTokens += inputTokens;
    stats.totalOutputTokens += outputTokens;
    stats.cachedInputTokens += resp.usage?.cachedInputTokens ?? 0;
    stats.cacheCreationTokens += resp.usage?.cacheCreationTokens ?? 0;
    if (contextWindow != null && inputTokens > 0) {
      const utilization = inputTokens / contextWindow;
      if (stats.peakUtilization == null || utilization > stats.peakUtilization) {
        stats.peakUtilization = utilization;
      }
    }

    const toolSummary = resp.toolCalls.length > 0 ? resp.toolCalls.map((tc) => tc.name).join("+") : "(text)";
    const cachedIn = resp.usage?.cachedInputTokens ?? 0;
    log.info(
      { module: "AgentLoop" },
      `${ctx.agentId} step ${step + 1}: LLM ${(llmMs / 1000).toFixed(1)}s → ${toolSummary} | ${inputTokens.toLocaleString()} in (${cachedIn.toLocaleString()} cached) + ${outputTokens.toLocaleString()} out`,
    );
    const cacheCreation = resp.usage?.cacheCreationTokens ?? 0;
    ctx.tracer?.addCompletedSpan("dr_llm_call", llmStart, llmMs, {
      kind: "llm",
      pid: PID.DR_AGENTS,
      tid: agentTid,
      attrs: {
        role: ctx.agentId,
        step: step + 1,
        model: config.model,
        inputTokens,
        outputTokens,
        tools: toolSummary,
        ...(cachedIn > 0 ? { cache_read_tokens: cachedIn } : {}),
        ...(cacheCreation > 0 ? { cache_creation_tokens: cacheCreation } : {}),
      },
    });

    messages.push({
      role: "assistant",
      content: resp.text,
      toolCalls: resp.toolCalls.length > 0 ? resp.toolCalls : undefined,
      reasoningContent: resp.reasoningContent,
      openAIReasoning: resp.openAIReasoning,
    });

    // No tool calls → agent finished with text (or monologue)
    if (resp.toolCalls.length === 0) {
      consecutiveTextSteps++;

      // DeepSeek can write a call into the text even when tools are sent, and the server then does
      // not run it: that is a call that came back as text, not an agent that finished
      // (docs/research/2026-11-02-tool-call-markup-leak.md §3).
      if (splitToolCallMarkup(resp.text).endedOnCall) {
        log.warn({ module: "AgentLoop" }, `${ctx.agentId} step ${step + 1}: tool call came back as text`);
        messages.push({ role: "user", content: TOOL_CALL_AS_TEXT_PROMPT });
        continue;
      }

      if (!satisfiesRequiredAnyTools()) {
        messages.push({
          role: "user",
          content: `SYSTEM: Before finalizing, retrieve cite-ready evidence with at least one of: ${[
            ...requiredAnyTools,
          ].join(", ")}. Do not rely on citation IDs copied from prior prose or handoff notes.`,
        });
        continue;
      }

      // Monologue detection: if todo is active and agent outputs text 3+ times without tools, nudge
      if (consecutiveTextSteps >= 3 && ctx.todoState != null && !ctx.todoState.isComplete()) {
        messages.push({
          role: "user",
          content:
            "SYSTEM: You must use tools to make progress. Call manage_todo to check/skip items, or use search tools.",
        });
        continue; // Don't exit — force agent to use tools
      }

      // Targeted revision and similar agents may finish naturally with a text-only response
      // instead of completing a todo list or exhausting maxSteps. Apply the same validation and
      // one bounded correction turn on this exit path so malformed prose cannot bypass the caller's
      // atomic output contract.
      stats.stepTimings.push({
        step: step + 1,
        tool: "(text)",
        durationMs: Date.now() - stepStart,
        inputTokens,
        outputTokens,
      });
      // A call written mid-text, with prose after it, leaves its markup in a reply that is otherwise
      // the agent's text: keep the text.
      const markup = splitToolCallMarkup(resp.text);
      if (markup.found) {
        log.warn({ module: "AgentLoop" }, `${ctx.agentId} step ${step + 1}: stripped tool-call markup from final text`);
      }
      const textResponse = markup.found ? { ...resp, text: markup.text } : resp;
      const validatedTextResponse = (await runOptionalPreSummaryStep("text-only ", textResponse)) ?? textResponse;
      // A prose step is followed by the summary step, however the prose arrived: a section writer
      // that writes before checking off its writing item still owes the next section its handoff.
      const lastResponse =
        opts.preSummaryPrompt != null
          ? await runFinalSummaryStep("text-only ", validatedTextResponse)
          : validatedTextResponse;

      stats.totalDurationMs = Date.now() - loopStart;
      finalizeStats(stats, modelCaps);
      logStats(ctx.agentId, stats, ctx.tracer, agentTid);
      return {
        messages,
        lastResponse,
        reason: "no_tools",
        stats,
        todoState: ctx.todoState,
      };
    }
    consecutiveTextSteps = 0; // Reset on tool usage

    // Execute the tool calls. Several read-only calls in one response are independent work, as in
    // batch_execute, and run concurrently; state-changing calls run alone in the order written.
    // Results are appended in call order, so the history matches sequential execution.
    const runToolCall = async (
      call: ToolCall,
    ): Promise<{ result: string; isTerminal: boolean; duplicate: boolean }> => {
      usedToolNames.add(call.name);

      // Duplicate detection — skip terminal tools (always allowed)
      if (!terminalTools.includes(call.name)) {
        const sig = `${call.name}:${call.arguments}`;
        if (seenToolCalls.has(sig)) {
          log.warn({ module: "AgentLoop" }, `${ctx.agentId} duplicate tool call: ${call.name}`);
          return {
            result: `ERROR: You already made this exact call. Try different parameters or report your findings.`,
            isTerminal: false,
            duplicate: true,
          };
        }
        seenToolCalls.add(sig);
      }

      try {
        // Per-step timeout: 15-min safety net for any tool that might hang.
        // Specific tools have their own tighter timeouts (ingestPapers: 5min,
        // lanceWriteLock: 30s). This outer timeout catches tools without internal limits.
        const STEP_TIMEOUT_MS = 15 * 60 * 1000;
        let stepTimer: ReturnType<typeof setTimeout> | undefined;
        const clearStepTimer = (): void => {
          if (stepTimer == null) return;
          clearTimeout(stepTimer);
          stepTimer = undefined;
        };
        const stepTimeout = new Promise<"timeout">((resolve) => {
          stepTimer = setTimeout(() => {
            stepTimer = undefined;
            resolve("timeout");
          }, STEP_TIMEOUT_MS);
          ctx.signal?.addEventListener("abort", clearStepTimer, { once: true });
        });
        try {
          const outcome = await Promise.race([executeTool(call, ctx), stepTimeout]);
          if (outcome === "timeout") {
            const timeoutError = new Error(`Tool ${call.name} timed out after ${STEP_TIMEOUT_MS / 60_000}min`);
            return { result: formatToolError(call, timeoutError), isTerminal: false, duplicate: false };
          }
          return { result: outcome.result, isTerminal: outcome.isTerminal, duplicate: false };
        } finally {
          clearStepTimer();
          ctx.signal?.removeEventListener("abort", clearStepTimer);
        }
      } catch (err) {
        if (isAborted()) throw err;
        if (err instanceof ServiceDownError) throw err;
        const message = err instanceof Error ? err.message : String(err);
        log.warn({ module: "AgentLoop" }, `${ctx.agentId} tool ${call.name} failed: ${message}`);
        return { result: formatToolError(call, err), isTerminal: false, duplicate: false };
      }
    };

    const toolNames: string[] = [];
    for (const group of scheduleToolCalls(resp.toolCalls, terminalTools)) {
      for (const { call, outcome, startedAt, durationMs } of await runToolCallGroup(group, runToolCall)) {
        const { result, isTerminal, duplicate } = outcome;
        toolNames.push(call.name);
        stats.toolCalls++;
        if (duplicate) {
          messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: result });
          continue;
        }
        log.debug(
          { module: "AgentLoop" },
          `${ctx.agentId}   └ ${call.name} ${(durationMs / 1000).toFixed(1)}s (${(result.length / 1024).toFixed(1)}KB result)`,
        );
        ctx.tracer?.addCompletedSpan("dr_tool_call", startedAt, durationMs, {
          kind: "tool",
          pid: PID.DR_AGENTS,
          tid: agentTid,
          attrs: { role: ctx.agentId, tool: call.name },
        });
        messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: result });

        // Track consecutive errors (user injection deferred until after all tool responses)
        if (result.startsWith("ERROR:")) {
          consecutiveErrors.push({ tool: call.name, error: result.slice(0, 100) });
        } else {
          consecutiveErrors.length = 0;
        }

        // Track for ABAB oscillation detection
        recentToolNames.push(call.name);

        if (isTerminal && terminalTools.includes(call.name)) {
          stats.totalDurationMs = Date.now() - loopStart;
          stats.stepTimings.push({
            step: step + 1,
            tool: toolNames.join("+"),
            durationMs: Date.now() - stepStart,
            inputTokens,
            outputTokens,
          });
          finalizeStats(stats, modelCaps);
          logStats(ctx.agentId, stats, ctx.tracer, agentTid);
          return {
            messages,
            terminalCall: call,
            lastResponse: resp,
            reason: "terminal",
            stats,
            todoState: ctx.todoState,
          };
        }
      }
    }

    // Deferred consecutive-error injection: must be AFTER all tool responses to avoid
    // breaking the assistant(toolCalls) → tool response message sequence (LLM API requirement)
    const lastError = consecutiveErrors.at(-1);
    if (consecutiveErrors.length >= 3 && lastError != null) {
      const toolName = lastError.tool;
      const errorSample = lastError.error;
      messages.push({
        role: "user",
        content: `SYSTEM: ${consecutiveErrors.length} consecutive errors from "${toolName}" (${errorSample}). You are repeating the same mistake. Do NOT call ${toolName} again with similar parameters. Read the error messages carefully — they contain hints. Proceed with the data you already have.`,
      });
      consecutiveErrors.length = 0;
    }

    // ABAB oscillation detection: A-B-A-B-A-B pattern in last 6 calls
    if (recentToolNames.length >= 6) {
      const last6 = recentToolNames.slice(-6);
      if (
        last6[0] === last6[2] &&
        last6[2] === last6[4] &&
        last6[1] === last6[3] &&
        last6[3] === last6[5] &&
        last6[0] !== last6[1]
      ) {
        messages.push({
          role: "user",
          content: `SYSTEM: You are oscillating between "${last6[0]}" and "${last6[1]}". Choose one approach and commit, or try a completely different strategy.`,
        });
        recentToolNames.length = 0; // Reset to avoid repeated warnings
      }
    }

    // Todo-complete auto-termination: all items done/skipped → summary step → exit
    if (ctx.todoState != null && ctx.todoState.isComplete()) {
      if (!satisfiesRequiredAnyTools()) {
        messages.push({
          role: "user",
          content: `SYSTEM: The todo list is complete, but you still must retrieve cite-ready evidence with at least one of: ${[
            ...requiredAnyTools,
          ].join(", ")}. Call an evidence tool before writing final prose.`,
        });
        continue;
      }

      if (ctx.todoState.skipRatio() > 0.5) {
        log.warn(
          { module: "AgentLoop" },
          `${ctx.agentId} skipped ${(ctx.todoState.skipRatio() * 100).toFixed(0)}% of tasks`,
        );
      }

      // Record timing for the step that completed the last todo item
      stats.stepTimings.push({
        step: step + 1,
        tool: toolNames.join("+"),
        durationMs: Date.now() - stepStart,
        inputTokens,
        outputTokens,
      });

      // Optional pre-summary step (e.g., section writer prose output). Always run it after todo
      // completion: an earlier draft may predate the last evidence call or omit the caller's
      // completion marker, so treating it as final would re-introduce stale/pre-evidence prose.
      const preSummaryResp = await runOptionalPreSummaryStep("");
      const summaryResp = await runFinalSummaryStep("", preSummaryResp ?? resp);

      stats.totalDurationMs = Date.now() - loopStart;
      finalizeStats(stats, modelCaps);
      logStats(ctx.agentId, stats, ctx.tracer, agentTid);
      return { messages, lastResponse: summaryResp, reason: "todo_complete", stats, todoState: ctx.todoState };
    }

    stats.stepTimings.push({
      step: step + 1,
      tool: toolNames.join("+"),
      durationMs: Date.now() - stepStart,
      inputTokens,
      outputTokens,
    });
  }

  log.warn({ module: "AgentLoop" }, `${ctx.agentId} hit maxSteps=${maxSteps}`);

  // Preserve the same completion contract as todo-complete exit. Section and revision callers need
  // their atomic prose output before any final handoff, even when the tool loop exhausts maxSteps.
  // Run summary step even on maxSteps exit — agent still has useful findings to hand off
  const maxStepsLastResp = await runFinalSummaryStep("maxSteps ", await runOptionalPreSummaryStep("maxSteps "), true);

  stats.totalDurationMs = Date.now() - loopStart;
  finalizeStats(stats, modelCaps);
  logStats(ctx.agentId, stats, ctx.tracer, agentTid);
  return { messages, lastResponse: maxStepsLastResp, reason: "max_steps", stats, todoState: ctx.todoState };
}

// ── Error formatting ─────────────────────────────────────

/** Format tool errors for LLM consumption — ZodError gets special treatment with actionable hints. */
function formatToolError(call: ToolCall, err: unknown): string {
  if (err instanceof z.ZodError) {
    const issues = err.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
        return `- ${path}: ${issue.message}`;
      })
      .join("\n");
    // Show what the agent actually sent (truncated) so it can spot typos
    const input = call.arguments.length > 300 ? call.arguments.slice(0, 300) + "..." : call.arguments;
    return `ERROR: Invalid parameters for ${call.name}.\nYour input: ${input}\nValidation errors:\n${issues}\nFix the parameters and retry.`;
  }
  const message = err instanceof Error ? err.message : String(err);
  return `ERROR: ${message}. You may retry with different parameters or try a different approach.`;
}

// ── Todo helpers ──────────────────────────────────────────

function getBudgetTier(step: number, maxSteps: number): "HIGH" | "MEDIUM" | "LOW" | "CRITICAL" {
  const remaining = (maxSteps - step) / maxSteps;
  if (remaining >= 0.7) return "HIGH";
  if (remaining >= 0.3) return "MEDIUM";
  if (remaining >= 0.1) return "LOW";
  return "CRITICAL";
}

function formatTodoStatus(items: TodoItem[]): string {
  const lines = items.map((i) => {
    switch (i.status) {
      case "done":
        return `- [x] ${i.id}: ${i.description} (done)`;
      case "skipped":
        return `- [~] ${i.id}: ${i.description} (skipped: ${i.skipReason ?? "no reason"})`;
      case "in_progress":
        return `- [>] ${i.id}: ${i.description} (in_progress, ${i.stepsSpent} steps spent)`;
      default:
        return `- [ ] ${i.id}: ${i.description} (pending)`;
    }
  });
  return `## Current Todo Status\n${lines.join("\n")}`;
}

/** Append todo status as a new tail message — never mutate earlier messages.
 *  DeepSeek prefix cache is exact-match: mutating messages[i] invalidates all tokens from i onward.
 *  Caller already deduplicates via lastTodoStateKey — this is only called when state changed. */
function injectTodoReminder(messages: ChatMessage[], todoMsg: string): void {
  messages.push({ role: "user", content: `SYSTEM: Todo Status\n${todoMsg}` });
}

function finalizeStats(stats: AgentLoopStats, caps: { inputCostPer1k: number; outputCostPer1k: number } | null): void {
  if (caps != null && (caps.inputCostPer1k > 0 || caps.outputCostPer1k > 0)) {
    stats.estimatedCost =
      (stats.totalInputTokens * caps.inputCostPer1k + stats.totalOutputTokens * caps.outputCostPer1k) / 1000;
  }
}

function logStats(agentId: string, stats: AgentLoopStats, tracer?: Tracer, tid?: number): void {
  const totalTokens = stats.totalInputTokens + stats.totalOutputTokens;
  const utilStr =
    stats.peakUtilization != null
      ? `, peak ctx ${(stats.peakUtilization * 100).toFixed(1)}%` +
        (stats.contextWindow != null ? ` of ${(stats.contextWindow / 1000).toFixed(0)}K` : "")
      : "";
  const cacheStr =
    stats.cachedInputTokens > 0
      ? `, cache hit ${((stats.cachedInputTokens / stats.totalInputTokens) * 100).toFixed(0)}% (${stats.cachedInputTokens.toLocaleString()} cached, ${stats.cacheCreationTokens.toLocaleString()} created)`
      : "";
  const costStr = stats.estimatedCost != null ? `, ~$${stats.estimatedCost.toFixed(4)}` : "";
  log.info(
    { module: "AgentLoop" },
    `${agentId} done: ${stats.steps} steps, ${stats.toolCalls} tool calls, ` +
      `${stats.totalInputTokens.toLocaleString()} in + ${stats.totalOutputTokens.toLocaleString()} out = ` +
      `${totalTokens.toLocaleString()} tokens, ${(stats.totalDurationMs / 1000).toFixed(1)}s${utilStr}${cacheStr}${costStr}`,
  );

  if (tracer != null && stats.stepTimings.length > 0 && tid != null) {
    const loopEnd = Date.now();
    const loopStart = loopEnd - stats.totalDurationMs;
    tracer.addCompletedSpan(`dr:${agentId}`, loopStart, stats.totalDurationMs, {
      kind: "chain",
      pid: PID.DR_AGENTS,
      tid,
      attrs: {
        steps: stats.steps,
        toolCalls: stats.toolCalls,
        totalInputTokens: stats.totalInputTokens,
        totalOutputTokens: stats.totalOutputTokens,
        ...(stats.cachedInputTokens > 0 ? { cacheReadTokens: stats.cachedInputTokens } : {}),
        ...(stats.cacheCreationTokens > 0 ? { cacheCreationTokens: stats.cacheCreationTokens } : {}),
        estimatedCost: stats.estimatedCost,
      },
    });
    // Note: steps are placed adjacently via offset accumulation. Inter-step overhead
    // (compaction, abort checks, todo injections) is NOT measured, so the sum of
    // child step spans will be less than the parent dr:{agentId} span. This is expected.
    let offset = 0;
    for (const st of stats.stepTimings) {
      tracer.addCompletedSpan(`dr:${agentId}:step_${st.step}`, loopStart + offset, st.durationMs, {
        kind: "llm",
        pid: PID.DR_AGENTS,
        tid,
        attrs: { tool: st.tool, inputTokens: st.inputTokens, outputTokens: st.outputTokens },
      });
      offset += st.durationMs;
    }
  }
}
