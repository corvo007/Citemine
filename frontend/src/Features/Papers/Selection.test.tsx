import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "@/Lib/Api/Client";
import { setLanguage } from "@/Lib/I18n";
import type { PaperMetadata } from "@/Lib/Api/Types";
import { saveFile } from "@/Features/Export/Download";
import type * as Download from "@/Features/Export/Download";
import { PaperRow } from "@/Pages/Papers/List";
import { SelectionBar, SelectionToggle, usePaperSelection } from "./Selection";

vi.mock("@/Features/Export/Download", async (importOriginal) => ({
  ...(await importOriginal<typeof Download>()),
  saveFile: vi.fn(),
}));

const exported = () => vi.mocked(api.exportCitations).mock.calls.map(([body]) => body.paperIds);

beforeEach(() => {
  vi.spyOn(api, "exportCitations").mockResolvedValue({ content: "", count: 0, missing: [], untitled: [] });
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

function List({
  onOpen,
  onAddToLibrary = () => {},
  list = "all",
}: {
  onOpen: (id: string) => void;
  onAddToLibrary?: (picked: readonly { paperId: string }[]) => void;
  list?: string;
}) {
  const selection = usePaperSelection(list);
  return (
    <MemoryRouter>
      <SelectionToggle selection={selection} />
      <SelectionBar
        selection={selection}
        listed={papers.map((paper) => paper.paperId)}
        selectAllLabel="全选已加载"
        listName="All papers"
        onAddToLibrary={() => onAddToLibrary(papers.filter((paper) => selection.ids.has(paper.paperId)))}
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
  const onAddToLibrary = vi.fn((picked: readonly { paperId: string }[]) => picked.map((paper) => paper.paperId));
  render(<List onOpen={onOpen} onAddToLibrary={onAddToLibrary} />);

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
  expect(onAddToLibrary).toHaveReturnedWith(["p1", "p2", "p3"]);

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
