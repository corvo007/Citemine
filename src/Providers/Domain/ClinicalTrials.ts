import { z } from "zod";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { http } from "@/Lib/HttpClient";
import { BadRequestError, ProviderError, RateLimitError } from "@/Lib/Errors/ApiError";
import { isUpstreamParseError, wrapUpstreamParseError } from "./DatabaseShared";
import {
  clinicalTrialSummarySchema,
  clinicalTrialDetailSchema,
  searchTrialsBodySchema,
  trialSearchPageSchema,
  type SearchTrialsBody,
  type TrialSearchPage,
  type ClinicalTrialSummary,
  type ClinicalTrialDetail,
  type TrialOutcomeResult,
  type TrialAdverseEvents,
  type TrialLinkedPublication,
  type TrialStatus,
} from "@/Types/Domain";

/**
 * ClinicalTrials.gov v2 API client.
 *
 * Live query only — trial data mutates (status, posted results), so nothing is persisted or
 * embedded. Callers cite results by NCT id + access date; `trialUrl()` gives the view link.
 * Reference: https://clinicaltrials.gov/data-api/api
 */

const CTGOV_BASE = "https://clinicaltrials.gov/api/v2";

/** Canonical public URL for a trial — the citation "view" link. */
export function trialUrl(nctId: string): string {
  return `https://clinicaltrials.gov/study/${nctId}`;
}

// ── Raw API schemas (lenient: mirror CT.gov v2 modules, all-optional; z.object strips unknowns) ──

const rawDateStruct = z.object({ date: z.string().optional(), type: z.string().optional() }).optional();

const rawOutcomeSpecSchema = z.object({
  measure: z.string().optional(),
  description: z.string().optional(),
  timeFrame: z.string().optional(),
});
const rawGroupsSchema = z.array(z.object({ id: z.string().optional(), title: z.string().optional() })).optional();
const rawDenomsSchema = z
  .array(
    z.object({
      units: z.string().optional(),
      counts: z.array(z.object({ groupId: z.string().optional(), value: z.string().optional() })).optional(),
    }),
  )
  .optional();

