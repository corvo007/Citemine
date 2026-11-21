/**
 * Live Phase 2 smoke test for RxNorm identity normalization and openFDA label/FAERS clients.
 *
 * This intentionally calls the public APIs. Assertions cover stable contracts and relationships,
 * never volatile result counts or a permanently fixed "first" label set.
 *
 * Run: yarn tsx scripts/test-openfda.ts
 */

import "dotenv/config";
import { NotFoundError } from "@/Lib/Errors/ApiError";
import {
  buildFdaSafetyQuerySpec,
  getDrugLabelBySetId,
  lookupDrugLabel,
  lookupDrugSafety,
} from "@/Providers/Domain/OpenFda";
import { formatDrugLabelLookup } from "@/Providers/Domain/OpenFdaFormat";
import { resolveDrugIdentity } from "@/Providers/Domain/RxNorm";
import { fdaAdverseEventSummarySchema, fdaDrugLabelSchema, getDrugSafetyBodySchema } from "@/Types/Domain";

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

console.log("=== 1. RxNorm exact ingredient, brand, and unknown-name behavior ===");
const aspirin = await resolveDrugIdentity("aspirin");
check(
  "exact ingredient resolves to an ingredient-scoped identity",
  aspirin?.queryScope === "ingredient" &&
    aspirin.openFdaSearchField === "generic_name" &&
    aspirin.ingredients.some((ingredient) => ingredient.tty === "IN"),
  aspirin == null ? "null" : `${aspirin.matchedConcept.name} (${aspirin.matchedConcept.tty})`,
);

const lipitor = await resolveDrugIdentity("Lipitor");
check(
  "brand resolves without being collapsed into its ingredient",
  lipitor?.queryScope === "brand" &&
    lipitor.openFdaSearchField === "brand_name" &&
    lipitor.matchedConcept.tty === "BN" &&
    lipitor.ingredients.some((ingredient) => ingredient.name.toLowerCase().includes("atorvastatin")),
  lipitor == null
    ? "null"
    : `${lipitor.matchedConcept.name} -> ${lipitor.ingredients.map((item) => item.name).join(", ")}`,
);

const lipitorLabel = await lookupDrugLabel({ drugName: "Lipitor" });
check(
  "label discovery preserves source-specific brand casing",
  lipitorLabel.status !== "not_found",
  `status=${lipitorLabel.status}`,
);
const lipitorSafety = await lookupDrugSafety({
  drugName: "Lipitor",
  startDate: "2025-01-01",
  endDate: "2025-12-31",
});
check(
  "FAERS brand exact matching uses the dataset's uppercase indexing instead of SPL label casing",
  lipitorSafety != null &&
    lipitorSafety.query.searchField === "brand_name" &&
    lipitorSafety.query.searchTerms.length === 1 &&
    lipitorSafety.query.searchTerms[0] === "LIPITOR" &&
    lipitorSafety.totalReportCount > 0,
  lipitorSafety == null
    ? "null"
    : `${lipitorSafety.query.searchTerms.join(" | ")}; total=${lipitorSafety.totalReportCount}`,
);

const metformin = await resolveDrugIdentity("metformin");
check(
  "ingredient identity retains precise salt relations without replacing the requested IN concept",
  metformin?.matchedConcept.tty === "IN" &&
    metformin.openFdaSearchTerm === "metformin" &&
    metformin.ingredients.some((ingredient) => ingredient.tty === "PIN"),
  metformin == null
    ? "null"
    : `${metformin.openFdaSearchTerm}; related=${metformin.ingredients.map((item) => item.name).join(", ")}`,
);
const metforminLabel = await lookupDrugLabel({ drugName: "metformin" });
check(
  "ingredient label discovery expands the base IN and precise salt group through substance-name exact clauses",
  metforminLabel.status === "candidates" &&
    (new URL(metforminLabel.sourceUrl).searchParams.get("search") ?? "").includes("METFORMIN HYDROCHLORIDE") &&
    metforminLabel.totalMatches > 5,
  `status=${metforminLabel.status}`,
);
const metforminSafetySpec = metformin == null ? null : buildFdaSafetyQuerySpec(metformin, { drugName: "metformin" });
check(
  "single-ingredient FAERS query uses substance names and retains base and precise variants",
  metforminSafetySpec?.searchField === "substance_name" &&
    metforminSafetySpec.searchTerms.includes("METFORMIN") &&
    metforminSafetySpec.searchTerms.includes("METFORMIN HYDROCHLORIDE"),
  metforminSafetySpec?.searchTerms.join(" | "),
);

