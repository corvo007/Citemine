/** The contract between the DR agent loop and its callers: tool context, executor, policies, stats and result. */

import { z } from "zod";
import { type ChatMessage, type ToolCall, type LlmToolResponse } from "@/Providers/LLM";
import type { LlmProvider } from "@/Types/Settings";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import type { ProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import type { CandidateCache } from "@/Services/Query/DeepResearch/CandidateCache";
import type { UserInteractionRegistry } from "@/Services/Query/DeepResearch/UserInteraction";
import type { TodoState } from "@/Services/Query/DeepResearch/TodoState";
import type { DrEventEmitter } from "@/Services/Query/DeepResearch/DrEventRepository";
import type { QueryFilters } from "@/Types/Query";
import type { RetrieveResult, LibraryScope } from "@/Types/Library";
import type { DrEvidenceItem } from "@/Types/DeepResearch";
import type { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import type { DomainEvidenceStore } from "@/Services/Query/DeepResearch/DomainEvidenceStore";
import type { Tracer } from "@/Lib/Pipeline/Tracer";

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
export const agentLoopStatsSchema = z.object({
  steps: z.number(),
  toolCalls: z.number(),
  totalInputTokens: z.number(),
  totalOutputTokens: z.number(),
  cachedInputTokens: z.number(),
  cacheCreationTokens: z.number(),
  totalDurationMs: z.number(),
  /** Model's context window size (null if unknown) */
  contextWindow: z.number().nullable(),
  /** Peak context utilization (0-1, null if contextWindow unknown) */
  peakUtilization: z.number().nullable(),
  /** Estimated cost in USD (null if model pricing unknown) */
  estimatedCost: z.number().nullable(),
  stepTimings: z.array(
    z.object({
      step: z.number(),
      tool: z.string(),
      durationMs: z.number(),
      inputTokens: z.number(),
      outputTokens: z.number(),
    }),
  ),
});
export type AgentLoopStats = z.infer<typeof agentLoopStatsSchema>;

export interface AgentLoopResult {
  messages: ChatMessage[];
  terminalCall?: ToolCall;
  lastResponse?: LlmToolResponse;
  /** Response from the `preSummaryPrompt` prose step, including any continuation-joined text when truncated. */
  proseResponse?: LlmToolResponse;
  reason: "terminal" | "no_tools" | "max_steps" | "todo_complete";
  stats: AgentLoopStats;
  /** Present when todo-based termination occurred — Orchestrator reads completedOutputs() */
  todoState?: TodoState;
  /** The error of the prose step's last call, when it ended on one: why a caller finds no prose. */
  proseError?: string;
}
