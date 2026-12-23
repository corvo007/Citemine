import { describe, expect, it } from "vitest";
import type { PaperMetadata } from "@/Lib/Api/Types";
import { activeMentions, findTrigger, insertMention, mentionLabel, removeMention } from "./Mentions";

const paper = (paperId: string, authors: string[], year: number, title = "A study"): PaperMetadata => ({
  paperId,
  title,
  authors,
  journal: "",
  year,
  doi: null,
  impactFactor: null,
  quartile: null,
  citationCount: null,
  abstract: null,
  fullTextAvailable: true,
  fulltextSource: null,
  hasLocalPdf: false,
  isRetracted: false,
  paperType: null,
  volume: null,
  issue: null,
  pages: null,
});

describe("findTrigger", () => {
  it("opens after a space, at the start, and after Chinese text, but not inside an email", () => {
    expect(findTrigger("compare @gre", 12, [])).toEqual({ start: 8, query: "gre" });
    expect(findTrigger("@", 1, [])).toEqual({ start: 0, query: "" });
    expect(findTrigger("比较@Gre", 6, [])).toEqual({ start: 2, query: "Gre" });
    expect(findTrigger("mail a@b.org", 12, [])).toBeNull();
  });

  it("stays closed on a picked mention and on a new line", () => {
    expect(findTrigger("see @Greene 2022 and", 20, ["Greene 2022"])).toBeNull();
    expect(findTrigger("see @Gre\nmore", 13, [])).toBeNull();
  });
});

describe("mention text", () => {
  it("writes the label in place of the typed query and puts the caret after it", () => {
    const trigger = { start: 8, query: "gre" };
    expect(insertMention("compare @gre with", trigger, 12, "Greene 2022")).toEqual({
      text: "compare @Greene 2022 with",
      caret: 21,
    });
    expect(insertMention("compare @gre", trigger, 12, "Greene 2022")).toEqual({
      text: "compare @Greene 2022 ",
      caret: 21,
    });
  });

  it("names a paper by family name and year, with a letter for a second one", () => {
    const first = paper("p1", ["Stephen J. Greene", "Gregg C. Fonarow"], 2022);
    expect(mentionLabel(first, [])).toBe("Greene 2022");
    const taken = [{ paperId: "p1", label: "Greene 2022", title: "A study" }];
    expect(mentionLabel(paper("p2", ["Ann Greene"], 2022), taken)).toBe("Greene 2022a");
    expect(mentionLabel(paper("p3", [], 0, "Lessons from a pre-specified meta-analysis"), [])).toBe("Lessons from a");
    expect(mentionLabel(paper("p4", ["Krishnamurthy A", "Ola B"], 2022), [])).toBe("Krishnamurthy 2022");
    expect(mentionLabel(paper("p5", ["Smith JD"], 2019), [])).toBe("Smith 2019");
  });

  it("drops a paper whose mention was deleted from the text", () => {
    const picked = [
      { paperId: "p1", label: "Greene 2022", title: "A" },
      { paperId: "p2", label: "Kotit 2023", title: "B" },
    ];
    expect(activeMentions("compare @Greene 2022 with others", picked).map((item) => item.paperId)).toEqual(["p1"]);
    expect(removeMention("compare @Greene 2022 with @Kotit 2023", "Greene 2022")).toBe("compare with @Kotit 2023");
  });

  it("tells a label from a longer one it starts", () => {
    const picked = [
      { paperId: "p1", label: "Kotit 2023", title: "A" },
      { paperId: "p2", label: "Kotit 2023a", title: "B" },
    ];
    const text = "compare @Kotit 2023a only";
    expect(activeMentions(text, picked).map((item) => item.paperId)).toEqual(["p2"]);
    expect(removeMention("@Kotit 2023 and @Kotit 2023a", "Kotit 2023")).toBe("and @Kotit 2023a");
    expect(findTrigger("see @Kotit 2023a x", 18, ["Kotit 2023"])).toEqual({ start: 4, query: "Kotit 2023a x" });
    expect(findTrigger("see @Kotit 2023a x", 18, ["Kotit 2023a"])).toBeNull();
  });
});
