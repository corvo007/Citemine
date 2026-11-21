import type { FollowUpEvidence } from "@/Lib/Api/Types";

/** A ClinicalTrials.gov record a follow-up found, as the backend stores and streams it. */
export function trialRecord(rank: number, nctId = "NCT01234567"): Extract<FollowUpEvidence, { kind: "record" }> {
  const url = `https://clinicaltrials.gov/study/${nctId}`;
  return {
    kind: "record",
    contextId: `nct-${nctId}`,
    rank,
    reference: {
      kind: "clinical_trial",
      refNum: rank,
      canonicalId: `nct-${nctId}`,
      nctId,
      title: "Randomized trial of ExampleDrug",
      phase: "PHASE3",
      status: "COMPLETED",
      hasResults: false,
      accessDate: "2026-10-31",
      url,
      snapshot: {
        nctId,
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
        briefSummary: "A randomized placebo-controlled trial.",
        hasResults: false,
        url,
        officialTitle: null,
        detailedDescription: null,
        eligibilityCriteria: null,
        sex: "ALL",
        minimumAge: "18 Years",
        maximumAge: null,
        healthyVolunteers: false,
        primaryOutcomes: [{ measure: "Change in symptom score", description: null, timeFrame: "Week 24" }],
        secondaryOutcomes: [],
        outcomeResults: [],
        adverseEvents: null,
      },
    },
  };
}

/** A paper passage a follow-up found. */
export function followUpPassage(rank: number): Extract<FollowUpEvidence, { kind: "passage" }> {
  return {
    kind: "passage",
    contextId: `ctx-found-${rank}`,
    rank,
    paperId: `paper-${rank}`,
    summary: "Passage",
    score: 1,
    strategy: "followup",
    sourceText: "Passage",
    docTitle: `Paper ${rank}`,
    docAuthors: ["Kim, J"],
    docYear: 2024,
    docJournal: "Journal",
    docDoi: null,
    docQuartile: null,
    sectionKind: null,
    fullTextAvailable: true,
    media: [],
  };
}
