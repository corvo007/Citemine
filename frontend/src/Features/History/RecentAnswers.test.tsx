import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useRef, useState } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { VirtuosoMockContext } from "react-virtuoso";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RecentAnswers } from "./RecentAnswers";
import { api } from "@/Lib/Api/Client";
import type * as ApiClient from "@/Lib/Api/Client";
import type { RecentQuery } from "@/Lib/Api/Types";
import { initialQueryRunState, useQueryStore } from "@/Stores/QueryStore";
import { initialDrRunState, useDrStore } from "@/Stores/DrStore";

vi.mock("@/Lib/Api/Client", async (importOriginal) => {
  const original = await importOriginal<typeof ApiClient>();
  return { ...original, api: { ...original.api, listQueries: vi.fn(), listQueryGroups: vi.fn(),
    changeQueryGroup: vi.fn(), assignQueryGroup: vi.fn(), deleteQuery: vi.fn() } };
});
const run = (n: number, groupId: string | null = null): RecentQuery => ({
  id: "q-" + n, title: "Answer " + n, question: "Question " + n, groupId,
  searchMode: "local", libraryId: null, libraryScope: "all", status: "done",
  createdAt: null, completedAt: null, duration: null, isRunning: false, preview: "Evidence preview " + n,
});
const runs = Array.from({ length: 120 }, (_, n) => run(n));
const onError = vi.fn();
function Shell() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} onClick={() => setOpen(true)}>搜索回答</button>
    <RecentAnswers hidden={false} kind="all" retry={0} onError={onError} searchOpen={open}
      onSearchClose={() => setOpen(false)} searchTrigger={trigger} />
    <output data-testid="route">{useLocation().pathname}</output>
  </>;
}
function mount(height = 360, route = "/search") {
  return render(<MemoryRouter initialEntries={[route]}>
    <VirtuosoMockContext.Provider value={{ viewportHeight: height, itemHeight: 36 }}>
      <div style={{ height }}><Shell /></div>
    </VirtuosoMockContext.Provider>
  </MemoryRouter>);
}
async function menu(name = "管理回答：Answer 0") {
  const trigger = await screen.findByRole("button", { name });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.findByRole("menu");
}
beforeEach(() => {
  vi.clearAllMocks();
  useQueryStore.setState(initialQueryRunState);
  useDrStore.setState(initialDrRunState);
  vi.mocked(api.listQueries).mockImplementation(async ({ limit, beforeId }) => {
    const offset = beforeId == null ? 0 : runs.findIndex((row) => row.id === beforeId) + 1;
    return runs.slice(offset, offset + limit);
  });
  vi.mocked(api.listQueryGroups).mockResolvedValue([{ id: "g1", name: "BNCT" }]);
  vi.mocked(api.changeQueryGroup).mockResolvedValue(null);
  vi.mocked(api.assignQueryGroup).mockResolvedValue(undefined);
  vi.mocked(api.deleteQuery).mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("keeps history virtual and leaves collapsed groups unloaded", async () => {
  mount();
  await screen.findByText("Answer 0");
  expect(screen.getAllByRole("link").length).toBeLessThan(30);
  expect(screen.queryByText("Answer 49")).not.toBeInTheDocument();
  expect(api.listQueries).toHaveBeenCalledWith({ limit: 51, groupId: "ungrouped" }, expect.any(AbortSignal));
  expect(vi.mocked(api.listQueries).mock.calls.some(([params]) => params.groupId === "g1")).toBe(false);
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
});

it("opens a dropdown first, then a searchable group picker, and restores focus on cancel", async () => {
  vi.mocked(api.listQueries).mockResolvedValue([run(0)]);
  mount();
  const dropdown = await menu();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(within(dropdown).getByRole("menuitem", { name: "添加到分组…" }));
  const dialog = await screen.findByRole("dialog", { name: "选择分组" });
  expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
  expect(within(dialog).queryByRole("button", { name: "删除回答" })).not.toBeInTheDocument();
  expect(within(dialog).getByRole("button", { name: "保存" })).toBeDisabled();
  fireEvent.change(within(dialog).getByRole("textbox", { name: "搜索分组" }), { target: { value: "bNc" } });
  fireEvent.click(await within(dialog).findByRole("button", { name: "BNCT" }));
  expect(within(dialog).getByRole("button", { name: "保存" })).toBeEnabled();
  fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await waitFor(() => expect(screen.getByRole("button", { name: "管理回答：Answer 0" })).toHaveFocus());
});

it("moves an answer through the picker and exposes remove-from-group in its menu", async () => {
  let grouped = false;
  vi.mocked(api.listQueries).mockImplementation(async ({ groupId }) =>
    groupId === "g1" ? (grouped ? [run(0, "g1")] : []) : grouped ? [] : [run(0)]);
  vi.mocked(api.assignQueryGroup).mockImplementation(async (_id, group) => { grouped = group != null; });
  mount();
  fireEvent.click(within(await menu()).getByRole("menuitem", { name: "添加到分组…" }));
  fireEvent.click(await screen.findByRole("button", { name: "BNCT" }));
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(api.assignQueryGroup).toHaveBeenCalledWith("q-0", "g1"));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  fireEvent.click(within(await menu()).getByRole("menuitem", { name: "移出分组…" }));
  const dialog = await screen.findByRole("dialog", { name: "移出分组…" });
  expect(within(dialog).getByRole("button", { name: "未分组" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));
  await waitFor(() => expect(api.assignQueryGroup).toHaveBeenCalledWith("q-0", null));
});

it("cancels a collapsed group's pending older page", async () => {
  let resolveOlder!: (rows: RecentQuery[]) => void;
  vi.mocked(api.listQueries).mockImplementation(async ({ groupId, beforeId }) => {
    if (groupId !== "g1") return [run(900)];
    if (beforeId != null) return new Promise((resolve) => { resolveOlder = resolve; });
    return runs.slice(0, 51).map((row) => ({ ...row, groupId: "g1" }));
  });
  mount(5000);
  fireEvent.click(await screen.findByRole("button", { name: "展开分组：BNCT" }));
  await screen.findByText("Answer 49");
  fireEvent.click(screen.getByRole("button", { name: "展开显示" }));
  const pending = vi.mocked(api.listQueries).mock.calls.at(-1)?.[1];
  fireEvent.click(screen.getByRole("button", { name: "收起分组：BNCT" }));
  await waitFor(() => expect(pending?.aborted).toBe(true));
  await act(async () => { resolveOlder([run(999, "g1")]); });
  expect(screen.queryByText("Answer 999")).not.toBeInTheDocument();
  expect(screen.getByText("Answer 900")).toBeInTheDocument();
});

it("loads search only when opened, debounces it and rejects an aborted late result", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let resolveOld!: (rows: RecentQuery[]) => void;
  vi.mocked(api.listQueries).mockImplementation(async ({ search }) => search === "old"
    ? new Promise((resolve) => { resolveOld = resolve; }) : [run(search === "new" ? 999 : 0)]);
  mount();
  await screen.findByText("Answer 0");
  expect(vi.mocked(api.listQueries).mock.calls.some(([params]) => params.preview === true)).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "搜索回答" }));
  const dialog = await screen.findByRole("dialog", { name: "搜索回答" });
  const input = within(dialog).getByRole("combobox", { name: "搜索回答" });
  await waitFor(() => expect(input).toHaveFocus());
  const baseline = vi.mocked(api.listQueries).mock.calls.length;
  fireEvent.change(input, { target: { value: "o" } });
  fireEvent.change(input, { target: { value: "old" } });
  expect(api.listQueries).toHaveBeenCalledTimes(baseline);
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  const oldSignal = vi.mocked(api.listQueries).mock.calls.at(-1)?.[1];
  fireEvent.change(input, { target: { value: "new" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  await within(dialog).findByText("Answer 999");
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => { resolveOld([run(888)]); });
  expect(within(dialog).queryByText("Answer 888")).not.toBeInTheDocument();
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(screen.getByTestId("route")).toHaveTextContent("/search/q-999"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("keeps IME Enter from opening a search result", async () => {
  vi.mocked(api.listQueries).mockResolvedValue([run(1)]);
  mount();
  fireEvent.click(screen.getByRole("button", { name: "搜索回答" }));
  const input = await screen.findByRole("combobox", { name: "搜索回答" });
  await screen.findByRole("option");
  fireEvent.compositionStart(input);
  fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
  expect(screen.getByTestId("route")).toHaveTextContent("/search");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  fireEvent.compositionEnd(input);
  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "搜索回答" })).toHaveFocus());
});

it("deletes through its own menu item and confirmation, preserving the stated paper boundary", async () => {
  vi.mocked(api.listQueries).mockResolvedValue([run(1)]);
  mount(360, "/search/q-1");
  fireEvent.click(within(await menu("管理回答：Answer 1")).getByRole("menuitem", { name: "删除回答" }));
  const dialog = await screen.findByRole("dialog", { name: "删除回答" });
  expect(within(dialog).getByText(/相关论文、PDF 和论文库归属会保留/)).toBeInTheDocument();
  vi.mocked(api.listQueries).mockResolvedValue([]);
  fireEvent.click(within(dialog).getByRole("button", { name: "删除回答" }));
  await waitFor(() => expect(api.deleteQuery).toHaveBeenCalledWith("q-1"));
  await waitFor(() => expect(screen.getByTestId("route")).toHaveTextContent("/search"));
});

it("manages a group from its dropdown", async () => {
  mount();
  const trigger = await screen.findByRole("button", { name: "分组操作：BNCT" });
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "重命名分组" }));
  fireEvent.change(screen.getByRole("textbox", { name: "分组名称" }), { target: { value: "Updated" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(api.changeQueryGroup).toHaveBeenCalledWith({ action: "rename", id: "g1", name: "Updated" }));
});
