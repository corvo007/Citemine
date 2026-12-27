import { z } from "zod";
import {
  canonicalTrialId,
  canonicalFdaLabelId,
  normalizedSafetyKey,
  canonicalFdaSafetyId,
  normalizeTrialSearchParams,
} from "@/Lib/Evidence/DomainEvidenceIdentity";
export { canonicalTrialId, canonicalFdaLabelId, canonicalFdaSafetyId } from "@/Lib/Evidence/DomainEvidenceIdentity";
import { formatTrialStatus } from "@/Providers/Domain/ClinicalTrials";
import { formatTrialDetail } from "@/Providers/Domain/ClinicalTrialsFormat";
import {
  buildFdaDrugLabelSearchSpec,
  buildFdaSafetyQuerySpec,
  drugLabelBySetIdUrl,
  requireDrugSafetyIdentity,
} from "@/Providers/Domain/OpenFda";
import { formatDrugLabel, formatDrugSafety } from "@/Providers/Domain/OpenFdaFormat";
import {
  clinicalTrialDetailSchema,
  drugIdentitySchema,
  fdaAdverseEventSummarySchema,
  fdaDrugLabelLookupSchema,
  fdaDrugLabelSchema,
  getDrugLabelBodySchema,
  getDrugSafetyBodySchema,
  type ClinicalTrialSummary,
  type DrugIdentity,
  type FdaDrugLabel,
  type FdaDrugLabelLookup,
  type FdaLabelSection,
  type GetDrugLabelBody,
  type GetDrugSafetyBody,
  type SearchTrialsBody,
  type TrialSearchPage,
  type GetTrialBody,
} from "@/Types/Domain";
import type {
  DrClinicalTrialEvidence,
  DrDomainEvidence,
  DrFdaLabelEvidence,
  DrFdaSafetyEvidence,
  WriterHandoff,
} from "@/Types/DeepResearch";
import type { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { BadRequestError, NotFoundError } from "@/Lib/Errors/ApiError";
import { log } from "@/Lib/Logger";
import { DatabaseEvidenceStore } from "./DatabaseEvidenceStore";
import { SourceActivityLog } from "./SourceActivity";
import { domainRequests, type DomainEvidenceStoreOptions, type DomainRequests } from "./DomainRequests";
import type { DatabaseRead } from "@/Types/Database";

export interface DomainSearchResult {
  trials: ClinicalTrialSummary[];
  page: TrialSearchPage;
  cacheHit: boolean;
}

export interface DomainDetailResult {
  evidence: DrClinicalTrialEvidence;
  cacheHit: boolean;
}

export interface DomainDrugLabelResult {
  lookup: FdaDrugLabelLookup;
  evidence?: DrFdaLabelEvidence;
  cacheHit: boolean;
}

export interface DomainDrugSafetyResult {
  evidence: DrFdaSafetyEvidence | null;
  cacheHit: boolean;
}

export interface DomainRestoreCounts {
  databaseRecords: number;
  clinicalTrials: number;
  fdaLabels: number;
  fdaSafety: number;
  total: number;
  dropped: number;
}

const storedReferenceEnvelopeSchema = z.object({
  kind: z.string(),
  canonicalId: z.string().optional(),
  accessDate: z.string().optional(),
  snapshot: z.unknown().optional(),
  identity: z.unknown().optional(),
});

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ")
    .slice(0, 200);
}

/**
 * Run-scoped live-domain cache and frozen snapshot registry.
 *
 * Search/discovery calls coalesce by every distinguishing dimension. Cite-ready trial, SPL, and
 * FAERS snapshots are frozen once and shared across Researcher/Evaluator/Writer/Reviewer. Failed
 * in-flight entries are always evicted so a later call can retry the real source.
 */
export class DomainEvidenceStore {
  readonly activity = new SourceActivityLog();
  readonly databases = new DatabaseEvidenceStore(this.activity);
  private readonly requests: DomainRequests;

