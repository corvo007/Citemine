import { z } from "zod";
import type { SseEventType } from "@/Types/Query";

// ── Todo Item Schema ──────────────────────────────────────

export const todoItemSchema = z.object({
  id: z.string(),
  description: z.string(),
  status: z.enum(["pending", "in_progress", "done", "skipped"]),
  estimatedSteps: z.number().optional(),
  /** Structured data attached when check()'d — shape varies by role */
  output: z.record(z.string(), z.unknown()).optional(),
  /** Reason provided when skip()'d */
  skipReason: z.string().optional(),
  /** Steps spent on this item while in_progress (for stuck detection) */
  stepsSpent: z.number(),
});
export type TodoItem = z.infer<typeof todoItemSchema>;

/**
 * The agent's whole list, as a plan event: the page shows it, and a crash replay rebuilds the list from
 * it and the check / skip events after it (each carries only the item it changed).
 */
export function emitTodoPlan(
  emit: (eventType: SseEventType, data: unknown) => void,
  agentId: string,
  todo: TodoState,
): void {
  emit("dr_todo_update", { agentId, action: "plan", items: todo.copy() });
}

// ── TodoState ─────────────────────────────────────────────

/**
 * In-memory todo list for a single agent role.
 *
 * Injected into ToolContext, updated via manage_todo tool calls.
 * Orchestrator reads completedOutputs() for structured handoff data.
 */
export class TodoState {
  private items: TodoItem[] = [];
  private planLocked = false;

  /** Replace the entire todo list (plan action). */
  plan(items: Array<{ id: string; description: string; estimatedSteps?: number }>): void {
    if (this.planLocked) {
      throw new Error("This agent's todo plan is fixed by the orchestrator and cannot be replaced");
    }
    this.replacePlan(items);
  }

  /** Install an orchestrator-owned plan whose dimensions are code-level invariants. */
  initializeFixedPlan(items: Array<{ id: string; description: string; estimatedSteps?: number }>): void {
    if (this.items.length > 0) throw new Error("Todo plan is already initialized");
    this.replacePlan(items);
    this.planLocked = true;
  }

  private replacePlan(items: Array<{ id: string; description: string; estimatedSteps?: number }>): void {
    this.items = items.map((item) => ({
      id: item.id,
      description: item.description,
      status: "pending" as const,
      estimatedSteps: item.estimatedSteps,
      stepsSpent: 0,
    }));
    // Auto-promote the first item to in_progress
    const first = this.items[0];
    if (first != null) {
      first.status = "in_progress";
    }
  }

  /** Mark an item as done with structured output data. */
  check(itemId: string, output: Record<string, unknown>): void {
    const item = this.findItem(itemId);
    if (item.status === "done" || item.status === "skipped") {
      throw new Error(
        `Todo item "${itemId}" is already ${item.status}. Each item can only be checked once. ` +
          `If you have additional results, create a new plan item for them.`,
      );
    }
    item.status = "done";
    item.output = output;
    this.promoteNext();
  }

  /** Mark an item as skipped with a reason. */
  skip(itemId: string, reason: string): void {
    const item = this.findItem(itemId);
    if (item.status === "done" || item.status === "skipped") {
      throw new Error(`Todo item "${itemId}" is already ${item.status}. Cannot skip a completed item.`);
    }
    item.status = "skipped";
    item.skipReason = reason;
    this.promoteNext();
  }

  /** Increment stepsSpent on the current in_progress item. Call once per agent step. */
  tickStep(): void {
    const current = this.items.find((i) => i.status === "in_progress");
    if (current != null) {
      current.stepsSpent++;
    }
  }

  /** Get current snapshot (for system message injection). */
  snapshot(): TodoItem[] {
    return this.items;
  }

  /** A copy of one item as it is now: an event carries it, and the live item keeps changing. */
  item(itemId: string): TodoItem {
    return structuredClone(this.findItem(itemId));
  }

  /** A copy of the whole list as it is now, for the plan event. */
  copy(): TodoItem[] {
    return structuredClone(this.items);
  }

  /** Whether all items are done or skipped. */
  isComplete(): boolean {
    return this.items.length > 0 && this.items.every((i) => i.status === "done" || i.status === "skipped");
  }

  /** Count of pending + in_progress items. */
  pendingCount(): number {
    return this.items.filter((i) => i.status === "pending" || i.status === "in_progress").length;
  }

  /** Extract completed outputs for Orchestrator handoff. */
  completedOutputs(): Array<{
    id: string;
    description: string;
    status: "done" | "skipped";
    output?: Record<string, unknown>;
    skipReason?: string;
  }> {
    return this.items
      .filter((i): i is TodoItem & { status: "done" | "skipped" } => i.status === "done" || i.status === "skipped")
      .map((i) => ({
        id: i.id,
        description: i.description,
        status: i.status,
        output: i.output,
        skipReason: i.skipReason,
      }));
  }

  /** Every item with its status and, when done, its recorded output in full: for a reader who did
   *  not see the agent work and has only this list. */
  formatRecord(): string {
    return this.items
      .map((item) => {
        const head = `- ${item.id}. ${item.description}`;
        switch (item.status) {
          case "done":
            return `${head} (done): ${JSON.stringify(item.output ?? {})}`;
          case "skipped":
            return `${head} (skipped: ${item.skipReason ?? "no reason given"})`;
          default:
            return `${head} (not done)`;
        }
      })
      .join("\n");
  }

  /** Find items stuck for ≥ threshold steps (in_progress but not checked). */
  stuckItems(threshold: number): TodoItem[] {
    return this.items.filter((i) => i.status === "in_progress" && i.stepsSpent >= threshold);
  }

  /** Ratio of skipped items to total items. */
  skipRatio(): number {
    if (this.items.length === 0) return 0;
    return this.items.filter((i) => i.status === "skipped").length / this.items.length;
  }

  // ── Private helpers ──

  private findItem(itemId: string): TodoItem {
    const item = this.items.find((i) => i.id === itemId);
    if (item == null)
      throw new Error(`Todo item "${itemId}" not found. Available: ${this.items.map((i) => i.id).join(", ")}`);
    return item;
  }

  /** Auto-promote the next pending item to in_progress. */
  private promoteNext(): void {
    if (this.items.some((i) => i.status === "in_progress")) return;
    const next = this.items.find((i) => i.status === "pending");
    if (next != null) {
      next.status = "in_progress";
    }
  }
}
