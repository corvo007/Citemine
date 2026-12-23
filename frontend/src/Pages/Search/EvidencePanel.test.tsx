import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { VirtuosoMockContext } from "react-virtuoso";
import { afterEach, expect, it, vi } from "vitest";
import type { EvidenceRationaleNotice } from "@/Types/EvidenceRationale";
import { api } from "@/Lib/Api/Client";
import { saveFile } from "@/Features/Export/Download";
import type * as Download from "@/Features/Export/Download";
import { citedRecord, type CitedEvidence } from "@/Lib/References";
import type { EvidenceEvent } from "@/Stores/QueryStore";
import { trialRecord } from "@/Test/Records";
import { EvidencePanel } from "./EvidencePanel";

vi.mock("@/Features/Export/Download", async (importOriginal) => ({
  ...(await importOriginal<typeof Download>()),
  saveFile: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function evidence(count: number): EvidenceEvent[] {
  return Array.from({ length: count }, (_, i) => ({
    contextId: `ctx-${i}`,
    rank: i + 1,
    paperId: null,
    summary: `Summary ${i}`,
    score: 1,
    rrfScore: 1,
    rerankScore: null,
    strategy: "local",
    sourceText: `Complete source ${i}`,
    objectType: "chunk",
    pageNum: null,
    docTitle: `Paper ${i}`,
    docAuthors: [],
    docYear: null,
    docJournal: null,
    docDoi: null,
    docQuartile: null,
    sectionKind: null,
    sourceQuality: null,
    citationCount: null,
    fullTextAvailable: i % 2 === 0,
    pdfUrl: null,
    fulltextSource: null,
    externalUrl: null,
    media: [],
  }));
}

it("windows a long evidence list and keeps filtering and the follow-up boundary", async () => {
  const items = evidence(250);
  const props = {
    evidence: items,
    followUpFromRank: 2,
    filter: "all" as const,
    onFilterChange: vi.fn(),
    running: false,
    highlighted: () => false,
    onOpen: vi.fn(),
  };
  const view = (filter: "all" | "fulltext") => (
    <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 200 }}>
      <EvidencePanel {...props} filter={filter} />
    </VirtuosoMockContext.Provider>
  );
  const page = render(view("all"));
  await screen.findByText("Paper 0");
  expect(page.container.querySelectorAll("article").length).toBeLessThan(items.length);
  expect(screen.queryByText("Paper 249")).not.toBeInTheDocument();
  expect(screen.getByText("追问找到的证据")).toBeInTheDocument();
  page.rerender(view("fulltext"));
  await waitFor(() => expect(screen.queryByText("Paper 1")).not.toBeInTheDocument());
  expect(screen.getByText("Paper 0")).toBeInTheDocument();
  expect(screen.getByText("Paper 2")).toBeInTheDocument();
});

it("says above the list why passages carry no explanation, with the way to the model roles when no judge is set", () => {
  const props = {
    evidence: evidence(2),
    followUpFromRank: 2,
    filter: "all" as const,
    onFilterChange: vi.fn(),
    running: false,
    highlighted: () => false,
    onOpen: vi.fn(),
    main: true,
  };
  const view = (rationaleNotice: EvidenceRationaleNotice) => (
    <MemoryRouter>
      <VirtuosoMockContext.Provider value={{ viewportHeight: 1200, itemHeight: 200 }}>
        <EvidencePanel {...props} rationaleNotice={rationaleNotice} />
      </VirtuosoMockContext.Provider>
    </MemoryRouter>
  );
  const page = render(view({ code: "evidence_rationale_unavailable", message: "No judge model configured" }));
  const notice = screen.getByTestId("evidence-rationale-notice");
  expect(notice).toHaveTextContent("「证据判读」角色无可用模型");
  // It sits at the top of the panel, before any card.
  const panel = screen.getByTestId("search-evidence-panel");
  expect(panel.querySelector("[data-testid='evidence-rationale-notice'] ~ div article")).not.toBeNull();
  expect(within(notice).getByRole("link", { name: "前往「模型角色」" })).toHaveAttribute(
    "href",
    "/settings?section=roles",
  );

  page.rerender(
    view({
      code: "evidence_rationale_failed",
      message: "Could not explain 5 of 40",
      count: 5,
      error: "AuthError: bad key",
    }),
  );
  const failed = screen.getByTestId("evidence-rationale-notice");
  expect(failed).toHaveTextContent("5 条证据相关性分析失败：AuthError: bad key");
  expect(within(failed).queryByRole("link")).toBeNull();

  page.rerender(
    view({ code: "evidence_rationale_failed", message: "Could not explain 1 of 67", count: 1, error: null }),
  );
  expect(screen.getByTestId("evidence-rationale-notice")).toHaveTextContent("模型未对 1 条证据返回相关性说明");
});

it("names an aspect nearly every relevant passage gives once above the list, and marks the cards that lack it", () => {
  // "剂量" is on 9 of the 10 relevant passages (the unrelated eleventh does not count); "比值" on 3.
  const items = evidence(11).map((item, i) => ({
    ...item,
    rationale: {
      aspects: [...(i === 9 ? [] : ["剂量"]), ...(i < 3 ? ["比值"] : [])],
      relevance: i === 10 ? ("none" as const) : ("direct" as const),
      quote: i === 10 ? null : `Complete source ${i}`,
      quoteHeader: null,
      explanation: null,
      evidenceTags: [],
    },
  }));
  render(
    <VirtuosoMockContext.Provider value={{ viewportHeight: 3000, itemHeight: 200 }}>
      <EvidencePanel
        evidence={items}
        followUpFromRank={11}
        filter="all"
        onFilterChange={vi.fn()}
        running={false}
        highlighted={() => false}
        onOpen={vi.fn()}
        main
        aspects={["剂量", "比值"]}
      />
    </VirtuosoMockContext.Provider>,
  );
  expect(screen.getByText("绝大多数证据已覆盖「剂量」，卡片仅标注未覆盖项")).toBeInTheDocument();
  const cards = screen.getAllByRole("button", { name: /Paper \d+/u });
  const card = (i: number) => cards.find((element) => element.textContent?.includes(`Paper ${i}`) === true);
  expect(within(card(0) ?? document.body).queryByText("剂量")).toBeNull();
  expect(within(card(0) ?? document.body).getByText("比值")).toBeInTheDocument();
  expect(within(card(9) ?? document.body).getByText("未回答：剂量")).toBeInTheDocument();
  expect(screen.getAllByText(/^未回答：/u)).toHaveLength(1);
});

it("shows a record a follow-up found on its trial card, under the follow-up heading, and opens it", async () => {
  const record = citedRecord(trialRecord(3));
  if (record == null) throw new Error("unreadable record");
  const onOpen = vi.fn();
  const view = (filter: "all" | "fulltext") => (
    <VirtuosoMockContext.Provider value={{ viewportHeight: 1200, itemHeight: 200 }}>
      <EvidencePanel
        evidence={[...evidence(2), record]}
        followUpFromRank={2}
        filter={filter}
        onFilterChange={vi.fn()}
        running={false}
        highlighted={() => false}
        onOpen={onOpen}
      />
    </VirtuosoMockContext.Provider>
  );
  const page = render(view("all"));
  const title = await screen.findByText("Randomized trial of ExampleDrug");
  expect(screen.getByText("追问找到的证据")).toBeInTheDocument();
  const row = page.container.querySelector("#evidence-nct-NCT01234567");
  if (!(row instanceof HTMLElement)) throw new Error("record row missing");
  expect(row).toContainElement(title);
  expect(within(row).getByText("NCT01234567")).toBeInTheDocument();
  expect(title).toHaveAttribute("data-find-key", "nct-NCT01234567/title");
  fireEvent.click(within(row).getByRole("button", { name: /查看原文/u }));
  expect(onOpen).toHaveBeenCalledWith(record);
  // The filters sort paper passages; a record shows under "all" only.
  page.rerender(view("fulltext"));
  await waitFor(() => expect(screen.queryByText("Randomized trial of ExampleDrug")).not.toBeInTheDocument());
});

it("lets only cards that just arrived rise in, so scrolling the virtual list never replays the entry", async () => {
  const items = evidence(6);
  const view = (shown: EvidenceEvent[], filter: "all" | "fulltext" = "all") => (
    <VirtuosoMockContext.Provider value={{ viewportHeight: 1600, itemHeight: 200 }}>
      <EvidencePanel
        evidence={shown}
        followUpFromRank={99}
        filter={filter}
        onFilterChange={vi.fn()}
        running
        highlighted={() => false}
        onOpen={vi.fn()}
      />
    </VirtuosoMockContext.Provider>
  );
  const card = (id: string) => document.getElementById(`evidence-${id}`);
  const page = render(view(items.slice(0, 4)));
  await screen.findByText("Paper 3");
  // Already there when the panel opened: shown as they are.
  expect(card("ctx-0")).not.toHaveClass("animate-rise");
  page.rerender(view(items));
  await screen.findByText("Paper 5");
  expect(card("ctx-5")).toHaveClass("animate-rise");
  expect(card("ctx-0")).not.toHaveClass("animate-rise");
  // A while later the arrival is over: mounting the row again (scrolling, a filter) just shows it.
  await waitFor(() => expect(card("ctx-5")).not.toHaveClass("animate-rise"), { timeout: 2000 });
  page.rerender(view(items, "fulltext"));
  await waitFor(() => expect(screen.queryByText("Paper 5")).not.toBeInTheDocument());
  page.rerender(view(items, "all"));
  await screen.findByText("Paper 5");
  expect(card("ctx-5")).not.toHaveClass("animate-rise");
});

it("picks the papers behind a finished list-only run's cards and exports only those", async () => {
  vi.spyOn(api, "exportCitations").mockResolvedValue({ content: "", count: 0, missing: [], untitled: [] });
  // Paper 0 and Paper 1 are two passages of one paper; Paper 4 is an online abstract never ingested.
  const paperIds = ["p-a", "p-a", "p-b", "p-c", null];
  const items = evidence(5).map((item, i) => ({ ...item, paperId: paperIds[i] ?? null }));
  const onOpen = vi.fn();
  const view = (filter: "all" | "fulltext", pickPapers: { list: string; name: string } | null) => (
    <VirtuosoMockContext.Provider value={{ viewportHeight: 1200, itemHeight: 200 }}>
      <EvidencePanel
        evidence={items}
        followUpFromRank={5}
        filter={filter}
        onFilterChange={vi.fn()}
        running={false}
        highlighted={() => false}
        onOpen={onOpen}
        main
        actions={<button type="button">导出全部</button>}
        pickPapers={pickPapers}
      />
    </VirtuosoMockContext.Provider>
  );
  const run = { list: "q-1", name: "BPA dose" };
  const page = render(view("all", run));
  const card = (i: number) => document.getElementById(`evidence-ctx-${i}`);
  expect(screen.queryByRole("checkbox")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "选择论文" }));
  // The run's own actions give way to the bar; the abstract with no paper stays a plain card.
  expect(screen.queryByRole("button", { name: "导出全部" })).toBeNull();
  expect(screen.getAllByRole("checkbox")).toHaveLength(4);
  expect(card(4)).toHaveAttribute("role", "button");

  fireEvent.click(card(1) ?? document.body);
  // Picking a passage picks its paper: the other passage of the same paper shows checked too.
  expect(card(0)).toHaveAttribute("aria-checked", "true");
  expect(screen.getByText("已选 1 篇")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "加入库…" })).toBeEnabled();
  fireEvent.keyDown(card(3) ?? document.body, { key: " " });
  fireEvent.keyDown(card(3) ?? document.body, { key: " " });
  expect(card(3)).toHaveAttribute("aria-checked", "false");
  expect(onOpen).not.toHaveBeenCalled();

  // Another filter is another list: what was picked is dropped. Select-all takes the papers it lists
  // (full text: Paper 0, 2 and the abstract).
  page.rerender(view("fulltext", run));
  await waitFor(() => expect(card(3)).toBeNull());
  expect(screen.getByText("已选 0 篇")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "全选当前列表" }));
  expect(screen.getByText("已选 2 篇")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /RIS/u }));
  expect(vi.mocked(api.exportCitations).mock.calls.map(([body]) => body.paperIds)).toEqual([["p-a", "p-b"]]);
  await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));

  // A rerun ends picking; the finished run offers it again from nothing picked.
  page.rerender(view("all", null));
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "选择论文" })).toBeNull();
  page.rerender(view("all", run));
  fireEvent.click(screen.getByRole("button", { name: "选择论文" }));
  expect(screen.getByText("已选 0 篇")).toBeInTheDocument();
});