  private readonly trialSearchRequests = new Map<string, Promise<TrialSearchPage>>();
  private readonly trialRequests = new Map<string, Promise<DrClinicalTrialEvidence>>();
  private readonly drugIdentityRequests = new Map<string, Promise<DrugIdentity | null>>();
  private readonly labelLookupRequests = new Map<string, Promise<FdaDrugLabelLookup>>();
  private readonly labelRequests = new Map<string, Promise<DrFdaLabelEvidence | null>>();
  private readonly safetyRequests = new Map<string, Promise<DrFdaSafetyEvidence | null>>();
  private readonly missingLabelSetIds = new Set<string>();
  private readonly emptySafetyKeys = new Set<string>();

  private readonly evidence = new Map<string, DrDomainEvidence>();
  private readonly labelIdentities = new Map<string, DrugIdentity>();
  /** Lowercased set id → the brand (else generic) name a candidate list showed for it. */
  private readonly labelNames = new Map<string, string>();

  constructor(options: DomainEvidenceStoreOptions = {}) {
    this.requests = domainRequests(options, this.activity);
  }

  /**
   * The drug a label set id stands for, to name it to a reader instead of the id: its frozen label's
   * brand or generic name, the name a candidate list showed, or the name it was looked up by. Null for
   * a set id this run has not seen.
   */
  labelDrugName(setId: string): string | null {
    const key = setId.trim().toLowerCase();
    const frozen = this.evidence.get(canonicalFdaLabelId(key));
    const frozenName =
      frozen?.kind === "fda_label" ? (frozen.snapshot.brandNames[0] ?? frozen.snapshot.genericNames[0]) : undefined;
    return frozenName ?? this.labelNames.get(key) ?? this.labelIdentities.get(key)?.inputName ?? null;
  }

  async searchTrials(params: SearchTrialsBody, signal?: AbortSignal): Promise<DomainSearchResult> {
    const normalized = normalizeTrialSearchParams(params);
    const key = JSON.stringify(normalized);
    const cached = this.trialSearchRequests.get(key);
    if (cached != null) {
      const page = await cached;
      return { trials: page.trials, page, cacheHit: true };
    }

    const request = this.requests.searchTrials(normalized, signal);
    this.trialSearchRequests.set(key, request);
    try {
      const page = await request;
      return { trials: page.trials, page, cacheHit: false };
    } catch (error) {
      if (this.trialSearchRequests.get(key) === request) this.trialSearchRequests.delete(key);
      throw error;
    }
  }

  async getTrialDetail(nctId: string, signal?: AbortSignal): Promise<DomainDetailResult> {
    const normalized = nctId.toUpperCase();
    const canonicalId = canonicalTrialId(normalized);
    const frozen = this.evidence.get(canonicalId);
    if (frozen?.kind === "clinical_trial") return { evidence: frozen, cacheHit: true };

    const inFlight = this.trialRequests.get(canonicalId);
    if (inFlight != null) return { evidence: await inFlight, cacheHit: true };

    const request = this.fetchAndFreezeTrial(normalized, signal);
    this.trialRequests.set(canonicalId, request);
    try {
      const item = await request;
      this.evidence.set(canonicalId, item);
      return { evidence: item, cacheHit: false };
    } finally {
      if (this.trialRequests.get(canonicalId) === request) this.trialRequests.delete(canonicalId);
    }
  }

  async getDrugLabel(params: GetDrugLabelBody, signal?: AbortSignal): Promise<DomainDrugLabelResult> {
    const body = getDrugLabelBodySchema.parse(params);
    if (body.setId != null) return this.getDrugLabelBySetId(body.setId, signal);

    const drugName = body.drugName;
    if (drugName == null) throw new BadRequestError("drugName is required when setId is absent");
    const identity = await this.resolveDrug(drugName, signal);
    if (identity == null) {
      return {
        lookup: fdaDrugLabelLookupSchema.parse({
          status: "not_found",
          identity: null,
          sourceUrl: "https://api.fda.gov/drug/label.json",
        }),
        cacheHit: false,
      };
    }

    const labelSearchSpec = buildFdaDrugLabelSearchSpec(identity);
    const key = JSON.stringify({
      matchedRxcui: labelSearchSpec.identity.matchedConcept.rxcui,
      searchExpression: labelSearchSpec.searchExpression,
      offset: body.offset ?? 0,
      pageSize: body.pageSize ?? 20,
    });
    const cached = this.labelLookupRequests.get(key);
    let lookup: FdaDrugLabelLookup;
    let cacheHit = cached != null;
    if (cached != null) {
      lookup = await cached;
    } else {
      const request = this.requests.findDrugLabels(identity, signal, body);
      this.labelLookupRequests.set(key, request);
      try {
        lookup = await request;
      } catch (error) {
        if (this.labelLookupRequests.get(key) === request) this.labelLookupRequests.delete(key);
        throw error;
      }
    }

    if (lookup.status === "candidates") {
      for (const candidate of lookup.candidates) {
        this.labelIdentities.set(candidate.setId.toLowerCase(), identity);
        const name = candidate.brandNames[0] ?? candidate.genericNames[0];
        if (name != null) this.labelNames.set(candidate.setId.toLowerCase(), name);
      }
      return { lookup, cacheHit };
    }
    if (lookup.status === "not_found") return { lookup, cacheHit };

    this.labelIdentities.set(lookup.label.setId.toLowerCase(), identity);
    const item = this.freezeLabel(lookup.label, identity);
    cacheHit = cacheHit || this.evidence.has(item.canonicalId);
    this.evidence.set(item.canonicalId, item);
    return { lookup: { ...lookup, identity }, evidence: item, cacheHit };
  }

