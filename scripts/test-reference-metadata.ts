/**
 * Focused smoke test for paper metadata normalization and DR reference rendering.
 * Run: yarn tsx scripts/test-reference-metadata.ts
 */

import { normalizeEuropePmcEntry, parseEuropePmcResponse } from "@/Providers/Search/PubMed";
import { buildMissingWorkMetadataPatch } from "@/Services/Ingestion/IngestionRepository";
import { computeTitleFingerprint } from "@/Lib/Paper/WorkIdentity";
import { assembleReport } from "@/Services/Query/DeepResearch/Writer";
import type { DrEvidenceItem } from "@/Types/DeepResearch";
import type { RetrieveResult } from "@/Types/Library";
import type { IngestionMetadata } from "@/Types/Retrieval";

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed++;
    console.log(`  ✓ ${name}${detail != null ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail != null ? ` — ${detail}` : ""}`);
  }
}

function parseFixture(overrides: Record<string, unknown>) {
  const parsed = parseEuropePmcResponse({
    hitCount: 1,
    resultList: {
      result: [
        {
          id: "123",
          source: "MED",
          pmid: "123",
          doi: "10.1038/example",
          title: "Example paper.",
          pubYear: "2024",
          citedByCount: 1,
          abstractText: "Abstract",
          isOpenAccess: "N",
          language: "eng",
          pubTypeList: { pubType: ["Journal Article"] },
          ...overrides,
        },
      ],
    },
  });
  const result = parsed.resultList?.result?.[0];
  if (result == null) throw new Error("Europe PMC fixture did not parse");
  return result;
}

console.log("=== 1. Europe PMC nested metadata ===");
const nested = normalizeEuropePmcEntry(
  parseFixture({
    authorList: {
      author: [
        { fullName: "Ryan DH", firstName: "Donna H", lastName: "Ryan", initials: "DH" },
        { fullName: "Lingvay I.", firstName: "Ildiko", lastName: "Lingvay", initials: "I" },
      ],
    },
    journalInfo: {
      volume: "30",
      issue: "7",
      journal: {
        title: "Nature medicine",
        medlineAbbreviation: "Nat Med",
        isoabbreviation: "Nat Med",
      },
    },
  }),
);
check("reads journalInfo.journal.title", nested.journal === "Nature medicine", String(nested.journal));
check("reads structured authorList", nested.authors.join("|") === "Ryan DH|Lingvay I", nested.authors.join("|"));
check("reads nested volume/issue", nested.volume === "30" && nested.issue === "7");

console.log("\n=== 2. Legacy top-level fallback ===");
const legacy = normalizeEuropePmcEntry(
  parseFixture({
    authorString: "First AB, Second CD.",
    journalTitle: "Legacy Journal",
    journalVolume: "12",
    journalIssueId: 3802710,
  }),
);
check("keeps legacy journalTitle fallback", legacy.journal === "Legacy Journal");
check("keeps authorString fallback without terminal periods", legacy.authors.join("|") === "First AB|Second CD");
check("keeps legacy volume fallback", legacy.volume === "12");
check("does not mistake journalIssueId for issue number", legacy.issue == null);

function paperResult(objectId: string, paperId: string, overrides: Partial<RetrieveResult>): RetrieveResult {
  return {
    objectId,
    paperId,
    chunkIndex: 0,
    content: "Evidence",
    score: 0.9,
    paperTitle: "Paper title",
    authors: ["Author A"],
    journal: "Journal",
    year: 2024,
    doi: "10.1/example",
    impactFactor: null,
    quartile: null,
    chunkType: "text",
    pageNumber: null,
    fullTextAvailable: true,
    fulltextSource: null,
    ...overrides,
  };
}

