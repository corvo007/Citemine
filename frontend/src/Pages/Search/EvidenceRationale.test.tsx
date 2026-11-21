import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initialQueryRunState, reduceQueryEvent, type EvidenceEvent } from "@/Stores/QueryStore";
import { sharedAspects } from "./Aspects";
import { evidenceFindSegments, EvidenceCard } from "./EvidenceCard";
import { i18n } from "@/Lib/I18n";
import { conceptRuns, missingConcepts } from "./Concepts";

afterEach(cleanup);

const passage: EvidenceEvent = {
  contextId: "ctx-1",
  rank: 1,
  paperId: "w-1",
  summary: "After infusion, BPA reached a tumour to blood ratio of 3.5 in glioma.",
  score: 1,
  rrfScore: 1,
  rerankScore: 0.7,
  strategy: "fts",
  sourceText: "After infusion, BPA reached a tumour to blood ratio of 3.5 in glioma.",
  objectType: "chunk",
  pageNum: null,
  docTitle: "Boron delivery agents",
  docAuthors: [],
  docYear: 2021,
  docJournal: null,
  docDoi: null,
  docQuartile: null,
  sectionKind: null,
  sourceQuality: null,
  citationCount: null,
  fullTextAvailable: true,
  pdfUrl: null,
  fulltextSource: null,
  externalUrl: null,
  media: [],
};

describe("retrieval concepts in a passage", () => {
  it("marks every term of every concept, longest first, ignoring case", () => {
    const runs = conceptRuns("Boron neutron capture uses bpa.", [["boron neutron capture", "boron"], ["BPA"]]);
    expect(runs.filter((run) => run.term).map((run) => run.text)).toEqual(["Boron neutron capture", "bpa"]);
    expect(runs.map((run) => run.text).join("")).toBe("Boron neutron capture uses bpa.");
  });

  it("names the concepts none of whose terms occur, by their first term", () => {
    expect(missingConcepts("BPA in glioma", [["BPA", "硼苯丙氨酸"], ["BSH", "硼卡钠"], ["glioma"]])).toEqual(["BSH"]);
  });

  it("marks and finds a term written with another dash, width, break hint or spacing, the same way", () => {
    const text = "In SURMOUNT‐1, ｔｉｒｚｅｐａｔｉｄｅ 15 mg and semaglu­tide; ﬁnerenone.";
    const groups = [["SURMOUNT-1"], ["tirzepatide"], ["15 mg"], ["semaglutide"], ["finerenone"], ["orforglipron"]];
    const runs = conceptRuns(text, groups);
    expect(runs.filter((run) => run.term).map((run) => run.text)).toEqual([
      "SURMOUNT‐1",
      "ｔｉｒｚｅｐａｔｉｄｅ",
      "15 mg",
      "semaglu­tide",
      "ﬁnerenone",
    ]);
    expect(runs.map((run) => run.text).join("")).toBe(text);
    // The card's two layers agree: what is marked is not reported missing.
    expect(missingConcepts(text, groups)).toEqual(["orforglipron"]);
  });
});

describe("aspects nearly every passage gives", () => {
  const given = (aspects: string[], relevance: "direct" | "partial" | "none" = "direct") => ({
    aspects,
    relevance,
    quote: "q",
    quoteHeader: null,
    explanation: null,
    evidenceTags: [],
  });

  it("are those on at least 90% of the relevant passages, the unrelated ones not counted", () => {
    const rationales = [
      ...Array.from({ length: 9 }, () => given(["dose", "route"])),
      given(["route"]),
      given([], "none"),
      given([], "none"),
    ];
    expect(sharedAspects(["dose", "route", "ratio"], rationales)).toEqual(["dose", "route"]);
  });

  it("are none until five relevant passages are explained", () => {
    expect(
      sharedAspects(
        ["dose"],
        Array.from({ length: 4 }, () => given(["dose"])),
      ),
    ).toEqual([]);
  });
});

