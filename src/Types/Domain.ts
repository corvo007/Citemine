import { z } from "zod";
import { evidenceReadShape } from "@/Types/EvidenceRead";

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
  nonInferiorityType: z.string().nullable().optional(),
  statisticalComment: z.string().nullable().optional(),
  paramType: z.string().nullable(),
  paramValue: z.string().nullable(),
  ciLower: z.string().nullable(),
  ciUpper: z.string().nullable(),
  ciPercent: z.string().nullable().optional(),
});
export type TrialAnalysis = z.infer<typeof trialAnalysisSchema>;

/** Measured values for one class/category slice of an outcome (a timepoint or subgroup). */
export const trialMeasurementSeriesSchema = z.object({
  /** Class title (e.g. a timepoint like "Week 26"), null for a simple single-slice outcome */
  classTitle: z.string().nullable(),
  /** Category title (e.g. a subgroup or response level like "Complete Response"), null if none */
  categoryTitle: z.string().nullable(),
  values: z.array(
    z.object({
      groupId: z.string(),
      value: z.string().nullable(),
      /** The dispersion (outcome's dispersionType) as one number (SD, SE, CV) or as limits (CI, range) */
      spread: z.string().nullable().optional(),
      lowerLimit: z.string().nullable().optional(),
      upperLimit: z.string().nullable().optional(),
    }),
  ),
});
export type TrialMeasurementSeries = z.infer<typeof trialMeasurementSeriesSchema>;

/** Posted outcome result — measured values per arm + statistics (cross-validation gold) */
export const trialOutcomeResultSchema = z.object({
  type: z.string(), // PRIMARY / SECONDARY / OTHER_PRE_SPECIFIED
  title: z.string(),
  unitOfMeasure: z.string().nullable(),
  paramType: z.string().nullable(),
  /** What each value's spread or limits are, e.g. "Standard Deviation", "95% Confidence Interval" */
  dispersionType: z.string().nullable().optional(),
  timeFrame: z.string().nullable(),
  groups: z.array(trialGroupSchema),
  /** Participants analysed per group (the measure's overall count) */
  participants: z.array(z.object({ groupId: z.string(), value: z.string() })).optional(),
  /** All reported analysis denominators regardless of units (Participants, Eyes, Lesions, Events, …) */
  denominators: z
    .array(
      z.object({
        units: z.string(),
        counts: z.array(z.object({ groupId: z.string(), value: z.string() })),
      }),
    )
    .optional(),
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
  description: z.string().nullable().optional(),
  seriousAffected: z.number().nullable(),
  seriousAtRisk: z.number().nullable(),
  otherAffected: z.number().nullable(),
  otherAtRisk: z.number().nullable(),
  deathsAffected: z.number().nullable().optional(),
  deathsAtRisk: z.number().nullable().optional(),
});
export type TrialAeGroup = z.infer<typeof trialAeGroupSchema>;

/** One adverse-event term with the participants it affected in each group */
const trialAdverseEventSchema = z.object({
  term: z.string(),
  organSystem: z.string().nullable(),
  byGroup: z.array(
    z.object({
      groupId: z.string(),
      numAffected: z.number().nullable(),
      numAtRisk: z.number().nullable(),
      numEvents: z.number().nullable().optional(),
    }),
  ),
});

/** Adverse-event summary. Serious and other events are complete (sorted by frequency); the formatter
 *  is the single truncation point so the "+N more" count is honest. */
export const trialAdverseEventsSchema = z.object({
  /** Other (non-serious) events are posted from this frequency (%) up */
  frequencyThreshold: z.string().nullable(),
  timeFrame: z.string().nullable().optional(),
  groups: z.array(trialAeGroupSchema),
  seriousEvents: z.array(trialAdverseEventSchema),
  otherEvents: z.array(trialAdverseEventSchema).optional(),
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
  whyStopped: z.string().nullable().optional(),
  studyType: z.string().nullable(),
  conditions: z.array(z.string()),
  interventions: z.array(z.string()),
  /** First declared primary outcome measure — helps the agent judge relevance before fetching detail */
  primaryOutcome: z.string().nullable(),
  enrollment: z.number().nullable(),
  enrollmentType: z.string().nullable().optional(),
  startDate: z.string().nullable(),
  startDateType: z.string().nullable().optional(),
  completionDate: z.string().nullable(),
  completionDateType: z.string().nullable().optional(),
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
  rawRecord: z.json().optional(),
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
  /** Posted baseline characteristics, one measure each (type BASELINE, no analyses) */
  baselineCharacteristics: z.array(trialOutcomeResultSchema).optional(),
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
    cursor: z.string().min(1).optional(),
  })
  .strict()
  .refine((b) => [b.condition, b.intervention, b.term].some((v) => v != null && v.length > 0), {
    message: "At least one of condition, intervention, or term is required",
  });
export type SearchTrialsBody = z.infer<typeof searchTrialsBodySchema>;
export const trialSearchPageSchema = z.object({
  trials: z.array(clinicalTrialSummarySchema),
  totalCount: z.number().int().nonnegative().nullable(),
  nextCursor: z.string().nullable(),
  sourceUrl: z.string().url(),
});
export type TrialSearchPage = z.infer<typeof trialSearchPageSchema>;