console.log("\n=== 3. DR reference formatting ===");
const evidence = new Map<string, DrEvidenceItem>();
evidence.set("ctx-aaaaaaaaaaaa", {
  kind: "paper_chunk",
  canonicalId: "ctx-aaaaaaaaaaaa",
  result: paperResult("ctx-aaaaaaaaaaaa", "paper-missing", {
    paperTitle: "Title without metadata.",
    authors: [],
    journal: "Unknown",
    year: 0,
    doi: "10.1/missing",
  }),
});
evidence.set("ctx-bbbbbbbbbbbb", {
  kind: "paper_chunk",
  canonicalId: "ctx-bbbbbbbbbbbb",
  result: paperResult("ctx-bbbbbbbbbbbb", "paper-known", {
    paperTitle: "Review title.",
    authors: ["Galindo RJ.", "Coauthor AB."],
    journal: "Nature Medicine",
    quartile: "Q1",
    doi: "10.1/known",
  }),
});

const assembled = assembleReport(
  "Citation-free abstract.",
  [
    {
      title: "Results",
      text: "## Results\n\nMissing metadata [ctx-aaaaaaaaaaaa]. Known metadata [ctx-bbbbbbbbbbbb].",
    },
  ],
  evidence,
  new Set(),
);
check("does not print Unknown placeholders", !assembled.text.includes("Unknown"));
check("does not emit duplicate periods", !assembled.text.includes(".."));
check(
  "omits absent author/journal but keeps DOI and n.d.",
  assembled.text.includes('[1] "Title without metadata." n.d. DOI: 10.1/missing'),
);
check(
  "formats author, title, journal, and DOI without a journal quartile",
  assembled.text.includes('[2] Galindo RJ et al. "Review title." *Nature Medicine*, 2024. DOI: 10.1/known'),
);
console.log("\n=== 4. Duplicate metadata enrichment ===");
const existingMetadata = {
  title: "Example paper with missing authors",
  titleFingerprint: computeTitleFingerprint("Example paper with missing authors", []),
  authors: "[]",
  year: 2024,
  journal: null,
  pmid: null,
  pmcid: null,
  volume: null,
  issue: null,
  pages: null,
  paperType: null,
  language: null,
  publisher: null,
};
const incomingMetadata: IngestionMetadata = {
  title: "Lower-priority replacement title",
  doi: "10.1/replacement",
  authors: ["Ryan DH", "Lingvay I"],
  year: 2025,
  journal: "Nature Medicine",
  abstract: "Replacement abstract",
  citationCount: 42,
  volume: "30",
  issue: "7",
  pages: "123-130",
  pmid: "12345678",
};
const enrichment = buildMissingWorkMetadataPatch(existingMetadata, incomingMetadata);
check("fills missing duplicate journal", enrichment.journal === "Nature Medicine");
check("fills empty duplicate authors", enrichment.authors === '["Ryan DH","Lingvay I"]');
check(
  "recomputes the derived title fingerprint after author enrichment",
  enrichment.titleFingerprint === computeTitleFingerprint(existingMetadata.title, incomingMetadata.authors),
);
check(
  "fills citation fields returned by the later provider",
  enrichment.volume === "30" && enrichment.issue === "7" && enrichment.pages === "123-130",
);
check("fills other stable bibliographic metadata", enrichment.pmid === "12345678");
check(
  "does not mutate identity or dynamic fields",
  !("title" in enrichment) && !("doi" in enrichment) && !("abstract" in enrichment) && !("citationCount" in enrichment),
);

const preserveExisting = buildMissingWorkMetadataPatch(
  {
    title: "Trusted existing paper",
    titleFingerprint: computeTitleFingerprint("Trusted existing paper", ["Trusted Author"]),
    authors: '["Trusted Author"]',
    year: 2023,
    journal: "Trusted Journal",
    pmid: "111",
    pmcid: "PMC111",
    volume: "1",
    issue: "2",
    pages: "3-4",
    paperType: "review",
    language: "en",
    publisher: "Trusted Publisher",
  },
  incomingMetadata,
);
check("does not overwrite any existing bibliographic value", Object.keys(preserveExisting).length === 0);

const paperRefs = assembled.references.filter((reference) => reference.kind === "paper");
check("frozen reference models missing journal as null", paperRefs[0]?.journal == null);
check(
  "frozen reference preserves source author metadata",
  paperRefs[1]?.authors.join("|") === "Galindo RJ.|Coauthor AB.",
);

console.log(`\n${failed === 0 ? "✅" : "❌"} ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