it("offers the sentence functions labelled in the listed passages and narrows the list to the picked ones", async () => {
  // Bits follow DISCOURSE_FUNCTIONS: GAP 1, LIMITATION 6, FUTURE 7.
  const GAP = 1 << 1;
  const LIMITATION = 1 << 6;
  const FUTURE = 1 << 7;
  const masks = [GAP, LIMITATION | FUTURE, 0, FUTURE];
  const items = evidence(4).map((item, i) => ({ ...item, discourseMask: masks[i] }));
  render(
    <VirtuosoMockContext.Provider value={{ viewportHeight: 1200, itemHeight: 200 }}>
      <EvidencePanel
        evidence={items}
        followUpFromRank={99}
        filter="all"
        onFilterChange={vi.fn()}
        running={false}
        highlighted={() => false}
        onOpen={vi.fn()}
      />
    </VirtuosoMockContext.Provider>,
  );
  const row = await screen.findByTestId("evidence-function-filter");
  const chip = (name: RegExp) => within(row).getByRole("button", { name });
  expect(chip(/研究局限\s*1/u)).toHaveAttribute("aria-pressed", "false");
  expect(chip(/未来工作\s*2/u)).toBeInTheDocument();
  expect(chip(/研究空白\s*1/u)).toBeInTheDocument();

  fireEvent.click(chip(/未来工作/u));
  await waitFor(() => expect(screen.queryByText("Paper 0")).not.toBeInTheDocument());
  expect(screen.getByText("Paper 1")).toBeInTheDocument();
  expect(screen.getByText("Paper 3")).toBeInTheDocument();
  expect(screen.queryByText("Paper 2")).not.toBeInTheDocument();

  // A second pick widens the list: passages with either function.
  fireEvent.click(chip(/研究空白/u));
  await screen.findByText("Paper 0");
  expect(screen.queryByText("Paper 2")).not.toBeInTheDocument();

  fireEvent.click(chip(/未来工作/u));
  fireEvent.click(chip(/研究空白/u));
  await screen.findByText("Paper 2");
});

