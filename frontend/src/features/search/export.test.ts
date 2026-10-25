import { describe, expect, it } from "vitest";
import { buildAnswerExport, formatReference } from "./export";

const evidence = [
  { contextId: "ctx-a", rank: 1, docTitle: "Paper A", docAuthors: ["Molica, Stefano", "Rossi, Anna"], docYear: 2025, docJournal: "Cancers", docDoi: "10.1/a" },
  { contextId: "ctx-b", rank: 2, docTitle: "Paper B", docAuthors: ["Kim, J"], docYear: 2024, docJournal: null, docDoi: null },
];

describe("buildAnswerExport", () => {
  it("numbers citations by first appearance and appends a reference list", () => {
    const text = buildAnswerExport("Claim one [ctx-b]. Claim two [ctx-a][ctx-b].", evidence, "References");
    expect(text).toBe(
      "Claim one [1]. Claim two [2][1].\n\nReferences\n1. Kim, J. (2024). Paper B\n2. Molica, Stefano, Rossi, Anna. (2025). Paper A. Cancers. https://doi.org/10.1/a",
    );
  });

  it("drops markers whose evidence is unknown and omits the list when nothing was cited", () => {
    expect(buildAnswerExport("Plain text [ctx-missing] here.", evidence, "References")).toBe("Plain text  here.");
  });

  it("formats a reference without authors from the fallback label", () => {
    expect(formatReference({ contextId: "ctx-c", rank: 3, docTitle: "Paper C", docAuthors: [], docYear: null, docJournal: null, docDoi: null })).toBe(
      "Unknown. Paper C",
    );
  });
});