  async getDrugSafety(params: GetDrugSafetyBody, signal?: AbortSignal): Promise<DomainDrugSafetyResult> {
    const body = getDrugSafetyBodySchema.parse(params);
    const identity = requireDrugSafetyIdentity(await this.resolveDrug(body.drugName, signal), body.drugName);
    const spec = buildFdaSafetyQuerySpec(identity, body);
    const key = normalizedSafetyKey(spec);
    const canonicalId = canonicalFdaSafetyId(spec);
    const frozen = this.evidence.get(canonicalId);
    if (frozen?.kind === "fda_safety") return { evidence: frozen, cacheHit: true };
    if (this.emptySafetyKeys.has(key)) return { evidence: null, cacheHit: true };

    const inFlight = this.safetyRequests.get(key);
    if (inFlight != null) return { evidence: await inFlight, cacheHit: true };

    const request = this.fetchAndFreezeSafety(identity, body, signal);
    this.safetyRequests.set(key, request);
    try {
      const item = await request;
      if (item != null) this.evidence.set(item.canonicalId, item);
      else this.emptySafetyKeys.add(key);
      return { evidence: item, cacheHit: false };
    } finally {
      if (this.safetyRequests.get(key) === request) this.safetyRequests.delete(key);
    }
  }

  get(canonicalId: string): DrDomainEvidence | undefined {
    return this.evidence.get(canonicalId) ?? this.databases.get(canonicalId);
  }

  list(): DrDomainEvidence[] {
    return [...this.evidence.values(), ...this.databases.list()];
  }

  listClinicalTrials(): DrClinicalTrialEvidence[] {
    return this.list().filter((item): item is DrClinicalTrialEvidence => item.kind === "clinical_trial");
  }

