import { z } from "zod";
import { dailymedLabelUrl, getDailyMedLabel } from "./DailyMed";
import { isUpstreamParseError, parseUpstreamSchema, wrapUpstreamParseError } from "./DatabaseShared";
import { withApplicant, withApplicantLabels } from "./LabelApplicants";
import { http } from "@/Lib/HttpClient";
import { BadRequestError, NotFoundError, ProviderError, RateLimitError } from "@/Lib/Errors/ApiError";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { resolveDrugIdentity } from "@/Providers/Domain/RxNorm";
import {
  FDA_FAERS_REACTION_COUNT_FIELD,
  FDA_FAERS_TOP_N,
  FDA_LABEL_SECTIONS,
  drugIdentitySchema,
  fdaAdverseEventSummarySchema,
  fdaDrugLabelSearchSpecSchema,
  fdaDrugLabelLookupSchema,
  fdaDrugLabelSchema,
  fdaSafetyQuerySpecSchema,
  getDrugLabelBodySchema,
  getDrugSafetyBodySchema,
  type DrugIdentity,
  type FdaAdverseEventSummary,
  type FdaDrugLabel,
  type FdaDrugLabelCandidate,
  type FdaDrugLabelLookup,
  type FdaDrugLabelSearchSpec,
  type FdaLabelSection,
  type FdaSafetyQuerySpec,
  type GetDrugLabelBody,
  type GetDrugSafetyBody,
} from "@/Types/Domain";

/**
 * openFDA live clients for Structured Product Labels and FAERS aggregates.
 *
 * No result is persisted into the paper corpus. The DR run store freezes explicitly selected label
 * sets and FAERS query snapshots. The optional API key is read from CITEMINE_OPENFDA_API_KEY and is
 * never included in source/provenance URLs.
 */

const OPENFDA_BASE = "https://api.fda.gov";
const LABEL_DISCOVERY_LIMIT = 20;

const rawMetaSchema = z.object({
  last_updated: z.string().optional(),
  results: z
    .object({ skip: z.number().optional(), limit: z.number().optional(), total: z.number().optional() })
    .optional(),
});

const rawOpenFdaFieldsSchema = z
  .object({
    application_number: z.array(z.string()).optional(),
    product_type: z.array(z.string()).optional(),
    brand_name: z.array(z.string()).optional(),
    generic_name: z.array(z.string()).optional(),
    substance_name: z.array(z.string()).optional(),
    manufacturer_name: z.array(z.string()).optional(),
    route: z.array(z.string()).optional(),
    rxcui: z.array(z.string()).optional(),
    spl_id: z.array(z.string()).optional(),
    spl_set_id: z.array(z.string()).optional(),
  })
  .catchall(z.json());

const rawLabelSchema = z
  .object({
    id: z.string().optional(),
    set_id: z.string().optional(),
    effective_time: z.string().optional(),
    version: z.union([z.string(), z.number()]).optional(),
    openfda: rawOpenFdaFieldsSchema.optional(),
    boxed_warning: z.array(z.string()).optional(),
    indications_and_usage: z.array(z.string()).optional(),
    dosage_and_administration: z.array(z.string()).optional(),
    contraindications: z.array(z.string()).optional(),
    warnings_and_cautions: z.array(z.string()).optional(),
    adverse_reactions: z.array(z.string()).optional(),
    drug_interactions: z.array(z.string()).optional(),
    clinical_pharmacology: z.array(z.string()).optional(),
    mechanism_of_action: z.array(z.string()).optional(),
    pharmacodynamics: z.array(z.string()).optional(),
    pharmacokinetics: z.array(z.string()).optional(),
    clinical_studies: z.array(z.string()).optional(),
    pregnancy: z.array(z.string()).optional(),
    pediatric_use: z.array(z.string()).optional(),
    geriatric_use: z.array(z.string()).optional(),
    use_in_specific_populations: z.array(z.string()).optional(),
  })
  .catchall(z.json());

type RawLabel = z.infer<typeof rawLabelSchema>;

const rawLabelResponseSchema = z.object({
  meta: rawMetaSchema,
  results: z.array(rawLabelSchema).optional(),
});

const rawEventResponseSchema = z.object({
  meta: rawMetaSchema,
  results: z.array(z.unknown()).optional(),
});

const rawCountResponseSchema = z.object({
  meta: rawMetaSchema,
  results: z.array(z.object({ term: z.string(), count: z.number().int().nonnegative() })).optional(),
});

