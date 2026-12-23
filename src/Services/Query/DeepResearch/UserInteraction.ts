import { AbortError } from "@/Lib/Pipeline/PipelineContext";
import type { UserInteractionOutcome } from "@/Lib/Query/ResearchPlanDecision";
import type { AskUserResponse } from "@/Types/DrTools";

export type UserInteractionResolution = "answered" | "timeout" | "cancelled";

interface PendingInteraction {
  resolve: (outcome: UserInteractionOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
  signal?: AbortSignal;
  onAbort?: () => void;
}

const DEFAULT_TIMEOUT_MS = 300_000; // 5 minutes

/**
 * Registry for pending user interactions during Deep Research.
 * Agent or checkpoint waits on Promise -> frontend POSTs response -> Promise resolves.
 */
export class UserInteractionRegistry {
  private pending = new Map<string, PendingInteraction>();
  private counter = 0;

  constructor(private readonly onResolved?: (interactionId: string, outcome: UserInteractionResolution) => void) {}

  /** Generate a unique interaction ID. */
  nextId(agentId: string): string {
    return `interaction-${agentId}-${++this.counter}`;
  }

  /**
   * Wait for a user response, distinguishing an answer from a timeout, and rejecting with
   * AbortError on cancellation.
   */
  waitForOutcome(
    interactionId: string,
    signal?: AbortSignal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<UserInteractionOutcome> {
    if (signal?.aborted === true) {
      this.onResolved?.(interactionId, "cancelled");
      return Promise.reject(new AbortError());
    }

    return new Promise<UserInteractionOutcome>((resolve, reject) => {
      const cleanup = () => {
        const entry = this.pending.get(interactionId);
        if (entry == null) return false;
        clearTimeout(entry.timer);
        if (entry.signal != null && entry.onAbort != null) {
          entry.signal.removeEventListener("abort", entry.onAbort);
        }
        this.pending.delete(interactionId);
        return true;
      };

      const onAbort = () => {
        if (!cleanup()) return;
        this.onResolved?.(interactionId, "cancelled");
        reject(new AbortError());
      };

      const timer = setTimeout(() => {
        if (!cleanup()) return;
        this.onResolved?.(interactionId, "timeout");
        resolve({ kind: "timeout" });
      }, timeoutMs);

      this.pending.set(interactionId, { resolve, timer, signal, onAbort });
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  /**
   * Wait for a user response for tool callers (ask_user).
   * Resolves with a timeout notice when no answer arrives in time; rejects with AbortError on cancel.
   */
  async waitForResponse(
    interactionId: string,
    signal?: AbortSignal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<AskUserResponse> {
    const outcome = await this.waitForOutcome(interactionId, signal, timeoutMs);
    if (outcome.kind === "timeout") {
      return { selectedOptions: [], freeText: "No response (timeout)" };
    }
    return outcome.response;
  }

  /** Submit a user response, resolving the pending Promise. Returns true if matched. */
  submitResponse(interactionId: string, response: AskUserResponse): boolean {
    const entry = this.pending.get(interactionId);
    if (entry == null) return false;
    clearTimeout(entry.timer);
    if (entry.signal != null && entry.onAbort != null) {
      entry.signal.removeEventListener("abort", entry.onAbort);
    }
    this.pending.delete(interactionId);
    this.onResolved?.(interactionId, "answered");
    entry.resolve({ kind: "answered", response });
    return true;
  }

  /** Cleanup all pending interactions. */
  clear(): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      if (entry.signal != null && entry.onAbort != null) {
        entry.signal.removeEventListener("abort", entry.onAbort);
      }
    }
    this.pending.clear();
  }
}