  /** Hydrate frozen domain references from a completed DR query or earlier follow-ups (resume, debug and follow-up paths). */
  restoreReportReferences(references: unknown): DomainRestoreCounts {
    const dbRestore = this.databases.restore(references);
    const counts: DomainRestoreCounts = {
      clinicalTrials: 0,
      fdaLabels: 0,
      fdaSafety: 0,
      databaseRecords: dbRestore.restored,
      total: 0,
      dropped: dbRestore.dropped,
    };
    if (!Array.isArray(references)) return counts;

    const drop = (reason: string): void => {
      log.warn({ module: "DomainEvidence" }, reason);
      counts.dropped++;
    };

    for (const reference of references) {
      const parsedEnvelope = storedReferenceEnvelopeSchema.safeParse(reference);
      if (!parsedEnvelope.success) {
        drop(`Dropping malformed frozen domain reference: ${formatZodIssues(parsedEnvelope.error)}`);
        continue;
      }
      const record = parsedEnvelope.data;
      if (record.kind === "database_record" || record.kind === "paper" || record.kind === "paper_chunk") continue;
      const refLabel = record.canonicalId ?? "unknown";
      if (record.kind !== "clinical_trial" && record.kind !== "fda_label" && record.kind !== "fda_safety") {
        drop(`Dropping frozen domain reference with unknown kind "${record.kind}" (${refLabel})`);
        continue;
      }
      const accessDate = record.accessDate;
      if (accessDate == null) {
        drop(`Dropping frozen ${record.kind} (${refLabel}): missing accessDate`);
        continue;
      }

      switch (record.kind) {
        case "clinical_trial": {
          const parsedSnapshot = clinicalTrialDetailSchema.safeParse(record.snapshot);
          if (!parsedSnapshot.success) {
            drop(`Dropping frozen clinical_trial (${refLabel}): ${formatZodIssues(parsedSnapshot.error)}`);
            break;
          }
          const snapshot = { ...parsedSnapshot.data, status: formatTrialStatus(parsedSnapshot.data.status) };
          const item: DrClinicalTrialEvidence = {
            kind: "clinical_trial",
            canonicalId: canonicalTrialId(snapshot.nctId),
            nctId: snapshot.nctId,
            snapshot,
            formattedSnapshot: formatTrialDetail(snapshot, accessDate),
            accessDate,
            url: snapshot.url,
          };
          this.evidence.set(item.canonicalId, item);
          counts.clinicalTrials++;
          break;
        }
        case "fda_label": {
          const parsedSnapshot = fdaDrugLabelSchema.safeParse(record.snapshot);
          if (!parsedSnapshot.success) {
            drop(`Dropping frozen fda_label (${refLabel}): ${formatZodIssues(parsedSnapshot.error)}`);
            break;
          }
          const parsedIdentity = record.identity == null ? null : drugIdentitySchema.safeParse(record.identity);
          if (parsedIdentity != null && !parsedIdentity.success) {
            drop(
              `Dropping frozen fda_label (${refLabel}) due to invalid identity: ${formatZodIssues(parsedIdentity.error)}`,
            );
            break;
          }
          const identity = parsedIdentity == null ? null : parsedIdentity.data;
          const item: DrFdaLabelEvidence = {
            kind: "fda_label",
            canonicalId: canonicalFdaLabelId(parsedSnapshot.data.setId),
            setId: parsedSnapshot.data.setId,
            identity,
            snapshot: parsedSnapshot.data,
            accessDate,
            url: parsedSnapshot.data.dailymedUrl,
            sourceUrl: parsedSnapshot.data.sourceUrl,
          };
          this.evidence.set(item.canonicalId, item);
          if (identity != null) {
            this.labelIdentities.set(item.setId.toLowerCase(), identity);
            this.rememberIdentity(identity);
          }
          counts.fdaLabels++;
          break;
        }
        case "fda_safety": {
          const parsedSnapshot = fdaAdverseEventSummarySchema.safeParse(record.snapshot);
          if (!parsedSnapshot.success) {
            drop(`Dropping frozen fda_safety (${refLabel}): ${formatZodIssues(parsedSnapshot.error)}`);
            break;
          }
          const item: DrFdaSafetyEvidence = {
            kind: "fda_safety",
            canonicalId: canonicalFdaSafetyId(parsedSnapshot.data.query),
            snapshot: parsedSnapshot.data,
            accessDate,
            url: parsedSnapshot.data.sourceUrls.reactionCounts,
          };
          this.evidence.set(item.canonicalId, item);
          this.rememberIdentity(parsedSnapshot.data.identity);
          counts.fdaSafety++;
          break;
        }
      }
    }
    counts.total = counts.clinicalTrials + counts.fdaLabels + counts.fdaSafety + counts.databaseRecords;
    return counts;
  }

