import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "@/Lib/Api/Client";
import { initialQueryRunState, useQueryStore } from "@/Stores/QueryStore";
import { initialDrRunState, useDrStore } from "@/Stores/DrStore";
import type { RecentQuery } from "@/Lib/Api/Types";
import { useHistoryPages } from "./useHistoryPages";

const SCOPES = [""];
const run = (n: number): RecentQuery => ({
  id: "q-" + n, title: null, question: "Question " + n, groupId: null,
  searchMode: "local", libraryId: null, libraryScope: "all", status: "done",
  createdAt: "2026-11-03 01:00:00", completedAt: null, duration: null, isRunning: false,
});
const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>;
beforeEach(() => {
  useQueryStore.setState(initialQueryRunState);
  useDrStore.setState(initialDrRunState);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("reloads after StrictMode aborts the first effect instead of leaving the list loading", async () => {
  const request = vi.spyOn(api, "listQueries").mockResolvedValue([run(1)]);
  const { result } = renderHook(() => useHistoryPages(SCOPES, "", 0, 0), {
    wrapper, reactStrictMode: true,
  });
  await waitFor(() => expect(result.current.pages[""]?.rows).toEqual([run(1)]));
  expect(result.current.pages[""]?.loading).toBe(false);
  expect(request.mock.calls[0]?.[1]?.aborted).toBe(true);
  expect(request.mock.calls.at(-1)?.[1]?.aborted).toBe(false);
});

it("retains the former first-page boundary when a new answer arrives, then pages by the last cursor", async () => {
  let records = Array.from({ length: 120 }, (_, index) => run(index));
  const request = vi.spyOn(api, "listQueries").mockImplementation(async ({ limit, beforeId }) => {
    const offset = beforeId == null ? 0 : records.findIndex((row) => row.id === beforeId) + 1;
    return records.slice(offset, offset + limit);
  });
  const { result } = renderHook(() => useHistoryPages(SCOPES, "", 0, 0), { wrapper });
  await waitFor(() => expect(result.current.pages[""]?.rows).toHaveLength(50));
  act(() => result.current.loadMore(""));
  await waitFor(() => expect(result.current.pages[""]?.rows).toHaveLength(100));
  records = [run(999), ...records];
  act(() => useQueryStore.setState({ title: "New answer arrived" }));
  await waitFor(() => expect(result.current.pages[""]?.rows).toHaveLength(101));
  expect(result.current.pages[""]?.rows.some((row) => row.id === "q-49")).toBe(true);
  act(() => result.current.loadMore(""));
  await waitFor(() => expect(result.current.pages[""]?.rows).toHaveLength(121));
  expect(request).toHaveBeenLastCalledWith({
    limit: 51, beforeId: "q-99", beforeCreatedAt: "2026-11-03 01:00:00",
  }, expect.any(AbortSignal));
  expect(new Set(result.current.pages[""]?.rows.map((row) => row.id)).size).toBe(121);
});

it("starts a fresh page after a mutation instead of retaining moved or deleted answers", async () => {
  let records = Array.from({ length: 60 }, (_, index) => run(index));
  vi.spyOn(api, "listQueries").mockImplementation(async ({ limit }) => records.slice(0, limit));
  const { result, rerender } = renderHook(({ revision }) => useHistoryPages(SCOPES, "", 0, revision), {
    initialProps: { revision: 0 }, wrapper,
  });
  await waitFor(() => expect(result.current.pages[""]?.rows).toHaveLength(50));
  records = [run(999)];
  rerender({ revision: 1 });
  await waitFor(() => expect(result.current.pages[""]?.rows.map((row) => row.id)).toEqual(["q-999"]));
  expect(result.current.pages[""]?.hasMore).toBe(false);
});