/** A posted measure: an outcome measure, or a baseline characteristic (whose groups are the module's). */
const rawMeasureSchema = z.object({
  type: z.string().optional(),
  title: z.string().optional(),
  unitOfMeasure: z.string().optional(),
  paramType: z.string().optional(),
  dispersionType: z.string().optional(),
  timeFrame: z.string().optional(),
  groups: rawGroupsSchema,
  denoms: rawDenomsSchema,
  classes: z
    .array(
      z.object({
        title: z.string().optional(),
        categories: z
          .array(
            z.object({
              title: z.string().optional(),
              measurements: z
                .array(
                  z.object({
                    groupId: z.string().optional(),
                    value: z.string().optional(),
                    spread: z.string().optional(),
                    lowerLimit: z.string().optional(),
                    upperLimit: z.string().optional(),
                  }),
                )
                .optional(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
  analyses: z
    .array(
      z.object({
        groupIds: z.array(z.string()).optional(),
        pValue: z.string().optional(),
        statisticalMethod: z.string().optional(),
        nonInferiorityType: z.string().optional(),
        statisticalComment: z.string().optional(),
        paramType: z.string().optional(),
        paramValue: z.string().optional(),
        ciLowerLimit: z.string().optional(),
        ciUpperLimit: z.string().optional(),
        ciPctValue: z.string().optional(),
      }),
    )
    .optional(),
});

const rawAdverseEventSchema = z.object({
  term: z.string().optional(),
  organSystem: z.string().optional(),
  stats: z
    .array(
      z.object({
        groupId: z.string().optional(),
        numAffected: z.number().optional(),
        numAtRisk: z.number().optional(),
        numEvents: z.number().optional(),
      }),
    )
    .optional(),
});

const rawAdverseEventsSchema = z.object({
  frequencyThreshold: z.string().optional(),
  timeFrame: z.string().optional(),
  eventGroups: z
    .array(
      z.object({
        id: z.string().optional(),
        title: z.string().optional(),
        description: z.string().optional(),
        seriousNumAffected: z.number().optional(),
        seriousNumAtRisk: z.number().optional(),
        otherNumAffected: z.number().optional(),
        otherNumAtRisk: z.number().optional(),
        deathsNumAffected: z.number().optional(),
        deathsNumAtRisk: z.number().optional(),
      }),
    )
    .optional(),
  seriousEvents: z.array(rawAdverseEventSchema).optional(),
  otherEvents: z.array(rawAdverseEventSchema).optional(),
});

const rawReferenceSchema = z.object({
  pmid: z.string().optional(),
  type: z.string().optional(),
  citation: z.string().optional(),
});

const rawStudySchema = z.object({
  hasResults: z.boolean().optional(),
  protocolSection: z
    .object({
      identificationModule: z
        .object({
          nctId: z.string(),
          briefTitle: z.string().optional(),
          officialTitle: z.string().optional(),
          acronym: z.string().optional(),
        })
        .optional(),
      statusModule: z
        .object({
          overallStatus: z.string().optional(),
          whyStopped: z.string().optional(),
          startDateStruct: rawDateStruct,
          completionDateStruct: rawDateStruct,
          lastUpdatePostDateStruct: rawDateStruct,
          resultsFirstPostDateStruct: rawDateStruct,
        })
        .optional(),
      sponsorCollaboratorsModule: z
        .object({ leadSponsor: z.object({ name: z.string().optional() }).optional() })
        .optional(),
      descriptionModule: z
        .object({ briefSummary: z.string().optional(), detailedDescription: z.string().optional() })
        .optional(),
      conditionsModule: z.object({ conditions: z.array(z.string()).optional() }).optional(),
      designModule: z
        .object({
          studyType: z.string().optional(),
          phases: z.array(z.string()).optional(),
          enrollmentInfo: z.object({ count: z.number().optional(), type: z.string().optional() }).optional(),
          designInfo: z
            .object({
              allocation: z.string().optional(),
              interventionModel: z.string().optional(),
              primaryPurpose: z.string().optional(),
              maskingInfo: z.object({ masking: z.string().optional() }).optional(),
            })
            .optional(),
        })
        .optional(),
      armsInterventionsModule: z
        .object({ interventions: z.array(z.object({ name: z.string().optional() })).optional() })
        .optional(),
      outcomesModule: z
        .object({
          primaryOutcomes: z.array(rawOutcomeSpecSchema).optional(),
          secondaryOutcomes: z.array(rawOutcomeSpecSchema).optional(),
        })
        .optional(),
      eligibilityModule: z
        .object({
          eligibilityCriteria: z.string().optional(),
          sex: z.string().optional(),
          minimumAge: z.string().optional(),
          maximumAge: z.string().optional(),
          healthyVolunteers: z.boolean().optional(),
        })
        .optional(),
      referencesModule: z.object({ references: z.array(rawReferenceSchema).optional() }).optional(),
    })
    .optional(),
  resultsSection: z
    .object({
      outcomeMeasuresModule: z.object({ outcomeMeasures: z.array(rawMeasureSchema).optional() }).optional(),
      baselineCharacteristicsModule: z
        .object({ groups: rawGroupsSchema, denoms: rawDenomsSchema, measures: z.array(rawMeasureSchema).optional() })
        .optional(),
      adverseEventsModule: rawAdverseEventsSchema.optional(),
    })
    .optional(),
});

type RawStudy = z.infer<typeof rawStudySchema>;

const rawSearchResponseSchema = z.object({
  totalCount: z.number().optional(),
  studies: z.array(rawStudySchema).optional(),
  nextPageToken: z.string().optional(),
});

// ── Formatters ──────────────────────────────────────────────

const PHASE_LABELS: Record<string, string> = {
  EARLY_PHASE1: "Early Phase 1",
  PHASE1: "Phase 1",
  PHASE2: "Phase 2",
  PHASE3: "Phase 3",
  PHASE4: "Phase 4",
  NA: "N/A",
};

function formatPhase(phases: string[] | undefined): string | null {
  if (phases == null || phases.length === 0) return null;
  // Combined phases (e.g. PHASE1+PHASE2) render as "Phase 1/2"
  if (phases.length > 1 && phases.every((p) => /^PHASE\d$/.test(p))) {
    return `Phase ${phases.map((p) => p.replace("PHASE", "")).join("/")}`;
  }
  return phases.map((p) => PHASE_LABELS[p] ?? p).join(", ");
}

const TRIAL_STATUS_LABELS: Record<TrialStatus, string> = {
  RECRUITING: "Recruiting",
  NOT_YET_RECRUITING: "Not yet recruiting",
  ACTIVE_NOT_RECRUITING: "Active, not recruiting",
  COMPLETED: "Completed",
  ENROLLING_BY_INVITATION: "Enrolling by invitation",
  SUSPENDED: "Suspended",
  TERMINATED: "Terminated",
  WITHDRAWN: "Withdrawn",
  AVAILABLE: "Available",
  NO_LONGER_AVAILABLE: "No longer available",
  TEMPORARILY_NOT_AVAILABLE: "Temporarily not available",
  APPROVED_FOR_MARKETING: "Approved for marketing",
  WITHHELD: "Withheld",
  UNKNOWN: "Unknown status",
};

function formatEnumLabel(value: string | undefined): string | null {
  if (value == null) return null;
  return value
    .split("_")
    .map((word, index) => (index === 0 ? word.charAt(0) + word.slice(1).toLowerCase() : word.toLowerCase()))
    .join(" ");
}

export function formatTrialStatus(status: string | null | undefined): string | null {
  if (status == null) return null;
  const normalized = status.trim().replace(/,\s*/gu, "_").replace(/\s+/gu, "_").toUpperCase();
  if (normalized === "UNKNOWN_STATUS") return TRIAL_STATUS_LABELS.UNKNOWN;
  return (
    TRIAL_STATUS_LABELS[normalized as TrialStatus] ?? (status.includes("_") ? formatEnumLabel(status) : status.trim())
  );
}

function extractDoiFromCitation(citation: string): string | null {
  const match = /\bdoi:\s*(10\.\d{4,9}\/\S+)/iu.exec(citation);
  return match?.[1]?.replace(/[.;,)]+$/u, "") ?? null;
}

function normalizeLinkedPublications(s: RawStudy): TrialLinkedPublication[] {
  return (s.protocolSection?.referencesModule?.references ?? [])
    .filter((reference) => reference.citation != null && reference.citation.trim().length > 0)
    .map((reference) => ({
      pmid: reference.pmid ?? null,
      type: reference.type ?? null,
      citation: (reference.citation ?? "").trim(),
      doi: extractDoiFromCitation(reference.citation ?? ""),
    }));
}

// ── Normalizers (raw → typed output, validated by output schema) ──

function normalizeSummaryFields(s: RawStudy): z.input<typeof clinicalTrialSummarySchema> {
  const ps = s.protocolSection;
  const nctId = ps?.identificationModule?.nctId ?? "";
  return {
    nctId,
    title: ps?.identificationModule?.briefTitle ?? "Untitled trial",
    acronym: ps?.identificationModule?.acronym ?? null,
    phase: formatPhase(ps?.designModule?.phases),
    status: formatTrialStatus(ps?.statusModule?.overallStatus),
    whyStopped:
      ps?.statusModule?.whyStopped != null && ps.statusModule.whyStopped.trim().length > 0
        ? ps.statusModule.whyStopped.trim()
        : null,
    studyType: formatEnumLabel(ps?.designModule?.studyType),
    conditions: ps?.conditionsModule?.conditions ?? [],
    interventions: (ps?.armsInterventionsModule?.interventions ?? [])
      .map((i) => i.name ?? "")
      .filter((n) => n.length > 0),
    primaryOutcome: ps?.outcomesModule?.primaryOutcomes?.[0]?.measure ?? null,
    enrollment: ps?.designModule?.enrollmentInfo?.count ?? null,
    enrollmentType: ps?.designModule?.enrollmentInfo?.type ?? null,
    startDate: ps?.statusModule?.startDateStruct?.date ?? null,
    startDateType: ps?.statusModule?.startDateStruct?.type ?? null,
    completionDate: ps?.statusModule?.completionDateStruct?.date ?? null,
    completionDateType: ps?.statusModule?.completionDateStruct?.type ?? null,
    lastUpdate: ps?.statusModule?.lastUpdatePostDateStruct?.date ?? null,
    resultsFirstPosted: ps?.statusModule?.resultsFirstPostDateStruct?.date ?? null,
    leadSponsor: ps?.sponsorCollaboratorsModule?.leadSponsor?.name ?? null,
    briefSummary: ps?.descriptionModule?.briefSummary ?? null,
    hasResults: s.hasResults ?? false,
    url: trialUrl(nctId),
  };
}

export function normalizeSummary(s: RawStudy): ClinicalTrialSummary {
  return clinicalTrialSummarySchema.parse(normalizeSummaryFields(s));
}

type RawMeasure = z.infer<typeof rawMeasureSchema>;
type RawGroups = z.infer<typeof rawGroupsSchema>;

/** One posted measure. A baseline characteristic takes its module's groups and participant counts. */
function normalizeMeasure(
  m: RawMeasure,
  fallback: { type: string; groups?: RawGroups; denoms?: RawMeasure["denoms"] },
): TrialOutcomeResult {
  const rawDenoms = m.denoms ?? fallback.denoms ?? [];
  const participants = rawDenoms.find((d) => /participant/iu.test(d.units ?? ""));
  const denominators = rawDenoms
    .filter((d) => (d.counts?.length ?? 0) > 0)
    .map((d) => ({
      units: d.units ?? "Units",
      counts: (d.counts ?? []).map((c) => ({ groupId: c.groupId ?? "", value: c.value ?? "?" })),
    }));
  return {
    type: m.type ?? fallback.type,
    title: m.title ?? "",
    unitOfMeasure: m.unitOfMeasure ?? null,
    paramType: m.paramType ?? null,
    dispersionType: m.dispersionType ?? null,
    timeFrame: m.timeFrame ?? null,
    groups: (m.groups ?? fallback.groups ?? []).map((g) => ({ id: g.id ?? "", title: g.title ?? "" })),
    participants: (participants?.counts ?? []).map((c) => ({ groupId: c.groupId ?? "", value: c.value ?? "?" })),
    denominators,
    // Preserve every class/category slice (timepoint/subgroup) with its titles — never flatten to one,
    // which would mislabel a partial value (e.g. baseline or one response category) as the whole outcome.
    series: (m.classes ?? []).flatMap((cls) =>
      (cls.categories ?? []).map((cat) => ({
        classTitle: cls.title ?? null,
        categoryTitle: cat.title ?? null,
        values: (cat.measurements ?? []).map((x) => ({
          groupId: x.groupId ?? "",
          value: x.value ?? null,
          spread: x.spread ?? null,
          lowerLimit: x.lowerLimit ?? null,
          upperLimit: x.upperLimit ?? null,
        })),
      })),
    ),
    analyses: (m.analyses ?? []).map((a) => ({
      groupIds: a.groupIds ?? [],
      pValue: a.pValue ?? null,
      statisticalMethod: a.statisticalMethod ?? null,
      nonInferiorityType: a.nonInferiorityType ?? null,
      statisticalComment: a.statisticalComment ?? null,
      paramType: a.paramType ?? null,
      paramValue: a.paramValue ?? null,
      ciLower: a.ciLowerLimit ?? null,
      ciUpper: a.ciUpperLimit ?? null,
      ciPercent: a.ciPctValue ?? null,
    })),
  };
}

function normalizeAdverseEvents(
  ae: NonNullable<NonNullable<RawStudy["resultsSection"]>["adverseEventsModule"]>,
): TrialAdverseEvents {
  // Most-affected first, so a capped list keeps the frequent events.
  const events = (raw: z.infer<typeof rawAdverseEventSchema>[] | undefined) =>
    (raw ?? [])
      .map((e) => ({
        term: e.term ?? "",
        organSystem: e.organSystem ?? null,
        byGroup: (e.stats ?? []).map((s) => ({
          groupId: s.groupId ?? "",
          numAffected: s.numAffected ?? null,
          numAtRisk: s.numAtRisk ?? null,
          numEvents: s.numEvents ?? null,
        })),
      }))
      .map((e) => ({ e, most: Math.max(0, ...e.byGroup.map((g) => g.numAffected ?? 0)) }))
      .sort((a, b) => b.most - a.most)
      .map(({ e }) => e);
  return {
    frequencyThreshold: ae.frequencyThreshold ?? null,
    timeFrame: ae.timeFrame ?? null,
    groups: (ae.eventGroups ?? []).map((g) => ({
      id: g.id ?? "",
      title: g.title ?? "",
      description: g.description ?? null,
      seriousAffected: g.seriousNumAffected ?? null,
      seriousAtRisk: g.seriousNumAtRisk ?? null,
      otherAffected: g.otherNumAffected ?? null,
      otherAtRisk: g.otherNumAtRisk ?? null,
      deathsAffected: g.deathsNumAffected ?? null,
      deathsAtRisk: g.deathsNumAtRisk ?? null,
    })),
    seriousEvents: events(ae.seriousEvents),
    otherEvents: events(ae.otherEvents),
  };
}

export function normalizeDetail(s: RawStudy): ClinicalTrialDetail {
  const ps = s.protocolSection;
  const results = s.resultsSection;
  const detail: z.input<typeof clinicalTrialDetailSchema> = {
    ...normalizeSummaryFields(s),
    officialTitle: ps?.identificationModule?.officialTitle ?? null,
    allocation: ps?.designModule?.designInfo?.allocation ?? null,
    interventionModel: ps?.designModule?.designInfo?.interventionModel ?? null,
    primaryPurpose: ps?.designModule?.designInfo?.primaryPurpose ?? null,
    masking: ps?.designModule?.designInfo?.maskingInfo?.masking ?? null,
    detailedDescription: ps?.descriptionModule?.detailedDescription ?? null,
    eligibilityCriteria: ps?.eligibilityModule?.eligibilityCriteria ?? null,
    sex: ps?.eligibilityModule?.sex ?? null,
    minimumAge: ps?.eligibilityModule?.minimumAge ?? null,
    maximumAge: ps?.eligibilityModule?.maximumAge ?? null,
    healthyVolunteers: ps?.eligibilityModule?.healthyVolunteers ?? null,
    primaryOutcomes: (ps?.outcomesModule?.primaryOutcomes ?? []).map((o) => ({
      measure: o.measure ?? "",
      description: o.description ?? null,
      timeFrame: o.timeFrame ?? null,
    })),
    secondaryOutcomes: (ps?.outcomesModule?.secondaryOutcomes ?? []).map((o) => ({
      measure: o.measure ?? "",
      description: o.description ?? null,
      timeFrame: o.timeFrame ?? null,
    })),
    outcomeResults: (results?.outcomeMeasuresModule?.outcomeMeasures ?? []).map((m) =>
      normalizeMeasure(m, { type: "OTHER" }),
    ),
    baselineCharacteristics: (results?.baselineCharacteristicsModule?.measures ?? []).map((m) =>
      normalizeMeasure(m, {
        type: "BASELINE",
        groups: results?.baselineCharacteristicsModule?.groups,
        denoms: results?.baselineCharacteristicsModule?.denoms,
      }),
    ),
    adverseEvents: results?.adverseEventsModule != null ? normalizeAdverseEvents(results.adverseEventsModule) : null,
    linkedPublications: normalizeLinkedPublications(s),
  };
  return clinicalTrialDetailSchema.parse(detail);
}

// ── Client ──────────────────────────────────────────────────

export type TrialSearchParams = SearchTrialsBody;

/** Max results per search — guards against context-bloating result sets. */
const MAX_PAGE_SIZE = 50;

/** Summary-projection fields — keeps the search payload small (~1.5KB/study). Array-element paths
 *  (interventions.name, primaryOutcomes.measure) avoid over-fetching full sub-objects. */
const SEARCH_FIELDS = [
  "protocolSection.identificationModule.nctId",
  "protocolSection.identificationModule.briefTitle",
  "protocolSection.identificationModule.acronym",
  "protocolSection.statusModule.overallStatus",
  "protocolSection.statusModule.whyStopped",
  "protocolSection.statusModule.startDateStruct",
  "protocolSection.statusModule.completionDateStruct",
  "protocolSection.statusModule.lastUpdatePostDateStruct.date",
  "protocolSection.statusModule.resultsFirstPostDateStruct.date",
  "protocolSection.sponsorCollaboratorsModule.leadSponsor.name",
  "protocolSection.descriptionModule.briefSummary",
  "protocolSection.conditionsModule.conditions",
  "protocolSection.designModule.studyType",
  "protocolSection.designModule.phases",
  "protocolSection.designModule.enrollmentInfo",
  "protocolSection.armsInterventionsModule.interventions.name",
  "protocolSection.outcomesModule.primaryOutcomes.measure",
  "hasResults",
].join(",");

/** Throw a (non-)retryable error for a failed CT.gov response — 4xx is a caller error, 5xx retryable. */
async function throwCtgovError(response: Awaited<ReturnType<typeof http.fetch>>, context: string): Promise<never> {
  const body = (await response.text()).slice(0, 200);
  if (response.status === 429) throw new RateLimitError(`ClinicalTrials.gov ${context} rate-limited`, "clinicaltrials");
  if (response.status === 408)
    throw new ProviderError(
      `ClinicalTrials.gov ${context} timed out: ${response.status} ${body}`,
      "clinicaltrials",
      true,
    );
  if (response.status >= 400 && response.status < 500)
    throw new BadRequestError(`ClinicalTrials.gov ${context} rejected: ${response.status} ${body}`);
  throw new ProviderError(`ClinicalTrials.gov ${context} error: ${response.status} ${body}`, "clinicaltrials", true);
}

/** Search trials by structured filters. Returns lightweight summaries. */
export async function searchTrialPage(params: TrialSearchParams, signal?: AbortSignal): Promise<TrialSearchPage> {
  // Input guards — deterministic, so validate once outside the retry loop.
  const validated = searchTrialsBodySchema.safeParse(params);
  if (!validated.success) {
    throw new BadRequestError(`ClinicalTrials.gov: ${validated.error.issues.map((i) => i.message).join("; ")}`);
  }
  const pageSize = Math.min(Math.max(validated.data.pageSize ?? 20, 1), MAX_PAGE_SIZE);

  return withRetry(
    async () => {
      const qs = new URLSearchParams();
      if (params.condition != null && params.condition.length > 0) qs.set("query.cond", params.condition);
      if (params.intervention != null && params.intervention.length > 0) qs.set("query.intr", params.intervention);
      if (params.term != null && params.term.length > 0) qs.set("query.term", params.term);
      if (params.status != null && params.status.length > 0) qs.set("filter.overallStatus", params.status.join(","));
      if (params.phase != null) qs.set("filter.advanced", `AREA[Phase]${params.phase}`);
      qs.set("pageSize", String(pageSize));
      qs.set("countTotal", "true");
      if (params.cursor != null) qs.set("pageToken", params.cursor);
      qs.set("fields", SEARCH_FIELDS);

      const response = await http.fetch(`${CTGOV_BASE}/studies?${qs.toString()}`, {
        headers: { Accept: "application/json" },
        timeout: 15_000,
        signal,
      });
      if (!response.ok) await throwCtgovError(response, "search");
      try {
        const data = rawSearchResponseSchema.parse(await response.json());
        return trialSearchPageSchema.parse({
          trials: (data.studies ?? []).map(normalizeSummary),
          totalCount: data.totalCount ?? null,
          nextCursor: data.nextPageToken ?? null,
          sourceUrl: `${CTGOV_BASE}/studies?${qs.toString()}`,
        });
      } catch (err) {
        if (isUpstreamParseError(err)) throw wrapUpstreamParseError("clinicaltrials", "ClinicalTrials.gov search", err);
        throw err;
      }
    },
    { label: "ClinicalTrials.gov search", attempts: 2, baseDelayMs: 1500, signal },
  );
}

/** Fetch one trial's full record (protocol + posted results). Returns null if not found. */
export async function searchTrials(params: TrialSearchParams, signal?: AbortSignal): Promise<ClinicalTrialSummary[]> {
  return (await searchTrialPage(params, signal)).trials;
}

/** Full raw payload is retained beside normalized fields for lossless continuation. */
export async function getTrial(nctId: string, signal?: AbortSignal): Promise<ClinicalTrialDetail | null> {
  return withRetry(
    async () => {
      const response = await http.fetch(`${CTGOV_BASE}/studies/${encodeURIComponent(nctId)}`, {
        headers: { Accept: "application/json" },
        timeout: 15_000,
        signal,
      });
      if (response.status === 404) return null;
      if (!response.ok) await throwCtgovError(response, `study ${nctId}`);
      try {
        const rawRecord = z.json().parse(await response.json());
        return clinicalTrialDetailSchema.parse({ ...normalizeDetail(rawStudySchema.parse(rawRecord)), rawRecord });
      } catch (err) {
        if (isUpstreamParseError(err)) {
          throw wrapUpstreamParseError("clinicaltrials", `ClinicalTrials.gov study ${nctId}`, err);
        }
        throw err;
      }
    },
    { label: `ClinicalTrials.gov getTrial ${nctId}`, attempts: 2, baseDelayMs: 1500, signal },
  );
}
