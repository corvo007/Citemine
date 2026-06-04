import { describe, expect, it } from "vitest";
import { initialDrRunState, reduceDrEvent } from "@/stores/drStore";

describe("DR reducer", () => {
  it("keeps timeline sorted and deduped by seq", () => {
    const one = reduceDrEvent(initialDrRunState, { type: "dr_progress", data: { seq: 2, phase: "writing" } });
    const two = reduceDrEvent(one, { type: "dr_progress", data: { seq: 1, phase: "researching" } });
    const replaced = reduceDrEvent(two, { type: "dr_progress", data: { seq: 2, phase: "reviewing" } });

    expect(replaced.timeline.map((event) => [event.seq, event.data.phase])).toEqual([
      [1, "researching"],
      [2, "reviewing"],
    ]);
    expect(replaced.lastSeq).toBe(2);
  });

  it("tracks agent status, cumulative stats, and checkpoint interaction", () => {
    const withAgent = reduceDrEvent(initialDrRunState, {
      type: "dr_agent_status",
      data: { seq: 1, agentId: "agent-1", status: "tool", tool: "search_online" },
    });
    const withStats = reduceDrEvent(withAgent, {
      type: "dr_progress",
      data: { seq: 2, phase: "stats", stats: { totalInputTokens: 100 } },
    });
    const withAsk = reduceDrEvent(withStats, {
      type: "dr_ask_user",
      data: {
        seq: 3,
        interactionId: "ask-1",
        question: "Choose scope",
        options: [{ label: "Focused" }, { label: "Broad" }],
      },
    });

    expect(withAsk.agents["agent-1"]?.tool).toBe("search_online");
    expect(withAsk.stats?.totalInputTokens).toBe(100);
    expect(withAsk.pendingInteractionId).toBe("ask-1");
    expect(withAsk.pendingInteraction?.question).toBe("Choose scope");
    expect(withAsk.pendingInteraction?.options).toEqual([{ label: "Focused" }, { label: "Broad" }]);
  });

  it("does not let no-seq buffered chunks clobber persisted timeline events", () => {
    const withTool = reduceDrEvent(initialDrRunState, {
      type: "dr_agent_tool",
      data: { seq: 1, agentId: "agent-1", tool: "search_library" },
    });
    // dr_agent_thinking / dr_agent_text arrive live WITHOUT a seq — they must not overwrite seq 1.
    const withThinking = reduceDrEvent(withTool, { type: "dr_agent_thinking", data: { agentId: "agent-1", text: "..." } });

    expect(withThinking.timeline).toHaveLength(1);
    expect(withThinking.timeline[0]?.type).toBe("dr_agent_tool");
    expect(withThinking.lastSeq).toBe(1);
  });

  it("aggregates stats from dr_agent_done as a fallback", () => {
    const a = reduceDrEvent(initialDrRunState, {
      type: "dr_agent_done",
      data: { seq: 1, agentId: "a1", stats: { totalInputTokens: 50, estimatedCost: 0.1, totalDurationMs: 1000 } },
    });
    const b = reduceDrEvent(a, {
      type: "dr_agent_done",
      data: { seq: 2, agentId: "a2", stats: { totalInputTokens: 30, estimatedCost: 0.05, totalDurationMs: 500 } },
    });
    expect(b.aggregateStats.agentsCompleted).toBe(2);
    expect(b.aggregateStats.totalInputTokens).toBe(80);
    expect(b.aggregateStats.totalDurationMs).toBe(1500);
  });

  it("tracks report replay and terminal done/error events", () => {
    const withDraft = reduceDrEvent(initialDrRunState, { type: "answer_delta", data: { text: "draft" } });
    const replay = reduceDrEvent(withDraft, { type: "answer_delta", data: { text: "final", replay: true } });
    const done = reduceDrEvent(replay, { type: "done", data: {} });
    const error = reduceDrEvent(replay, { type: "error", data: { detail: "boom" } });

    expect(replay.report).toBe("final");
    expect(done.done).toBe(true);
    expect(error.done).toBe(true);
    expect(error.error).toBe("boom");
  });

  it("marks a reconnected cancelled DR as cancelled, not successful", () => {
    const cancelled = reduceDrEvent(initialDrRunState, { type: "status", data: { step: "cancelled" } });
    expect(cancelled.done).toBe(true);
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.error).toBeNull();
    // A benign reconnected status must NOT terminate the run.
    const reconnected = reduceDrEvent(initialDrRunState, { type: "status", data: { step: "reconnected" } });
    expect(reconnected.done).toBe(false);
    expect(reconnected.cancelled).toBe(false);
  });
});
