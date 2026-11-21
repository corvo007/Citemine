import type { ToolCall } from "@/Providers/LLM";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";

/**
 * Read-only tools a model may fan out in one response. Each reads the library, a frozen run
 * snapshot, or an external search/registry API and changes no state another call depends on.
 * Todo, ingestion, library membership, user interaction, batch and terminal tools stay barriers.
 */
const CONCURRENT_SAFE_TOOLS = new Set([
  "search_online",
  "search_library",
  "read_paper",
  "get_paper_details",
  "get_corpus_overview",
  "get_references",
  "find_similar",
  "database_guide",
  "search_database",
  "get_database_record",
  "search_clinical_trials",
  "get_trial_details",
  "get_drug_label",
  "get_drug_safety",
]);

/** Same ceiling as batch_execute's non-local calls. */
const MAX_CONCURRENT_TOOL_CALLS = 10;

/**
 * Split one response's tool calls into ordered groups. Consecutive read-only calls form one group
 * that may run concurrently; every other call is a group of its own, so state changes keep the
 * order the model wrote them in.
 */
export function scheduleToolCalls(calls: ToolCall[], terminalTools: string[]): ToolCall[][] {
  const groups: ToolCall[][] = [];
  let lastGroupConcurrent = false;
  for (const call of calls) {
    const concurrent = CONCURRENT_SAFE_TOOLS.has(call.name) && !terminalTools.includes(call.name);
    const last = groups.at(-1);
    if (concurrent && lastGroupConcurrent && last != null) last.push(call);
    else groups.push([call]);
    lastGroupConcurrent = concurrent;
  }
  return groups;
}

/**
 * Run one group with bounded concurrency and return outcomes in call order, each with its own
 * start time and duration. Every call settles before the first rejection (cancellation or a down
 * service) is rethrown, in call order.
 */
export async function runToolCallGroup<T>(
  group: ToolCall[],
  run: (call: ToolCall) => Promise<T>,
): Promise<Array<{ call: ToolCall; outcome: T; startedAt: number; durationMs: number }>> {
  const slots = new Semaphore(MAX_CONCURRENT_TOOL_CALLS);
  const settled = await Promise.allSettled(
    group.map(async (call) => {
      await slots.acquire();
      const startedAt = Date.now();
      try {
        const outcome = await run(call);
        return { call, outcome, startedAt, durationMs: Date.now() - startedAt };
      } finally {
        slots.release();
      }
    }),
  );
  return settled.map((outcome) => {
    if (outcome.status === "fulfilled") return outcome.value;
    throw outcome.reason instanceof Error ? outcome.reason : new Error(String(outcome.reason));
  });
}
