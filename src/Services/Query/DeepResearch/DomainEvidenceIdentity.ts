import { createHash } from "node:crypto";
import type { FdaSafetyQuerySpec, SearchTrialsBody } from "@/Types/Domain";

export function normalizeTrialSearchParams(params: SearchTrialsBody): SearchTrialsBody {
  return {
    condition: params.condition?.trim(),
    intervention: params.intervention?.trim(),
    term: params.term?.trim(),
    status: params.status != null ? [...params.status].sort() : undefined,
    phase: params.phase,
    pageSize: params.pageSize ?? 20,
    cursor: params.cursor,
  };
}

export function canonicalTrialId(nctId: string): string {
  return `nct-${nctId.toUpperCase()}`;
}
export function canonicalFdaLabelId(setId: string): string {
  return `fda-label-${setId.trim().toLowerCase()}`;
}
export function normalizedSafetyKey(spec: FdaSafetyQuerySpec): string {
  return JSON.stringify({
    matchedRxcui: spec.identity.matchedConcept.rxcui,
    matchedTty: spec.identity.matchedConcept.tty,
    ingredientRxcuis: spec.identity.ingredients.map((item) => item.rxcui).sort(),
    searchField: spec.searchField,
    searchTerms: spec.searchTerms.map((term) => term.trim().toUpperCase()).sort(),
    startDate: spec.startDate,
    endDate: spec.endDate,
    countField: spec.countField,
    topN: spec.topN,
  });
}
export function canonicalFdaSafetyId(spec: FdaSafetyQuerySpec): string {
  const hash = createHash("sha256").update(normalizedSafetyKey(spec)).digest("hex").slice(0, 16);
  return `fda-faers-${hash}`;
}