  handoffIndex(): NonNullable<WriterHandoff["domainEvidence"]> {
    return this.list().map((item) => {
      switch (item.kind) {
        case "database_record":
          return this.databases.handoff(item);
        case "clinical_trial":
          return {
            kind: "clinical_trial",
            nctId: item.nctId,
            title: item.snapshot.title,
            acronym: item.snapshot.acronym ?? null,
            phase: item.snapshot.phase,
            status: item.snapshot.status,
            hasResults: item.snapshot.hasResults,
            linkedPublicationCount: item.snapshot.linkedPublications?.length ?? 0,
            linkedPublications: (item.snapshot.linkedPublications ?? []).map((publication) => ({
              pmid: publication.pmid,
              doi: publication.doi,
              type: publication.type,
              citation: publication.citation,
            })),
          };
        case "fda_label":
          return {
            kind: "fda_label",
            setId: item.setId,
            brandNames: item.snapshot.brandNames,
            genericNames: item.snapshot.genericNames,
            applicationNumbers: item.snapshot.applicationNumbers,
            productTypes: item.snapshot.productTypes,
            routes: item.snapshot.routes,
            effectiveTime: item.snapshot.effectiveTime,
          };
        case "fda_safety":
          return {
            kind: "fda_safety",
            canonicalId: item.canonicalId,
            drugName: item.snapshot.identity.matchedConcept.name,
            queryScope: item.snapshot.identity.queryScope,
            dateRange: {
              startDate: item.snapshot.query.startDate,
              endDate: item.snapshot.query.endDate,
            },
            datasetLastUpdated: item.snapshot.datasetLastUpdated,
            topReactionTerms: item.snapshot.topReactions.slice(0, 5).map((reaction) => reaction.term),
          };
      }
    });
  }

  formatForAgent(
    item: DrDomainEvidence,
    shortTags?: ShortTagRegistry,
    options: {
      labelSections?: FdaLabelSection[];
      trialRead?: Partial<GetTrialBody>;
      labelRead?: Partial<GetDrugLabelBody>;
      databaseRead?: Partial<DatabaseRead>;
    } = {},
  ): string {
    const citationId = shortTags?.tagFor(item.canonicalId) ?? item.canonicalId;
    switch (item.kind) {
      case "database_record":
        return this.databases.format(item, shortTags, options.databaseRead);
      case "clinical_trial": {
        const sourceLabel = `[${item.nctId}]`;
        const citedLabel = `[${citationId}] Trial ${item.nctId} —`;
        const formatted =
          options.trialRead == null
            ? item.formattedSnapshot
            : formatTrialDetail(item.snapshot, item.accessDate, options.trialRead);
        const body = formatted.startsWith(sourceLabel)
          ? citedLabel + formatted.slice(sourceLabel.length)
          : `${citedLabel}\n${formatted}`;
        const instruction =
          shortTags != null
            ? `Cite this frozen trial snapshot with [${citationId}] exactly. Study unit: ${item.nctId}. The registry and result/protocol publications that explicitly identify this trial are one underlying study, not independent confirmation; BACKGROUND references are discovery leads only.`
            : `Canonical evidence id: [${item.canonicalId}].`;
        return `${body}\n\n${instruction}`;
      }
      case "fda_label": {
        const body = formatDrugLabel(item.snapshot, options.labelSections, item.accessDate, options.labelRead);
        const instruction =
          shortTags != null
            ? `Cite this frozen FDA label with [${citationId}] exactly. Use it for current regulatory labeling; do not present it as an independent replication of the trials summarized in the label.`
            : `Canonical evidence id: [${item.canonicalId}].`;
        return `[${citationId}] FDA label snapshot\n${body}\n\n${instruction}`;
      }
      case "fda_safety": {
        const body = formatDrugSafety(item.snapshot, item.accessDate);
        const instruction =
          shortTags != null
            ? `Cite this frozen FAERS aggregate with [${citationId}] exactly. It supports a spontaneous-report signal statement only; it cannot support incidence, causality, comparative safety, or absence-of-risk claims.`
            : `Canonical evidence id: [${item.canonicalId}].`;
        return `[${citationId}] FAERS signal snapshot\n${body}\n\n${instruction}`;
      }
    }
  }

  private async resolveDrug(name: string, signal?: AbortSignal): Promise<DrugIdentity | null> {
    const key = name.trim().toLowerCase();
    const cached = this.drugIdentityRequests.get(key);
    if (cached != null) return cached;
    const request = this.requests.resolveDrug(name.trim(), signal);
    this.drugIdentityRequests.set(key, request);
    try {
      const identity = await request;
      if (identity != null) this.rememberIdentity(identity);
      return identity;
    } catch (error) {
      if (this.drugIdentityRequests.get(key) === request) this.drugIdentityRequests.delete(key);
      throw error;
    }
  }

