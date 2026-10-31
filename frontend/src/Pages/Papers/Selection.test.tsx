import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setLanguage } from "@/Lib/I18n";
import type { PaperMetadata } from "@/Lib/Api/Types";
import { PaperRow } from "./List";
import { SelectionBar, SelectionToggle, usePaperSelection } from "./Selection";

afterEach(cleanup);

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

function List({ onOpen, onExport }: { onOpen: (id: string) => void; onExport: (ids: string[]) => void }) {
  const selection = usePaperSelection();
  return (
    <>
      <SelectionToggle selection={selection} />
      <SelectionBar selection={selection} loaded={papers} onExport={onExport} />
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
    </>
  );
}

it("picks papers in the list instead of opening them, and writes the picked ones to Zotero", () => {
  setLanguage("zh");
  const onOpen = vi.fn();
  const onExport = vi.fn();
  render(<List onOpen={onOpen} onExport={onExport} />);

  fireEvent.click(screen.getByText("Paper p1"));
  expect(onOpen).toHaveBeenCalledWith("p1");
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "选择论文" }));
  expect(screen.getAllByRole("checkbox")).toHaveLength(3);
  expect(screen.getByRole("button", { name: "写入 Zotero…" })).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: /Paper p2/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Paper p3/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Paper p3/ }));
  expect(screen.getByRole("checkbox", { name: /Paper p2/ })).toBeChecked();
  expect(screen.getByText("已选 1 篇")).toBeInTheDocument();
  expect(onOpen).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "全选已加载" }));
  expect(screen.getByText("已选 3 篇")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "写入 Zotero…" }));
  expect(onExport).toHaveBeenCalledWith(["p2", "p1", "p3"]);

  fireEvent.click(screen.getByRole("button", { name: "完成" }));
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
});
