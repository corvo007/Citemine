import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "@/Lib/Api/Client";
import { setLanguage } from "@/Lib/I18n";
import type { PaperMetadata } from "@/Lib/Api/Types";
import { saveFile } from "@/Features/Export/Download";
import type * as Download from "@/Features/Export/Download";
import { PaperRow } from "@/Pages/Papers/List";
import { useLibraryStore } from "@/Stores/LibraryStore";
import { SelectionBar, SelectionToggle, usePaperSelection } from "./Selection";

vi.mock("@/Features/Export/Download", async (importOriginal) => ({
  ...(await importOriginal<typeof Download>()),
  saveFile: vi.fn(),
}));

const exported = () => vi.mocked(api.exportCitations).mock.calls.map(([body]) => body.paperIds);

beforeEach(() => {
  vi.spyOn(api, "exportCitations").mockResolvedValue({ content: "", count: 0, missing: [], untitled: [] });
  vi.spyOn(api, "listLibraries").mockResolvedValue({ libraries: [] });
  useLibraryStore.setState({
    libraries: [
      {
        id: "lib-bnct",
        displayName: "BNCT",
        description: null,
        origin: "user",
        createdAt: null,
        lastAccessedAt: null,
        zoteroSyncVersion: null,
        zoteroServerId: null,
        zoteroCollectionKey: null,
        zoteroSyncedAt: null,
        paperCount: 1,
      },
    ],
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const papers = ["p1", "p2", "p3"].map(
  (paperId): PaperMetadata => ({
    paperId,
    title: `Paper ${paperId}`,
    authors: [],
    journal: "J",
    year: 2024,
    doi: null,
    impactFactor: null,
    quartile: null,
    citationCount: null,
    abstract: null,
    fullTextAvailable: true,
    fulltextSource: null,
    hasLocalPdf: true,
    isRetracted: false,
    paperType: null,
    volume: null,
    issue: null,
    pages: null,
  }),
);

function List({ onOpen, onAdded, list = "all" }: { onOpen: (id: string) => void; onAdded?: () => void; list?: string }) {
  const selection = usePaperSelection(list);
  return (
    <MemoryRouter>
      <SelectionToggle selection={selection} />
      <SelectionBar
        selection={selection}
        listed={papers.map((paper) => paper.paperId)}
        selectAllLabel="全选已加载"
        listName="All papers"
        onAdded={onAdded}
      />
      {papers.map((paper) => (
        <PaperRow
          key={paper.paperId}
          paper={paper}
          selected={false}
          onOpen={selection.active ? () => selection.toggle(paper.paperId) : () => onOpen(paper.paperId)}
          checked={selection.active ? selection.ids.has(paper.paperId) : undefined}
          libraryNames={new Map()}
        />
      ))}
    </MemoryRouter>
  );
}

it("picks papers in the list instead of opening them, and exports or adds the picked ones", async () => {
  setLanguage("zh");
  const onOpen = vi.fn();
  const onAdded = vi.fn();
  // The library already holds p3: the backend says so, the page does not need to know.
  const tag = vi
    .spyOn(api, "addPaperToLibrary")
    .mockImplementation((paperId, libraryId) => Promise.resolve({ tagged: paperId, libraryId, added: paperId !== "p3" }));
  render(<List onOpen={onOpen} onAdded={onAdded} />);

  fireEvent.click(screen.getByText("Paper p1"));
  expect(onOpen).toHaveBeenCalledWith("p1");
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "选择论文" }));
  expect(screen.getAllByRole("checkbox")).toHaveLength(3);
  expect(screen.getByText("导出参考文献").closest("summary")).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(screen.getByRole("checkbox", { name: /Paper p2/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Paper p3/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Paper p3/ }));
  expect(screen.getByRole("checkbox", { name: /Paper p2/ })).toBeChecked();
  expect(screen.getByText("已选 1 篇")).toBeInTheDocument();
  expect(onOpen).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "全选已加载" }));
  expect(screen.getByText("已选 3 篇")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /RIS/ }));
  expect(exported()).toEqual([["p2", "p1", "p3"]]);
  await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole("button", { name: "加入库…" }));
  const dialog = await screen.findByRole("dialog", { name: "把 3 篇论文加入库" });
  fireEvent.click(within(dialog).getByRole("button", { name: "加入库…" }));
  expect(await within(dialog).findByText("已加入 2 篇")).toBeInTheDocument();
  expect(within(dialog).getByText("1 篇已在这个库里")).toBeInTheDocument();
  expect(tag.mock.calls).toEqual([
    ["p2", "lib-bnct"],
    ["p1", "lib-bnct"],
    ["p3", "lib-bnct"],
  ]);
  expect(onAdded).toHaveBeenCalledTimes(1);
  fireEvent.click(within(dialog).getByText("关闭", { selector: "button" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  fireEvent.click(screen.getByRole("button", { name: "完成" }));
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
});

it("drops the picked papers when the list changes, so hidden papers are never exported", () => {
  setLanguage("zh");
  const { rerender } = render(<List onOpen={vi.fn()} list="all" />);
  fireEvent.click(screen.getByRole("button", { name: "选择论文" }));
  fireEvent.click(screen.getByRole("button", { name: "全选已加载" }));
  expect(screen.getByText("已选 3 篇")).toBeInTheDocument();

  // Another library (or search, or full-text filter): still picking, nothing picked
  rerender(<List onOpen={vi.fn()} list="lib-small" />);
  expect(screen.getByText("已选 0 篇")).toBeInTheDocument();
  expect(screen.getByText("导出参考文献").closest("summary")).toHaveAttribute("aria-disabled", "true");
  expect(screen.getByRole("checkbox", { name: /Paper p1/ })).not.toBeChecked();

  // Back to the first list: what was picked there is gone, not brought back
  rerender(<List onOpen={vi.fn()} list="all" />);
  expect(screen.getByText("已选 0 篇")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: /Paper p3/ }));
  fireEvent.click(screen.getByRole("button", { name: /BibTeX/ }));
  expect(exported()).toEqual([["p3"]]);
});
