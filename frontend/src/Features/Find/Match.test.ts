import { afterEach, describe, expect, it } from "vitest";
import { BLOCK_BREAK, blocks, foldText, markdownPlainText, normalizeQuery, occurrences, renderedRanges } from "./Match";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("matching", () => {
  it("ignores case and whitespace kind, never overlaps and never crosses a block", () => {
    expect(occurrences(foldText("BNCT and bnct\tBnct"), normalizeQuery("  BNCT "))).toEqual([0, 9, 14]);
    expect(occurrences(foldText("aaaa"), "aa")).toEqual([0, 2]);
    expect(occurrences(foldText(blocks("end of one", "two starts")), normalizeQuery("one two"))).toEqual([]);
    expect(occurrences("anything", "")).toEqual([]);
  });

  it("reads Markdown as its rendered words with blocks kept apart", () => {
    const text = markdownPlainText("# Boron\n\nUptake is **high** in [tumour](https://x.org).\n\n- BPA\n- BSH");
    expect(text).toContain("Uptake is high in tumour.");
    expect(text).toContain(BLOCK_BREAK);
    expect(occurrences(foldText(text), normalizeQuery("high in tumour"))).toHaveLength(1);
    expect(occurrences(foldText(text), normalizeQuery("boron uptake"))).toEqual([]);
    expect(occurrences(foldText(text), normalizeQuery("bpa bsh"))).toEqual([]);
  });
});

describe("rendered ranges", () => {
  it("spans inline formatting, stays inside blocks and skips diagrams", () => {
    document.body.innerHTML =
      "<section><p>BN<strong>CT</strong> trial</p><p>CT dose</p><svg><text>CT label</text></svg></section>";
    const root = document.querySelector("section");
    if (root == null) throw new Error("no root");
    const bnct = renderedRanges(root, normalizeQuery("bnct"));
    expect(bnct.map((range) => range.toString())).toEqual(["BNCT"]);
    expect(renderedRanges(root, normalizeQuery("ct"))).toHaveLength(2);
    expect(renderedRanges(root, normalizeQuery("trial ct"))).toEqual([]);
    expect(renderedRanges(root, normalizeQuery("Ct d")).map((range) => range.toString())).toEqual(["CT d"]);
  });
});