it("shows no sentence-function row when no listed passage carries a label", () => {
  render(
    <VirtuosoMockContext.Provider value={{ viewportHeight: 1200, itemHeight: 200 }}>
      <EvidencePanel
        evidence={evidence(3)}
        followUpFromRank={99}
        filter="all"
        onFilterChange={vi.fn()}
        running={false}
        highlighted={() => false}
        onOpen={vi.fn()}
      />
    </VirtuosoMockContext.Provider>,
  );
  expect(screen.queryByTestId("evidence-function-filter")).not.toBeInTheDocument();
});

it("names the part of the paper before a passage's own section heading, and page find still reads the heading alone", async () => {
  const [withKind, plain] = evidence(2).map((item, i) => ({
    ...item,
    section: i === 0 ? "Cell viability" : "Discussion",
    sectionKind: i === 0 ? ("results" as const) : null,
  }));
  render(
    <VirtuosoMockContext.Provider value={{ viewportHeight: 1200, itemHeight: 200 }}>
      <EvidencePanel
        evidence={[withKind, plain].flatMap((item) => (item == null ? [] : [item]))}
        followUpFromRank={99}
        filter="all"
        onFilterChange={vi.fn()}
        running={false}
        highlighted={() => false}
        onOpen={vi.fn()}
      />
    </VirtuosoMockContext.Provider>,
  );
  await screen.findByText("Cell viability");
  expect(screen.getAllByTestId("evidence-section-kind").map((node) => node.textContent)).toEqual(["结果 ·"]);
  expect(document.querySelector("[data-find-key='ctx-0/section']")?.textContent).toBe("Cell viability");
  expect(document.querySelector("[data-find-key='ctx-1/section']")?.textContent).toBe("Discussion");
});

