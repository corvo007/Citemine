import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "@/Lib/Api/Client";
import { setLanguage } from "@/Lib/I18n";
import { reconnectZoteroTask, streamZoteroTask } from "@/Lib/Sse/Stream";
import type * as Stream from "@/Lib/Sse/Stream";
import { controlStream } from "@/Test/Streams";
import { ZOTERO_EXPORT_TASK_KEY } from "@/Features/Zotero/ExportDialog";
import { CitationExportMenu } from "./CitationExportMenu";
import { saveFile } from "./Download";
import type * as Download from "./Download";

vi.mock("@/Lib/Sse/Stream", async (importOriginal) => ({
  ...(await importOriginal<typeof Stream>()),
  streamZoteroTask: vi.fn(),
  reconnectZoteroTask: vi.fn(),
}));

vi.mock("./Download", async (importOriginal) => ({ ...(await importOriginal<typeof Download>()), saveFile: vi.fn() }));

function renderMenu(collect: () => { paperIds: string[]; skipped: number }) {
  return render(
    <MemoryRouter>
      <CitationExportMenu name="Semaglutide" collect={collect} />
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

it("writes the papers the menu would export into a chosen Zotero collection and reports the counts", async () => {
  vi.spyOn(api, "zoteroStatus").mockResolvedValue({
    available: true,
    error: null,
    bridgeAvailable: true,
    bridgeError: null,
  });
  const stream = controlStream(vi.mocked(streamZoteroTask));
  const collect = vi.fn(() => ({ paperIds: ["w1", "w2"], skipped: 1 }));
  renderMenu(collect);

  fireEvent.click(screen.getByRole("button", { name: /写入 Zotero…/ }));
  expect(collect).toHaveBeenCalledTimes(1);
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText(/将 2 篇论文写入 Zotero。/)).toHaveTextContent(
    "另有 1 条临床试验、药品说明书等非文献记录，已跳过。",
  );
  expect(await within(dialog).findByText("Debug Bridge 可用")).toBeInTheDocument();
  const collection = within(dialog).getByLabelText("Zotero 集合");
  expect(collection).toHaveValue("");
  await within(dialog).findByRole("option", { name: /处方优化/ });
  fireEvent.change(collection, { target: { value: "COLB" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "开始写入" }));

  expect(streamZoteroTask).toHaveBeenCalledWith(
    { action: "export", workIds: ["w1", "w2"], collectionKey: "COLB" },
    expect.anything(),
  );
  stream.emit(
    { type: "status", data: { step: "init", taskId: "zotero-export-1" } },
    {
      type: "progress",
      data: { level: "paper", workId: "w1", code: "zotero_exported", message: "Created", paperTitle: "Paper 1" },
    },
  );
  expect(within(dialog).getByText("正在写入 Zotero…")).toBeInTheDocument();
  expect(within(dialog).getByTitle("Paper 1: 已在 Zotero 新建条目")).toHaveTextContent("已在 Zotero 新建条目Paper 1");
  stream.emit(
    {
      type: "zotero_result",
      data: { exported: 1, matched: 1, metadataOnly: 1, skipped: 0, failed: 0, total: 2 },
    },
    { type: "done", data: {} },
  );
  stream.finish();

  expect(await within(dialog).findByText("写入完成")).toBeInTheDocument();
  expect(within(dialog).getByText("新建条目 1 条")).toBeInTheDocument();
  expect(within(dialog).getByText("关联已有条目 1 条")).toBeInTheDocument();
  expect(within(dialog).getByText("其中 1 条无本地 PDF，仅写入元数据与链接。")).toBeInTheDocument();
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  // A finished write has been seen once closed: the next one starts from the form.
  fireEvent.click(screen.getByRole("button", { name: /写入 Zotero…/ }));
  expect(await screen.findByRole("button", { name: "开始写入" })).toBeInTheDocument();
});

it("follows a write started before the page was reloaded, instead of offering to start another", async () => {
  vi.spyOn(api, "zoteroStatus").mockResolvedValue({
    available: true,
    error: null,
    bridgeAvailable: true,
    bridgeError: null,
  });
  localStorage.setItem(ZOTERO_EXPORT_TASK_KEY, "zotero-export-7");
  const stream = controlStream(vi.mocked(reconnectZoteroTask));
  renderMenu(() => ({ paperIds: ["w1", "w2"], skipped: 0 }));

  expect(reconnectZoteroTask).toHaveBeenCalledWith("zotero-export-7", expect.anything());
  stream.emit(
    { type: "status", data: { step: "export", taskId: "zotero-export-7", replay: true } },
    {
      type: "progress",
      data: { level: "paper", workId: "w1", code: "zotero_exported", message: "Created", paperTitle: "Paper 1" },
    },
  );
  fireEvent.click(screen.getByRole("button", { name: /写入 Zotero…/ }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("正在写入 Zotero…")).toBeInTheDocument();
  expect(within(dialog).queryByRole("button", { name: "开始写入" })).not.toBeInTheDocument();

  stream.emit(
    {
      type: "zotero_result",
      data: { exported: 2, matched: 0, metadataOnly: 0, skipped: 0, failed: 0, total: 2 },
    },
    { type: "done", data: {} },
  );
  stream.finish();
  expect(await within(dialog).findByText("写入完成")).toBeInTheDocument();
  expect(localStorage.getItem(ZOTERO_EXPORT_TASK_KEY)).toBeNull();
});

it("says what writing needs when the Debug Bridge has no token, and links to Settings → Zotero", async () => {
  vi.spyOn(api, "zoteroStatus").mockResolvedValue({
    available: true,
    error: null,
    bridgeAvailable: null,
    bridgeError: null,
  });
  renderMenu(() => ({ paperIds: ["w1"], skipped: 0 }));

  fireEvent.click(screen.getByRole("button", { name: /写入 Zotero…/ }));
  const dialog = await screen.findByRole("dialog");
  expect(await within(dialog).findByText("未填写 Debug Bridge token")).toBeInTheDocument();
  expect(within(dialog).getByRole("link", { name: "设置 → Zotero" })).toHaveAttribute(
    "href",
    "/settings?section=zotero",
  );
  expect(within(dialog).getByRole("button", { name: "开始写入" })).toBeDisabled();
  expect(streamZoteroTask).not.toHaveBeenCalled();
});

it("downloads the cited papers and says which it left out: other sources, and papers nothing identifies", async () => {
  const exportCitations = vi
    .spyOn(api, "exportCitations")
    .mockResolvedValue({ content: "TY  - JOUR\r\nER  - \r\n", count: 1, missing: [], untitled: ["w2"] });
  renderMenu(() => ({ paperIds: ["w1", "w2"], skipped: 1 }));

  fireEvent.click(screen.getByRole("button", { name: /RIS/ }));

  expect(exportCitations).toHaveBeenCalledWith({ paperIds: ["w1", "w2"], format: "ris" });
  await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
  expect(
    await screen.findByText(
      "已跳过 1 条非论文来源（临床试验、药品说明书、数据库记录） 1 篇论文缺少标题、DOI 或 PMID，已跳过",
    ),
  ).toBeInTheDocument();
});

it("opens nothing when the answer cites no papers", () => {
  const status = vi.spyOn(api, "zoteroStatus");
  renderMenu(() => ({ paperIds: [], skipped: 2 }));
  fireEvent.click(screen.getByRole("button", { name: /写入 Zotero…/ }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByText("无可导出的引用论文")).toBeInTheDocument();
  expect(status).not.toHaveBeenCalled();
});
