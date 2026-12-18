/** Harness-driven user checkpoints in a DR run, and the per-run interaction registries the routes answer through. */

import type { UserInteractionRegistry } from "@/Services/Query/DeepResearch/UserInteraction";
import { type DrEventEmitter } from "@/Services/Query/DeepResearch/DrEventRepository";
import type { UserInteractionOutcome } from "@/Lib/Query/ResearchPlanDecision";
import { RESEARCH_PLAN_CHECKPOINT } from "@/Types/ResearchPlan";

/** Expose the UserInteractionRegistry so the Route can submit responses. */
const activeRegistries = new Map<string, UserInteractionRegistry>();

export function registerUserInteraction(queryId: string, registry: UserInteractionRegistry): void {
  activeRegistries.set(queryId, registry);
}

export function getUserInteraction(queryId: string): UserInteractionRegistry | undefined {
  return activeRegistries.get(queryId);
}

export function unregisterUserInteraction(queryId: string): void {
  activeRegistries.delete(queryId);
}

// ── Harness-driven user checkpoint ─────────────────────────

interface CheckpointOptions {
  header: string;
  question: string;
  options: string[];
  timeoutMs: number;
  /** The plan checkpoint's sub-questions, for the page to word the checkpoint in its language. */
  plan: string[];
}

/**
 * Pause execution and ask the user for input at a key decision point.
 *
 * Unlike agent-driven ask_user (which agents rarely call), this is
 * triggered by the Orchestrator at mandatory checkpoints.
 * Resolves with `{ kind: "answered", response }` or `{ kind: "timeout" }`,
 * and propagates `AbortError` when the run is cancelled.
 */
export async function askUserCheckpoint(
  registry: UserInteractionRegistry,
  emitDrEvent: DrEventEmitter,
  signal: AbortSignal | undefined,
  opts: CheckpointOptions,
): Promise<UserInteractionOutcome> {
  const interactionId = registry.nextId("orchestrator");
  emitDrEvent("dr_ask_user", {
    interactionId,
    agentId: "orchestrator",
    header: opts.header,
    question: opts.question,
    options: opts.options.map((label) => ({ label })),
    isCheckpoint: true,
    checkpoint: RESEARCH_PLAN_CHECKPOINT,
    subQuestions: opts.plan,
  });
  return registry.waitForOutcome(interactionId, signal, opts.timeoutMs);
}