const openFdaErrorSchema = z.object({
  error: z.object({ code: z.string().optional(), message: z.string().optional() }).optional(),
});

type OpenFdaFetchResult = { found: true; data: unknown } | { found: false };

function openFdaApiUrl(publicUrl: string): string {
  const apiKey = process.env["CITEMINE_OPENFDA_API_KEY"]?.trim();
  if (apiKey == null || apiKey.length === 0) return publicUrl;
  const url = new URL(publicUrl);
  url.searchParams.set("api_key", apiKey);
  return url.toString();
}

async function throwOpenFdaError(
  response: Awaited<ReturnType<typeof http.fetch>>,
  context: string,
  body: string,
): Promise<never> {
  if (response.status === 429) throw new RateLimitError(`openFDA ${context} rate-limited`, "openfda");
  if (response.status === 408) {
    throw new ProviderError(`openFDA ${context} timed out: ${response.status} ${body}`, "openfda", true);
  }
  if (response.status >= 400 && response.status < 500) {
    throw new BadRequestError(`openFDA ${context} rejected: ${response.status} ${body}`);
  }
  throw new ProviderError(`openFDA ${context} error: ${response.status} ${body}`, "openfda", true);
}

async function fetchOpenFda(publicUrl: string, context: string, signal?: AbortSignal): Promise<OpenFdaFetchResult> {
  return withRetry(
    async () => {
      const response = await http.fetch(openFdaApiUrl(publicUrl), {
        headers: { Accept: "application/json" },
        timeout: 20_000,
        signal,
      });
      if (response.ok) {
        try {
          return { found: true, data: await response.json() };
        } catch (err) {
          if (isUpstreamParseError(err)) throw wrapUpstreamParseError("openfda", `openFDA ${context}`, err);
          throw err;
        }
      }

      const body = (await response.text()).slice(0, 500);
      if (response.status === 404) {
        let code: string | undefined;
        try {
          code = openFdaErrorSchema.parse(JSON.parse(body)).error?.code;
        } catch {
          // A malformed 404 response is still not a provider success; fall through to the typed error.
        }
        if (code === "NOT_FOUND") return { found: false };
      }
      return throwOpenFdaError(response, context, body);
    },
    { label: `openFDA ${context}`, attempts: 2, baseDelayMs: 1500, signal },
  );
}

function uniqueStrings(values: string[] | undefined): string[] {
  return [...new Set((values ?? []).map((value) => value.trim()).filter((value) => value.length > 0))];
}

export function drugLabelBySetIdUrl(setId: string): string {
  const normalized = setId.trim().toLowerCase();
  const qs = new URLSearchParams({ search: `set_id:"${escapeSearchValue(normalized)}"`, limit: "1" });
  return `${OPENFDA_BASE}/drug/label.json?${qs.toString()}`;
}

function labelSearchField(identity: DrugIdentity): string {
  switch (identity.openFdaSearchField) {
    case "generic_name":
      return "openfda.generic_name.exact";
    case "brand_name":
      return "openfda.brand_name.exact";
    case "product_rxcui":
      return "openfda.rxcui.exact";
  }
}

function eventSearchField(field: FdaSafetyQuerySpec["searchField"]): string {
  switch (field) {
    case "substance_name":
      return "patient.drug.openfda.substance_name.exact";
    case "generic_name":
      return "patient.drug.openfda.generic_name.exact";
    case "brand_name":
      return "patient.drug.openfda.brand_name.exact";
    case "product_rxcui":
      return "patient.drug.openfda.rxcui.exact";
  }
}