export const getTrialBodySchema = z
  .object({
    nctId: z
      .string()
      .regex(/^NCT\d{8}$/, "Must be an 8-digit NCT id, e.g. NCT01234567")
      .describe("ClinicalTrials.gov ID, e.g. NCT01234567"),
    section: z
      .enum(["summary", "all", "protocol", "eligibility", "results", "adverse_events", "publications", "raw"])
      .optional()
      .describe(
        "summary (default): one bounded overview — design, eligibility, declared outcomes, posted outcome results and serious adverse events. The others are complete and paged: all (every parsed field), protocol, eligibility, results (every posted outcome measure as text — per-group values with their dispersion, participants analysed and statistical analyses — then baseline characteristics and adverse events), adverse_events (every serious and other event per group), publications (references linked from the record), raw (the whole registry record)",
      ),
    ...evidenceReadShape,
  })
  .strict();
export type GetTrialBody = z.infer<typeof getTrialBodySchema>;

// ── RxNorm drug identity ───────────────────────────────────

/** One RxNorm concept. RxNorm is an identity-normalization layer, not citeable evidence. */
export const rxNormConceptSchema = z.object({
  rxcui: z.string().min(1),
  name: z.string().min(1),
  tty: z.string().min(1),
});
export type RxNormConcept = z.infer<typeof rxNormConceptSchema>;

export const rxNormIngredientGroupSchema = z.object({
  ingredient: rxNormConceptSchema,
  preciseIngredients: z.array(rxNormConceptSchema),
});
export type RxNormIngredientGroup = z.infer<typeof rxNormIngredientGroupSchema>;

export const drugQueryScopeSchema = z.enum(["ingredient", "brand", "product"]);
export type DrugQueryScope = z.infer<typeof drugQueryScopeSchema>;

/** Resolved drug identity plus the exact openFDA query scope selected from the RxNorm concept type. */
export const drugIdentitySchema = z.object({
  inputName: z.string().min(1),
  matchedConcept: rxNormConceptSchema,
  /** Base ingredients grouped with their RxNorm precise ingredients/salts. */
  ingredientGroups: z.array(rxNormIngredientGroupSchema).default([]),
  /** Flattened convenience view of every base + precise ingredient concept. */
  ingredients: z.array(rxNormConceptSchema),
  queryScope: drugQueryScopeSchema,
  /** Simplified typed name; the provider maps this to the actual openFDA field path. */
  openFdaSearchField: z.enum(["generic_name", "brand_name", "product_rxcui"]),
  openFdaSearchTerm: z.string().min(1),
});
export type DrugIdentity = z.infer<typeof drugIdentitySchema>;

// ── FDA Structured Product Labels ──────────────────────────

/** Supported SPL text sections. This is a source-field list, not a fixed report outline. */
export const FDA_LABEL_SECTIONS = [
  "boxed_warning",
  "indications_and_usage",
  "dosage_and_administration",
  "contraindications",
  "warnings_and_cautions",
  "adverse_reactions",
  "drug_interactions",
  "clinical_pharmacology",
  "mechanism_of_action",
  "pharmacodynamics",
  "pharmacokinetics",
  "clinical_studies",
  "pregnancy",
  "pediatric_use",
  "geriatric_use",
  "use_in_specific_populations",
] as const;
export const fdaLabelSectionSchema = z.enum(FDA_LABEL_SECTIONS);
export type FdaLabelSection = z.infer<typeof fdaLabelSectionSchema>;

export const fdaDrugLabelCandidateSchema = z.object({
  setId: z.string().min(1),
  splId: z.string().nullable(),
  version: z.string().nullable(),
  effectiveTime: z
    .string()
    .regex(/^\d{8}$/)
    .nullable(),
  applicationNumbers: z.array(z.string()),
  productTypes: z.array(z.string()).default([]),
  brandNames: z.array(z.string()),
  genericNames: z.array(z.string()),
  substanceNames: z.array(z.string()),
  manufacturers: z.array(z.string()),
  routes: z.array(z.string()),
  productRxcuis: z.array(z.string()),
  dailymedUrl: z.string().url(),
  /** Application holder from Drugs@FDA. */
  applicant: z.string().nullable(),
  /** False for a repackager or relabeler copy, which can lag the applicant's current label. */
  labelerIsApplicant: z.boolean().nullable(),
  /** openFDA omits some current applicant labels that DailyMed carries. */
  labelSource: z.enum(["openfda", "dailymed"]).optional(),
});
export type FdaDrugLabelCandidate = z.infer<typeof fdaDrugLabelCandidateSchema>;

/** Complete normalized content for one explicitly selected SPL set. Display truncation happens later. */
export const fdaDrugLabelSchema = fdaDrugLabelCandidateSchema.extend({
  rawRecord: z.json().optional(),
  datasetLastUpdated: z.string().nullable(),
  sourceUrl: z.string().url(),
  sections: z.partialRecord(fdaLabelSectionSchema, z.array(z.string())),
});
export type FdaDrugLabel = z.infer<typeof fdaDrugLabelSchema>;

