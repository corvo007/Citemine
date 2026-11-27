import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, ApiError } from "@/Lib/Api/Client";
import { setLanguage } from "@/Lib/I18n";
import { reconnectZoteroTask, streamZoteroTask } from "@/Lib/Sse/Stream";
import type * as Stream from "@/Lib/Sse/Stream";
import { controlStream } from "@/Test/Streams";
import type { LibrarySummary } from "@/Lib/Api/Types";
import { ZOTERO_TASK_KEY, ZoteroPanel } from "./ZoteroPanel";

vi.mock("@/Lib/Sse/Stream", async (importOriginal) => ({
  ...(await importOriginal<typeof Stream>()),
  streamZoteroTask: vi.fn(),
  reconnectZoteroTask: vi.fn(),
}));

const bnct: LibrarySummary = {
  id: "lib-a",
  displayName: "BNCT",
  description: null,
  origin: "user",
  createdAt: null,
  lastAccessedAt: "2026-10-31 01:00:00",
  zoteroSyncVersion: 3607,
  zoteroServerId: "srv-1",
  zoteroCollectionKey: "COLA",
  zoteroSyncedAt: "2026-10-30T08:00:00.000Z",
  paperCount: 3,
};
const neverSynced: LibrarySummary = {
  id: "lib-b",
  displayName: "掩味",
  description: null,
  origin: "user",
  createdAt: null,
  lastAccessedAt: "2026-10-30 01:00:00",
  zoteroSyncVersion: null,
  zoteroServerId: null,
  zoteroCollectionKey: null,
  zoteroSyncedAt: null,
  paperCount: 0,
};
const libraries: LibrarySummary[] = [bnct, neverSynced];

function renderPanel(onSettled = vi.fn(), libraryFilter: string | null = null, list = libraries) {
  return render(
    <MemoryRouter>
      <ZoteroPanel libraries={list} libraryFilter={libraryFilter} onSettled={onSettled} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  setLanguage("zh");
  localStorage.clear();
  vi.mocked(streamZoteroTask).mockReset();
  vi.mocked(reconnectZoteroTask).mockReset();
  vi.spyOn(api, "zoteroCollections").mockResolvedValue([
    { key: "COLA", name: "领域核心", parentKey: false, itemCount: 6 },
    { key: "COLB", name: "处方优化", parentKey: "COLA", itemCount: 2 },
  ]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("imports a chosen collection into a chosen library, shows its progress, stops it and summarizes", async () => {
  vi.spyOn(api, "zoteroStatus").mockResolvedValue({
    available: true,
    error: null,
    bridgeAvailable: true,
    bridgeError: null,
  });
  const cancel = vi.spyOn(api, "cancelZoteroTask").mockResolvedValue(undefined);
  const stream = controlStream(vi.mocked(streamZoteroTask));
  const onSettled = vi.fn();
  renderPanel(onSettled);

  expect(await screen.findByText("Zotero 已连接")).toBeInTheDocument();
  expect(screen.getByText("Debug Bridge 可用")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "从 Zotero 导入" }));
  const dialog = await screen.findByRole("dialog");
  const start = within(dialog).getByRole("button", { name: "开始导入" });
  // No collection is chosen for the user: the whole library is an explicit choice, not a default.
  expect(start).toBeDisabled();
  expect(await within(dialog).findByRole("option", { name: /处方优化 · 2/ })).toBeInTheDocument();
  fireEvent.change(within(dialog).getByLabelText("Zotero 集合"), { target: { value: "COLB" } });
  fireEvent.change(within(dialog).getByLabelText("导入到"), { target: { value: "lib-b" } });
  fireEvent.click(start);

  expect(streamZoteroTask).toHaveBeenCalledWith(
    { action: "import", libraryId: "lib-b", collectionKey: "COLB" },
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.getByRole("button", { name: "从 Zotero 导入" })).toBeDisabled();

  stream.emit(
    { type: "status", data: { step: "init", taskId: "zotero-import-1" } },
    { type: "status", data: { step: "import", taskId: "zotero-import-1" } },
    {
      type: "progress",
      data: { level: "stage", code: "zotero_items", message: "6 papers", metrics: { total: 6, pending: 5 } },
    },
    {
      type: "progress",
      data: {
        level: "paper",
        workId: "ZKEY0001",
        code: "zotero_no_pdf",
        message: "No PDF",
        paperTitle: "Paper without PDF",
      },
    },
  );
  expect(screen.getByText("正在从 Zotero 导入…")).toBeInTheDocument();
  expect(screen.getByText("Zotero 中有 6 条文献，5 条待导入")).toBeInTheDocument();
  expect(screen.getByTitle("Paper without PDF: 无 PDF 附件，已跳过")).toHaveTextContent(
    "无 PDF 附件，已跳过Paper without PDF",
  );
  expect(localStorage.getItem(ZOTERO_TASK_KEY)).toBe("zotero-import-1");

  fireEvent.click(screen.getByRole("button", { name: "停止" }));
  expect(cancel).toHaveBeenCalledWith("zotero-import-1");
  expect(screen.getByRole("button", { name: "正在停止…" })).toBeDisabled();

  // What the task did before it stopped still arrives, then its end.
  stream.emit(
    {
      type: "zotero_result",
      data: { imported: 2, alreadyPresent: 1, noPdf: 1, failed: 1, total: 5, otherTypes: 1 },
    },
    { type: "done", data: {} },
  );
  stream.finish();
  expect(await screen.findByText("已停止。停止前的结果：")).toBeInTheDocument();
  for (const text of ["导入 2 篇", "已存在 1 篇", "无 PDF 跳过 1 篇", "失败 1 篇"]) {
    expect(screen.getByText(text)).toBeInTheDocument();
  }
  expect(screen.getByText("另有 1 条非论文条目（专利、网页、笔记等）未导入。")).toBeInTheDocument();
  expect(onSettled).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem(ZOTERO_TASK_KEY)).toBeNull();
  expect(screen.getByRole("button", { name: "从 Zotero 导入" })).toBeEnabled();
});

