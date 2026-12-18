import { describe, expect, it } from "vitest";
import { initialDrRunState, reduceDrEvent, runElapsedMs, useDrStore } from "@/Stores/DrStore";
import { buildTimeline } from "@/Pages/Dr/TimelineModel";

describe("DR reducer", () => {
  it("publishes a restored history once with its final status and then accepts live events", () => {
    useDrStore.getState().reset();
    const changes: Array<{ count: number; done: boolean }> = [];
    const unsubscribe = useDrStore.subscribe((state) =>
      changes.push({ count: state.timeline.length, done: state.done }),
    );
    try {
      useDrStore.getState().applyReplay([
        { type: "dr_agent_start", data: { seq: 1, agentId: "agent-r1-1" } },
        { type: "dr_agent_done", data: { seq: 2, agentId: "agent-r1-1" } },
        { type: "answer", data: { text: "Complete report" } },
        { type: "done", data: {} },
      ]);
      expect(changes).toEqual([{ count: 2, done: true }]);
      expect(useDrStore.getState().report).toBe("Complete report");
      useDrStore.getState().applyEvent({ type: "done", data: {} });
      expect(changes).toHaveLength(1);
      useDrStore.getState().applyEvent({ type: "dr_progress", data: { seq: 3, phase: "resumed" } });
      expect(useDrStore.getState().done).toBe(false);
      expect(useDrStore.getState().timeline).toHaveLength(3);
    } finally {
      unsubscribe();
      useDrStore.getState().reset();
    }
  });

  it("continues the page's state from a snapshot of the events after its last one", () => {
    useDrStore.getState().reset();
    try {
      // Live: the agent's text streams unnumbered; its row (seq 2) is persisted but never sent.
      useDrStore.getState().applyEvent({ type: "dr_agent_start", data: { seq: 1, agentId: "agent-r1-1" } });
      useDrStore.getState().applyEvent({ type: "dr_agent_text", data: { agentId: "agent-r1-1", text: "Reading." } });
      useDrStore.getState().applyEvent({
        type: "dr_agent_done",
        data: { seq: 3, agentId: "agent-r1-1", stats: { totalInputTokens: 10 } },
      });
      useDrStore.getState().failConnection("lost", true);
      useDrStore.getState().applyReplay(
        [
          { type: "dr_agent_text", data: { seq: 2, agentId: "agent-r1-1", text: "Reading.", replay: true } },
          { type: "dr_progress", data: { seq: 4, phase: "writing", replay: true } },
        ],
        3,
      );
      const state = useDrStore.getState();
      expect(state.timeline.map((event) => event.seq)).toEqual([1, 3, 4]);
      expect(state.notes.map((note) => [note.seq, note.text])).toEqual([[2, "Reading."]]);
      expect(state.aggregateStats.totalInputTokens).toBe(10);
      expect(state.liveNoteAnchor["agent-r1-1"]).toBeNull();
      expect([state.done, state.connectionError]).toEqual([false, null]);
    } finally {
      useDrStore.getState().reset();
    }
  });

  it("restores the current resumed state without retaining an earlier failure badge", () => {
    const state = [
      { type: "dr_critical_error", data: { seq: 1, message: "Past failure" } },
      { type: "dr_progress", data: { seq: 2, phase: "resumed" } },
      { type: "dr_agent_status", data: { seq: 3, agentId: "writer", status: "running" } },
    ].reduce(reduceDrEvent, initialDrRunState);
    expect(state.done).toBe(false);
    expect(state.error).toBeNull();
    expect(state.timeline).toHaveLength(3);
  });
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

  it("tracks pending interactions by id without clearing on sibling events", () => {
    const withFirst = reduceDrEvent(initialDrRunState, {
      type: "dr_ask_user",
      data: {
        seq: 3,
        interactionId: "ask-1",
        question: "Choose scope",
        options: [{ label: "Focused" }, { label: "Broad" }],
      },
    });

    expect(withFirst.pendingInteractions).toHaveLength(1);
    expect(withFirst.pendingInteractions[0]?.interactionId).toBe("ask-1");
    expect(withFirst.pendingInteractions[0]?.question).toBe("Choose scope");
    expect(withFirst.pendingInteractions[0]?.options).toEqual([{ label: "Focused" }, { label: "Broad" }]);

    // A sibling researcher's persisted event with a higher seq must NOT clear the pending ask_user card.
    const afterSibling = reduceDrEvent(withFirst, {
      type: "dr_agent_tool",
      data: { seq: 4, agentId: "agent-r1-2", tool: "search_library" },
    });
    expect(afterSibling.pendingInteractions.map((i) => i.interactionId)).toEqual(["ask-1"]);

    // Two concurrent ask_user prompts coexist until each is explicitly resolved.
    const withSecond = reduceDrEvent(afterSibling, {
      type: "dr_ask_user",
      data: { seq: 5, interactionId: "ask-2", question: "Include preprints?" },
    });
    expect(withSecond.pendingInteractions.map((i) => i.interactionId)).toEqual(["ask-1", "ask-2"]);

    const resolvedFirst = reduceDrEvent(withSecond, {
      type: "dr_ask_user_resolved",
      data: { seq: 6, interactionId: "ask-1", outcome: "answered" },
    });
    expect(resolvedFirst.pendingInteractions.map((i) => i.interactionId)).toEqual(["ask-2"]);
    expect(resolvedFirst.timeline.some((row) => row.type === "dr_ask_user_resolved")).toBe(false);

    // Resuming starts a fresh process, so any unresolved ask from before the restart is cleared.
    const resumed = reduceDrEvent(resolvedFirst, {
      type: "dr_progress",
      data: { seq: 7, phase: "resumed" },
    });
    expect(resumed.pendingInteractions).toEqual([]);
  });

  it("does not let no-seq buffered chunks clobber persisted timeline events", () => {
    const withTool = reduceDrEvent(initialDrRunState, {
      type: "dr_agent_tool",
      data: { seq: 1, agentId: "agent-1", tool: "search_library" },
    });
    // dr_agent_thinking / dr_agent_text arrive live WITHOUT a seq — they must not overwrite seq 1.
    const withThinking = reduceDrEvent(withTool, {
      type: "dr_agent_thinking",
      data: { agentId: "agent-1", text: "..." },
    });

    expect(withThinking.timeline).toHaveLength(1);
    expect(withThinking.timeline[0]?.type).toBe("dr_agent_tool");
    expect(withThinking.lastSeq).toBe(1);
  });

  it("keeps events the registry routes to no Deep Research view out of the timeline", () => {
    const withTool = reduceDrEvent(initialDrRunState, {
      type: "dr_agent_tool",
      data: { seq: 1, agentId: "coordinator", tool: "search_library" },
    });
    const withResult = reduceDrEvent(withTool, {
      type: "dr_agent_tool_result",
      data: { seq: 2, agentId: "coordinator", tool: "search_library", ok: true },
    });

    expect(withResult.timeline.map((event) => event.type)).toEqual(["dr_agent_tool"]);
    // Still counted as seen, so a reconnect asks only for the events after it.
    expect(withResult.lastSeq).toBe(2);
  });

  it("keeps each parallel agent's live chunks in its own note, after its latest event", () => {
    const events = [
      { type: "dr_agent_tool", data: { seq: 1, agentId: "agent-r1-1", tool: "search_library" } },
      { type: "dr_agent_thinking", data: { agentId: "agent-r1-1", text: "A " } },
      { type: "dr_agent_thinking", data: { agentId: "agent-r1-2", text: "B " } },
      { type: "dr_agent_thinking", data: { agentId: "agent-r1-1", text: "thinks" } },
      { type: "dr_agent_text", data: { agentId: "agent-r1-1", text: "A says" } },
      { type: "dr_agent_tool", data: { seq: 2, agentId: "agent-r1-1", tool: "read_paper" } },
      { type: "dr_agent_thinking", data: { agentId: "agent-r1-1", text: "again" } },
    ];
    const state = events.reduce(reduceDrEvent, initialDrRunState);

    expect(state.notes.map((note) => [note.agentId, note.kind, note.text, note.anchor])).toEqual([
      ["agent-r1-1", "thinking", "A thinks", 1],
      ["agent-r1-2", "thinking", "B ", 1],
      ["agent-r1-1", "text", "A says", 1],
      ["agent-r1-1", "thinking", "again", 2],
    ]);
    expect(state.timeline).toHaveLength(2);
  });

  it("places an agent's second run live where its persisted rows put it on reload", () => {
    // The run as persisted. Text rows are written when their LLM call ends; live they arrive earlier,
    // as chunks without a seq, and the persisted row never reaches the live page.
    const persisted: Array<[number, string, Record<string, unknown>]> = [
      [1, "dr_progress", { phase: "revising" }],
      [2, "dr_agent_text", { agentId: "revision", text: "Fix A" }],
      [3, "dr_agent_tool", { agentId: "revision", tool: "search_library", detail: '{"query":"a"}' }],
      [4, "dr_agent_done", { agentId: "revision", stats: {} }],
      [5, "dr_agent_status", { agentId: "revision", status: "done" }],
      [6, "dr_progress", { phase: "reviewing" }],
      [7, "dr_agent_tool", { agentId: "reviewer", tool: "search_library", detail: '{"query":"b"}' }],
      [8, "dr_agent_done", { agentId: "reviewer", stats: {} }],
      [9, "dr_agent_status", { agentId: "reviewer", status: "done" }],
      [10, "dr_progress", { phase: "revising" }],
      [11, "dr_progress", { phase: "stats", stats: {} }],
      [12, "dr_agent_text", { agentId: "revision", text: "Fix B more" }],
      [13, "dr_agent_done", { agentId: "revision", stats: {} }],
    ];
    const replayed = persisted
      .map(([seq, type, data]) => ({ type, data: { ...data, seq, replay: true } }))
      .reduce(reduceDrEvent, initialDrRunState);
    const chunk = (text: string) => ({ type: "dr_agent_text", data: { agentId: "revision", text } });
    const structured = (from: number, to: number) =>
      persisted
        .filter(([seq, type]) => seq >= from && seq <= to && type !== "dr_agent_text")
        .map(([seq, type, data]) => ({ type, data: { ...data, seq } }));
    const live = [
      ...structured(1, 1),
      chunk("Fix A"),
      ...structured(3, 10),
      chunk("Fix B"),
      ...structured(11, 11),
      chunk(" more"),
      ...structured(13, 13),
    ].reduce(reduceDrEvent, initialDrRunState);

    const outline = (state: typeof initialDrRunState) =>
      buildTimeline(state.timeline, state.notes).map((block) =>
        block.kind === "agent"
          ? `${block.run.key}:${block.run.steps.map((step) => (step.kind === "note" ? step.note.text : step.kind)).join(",")}`
          : block.kind === "stage"
            ? block.phase
            : block.event.type,
      );
    expect(outline(live)).toEqual(outline(replayed));
    expect(outline(live)).toEqual([
      "revising",
      "revision#0:Fix A,tool",
      "reviewing",
      "reviewer#0:tool",
      "revising",
      "revision#1:Fix B more",
    ]);
  });

  it("places persisted notes by seq and counts rows that name no agent", () => {
    const replayed = reduceDrEvent(initialDrRunState, {
      type: "dr_agent_text",
      data: { seq: 4, agentId: "coordinator", text: "plan", replay: true },
    });
    const again = reduceDrEvent(replayed, {
      type: "dr_agent_text",
      data: { seq: 4, agentId: "coordinator", text: "plan", replay: true },
    });
    const legacy = reduceDrEvent(again, { type: "dr_agent_thinking", data: { seq: 5, text: "spliced", replay: true } });

    expect(legacy.notes).toEqual([
      { seq: 4, anchor: 4, agentId: "coordinator", kind: "text", text: "plan", summary: false },
    ]);
    expect(legacy.unattributedNotes).toBe(1);
    expect(legacy.timeline).toHaveLength(0);
  });

  it("keeps an agent's summary step apart from the prose streamed just before it", () => {
    const events = [
      { type: "dr_agent_text", data: { agentId: "writer-section-1", text: "## Intro" } },
      { type: "dr_agent_text", data: { agentId: "writer-section-1", text: "HANDOFF_START", summary: true } },
      { type: "dr_agent_text", data: { agentId: "writer-section-1", text: " gaps", summary: true } },
      { type: "dr_agent_text", data: { seq: 9, agentId: "evaluator", text: "ready", summary: true, replay: true } },
    ];
    const state = events.reduce(reduceDrEvent, initialDrRunState);

    expect(state.notes.map((note) => [note.agentId, note.text, note.summary])).toEqual([
      ["writer-section-1", "## Intro", false],
      ["writer-section-1", "HANDOFF_START gaps", true],
      ["evaluator", "ready", true],
    ]);
  });

  it("sums the run's cost and tokens from its agents, not from the backend's running totals", () => {
    const a = reduceDrEvent(initialDrRunState, {
      type: "dr_agent_done",
      data: { seq: 1, agentId: "a1", stats: { totalInputTokens: 50, estimatedCost: 0.1, totalDurationMs: 1000 } },
    });
    const b = reduceDrEvent(a, {
      type: "dr_agent_done",
      data: { seq: 2, agentId: "a2", stats: { totalInputTokens: 30, estimatedCost: 0.05, totalDurationMs: 500 } },
    });
    // A run resumed after a restart before 11-01 stored totals that started again from zero.
    const c = reduceDrEvent(b, {
      type: "dr_progress",
      data: { seq: 3, phase: "stats", stats: { totalInputTokens: 30 } },
    });
    expect(c.aggregateStats.agentsCompleted).toBe(2);
    expect(c.aggregateStats.totalInputTokens).toBe(80);
    expect(c.aggregateStats.estimatedCost).toBeCloseTo(0.15);
  });

  it("times the run from its events' times, not its agents' summed loop times", () => {
    const events = [
      { type: "dr_library_created", data: { seq: 1, at: 0 } },
      { type: "dr_agent_done", data: { seq: 2, at: 60_000, agentId: "a1", stats: { totalDurationMs: 50_000 } } },
      { type: "dr_agent_done", data: { seq: 3, at: 61_000, agentId: "a2", stats: { totalDurationMs: 55_000 } } },
      // Failed at 61 s; resumed an hour later and ran 30 s more.
      { type: "dr_progress", data: { seq: 4, at: 3_661_000, phase: "resumed" } },
      { type: "answer", data: { seq: 5, at: 3_691_000, text: "report" } },
    ];
    const state = events.reduce(reduceDrEvent, initialDrRunState);
    expect(runElapsedMs(state.clock)).toBe(91_000);
    expect(runElapsedMs(state.clock, 3_701_000)).toBe(101_000);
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

  it("keeps why the backend stopped a run and whether it can resume, until a resume starts", () => {
    const ask = reduceDrEvent(initialDrRunState, {
      type: "dr_ask_user",
      data: { seq: 1, interactionId: "interaction-orchestrator-1", question: "Plan?", isCheckpoint: true },
    });
    const restarted = [
      {
        type: "status",
        data: { step: "cancelled", detail: "Server restarted", reason: "Server restarted", resumable: true },
      },
      { type: "done", data: {} },
    ].reduce(reduceDrEvent, ask);
    expect(restarted).toMatchObject({ cancelled: true, stopReason: "Server restarted", resumable: true });
    // An ended run no longer waits at its plan.
    expect(restarted.pendingInteractions).toEqual([]);
    const userCancel = reduceDrEvent(initialDrRunState, { type: "status", data: { step: "cancelled", reason: null } });
    expect(userCancel).toMatchObject({ cancelled: true, stopReason: null, resumable: false });
    const failed = reduceDrEvent(initialDrRunState, { type: "error", data: { message: "boom", resumable: true } });
    expect(failed).toMatchObject({ error: "boom", resumable: true });
    const resumed = reduceDrEvent(restarted, { type: "dr_progress", data: { seq: 2, phase: "resumed" } });
    expect(resumed).toMatchObject({ done: false, cancelled: false, stopReason: null, resumable: false });
  });
});
