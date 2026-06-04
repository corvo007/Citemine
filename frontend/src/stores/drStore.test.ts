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
      data: { seq: 3, interactionId: "ask-1" },
    });

    expect(withAsk.agents["agent-1"]?.tool).toBe("search_online");
    expect(withAsk.stats?.totalInputTokens).toBe(100);
    expect(withAsk.pendingInteractionId).toBe("ask-1");
  });
});
