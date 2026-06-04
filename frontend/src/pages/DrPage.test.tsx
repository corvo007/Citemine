import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DrPage } from "@/pages/DrPage";
import { initialDrRunState, useDrStore } from "@/stores/drStore";

const reconnectQueryMock = vi.fn();

vi.mock("@/lib/demo", () => ({
  isDemoMode: () => false,
}));

vi.mock("@/lib/sse/stream", () => ({
  reconnectQuery: (...args: unknown[]) => reconnectQueryMock(...args),
  streamQuery: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  api: {
    cancelQuery: vi.fn(),
    respondToDr: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
});

describe("DR route replay", () => {
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    reconnectQueryMock.mockReset();
    useDrStore.setState(initialDrRunState);
  });

  it("hydrates a historical run once without resetting after replayed seq changes", async () => {
    reconnectQueryMock.mockImplementation(async (_queryId, afterSeq, handlers) => {
      if (afterSeq == null) {
        handlers.onEvent({ type: "answer_delta", data: { text: "restored report", replay: true } });
        handlers.onEvent({ type: "dr_progress", data: { seq: 1, phase: "writing", replay: true } });
      }
      handlers.onEvent({ type: "done", data: {} });
    });

    render(
      <MemoryRouter initialEntries={["/dr/q-history"]}>
        <Routes>
          <Route path="/dr/:id" element={<DrPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(useDrStore.getState().report).toBe("restored report");
    });
    expect(reconnectQueryMock).toHaveBeenCalledTimes(1);
    expect(reconnectQueryMock.mock.calls[0]?.[1]).toBeUndefined();
  });

  it("opens the base DR route as a fresh draft instead of showing a previous timeline", async () => {
    useDrStore.setState({
      timeline: [{ seq: 1, type: "dr_agent_text", data: { seq: 1, text: "stale DR event should disappear" } }],
      agents: {},
      report: "stale report",
      stats: null,
      pendingInteractionId: null,
      pendingInteraction: null,
      lastSeq: 1,
      done: true,
      error: null,
    });

    render(
      <MemoryRouter initialEntries={["/dr"]}>
        <Routes>
          <Route path="/dr" element={<DrPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(useDrStore.getState().timeline).toHaveLength(0);
    });
    expect(screen.queryByText("stale DR event should disappear")).not.toBeInTheDocument();
    expect(screen.getByText("多 Agent 文献综述，带 checkpoint 和可追踪事件流")).toBeInTheDocument();
  });
});
