/**
 * Mechanical Phase 2 DR smoke test with injected FDA/RxNorm fixtures.
 *
 * Covers run-scoped identity/request coalescing, failure eviction, candidate-vs-selected SPL
 * semantics, FAERS query identity, role exposure, short tags, mixed-source report assembly, and
 * frozen-reference persistence/restore without network refetches.
 *
 * Run: yarn tsx scripts/test-dr-fda.ts
 */

import { initializeDatabase } from "@/DB/Seed";
import { sqlite } from "@/DB/Client";
import { nullReporter } from "@/Lib/Pipeline/ProgressReporter";
import { buildFdaSafetyQuerySpec } from "@/Providers/Domain/OpenFda";
import { labelerMatchesApplicant, parseDailyMedSpl } from "@/Providers/Domain/DailyMed";
import { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import type { ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { getDrEvents, insertDrEvent } from "@/Services/Query/DeepResearch/DrEventRepository";
import {
  canonicalFdaLabelId,
  canonicalFdaSafetyId,
  DomainEvidenceStore,
} from "@/Services/Query/DeepResearch/DomainEvidenceStore";
import { EVALUATOR_TOOLS, RESEARCH_AGENT_TOOLS, REVIEWER_TOOLS, WRITER_TOOLS } from "@/Services/Query/DeepResearch/ToolSpecs";
import { executeTool } from "@/Services/Query/DeepResearch/Tools";
import { assembleReport } from "@/Lib/Report/Assembly";
import { formatEvidenceUnitMap } from "@/Lib/Report/CitationMapping";
import { getDrReportSource, insertQuery, updateQueryAnswer } from "@/Services/Query/QueryRepository";
import { getDrugSafetyBodySchema } from "@/Types/Domain";
import type {
  ClinicalTrialDetail,
  DrugIdentity,
  FdaAdverseEventSummary,
  FdaDrugLabel,
  FdaDrugLabelLookup,
  GetDrugSafetyBody,
} from "@/Types/Domain";
import type { DrEvidenceItem } from "@/Types/DeepResearch";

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

const identity: DrugIdentity = {
  inputName: "ExampleDrug",
  matchedConcept: { rxcui: "111111", name: "ExampleDrug", tty: "IN" },
  ingredientGroups: [
    {
      ingredient: { rxcui: "111111", name: "ExampleDrug", tty: "IN" },
      preciseIngredients: [],
    },
  ],
  ingredients: [{ rxcui: "111111", name: "ExampleDrug", tty: "IN" }],
  queryScope: "ingredient",
  openFdaSearchField: "generic_name",
  openFdaSearchTerm: "ExampleDrug",
};

const semaglutideIdentity: DrugIdentity = {
  inputName: "semaglutide",
  matchedConcept: { rxcui: "1991302", name: "semaglutide", tty: "IN" },
  ingredientGroups: [
    {
      ingredient: { rxcui: "1991302", name: "semaglutide", tty: "IN" },
      preciseIngredients: [],
    },
  ],
  ingredients: [{ rxcui: "1991302", name: "semaglutide", tty: "IN" }],
  queryScope: "ingredient",
  openFdaSearchField: "generic_name",
  openFdaSearchTerm: "semaglutide",
};

const ozempicIdentity: DrugIdentity = {
  inputName: "Ozempic",
  matchedConcept: { rxcui: "1991311", name: "Ozempic", tty: "BN" },
  ingredientGroups: semaglutideIdentity.ingredientGroups,
  ingredients: [semaglutideIdentity.matchedConcept],
  queryScope: "brand",
  openFdaSearchField: "brand_name",
  openFdaSearchTerm: "Ozempic",
};

const labelSetId = "a1b2c3d4-e5f6-4789-8abc-def012345678";
const alternateLabelSetId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const label: FdaDrugLabel = {
  setId: labelSetId,
  splId: "spl-version-id",
  version: "7",
  effectiveTime: "20260701",
  applicationNumbers: ["NDA123456"],
  productTypes: ["HUMAN PRESCRIPTION DRUG"],
  brandNames: ["ExampleBrand"],
  genericNames: ["ExampleDrug"],
  substanceNames: ["EXAMPLEDRUG"],
  manufacturers: ["Example Pharma"],
  routes: ["ORAL"],
  productRxcuis: ["222222"],
  dailymedUrl: `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${labelSetId}`,
  applicant: null,
  labelerIsApplicant: null,
  datasetLastUpdated: "2026-07-01",
  sourceUrl: `https://api.fda.gov/drug/label.json?search=set_id%3A%22${labelSetId}%22&limit=1`,
  sections: {
    boxed_warning: ["Example boxed warning."],
    indications_and_usage: ["ExampleDrug is indicated for Example disease."],
    adverse_reactions: ["Example adverse reactions were reported."],
  },
};

const labelLookup: FdaDrugLabelLookup = {
  status: "candidates",
  identity,
  candidates: [
    {
      setId: labelSetId,
      splId: label.splId,
      version: label.version,
      effectiveTime: label.effectiveTime,
      applicationNumbers: label.applicationNumbers,
      productTypes: label.productTypes,
      brandNames: label.brandNames,
      genericNames: label.genericNames,
      substanceNames: label.substanceNames,
      manufacturers: label.manufacturers,
      routes: label.routes,
      productRxcuis: label.productRxcuis,
      dailymedUrl: label.dailymedUrl,
      applicant: null,
      labelerIsApplicant: null,
    },
    {
      setId: alternateLabelSetId,
      splId: "alternate-spl-id",
      version: "2",
      effectiveTime: "20260601",
      applicationNumbers: ["NDA123456"],
      productTypes: ["HUMAN PRESCRIPTION DRUG"],
      brandNames: ["ExampleBrand"],
      genericNames: ["ExampleDrug"],
      substanceNames: ["EXAMPLEDRUG"],
      manufacturers: ["Alternate Labeler"],
      routes: ["ORAL"],
      productRxcuis: ["333333"],
      dailymedUrl: `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${alternateLabelSetId}`,
      applicant: null,
      labelerIsApplicant: null,
    },
  ],
  totalMatches: 2,
  datasetLastUpdated: "2026-07-01",
  sourceUrl: "https://api.fda.gov/drug/label.json?search=openfda.generic_name.exact%3A%22ExampleDrug%22&limit=20",
};

function makeSafety(params: GetDrugSafetyBody, resolvedIdentity: DrugIdentity = identity): FdaAdverseEventSummary {
  const query = buildFdaSafetyQuerySpec(resolvedIdentity, params);
  const encoded = encodeURIComponent(
    JSON.stringify({
      rxcui: query.identity.matchedConcept.rxcui,
      terms: query.searchTerms,
      startDate: query.startDate,
      endDate: query.endDate,
    }),
  );
  const base = `https://api.fda.gov/drug/event.json?search=${encoded}`;
  return {
    identity: resolvedIdentity,
    query,
    totalReportCount: 120,
    seriousReportCount: 45,
    deathReportCount: 6,
    topReactions: [
      { term: "HEADACHE", reportCount: 30 },
      { term: "NAUSEA", reportCount: 18 },
    ],
    datasetLastUpdated: "2026-06-30",
    sourceUrls: {
      allReports: `${base}&limit=1`,
      seriousReports: `${base}&serious=1&limit=1`,
      deathReports: `${base}&death=1&limit=1`,
      reactionCounts: `${base}&count=patient.reaction.reactionmeddrapt.exact&limit=10`,
    },
  };
}

const safetyParams: GetDrugSafetyBody = {
  drugName: "ExampleDrug",
  startDate: "2025-01-01",
  endDate: "2025-12-31",
};
const safety = makeSafety(safetyParams);

const trial: ClinicalTrialDetail = {
  nctId: "NCT01234567",
  title: "Randomized trial of ExampleDrug",
  acronym: "EXAMPLE",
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
  linkedPublications: [],
};

console.log("=== 1. Identity and FDA result caches include the right semantic dimensions ===");
let identityCalls = 0;
let labelLookupCalls = 0;
let labelDetailCalls = 0;
let safetyCalls = 0;
let trialCalls = 0;
const store = new DomainEvidenceStore({
  searchTrials: async () => [trial],
  getTrial: async () => {
    trialCalls++;
    return trial;
  },
  resolveDrug: async () => {
    identityCalls++;
    return identity;
  },
  findDrugLabels: async () => {
    labelLookupCalls++;
    return labelLookup;
  },
  getDrugLabel: async (setId) => {
    labelDetailCalls++;
    return setId.toLowerCase() === labelSetId.toLowerCase() ? label : null;
  },
  getDrugSafety: async (resolvedIdentity, params) => {
    safetyCalls++;
    return makeSafety(params, resolvedIdentity);
  },
  today: () => "2026-07-23",
});

const candidateA = await store.getDrugLabel({ drugName: " ExampleDrug " });
const candidateB = await store.getDrugLabel({ drugName: "exampledrug" });
check(
  "equivalent drug-name lookups reuse identity and label-discovery caches",
  identityCalls === 1 && labelLookupCalls === 1 && candidateB.cacheHit,
  `identity=${identityCalls}, lookup=${labelLookupCalls}`,
);
check(
  "ambiguous label discovery stays non-citeable until one set is selected",
  candidateA.lookup.status === "candidates" && candidateA.evidence == null && store.list().length === 0,
);

const selectedA = await store.getDrugLabel({ setId: labelSetId.toUpperCase() });
const selectedB = await store.getDrugLabel({ setId: labelSetId });
check(
  "explicit setId freezes one label and reuses it case-insensitively",
  !selectedA.cacheHit && selectedB.cacheHit && labelDetailCalls === 1 && selectedA.evidence != null,
  `detail=${labelDetailCalls}`,
);
check(
  "selected label retains the discovery identity and canonical fda-label id",
  selectedA.evidence?.identity?.matchedConcept.rxcui === identity.matchedConcept.rxcui &&
    selectedA.evidence.canonicalId === canonicalFdaLabelId(labelSetId),
  selectedA.evidence?.canonicalId,
);

const safetyA = await store.getDrugSafety(safetyParams);
const safetyB = await store.getDrugSafety({
  ...safetyParams,
  drugName: "exampledrug",
});
check(
  "equivalent FAERS calls reuse normalized identity/query cache",
  !safetyA.cacheHit && safetyB.cacheHit && identityCalls === 1 && safetyCalls === 1,
  `identity=${identityCalls}, safety=${safetyCalls}`,
);
check(
  "FAERS canonical id is opaque, stable, and source-specific",
  safetyA.evidence?.canonicalId === canonicalFdaSafetyId(safety.query) &&
    /^fda-faers-[a-f0-9]{16}$/u.test(safetyA.evidence?.canonicalId ?? "") &&
    !(safetyA.evidence?.canonicalId ?? "").toLowerCase().includes("exampledrug"),
  safetyA.evidence?.canonicalId,
);

const resolvedNames: string[] = [];
const scopeStore = new DomainEvidenceStore({
  resolveDrug: async (name) => {
    resolvedNames.push(name.trim().toLowerCase());
    return name.trim().toLowerCase() === "ozempic" ? ozempicIdentity : semaglutideIdentity;
  },
  getDrugSafety: async (resolvedIdentity, params) => makeSafety(params, resolvedIdentity),
});
await scopeStore.getDrugSafety({ drugName: "Ozempic" });
const ingredientAfterBrand = await scopeStore.getDrugSafety({ drugName: "semaglutide" });
check(
  "brand discovery does not poison a later ingredient identity through ingredient aliases",
  resolvedNames.join(",") === "ozempic,semaglutide" &&
    ingredientAfterBrand.evidence?.snapshot.identity.queryScope === "ingredient",
  `resolved=${resolvedNames.join(",")}, scope=${ingredientAfterBrand.evidence?.snapshot.identity.queryScope}`,
);

let restoredIngredientResolves = 0;
const restoredScopeStore = new DomainEvidenceStore({
  resolveDrug: async () => {
    restoredIngredientResolves++;
    return semaglutideIdentity;
  },
  getDrugSafety: async (resolvedIdentity, params) => makeSafety(params, resolvedIdentity),
});
restoredScopeStore.restoreReportReferences([
  {
    kind: "fda_safety",
    accessDate: "2026-07-23",
    snapshot: makeSafety({ drugName: "Ozempic" }, ozempicIdentity),
  },
]);
const ingredientAfterRestore = await restoredScopeStore.getDrugSafety({ drugName: "semaglutide" });
check(
  "restoring a brand snapshot does not alias its ingredient to the brand scope",
  restoredIngredientResolves === 1 && ingredientAfterRestore.evidence?.snapshot.identity.queryScope === "ingredient",
  `resolves=${restoredIngredientResolves}, scope=${ingredientAfterRestore.evidence?.snapshot.identity.queryScope}`,
);

console.log("\n=== 2. Concurrent calls coalesce; failed requests are evicted instead of masked ===");
let releaseIdentity: (() => void) | undefined;
const identityGate = new Promise<void>((resolve) => {
  releaseIdentity = resolve;
});
let concurrentIdentityCalls = 0;
let concurrentLookupCalls = 0;
const concurrentStore = new DomainEvidenceStore({
  resolveDrug: async () => {
    concurrentIdentityCalls++;
    await identityGate;
    return identity;
  },
  findDrugLabels: async () => {
    concurrentLookupCalls++;
    return labelLookup;
  },
});
const concurrentA = concurrentStore.getDrugLabel({ drugName: "ExampleDrug" });
const concurrentB = concurrentStore.getDrugLabel({ drugName: "exampledrug" });
releaseIdentity?.();
const [, concurrentSecond] = await Promise.all([concurrentA, concurrentB]);
check(
  "simultaneous equivalent calls share both identity and label lookup requests",
  concurrentIdentityCalls === 1 && concurrentLookupCalls === 1 && concurrentSecond.cacheHit,
  `identity=${concurrentIdentityCalls}, lookup=${concurrentLookupCalls}`,
);

let identityAttempts = 0;
const identityRetryStore = new DomainEvidenceStore({
  resolveDrug: async () => {
    identityAttempts++;
    if (identityAttempts === 1) throw new Error("transient RxNorm failure");
    return identity;
  },
  findDrugLabels: async () => labelLookup,
});
let identityFailed = false;
try {
  await identityRetryStore.getDrugLabel({ drugName: "ExampleDrug" });
} catch {
  identityFailed = true;
}
await identityRetryStore.getDrugLabel({ drugName: "ExampleDrug" });
check(
  "failed identity request is evicted and can retry the real provider",
  identityFailed && identityAttempts === 2,
  `attempts=${identityAttempts}`,
);

let lookupAttempts = 0;
const lookupRetryStore = new DomainEvidenceStore({
  resolveDrug: async () => identity,
  findDrugLabels: async () => {
    lookupAttempts++;
    if (lookupAttempts === 1) throw new Error("transient openFDA label failure");
    return labelLookup;
  },
});
let lookupFailed = false;
try {
  await lookupRetryStore.getDrugLabel({ drugName: "ExampleDrug" });
} catch {
  lookupFailed = true;
}
await lookupRetryStore.getDrugLabel({ drugName: "ExampleDrug" });
check(
  "failed label-discovery request is evicted and retryable",
  lookupFailed && lookupAttempts === 2,
  `attempts=${lookupAttempts}`,
);

let safetyAttempts = 0;
const safetyRetryStore = new DomainEvidenceStore({
  resolveDrug: async () => identity,
  getDrugSafety: async (resolvedIdentity, params) => {
    safetyAttempts++;
    if (safetyAttempts === 1) throw new Error("transient FAERS failure");
    return makeSafety(params, resolvedIdentity);
  },
});
let safetyFailed = false;
try {
  await safetyRetryStore.getDrugSafety(safetyParams);
} catch {
  safetyFailed = true;
}
await safetyRetryStore.getDrugSafety(safetyParams);
check(
  "failed FAERS request is evicted and retryable",
  safetyFailed && safetyAttempts === 2,
  `attempts=${safetyAttempts}`,
);

console.log("\n=== 3. FAERS identity hash changes when any material query dimension changes ===");
const baseSpec = buildFdaSafetyQuerySpec(identity, safetyParams);
const equivalentSpec = buildFdaSafetyQuerySpec(identity, {
  ...safetyParams,
  drugName: "exampledrug",
});
const changedStart = buildFdaSafetyQuerySpec(identity, { ...safetyParams, startDate: "2024-01-01" });
const changedEnd = buildFdaSafetyQuerySpec(identity, { ...safetyParams, endDate: "2026-01-01" });
const alternateIdentity: DrugIdentity = {
  ...identity,
  matchedConcept: { ...identity.matchedConcept, rxcui: "999999" },
  ingredientGroups: [
    {
      ingredient: { ...identity.ingredientGroups[0]!.ingredient, rxcui: "999999" },
      preciseIngredients: [],
    },
  ],
  ingredients: [{ ...identity.ingredients[0]!, rxcui: "999999" }],
};
const changedIdentity = buildFdaSafetyQuerySpec(alternateIdentity, safetyParams);
const changedIngredientIdentity = buildFdaSafetyQuerySpec(
  {
    ...identity,
    ingredientGroups: [
      {
        ingredient: identity.ingredientGroups[0]!.ingredient,
        preciseIngredients: [{ rxcui: "888888", name: "ExampleSalt", tty: "PIN" }],
      },
    ],
    ingredients: [...identity.ingredients, { rxcui: "888888", name: "ExampleSalt", tty: "PIN" }],
  },
  safetyParams,
);
const changedSearchScope = buildFdaSafetyQuerySpec(
  {
    ...identity,
    queryScope: "brand",
    openFdaSearchField: "brand_name",
    openFdaSearchTerm: "ExampleBrand",
  },
  safetyParams,
);
const baseId = canonicalFdaSafetyId(baseSpec);
check("case/whitespace-equivalent query gets the same canonical id", canonicalFdaSafetyId(equivalentSpec) === baseId);
check(
  "date, RxCUI/ingredients, and openFDA search scope occupy distinct cache-key cells",
  new Set([
    baseId,
    canonicalFdaSafetyId(changedStart),
    canonicalFdaSafetyId(changedEnd),
    canonicalFdaSafetyId(changedIdentity),
    canonicalFdaSafetyId(changedIngredientIdentity),
    canonicalFdaSafetyId(changedSearchScope),
  ]).size === 6,
);
check(
  "FAERS dates use strict calendar validation and unsupported indication filtering is rejected",
  getDrugSafetyBodySchema.safeParse({ drugName: "ExampleDrug", startDate: "2024-02-29" }).success &&
    !getDrugSafetyBodySchema.safeParse({ drugName: "ExampleDrug", startDate: "2025-02-29" }).success &&
    !getDrugSafetyBodySchema.safeParse({ drugName: "ExampleDrug", startDate: "2025-02-31" }).success &&
    !getDrugSafetyBodySchema.safeParse({ drugName: "ExampleDrug", indication: "Example disease" }).success,
);

console.log("\n=== 4. All evidence roles expose FDA tools; cite-ready snapshots receive E# tags ===");
for (const [role, tools] of [
  ["researcher", RESEARCH_AGENT_TOOLS],
  ["evaluator", EVALUATOR_TOOLS],
  ["writer", WRITER_TOOLS],
  ["reviewer", REVIEWER_TOOLS],
] as const) {
  const names = new Set(tools.map((tool) => tool.name));
  check(`${role} has both FDA tools`, names.has("get_drug_label") && names.has("get_drug_safety"));
}

const evidenceRegistry = new Map<string, DrEvidenceItem>();
const shortTags = new ShortTagRegistry();
const writerCtx: ToolContext = {
  libraryId: "lib-fda-test",
  queryId: "q-fda-test",
  agentId: "writer-section-1",
  write: () => undefined,
  progress: nullReporter,
  allowedTools: new Set(WRITER_TOOLS.map((tool) => tool.name)),
  evidenceRegistry,
  domainEvidenceStore: store,
  shortTagRegistry: shortTags,
  searchLibraryCache: new Map(),
};
const labelTool = await executeTool(
  { id: "tool-label", name: "get_drug_label", arguments: JSON.stringify({ setId: labelSetId }) },
  writerCtx,
);
const safetyTool = await executeTool(
  { id: "tool-safety", name: "get_drug_safety", arguments: JSON.stringify(safetyParams) },
  writerCtx,
);
const trialTool = await executeTool(
  { id: "tool-trial", name: "get_trial_details", arguments: JSON.stringify({ nctId: trial.nctId }) },
  writerCtx,
);
check(
  "selected label receives the first section-local short tag",
  labelTool.result.includes("[E1] FDA label snapshot"),
);
check("FAERS snapshot receives the next short tag", safetyTool.result.includes("[E2] FAERS signal snapshot"));
check("trial shares the same section-local E# namespace", trialTool.result.includes("[E3] Trial NCT01234567"));
check(
  "only cite-ready label/safety/trial snapshots enter the mixed registry",
  evidenceRegistry.get(canonicalFdaLabelId(labelSetId))?.kind === "fda_label" &&
    evidenceRegistry.get(canonicalFdaSafetyId(safety.query))?.kind === "fda_safety" &&
    evidenceRegistry.get("nct-NCT01234567")?.kind === "clinical_trial",
);

console.log("\n=== 5. Mixed paper + trial + label + FAERS assembly produces typed frozen references ===");
evidenceRegistry.set("ctx-paper-example", {
  kind: "paper_chunk",
  canonicalId: "ctx-paper-example",
  result: {
    objectId: "ctx-paper-example",
    paperId: "paper-example",
    chunkIndex: 0,
    content: "Peer-reviewed paper evidence.",
    score: 0.95,
    paperTitle: "ExampleDrug randomized evidence",
    authors: ["A. Author", "B. Author"],
    journal: "Journal of Example Medicine",
    year: 2025,
    doi: "10.1234/example.2025.1",
    impactFactor: 8,
    quartile: "Q1",
    chunkType: "text",
    pageNumber: 3,
    fullTextAvailable: true,
    fulltextSource: null,
  },
});
const labelCanonicalId = canonicalFdaLabelId(labelSetId);
const safetyCanonicalId = canonicalFdaSafetyId(safety.query);
const assembly = assembleReport(
  "Citation-free abstract.",
  [
    {
      title: "Integrated Evidence",
      text: `## Integrated Evidence\n\nThe paper, registered trial, regulatory label, and spontaneous-report signal address different evidentiary roles [ctx-paper-example][nct-NCT01234567][${labelCanonicalId}][${safetyCanonicalId}].`,
    },
  ],
  evidenceRegistry,
  new Set(),
);
check("four source kinds remap to one continuous numeric citation cluster", assembly.text.includes("[1][2][3][4]"));
check(
  "assembled references preserve source-specific discriminated unions",
  assembly.references.map((reference) => reference.kind).join(",") === "paper,clinical_trial,fda_label,fda_safety",
);
check(
  "FDA references render human-facing label and reproducible FAERS provenance",
  assembly.text.includes("U.S. Food and Drug Administration labeling record") &&
    assembly.text.includes("openFDA FAERS") &&
    assembly.text.includes("Reproducible query") &&
    assembly.text.includes(
      'Query scope: ingredient; substance_name exact "EXAMPLEDRUG"; report dates 2025-01-01 to 2025-12-31.',
    ),
);
const evidenceUnitMap = formatEvidenceUnitMap(evidenceRegistry);
check(
  "review evidence map makes each FAERS estimand and count explicit",
  evidenceUnitMap.includes(`FAERS queryUnit:${safetyCanonicalId}`) &&
    evidenceUnitMap.includes("scope: ingredient, substance_name.exact EXAMPLEDRUG") &&
    evidenceUnitMap.includes("report dates: 2025-01-01 to 2025-12-31") &&
    evidenceUnitMap.includes("matching reports: 120"),
);
check(
  "assembled report contains no canonical or E# implementation tags",
  !/\[(?:E\d+|ctx-[^\]]+|nct-[^\]]+|fda-(?:label|faers)-[^\]]+)\]/iu.test(assembly.text),
);