function escapeSearchValue(value: string): string {
  return value.replace(/\\/gu, "\\\\").replace(/"/gu, '\\"');
}

function exactClause(field: string, value: string): string {
  return `${field}:"${escapeSearchValue(value)}"`;
}

function labelSearchTerm(identity: DrugIdentity): string {
  const term = identity.openFdaSearchTerm.trim();
  // SPL generic names are indexed in uppercase, while brand-name casing is source-specific
  // (for example, Lipitor matches and LIPITOR does not). Product RxCUIs are identifiers.
  return identity.openFdaSearchField === "generic_name" ? term.toUpperCase() : term;
}

function exactGroupClause(field: string, terms: string[]): string {
  const clauses = [...new Set(terms)].map((term) => exactClause(field, term));
  if (clauses.length === 0) throw new BadRequestError(`At least one exact search term is required for ${field}`);
  if (clauses.length === 1) return clauses.join("");
  return `(${clauses.join(" OR ")})`;
}

function brandExactVariants(identity: DrugIdentity): string[] {
  const term = identity.openFdaSearchTerm.trim();
  const input = identity.inputName.trim();
  return [...new Set([term, term.toUpperCase(), input, input.toUpperCase()].filter((v) => v.length > 0))];
}

function labelSearchExpression(identity: DrugIdentity): string {
  if (identity.queryScope === "brand") {
    return exactGroupClause(labelSearchField(identity), brandExactVariants(identity));
  }
  if (identity.queryScope !== "ingredient") {
    return exactClause(labelSearchField(identity), labelSearchTerm(identity));
  }

  const field = "openfda.substance_name.exact";
  const groups = identity.ingredientGroups.map((group) => {
    const names =
      identity.matchedConcept.tty === "PIN"
        ? group.preciseIngredients
            .filter((concept) => concept.rxcui === identity.matchedConcept.rxcui)
            .map((concept) => concept.name)
        : [group.ingredient.name, ...group.preciseIngredients.map((concept) => concept.name)];
    return [...new Set(names.map((name) => name.trim().toUpperCase()).filter((name) => name.length > 0))];
  });
  const nonEmptyGroups = groups.filter((group) => group.length > 0);
  if (nonEmptyGroups.length === 0) {
    return exactClause(field, identity.openFdaSearchTerm.trim().toUpperCase());
  }
  return nonEmptyGroups.map((group) => exactGroupClause(field, group)).join(" AND ");
}

export function buildFdaDrugLabelSearchSpec(identity: DrugIdentity): FdaDrugLabelSearchSpec {
  const resolvedIdentity = drugIdentitySchema.parse(identity);
  return fdaDrugLabelSearchSpecSchema.parse({
    identity: resolvedIdentity,
    searchExpression: labelSearchExpression(resolvedIdentity),
  });
}

function normalizeLabelCandidate(raw: RawLabel): FdaDrugLabelCandidate {
  const openfda = raw.openfda;
  const setId = raw.set_id ?? openfda?.spl_set_id?.[0] ?? "";
  return {
    setId,
    splId: raw.id ?? openfda?.spl_id?.[0] ?? null,
    version: raw.version != null ? String(raw.version) : null,
    effectiveTime: raw.effective_time ?? null,
    applicationNumbers: uniqueStrings(openfda?.application_number),
    productTypes: uniqueStrings(openfda?.product_type),
    brandNames: uniqueStrings(openfda?.brand_name),
    genericNames: uniqueStrings(openfda?.generic_name),
    substanceNames: uniqueStrings(openfda?.substance_name),
    manufacturers: uniqueStrings(openfda?.manufacturer_name),
    routes: uniqueStrings(openfda?.route),
    productRxcuis: uniqueStrings(openfda?.rxcui),
    dailymedUrl: dailymedLabelUrl(setId),
    // Drugs@FDA names the holder afterwards (LabelApplicants.ts); null until it does.
    applicant: null,
    labelerIsApplicant: null,
    labelSource: "openfda",
  };
}

function normalizeLabel(raw: RawLabel, datasetLastUpdated: string | null): FdaDrugLabel {
  const candidate = normalizeLabelCandidate(raw);
  const sections: Partial<Record<FdaLabelSection, string[]>> = {};
  for (const key of FDA_LABEL_SECTIONS) {
    const values = uniqueStrings(raw[key]);
    if (values.length > 0) sections[key] = values;
  }
  return fdaDrugLabelSchema.parse({
    ...candidate,
    rawRecord: z.json().parse(raw),
    datasetLastUpdated,
    sourceUrl: drugLabelBySetIdUrl(candidate.setId),
    sections,
  });
}

function dedupeCandidates(candidates: FdaDrugLabelCandidate[]): FdaDrugLabelCandidate[] {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    if (seen.has(candidate.setId)) return false;
    seen.add(candidate.setId);
    return true;
  });
}

