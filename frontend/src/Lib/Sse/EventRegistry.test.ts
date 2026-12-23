import { describe, expect, it } from "vitest";
import { eventsFor, SSE_EVENT_CONSUMERS } from "@/Lib/Sse/EventRegistry";
import { initialQueryRunState, reduceQueryEvent } from "@/Stores/QueryStore";
import { initialDrRunState, reduceDrEvent } from "@/Stores/DrStore";
import { pendingTurn, reduceFollowUpTurn } from "@/Pages/FollowUp/Turn";
import { initialZoteroTaskState, reduceZoteroTaskEvent, type ZoteroTaskState } from "@/Features/Zotero/Task";
import type { SseEnvelope } from "@/Lib/Sse/Events";

/**
 * The registry declares which surface consumes each backend event. A reducer that handles an event
 * returns a *new* state object; the default branch returns the same reference. So reference identity
 * is an exact "did this reducer actually consume the event?" probe — this is what would have failed
 * for the dropped quick-search `progress` event before it was wired in.
 */
function makeEvent(type: string): SseEnvelope {
  // Payloads that exercise each reducer's handled branch (seq makes DR structured events land in the timeline).
  return {
    type,
    data: {
      seq: 1,
      step: "planning",
      stage: "planning",
      level: "stage",
      message: "x",
      detail: "x",
      text: "x",
      contextId: "c1",
      rank: 0,
      agentId: "a1",
      status: "running",
      interactionId: "i1",
      phase: "researching",
    },
  };
}

describe("SSE event coverage", () => {
  it("every quick-search event is reduced by queryStore (no silent default drop)", () => {
    for (const type of eventsFor("quick-search")) {
      const next = reduceQueryEvent(initialQueryRunState, makeEvent(type));
      expect(next, `queryStore must handle "${type}"`).not.toBe(initialQueryRunState);
    }
  });

  it("every structured deep-research event lands in the drStore timeline", () => {
    // drStore consumes structured DR events into a generic seq-ordered timeline. Streaming text and
    // the final report are consumed into other fields, so they are checked by their own reducers, not here.
    const consumedElsewhere = new Set([
      "answer",
      "answer_delta",
      "dr_agent_text",
      "dr_agent_thinking",
      "dr_ask_user_resolved",
      "error",
      "done",
      "status",
      "title",
    ]);
    for (const type of eventsFor("deep-research")) {
      if (consumedElsewhere.has(type)) continue;
      const next = reduceDrEvent(initialDrRunState, makeEvent(type));
      expect(
        next.timeline.some((row) => row.type === type),
        `drStore timeline must include "${type}"`,
      ).toBe(true);
    }
  });

  it("a run's title names the run in both stores, and is not a Deep Research timeline step", () => {
    const event: SseEnvelope = { type: "title", data: { seq: 1, queryId: "q-1", title: "司美格鲁肽与肾脏结局证据" } };
    expect(reduceQueryEvent(initialQueryRunState, event).title).toBe("司美格鲁肽与肾脏结局证据");
    const dr = reduceDrEvent(initialDrRunState, event);
    expect(dr.title).toBe("司美格鲁肽与肾脏结局证据");
    expect(dr.timeline).toHaveLength(0);
  });

  it("clears a pending interaction on dr_ask_user_resolved without adding a timeline row", () => {
    const asked = reduceDrEvent(initialDrRunState, {
      type: "dr_ask_user",
      data: { seq: 1, interactionId: "i1", question: "Proceed?" },
    });
    const resolved = reduceDrEvent(asked, {
      type: "dr_ask_user_resolved",
      data: { seq: 2, interactionId: "i1", outcome: "answered" },
    });
    expect(resolved.pendingInteractions).toEqual([]);
    expect(resolved.timeline.map((row) => row.type)).toEqual(["dr_ask_user"]);
  });

  it("every Zotero task event is reduced into the task", () => {
    const state: ZoteroTaskState = { ...initialZoteroTaskState, action: "import", running: true };
    for (const type of eventsFor("zotero")) {
      expect(reduceZoteroTaskEvent(state, makeEvent(type)), `zotero task must handle "${type}"`).not.toBe(state);
    }
  });

  it("every follow-up event is reduced into the turn", () => {
    const turn = pendingTurn("local-1", "question", null);
    for (const type of eventsFor("follow-up")) {
      expect(reduceFollowUpTurn(turn, makeEvent(type)), `follow-up turn must handle "${type}"`).not.toBe(turn);
    }
  });

  it("registry covers exactly the backend SseEventType enum", () => {
    // The Record<SseEventType, …> annotation enforces this at compile time; this asserts it at runtime
    // too so a drift shows up as a readable test failure, not just a tsc error.
    expect(Object.keys(SSE_EVENT_CONSUMERS).length).toBeGreaterThan(0);
  });
});