it("folds the passages the answer was not given under one row after those it read, and opens it on a citation", async () => {
  // The answer read Paper 0–2 and Paper 4 (a cited paper ranked after the cut); Paper 3 and 5 it was not given.
  const read = [true, true, true, false, true, false];
  const record = citedRecord(trialRecord(7));
  if (record == null) throw new Error("unreadable record");
  const items = [...evidence(6).map((item, i) => ({ ...item, readByAnswer: read[i] })), record];
  const view = (shown: CitedEvidence[], focusRequest: { contextId: string } | null = null) => (
    <VirtuosoMockContext.Provider value={{ viewportHeight: 3000, itemHeight: 200 }}>
      <EvidencePanel
        evidence={shown}
        followUpFromRank={6}
        filter="all"
        onFilterChange={vi.fn()}
        running={false}
        highlighted={() => false}
        onOpen={vi.fn()}
        focusRequest={focusRequest}
      />
    </VirtuosoMockContext.Provider>
  );
  const page = render(view(items));
  const fold = await screen.findByTestId("unread-evidence-fold");
  expect(fold).toHaveTextContent("未提供给回答的证据");
  expect(fold).toHaveTextContent("2 条");
  expect(fold).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText("Paper 3")).toBeNull();
  expect(screen.queryByText("Paper 5")).toBeNull();
  // The cited paper's passage stays with those the answer read; what follow-ups found comes after the fold.
  const order = (text: string) => page.container.textContent?.indexOf(text) ?? -1;
  expect(order("Paper 4")).toBeLessThan(order("未提供给回答的证据"));
  expect(order("未提供给回答的证据")).toBeLessThan(order("追问找到的证据"));

  fireEvent.click(fold);
  expect(await screen.findByText("Paper 3")).toBeInTheDocument();
  expect(screen.getByText("Paper 5")).toBeInTheDocument();
  expect(order("未提供给回答的证据")).toBeLessThan(order("Paper 3"));
  expect(order("Paper 5")).toBeLessThan(order("追问找到的证据"));
  fireEvent.click(screen.getByTestId("unread-evidence-fold"));
  await waitFor(() => expect(screen.queryByText("Paper 3")).toBeNull());

  // A follow-up citing a folded passage opens the fold to show it.
  page.rerender(view(items, { contextId: "ctx-5" }));
  expect(await screen.findByText("Paper 5")).toBeInTheDocument();
  expect(screen.getByTestId("unread-evidence-fold")).toHaveAttribute("aria-expanded", "true");

  // A list-only run (no answer) and a run from before the record fold nothing.
  for (const flag of [null, undefined]) {
    page.rerender(view(evidence(6).map((item) => ({ ...item, readByAnswer: flag }))));
    await screen.findByText("Paper 5");
    expect(screen.queryByTestId("unread-evidence-fold")).toBeNull();
  }
});

