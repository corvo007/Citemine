import { z } from "zod";

/**
 * Domain-database evidence types (clinical trials, FDA data, …).
 *
 * Unlike NormalizedPaper, domain evidence is NOT persisted into the works corpus and NOT
 * embedded into LanceDB. It is live-queried on demand (data mutates: trial status, posted
 * results, labels, FAERS all update) and cited by canonical external identifier + access date.
 * See docs/plans/2026-07-20-domain-database-integration-design.md.
 */

// ── ClinicalTrials.gov ──────────────────────────────────────

/** CT.gov overall-status enum values (for filter validation + tool schema). */
export const TRIAL_STATUSES = [
  "RECRUITING",
  "NOT_YET_RECRUITING",
  "ACTIVE_NOT_RECRUITING",
  "COMPLETED",
  "ENROLLING_BY_INVITATION",
  "SUSPENDED",
  "TERMINATED",
  "WITHDRAWN",
  "AVAILABLE",
  "NO_LONGER_AVAILABLE",
  "TEMPORARILY_NOT_AVAILABLE",
  "APPROVED_FOR_MARKETING",
  "WITHHELD",
  "UNKNOWN",
] as const;
export const trialStatusSchema = z.enum(TRIAL_STATUSES);
export type TrialStatus = z.infer<typeof trialStatusSchema>;

/** CT.gov phase enum values. NOTE: a phase filter is inclusive of combined phases — a
 *  PHASE3 filter also matches trials tagged [PHASE2, PHASE3]. */
export const TRIAL_PHASES = ["EARLY_PHASE1", "PHASE1", "PHASE2", "PHASE3", "PHASE4", "NA"] as const;
export const trialPhaseSchema = z.enum(TRIAL_PHASES);
export type TrialPhase = z.infer<typeof trialPhaseSchema>;

/** Protocol-declared outcome (what the trial set out to measure) */
export const trialOutcomeSpecSchema = z.object({
  measure: z.string(),
  description: z.string().nullable(),
  timeFrame: z.string().nullable(),
});
export type TrialOutcomeSpec = z.infer<typeof trialOutcomeSpecSchema>;

/** One arm/group in a posted result */
export const trialGroupSchema = z.object({
  id: z.string(),
  title: z.string(),
});
export type TrialGroup = z.infer<typeof trialGroupSchema>;

/** Statistical analysis attached to a posted outcome */
export const trialAnalysisSchema = z.object({
  groupIds: z.array(z.string()),
  pValue: z.string().nullable(),
  statisticalMethod: z.string().nullable(),
  paramType: z.string().nullable(),
  paramValue: z.string().nullable(),
  ciLower: z.string().nullable(),
  ciUpper: z.string().nullable(),
});
export type TrialAnalysis = z.infer<typeof trialAnalysisSchema>;

/** Measured values for one class/category slice of an outcome (a timepoint or subgroup). */
export const trialMeasurementSeriesSchema = z.object({
  /** Class title (e.g. a timepoint like "Week 26"), null for a simple single-slice outcome */
  classTitle: z.string().nullable(),
  /** Category title (e.g. a subgroup or response level like "Complete Response"), null if none */
  categoryTitle: z.string().nullable(),
  values: z.array(z.object({ groupId: z.string(), value: z.string().nullable() })),
});
export type TrialMeasurementSeries = z.infer<typeof trialMeasurementSeriesSchema>;

/** Posted outcome result — measured values per arm + statistics (cross-validation gold) */
export const trialOutcomeResultSchema = z.object({
  type: z.string(), // PRIMARY / SECONDARY / OTHER_PRE_SPECIFIED
  title: z.string(),
  unitOfMeasure: z.string().nullable(),
  paramType: z.string().nullable(),
  timeFrame: z.string().nullable(),
  groups: z.array(trialGroupSchema),
  /** All reported class/category slices (timepoints/subgroups). A simple outcome has one with null titles.
   *  Never flattened to a single slice — a partial slice mislabeled as the whole outcome is a citation defect. */
  series: z.array(trialMeasurementSeriesSchema),
  analyses: z.array(trialAnalysisSchema),
});
export type TrialOutcomeResult = z.infer<typeof trialOutcomeResultSchema>;

/** Per-arm adverse-event totals */
export const trialAeGroupSchema = z.object({
  id: z.string(),
  title: z.string(),
  seriousAffected: z.number().nullable(),
  seriousAtRisk: z.number().nullable(),
  otherAffected: z.number().nullable(),
  otherAtRisk: z.number().nullable(),
});
export type TrialAeGroup = z.infer<typeof trialAeGroupSchema>;

