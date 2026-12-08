/** Unverified source claims across DR rounds: grouping them into verification work and keeping the unresolved ledger. */

import { listUsableLibraryExternalIds } from "@/Services/Library/PaperRepository";
import { normalizeEvidenceDoi, normalizeEvidencePmid } from "@/Lib/Evidence/EvidenceIdentity";
import type { DrEvidenceItem, EvaluationResult, UnverifiedClaim, VerificationTarget } from "@/Types/DeepResearch";

export interface VerificationWork {
  id: string;
  target?: VerificationTarget;
  claims: string[];
  affectedClaims: string[];
  queries: string[];
  reasons: string[];
  blocking: boolean;
  materiality?: "main_conclusion" | "section_only";
}

export function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function normalizeNctId(value: string): string {
  return value.trim().replace(/\s+/g, "").toUpperCase();
}

function normalizeVerificationTarget(target: VerificationTarget): VerificationTarget {
  return {
    entity: target.entity,
    doi: normalizeEvidenceDoi(target.doi) ?? undefined,
    pmid: normalizeEvidencePmid(target.pmid) ?? undefined,
    nctId: target.nctId != null ? normalizeNctId(target.nctId) : undefined,
  };
}

function verificationTargetAliases(target: VerificationTarget): string[] {
  const normalized = normalizeVerificationTarget(target);
  if (normalized.entity === "trial") {
    return normalized.nctId != null ? [`trial:nct:${normalized.nctId}`] : [];
  }
  return [
    normalized.doi != null ? `publication:doi:${normalized.doi}` : null,
    normalized.pmid != null ? `publication:pmid:${normalized.pmid}` : null,
  ].filter((alias): alias is string => alias != null);
}

function mergeVerificationTargets(
  left: VerificationTarget | undefined,
  right: VerificationTarget | undefined,
): VerificationTarget | undefined {
  if (left == null) return right;
  if (right == null) return left;
  if (left.entity !== right.entity) return left;
  return normalizeVerificationTarget({
    entity: left.entity,
    doi: left.doi ?? right.doi,
    pmid: left.pmid ?? right.pmid,
    nctId: left.nctId ?? right.nctId,
  });
}

/**
 * Build a scheduling-only view of Evaluator claims. The original claim array remains intact for
 * Writer handoff and audit; grouping here only prevents multiple agents chasing the same source.
 */
export function groupVerificationWork(claims: UnverifiedClaim[]): VerificationWork[] {
  type MutableWork = Omit<VerificationWork, "id"> & { aliases: Set<string> };
  const groups: MutableWork[] = [];
  const aliasToGroup = new Map<string, MutableWork>();

  for (const claim of claims) {
    const query = (claim.verificationQuery ?? claim.claim).trim();
    const target = claim.target != null ? normalizeVerificationTarget(claim.target) : undefined;
    const aliases =
      target != null && verificationTargetAliases(target).length > 0
        ? verificationTargetAliases(target)
        : [`query:${normalizeWhitespace(query)}`];
    const matchedGroups = [
      ...new Set(aliases.map((alias) => aliasToGroup.get(alias)).filter((group) => group != null)),
    ];
    let group = matchedGroups[0];
    if (group == null) {
      group = {
        target,
        claims: [claim.claim],
        affectedClaims: claim.affectedClaims ?? [],
        queries: query.length > 0 ? [query] : [],
        reasons: claim.reason != null ? [claim.reason] : [],
        blocking: claim.blocking === true,
        materiality: claim.materiality,
        aliases: new Set(aliases),
      };
      groups.push(group);
    } else {
      const primaryGroup = group;
      for (const duplicate of matchedGroups.slice(1)) {
        group.target = mergeVerificationTargets(group.target, duplicate.target);
        group.claims.push(...duplicate.claims.filter((value) => !primaryGroup.claims.includes(value)));
        group.affectedClaims.push(
          ...duplicate.affectedClaims.filter((value) => !primaryGroup.affectedClaims.includes(value)),
        );
        group.queries.push(...duplicate.queries.filter((value) => !primaryGroup.queries.includes(value)));
        group.reasons.push(...duplicate.reasons.filter((value) => !primaryGroup.reasons.includes(value)));
        group.blocking ||= duplicate.blocking;
        if (duplicate.materiality === "main_conclusion") group.materiality = "main_conclusion";
        for (const alias of duplicate.aliases) group.aliases.add(alias);
        groups.splice(groups.indexOf(duplicate), 1);
      }
      group.target = mergeVerificationTargets(group.target, target);
      if (!group.claims.includes(claim.claim)) group.claims.push(claim.claim);
      for (const affectedClaim of claim.affectedClaims ?? []) {
        if (!group.affectedClaims.includes(affectedClaim)) group.affectedClaims.push(affectedClaim);
      }
      if (query.length > 0 && !group.queries.includes(query)) group.queries.push(query);
      if (claim.reason != null && !group.reasons.includes(claim.reason)) group.reasons.push(claim.reason);
      group.blocking ||= claim.blocking === true;
      if (claim.materiality === "main_conclusion") group.materiality = "main_conclusion";
      for (const alias of aliases) group.aliases.add(alias);
    }
    for (const alias of group.aliases) aliasToGroup.set(alias, group);
  }

  return groups.map(({ aliases: _aliases, ...work }, index) => ({ id: `V${index + 1}`, ...work }));
}