/** Search by a resolved name. Multiple SPL sets remain candidates and are never selected silently. */
export async function findDrugLabels(
  identity: DrugIdentity,
  signal?: AbortSignal,
  options: Pick<GetDrugLabelBody, "offset" | "pageSize"> = {},
): Promise<FdaDrugLabelLookup> {
  const spec = buildFdaDrugLabelSearchSpec(identity);
  const resolvedIdentity = spec.identity;
  const buildLabelUrl = (search: string): string => {
    const qs = new URLSearchParams({
      search,
      limit: String(options.pageSize ?? LABEL_DISCOVERY_LIMIT),
      skip: String(options.offset ?? 0),
      sort: "set_id:asc",
    });
    return `${OPENFDA_BASE}/drug/label.json?${qs.toString()}`;
  };
  let sourceUrl = buildLabelUrl(spec.searchExpression);
  let fetched = await fetchOpenFda(sourceUrl, `label search ${resolvedIdentity.matchedConcept.name}`, signal);
  let usedBrandFallback = false;
  if (!fetched.found && resolvedIdentity.queryScope === "brand") {
    // Some SPL brands include a dosage-form suffix (e.g. "NURTEC ODT") when queried by base BN ("Nurtec").
    const phraseUrl = buildLabelUrl(
      `openfda.brand_name:"${escapeSearchValue(resolvedIdentity.openFdaSearchTerm.trim())}"`,
    );
    const phraseFetched = await fetchOpenFda(
      phraseUrl,
      `label brand fallback ${resolvedIdentity.matchedConcept.name}`,
      signal,
    );
    if (phraseFetched.found) {
      sourceUrl = phraseUrl;
      fetched = phraseFetched;
      usedBrandFallback = true;
    }
  }
  if (!fetched.found)
    return fdaDrugLabelLookupSchema.parse({ status: "not_found", identity: resolvedIdentity, sourceUrl });

  const raw = parseUpstreamSchema(rawLabelResponseSchema, fetched.data, "openfda", "openFDA label search");
  const datasetLastUpdated = raw.meta.last_updated ?? null;
  const totalMatches = raw.meta.results?.total ?? raw.results?.length ?? 0;
  const labels = raw.results ?? [];
  const openFdaCandidates = dedupeCandidates(labels.map(normalizeLabelCandidate));
  const candidates = await withApplicantLabels(openFdaCandidates, signal);
  const addedFromDailyMed = candidates.length - openFdaCandidates.length;

  // Non-exact brand phrase fallbacks never auto-select a single hit; caller must confirm setId.
  if (!usedBrandFallback && totalMatches === 1 && labels.length === 1 && candidates.length === 1) {
    const [label] = labels;
    const [annotated] = candidates;
    if (label == null || annotated == null)
      throw new ProviderError("openFDA label search returned inconsistent result metadata", "openfda", false);
    return fdaDrugLabelLookupSchema.parse({
      status: "label",
      identity: resolvedIdentity,
      label: {
        ...normalizeLabel(label, datasetLastUpdated),
        applicant: annotated.applicant,
        labelerIsApplicant: annotated.labelerIsApplicant,
      },
    });
  }
  if (candidates.length === 0)
    return fdaDrugLabelLookupSchema.parse({ status: "not_found", identity: resolvedIdentity, sourceUrl });
  return fdaDrugLabelLookupSchema.parse({
    status: "candidates",
    identity: resolvedIdentity,
    candidates,
    totalMatches: totalMatches + addedFromDailyMed,
    offset: options.offset ?? 0,
    nextOffset: (options.offset ?? 0) + labels.length < totalMatches ? (options.offset ?? 0) + labels.length : null,
    datasetLastUpdated,
    sourceUrl,
  });
}

/** Fetch one explicitly selected SPL set, from DailyMed when openFDA does not hold it. */
export async function getDrugLabelBySetId(setId: string, signal?: AbortSignal): Promise<FdaDrugLabel | null> {
  const normalized = setId.trim().toLowerCase();
  if (normalized.length === 0) throw new BadRequestError("SPL setId is required");
  const sourceUrl = drugLabelBySetIdUrl(normalized);
  const fetched = await fetchOpenFda(sourceUrl, `label set ${normalized}`, signal);
  if (!fetched.found) {
    const dailyMed = await getDailyMedLabel(normalized, signal);
    return dailyMed == null ? null : withApplicant(dailyMed, signal);
  }
  const raw = parseUpstreamSchema(rawLabelResponseSchema, fetched.data, "openfda", `openFDA label set ${normalized}`);
  const labels = raw.results ?? [];
  if (labels.length !== 1) {
    throw new ProviderError(
      `openFDA returned ${labels.length} current records for SPL set ${normalized}; refusing to choose one implicitly`,
      "openfda",
      false,
    );
  }
  const [label] = labels;
  if (label == null) throw new ProviderError(`openFDA omitted SPL set ${normalized}`, "openfda", false);
  const openFdaLabel = normalizeLabel(label, raw.meta.last_updated ?? null);
  // A recent SPL can lack openFDA's harmonized fields (application, labeler, brand); DailyMed's copy has them.
  if (openFdaLabel.applicationNumbers.length === 0 && openFdaLabel.manufacturers.length === 0) {
    const dailyMed = await getDailyMedLabel(normalized, signal);
    if (dailyMed != null) return withApplicant(dailyMed, signal);
  }
  return withApplicant(openFdaLabel, signal);
}

