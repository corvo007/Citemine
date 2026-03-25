import type { AskUserResponse } from "@/Types/DeepResearch";

interface PendingInteraction {
  resolve: (response: AskUserResponse) => void;
  timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_TIMEOUT_MS = 300_000; // 5 minutes

/**
 * Registry for pending user interactions during Deep Research.
 * Agent calls ask_user → blocks on Promise → frontend POSTs response → Promise resolves.
 */
export class UserInteractionRegistry {
  private pending = new Map<string, PendingInteraction>();
  private counter = 0;

  /** Generate a unique interaction ID. */
  nextId(agentId: string): string {
    return `interaction-${agentId}-${++this.counter}`;
  }

  /**
   * Wait for a user response. Resolves when submitResponse is called
   * or times out with a fallback response.
   */
  waitForResponse(
    interactionId: string,
    signal?: AbortSignal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<AskUserResponse> {
    return new Promise<AskUserResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(interactionId);
        resolve({ selectedOptions: [], freeText: "No response (timeout)" });
      }, timeoutMs);

      this.pending.set(interactionId, { resolve, timer });

      signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          this.pending.delete(interactionId);
          reject(new Error("Agent aborted while waiting for user response"));
        },
        { once: true },
      );
    });
  }

  /** Submit a user response, resolving the pending Promise. Returns true if matched. */
  submitResponse(interactionId: string, response: AskUserResponse): boolean {
    const entry = this.pending.get(interactionId);
    if (entry == null) return false;
    clearTimeout(entry.timer);
    this.pending.delete(interactionId);
    entry.resolve(response);
    return true;
  }

  /** Cleanup all pending interactions. */
  clear(): void {
    for (const entry of this.pending.values()) clearTimeout(entry.timer);
    this.pending.clear();
  }
}
