import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Markdown } from "@/components/Markdown";
import { bracketKnownIds, noteChips, readNoteSources } from "./note-sources";
import { readReportReferences } from "./report-references";

afterEach(cleanup);

const chunk = (objectId: string, paperId: string, authors: string[], year: number, doi: string | null = null) => ({
  objectId,
  paperId,
  paperTitle: `${paperId} title`,
  authors,
  year,
  journal: "J",
  doi,
  quartile: null,
  content: `${paperId} title > Results: passage of ${objectId}`,
});

const facts = {
  references: [
    {
      refNum: 1,
      kind: "paper",
      canonicalId: "ctx-aaa111",
      paperId: "p-cited",
      paperTitle: "Cited",
      authors: ["Ann Doi"],
      year: 2008,
    },
    { refNum: 2, kind: "clinical_trial", canonicalId: "nct-NCT00000001", nctId: "NCT00000001", title: "Trial" },
    // The same paper under another record: matched by DOI.
    { refNum: 3, kind: "paper", canonicalId: "ctx-ddd555", paperId: "p-other", doi: "10.1/X", authors: ["Cy Ray"] },
  ],
  evidenceChunks: [
    chunk("ctx-aaa111", "p-cited", ["Ann Doi"], 2008),
    chunk("ctx-aaa222", "p-cited", ["Ann Doi"], 2008),
    chunk("ctx-bbb333", "p-uncited", ["Bo Lin"], 2015),
    chunk("ctx-ccc444", "p-dup", ["Cy Ray"], 2001, "10.1/x"),
  ],
};

describe("note sources", () => {
  const sources = readNoteSources(facts, readReportReferences(facts));

  it("numbers a passage by its paper's reference, and leaves an uncited paper's passage unnumbered", () => {
    expect(sources.get("ctx-aaa111")).toMatchObject({ refNum: 1, view: { kind: "reference" } });
    expect(sources.get("ctx-aaa222")).toMatchObject({
      refNum: 1,
      view: { kind: "source", source: { number: 1, section: "Results", passage: "passage of ctx-aaa222" } },
    });
    expect(sources.get("ctx-bbb333")).toMatchObject({ refNum: null, label: "Lin 2015" });
    expect(sources.get("ctx-ccc444")?.refNum).toBe(3);
    expect(sources.get("nct-NCT00000001")).toMatchObject({ refNum: 2, label: "NCT00000001" });
    expect(sources.get("p-cited")?.refNum).toBe(1);
    expect(sources.get("p-uncited")).toMatchObject({ refNum: null, view: { kind: "source", source: { passage: "" } } });
  });

  it("brackets only the code spans that name a known source", () => {
    expect(bracketKnownIds("see `ctx-bbb333`, `p-uncited` and `npm run`", sources)).toBe(
      "see [ctx-bbb333], [p-uncited] and `npm run`",
    );
  });

  it("renders a cited source as its number and an uncited one by name; unknown ids stay as written", () => {
    const open = vi.fn();
    render(
      <Markdown content="A [ctx-aaa222], B ctx-bbb333, C [ctx-zzz999], D [12]." sources={noteChips(sources, open)} />,
    );

    expect(screen.getByRole("button", { name: "1 Doi 2008" })).toBeInTheDocument();
    const uncited = screen.getByRole("button", { name: "Lin 2015" });
    expect(uncited.className).toContain("border-dashed");
    expect(screen.getByText(/C \[ctx-zzz999\], D \[12\]\./)).toBeInTheDocument();
    fireEvent.click(uncited);
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ label: "Lin 2015" }));
  });
});
