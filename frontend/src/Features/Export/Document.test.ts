import { describe, expect, it } from "vitest";
import { citedRecord, readReportReferences } from "@/Lib/References";
import { buildSearchExport } from "@/Pages/Search/Export";
import { buildReportExport } from "@/Pages/Dr/Export";
import { followUpPassage, trialRecord } from "@/Test/Records";
import { buildCitedDocument, buildReportDocument, citedPapers, formatReference, headedBy } from "./Document";
import { markdownToHtml, toMarkdown } from "./Render";

const labels = { references: "References" };
const evidence = [
  { contextId: "ctx-a", rank: 1, docTitle: "Paper A", docAuthors: ["Molica, Stefano", "Rossi, Anna"], docYear: 2025, docJournal: "Cancers", docDoi: "10.1/a" },
  { contextId: "ctx-b", rank: 2, docTitle: "Paper B", docAuthors: ["Kim, J"], docYear: 2024, docJournal: null, docDoi: null },
];
const part = (text: string, heading: string | null = null) => ({ heading, quote: null, text });

describe("quick-search copies and exports", () => {
  it("numbers citations by first appearance across the answer and its follow-ups", () => {
    const doc = buildCitedDocument({
      parts: [part("Claim one [ctx-b]."), part("Claim two [ctx-a][ctx-b].", "Why?")],
      evidence,
    });
    expect(toMarkdown(doc, labels)).toBe(
      "Claim one [1].\n\n## Why?\n\nClaim two [2][1].\n\n## References\n\n" +
        "[1] Kim, J. (2024). Paper B\n\n[2] Molica, Stefano, Rossi, Anna. (2025). Paper A. Cancers. https://doi.org/10.1/a",
    );
  });

  it("drops markers whose evidence is unknown and omits the list when nothing was cited", () => {
    const doc = buildCitedDocument({ parts: [part("Plain text [ctx-missing] here.")], evidence });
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
    const doc = headedBy(
      buildCitedDocument({ parts: [part("## Findings\nText", "More?")], evidence }),
      { question: "Q", title: null },
      "Meta",
    );
    expect(toMarkdown(doc, labels)).toBe("# Q\n\n*Meta*\n\n## More?\n\n### Findings\nText");
  });

  it("lists a paper once however many of its passages are cited", () => {
    const passages = [
      { ...evidence[0], paperId: "p-a" },
      { ...evidence[0], contextId: "ctx-a2", rank: 3, paperId: "p-a" },
    ];
    const doc = buildCitedDocument({ parts: [part("One [ctx-a][ctx-a2], again [ctx-a2].")], evidence: passages });
    expect(doc.sections[0]?.markdown).toBe("One [1], again [1].");
    expect(doc.references).toHaveLength(1);
  });

  it("titles a long brief by its first sentence and quotes it whole", () => {
    const brief = `请撰写一篇综述：硼递送体系的发展。${"梳理设计逻辑与演进原因，".repeat(8)}包含比较表。`;
    const doc = headedBy(buildCitedDocument({ parts: [], evidence }), { question: brief, title: null }, "Meta");
    expect(doc.title).toBe("请撰写一篇综述：硼递送体系的发展");
    expect(doc.question).toBe(brief);
  });

  it("heads a named run by its title and quotes the question under it", () => {
    const doc = headedBy(
      buildCitedDocument({ parts: [], evidence }),
      { question: "司美格鲁肽对肾脏结局的影响有哪些证据？", title: "司美格鲁肽与肾脏结局证据" },
      "Meta",
    );
    expect(toMarkdown(doc, labels)).toBe("# 司美格鲁肽与肾脏结局证据\n\n*Meta*\n\n> 司美格鲁肽对肾脏结局的影响有哪些证据？");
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

  it("lists a paper once: a passage of a report reference takes its number, repeats collapse", () => {
    const passages = [
      { ...evidence[1], rank: 92, paperId: "p-b" },
      { ...evidence[1], contextId: "ctx-b2", rank: 93, paperId: "p-b" },
      { ...evidence[0], rank: 94, paperId: "p-report" },
    ];
    const references = new Map([[3, { title: "Report ref", authors: [], year: null, journal: null, doi: null, paperId: "p-report" }]]);
    const doc = buildReportDocument({
      report: "Body [3].\n\n## 参考文献\n\n[3] Report ref.",
      parts: [part("New [ctx-b][ctx-b2], again [ctx-a].")],
      reportReferences: references,
      evidence: passages,
    });
    expect(doc.sections[1]?.markdown).toBe("New [92], again [3].");
    expect(doc.references.map((reference) => reference.number)).toEqual([92]);
  });

  it("gives each line of the report's list its own paragraph and links its DOIs", () => {
    const report = "Body [1][2].\n\n## 参考文献\n\n[1] A. \"T1.\" *J*, 2010. DOI: 10.1/x\n[2] B. \"T2.\" *K*, 2011.";
    const doc = buildReportDocument({ report, parts: [], reportReferences: new Map(), evidence: [] });
    const markdown = toMarkdown(doc, labels);
    expect(markdown).toContain('[1] A. "T1." *J*, 2010. https://doi.org/10.1/x\n\n[2] B.');
    expect(paragraphCount(markdownToHtml(markdown))).toBe(3);
  });
});

describe("records a follow-up cites", () => {
  const record = citedRecord(trialRecord(5));
  if (record == null) throw new Error("unreadable record");
  const trialEntry =
    "NCT01234567. Randomized trial of ExampleDrug. Accessed 2026-10-31. https://clinicaltrials.gov/study/NCT01234567";
  const turn = (answer: string) => ({
    key: "fu-1",
    id: "fu-1",
    question: "What did the trial enroll?",
    quote: null,
    answer,
    evidence: [record],
    status: "done" as const,
    error: null,
    activity: null,
  });

  it("lists a quick search's follow-up trial in the Word export and skips it in RIS/BibTeX", () => {
    const passage = { ...followUpPassage(2), contextId: "ctx-a" };
    const { doc } = buildSearchExport({
      question: "Q",
      title: "Q",
      modeLabel: "Mode",
      scopeLabel: "All",
      answer: "Claim [ctx-a].",
      followUps: [turn("Enrolled 240 [nct-NCT01234567], again [nct-NCT01234567].")],
      evidence: [passage, record],
      followUpHeading: (asked) => asked,
    });
    expect(doc.sections[1]?.markdown).toBe("Enrolled 240 [2], again [2].");
    expect(toMarkdown(doc, labels)).toContain(`[2] ${trialEntry}`);
    expect(citedPapers(doc.references)).toEqual({ paperIds: ["paper-2"], skipped: 1 });
  });

  it("adds a Deep Research follow-up's trial to the report's list after its own entries", () => {
    const report = "Body [3].\n\n## 参考文献\n\n[3] Barth, R. Report ref.";
    const timeline = [
      {
        seq: 1,
        type: "dr_writing_facts",
        data: { references: [{ kind: "paper", refNum: 3, paperTitle: "Report ref", authors: ["Barth, R"], year: 2018 }] },
      },
    ];
    const { doc } = buildReportExport({
      question: "Q",
      title: "Q",
      report,
      timeline,
      followUps: [turn("As the report says [3]; the registry adds [nct-NCT01234567].")],
      followUpEvidence: [record],
      followUpHeading: (asked) => asked,
    });
    expect(doc.sections[1]?.markdown).toBe("As the report says [3]; the registry adds [5].");
    expect(toMarkdown(doc, labels).endsWith(`[3] Barth, R. Report ref.\n\n[5] ${trialEntry}`)).toBe(true);
  });

  it("names a record the report itself cites by its id when a follow-up is copied alone", () => {
    const references = readReportReferences({ references: [trialRecord(4).reference] });
    const doc = buildReportDocument({ report: null, parts: [part("Per the registry [4].")], reportReferences: references, evidence: [] });
    expect(toMarkdown(doc, labels)).toBe(`Per the registry [4].\n\n## References\n\n[4] ${trialEntry}`);
  });
});

const paragraphCount = (html: string): number => html.match(/<p>/gu)?.length ?? 0;

describe("HTML for the clipboard and Word", () => {
  it("keeps a journal name with asterisks literal", () => {
    const doc = buildCitedDocument({
      parts: [part("Claim [ctx-a].")],
      evidence: [{ ...evidence[0], docJournal: "Int J Radiat Oncol*Biol*Phys" }],
    });
    expect(markdownToHtml(toMarkdown(doc, labels))).toContain("Int J Radiat Oncol*Biol*Phys");
  });

  it("gives tables borders Word and WPS keep", () => {
    const html = markdownToHtml("| a | b |\n|---|---|\n| 1 | 2 |");
    expect(html).toContain('<table border="1" style="border-collapse:collapse">');
    expect(html).toContain("<td style=");
  });

  it("sets captions a size below the body, and leaves prose that names a captioned table alone", () => {
    const table = "| a | b |\n|---|---|\n| 1 | 2 |";
    const html = markdownToHtml(
      `**表 1. 两组对比**\n\n${table}\n\n表 1 的第二行需要校正。\n\n\`\`\`mermaid\nflowchart LR\n  A --> B\n\`\`\`\n\n图 1. 流程 [1]。`,
    );
    expect(html).toContain('<p style="font-size:9pt"><strong>表 1. 两组对比</strong></p>');
    expect(html).toContain("<p>表 1 的第二行需要校正。</p>");
    expect(html).toContain('<p style="font-size:9pt">图 1. 流程 [1]。</p>');
  });
});
