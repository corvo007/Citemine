/* eslint-disable @typescript-eslint/no-non-null-assertion */
/** The writer's unresolved source claims: matching them to collected evidence and where each must be disclosed. */

import type {
  CanonicalMandatoryDisclosureSection,
  DrEvidenceItem,
  UnverifiedClaim,
  WriterHandoff,
} from "@/Types/DeepResearch";
import { canonicalizeMandatoryDisclosureSections } from "@/Types/DeepResearch";
import { log } from "@/Lib/Logger";
import { normalizeEvidenceDoi, normalizeEvidencePmid } from "@/Lib/Evidence/EvidenceIdentity";

// ── Phase 1: Light Outline ──────────────────────────────────

export function formatUnresolvedSourceClaims(handoff: WriterHandoff): string {
  const claims = handoff.unresolvedSourceClaims ?? [];
  if (claims.length === 0) return "(None.)";
  return claims
    .map((claim) => {
      const gapKind =
        claim.target == null
          ? "EVIDENCE/DESIGN GAP (not a missing source)"
          : claim.target.entity === "publication"
            ? "MISSING CITE-READY PUBLICATION"
            : "MISSING/UNVERIFIED REGISTRY RECORD";
      const target =
        claim.target == null
          ? ""
          : claim.target.entity === "trial"
            ? ` [${claim.target.nctId ?? "trial"}]`
            : claim.target.doi != null
              ? ` [DOI ${claim.target.doi}]`
              : claim.target.pmid != null
                ? ` [PMID ${claim.target.pmid}]`
                : "";
      const reason = claim.reason != null ? ` Reason: ${claim.reason}` : "";
      const priority =
        claim.blocking === true
          ? "BLOCKING"
          : claim.materiality === "main_conclusion"
            ? "MATERIAL CONTEXT"
            : "LOCAL CONTEXT";
      const affectedClaims = claim.affectedClaims ?? [];
      const affected =
        affectedClaims.length > 0
          ? ` Affected conclusions: ${affectedClaims.slice(0, 2).join(" | ")}${affectedClaims.length > 2 ? ` (+${affectedClaims.length - 2} more)` : ""}.`
          : "";
      const mandatorySections = mandatoryDisclosureSections(claim);
      const mandatory =
        mandatorySections.length > 0
          ? ` Mandatory disclosure locations: ${mandatorySections.join(", ")}.`
          : claim.materiality === "section_only"
            ? ` Scope: disclose only where the affected claim is analyzed, and do not repeat it in an unrelated terminal Discussion as a ledger item.`
            : ` Scope: integrate only where relevant, and never create a standalone limitation inventory.`;
      return `- [${priority} | ${gapKind}] ${claim.claim}${target}${reason}${affected}${mandatory}`;
    })
    .join("\n");
}

export function sourceTargetLabel(claim: NonNullable<WriterHandoff["unresolvedSourceClaims"]>[number]): string {
  if (claim.target == null) return "";
  if (claim.target.entity === "trial") return claim.target.nctId ?? "";
  if (claim.target.doi != null) return `DOI ${claim.target.doi}`;
  return claim.target.pmid != null ? `PMID ${claim.target.pmid}` : "";
}

export type SourceClaim = UnverifiedClaim;

function extractNormalizedDois(value: string | null | undefined): string[] {
  if (value == null) return [];
  return [
    ...new Set(
      [...value.matchAll(/\b10\.\d{4,9}\/[\w.()/:;-]+/giu)]
        .map((match) => normalizeEvidenceDoi(match[0]?.replace(/[.,;)]+$/u, "") ?? null))
        .filter((doi): doi is string => doi != null),
    ),
  ];
}

