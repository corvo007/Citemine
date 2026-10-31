import { searchTrialPage, getTrial } from "@/Providers/Domain/ClinicalTrials";
import { findDrugLabels, getDrugLabelBySetId, getDrugSafetyForIdentity } from "@/Providers/Domain/OpenFda";
import { resolveDrugIdentity } from "@/Providers/Domain/RxNorm";
import { localDate } from "@/Lib/LocalDate";
import type {
  ClinicalTrialDetail,
  ClinicalTrialSummary,
  DrugIdentity,
  FdaAdverseEventSummary,
  FdaDrugLabel,
  FdaDrugLabelLookup,
  GetDrugLabelBody,
  GetDrugSafetyBody,
  SearchTrialsBody,
  TrialSearchPage,
} from "@/Types/Domain";
import type { SourceActivityLog } from "./SourceActivity";

type GetTrialFn = (nctId: string, signal?: AbortSignal) => Promise<ClinicalTrialDetail | null>;
type ResolveDrugFn = (name: string, signal?: AbortSignal) => Promise<DrugIdentity | null>;
type FindDrugLabelsFn = (
  identity: DrugIdentity,
  signal?: AbortSignal,
  options?: Pick<GetDrugLabelBody, "offset" | "pageSize">,
) => Promise<FdaDrugLabelLookup>;
type GetDrugLabelFn = (setId: string, signal?: AbortSignal) => Promise<FdaDrugLabel | null>;
type GetDrugSafetyFn = (
  identity: DrugIdentity,
  params: GetDrugSafetyBody,
  signal?: AbortSignal,
) => Promise<FdaAdverseEventSummary | null>;

export interface DomainEvidenceStoreOptions {
  searchTrials?: (params: SearchTrialsBody, signal?: AbortSignal) => Promise<ClinicalTrialSummary[]>;
  getTrial?: GetTrialFn;
  resolveDrug?: ResolveDrugFn;
  findDrugLabels?: FindDrugLabelsFn;
  getDrugLabel?: GetDrugLabelFn;
  getDrugSafety?: GetDrugSafetyFn;
  today?: () => string;
}

export interface DomainRequests {
  searchTrials: (params: SearchTrialsBody, signal?: AbortSignal) => Promise<TrialSearchPage>;
  getTrial: GetTrialFn;
  resolveDrug: ResolveDrugFn;
  findDrugLabels: FindDrugLabelsFn;
  getDrugLabel: GetDrugLabelFn;
  getDrugSafety: GetDrugSafetyFn;
  today: () => string;
}

/**
 * Upstream request functions for one DomainEvidenceStore. Tests inject fakes through `options`.
 * Every live trial, label and FAERS request passes through here and is recorded in `log`; run-cache
 * hits never reach these functions.
 */
export function domainRequests(options: DomainEvidenceStoreOptions, log: SourceActivityLog): DomainRequests {
  const customSearch = options.searchTrials;
  const searchTrials: DomainRequests["searchTrials"] =
    customSearch == null
      ? searchTrialPage
      : async (params, signal) => ({
          trials: await customSearch(params, signal),
          totalCount: null,
          nextCursor: null,
          sourceUrl: "https://clinicaltrials.gov/api/v2/studies",
        });
  return {
    searchTrials: log.wrap("clinicaltrials_gov", "search", searchTrials, (page) => page.trials.length === 0),
    getTrial: log.wrap("clinicaltrials_gov", "read", options.getTrial ?? getTrial, (trial) => trial == null),
    resolveDrug: options.resolveDrug ?? resolveDrugIdentity,
    findDrugLabels: log.wrap(
      "fda_label",
      "search",
      options.findDrugLabels ?? findDrugLabels,
      (lookup) => lookup.status === "not_found",
    ),
    getDrugLabel: log.wrap("fda_label", "read", options.getDrugLabel ?? getDrugLabelBySetId, (label) => label == null),
    getDrugSafety: log.wrap(
      "faers",
      "read",
      options.getDrugSafety ?? getDrugSafetyForIdentity,
      (summary) => summary == null,
    ),
    today: options.today ?? (() => localDate()),
  };
}
