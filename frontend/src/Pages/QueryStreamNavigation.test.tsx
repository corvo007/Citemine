import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Link, MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchPage } from "./SearchPage";
import { DrPage } from "./DrPage";
import { initialQueryRunState, useQueryStore } from "@/Stores/QueryStore";
import { initialDrRunState, useDrStore } from "@/Stores/DrStore";
import { useLibraryStore } from "@/Stores/LibraryStore";
import { reconnectQuery, streamQuery, type SseHandlers } from "@/Lib/Sse/Stream";
import type { SseEnvelope } from "@/Lib/Sse/Events";
import { api } from "@/Lib/Api/Client";
import { i18n } from "@/Lib/I18n";
import type * as ApiClient from "@/Lib/Api/Client";

vi.mock("@/Lib/Sse/Stream", () => ({ reconnectQuery: vi.fn(), streamQuery: vi.fn(), regenerateQuery: vi.fn() }));
vi.mock("@/Lib/Api/Client", async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  api: { getQuery: vi.fn(), listFollowUps: vi.fn(), listFeedback: vi.fn().mockResolvedValue([]), cancelQuery: vi.fn(), resumeDr: vi.fn() },
}));

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function Shell({ kind }: { kind: string }) {
  const { pathname } = useLocation();
  return <><Link to={`/${kind}/q-history`}>History</Link><Link to={`/${kind}/q-live`}>Live</Link>
    <output data-testid="route">{pathname}</output><Outlet context={{ setDrawer: vi.fn(), dockDrawer: vi.fn() }} /></>;
}

function renderPage(kind: "search" | "dr", id?: string) {
  render(<MemoryRouter initialEntries={[`/${kind}${id == null ? "" : `/${id}`}`]}><Routes>
    <Route element={<Shell kind={kind} />}>
      <Route path={`/${kind}/:id?`} element={kind === "search" ? <SearchPage /> : <DrPage />} />
    </Route>
  </Routes></MemoryRouter>);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(reconnectQuery).mockReset();
  vi.mocked(streamQuery).mockReset();
  vi.mocked(api.listFollowUps).mockResolvedValue([]);
  vi.mocked(api.listFeedback).mockResolvedValue([]);
  vi.mocked(api.getQuery).mockImplementation(async (id) => ({
    question: id === "q-history" ? "Cancelled historical question" : "Live question",
    searchMode: "hybrid", status: id === "q-history" ? "cancelled" : "running",
    libraryId: "default", libraryScope: "all", listOnly: false, preference: "balanced", mentions: [],
  }));
  useQueryStore.setState(initialQueryRunState);
  useDrStore.setState(initialDrRunState);
  useLibraryStore.setState({ libraries: [{
    id: "default", displayName: "Default", description: null, origin: "user",
    createdAt: null, lastAccessedAt: null, zoteroSyncVersion: null, zoteroServerId: null,
    zoteroCollectionKey: null, zoteroSyncedAt: null, paperCount: 1,
  }] });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
});
afterEach(cleanup);

function replay(handlers: SseHandlers, events: SseEnvelope[]) {
  if (handlers.onReplay != null) handlers.onReplay(events);
  else events.forEach(handlers.onEvent);
}