console.log("\n=== 6. Query/event persistence and restore reuse all frozen domain snapshots ===");
const persistenceQueryId = `phase2-fda-smoke-${Date.now()}`;
insertQuery(persistenceQueryId, "Phase 2 FDA persistence smoke", "deep_research", "default", "all", false);
try {
  updateQueryAnswer(persistenceQueryId, assembly.text, assembly.references);
  insertDrEvent(persistenceQueryId, "dr_writing_facts", {
    references: assembly.references,
    evidenceChunkIds: [],
  });

  const persisted = getDrReportSource(persistenceQueryId);
  check(
    "queries.references preserves the complete four-kind frozen payload",
    persisted?.references
      .map((reference) =>
        reference != null && typeof reference === "object" && "kind" in reference ? reference.kind : "invalid",
      )
      .join(",") === "paper,clinical_trial,fda_label,fda_safety",
  );

  let restoreTrialFetches = 0;
  let restoreIdentityFetches = 0;
  let restoreLabelFetches = 0;
  let restoreSafetyFetches = 0;
  const restoredStore = new DomainEvidenceStore({
    getTrial: async () => {
      restoreTrialFetches++;
      return trial;
    },
    resolveDrug: async () => {
      restoreIdentityFetches++;
      return identity;
    },
    getDrugLabel: async () => {
      restoreLabelFetches++;
      return label;
    },
    getDrugSafety: async () => {
      restoreSafetyFetches++;
      return safety;
    },
  });
  const restoredCounts = restoredStore.restoreReportReferences(persisted?.references);
  const restoredTrial = await restoredStore.getTrialDetail(trial.nctId);
  const restoredLabel = await restoredStore.getDrugLabel({ setId: labelSetId });
  const restoredSafety = await restoredStore.getDrugSafety(safetyParams);
  check(
    "restore hydrates one trial, one label, and one FAERS snapshot",
    restoredCounts.clinicalTrials === 1 &&
      restoredCounts.fdaLabels === 1 &&
      restoredCounts.fdaSafety === 1 &&
      restoredCounts.total === 3,
    JSON.stringify(restoredCounts),
  );
  check(
    "restored snapshots are served without RxNorm, CT.gov, label, or FAERS refetches",
    restoredTrial.cacheHit &&
      restoredLabel.cacheHit &&
      restoredSafety.cacheHit &&
      restoreTrialFetches === 0 &&
      restoreIdentityFetches === 0 &&
      restoreLabelFetches === 0 &&
      restoreSafetyFetches === 0,
    `trial=${restoreTrialFetches}, identity=${restoreIdentityFetches}, label=${restoreLabelFetches}, safety=${restoreSafetyFetches}`,
  );

  const invalidDateSnapshot = structuredClone(safety);
  const legacySnapshot = structuredClone(safety);
  legacySnapshot.query.searchField = "generic_name";
  const legacyRestoreCounts = new DomainEvidenceStore().restoreReportReferences([
    { kind: "fda_safety", accessDate: "2026-07-23", snapshot: legacySnapshot },
  ]);
  check(
    "legacy generic-name snapshots remain readable and cannot collide with substance-name queries",
    legacyRestoreCounts.fdaSafety === 1 &&
      canonicalFdaSafetyId(legacySnapshot.query) !== canonicalFdaSafetyId(safety.query),
  );
  invalidDateSnapshot.query.startDate = "2025-02-31";
  const emptySnapshot = {
    ...safety,
    totalReportCount: 0,
    seriousReportCount: 0,
    deathReportCount: 0,
    topReactions: [],
  };
  const emptyStore = new DomainEvidenceStore();
  const emptyRestore = emptyStore.restoreReportReferences([
    { kind: "fda_safety", accessDate: "2026-07-23", snapshot: emptySnapshot },
  ]);
  const emptyEvidence = emptyStore.get(canonicalFdaSafetyId(emptySnapshot.query));
  check(
    "empty query snapshots survive restore with readable scope and coverage",
    emptyRestore.fdaSafety === 1 &&
      emptyEvidence != null &&
      emptyStore.formatForAgent(emptyEvidence).includes("No report records matched this exact query scope"),
  );
  const invalidRestoreCounts = new DomainEvidenceStore().restoreReportReferences([
    { kind: "fda_safety", accessDate: "2026-07-23", snapshot: invalidDateSnapshot },
  ]);
  check(
    "restore rejects a persisted FAERS snapshot with an impossible calendar date",
    invalidRestoreCounts.fdaSafety === 0 && invalidRestoreCounts.total === 0,
    JSON.stringify(invalidRestoreCounts),
  );

  const explicitSource = getDrReportSource(persistenceQueryId);
  check(
    "resume source lookup stays bound to the explicit query and all references",
    explicitSource?.id === persistenceQueryId && explicitSource.references.length === assembly.references.length,
  );
  const facts = getDrEvents(persistenceQueryId).find((event) => event.eventType === "dr_writing_facts");
  const factPayload = facts != null ? (JSON.parse(facts.data) as { references?: unknown[] }) : null;
  check(
    "dr_writing_facts reconnect payload exactly matches queries.references",
    Array.isArray(factPayload?.references) &&
      JSON.stringify(factPayload.references) === JSON.stringify(persisted?.references),
  );
} finally {
  sqlite.prepare("DELETE FROM queries WHERE id = ?").run(persistenceQueryId);
}