  private async getDrugLabelBySetId(setId: string, signal?: AbortSignal): Promise<DomainDrugLabelResult> {
    const normalized = setId.trim().toLowerCase();
    const canonicalId = canonicalFdaLabelId(normalized);
    const frozen = this.evidence.get(canonicalId);
    if (frozen?.kind === "fda_label") {
      return {
        lookup: { status: "label", identity: frozen.identity, label: frozen.snapshot },
        evidence: frozen,
        cacheHit: true,
      };
    }
    if (this.missingLabelSetIds.has(normalized)) {
      return {
        lookup: { status: "not_found", identity: null, sourceUrl: drugLabelBySetIdUrl(normalized) },
        cacheHit: true,
      };
    }

    const inFlight = this.labelRequests.get(normalized);
    if (inFlight != null) {
      const item = await inFlight;
      return item != null
        ? { lookup: { status: "label", identity: item.identity, label: item.snapshot }, evidence: item, cacheHit: true }
        : {
            lookup: { status: "not_found", identity: null, sourceUrl: drugLabelBySetIdUrl(normalized) },
            cacheHit: true,
          };
    }

    const request = this.fetchAndFreezeLabel(normalized, signal);
    this.labelRequests.set(normalized, request);
    try {
      const item = await request;
      if (item == null) {
        this.missingLabelSetIds.add(normalized);
        return {
          lookup: { status: "not_found", identity: null, sourceUrl: drugLabelBySetIdUrl(normalized) },
          cacheHit: false,
        };
      }
      this.evidence.set(item.canonicalId, item);
      return {
        lookup: { status: "label", identity: item.identity, label: item.snapshot },
        evidence: item,
        cacheHit: false,
      };
    } finally {
      if (this.labelRequests.get(normalized) === request) this.labelRequests.delete(normalized);
    }
  }

  private async fetchAndFreezeTrial(nctId: string, signal?: AbortSignal): Promise<DrClinicalTrialEvidence> {
    const snapshot = await this.requests.getTrial(nctId, signal);
    if (snapshot == null) throw new NotFoundError(`Clinical trial not found: ${nctId}`);
    const accessDate = this.requests.today();
    return {
      kind: "clinical_trial",
      canonicalId: canonicalTrialId(snapshot.nctId),
      nctId: snapshot.nctId,
      snapshot,
      formattedSnapshot: formatTrialDetail(snapshot, accessDate),
      accessDate,
      url: snapshot.url,
    };
  }

  private async fetchAndFreezeLabel(setId: string, signal?: AbortSignal): Promise<DrFdaLabelEvidence | null> {
    const snapshot = await this.requests.getDrugLabel(setId, signal);
    if (snapshot == null) return null;
    return this.freezeLabel(snapshot, this.labelIdentities.get(setId.toLowerCase()) ?? null);
  }

  private freezeLabel(snapshot: FdaDrugLabel, identity: DrugIdentity | null): DrFdaLabelEvidence {
    const canonicalId = canonicalFdaLabelId(snapshot.setId);
    const existing = this.evidence.get(canonicalId);
    if (existing?.kind === "fda_label") {
      if (existing.identity == null && identity != null) return { ...existing, identity };
      return existing;
    }
    return {
      kind: "fda_label",
      canonicalId,
      setId: snapshot.setId,
      identity,
      snapshot,
      accessDate: this.requests.today(),
      url: snapshot.dailymedUrl,
      sourceUrl: snapshot.sourceUrl,
    };
  }

  private async fetchAndFreezeSafety(
    identity: DrugIdentity,
    params: GetDrugSafetyBody,
    signal?: AbortSignal,
  ): Promise<DrFdaSafetyEvidence | null> {
    const snapshot = await this.requests.getDrugSafety(identity, params, signal);
    if (snapshot == null) return null;
    return {
      kind: "fda_safety",
      canonicalId: canonicalFdaSafetyId(snapshot.query),
      snapshot,
      accessDate: this.requests.today(),
      url: snapshot.sourceUrls.reactionCounts,
    };
  }

  private rememberIdentity(identity: DrugIdentity): void {
    // A DrugIdentity carries query scope. Ingredient names inside a brand/product identity are
    // related concepts, not interchangeable cache aliases; reusing them would silently keep the
    // brand/product openFDA field when a later call explicitly asks for the ingredient.
    const key = identity.inputName.trim().toLowerCase();
    if (key.length > 0 && !this.drugIdentityRequests.has(key)) {
      this.drugIdentityRequests.set(key, Promise.resolve(identity));
    }
  }
}