const combination = await resolveDrugIdentity("sulfamethoxazole / trimethoprim");
const combinationLabel = await lookupDrugLabel({ drugName: "sulfamethoxazole / trimethoprim" });
check(
  "RxNorm MIN identity keeps ingredient groups and label discovery requires every substance group",
  combination?.matchedConcept.tty === "MIN" &&
    combination.ingredientGroups.length === 2 &&
    combinationLabel.status === "candidates" &&
    (new URL(combinationLabel.sourceUrl).searchParams.get("search") ?? "").includes(" AND "),
  `${combination?.matchedConcept.tty ?? "null"}; ${combinationLabel.status}`,
);
const normalizedCombination = await resolveDrugIdentity("amoxicillin clavulanate");
check(
  "normalized combination input without a slash still resolves to an MIN identity",
  normalizedCombination?.matchedConcept.tty === "MIN" && normalizedCombination.ingredientGroups.length === 2,
  normalizedCombination == null
    ? "null"
    : `${normalizedCombination.matchedConcept.name} (${normalizedCombination.matchedConcept.tty})`,
);
let combinationSafetyRejected = false;
if (combination != null) {
  try {
    buildFdaSafetyQuerySpec(combination, { drugName: combination.inputName });
  } catch {
    combinationSafetyRejected = true;
  }
}
check(
  "multi-ingredient FAERS query is rejected instead of cross-matching separate patient.drug entries",
  combinationSafetyRejected,
);

const acetaminophenLabel = await lookupDrugLabel({ drugName: "acetaminophen" });
const monographCandidate =
  acetaminophenLabel.status === "candidates"
    ? acetaminophenLabel.candidates.find((candidate) =>
        candidate.applicationNumbers.some((number) => /^M\d+/u.test(number)),
      )
    : undefined;
check(
  "SPL candidates preserve OTC product type and monograph context instead of implying individual approval",
  monographCandidate?.productTypes.some((type) => type.includes("OTC")) === true &&
    formatDrugLabelLookup(acetaminophenLabel).includes("not an individually approved product application"),
  acetaminophenLabel.status,
);

const unknown = await resolveDrugIdentity("citeminezzqxvnonexistentdrug20260723");
check("unknown drug is not silently approximate-matched", unknown === null);
let unknownSafetyRejected = false;
try {
  await lookupDrugSafety({ drugName: "citeminezzqxvnonexistentdrug20260723" });
} catch (error) {
  unknownSafetyRejected = error instanceof NotFoundError && error.message.includes("No FAERS query was executed");
}
check("unresolved drug identity is an actionable error instead of an empty FAERS result", unknownSafetyRejected);

console.log("\n=== 2. Label discovery preserves ambiguity; exact setId retrieval is cite-ready ===");
const candidateLookups = [metforminLabel, combinationLabel, acetaminophenLabel].flatMap((lookup) =>
  lookup.status === "candidates" ? [lookup] : [],
);
const labelLookup = candidateLookups.find((lookup) => lookup.candidates.length > 1 && lookup.totalMatches > 1);
check(
  "a live multi-match discovery returns candidates instead of silently choosing the first SPL set",
  labelLookup != null,
  `candidate lookups=${candidateLookups.length}`,
);