check("trial fixture was fetched once before persistence restore", trialCalls === 1, `calls=${trialCalls}`);

// 2026-10-24: openFDA held only repackager copies of the Ozempic and Wegovy labels; the applicant's
// current SPL is read from DailyMed. Labeler/applicant names differ in form ("NOVO" in Drugs@FDA).
check(
  "labeler matches applicant by first significant word, and a repackager does not",
  labelerMatchesApplicant("Novo Nordisk Pharmaceutical Industries, LP", "NOVO") &&
    labelerMatchesApplicant("Eli Lilly and Company", "ELI LILLY AND CO") &&
    !labelerMatchesApplicant("A-S Medication Solutions", "NOVO"),
);
const splXml = `<?xml version="1.0"?><document xmlns="urn:hl7-org:v3">
<id root="spl-1"/><code code="34391-3" displayName="HUMAN PRESCRIPTION DRUG LABEL"/>
<effectiveTime value="20260618"/><setId root="set-1"/><versionNumber value="19"/>
<author><assignedEntity><representedOrganization><name>Novo Nordisk Pharmaceutical Industries, LP</name></representedOrganization></assignedEntity></author>
<component><structuredBody>
<component><section><code code="48780-1"/><subject><manufacturedProduct><manufacturedProduct><name>WEGOVY</name>
<asEntityWithGeneric><genericMedicine><name>semaglutide</name></genericMedicine></asEntityWithGeneric>
<ingredient classCode="ACTIM"><ingredientSubstance><name>SEMAGLUTIDE</name></ingredientSubstance></ingredient>
</manufacturedProduct><consumedIn><substanceAdministration><routeCode displayName="SUBCUTANEOUS"/></substanceAdministration></consumedIn>
<subjectOf><approval><id extension="NDA215256"/></approval></subjectOf></manufacturedProduct></subject></section></component>
<component><section><code code="34067-9"/><title>1 INDICATIONS AND USAGE</title><excerpt><highlight><text><paragraph>Highlights copy</paragraph></text></highlight></excerpt>
<text><paragraph>WEGOVY is indicated to reduce the risk of major adverse cardiovascular events.</paragraph></text></section></component>
</structuredBody></component></document>`;
const spl = parseDailyMedSpl(splXml, "set-1", "https://dailymed.nlm.nih.gov/dailymed/services/v2/spls/set-1.xml");
check(
  "a DailyMed SPL normalizes to the openFDA label structure, without the highlights excerpt",
  spl?.labelSource === "dailymed" &&
    spl.version === "19" &&
    spl.effectiveTime === "20260618" &&
    spl.applicationNumbers.join(",") === "NDA215256" &&
    spl.brandNames.join(",") === "WEGOVY" &&
    spl.substanceNames.join(",") === "SEMAGLUTIDE" &&
    spl.manufacturers[0] === "Novo Nordisk Pharmaceutical Industries, LP" &&
    spl.routes.join(",") === "SUBCUTANEOUS" &&
    (spl.sections.indications_and_usage?.[0] ?? "").includes("reduce the risk of major adverse cardiovascular events") &&
    !(spl.sections.indications_and_usage?.[0] ?? "").includes("Highlights copy"),
  JSON.stringify(spl?.sections),
);

console.log(`\n${failed === 0 ? "✓" : "✗"} ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