/** High-level route/MCP helper. DR uses the same low-level functions through its run-scoped store. */
export async function lookupDrugLabel(params: GetDrugLabelBody, signal?: AbortSignal): Promise<FdaDrugLabelLookup> {
  const body = getDrugLabelBodySchema.parse(params);
  if (body.setId != null) {
    const label = await getDrugLabelBySetId(body.setId, signal);
    const sourceUrl = drugLabelBySetIdUrl(body.setId);
    return label != null
      ? fdaDrugLabelLookupSchema.parse({ status: "label", identity: null, label })
      : fdaDrugLabelLookupSchema.parse({ status: "not_found", identity: null, sourceUrl });
  }
  const drugName = body.drugName;
  if (drugName == null) throw new BadRequestError("drugName is required when setId is absent");
  const identity = await resolveDrugIdentity(drugName, signal);
  if (identity == null) {
    const qs = new URLSearchParams({ search: exactClause("openfda.generic_name.exact", drugName), limit: "1" });
    return fdaDrugLabelLookupSchema.parse({
      status: "not_found",
      identity: null,
      sourceUrl: `${OPENFDA_BASE}/drug/label.json?${qs.toString()}`,
    });
  }
  return findDrugLabels(identity, signal, body);
}

function canonicalSearchTerm(identity: DrugIdentity): string {
  return identity.openFdaSearchField === "product_rxcui"
    ? identity.openFdaSearchTerm.trim()
    : identity.openFdaSearchTerm.trim().toUpperCase();
}

function canonicalSafetySearchTerms(identity: DrugIdentity): string[] {
  if (identity.queryScope === "brand") {
    const canonical = canonicalSearchTerm(identity);
    const rawInput = identity.inputName.trim().toUpperCase();
    return [...new Set([rawInput, canonical].filter((term) => term.length > 0))];
  }
  if (identity.queryScope !== "ingredient") return [canonicalSearchTerm(identity)];
  const group = identity.ingredientGroups[0];
  if (group == null) return [identity.openFdaSearchTerm.trim().toUpperCase()];
  const concepts =
    identity.matchedConcept.tty === "PIN"
      ? group.preciseIngredients.filter((concept) => concept.rxcui === identity.matchedConcept.rxcui)
      : [group.ingredient, ...group.preciseIngredients];
  const terms = [
    ...new Set(concepts.map((concept) => concept.name.trim().toUpperCase()).filter((term) => term.length > 0)),
  ];
  return terms.length > 0 ? terms : [identity.openFdaSearchTerm.trim().toUpperCase()];
}

export function buildFdaSafetyQuerySpec(identity: DrugIdentity, params: GetDrugSafetyBody): FdaSafetyQuerySpec {
  const body = getDrugSafetyBodySchema.parse(params);
  const resolvedIdentity = drugIdentitySchema.parse(identity);
  if (resolvedIdentity.queryScope === "ingredient" && resolvedIdentity.ingredientGroups.length > 1) {
    throw new BadRequestError(
      `FAERS cannot safely bind multiple ingredient names to one patient.drug entry for "${resolvedIdentity.matchedConcept.name}". Query a specific brand or product instead.`,
    );
  }
  return fdaSafetyQuerySpecSchema.parse({
    identity: resolvedIdentity,
    searchField: resolvedIdentity.queryScope === "ingredient" ? "substance_name" : resolvedIdentity.openFdaSearchField,
    searchTerms: canonicalSafetySearchTerms(resolvedIdentity),
    startDate: body.startDate ?? null,
    endDate: body.endDate ?? null,
    countField: FDA_FAERS_REACTION_COUNT_FIELD,
    topN: FDA_FAERS_TOP_N,
  });
}

function compactDate(value: string): string {
  return value.replace(/-/gu, "");
}

function buildFaersSearch(spec: FdaSafetyQuerySpec): string {
  const clauses = [exactGroupClause(eventSearchField(spec.searchField), spec.searchTerms)];
  if (spec.startDate != null || spec.endDate != null) {
    clauses.push(
      `receivedate:[${spec.startDate != null ? compactDate(spec.startDate) : "19000101"} TO ${
        spec.endDate != null ? compactDate(spec.endDate) : "99991231"
      }]`,
    );
  }
  return clauses.join(" AND ");
}

