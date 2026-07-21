/**
 * Live smoke test for the ClinicalTrials.gov v2 client.
 * Run: npx tsx scripts/test-clinicaltrials.ts
 *
 * Hits the real API (no auth): structured search + full-detail-with-results fetch.
 */

import { searchTrials, getTrial, trialUrl } from "@/Providers/Domain/ClinicalTrials";
import { formatTrialList, formatTrialDetail } from "@/Providers/Domain/ClinicalTrialsFormat";

let passed = 0;
let failed = 0;

function check(name: string, cond: boolean, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}${detail != null ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.log(`  ✗ ${name}${detail != null ? ` — ${detail}` : ""}`);
  }
}

async function main(): Promise<void> {
  console.log("\n=== 1. Structured search (metformin / type 2 diabetes / Phase 3 / completed) ===");
  const results = await searchTrials(
    { condition: "type 2 diabetes", intervention: "metformin", phase: "PHASE3", status: ["COMPLETED"], pageSize: 5 },
    undefined,
  );
  check("search returns results", results.length > 0, `${results.length} trials`);
  check("every result has an NCT id", results.every((r) => /^NCT\d{8}$/.test(r.nctId)));
  check("every result has a canonical url", results.every((r) => r.url === trialUrl(r.nctId)));
  check(
    "phase/status filters applied",
    results.every((r) => r.phase != null && r.status === "Completed"),
    `phases: ${[...new Set(results.map((r) => r.phase))].join(", ")}`,
  );
  for (const r of results.slice(0, 3)) {
    console.log(
      `    · ${r.nctId} | ${r.phase} | ${r.status} | n=${r.enrollment ?? "?"} | results=${r.hasResults} | ${r.title.slice(0, 70)}`,
    );
  }
  check("results carry primaryOutcome (at least some)", results.some((r) => r.primaryOutcome != null));
  console.log("\n  --- formatTrialList (first 2) ---");
  console.log(
    formatTrialList(results.slice(0, 2))
      .split("\n")
      .map((l) => `  ${l}`)
      .join("\n"),
  );

  console.log("\n=== 2. Full detail with posted results ===");
  const withResults = results.find((r) => r.hasResults);
  // Fall back to a broader search if none of the top-5 have posted results
  const target =
    withResults ??
    (await searchTrials({ condition: "diabetes", intervention: "metformin", status: ["COMPLETED"], pageSize: 30 }, undefined)).find(
      (r) => r.hasResults,
    );
  check("found a trial with posted results", target != null, target?.nctId);
  if (target == null) {
    console.log("  (no trial with results found — skipping detail assertions)");
  } else {
    const detail = await getTrial(target.nctId, undefined);
    check("getTrial returns detail", detail != null, detail?.nctId);
    if (detail != null) {
      check("detail carries declared outcomes", detail.primaryOutcomes.length > 0, `${detail.primaryOutcomes.length} primary`);
      check("detail carries posted outcome results", detail.outcomeResults.length > 0, `${detail.outcomeResults.length} measures`);
      check("detail carries eligibility criteria", detail.eligibilityCriteria != null);

      const formatted = formatTrialDetail(detail);
      check("formatted detail is context-bounded", formatted.length < 8000, `${formatted.length} chars`);
      console.log("\n  --- formatTrialDetail output (bounded) ---");
      console.log(
        formatted
          .split("\n")
          .map((l) => `  ${l}`)
          .join("\n"),
      );

      const primaryResult = detail.outcomeResults.find((o) => o.type === "PRIMARY") ?? detail.outcomeResults[0];
      if (primaryResult != null) {
        console.log(`\n  Sample outcome result — "${primaryResult.title}" (${primaryResult.unitOfMeasure ?? "no unit"})`);
        const groupTitle = new Map(primaryResult.groups.map((g) => [g.id, g.title]));
        for (const s of primaryResult.series) {
          const label = [s.classTitle, s.categoryTitle].filter((x): x is string => x != null).join(" / ");
          for (const v of s.values) {
            console.log(`    · ${label.length > 0 ? label + " " : ""}${groupTitle.get(v.groupId) ?? v.groupId}: ${v.value ?? "n/a"}`);
          }
        }
        for (const a of primaryResult.analyses) {
          console.log(`    · analysis: p=${a.pValue ?? "n/a"} | ${a.statisticalMethod ?? "?"} | ${a.paramType ?? ""} ${a.paramValue ?? ""}`);
        }
        check(
          "outcome result has per-arm values or analyses",
          primaryResult.series.some((s) => s.values.length > 0) || primaryResult.analyses.length > 0,
        );
      }
      // Fix #1 verification against a known multi-series trial: NCT00434954 has a 7-point SMBG
      // outcome measured across many timepoints (>1 class). The old flatten-to-[0] would report 1.
      const multiSeries = await getTrial("NCT00434954", undefined);
      const maxSeries = multiSeries != null ? Math.max(0, ...multiSeries.outcomeResults.map((o) => o.series.length)) : 0;
      check("multi-timepoint outcome preserves all series (fix #1)", maxSeries > 1, `NCT00434954 max series = ${maxSeries}`);

      if (detail.adverseEvents != null) {
        console.log(`\n  Adverse events (threshold ${detail.adverseEvents.frequencyThreshold ?? "?"}%): ${detail.adverseEvents.groups.length} arms, ${detail.adverseEvents.seriousEvents.length} serious events`);
        for (const e of detail.adverseEvents.seriousEvents.slice(0, 3)) {
          console.log(`    · ${e.term} (${e.organSystem ?? "?"})`);
        }
        check("adverse events extracted", detail.adverseEvents.groups.length > 0);
      }
    }
  }

  console.log("\n=== 3. Not-found handling ===");
  const missing = await getTrial("NCT99999999", undefined); // well-formed but non-existent → 404 → null
  check("unknown NCT returns null (not throw)", missing === null);

  console.log("\n=== 4. Input guards ===");
  let emptyThrew = false;
  try {
    await searchTrials({}, undefined);
  } catch {
    emptyThrew = true;
  }
  check("empty query throws (guard)", emptyThrew);
  let badStatusThrew = false;
  try {
    await searchTrials({ term: "aspirin", status: ["NONSENSE" as never] }, undefined);
  } catch {
    badStatusThrew = true;
  }
  check("invalid status throws (guard)", badStatusThrew);

  console.log(`\n${failed === 0 ? "✅" : "❌"} ${passed} passed, ${failed} failed\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Test crashed:", err);
  process.exit(1);
});
