import { render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
});