function eventUrl(search: string, extra: Record<string, string>): string {
  const qs = new URLSearchParams({ search, ...extra });
  return `${OPENFDA_BASE}/drug/event.json?${qs.toString()}`;
}

interface ReportTotal {
  total: number;
  datasetLastUpdated: string | null;
}

async function getReportTotal(publicUrl: string, context: string, signal?: AbortSignal): Promise<ReportTotal | null> {
  const fetched = await fetchOpenFda(publicUrl, context, signal);
  if (!fetched.found) return null;
  const raw = parseUpstreamSchema(rawEventResponseSchema, fetched.data, "openfda", `openFDA ${context}`);
  return { total: raw.meta.results?.total ?? 0, datasetLastUpdated: raw.meta.last_updated ?? null };
}

/** Fetch a frozen descriptive FAERS signal summary for an already resolved drug identity. */
export async function getDrugSafetyForIdentity(
  identity: DrugIdentity,
  params: GetDrugSafetyBody,
  signal?: AbortSignal,
): Promise<FdaAdverseEventSummary | null> {
  const spec = buildFdaSafetyQuerySpec(identity, params);
  const baseSearch = buildFaersSearch(spec);
  const sourceUrls = {
    allReports: eventUrl(baseSearch, { limit: "1" }),
    seriousReports: eventUrl(`${baseSearch} AND serious:1`, { limit: "1" }),
    deathReports: eventUrl(`${baseSearch} AND seriousnessdeath:1`, { limit: "1" }),
    reactionCounts: eventUrl(baseSearch, { count: spec.countField, limit: String(spec.topN) }),
  };

  const searchLabel = spec.searchTerms.join(" OR ");
  const allReports = await getReportTotal(sourceUrls.allReports, `FAERS reports ${searchLabel}`, signal);
  if (allReports == null) {
    // Preserve the completed query even when openFDA returns NOT_FOUND. Empty subsets
    // follow from the empty parent scope; no further aggregation requests are needed.
    return fdaAdverseEventSummarySchema.parse({
      identity,
      query: spec,
      totalReportCount: 0,
      seriousReportCount: 0,
      deathReportCount: 0,
      topReactions: [],
      datasetLastUpdated: null,
      sourceUrls,
    });
  }

  const [seriousReports, deathReports, reactionResponse] = await Promise.all([
    getReportTotal(sourceUrls.seriousReports, `FAERS serious reports ${searchLabel}`, signal),
    getReportTotal(sourceUrls.deathReports, `FAERS death reports ${searchLabel}`, signal),
    fetchOpenFda(sourceUrls.reactionCounts, `FAERS reaction counts ${searchLabel}`, signal),
  ]);
  const rawCounts = reactionResponse.found
    ? parseUpstreamSchema(
        rawCountResponseSchema,
        reactionResponse.data,
        "openfda",
        `openFDA FAERS reaction counts ${searchLabel}`,
      )
    : null;

  return fdaAdverseEventSummarySchema.parse({
    identity,
    query: spec,
    totalReportCount: allReports.total,
    seriousReportCount: seriousReports?.total ?? 0,
    deathReportCount: deathReports?.total ?? 0,
    topReactions: (rawCounts?.results ?? []).map((item) => ({ term: item.term, reportCount: item.count })),
    datasetLastUpdated: rawCounts?.meta.last_updated ?? allReports.datasetLastUpdated,
    sourceUrls,
  });
}

/** Identity failure is distinct from a completed FAERS query with no matches. */
export function requireDrugSafetyIdentity(identity: DrugIdentity | null, drugName: string): DrugIdentity {
  if (identity == null) {
    throw new NotFoundError(
      `RxNorm could not resolve drug identity: "${drugName}". No FAERS query was executed. Check the spelling or use an exact ingredient, brand, or product name supported by RxNorm. This does not establish absence of reports or risk.`,
    );
  }
  return identity;
}

/** High-level route/MCP helper. */
export async function lookupDrugSafety(
  params: GetDrugSafetyBody,
  signal?: AbortSignal,
): Promise<FdaAdverseEventSummary | null> {
  const body = getDrugSafetyBodySchema.parse(params);
  const identity = requireDrugSafetyIdentity(await resolveDrugIdentity(body.drugName, signal), body.drugName);
  return getDrugSafetyForIdentity(identity, body, signal);
}
