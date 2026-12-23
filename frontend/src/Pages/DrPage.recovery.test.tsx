import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DrPage } from "./DrPage";
import { initialDrRunState, useDrStore } from "@/Stores/DrStore";
import { reconnectQuery, streamQuery, type SseHandlers } from "@/Lib/Sse/Stream";
import { ApiError, api } from "@/Lib/Api/Client";
import { SUSPEND_SUSPECT_MS } from "@/Lib/Sse/useRunRecovery";
import type * as ApiClient from "@/Lib/Api/Client";

vi.mock("@/Lib/Sse/Stream", () => ({ reconnectQuery: vi.fn(), streamQuery: vi.fn() }));
vi.mock("@/Lib/Api/Client", async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()), api: {
  getQuery: vi.fn().mockResolvedValue({ question: "Recovery test", searchMode: "deep_research" }),
  listFollowUps: vi.fn().mockResolvedValue([]),
  listFeedback: vi.fn().mockResolvedValue([]),
} }));

beforeEach(() => {
  vi.mocked(reconnectQuery).mockReset();
  vi.mocked(streamQuery).mockReset();
  vi.mocked(api.getQuery).mockResolvedValue({
    question: "Recovery test", searchMode: "deep_research", status: "running", libraryId: "default", libraryScope: "library", listOnly: false, preference: "balanced", mentions: [],
  });
  vi.mocked(api.listFollowUps).mockResolvedValue([]);
  vi.mocked(api.listFeedback).mockResolvedValue([]);
  useDrStore.setState(initialDrRunState);
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function renderRun() {
  render(<MemoryRouter initialEntries={["/dr/q-recover"]}><Routes>
    <Route element={<Outlet context={{ setDrawer: vi.fn(), dockDrawer: vi.fn() }} />}>
      <Route path="/dr/:id" element={<DrPage />} />
    </Route>
  </Routes></MemoryRouter>);
}

it("replaces an observer silenced by a suspension in place, keeping the open tab", async () => {
  let previousSignal: AbortSignal | undefined;
  const pending = (signal?: AbortSignal) =>
    new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve()));
  vi.mocked(reconnectQuery).mockImplementationOnce((_id, _after, handlers) => {
    previousSignal = handlers.signal;
    handlers.onReplay?.([{ type: "dr_progress", data: { seq: 1, phase: "research" } }]);
    return pending(handlers.signal);
  }).mockImplementationOnce((_id, _after, handlers) => {
    handlers.onReplay?.([
      { type: "dr_progress", data: { seq: 1, phase: "research" } },
      { type: "dr_progress", data: { seq: 2, phase: "writing" } },
    ]);
    return pending(handlers.signal);
  });
  renderRun();
  await waitFor(() => expect(reconnectQuery).toHaveBeenCalledTimes(1));
  const notesTab = screen.getByRole("button", { name: /研究笔记|Research notes/ });
  fireEvent.click(notesTab);
  // A brief switch leaves the live stream alone; a long one may have suspended it.
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  fireEvent(document, new Event("visibilitychange"));
  clock.mockReturnValue(now + 1000);
  visibility.mockReturnValue("visible");
  fireEvent(document, new Event("visibilitychange"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(reconnectQuery).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue("hidden");
  fireEvent(document, new Event("visibilitychange"));
  clock.mockReturnValue(now + 1000 + SUSPEND_SUSPECT_MS);
  visibility.mockReturnValue("visible");
  fireEvent(document, new Event("visibilitychange"));
  clock.mockRestore();
  await waitFor(() => expect(useDrStore.getState().timeline).toHaveLength(2));
  // Only the events after the page's last one are asked for again.
  expect(vi.mocked(reconnectQuery).mock.calls[1]?.[1]).toBe(1);
  expect(previousSignal?.aborted).toBe(true);
  expect(streamQuery).not.toHaveBeenCalled();
  expect(notesTab).toHaveAttribute("aria-pressed", "true");
});

it("automatically retries a dropped connection, restores the run and stops retrying when done", async () => {
  vi.mocked(reconnectQuery).mockRejectedValueOnce(new ApiError(0, null))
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