describe("a passage's explanation", () => {
  it("shows the AI contribution instead of the preview and lets the source expand without opening or selecting the card", () => {
    const explanation = "给出了胶质瘤中 BPA 的肿瘤/血液比 3.5，可用于比较载体的分布。";
    const item = {
      ...passage,
      rationale: {
        aspects: [],
        relevance: "direct" as const,
        explanation,
        quote: "ratio of 3.5",
        quoteHeader: null,
        evidenceTags: [],
      },
    };
    const onOpen = vi.fn();
    const toggle = vi.fn();
    const { container } = render(
      <EvidenceCard item={item} highlighted={false} onOpen={onOpen} pick={{ checked: false, toggle }} />,
    );
    expect(screen.getByText(explanation)).toBeVisible();
    expect(screen.queryByText(passage.summary)).not.toBeInTheDocument();
    expect(container.querySelector("details")).not.toHaveAttribute("open");
    fireEvent.click(screen.getByText("核对原文摘句"));
    fireEvent.keyDown(screen.getByText("核对原文摘句"), { key: "Enter" });
    expect(onOpen).not.toHaveBeenCalled();
    expect(toggle).not.toHaveBeenCalled();
    const segments = evidenceFindSegments(item, i18n.t);
    expect(segments.find((segment) => segment.key === "ctx-1/rationale")?.text).toBe(explanation);
    expect(segments.some((segment) => segment.key === "ctx-1/preview")).toBe(false);
    expect(screen.getByText(explanation)).toHaveAttribute("data-find-key", "ctx-1/rationale");
  });

  it("explains weak matches even when there is no supporting quote", () => {
    const explanation = "仅在参考文献中提到 BPA，本段没有提供输注剂量。";
    const item = {
      ...passage,
      rationale: {
        aspects: [],
        relevance: "none" as const,
        explanation,
        quote: null,
        quoteHeader: null,
        evidenceTags: [],
      },
    };
    render(<EvidenceCard item={item} highlighted={false} onOpen={vi.fn()} />);
    expect(screen.getByText(explanation)).toBeVisible();
    expect(screen.getByText("可能无关")).toBeInTheDocument();
    expect(screen.queryByText("核对原文摘句")).not.toBeInTheDocument();
  });

  it("lands on the passages its batch names and leaves the others", () => {
    const state = { ...initialQueryRunState, evidence: [passage, { ...passage, contextId: "ctx-2", rank: 2 }] };
    const rationale = {
      aspects: ["T/B ratio"],
      relevance: "direct",
      quote: "ratio of 3.5",
      quoteHeader: null,
      explanation: null,
      evidenceTags: [],
    };
    const next = reduceQueryEvent(state, {
      type: "evidence_rationale",
      data: { items: [{ contextId: "ctx-1", rationale }] },
    });
    expect(next.evidence[0]?.rationale).toEqual(rationale);
    expect(next.evidence[1]?.rationale).toBeUndefined();
  });

  it("shows the aspects and the quote, marks concepts and says which are not mentioned", () => {
    const item = {
      ...passage,
      rationale: {
        aspects: ["T/B ratio"],
        relevance: "direct" as const,
        quote: "BPA reached a tumour to blood ratio of 3.5",
        quoteHeader: null,
        explanation: null,
        evidenceTags: [],
      },
    };
    const { container } = render(
      <EvidenceCard item={item} highlighted={false} onOpen={vi.fn()} concepts={[["BPA"], ["BSH"]]} />,
    );
    expect(screen.getByText("T/B ratio")).toBeInTheDocument();
    expect(screen.getByLabelText("为什么相关")).toHaveTextContent("BPA reached a tumour to blood ratio of 3.5");
    expect(container.querySelector("mark")?.textContent).toBe("BPA");
    expect(screen.getByText("未提及：BSH")).toBeInTheDocument();
  });

  it("puts a table row under its header", () => {
    const item = {
      ...passage,
      rationale: {
        aspects: [],
        relevance: "direct" as const,
        quote: "| BPA | 3.5 |",
        quoteHeader: "| Agent | T:Bl |",
        explanation: null,
        evidenceTags: [],
      },
    };
    render(<EvidenceCard item={item} highlighted={false} onOpen={vi.fn()} />);
    expect(screen.getByRole("columnheader", { name: "T:Bl" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "3.5" })).toBeInTheDocument();
  });

  it("dims a passage the model found unrelated, and shows nothing for a span the passage lacks", () => {
    const unrelated = {
      ...passage,
      rationale: {
        aspects: [],
        relevance: "none" as const,
        quote: null,
        quoteHeader: null,
        explanation: null,
        evidenceTags: [],
      },
    };
    const { container, rerender } = render(<EvidenceCard item={unrelated} highlighted={false} onOpen={vi.fn()} />);
    expect(screen.getByText("可能无关")).toBeInTheDocument();
    expect(container.querySelector("article")).toHaveClass("opacity-60");
    const unverified = {
      ...passage,
      rationale: {
        aspects: ["T/B ratio"],
        relevance: "direct" as const,
        quote: null,
        quoteHeader: null,
        explanation: null,
        evidenceTags: [],
      },
    };
    rerender(<EvidenceCard item={unverified} highlighted={false} onOpen={vi.fn()} />);
    expect(screen.queryByLabelText("为什么相关")).not.toBeInTheDocument();
    expect(screen.queryByText("可能无关")).not.toBeInTheDocument();
  });
});
