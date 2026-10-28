import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DrPage } from "./DrPage";
import { initialDrRunState, useDrStore } from "@/stores/drStore";
import { reconnectQuery, streamQuery, type SseHandlers } from "@/lib/sse/stream";
import { LocalizedError } from "@/lib/i18n/message";
import { api } from "@/lib/api/client";

vi.mock("@/lib/demo", () => ({ isDemoMode: () => false }));
vi.mock("@/lib/sse/stream", () => ({ reconnectQuery: vi.fn(), streamQuery: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: {
  getQuery: vi.fn().mockResolvedValue({ question: "Recovery test", searchMode: "deep_research" }),
  listFollowUps: vi.fn().mockResolvedValue([]),
} }));

beforeEach(() => {
  vi.mocked(reconnectQuery).mockReset();
  vi.mocked(streamQuery).mockReset();
  vi.mocked(api.getQuery).mockResolvedValue({
    question: "Recovery test", searchMode: "deep_research", status: "running", libraryId: "default", libraryScope: "library",
  });
  vi.mocked(api.listFollowUps).mockResolvedValue([]);
  useDrStore.setState(initialDrRunState);
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function renderRun() {
  render(<MemoryRouter initialEntries={["/dr/q-recover"]}><Routes>
    <Route element={<Outlet context={{ setDrawer: vi.fn() }} />}>
      <Route path="/dr/:id" element={<DrPage />} />
    </Route>
  </Routes></MemoryRouter>);
}

it("aborts a silently suspended observer and loads the finished run on return without creating a task", async () => {
  let previousSignal: AbortSignal | undefined;
  vi.mocked(reconnectQuery).mockImplementationOnce((_id, _after, handlers) => {
    previousSignal = handlers.signal;
    handlers.onReplay?.([{ type: "dr_progress", data: { seq: 1, phase: "research" } }]);
    return new Promise<void>((resolve) => handlers.signal?.addEventListener("abort", () => resolve()));
  }).mockImplementationOnce(async (_id, _after, handlers) => {
    handlers.onReplay?.([{ type: "answer", data: { text: "Recovered report" } }, { type: "done", data: {} }]);
  });
  renderRun();
  await waitFor(() => expect(reconnectQuery).toHaveBeenCalledTimes(1));
  fireEvent(document, new Event("visibilitychange"));
  await waitFor(() => expect(useDrStore.getState().report).toBe("Recovered report"));
  expect(previousSignal?.aborted).toBe(true);
  expect(streamQuery).not.toHaveBeenCalled();
});

it("automatically retries a dropped connection, restores the run and stops retrying when done", async () => {
  vi.mocked(reconnectQuery).mockRejectedValueOnce(new LocalizedError({ key: "errors.unreachable" }))
    .mockImplementationOnce(async (_id, _after, handlers: SseHandlers) => {
      handlers.onReplay?.([{ type: "answer", data: { text: "Recovered after network loss" } }, { type: "done", data: {} }]);
    });
  renderRun();
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  await waitFor(() => expect(useDrStore.getState().report).toBe("Recovered after network loss"), { timeout: 3000 });
  expect(useDrStore.getState().connectionError).toBeNull();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(reconnectQuery).toHaveBeenCalledTimes(2);
  expect(streamQuery).not.toHaveBeenCalled();
});