export function verificationWorkToClaim(work: VerificationWork): UnverifiedClaim {
  return {
    claim: work.claims[0] ?? formatVerificationTarget(work.target),
    verificationQuery: work.queries[0],
    reason: work.reasons[0],
    blocking: work.blocking,
    target: work.target,
    affectedClaims: work.affectedClaims.length > 0 ? work.affectedClaims : undefined,
    materiality: work.materiality,
  };
}

export function targetsOverlap(left: VerificationTarget, right: VerificationTarget): boolean {
  const rightAliases = new Set(verificationTargetAliases(right));
  return verificationTargetAliases(left).some((alias) => rightAliases.has(alias));
}

export function updateUnresolvedClaimLedger(
  existing: UnverifiedClaim[],
  evaluation: EvaluationResult,
  libraryId: string,
  evidenceRegistry?: ReadonlyMap<string, DrEvidenceItem>,
  libraryExternalIds?: ReadonlyArray<{ doi: string | null; pmid: string | null }>,
): UnverifiedClaim[] {
  const usableDois = new Set<string>();
  const usablePmids = new Set<string>();
  const trialNctIds = new Set<string>();

  for (const row of libraryExternalIds ?? listUsableLibraryExternalIds(libraryId)) {
    const doi = normalizeEvidenceDoi(row.doi);
    const pmid = normalizeEvidencePmid(row.pmid);
    if (doi != null) usableDois.add(doi);
    if (pmid != null) usablePmids.add(pmid);
  }
  for (const item of evidenceRegistry?.values() ?? []) {
    if (item.kind === "paper_chunk") {
      const doi = normalizeEvidenceDoi(item.result.doi);
      const pmid = normalizeEvidencePmid(item.result.pmid);
      if (doi != null) usableDois.add(doi);
      if (pmid != null) usablePmids.add(pmid);
    } else if (item.kind === "clinical_trial") {
      trialNctIds.add(normalizeNctId(item.nctId));
    }
  }

  const isTargetInCorpus = (target: VerificationTarget): boolean => {
    if (target.entity === "trial") {
      return target.nctId != null && trialNctIds.has(normalizeNctId(target.nctId));
    }
    const doi = normalizeEvidenceDoi(target.doi);
    const pmid = normalizeEvidencePmid(target.pmid);
    const matches = [doi != null ? usableDois.has(doi) : null, pmid != null ? usablePmids.has(pmid) : null].filter(
      (matched): matched is boolean => matched != null,
    );
    return matches.length > 0 && matches.some(Boolean);
  };

  const current = evaluation.unverifiedClaims ?? [];
  const retainedTargets = existing.filter((claim) => {
    const target = claim.target;
    if (target == null) return false;
    if (current.some((next) => next.target != null && targetsOverlap(target, next.target))) return false;
    return !isTargetInCorpus(target);
  });
  return groupVerificationWork([...retainedTargets, ...current]).map(verificationWorkToClaim);
}

export function formatVerificationTarget(target: VerificationTarget | undefined): string {
  if (target == null) return "unspecified source";
  if (target.entity === "trial") return target.nctId ?? "trial record";
  return target.doi != null ? `DOI ${target.doi}` : target.pmid != null ? `PMID ${target.pmid}` : "publication";
}