it("follows a task again after the page was left, and forgets one the backend no longer knows", async () => {
  vi.spyOn(api, "zoteroStatus").mockResolvedValue({
    available: true,
    error: null,
    bridgeAvailable: true,
    bridgeError: null,
  });
  localStorage.setItem(ZOTERO_TASK_KEY, "zotero-sync-9");
  const stream = controlStream(vi.mocked(reconnectZoteroTask));
  const view = renderPanel();

  expect(reconnectZoteroTask).toHaveBeenCalledWith("zotero-sync-9", expect.anything());
  expect(screen.getByText("正在恢复 Zotero 任务进度…")).toBeInTheDocument();
  stream.emit(
    { type: "status", data: { step: "sync", taskId: "zotero-sync-9", replay: true } },
    {
      type: "zotero_result",
      data: { imported: 0, updated: 4, alreadyPresent: 0, noPdf: 0, failed: 0, total: 4, otherTypes: 0, replay: true },
    },
    { type: "done", data: {} },
  );
  stream.finish();
  expect(await screen.findByText("同步完成")).toBeInTheDocument();
  expect(screen.getByText("更新元数据 4 篇")).toBeInTheDocument();
  expect(localStorage.getItem(ZOTERO_TASK_KEY)).toBeNull();
  view.unmount();

  localStorage.setItem(ZOTERO_TASK_KEY, "zotero-import-old");
  vi.mocked(reconnectZoteroTask).mockRejectedValueOnce(new ApiError(404, { error: "Task not found" }));
  renderPanel();
  await waitFor(() => expect(localStorage.getItem(ZOTERO_TASK_KEY)).toBeNull());
  expect(screen.queryByText("正在恢复 Zotero 任务进度…")).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("keeps following a task whose stream dropped, as a reload drops it, instead of forgetting it", async () => {
  vi.spyOn(api, "zoteroStatus").mockResolvedValue({
    available: true,
    error: null,
    bridgeAvailable: true,
    bridgeError: null,
  });
  vi.mocked(streamZoteroTask).mockImplementation(async (_request, handlers) => {
    handlers.onEvent({ type: "status", data: { step: "import", taskId: "zotero-import-7" } });
    await Promise.resolve();
    throw new ApiError(0, null);
  });
  const view = renderPanel();

  fireEvent.click(await screen.findByRole("button", { name: "从 Zotero 导入" }));
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(within(dialog).getByLabelText("Zotero 集合")).not.toBeDisabled());
  fireEvent.change(within(dialog).getByLabelText("Zotero 集合"), { target: { value: "COLA" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "开始导入" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Zotero 任务失败");
  expect(localStorage.getItem(ZOTERO_TASK_KEY)).toBe("zotero-import-7");
  view.unmount();

  vi.mocked(reconnectZoteroTask).mockRejectedValueOnce(new ApiError(0, null));
  renderPanel();
  expect(reconnectZoteroTask).toHaveBeenCalledWith("zotero-import-7", expect.anything());
  expect(await screen.findByRole("alert")).toHaveTextContent("Zotero 任务失败");
  expect(localStorage.getItem(ZOTERO_TASK_KEY)).toBe("zotero-import-7");
});

it("shows where a library's sync stands and warns when it would follow another collection", async () => {
  vi.spyOn(api, "zoteroStatus").mockResolvedValue({
    available: true,
    error: null,
    bridgeAvailable: true,
    bridgeError: null,
  });
  controlStream(vi.mocked(streamZoteroTask));
  renderPanel(vi.fn(), "lib-a");

  fireEvent.click(await screen.findByRole("button", { name: "同步" }));
  const dialog = await screen.findByRole("dialog");
  const state = within(dialog).getByTestId("zotero-sync-state");
  await waitFor(() => expect(state).toHaveTextContent(/上次同步：.+，集合：领域核心/));
  const collection = within(dialog).getByLabelText("Zotero 集合");
  expect(collection).toHaveValue("COLA");
  expect(state).not.toHaveTextContent("所选集合与上次同步不一致");

  fireEvent.change(collection, { target: { value: "COLB" } });
  expect(state).toHaveTextContent("所选集合与上次同步不一致，本次将执行全量比对。");

  // A collection the user picked stays when the library changes, to a never-synced one or back to one
  // whose cursor follows another collection (which the sync state then points out).
  const libraryPicker = within(dialog).getByLabelText("同步的库");
  fireEvent.change(libraryPicker, { target: { value: "lib-b" } });
  expect(within(dialog).getByTestId("zotero-sync-state")).toHaveTextContent("该论文库尚未与 Zotero 同步。");
  expect(collection).toHaveValue("COLB");
  fireEvent.change(libraryPicker, { target: { value: "lib-a" } });
  expect(collection).toHaveValue("COLB");
  expect(within(dialog).getByTestId("zotero-sync-state")).toHaveTextContent("所选集合与上次同步不一致");
  fireEvent.change(libraryPicker, { target: { value: "lib-b" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "开始同步" }));
  expect(streamZoteroTask).toHaveBeenCalledWith(
    { action: "sync", libraryId: "lib-b", collectionKey: "COLB" },
    expect.anything(),
  );
});

it("offers each library's own collection until the user picks one", async () => {
  vi.spyOn(api, "zoteroStatus").mockResolvedValue({
    available: true,
    error: null,
    bridgeAvailable: true,
    bridgeError: null,
  });
  renderPanel(vi.fn(), "lib-a");

  fireEvent.click(await screen.findByRole("button", { name: "同步" }));
  const dialog = await screen.findByRole("dialog");
  const collection = within(dialog).getByLabelText("Zotero 集合");
  await waitFor(() => expect(collection).toHaveValue("COLA"));

  // lib-a's collection is only its default: a never-synced library has none, so the user chooses
  fireEvent.change(within(dialog).getByLabelText("同步的库"), { target: { value: "lib-b" } });
  expect(collection).toHaveValue("__unchosen__");
  expect(within(dialog).getByRole("button", { name: "开始同步" })).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText("同步的库"), { target: { value: "lib-a" } });
  expect(collection).toHaveValue("COLA");
});

it("makes the user choose when a library's cursor does not say which collection it followed", async () => {
  vi.spyOn(api, "zoteroStatus").mockResolvedValue({
    available: true,
    error: null,
    bridgeAvailable: true,
    bridgeError: null,
  });
  // Recorded before cursors named their collection: a version, but no collection and no sync time
  const legacy: LibrarySummary = { ...neverSynced, id: "lib-old", displayName: "zotero-test", zoteroSyncVersion: 3607 };
  renderPanel(vi.fn(), "lib-old", [...libraries, legacy]);

  fireEvent.click(await screen.findByRole("button", { name: "同步" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByTestId("zotero-sync-state")).toHaveTextContent("缺少同步时间与集合信息");
  const collection = within(dialog).getByLabelText("Zotero 集合");
  await within(dialog).findByRole("option", { name: /处方优化 · 2/ });
  expect(collection).toHaveValue("__unchosen__");
  const start = within(dialog).getByRole("button", { name: "开始同步" });
  expect(start).toBeDisabled();
  // The whole library stays a choice, made by the user
  fireEvent.change(collection, { target: { value: "" } });
  expect(start).toBeEnabled();
});

it("shows a followed collection that is gone from Zotero as gone, and syncs only one the user picks", async () => {
  vi.spyOn(api, "zoteroStatus").mockResolvedValue({
    available: true,
    error: null,
    bridgeAvailable: true,
    bridgeError: null,
  });
  controlStream(vi.mocked(streamZoteroTask));
  const trashed: LibrarySummary = { ...bnct, id: "lib-t", displayName: "回收站测试", zoteroCollectionKey: "TRASHED1" };
  renderPanel(vi.fn(), "lib-t", [...libraries, trashed]);

  fireEvent.click(await screen.findByRole("button", { name: "同步" }));
  const dialog = await screen.findByRole("dialog");
  expect(
    await within(dialog).findByText("该集合已不存在于 Zotero 中（可能已被删除或移入回收站），请重新选择。"),
  ).toBeInTheDocument();
  const collection = within(dialog).getByLabelText<HTMLSelectElement>("Zotero 集合");
  expect(collection).toHaveValue("TRASHED1");
  expect(collection.selectedOptions[0]).toHaveTextContent("已删除或不可见的集合 TRASHED1");
  const start = within(dialog).getByRole("button", { name: "开始同步" });
  expect(start).toBeDisabled();

  fireEvent.change(collection, { target: { value: "COLA" } });
  expect(within(dialog).queryByText(/该集合已不存在于 Zotero 中/)).not.toBeInTheDocument();
  fireEvent.click(start);
  expect(streamZoteroTask).toHaveBeenCalledWith(
    { action: "sync", libraryId: "lib-t", collectionKey: "COLA" },
    expect.anything(),
  );
});

it("says when Zotero or the Debug Bridge is not available, with what to do and a link to Settings → Zotero", async () => {
  const status = vi.spyOn(api, "zoteroStatus").mockResolvedValue({
    available: false,
    error: "No answer from Zotero at http://localhost:23119: connection refused",
    bridgeAvailable: false,
    bridgeError: "Debug Bridge error: connection refused",
  });
  renderPanel();

  expect(await screen.findByText("未连接 Zotero")).toBeInTheDocument();
  expect(screen.getByText("No answer from Zotero at http://localhost:23119: connection refused")).toBeInTheDocument();
  expect(screen.getByText(/允许此计算机上的其他应用程序与 Zotero 通信/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "设置 → Zotero" })).toHaveAttribute("href", "/settings?section=zotero");
  // Without Zotero the bridge cannot answer either: one hint, not two, and no bridge reason.
  expect(screen.queryByText(/debug-bridge 发布/)).not.toBeInTheDocument();
  expect(screen.queryByText("Debug Bridge error: connection refused")).not.toBeInTheDocument();

  status.mockResolvedValue({
    available: true,
    error: null,
    bridgeAvailable: false,
    bridgeError: "Debug Bridge error: 401 Unauthorized — invalid token",
  });
  fireEvent.click(screen.getByRole("button", { name: "重新检查 Zotero" }));
  expect(await screen.findByText("Debug Bridge 不可用")).toBeInTheDocument();
  expect(screen.getByText("Zotero 已连接")).toBeInTheDocument();
  expect(screen.getByText(/Better BibTeX 仓库的 debug-bridge 发布/)).toBeInTheDocument();
  expect(screen.getByText("Debug Bridge error: 401 Unauthorized — invalid token")).toBeInTheDocument();

  status.mockResolvedValue({ available: true, error: null, bridgeAvailable: null, bridgeError: null });
  fireEvent.click(screen.getByRole("button", { name: "重新检查 Zotero" }));
  expect(await screen.findByText("未填写 Debug Bridge token")).toBeInTheDocument();
  expect(screen.getByText(/extensions\.zotero\.debug-bridge\.token 设为随机长字符串/)).toBeInTheDocument();
});