it("unpicks a paper picked only among the folded passages when they are folded away", () => {
  // Paper p-a has a passage the answer read and one it was not given; p-b only one it was not given.
  const items = evidence(3).map((item, i) => ({
    ...item,
    paperId: ["p-a", "p-a", "p-b"][i] ?? null,
    readByAnswer: i === 0,
  }));
  render(
    <VirtuosoMockContext.Provider value={{ viewportHeight: 3000, itemHeight: 200 }}>
      <EvidencePanel
        evidence={items}
        followUpFromRank={3}
        filter="all"
        onFilterChange={vi.fn()}
        running={false}
        highlighted={() => false}
        onOpen={vi.fn()}
        pickPapers={{ list: "q-1", name: "run" }}
      />
    </VirtuosoMockContext.Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "选择论文" }));
  fireEvent.click(screen.getByTestId("unread-evidence-fold"));
  fireEvent.click(document.getElementById("evidence-ctx-1") ?? document.body);
  fireEvent.click(document.getElementById("evidence-ctx-2") ?? document.body);
  expect(screen.getByText("已选 2 篇")).toBeInTheDocument();
  fireEvent.click(screen.getByTestId("unread-evidence-fold"));
  // p-a still has a card in view; p-b would be exported unseen.
  expect(screen.getByText("已选 1 篇")).toBeInTheDocument();
  expect(document.getElementById("evidence-ctx-0")).toHaveAttribute("aria-checked", "true");
});