describe.each(["search", "dr"] as const)("%s stream ownership", (kind) => {
  it("detaches a creating stream on navigation and rejects its late events and failures", async () => {
    let creating!: SseHandlers;
    const old = deferred();
    const observers = new Map<string, SseHandlers>();
    vi.mocked(streamQuery).mockImplementation((_body, handlers) => {
      creating = handlers;
      return old.promise;
    });
    vi.mocked(reconnectQuery).mockImplementation((id, _after, handlers) => {
      observers.set(id, handlers);
      return new Promise(() => undefined);
    });
    renderPage(kind);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Live question" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(streamQuery).toHaveBeenCalledTimes(1);
    act(() => creating.onEvent({ type: "status", data: { queryId: "q-live", step: "planning" } }));
    await waitFor(() => expect(screen.getByTestId("route")).toHaveTextContent(`/${kind}/q-live`));
    expect(reconnectQuery).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("link", { name: "History" }));
    await waitFor(() => expect(observers.has("q-history")).toBe(true));
    expect(creating.signal?.aborted).toBe(true);
    const history = observers.get("q-history");
    if (history == null) throw new Error("History observer was not opened");
    act(() => replay(history, [
      { type: "title", data: { title: "Historical title" } },
      { type: "status", data: { queryId: "q-history", step: "cancelled", detail: "Historical cancellation" } },
      { type: "done", data: {} },
    ]));
    const before = kind === "search" ? useQueryStore.getState() : useDrStore.getState();
    await act(async () => {
      creating.onEvent({ type: "progress", data: { level: "stage", stage: "search", message: "Foreign progress" } });
      creating.onEvent({ type: "title", data: { title: "Foreign title" } });
      creating.onEvent({ type: "answer_delta", data: { text: "Foreign answer" } });
      old.reject(new Error("Late stream failure"));
      await Promise.resolve();
    });
    expect(kind === "search" ? useQueryStore.getState() : useDrStore.getState()).toEqual(before);
    expect(screen.queryByText("Foreign progress")).not.toBeInTheDocument();
    expect(screen.queryByText("Foreign answer")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "Live" }));
    await waitFor(() => expect(observers.has("q-live")).toBe(true));
    expect(history.signal?.aborted).toBe(true);
    act(() => {
      const live = observers.get("q-live");
      if (live == null) throw new Error("Live observer was not reopened");
      replay(history, [{ type: "answer", data: { text: "Late history snapshot" } }]);
      replay(live, [{ type: "answer", data: { text: "Current answer" } }, { type: "done", data: {} }]);
    });
    expect(kind === "search" ? useQueryStore.getState().answer : useDrStore.getState().report).toBe("Current answer");
    expect(streamQuery).toHaveBeenCalledTimes(1);
    expect(api.cancelQuery).not.toHaveBeenCalled();
  });

  it("cancels a run cancelled before its id arrived once the id does, after the page moved on", async () => {
    let creating!: SseHandlers;
    vi.mocked(streamQuery).mockImplementation((_body, handlers) => {
      creating = handlers;
      return new Promise(() => undefined);
    });
    vi.mocked(reconnectQuery).mockImplementation(() => new Promise(() => undefined));
    vi.mocked(api.cancelQuery).mockResolvedValue(undefined);
    renderPage(kind);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Live question" } });
    fireEvent.keyDown(input, { key: "Enter" });
    // A first event without the run's id puts the run on the page with its Cancel button.
    act(() => creating.onEvent(kind === "search"
      ? { type: "status", data: { step: "planning" } }
      : { type: "dr_progress", data: { seq: 1, phase: "planning" } }));
    fireEvent.click(screen.getByRole("button", { name: i18n.t("common.cancel") }));
    // A DR run asks once before it stops.
    if (kind === "dr") fireEvent.click(screen.getByRole("button", { name: i18n.t("dr.stop") }));
    fireEvent.click(screen.getByRole("link", { name: "History" }));
    await waitFor(() => expect(reconnectQuery).toHaveBeenCalled());
    expect(creating.signal?.aborted).toBe(false);
    act(() => creating.onEvent({ type: "status", data: { queryId: "q-live", step: "planning" } }));
    expect(api.cancelQuery).toHaveBeenCalledWith("q-live");
    expect(creating.signal?.aborted).toBe(true);
    expect(screen.getByTestId("route")).toHaveTextContent(`/${kind}/q-history`);
  });
});

it("does not reopen or reset a DR after its resume request resolves on another page", async () => {
  const resumed = deferred();
  vi.mocked(api.resumeDr).mockImplementation(() => resumed.promise.then(() => ({ queryId: "q-failed" })));
  vi.mocked(reconnectQuery).mockImplementation(async (id, _after, handlers) => {
    replay(handlers, id === "q-failed"
      ? [{ type: "error", data: { message: "Failed research", resumable: true } }, { type: "done", data: {} }]
      : [{ type: "title", data: { title: "Historical title" } }, { type: "status", data: { step: "cancelled" } }, { type: "done", data: {} }]);
  });
  renderPage("dr", "q-failed");
  fireEvent.click(await screen.findByRole("button", { name: i18n.t("dr.resume") }));
  expect(api.resumeDr).toHaveBeenCalledWith("q-failed");
  fireEvent.click(screen.getByRole("link", { name: "History" }));
  await waitFor(() => expect(useDrStore.getState().title).toBe("Historical title"));
  const history = useDrStore.getState();
  await act(async () => { resumed.resolve(); await resumed.promise; });
  expect(useDrStore.getState()).toEqual(history);
  expect(reconnectQuery).toHaveBeenCalledTimes(2);
  expect(screen.getByTestId("route")).toHaveTextContent("/dr/q-history");
});