const selectedSetId = labelLookup?.candidates[0]?.setId;
if (selectedSetId != null) {
  const exactLabel = await getDrugLabelBySetId(selectedSetId.toUpperCase());
  const parsed = exactLabel == null ? null : fdaDrugLabelSchema.safeParse(exactLabel);
  check(
    "explicit setId returns exactly that normalized SPL snapshot",
    parsed?.success === true && exactLabel?.setId.toLowerCase() === selectedSetId.toLowerCase(),
    selectedSetId,
  );
  check(
    "label snapshot retains stable provenance and at least one supported section",
    exactLabel != null &&
      exactLabel.sourceUrl.includes("api.fda.gov/drug/label.json") &&
      exactLabel.dailymedUrl.includes(encodeURIComponent(selectedSetId)) &&
      exactLabel.productTypes.length > 0 &&
      Object.keys(exactLabel.sections).length > 0,
  );
} else {
  check("explicit setId returns exactly that normalized SPL snapshot", false, "candidate lookup unavailable");
  check(
    "label snapshot retains stable provenance and at least one supported section",
    false,
    "candidate lookup unavailable",
  );
}

console.log("\n=== 3. FAERS returns typed descriptive counts and typed no-match ===");
const safety = await lookupDrugSafety({
  drugName: "aspirin",
  startDate: "2025-01-01",
  endDate: "2025-12-31",
});
const parsedSafety = safety == null ? null : fdaAdverseEventSummarySchema.safeParse(safety);
check("known drug returns a typed FAERS aggregate", parsedSafety?.success === true);
check(
  "FAERS subset counts are nonnegative and bounded by matching report records",
  safety != null &&
    safety.totalReportCount > 0 &&
    safety.seriousReportCount <= safety.totalReportCount &&
    safety.deathReportCount <= safety.totalReportCount &&
    safety.topReactions.every((item) => item.reportCount >= 0),
  safety == null
    ? "null"
    : `total=${safety.totalReportCount}, serious=${safety.seriousReportCount}, death=${safety.deathReportCount}`,
);
check(
  "FAERS query snapshot preserves date/count dimensions and strips API secrets from provenance",
  safety != null &&
    safety.query.startDate === "2025-01-01" &&
    safety.query.endDate === "2025-12-31" &&
    safety.topReactions.length <= safety.query.topN &&
    Object.values(safety.sourceUrls).every((url) => !new URL(url).searchParams.has("api_key")),
);

const semaglutide = await lookupDrugSafety({
  drugName: "semaglutide",
  startDate: "2024-01-01",
  endDate: "2024-12-31",
});
check(
  "semaglutide ingredient search retrieves reports missed by generic-name exact matching",
  semaglutide != null && semaglutide.query.searchField === "substance_name" && semaglutide.totalReportCount > 0,
  semaglutide == null ? "null" : `total=${semaglutide.totalReportCount}`,
);
check(
  "all FAERS aggregates use the same ingredient and receipt-date scope",
  semaglutide != null &&
    Object.values(semaglutide.sourceUrls).every((url) => {
      const query = new URL(url).searchParams.get("search") ?? "";
      return (
        query.includes('patient.drug.openfda.substance_name.exact:"SEMAGLUTIDE"') &&
        query.includes("receivedate:[20240101 TO 20241231]")
      );
    }),
);

const noMatch = await lookupDrugSafety({ drugName: "aspirin", startDate: "2099-01-01", endDate: "2099-12-31" });
check(
  "valid drug plus a future window preserves the empty query's scope and provenance",
  noMatch != null &&
    noMatch.totalReportCount === 0 &&
    noMatch.topReactions.length === 0 &&
    noMatch.query.startDate === "2099-01-01" &&
    noMatch.query.endDate === "2099-12-31" &&
    noMatch.query.searchField === "substance_name" &&
    (new URL(noMatch.sourceUrls.allReports).searchParams.get("search") ?? "").includes("20990101 TO 20991231"),
);
check(
  "invalid calendar dates and unsupported report-level indication filters are rejected before openFDA",
  !getDrugSafetyBodySchema.safeParse({ drugName: "aspirin", startDate: "2025-02-31" }).success &&
    !getDrugSafetyBodySchema.safeParse({ drugName: "aspirin", indication: "pain" }).success,
);

console.log(`\n${failed === 0 ? "✓" : "✗"} ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
