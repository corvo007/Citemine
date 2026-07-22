import { searchTrials, getTrial, formatTrialStatus } from "@/Providers/Domain/ClinicalTrials";
import { formatTrialDetail } from "@/Providers/Domain/ClinicalTrialsFormat";
import { clinicalTrialDetailSchema } from "@/Types/Domain";
import type { ClinicalTrialDetail, ClinicalTrialSummary, SearchTrialsBody } from "@/Types/Domain";
import type { DrClinicalTrialEvidence, WriterHandoff } from "@/Types/DeepResearch";
import type { ShortTagRegistry } from "@/Services/Query/CitationRepair";
import { NotFoundError } from "@/Lib/ApiError";

type SearchTrialsFn = (params: SearchTrialsBody, signal?: AbortSignal) => Promise<ClinicalTrialSummary[]>;
type GetTrialFn = (nctId: string, signal?: AbortSignal) => Promise<ClinicalTrialDetail | null>;

export interface DomainEvidenceStoreOptions {
  searchTrials?: SearchTrialsFn;
  getTrial?: GetTrialFn;
  today?: () => string;
}

export interface DomainSearchResult {
  trials: ClinicalTrialSummary[];
  cacheHit: boolean;
}

export interface DomainDetailResult {
  evidence: DrClinicalTrialEvidence;
  cacheHit: boolean;
}

export function canonicalTrialId(nctId: string): string {
  return `nct-${nctId.toUpperCase()}`;
}

/**
 * Run-scoped ClinicalTrials.gov cache and snapshot registry.
 *
 * Search responses are cached by every distinguishing request dimension. Detailed records are
 * frozen once per NCT ID and reused by Evaluator/Writer, so a mutable live API cannot yield one
 * result during research and a different result during report assembly.
 */
export class DomainEvidenceStore {
  private readonly searchFn: SearchTrialsFn;
  private readonly getTrialFn: GetTrialFn;
  private readonly today: () => string;
  private readonly searchRequests = new Map<string, Promise<ClinicalTrialSummary[]>>();
  private readonly trialRequests = new Map<string, Promise<DrClinicalTrialEvidence>>();
  private readonly trials = new Map<string, DrClinicalTrialEvidence>();

  constructor(options: DomainEvidenceStoreOptions = {}) {
    this.searchFn = options.searchTrials ?? searchTrials;
    this.getTrialFn = options.getTrial ?? getTrial;
    this.today = options.today ?? (() => new Date().toISOString().slice(0, 10));
  }

  async search(params: SearchTrialsBody, signal?: AbortSignal): Promise<DomainSearchResult> {
    const normalized = normalizeSearchParams(params);
    const key = JSON.stringify(normalized);
    const cached = this.searchRequests.get(key);
    if (cached != null) return { trials: await cached, cacheHit: true };

    const request = this.searchFn(normalized, signal);
    this.searchRequests.set(key, request);
    try {
      return { trials: await request, cacheHit: false };
    } catch (error) {
      if (this.searchRequests.get(key) === request) this.searchRequests.delete(key);
      throw error;
    }
  }

  async getDetail(nctId: string, signal?: AbortSignal): Promise<DomainDetailResult> {
    const normalized = nctId.toUpperCase();
    const canonicalId = canonicalTrialId(normalized);
    const frozen = this.trials.get(canonicalId);
    if (frozen != null) return { evidence: frozen, cacheHit: true };

    const inFlight = this.trialRequests.get(canonicalId);
    if (inFlight != null) return { evidence: await inFlight, cacheHit: true };

    const request = this.fetchAndFreeze(normalized, signal);
    this.trialRequests.set(canonicalId, request);
    try {
      const evidence = await request;
      this.trials.set(canonicalId, evidence);
      return { evidence, cacheHit: false };
    } catch (error) {
      throw error;
    } finally {
      if (this.trialRequests.get(canonicalId) === request) this.trialRequests.delete(canonicalId);
    }
  }

  get(canonicalId: string): DrClinicalTrialEvidence | undefined {
    return this.trials.get(canonicalId);
  }

  list(): DrClinicalTrialEvidence[] {
    return [...this.trials.values()];
  }

  /** Hydrate frozen trial references from a completed DR query (used by the resume/debug path). */
  restoreReportReferences(references: unknown): number {
    if (!Array.isArray(references)) return 0;
    let restored = 0;
    for (const reference of references) {
      if (reference == null || typeof reference !== "object" || Array.isArray(reference)) continue;
      const record = reference as Record<string, unknown>;
      if (record["kind"] !== "clinical_trial") continue;
      const parsedSnapshot = clinicalTrialDetailSchema.safeParse(record["snapshot"]);
      const accessDate = record["accessDate"];
      const url = record["url"];
      if (!parsedSnapshot.success || typeof accessDate !== "string" || typeof url !== "string") continue;
      const snapshot = {
        ...parsedSnapshot.data,
        status: formatTrialStatus(parsedSnapshot.data.status),
      };
      const evidence: DrClinicalTrialEvidence = {
        kind: "clinical_trial",
        canonicalId: canonicalTrialId(snapshot.nctId),
        nctId: snapshot.nctId,
        snapshot,
        formattedSnapshot: formatTrialDetail(snapshot, accessDate),
        accessDate,
        url,
      };
      this.trials.set(evidence.canonicalId, evidence);
      restored++;
    }
    return restored;
  }

  handoffIndex(): NonNullable<WriterHandoff["clinicalEvidence"]> {
    return this.list().map((item) => ({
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
    }));
  }

  formatForAgent(evidence: DrClinicalTrialEvidence, shortTags?: ShortTagRegistry): string {
    const citationId = shortTags?.tagFor(evidence.canonicalId) ?? evidence.canonicalId;
    const sourceLabel = `[${evidence.nctId}]`;
    const citedLabel = `[${citationId}] Trial ${evidence.nctId} —`;
    const body = evidence.formattedSnapshot.startsWith(sourceLabel)
      ? citedLabel + evidence.formattedSnapshot.slice(sourceLabel.length)
      : `${citedLabel}\n${evidence.formattedSnapshot}`;
    const instruction =
      shortTags != null
        ? `Cite this frozen trial snapshot with [${citationId}] exactly. Study unit: ${evidence.nctId}. The registry and result/protocol publications that explicitly identify this trial are one underlying study, not independent confirmation; BACKGROUND references are discovery leads only.`
        : `Canonical evidence id: [${evidence.canonicalId}].`;
    return `${body}\n\n${instruction}`;
  }

  private async fetchAndFreeze(nctId: string, signal?: AbortSignal): Promise<DrClinicalTrialEvidence> {
    const snapshot = await this.getTrialFn(nctId, signal);
    if (snapshot == null) throw new NotFoundError(`Clinical trial not found: ${nctId}`);
    const accessDate = this.today();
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
}

function normalizeSearchParams(params: SearchTrialsBody): SearchTrialsBody {
  return {
    condition: params.condition?.trim(),
    intervention: params.intervention?.trim(),
    term: params.term?.trim(),
    status: params.status != null ? [...params.status].sort() : undefined,
    phase: params.phase,
    pageSize: params.pageSize ?? 20,
  };
}