/** Adverse-event summary. Serious events are complete (sorted by frequency); the formatter is the
 *  single truncation point so the "+N more" count is honest. */
export const trialAdverseEventsSchema = z.object({
  frequencyThreshold: z.string().nullable(),
  groups: z.array(trialAeGroupSchema),
  seriousEvents: z.array(
    z.object({
      term: z.string(),
      organSystem: z.string().nullable(),
      byGroup: z.array(
        z.object({ groupId: z.string(), numAffected: z.number().nullable(), numAtRisk: z.number().nullable() }),
      ),
    }),
  ),
});
export type TrialAdverseEvents = z.infer<typeof trialAdverseEventsSchema>;

/** Publication linked from a ClinicalTrials.gov record. CT.gov supplies the PMID and
 *  citation; DOI is extracted once in the client so agents do not need to parse prose. */
export const trialLinkedPublicationSchema = z.object({
  pmid: z.string().nullable(),
  type: z.string().nullable(),
  citation: z.string(),
  doi: z.string().nullable(),
});
export type TrialLinkedPublication = z.infer<typeof trialLinkedPublicationSchema>;

/** Search-result summary for a clinical trial */
export const clinicalTrialSummarySchema = z.object({
  nctId: z.string(),
  title: z.string(),
  acronym: z.string().nullable().optional(),
  phase: z.string().nullable(),
  status: z.string().nullable(),
  studyType: z.string().nullable(),
  conditions: z.array(z.string()),
  interventions: z.array(z.string()),
  /** First declared primary outcome measure — helps the agent judge relevance before fetching detail */
  primaryOutcome: z.string().nullable(),
  enrollment: z.number().nullable(),
  startDate: z.string().nullable(),
  completionDate: z.string().nullable(),
  lastUpdate: z.string().nullable(),
  resultsFirstPosted: z.string().nullable().optional(),
  leadSponsor: z.string().nullable(),
  briefSummary: z.string().nullable(),
  hasResults: z.boolean(),
  /** Canonical public URL — the citation "view" link */
  url: z.string(),
});
export type ClinicalTrialSummary = z.infer<typeof clinicalTrialSummarySchema>;

/** Full trial detail: protocol + eligibility + declared outcomes + posted results */
export const clinicalTrialDetailSchema = clinicalTrialSummarySchema.extend({
  officialTitle: z.string().nullable(),
  allocation: z.string().nullable().optional(),
  interventionModel: z.string().nullable().optional(),
  primaryPurpose: z.string().nullable().optional(),
  masking: z.string().nullable().optional(),
  detailedDescription: z.string().nullable(),
  eligibilityCriteria: z.string().nullable(),
  sex: z.string().nullable(),
  minimumAge: z.string().nullable(),
  maximumAge: z.string().nullable(),
  healthyVolunteers: z.boolean().nullable(),
  primaryOutcomes: z.array(trialOutcomeSpecSchema),
  secondaryOutcomes: z.array(trialOutcomeSpecSchema),
  outcomeResults: z.array(trialOutcomeResultSchema),
  adverseEvents: trialAdverseEventsSchema.nullable(),
  linkedPublications: z.array(trialLinkedPublicationSchema).optional(),
});
export type ClinicalTrialDetail = z.infer<typeof clinicalTrialDetailSchema>;

// ── Request bodies (route + MCP tool validation) ──

export const searchTrialsBodySchema = z
  .object({
    condition: z.string().trim().min(1).optional(),
    intervention: z.string().trim().min(1).optional(),
    term: z.string().trim().min(1).optional(),
    status: z.array(trialStatusSchema).optional(),
    phase: trialPhaseSchema.optional(),
    pageSize: z.number().int().positive().max(50).optional(),
  })
  .refine((b) => [b.condition, b.intervention, b.term].some((v) => v != null && v.length > 0), {
    message: "At least one of condition, intervention, or term is required",
  });
export type SearchTrialsBody = z.infer<typeof searchTrialsBodySchema>;

export const getTrialBodySchema = z.object({
  nctId: z.string().regex(/^NCT\d{8}$/, "Must be an 8-digit NCT id, e.g. NCT01234567"),
});
export type GetTrialBody = z.infer<typeof getTrialBodySchema>;