it("triggers onExpandUnread when unread passages are unfolded and shows explaining indicator", async () => {
  const onExpandUnread = vi.fn();
  const items = evidence(3).map((item, i) => ({ ...item, readByAnswer: i === 0 }));
  const view = (explainingUnread: boolean) => (
    <VirtuosoMockContext.Provider value={{ viewportHeight: 3000, itemHeight: 200 }}>
      <EvidencePanel
        evidence={items}
        followUpFromRank={3}
        filter="all"
        onFilterChange={vi.fn()}
        running={false}
        highlighted={() => false}
        onOpen={vi.fn()}
        onExpandUnread={onExpandUnread}
        explainingUnread={explainingUnread}
      />
    </VirtuosoMockContext.Provider>
  );
  const page = render(view(false));
  expect(onExpandUnread).not.toHaveBeenCalled();
  expect(screen.queryByTestId("unread-evidence-explaining")).toBeNull();

  fireEvent.click(screen.getByTestId("unread-evidence-fold"));
  await waitFor(() => expect(onExpandUnread).toHaveBeenCalledTimes(1));

  page.rerender(view(true));
  expect(screen.getByTestId("unread-evidence-explaining")).toHaveTextContent("正在判读…");
});

it("shows the live missing read count on grace timeout, triggers onExplainMissing, and hides once all read passages are explained", () => {
  const onExplainMissing = vi.fn();
  const rationale = {
    aspects: ["mechanism"],
    relevance: "direct" as const,
    explanation: "Explained.",
    quote: null,
    quoteHeader: null,
    evidenceTags: [],
  };
  // Ranks 1-3: readByAnswer=true (1 explained, 2 missing); rank 4: unread tail (missing); rank 5: follow-up (missing).
  const initial = evidence(5).map((item, i) => ({
    ...item,
    readByAnswer: i < 3 ? true : i === 3 ? false : null,
    rationale: i === 0 ? rationale : undefined,
  }));
  const notice: EvidenceRationaleNotice = {
    code: "evidence_rationale_timed_out",
    message: "2 passages read by the answer were not explained before the post-answer time limit",
    count: 2,
  };
  const view = (shown: EvidenceEvent[], explainingMissing = false) => (
    <MemoryRouter>
      <VirtuosoMockContext.Provider value={{ viewportHeight: 1200, itemHeight: 200 }}>
        <EvidencePanel
          evidence={shown}
          followUpFromRank={4}
          filter="all"
          onFilterChange={vi.fn()}
          running={false}
          highlighted={() => false}
          onOpen={vi.fn()}
          rationaleNotice={notice}
          onExplainMissing={onExplainMissing}
          explainingMissing={explainingMissing}
        />
      </VirtuosoMockContext.Provider>
    </MemoryRouter>
  );

  const page = render(view(initial));
  const banner = screen.getByTestId("evidence-rationale-notice");
  expect(banner).toHaveTextContent("回答结束后，仍有 2 条已读证据未完成相关性分析");
  const button = screen.getByTestId("explain-missing-button");
  expect(button).toHaveTextContent("补齐判读");
  expect(button).toBeEnabled();

  fireEvent.click(button);
  expect(onExplainMissing).toHaveBeenCalledTimes(1);

  page.rerender(view(initial, true));
  expect(screen.getByTestId("explain-missing-button")).toHaveTextContent("正在判读…");
  expect(screen.getByTestId("explain-missing-button")).toBeDisabled();

  // Once the remaining read passages receive rationales, the notice disappears even while unread & follow-up lack them.
  const completed = initial.map((item, i) => (i < 3 ? { ...item, rationale } : item));
  page.rerender(view(completed, false));
  expect(screen.queryByTestId("evidence-rationale-notice")).toBeNull();
});
