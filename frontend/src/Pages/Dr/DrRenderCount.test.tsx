import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiClient from "@/Lib/Api/Client";
import type * as LazyDetailsMod from "@/Components/LazyDetails";
import type * as RunHeaderMod from "@/Components/RunHeader";
import { DrPage } from "@/Pages/DrPage";
import { buildTimeline, countAgentRuns } from "@/Pages/Dr/TimelineModel";
import { initialDrRunState, useDrStore, type DrAgentNote, type DrTimelineEvent } from "@/Stores/DrStore";

const cardRenderCounts = new Map<string, number>();
let drPageHeaderRenders = 0;

vi.mock("@/Lib/Sse/Stream", () => ({
  reconnectQuery: vi.fn(() => new Promise(() => undefined)),
  streamQuery: vi.fn(),
}));

vi.mock("@/Lib/Api/Client", async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  api: {
    cancelQuery: vi.fn(),
    getQuery: vi.fn().mockResolvedValue({
      question: "Render test question",
      searchMode: "deep_research",
      status: "running",
      mentions: [],
    }),
    listFollowUps: vi.fn().mockResolvedValue([]),
    listFeedback: vi.fn().mockResolvedValue([]),
    respondToDr: vi.fn(),
  },
}));

vi.mock("@/Components/LazyDetails", async (importOriginal) => {
  const actual = await importOriginal<typeof LazyDetailsMod>();
  return {
    ...actual,
    ExpansionScope: (props: Parameters<typeof actual.ExpansionScope>[0]) => {
      cardRenderCounts.set(props.id, (cardRenderCounts.get(props.id) ?? 0) + 1);
      return actual.ExpansionScope(props);
    },
  };
});

vi.mock("@/Components/RunHeader", async (importOriginal) => {
  const actual = await importOriginal<typeof RunHeaderMod>();
  return {
    ...actual,
    RunHeader: (props: Parameters<typeof actual.RunHeader>[0]) => {
      drPageHeaderRenders += 1;
      return actual.RunHeader(props);
    },
  };
});

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  useDrStore.setState(initialDrRunState);
  cardRenderCounts.clear();
  drPageHeaderRenders = 0;
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("FE1-01: DR streaming render isolation", () => {
  it("reuses unchanged TimelineBlock and AgentRun references across streaming note updates", () => {
    const timeline: DrTimelineEvent[] = [
      { seq: 1, type: "dr_progress", data: { phase: "researching", round: 1, agents: 2 } },
      { seq: 2, type: "dr_agent_start", data: { agentId: "agent-r1-1", subQuestion: "Q1" } },
      { seq: 3, type: "dr_agent_start", data: { agentId: "agent-r1-2", subQuestion: "Q2" } },
    ];
    const note1: DrAgentNote = {
      seq: null,
      anchor: 2,
      agentId: "agent-r1-1",
      kind: "text",
      text: "Hello",
      summary: false,
    };
    const note2: DrAgentNote = {
      seq: null,
      anchor: 3,
      agentId: "agent-r1-2",
      kind: "text",
      text: "Stable",
      summary: false,
    };
    const blocks1 = buildTimeline(timeline, [note1, note2]);

    // Only agent-r1-1 receives a streaming chunk; agent-r1-2's note object stays identical.
    const notes2: DrAgentNote[] = [{ ...note1, text: "Hello world" }, note2];
    const blocks2 = buildTimeline(timeline, notes2, blocks1);

    expect(blocks2[0]).toBe(blocks1[0]); // stage divider reused
    expect(blocks2[1]).not.toBe(blocks1[1]); // active streaming agent updated
    expect(blocks2[2]).toBe(blocks1[2]); // sibling agent reused by reference
    expect(countAgentRuns(timeline, notes2)).toBe(2);
  });

  it("does not re-render DrPage or sibling AgentCards when one agent streams notes or clock ticks", () => {
    vi.useFakeTimers();

    render(
      <MemoryRouter initialEntries={["/dr/q-perf"]}>
        <Routes>
          <Route element={<Outlet context={{ setDrawer: vi.fn(), dockDrawer: vi.fn() }} />}>
            <Route path="/dr/:id" element={<DrPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    act(() => {
      useDrStore.getState().applyReplay([
        { type: "dr_progress", data: { seq: 1, phase: "researching", round: 1, agents: 2, at: 1_000 } },
        { type: "dr_agent_start", data: { seq: 2, agentId: "agent-r1-1", subQuestion: "Sub Q1", at: 1_100 } },
        { type: "dr_agent_start", data: { seq: 3, agentId: "agent-r1-2", subQuestion: "Sub Q2", at: 1_200 } },
      ]);
    });

    expect(screen.getByText("Sub Q1")).toBeInTheDocument();
    expect(screen.getByText("Sub Q2")).toBeInTheDocument();

    const pageRendersBefore = drPageHeaderRenders;
    const activeCardBefore = cardRenderCounts.get("agent-r1-1#0") ?? 0;
    const siblingCardBefore = cardRenderCounts.get("agent-r1-2#0") ?? 0;

    act(() => {
      for (let i = 0; i < 6; i += 1) {
        useDrStore.getState().applyEvent({
          type: "dr_agent_text",
          data: { agentId: "agent-r1-1", text: ` chunk-${i}` },
        });
      }
    });

    expect(screen.getByText(/chunk-5/)).toBeInTheDocument();
    expect(drPageHeaderRenders).toBe(pageRendersBefore);
    expect(cardRenderCounts.get("agent-r1-1#0") ?? 0).toBeGreaterThan(activeCardBefore);
    expect(cardRenderCounts.get("agent-r1-2#0") ?? 0).toBe(siblingCardBefore);

    // Advancing the 1-second live duration clock must not re-render DrPage or any AgentCard.
    const activeAfterNotes = cardRenderCounts.get("agent-r1-1#0") ?? 0;
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(drPageHeaderRenders).toBe(pageRendersBefore);
    expect(cardRenderCounts.get("agent-r1-1#0") ?? 0).toBe(activeAfterNotes);
    expect(cardRenderCounts.get("agent-r1-2#0") ?? 0).toBe(siblingCardBefore);
  });
});