export const fdaDrugLabelSearchSpecSchema = z.object({
  identity: drugIdentitySchema,
  searchExpression: z.string().min(1),
});
export type FdaDrugLabelSearchSpec = z.infer<typeof fdaDrugLabelSearchSpecSchema>;

export const fdaDrugLabelLookupSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("label"),
    identity: drugIdentitySchema.nullable(),
    label: fdaDrugLabelSchema,
  }),
  z.object({
    status: z.literal("candidates"),
    identity: drugIdentitySchema,
    candidates: z.array(fdaDrugLabelCandidateSchema),
    totalMatches: z.number().int().nonnegative(),
    offset: z.number().int().nonnegative().optional(),
    nextOffset: z.number().int().nonnegative().nullable().optional(),
    datasetLastUpdated: z.string().nullable(),
    sourceUrl: z.string().url(),
  }),
  z.object({
    status: z.literal("not_found"),
    identity: drugIdentitySchema.nullable(),
    sourceUrl: z.string().url(),
  }),
]);
export type FdaDrugLabelLookup = z.infer<typeof fdaDrugLabelLookupSchema>;

export const getDrugLabelBodySchema = z
  .object({
    drugName: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        "Ingredient, brand or product name. Returns the matching SPL candidates, or the label itself when only one set matches. Ignored when setId is provided",
      ),
    setId: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        "SPL set ID from a candidate list; returns that one cite-ready label (when provided, drugName is ignored)",
      ),
    // The frozen typed snapshot retains every supported section; this only selects what the caller sees.
    sections: z
      .array(fdaLabelSectionSchema)
      .min(1)
      .optional()
      .describe("With setId: label sections to show, in this order (default: every supported section)"),
    raw: z.boolean().optional().describe("With setId: show the label's openFDA record as JSON instead of sections"),
    offset: z
      .number()
      .int()
      .min(0)
      .max(25000)
      .optional()
      .describe("With drugName: candidates to skip (nextOffset from the previous candidate list)"),
    pageSize: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe("With drugName: candidates per list, 1–100 (default 20)"),
    ...evidenceReadShape,
  })
  .strict()
  .refine((body) => body.drugName != null || body.setId != null, {
    message: "Provide setId (to read one label) or drugName (to list candidates)",
  });
export type GetDrugLabelBody = z.infer<typeof getDrugLabelBodySchema>;

// ── FDA Adverse Event Reporting System (FAERS) ─────────────

export const fdaIsoDateSchema = z.iso.date({ error: "Date must be a valid YYYY-MM-DD calendar date" });

export const getDrugSafetyBodySchema = z
  .object({
    drugName: z.string().trim().min(1),
    startDate: fdaIsoDateSchema.optional(),
    endDate: fdaIsoDateSchema.optional(),
  })
  .strict()
  .refine(
    (body) => body.startDate == null || body.endDate == null || body.startDate <= body.endDate,
    "startDate must be on or before endDate",
  );
export type GetDrugSafetyBody = z.infer<typeof getDrugSafetyBodySchema>;

export const FDA_FAERS_TOP_N = 10 as const;
export const FDA_FAERS_REACTION_COUNT_FIELD = "patient.reaction.reactionmeddrapt.exact" as const;

export const fdaSafetyQuerySpecSchema = z.object({
  identity: drugIdentitySchema,
  // Keep generic_name readable for frozen snapshots from earlier query versions.
  searchField: z.enum(["substance_name", "generic_name", "brand_name", "product_rxcui"]),
  searchTerms: z.array(z.string().min(1)).min(1),
  startDate: fdaIsoDateSchema.nullable(),
  endDate: fdaIsoDateSchema.nullable(),
  countField: z.literal(FDA_FAERS_REACTION_COUNT_FIELD),
  topN: z.literal(FDA_FAERS_TOP_N),
});
export type FdaSafetyQuerySpec = z.infer<typeof fdaSafetyQuerySpecSchema>;

export const fdaAdverseEventSummarySchema = z.object({
  identity: drugIdentitySchema,
  query: fdaSafetyQuerySpecSchema,
  /** Number of matching FAERS reports, not exposed patients and not an incidence denominator. */
  totalReportCount: z.number().int().nonnegative(),
  seriousReportCount: z.number().int().nonnegative(),
  deathReportCount: z.number().int().nonnegative(),
  topReactions: z.array(
    z.object({
      term: z.string().min(1),
      /** Report records containing the MedDRA term; not event incidence or causal risk. */
      reportCount: z.number().int().nonnegative(),
    }),
  ),
  datasetLastUpdated: z.string().nullable(),
  /** Exact reproducible API queries without a secret api_key parameter. */
  sourceUrls: z.object({
    allReports: z.string().url(),
    seriousReports: z.string().url(),
    deathReports: z.string().url(),
    reactionCounts: z.string().url(),
  }),
});
export type FdaAdverseEventSummary = z.infer<typeof fdaAdverseEventSummarySchema>;
