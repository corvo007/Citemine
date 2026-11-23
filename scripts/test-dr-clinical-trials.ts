/**
 * Mechanical Phase 1b smoke test: run-scoped CT.gov caching, mixed evidence registration,
 * short-tag formatting, role exposure, and nct-* citation hygiene.
 *
 * Run: yarn tsx scripts/test-dr-clinical-trials.ts
 */

import { DomainEvidenceStore } from "@/Services/Query/DeepResearch/DomainEvidenceStore";
import { EVALUATOR_TOOLS, RESEARCH_AGENT_TOOLS, REVIEWER_TOOLS, WRITER_TOOLS } from "@/Services/Query/DeepResearch/ToolSpecs";
import { executeTool } from "@/Services/Query/DeepResearch/Tools";
import type { ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { assembleReport } from "@/Lib/Report/Assembly";
import { dropUnmappedCitations, extractCanonicalCitationIds } from "@/Lib/Report/CitationRepair";
import { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { nullReporter } from "@/Lib/Pipeline/ProgressReporter";
import type { ClinicalTrialDetail, SearchTrialsBody } from "@/Types/Domain";
import type { DrEvidenceItem } from "@/Types/DeepResearch";
import { initializeDatabase } from "@/DB/Seed";
import { sqlite } from "@/DB/Client";
import { getDrReportSource, insertQuery, updateQueryAnswer } from "@/Services/Query/QueryRepository";
import { getDrEvents, insertDrEvent } from "@/Services/Query/DeepResearch/DrEventRepository";

await initializeDatabase();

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

const detail: ClinicalTrialDetail = {
  nctId: "NCT01234567",
  title: "Randomized trial of ExampleDrug",
  phase: "PHASE3",
  status: "COMPLETED",
  studyType: "INTERVENTIONAL",
  conditions: ["Example disease"],
  interventions: ["ExampleDrug", "Placebo"],
  primaryOutcome: "Change in symptom score",
  enrollment: 240,
  startDate: "2022-01-01",
  completionDate: "2024-01-01",
  lastUpdate: "2025-01-15",
  leadSponsor: "Example University",
  briefSummary: "A randomized placebo-controlled efficacy and safety trial.",
  hasResults: true,
  url: "https://clinicaltrials.gov/study/NCT01234567",
  officialTitle: null,
  detailedDescription: null,
  eligibilityCriteria: "Adults with confirmed example disease.",
  sex: "ALL",
  minimumAge: "18 Years",
  maximumAge: "75 Years",
  healthyVolunteers: false,
  primaryOutcomes: [{ measure: "Change in symptom score", description: null, timeFrame: "Week 24" }],
  secondaryOutcomes: [],
  outcomeResults: [],
  adverseEvents: null,
};

let searchCalls = 0;
let detailCalls = 0;
const store = new DomainEvidenceStore({
  searchTrials: async () => {
    searchCalls++;
    return [detail];
  },
  getTrial: async () => {
    detailCalls++;
    return detail;
  },
  today: () => "2026-07-21",
});

console.log("=== 1. Search cache key includes all dimensions and normalizes status order ===");
const searchA: SearchTrialsBody = {
  condition: "Example disease",
  intervention: "ExampleDrug",
  status: ["COMPLETED", "RECRUITING"],
  pageSize: 10,
};
const searchB: SearchTrialsBody = {
  condition: "Example disease",
  intervention: "ExampleDrug",
  status: ["RECRUITING", "COMPLETED"],
  pageSize: 10,
};
const firstSearch = await store.searchTrials(searchA);
const secondSearch = await store.searchTrials(searchB);
await store.searchTrials({ ...searchA, phase: "PHASE3" });
check("first search is live", !firstSearch.cacheHit);
check("equivalent status ordering hits run cache", secondSearch.cacheHit);
check("different phase gets a distinct cache cell", searchCalls === 2, `calls=${searchCalls}`);
let defaultPageCalls = 0;
const defaultPageStore = new DomainEvidenceStore({
  searchTrials: async () => {
    defaultPageCalls++;
    return [detail];
  },
});
await defaultPageStore.searchTrials({ condition: "Example disease" });
const explicitDefaultPage = await defaultPageStore.searchTrials({ condition: "Example disease", pageSize: 20 });
check(
  "implicit and explicit default pageSize share one cache cell",
  explicitDefaultPage.cacheHit && defaultPageCalls === 1,
  `calls=${defaultPageCalls}`,
);

console.log("\n=== 2. Detail snapshot is frozen once and reused ===");
const firstDetail = await store.getTrialDetail("NCT01234567");
const secondDetail = await store.getTrialDetail("nct01234567");
check("first detail is live", !firstDetail.cacheHit);
check("second detail reuses frozen snapshot", secondDetail.cacheHit && detailCalls === 1, `calls=${detailCalls}`);
check("canonical id uses nct- prefix", firstDetail.evidence.canonicalId === "nct-NCT01234567");
check("access date is captured once", firstDetail.evidence.accessDate === "2026-07-21");
check(
  "handoff exposes reviewed NCT",
  store.handoffIndex().find((item) => item.kind === "clinical_trial")?.nctId === "NCT01234567",
);

console.log("\n=== 2b. Concurrent requests coalesce; failures remain retryable ===");
let releaseSearch: (() => void) | undefined;
const searchGate = new Promise<void>((resolve) => {
  releaseSearch = resolve;
});
let concurrentSearchCalls = 0;
const concurrentStore = new DomainEvidenceStore({
  searchTrials: async () => {
    concurrentSearchCalls++;
    await searchGate;
    return [detail];
  },
});
const concurrentA = concurrentStore.searchTrials(searchA);
const concurrentB = concurrentStore.searchTrials(searchA);
releaseSearch?.();
const [, concurrentSecond] = await Promise.all([concurrentA, concurrentB]);
check(
  "simultaneous identical searches share one upstream request",
  concurrentSearchCalls === 1 && concurrentSecond.cacheHit,
  `calls=${concurrentSearchCalls}`,
);

let retryAttempts = 0;
const retryStore = new DomainEvidenceStore({
  getTrial: async () => {
    retryAttempts++;
    if (retryAttempts === 1) throw new Error("transient failure");
    return detail;
  },
  today: () => "2026-07-21",
});
let firstFailed = false;
try {
  await retryStore.getTrialDetail(detail.nctId);
} catch {
  firstFailed = true;
}
const retried = await retryStore.getTrialDetail(detail.nctId);
check(
  "failed detail request is evicted and succeeds on retry",
  firstFailed && retryAttempts === 2 && !retried.cacheHit,
  `attempts=${retryAttempts}`,
);

console.log("\n=== 3. Writer tool registers mixed evidence and emits a short tag ===");
const evidenceRegistry = new Map<string, DrEvidenceItem>();
const writerCtx: ToolContext = {
  libraryId: "lib-test",
  queryId: "q-test",
  agentId: "writer-section-1",
  write: () => undefined,
  progress: nullReporter,
  allowedTools: new Set(WRITER_TOOLS.map((tool) => tool.name)),
  evidenceRegistry,
  domainEvidenceStore: store,
  shortTagRegistry: new ShortTagRegistry(),
  searchLibraryCache: new Map(),
};
const toolResult = await executeTool(
  { id: "tool-1", name: "get_trial_details", arguments: JSON.stringify({ nctId: "NCT01234567" }) },
  writerCtx,
);
check("tool output uses [E1]", toolResult.result.includes("[E1] Trial NCT01234567"));
check("mixed registry stores clinical_trial item", evidenceRegistry.get("nct-NCT01234567")?.kind === "clinical_trial");
check("tool reused frozen snapshot", toolResult.result.includes("no live request was made"));

console.log("\n=== 4. Role exposure + citation hygiene ===");
for (const [role, tools] of [
  ["researcher", RESEARCH_AGENT_TOOLS],
  ["evaluator", EVALUATOR_TOOLS],
  ["writer", WRITER_TOOLS],
  ["reviewer", REVIEWER_TOOLS],
] as const) {
  const names = new Set(tools.map((tool) => tool.name));
  check(`${role} has both CT.gov tools`, names.has("search_clinical_trials") && names.has("get_trial_details"));
}
const citationText = "Paper [ctx-abc123] and trial [nct-NCT01234567] support the claim; fake [nct-NCT99999999].";
check(
  "canonical extractor recognizes paper + trial",
  extractCanonicalCitationIds(citationText).join(",") === "ctx-abc123,nct-NCT01234567,nct-NCT99999999",
);
const cleaned = dropUnmappedCitations(citationText, new Set(["ctx-abc123", "nct-NCT01234567"]));
check("unmapped nct citation is dropped", !cleaned.includes("NCT99999999") && cleaned.includes("nct-NCT01234567"));

console.log("\n=== 5. Mixed report assembly numbers and freezes trial references ===");
evidenceRegistry.set("ctx-abc123", {
  kind: "paper_chunk",
  canonicalId: "ctx-abc123",
  result: {
    objectId: "ctx-abc123",
    paperId: "paper-1",
    chunkIndex: 0,
    content: "Paper evidence",
    score: 0.9,
    paperTitle: "Paper title",
    authors: ["A. Author"],
    journal: "Test Journal",
    year: 2025,
    doi: "10.1/test",
    impactFactor: 5,
    quartile: "Q1",
    chunkType: "text",
    pageNumber: 2,
    fullTextAvailable: true,
    fulltextSource: null,
  },
});
const assembly = assembleReport(
  "Citation-free abstract.",
  [{ title: "Results", text: "## Results\n\nPaper and trial agree [ctx-abc123][nct-NCT01234567]." }],
  evidenceRegistry,
  new Set(),
);
check("canonical paper/trial tags become numeric references", assembly.text.includes("[1][2]"));
check(
  "trial reference includes NCT link + access date",
  assembly.text.includes("[NCT01234567](https://clinicaltrials.gov/study/NCT01234567)") &&
    assembly.text.includes("Accessed 2026-07-21"),
);
check(
  "typed frozen trial snapshot is persisted in references",
  assembly.references[1]?.kind === "clinical_trial" && assembly.references[1].snapshot.nctId === "NCT01234567",
);

console.log("\n=== 6. Query + DR-event persistence round-trip preserves the frozen snapshot ===");
const persistenceQueryId = `phase1b-smoke-${Date.now()}`;
const decoyQueryId = `${persistenceQueryId}-decoy`;
insertQuery(persistenceQueryId, "Phase 1b persistence smoke", "deep_research", "default", "all", false);
insertQuery(decoyQueryId, "Different research question", "deep_research", "default", "all", false);
try {
  updateQueryAnswer(persistenceQueryId, assembly.text, assembly.references);
  updateQueryAnswer(decoyQueryId, "Decoy report", []);
  insertDrEvent(persistenceQueryId, "dr_writing_facts", {
    references: assembly.references,
    evidenceChunkIds: [],
  });

  const persisted = getDrReportSource(persistenceQueryId);
  const persistedTrial = persisted?.references?.find(
    (reference) =>
      reference != null && typeof reference === "object" && "kind" in reference && reference.kind === "clinical_trial",
  ) as { accessDate?: string; snapshot?: { nctId?: string } } | undefined;
  check(
    "queries.references survives JSON round-trip",
    persistedTrial?.accessDate === "2026-07-21" && persistedTrial.snapshot?.nctId === "NCT01234567",
  );
  const explicitSource = getDrReportSource(persistenceQueryId);
  check(
    "resume reference lookup is bound to the explicit query ID",
    explicitSource?.id === persistenceQueryId &&
      explicitSource.question === "Phase 1b persistence smoke" &&
      explicitSource.references.length === assembly.references.length,
  );
  let restoreRefetches = 0;
  const restoredStore = new DomainEvidenceStore({
    getTrial: async () => {
      restoreRefetches++;
      return detail;
    },
  });
  const restoredCount = restoredStore.restoreReportReferences(persisted?.references);
  const restoredDetail = await restoredStore.getTrialDetail("NCT01234567");
  check(
    "restored report snapshot is reused without a live refetch",
    restoredCount.clinicalTrials === 1 &&
      restoredCount.total === 1 &&
      restoredDetail.cacheHit &&
      restoreRefetches === 0,
  );

  const factEvent = getDrEvents(persistenceQueryId).find((event) => event.eventType === "dr_writing_facts");
  const factPayload = factEvent != null ? (JSON.parse(factEvent.data) as { references?: unknown[] }) : null;
  check(
    "persisted dr_writing_facts carries the same card payload for reconnect",
    Array.isArray(factPayload?.references) &&
      JSON.stringify(factPayload.references) === JSON.stringify(assembly.references),
  );
} finally {
  sqlite.prepare("DELETE FROM queries WHERE id = ?").run(persistenceQueryId);
  sqlite.prepare("DELETE FROM queries WHERE id = ?").run(decoyQueryId);
}

console.log(`\n${failed === 0 ? "✅" : "❌"} ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
