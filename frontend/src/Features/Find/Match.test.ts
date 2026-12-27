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

  it("folds compatibility forms: superscripts, subscripts, full-width letters and ligatures", () => {
    const text = foldText("¹⁰B uptake, B₄C shielding, ＢＰＡ dose, ﬁle, ΟΔΟΣ");
    expect(occurrences(text, normalizeQuery("10B"))).toHaveLength(1);
    expect(occurrences(text, normalizeQuery("b4c"))).toHaveLength(1);
    expect(occurrences(text, normalizeQuery("BPA"))).toHaveLength(1);
    expect(occurrences(text, normalizeQuery("file"))).toHaveLength(1);
    expect(occurrences(text, normalizeQuery("οδος"))).toHaveLength(1);
    // Either side may be the compatibility form.
    expect(occurrences(foldText("10B and B4C"), normalizeQuery("¹⁰B ａｎｄ B₄C"))).toEqual([0]);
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

  it("covers the characters the page shows when the fold changed their length", () => {
    document.body.innerHTML =
      "<section><p>Uptake of <sup>10</sup>B and ¹⁰B, then B₄C</p><p>ﬁ<em>le</em> 中文（ＢＰＡ）组</p></section>";
    const root = document.querySelector("section");
    if (root == null) throw new Error("no root");
    const text = (query: string) => renderedRanges(root, normalizeQuery(query)).map((range) => range.toString());
    expect(text("10B")).toEqual(["10B", "¹⁰B"]);
    expect(text("b4c")).toEqual(["B₄C"]);
    expect(text("(bpa)")).toEqual(["（ＢＰＡ）"]);
    expect(text("文(b")).toEqual(["文（Ｂ"]);
    // A match inside a ligature's expansion covers the whole ligature.
    expect(text("file")).toEqual(["ﬁle"]);
    expect(text("ile")).toEqual(["ﬁle"]);
  });
});
