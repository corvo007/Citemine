import { describe, expect, it } from "vitest";
import { buildCitedDocument, buildReportDocument, formatReference } from "./document";
import { markdownToHtml, toMarkdown } from "./render";

const labels = { references: "References" };
const evidence = [
  { contextId: "ctx-a", rank: 1, docTitle: "Paper A", docAuthors: ["Molica, Stefano", "Rossi, Anna"], docYear: 2025, docJournal: "Cancers", docDoi: "10.1/a" },
  { contextId: "ctx-b", rank: 2, docTitle: "Paper B", docAuthors: ["Kim, J"], docYear: 2024, docJournal: null, docDoi: null },
];
const part = (text: string, heading: string | null = null) => ({ heading, quote: null, text });

describe("quick-search copies and exports", () => {
  it("numbers citations by first appearance across the answer and its follow-ups", () => {
    const doc = buildCitedDocument({
      title: null,
      meta: null,
      parts: [part("Claim one [ctx-b]."), part("Claim two [ctx-a][ctx-b].", "Why?")],
      evidence,
    });
    expect(toMarkdown(doc, labels)).toBe(
      "Claim one [1].\n\n## Why?\n\nClaim two [2][1].\n\n## References\n\n" +
        "[1] Kim, J. (2024). Paper B\n\n[2] Molica, Stefano, Rossi, Anna. (2025). Paper A. Cancers. https://doi.org/10.1/a",
    );
  });

  it("drops markers whose evidence is unknown and omits the list when nothing was cited", () => {
    const doc = buildCitedDocument({ title: null, meta: null, parts: [part("Plain text [ctx-missing] here.")], evidence });
    expect(toMarkdown(doc, labels)).toBe("Plain text  here.");
  });

  it("names a reference without authors by its fallback label", () => {
    expect(formatReference({ title: "Paper C", authors: [], year: null, journal: null, doi: null })).toBe("Unknown. Paper C");
  });

  it("puts one period after a part that already ends a sentence", () => {
    const source = { title: "Title ends.", authors: ["A", "B", "C", "D"], year: 2020, journal: "J", doi: null };
    expect(formatReference(source)).toBe("A, B, C et al. (2020). Title ends. J");
  });

  it("nests a follow-up's own headings under its question", () => {
    const doc = buildCitedDocument({ title: "Q", meta: null, parts: [part("## Findings\nText", "More?")], evidence });
    expect(toMarkdown(doc, labels)).toBe("# Q\n\n## More?\n\n### Findings\nText");
  });
});

describe("Deep Research copies and exports", () => {
  const reportReferences = new Map([[3, { title: "Report ref", authors: ["Barth, R"], year: 2018, journal: "J", doi: null }]]);
  const passages = [{ ...evidence[0], rank: 92 }];

  it("keeps the page's numbers in a follow-up and lists the report entries it cites", () => {
    const doc = buildReportDocument({
      report: null,
      parts: [part("As the report says [3], and [ctx-a].")],
      reportReferences,
      evidence: passages,
    });
    expect(toMarkdown(doc, labels)).toBe(
      "As the report says [3], and [92].\n\n## References\n\n[3] Barth, R. (2018). Report ref. J\n\n" +
        "[92] Molica, Stefano, Rossi, Anna. (2025). Paper A. Cancers. https://doi.org/10.1/a",
    );
  });

  it("moves the report's own list after the follow-ups and adds their passages to it", () => {
    const report = "# Title\n\nBody [3].\n\n## 参考文献\n\n[3] Barth, R. Report ref.";
    const doc = buildReportDocument({ report, parts: [part("New [ctx-a].", "Follow-up?")], reportReferences, evidence: passages });
    expect(toMarkdown(doc, labels)).toBe(
      "# Title\n\nBody [3].\n\n## Follow-up?\n\nNew [92].\n\n## References\n\n[3] Barth, R. Report ref.\n\n" +
        "[92] Molica, Stefano, Rossi, Anna. (2025). Paper A. Cancers. https://doi.org/10.1/a",
    );
  });

  it("gives each line of the report's list its own paragraph and links its DOIs", () => {
    const report = "Body [1][2].\n\n## 参考文献\n\n[1] A. \"T1.\" *J*, 2010. DOI: 10.1/x\n[2] B. \"T2.\" *K*, 2011.";
    const doc = buildReportDocument({ report, parts: [], reportReferences: new Map(), evidence: [] });
    const markdown = toMarkdown(doc, labels);
    expect(markdown).toContain('[1] A. "T1." *J*, 2010. https://doi.org/10.1/x\n\n[2] B.');
    expect(paragraphCount(markdownToHtml(markdown))).toBe(3);
  });
});

const paragraphCount = (html: string): number => html.match(/<p>/gu)?.length ?? 0;

describe("HTML for the clipboard and Word", () => {
  it("gives tables borders Word and WPS keep", () => {
    const html = markdownToHtml("| a | b |\n|---|---|\n| 1 | 2 |");
    expect(html).toContain('<table border="1" style="border-collapse:collapse">');
    expect(html).toContain("<td style=");
  });
});