function extractNormalizedPmids(value: string | null | undefined): string[] {
  if (value == null) return [];
  return [
    ...new Set(
      [...value.matchAll(/\bPMID\s*[:#]?\s*(\d{7,9})\b/giu)]
        .map((match) => normalizeEvidencePmid(match[1] ?? null))
        .filter((pmid): pmid is string => pmid != null),
    ),
  ];
}

function extractNctIds(value: string | null | undefined): string[] {
  if (value == null) return [];
  return [...new Set([...value.matchAll(/\bNCT\d{8}\b/giu)].map((match) => match[0]!.toUpperCase()))];
}

function sourceClaimText(claim: SourceClaim): string {
  return [claim.claim, claim.verificationQuery, claim.reason, ...(claim.affectedClaims ?? [])]
    .filter((value): value is string => value != null && value.trim().length > 0)
    .join(" ");
}

function sourceClaimIdentifiers(claim: SourceClaim): { dois: string[]; pmids: string[]; nctIds: string[] } {
  const text = sourceClaimText(claim);
  return {
    dois: [
      ...new Set([
        ...extractNormalizedDois(claim.target?.entity === "publication" ? claim.target.doi : null),
        ...extractNormalizedDois(claim.verificationQuery),
      ]),
    ],
    pmids: [
      ...new Set(
        [
          ...(claim.target?.entity === "publication" && claim.target.pmid != null
            ? [normalizeEvidencePmid(claim.target.pmid)]
            : []),
          ...extractNormalizedPmids(claim.verificationQuery),
        ].filter((pmid): pmid is string => pmid != null),
      ),
    ],
    nctIds: [
      ...new Set([...(claim.target?.nctId != null ? [claim.target.nctId.toUpperCase()] : []), ...extractNctIds(text)]),
    ],
  };
}

function claimResolvedByEvidence(claim: SourceClaim, evidenceRegistry: Map<string, DrEvidenceItem>): boolean {
  const paperEvidence = [...evidenceRegistry.values()].filter(
    (item): item is Extract<DrEvidenceItem, { kind: "paper_chunk" }> => item.kind === "paper_chunk",
  );
  const evidenceDois = new Set(
    paperEvidence.map((item) => normalizeEvidenceDoi(item.result.doi)).filter((doi): doi is string => doi != null),
  );
  const evidencePmids = new Set(
    paperEvidence.map((item) => normalizeEvidencePmid(item.result.pmid)).filter((pmid): pmid is string => pmid != null),
  );
  const queryDois = extractNormalizedDois(claim.verificationQuery);
  const queryPmids = extractNormalizedPmids(claim.verificationQuery);
  if (queryDois.length + queryPmids.length > 1) {
    return queryDois.every((doi) => evidenceDois.has(doi)) && queryPmids.every((pmid) => evidencePmids.has(pmid));
  }
  if (claim.target?.entity === "publication") {
    const targetMatches = [
      claim.target.doi != null ? evidenceDois.has(normalizeEvidenceDoi(claim.target.doi) ?? "") : null,
      claim.target.pmid != null ? evidencePmids.has(normalizeEvidencePmid(claim.target.pmid) ?? "") : null,
    ].filter((matched): matched is boolean => matched != null);
    if (targetMatches.length > 0) return targetMatches.some(Boolean);
  }
  if (queryDois.length === 1) return evidenceDois.has(queryDois[0]!);
  if (queryPmids.length === 1) return evidencePmids.has(queryPmids[0]!);
  const identifiers = sourceClaimIdentifiers(claim);
  if (identifiers.dois.length > 0 || identifiers.pmids.length > 0) {
    return (
      identifiers.dois.every((doi) => evidenceDois.has(doi)) &&
      identifiers.pmids.every((pmid) => evidencePmids.has(pmid))
    );
  }
  if (claim.target?.entity === "publication") return false;

  const expectsPublication =
    /(?:primary|peer-reviewed|post hoc|secondary|substudy|prespecified).{0,30}(?:publication|paper|report|analysis)|(?:publication|paper|report).{0,30}(?:primary|peer-reviewed|post hoc|secondary|substudy|prespecified)/iu.test(
      sourceClaimText(claim),
    );
  if (expectsPublication || identifiers.nctIds.length === 0) return false;
  const trialIds = new Set(
    [...evidenceRegistry.values()]
      .filter((item): item is Extract<DrEvidenceItem, { kind: "clinical_trial" }> => item.kind === "clinical_trial")
      .map((item) => item.nctId.toUpperCase()),
  );
  return identifiers.nctIds.every((nctId) => trialIds.has(nctId));
}

export function reconcileSourceClaims(
  handoff: WriterHandoff,
  evidenceRegistry: Map<string, DrEvidenceItem>,
): { handoff: WriterHandoff; resolvedClaims: SourceClaim[] } {
  const claims = handoff.unresolvedSourceClaims ?? [];
  const resolvedClaims = claims.filter((claim) => claimResolvedByEvidence(claim, evidenceRegistry));
  const unresolvedSourceClaims = claims.filter((claim) => !resolvedClaims.includes(claim));
  if (resolvedClaims.length > 0) {
    log.info(
      { module: "Writer" },
      `Reconciled ${resolvedClaims.length} source claim(s) against cite-ready Writer evidence: ${resolvedClaims
        .map((claim) => sourceTargetLabel(claim) || claim.claim)
        .join(", ")}`,
    );
  }
  return {
    handoff: {
      ...handoff,
      unresolvedSourceClaims: unresolvedSourceClaims.length > 0 ? unresolvedSourceClaims : undefined,
    },
    resolvedClaims,
  };
}

function mandatoryDisclosureSections(
  claim: NonNullable<WriterHandoff["unresolvedSourceClaims"]>[number],
): CanonicalMandatoryDisclosureSection[] {
  if (claim.blocking !== true || claim.materiality !== "main_conclusion") return [];
  return canonicalizeMandatoryDisclosureSections(["abstract", "discussion", ...(claim.mandatorySections ?? [])]);
}

export function hasMainConclusionSourceGap(
  claims: ReadonlyArray<Pick<UnverifiedClaim, "materiality">> | undefined,
): boolean {
  return (claims ?? []).some((claim) => claim.materiality === "main_conclusion");
}
