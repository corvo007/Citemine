import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { VirtuosoMockContext } from "react-virtuoso";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RecentAnswers } from "./RecentAnswers";
import { api } from "@/Lib/Api/Client";
import type * as ApiClient from "@/Lib/Api/Client";
import type { RecentQuery } from "@/Lib/Api/Types";

vi.mock("@/Lib/Api/Client", async (importOriginal) => {
  const original = await importOriginal<typeof ApiClient>();
  return { ...original, api: { ...original.api, listQueries: vi.fn(), listQueryGroups: vi.fn(),
    changeQueryGroup: vi.fn(), assignQueryGroup: vi.fn(), deleteQuery: vi.fn() } };
});
const run = (n: number, groupId: string | null = null): RecentQuery => ({
  id: "q-" + n, title: "Answer " + n, question: "Question " + n, groupId,
  searchMode: "local", libraryId: null, libraryScope: "all", status: "done",
  createdAt: null, completedAt: null, duration: null, isRunning: false,
});
const runs = Array.from({ length: 120 }, (_, n) => run(n));
const names = new Map<string, string>();
const onError = vi.fn();
function RouteName() { return <output data-testid="route">{useLocation().pathname}</output>; }
function mount(height = 360, route = "/search") {
  return render(<MemoryRouter initialEntries={[route]}>
    <VirtuosoMockContext.Provider value={{ viewportHeight: height, itemHeight: 36 }}>
      <div style={{ height }}><RecentAnswers hidden={false} retry={0} libraryNames={names} onError={onError} /></div>
    </VirtuosoMockContext.Provider><RouteName />
  </MemoryRouter>);
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listQueries).mockImplementation(async ({ limit, offset = 0 }) => runs.slice(offset, offset + limit));
  vi.mocked(api.listQueryGroups).mockResolvedValue([{ id: "g1", name: "BNCT" }]);
  vi.mocked(api.changeQueryGroup).mockResolvedValue(null);
  vi.mocked(api.assignQueryGroup).mockResolvedValue(undefined);
  vi.mocked(api.deleteQuery).mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("bounds rendered rows while loading history a page at a time", async () => {
  mount();
  await screen.findByText("Answer 0");
  expect(screen.getAllByRole("link").length).toBeLessThan(30);
  expect(screen.queryByText("Answer 49")).not.toBeInTheDocument();
  expect(api.listQueries).toHaveBeenCalledWith({ limit: 51 }, expect.any(AbortSignal));
});

it("debounces search and prevents an aborted result from replacing the latest search", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let resolveOld!: (rows: RecentQuery[]) => void;
  vi.mocked(api.listQueries).mockImplementation(async ({ search }) => search === "old"
    ? new Promise((resolve) => { resolveOld = resolve; }) : [run(search === "new" ? 999 : 0)]);
  mount();
  await screen.findByText("Answer 0");
  const input = screen.getByRole("searchbox", { name: "搜索回答" });
  fireEvent.change(input, { target: { value: "o" } });
  fireEvent.change(input, { target: { value: "old" } });
  expect(api.listQueries).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  const oldSignal = vi.mocked(api.listQueries).mock.calls.at(-1)?.[1];
  fireEvent.change(input, { target: { value: "new" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  await screen.findByText("Answer 999");
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => { resolveOld([run(888)]); });
  expect(screen.queryByText("Answer 888")).not.toBeInTheDocument();
  expect(screen.getByText("Answer 999")).toBeInTheDocument();
});

it("cancels an older page when the group filter changes", async () => {
  let resolveOlder!: (rows: RecentQuery[]) => void;
  vi.mocked(api.listQueries).mockImplementation(async ({ offset, groupId }) => {
    if (groupId === "g1") return [run(777, "g1")];
    if (offset != null && offset > 0) return new Promise((resolve) => { resolveOlder = resolve; });
    return runs.slice(0, 51);
  });
  mount(5000);
  await screen.findByText("Answer 49");
  fireEvent.click(screen.getByRole("button", { name: "加载更早的查询" }));
  const oldSignal = vi.mocked(api.listQueries).mock.calls.at(-1)?.[1];
  fireEvent.change(screen.getByRole("combobox", { name: "筛选回答分组" }), { target: { value: "g1" } });
  await screen.findByText("Answer 777");
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => { resolveOlder([run(999)]); });
  expect(screen.queryByText("Answer 999")).not.toBeInTheDocument();
});

it("moves an answer and deletes the open answer after showing what is kept", async () => {
  vi.mocked(api.listQueries).mockResolvedValue([run(1)]);
  mount(360, "/search/q-1");
  fireEvent.click(await screen.findByRole("button", { name: "管理回答：Answer 1" }));
  fireEvent.change(screen.getByRole("combobox", { name: "回答分组" }), { target: { value: "g1" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(api.assignQueryGroup).toHaveBeenCalledWith("q-1", "g1"));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "管理回答：Answer 1" }));
  fireEvent.click(screen.getByRole("button", { name: "删除回答" }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText(/相关论文、PDF 和论文库归属会保留/)).toBeInTheDocument();
  vi.mocked(api.listQueries).mockResolvedValue([]);
  fireEvent.click(within(dialog).getByRole("button", { name: "删除回答" }));
  await waitFor(() => expect(api.deleteQuery).toHaveBeenCalledWith("q-1"));
  await waitFor(() => expect(screen.getByTestId("route")).toHaveTextContent("/search"));
  expect(screen.queryByText("Answer 1")).not.toBeInTheDocument();
});

it("creates, renames and removes a manual group without deleting answers", async () => {
  mount();
  fireEvent.click(screen.getByRole("button", { name: "新建分组" }));
  fireEvent.change(screen.getByRole("textbox", { name: "分组名称" }), { target: { value: "Test group" } });
  fireEvent.click(screen.getByRole("button", { name: "创建" }));
  await waitFor(() => expect(api.changeQueryGroup).toHaveBeenCalledWith({ action: "create", name: "Test group" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  fireEvent.change(screen.getByRole("combobox", { name: "筛选回答分组" }), { target: { value: "g1" } });
  fireEvent.click(screen.getByRole("button", { name: "重命名分组" }));
  fireEvent.change(screen.getByRole("textbox", { name: "分组名称" }), { target: { value: "Updated" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(api.changeQueryGroup).toHaveBeenCalledWith({ action: "rename", id: "g1", name: "Updated" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "删除分组" }));
  expect(screen.getByText(/回答会回到“未分组”/)).toBeInTheDocument();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "删除分组" }));
  await waitFor(() => expect(api.changeQueryGroup).toHaveBeenCalledWith({ action: "delete", id: "g1" }));
  expect(api.deleteQuery).not.toHaveBeenCalled();
});
