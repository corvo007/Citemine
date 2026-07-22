/* eslint-disable @typescript-eslint/no-non-null-assertion */
import type { z } from "zod";
import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { WRITER_TOOLS, REVIEWER_TOOLS, executeTool } from "./Tools";
import type {
  DeepResearchConfig,
  DrEvidenceItem,
  DrReportReference,
  OutlineSection,
  UnverifiedClaim,
  WriterHandoff,
} from "@/Types/DeepResearch";
import { writerOutlineSchema } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import {
  buildWriterSectionPrompt,
  buildRevisionPrompt,
  buildReviewerPrompt,
  OUTLINE_SYSTEM_PROMPT,
  buildOutlineUserPrompt,
  ABSTRACT_SYSTEM_PROMPT,
  ABSTRACT_END,
  buildAbstractUserPrompt,
  SECTION_PROSE_PROMPT,
  SECTION_PROSE_END,
  SECTION_HANDOFF_PROMPT,
  buildRevisionProsePrompt,
  REVIEWER_SUMMARY_PROMPT,
} from "./Prompts";
import { chatComplete } from "@/Providers/LLM";
import { jsonrepair } from "jsonrepair";
import { TodoState } from "./TodoState";
import {
  ShortTagRegistry,
  canonicalCitationRegex,
  extractCanonicalCitationIds,
  remapShortCitations,
} from "@/Services/Query/CitationRepair";
import { log } from "@/Lib/Logger";
import {
  normalizeEvidenceDoi,
  normalizeEvidencePmid,
  harmonizePaperEvidence,
  paperIdentityGroups,
  paperSourceUnit,
} from "@/Services/Query/DeepResearch/EvidenceIdentity";

export interface WriterResult {
  text: string;
  references: DrReportReference[];
}

interface WrittenSection {
  title: string;
  text: string;
  role?: OutlineSection["role"];
}

type PaperEvidenceResult = Extract<DrEvidenceItem, { kind: "paper_chunk" }>["result"];

class WriterCitationInvariantError extends Error {
  readonly retryable = true;

  constructor(message: string) {
    super(message);
    this.name = "WriterCitationInvariantError";
  }
}

/**
 * Writer agent: multi-phase pipeline (redesigned 2026-04-28).
 *
 * Phase 1:   Light outline generation (section titles + argument direction, no evidence pre-allocation)
 * Phase 2:   Sequential section writing (independent agent loop per section, search-as-you-write)
 * Phase 3:   Abstract (written last, from body content)
 * Phase 4:   Code-level hard checks (hallucination detection, coverage stats, zero-citation paragraphs)
 * Phase 5:   Independent Reviewer (4-dimension rubric, structured feedback)
 * Phase 6:   Targeted revision (only flagged sections/paragraphs)
 * Phase 7:   Assembly ([ctx-xxx] → [N], References) + audit
 */
export async function runWriter(
  question: string,
  handoff: WriterHandoff,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  signal?: AbortSignal,
): Promise<WriterResult> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_progress", { phase: "writing" });

  const evidenceRegistry = ctx.evidenceRegistry ?? new Map<string, DrEvidenceItem>();
  ctx.evidenceRegistry = evidenceRegistry;
  let sourceReconciliation = reconcileSourceClaims(handoff, evidenceRegistry);
  let activeHandoff = sourceReconciliation.handoff;

  // ── Phase 1: Light outline generation ──
  emit("dr_progress", { phase: "writing_outline" });
  const outline = await generateOutline(question, activeHandoff, config, signal);
  emit("dr_writing_outline", { sections: outline.sections });
  log.info({ module: "Writer" }, `Phase 1: outline with ${outline.sections.length} sections`);

  // ── Phase 2: Sequential section writing (independent agent loop per section) ──
  emit("dr_progress", { phase: "writing_sections" });
  const sections = outline.sections;
  const writtenSections: WrittenSection[] = [];
  let prevSectionHandoff = "";

  for (let i = 0; i < sections.length; i++) {
    const section = sections[i]!;
    emit("dr_writing_section", { sectionIndex: i, title: section.title, status: "writing" });
    log.info({ module: "Writer" }, `Phase 2: writing section ${i + 1}/${sections.length} "${section.title}"...`);

    const writeAttempt = async () => {
      sourceReconciliation = reconcileSourceClaims(handoff, evidenceRegistry);
      activeHandoff = sourceReconciliation.handoff;
      const result = await writeSectionWithAgentLoop(
        question,
        activeHandoff,
        outline,
        writtenSections,
        section,
        config,
        ctx,
        drConfig,
        signal,
        prevSectionHandoff,
      );
      sourceReconciliation = reconcileSourceClaims(handoff, evidenceRegistry);
      activeHandoff = sourceReconciliation.handoff;
      return result;
    };

    try {
      const result = await writeAttempt();
      writtenSections.push({ title: section.title, text: result.text, role: section.role });
      prevSectionHandoff = result.handoffNote;
      emit("dr_writing_section", { sectionIndex: i, title: section.title, status: "done" });
    } catch (err) {
      if (signal?.aborted === true) throw err;
      const isRetryable = err instanceof Error && "retryable" in err && (err as { retryable: boolean }).retryable;
      if (!isRetryable) {
        log.error(
          { module: "Writer" },
          `Section "${section.title}" failed (non-retryable): ${err instanceof Error ? err.message : String(err)}`,
        );
        throw err;
      }
      log.warn(
        { module: "Writer" },
        `Section "${section.title}" failed (retryable), retrying after 5s: ${err instanceof Error ? err.message : String(err)}`,
      );
      try {
        await new Promise((r) => setTimeout(r, 5000));
        if (signal?.aborted) throw err;
        const result = await writeAttempt();
        writtenSections.push({ title: section.title, text: result.text, role: section.role });
        prevSectionHandoff = result.handoffNote;
        emit("dr_writing_section", { sectionIndex: i, title: section.title, status: "done" });
      } catch (retryErr) {
        if (signal?.aborted) throw retryErr;
        log.error(
          { module: "Writer" },
          `Section "${section.title}" failed after retry: ${retryErr instanceof Error ? retryErr.message : String(retryErr)}`,
        );
        throw retryErr;
      }
    }
  }

  sourceReconciliation = reconcileSourceClaims(handoff, evidenceRegistry);
  activeHandoff = sourceReconciliation.handoff;

  // Paper-count statistics are diagnostic only. Claim-specific sufficiency belongs to the
  // Evaluator/Reviewer because an authoritative domain record can be the correct sole source.
  const initialPaperEvidence = evidenceRegistryToChunks(evidenceRegistry);
  const initialPaperResults = [...evidenceRegistry.values()]
    .filter((item): item is Extract<DrEvidenceItem, { kind: "paper_chunk" }> => item.kind === "paper_chunk")
    .map((item) => item.result);
  const uniqueSourcePapers = new Set(paperIdentityGroups(initialPaperResults)).size;
  if (initialPaperEvidence.length < 5 || uniqueSourcePapers < 2) {
    log.warn(
      { module: "Writer" },
      `Sparse paper corpus after section writing: ${initialPaperEvidence.length} chunks from ${uniqueSourcePapers} papers; continuing to semantic review because authoritative domain evidence may be sufficient for the claims`,
    );
  }

  // ── Phase 3: Abstract (written last) ──
  log.info({ module: "Writer" }, `Phase 3: generating abstract...`);
  emit("dr_progress", { phase: "writing_abstract" });
  let abstract = await generateAbstract(question, writtenSections, activeHandoff, evidenceRegistry, config, signal);
  log.info({ module: "Writer" }, `Phase 3: abstract done (${abstract.length} chars)`);

  // ── Phase 4: Code-level hard checks ──
  const hardCheckResults = runHardChecks(writtenSections, evidenceRegistry);
  if (hardCheckResults.issues.length > 0) {
    log.warn(
      { module: "Writer" },
      `Hard checks found ${hardCheckResults.issues.length} issues: ${hardCheckResults.issues.join("; ")}`,
    );
  }

  // ── Phase 5: Independent Reviewer ──
  emit("dr_progress", { phase: "reviewing" });
  emit("dr_review_start", { phase: "review" });
  log.info({ module: "Writer" }, "Phase 5: independent review...");
  const reviewFeedback = await runReviewer(
    question,
    writtenSections,
    abstract,
    activeHandoff,
    sourceReconciliation.resolvedClaims,
    config,
    ctx,
    drConfig,
    signal,
  );
  emit("dr_review_feedback", {
    scores: reviewFeedback.scores,
    criticalCount: reviewFeedback.criticalCount,
  });
  log.info(
    { module: "Writer" },
    `Phase 5: review done — D1=${reviewFeedback.scores.D1} D2=${reviewFeedback.scores.D2} D3=${reviewFeedback.scores.D3} D4=${reviewFeedback.scores.D4} D5=${reviewFeedback.scores.D5}, ${reviewFeedback.criticalCount} critical`,
  );

  // ── Phase 6: Targeted Revision ──
  let revisedSections = writtenSections;
  sourceReconciliation = reconcileSourceClaims(handoff, evidenceRegistry);
  activeHandoff = sourceReconciliation.handoff;
  if (reviewFeedback.feedbackText.length > 100 || hardCheckResults.issues.length > 0) {
    emit("dr_progress", { phase: "revising" });
    emit("dr_revision_start", { phase: "revision" });
    log.info({ module: "Writer" }, `Phase 6: revising based on reviewer feedback...`);
    revisedSections = await runTargetedRevision(
      question,
      writtenSections,
      reviewFeedback.feedbackText,
      hardCheckResults.issues,
      activeHandoff,
      config,
      ctx,
      drConfig,
      signal,
    );
    emit("dr_revision_done", { round: 1 });
    log.info({ module: "Writer" }, `Phase 6: revision done`);

    // Round 2: re-check stop flags after revision
    if (hardCheckResults.stopFlags.length > 0) {
      const round2Checks = runHardChecks(revisedSections, evidenceRegistry);
      if (round2Checks.stopFlags.length > 0) {
        log.warn(
          { module: "Writer" },
          `Round 2 hard checks still have ${round2Checks.stopFlags.length} stop flags after revision: ${round2Checks.stopFlags.join("; ")}`,
        );
      } else {
        log.info({ module: "Writer" }, `Round 2 hard checks: all stop flags resolved`);
      }
    }
  }

  sourceReconciliation = reconcileSourceClaims(handoff, evidenceRegistry);
  activeHandoff = sourceReconciliation.handoff;

  // Whether a limitation is naturally and adequately expressed is semantic reviewer work. Code
  // enforces only the mechanically recognizable anti-template invariant here.
  let standaloneBodyIssues = findStandaloneSourceLimitationIssues("", revisedSections);
  if (standaloneBodyIssues.length > 0) {
    log.warn(
      { module: "Writer" },
      `Final body contains ${standaloneBodyIssues.length} standalone source-limitation block(s); running focused integration`,
    );
    revisedSections = await runTargetedRevision(
      question,
      revisedSections,
      `CRITICAL: Integrate every required unresolved evidence boundary into the sentence or paragraph whose conclusion it qualifies. Merge related limitations into one concise paragraph in each required high-salience section. Do not add Source limitation/Evidence limitations headings, bold labels, bullets, or one template paragraph per ledger item. A targetless item is an evidence or design gap, not a source that was not verified.`,
      standaloneBodyIssues,
      activeHandoff,
      config,
      ctx,
      drConfig,
      signal,
    );
    sourceReconciliation = reconcileSourceClaims(handoff, evidenceRegistry);
    activeHandoff = sourceReconciliation.handoff;
    standaloneBodyIssues = findStandaloneSourceLimitationIssues("", revisedSections);
    if (standaloneBodyIssues.length > 0) {
      throw new Error(`Writer could not integrate source limitations cleanly: ${standaloneBodyIssues.join("; ")}`);
    }
  }

  const finalChecks = runHardChecks(revisedSections, evidenceRegistry);
  const fatalFinalFlags = finalChecks.stopFlags.filter((flag) => flag.startsWith("hallucinated_citations:"));
  if (fatalFinalFlags.length > 0) {
    throw new Error(`Writer could not resolve invalid citations: ${fatalFinalFlags.join("; ")}`);
  }

  // The draft abstract exists only so the independent reviewer can inspect it. This single final
  // generation consumes the revised body plus the review as free-text guidance. The Abstract model
  // selects only relevant findings; code does not reverse-parse another model's prose for ownership.
  log.info({ module: "Writer" }, "Phase 6b: generating final abstract from revised body...");
  abstract = await generateAbstract(
    question,
    revisedSections,
    activeHandoff,
    evidenceRegistry,
    config,
    signal,
    reviewFeedback.feedbackText,
  );
  const standaloneSourceLimitations = findStandaloneSourceLimitationIssues(abstract, revisedSections);
  if (standaloneSourceLimitations.length > 0) {
    throw new Error(`Standalone source-limitation blocks are forbidden: ${standaloneSourceLimitations.join("; ")}`);
  }

  // ── Phase 7: Assembly + Audit ──
  const preAssemblyText = revisedSections.map((s) => s.text).join("\n") + "\n" + abstract;
  const assembly = assembleReport(abstract, revisedSections, evidenceRegistry);
  const fullReport = assembly.text;
  // Reviewer/revision tools can add evidence after the refusal gate; rebuild from the shared
  // registry so final facts and coverage use the actual final evidence set.
  const finalPaperEvidence = evidenceRegistryToChunks(evidenceRegistry);

  emit("dr_writing_facts", { references: assembly.references, evidenceChunks: finalPaperEvidence });

  const audit = auditEvidenceCoverage(finalPaperEvidence, assembly.references, preAssemblyText, evidenceRegistry);
  emit("dr_evidence_audit", audit);
  if (assembly.references.length === 0) {
    log.error({ module: "Writer" }, `CRITICAL: Final report contains no mapped evidence references`);
  } else if (audit.citedPapers < 5) {
    log.warn(
      { module: "Writer" },
      `Final report cites ${audit.citedPapers} paper(s) and ${audit.citedClinicalTrials} clinical-trial record(s); semantic review determines whether that source mix fits the claims`,
    );
  } else if (audit.unmatchedCitations > 0) {
    log.warn(
      { module: "Writer" },
      `${audit.unmatchedCitations} canonical citations not mapped to references — check assembly`,
    );
  }

  emit("answer_delta", { text: fullReport });
  emit("answer", { text: fullReport });
  ctx.emitDrEvent?.flush();
  return { text: fullReport, references: assembly.references };
}

// ── Phase 1: Light Outline ──────────────────────────────────

function formatUnresolvedSourceClaims(handoff: WriterHandoff): string {
  const claims = handoff.unresolvedSourceClaims ?? [];
  if (claims.length === 0) return "(None.)";
  return claims
    .map((claim) => {
      const gapKind =
        claim.target == null
          ? "EVIDENCE/DESIGN GAP — not a missing source"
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
          ? ` Affected conclusions: ${affectedClaims.slice(0, 2).join("; ")}${affectedClaims.length > 2 ? `; +${affectedClaims.length - 2} more` : ""}.`
          : "";
      const mandatorySections = mandatoryDisclosureSections(claim);
      const mandatory =
        mandatorySections.length > 0
          ? ` Mandatory disclosure locations: ${mandatorySections.join(", ")}.`
          : claim.materiality === "section_only"
            ? ` Scope: disclose only where the affected claim is analyzed; do not repeat it in Discussion or Conclusion as a ledger item.`
            : ` Scope: integrate only where relevant; never create a standalone limitation inventory.`;
      return `- [${priority}; ${gapKind}] ${claim.claim}${target}${reason}${affected}${mandatory}`;
    })
    .join("\n");
}

function stripSectionNumber(title: string): string {
  return title.trim().replace(/^\d+(?:\.\d+)*[.)]?\s+/u, "");
}

function normalizedSectionTitle(title: string): string {
  return stripSectionNumber(title).toLowerCase().replace(/\s+/gu, " ");
}

function sectionProseIsComplete(text: string): boolean {
  const body = text.replace(/^## .+$/mu, "").trim();
  if (body.length < 200) return false;
  const withoutTrailingCitations = body.replace(/(?:\[(?:E\d+|ctx-[A-Za-z0-9-]+|nct-NCT\d{8})\]\s*)+$/u, "").trim();
  return /[.!?。！？]["'’”*_\]]*$/u.test(withoutTrailingCitations);
}

function normalizeSectionHeading(text: string, index: number, title: string): string {
  const heading = `## ${Math.max(index, 0) + 1}. ${stripSectionNumber(title)}`;
  const trimmed = text.trim();
  return /^## .+$/mu.test(trimmed) ? trimmed.replace(/^## .+$/mu, heading) : `${heading}\n\n${trimmed}`;
}

function sourceTargetLabel(claim: NonNullable<WriterHandoff["unresolvedSourceClaims"]>[number]): string {
  if (claim.target == null) return "";
  if (claim.target.entity === "trial") return claim.target.nctId ?? "";
  if (claim.target.doi != null) return `DOI ${claim.target.doi}`;
  return claim.target.pmid != null ? `PMID ${claim.target.pmid}` : "";
}

type SourceClaim = UnverifiedClaim;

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

function reconcileSourceClaims(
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
): Array<"abstract" | "discussion" | "conclusion"> {
  if (claim.blocking !== true || claim.materiality !== "main_conclusion") return [];
  return [...new Set(["abstract", "discussion", "conclusion", ...(claim.mandatorySections ?? [])])] as Array<
    "abstract" | "discussion" | "conclusion"
  >;
}

function formatEvaluatorEvidencePlan(handoff: WriterHandoff): string {
  const lines: string[] = [];
  for (const item of handoff.verifiedClaims ?? []) {
    lines.push(`- VERIFIED: ${item.claim} | preferred paperIds: ${item.corroboratingPaperIds.join(", ") || "none"}`);
  }
  for (const item of handoff.conflicts ?? []) {
    lines.push(`- CONFLICT TO ADJUDICATE: ${item.claim} | papers: ${item.papers.join(", ") || "none"}`);
  }
  return lines.length > 0 ? lines.join("\n") : "(No structured claim assignments were returned.)";
}

function formatEvidenceUnitMap(evidenceRegistry: Map<string, DrEvidenceItem>): string {
  const paperUnits = new Map<string, { paperIds: Set<string>; linkedNctIds: Set<string> }>();
  const trialUnits = new Set<string>();
  const paperResults = harmonizePaperEvidence(
    [...evidenceRegistry.values()]
      .filter((item): item is Extract<DrEvidenceItem, { kind: "paper_chunk" }> => item.kind === "paper_chunk")
      .map((item) => item.result),
  );
  for (const item of evidenceRegistry.values()) if (item.kind === "clinical_trial") trialUnits.add(item.nctId);
  for (const result of paperResults) {
    const unit = result.sourceUnit ?? paperSourceUnit(result);
    const entry = paperUnits.get(unit) ?? { paperIds: new Set<string>(), linkedNctIds: new Set<string>() };
    entry.paperIds.add(result.paperId);
    for (const nctId of result.linkedNctIds ?? []) entry.linkedNctIds.add(nctId);
    paperUnits.set(unit, entry);
  }
  const lines = [...paperUnits.entries()].map(([unit, entry]) => {
    const duplicate = entry.paperIds.size > 1 ? ` | duplicate workIds: ${[...entry.paperIds].join(", ")}` : "";
    const studies = entry.linkedNctIds.size > 0 ? ` | studyUnit: ${[...entry.linkedNctIds].join(", ")}` : "";
    return `- ${unit}${duplicate}${studies}`;
  });
  for (const nctId of trialUnits) lines.push(`- registry studyUnit:${nctId}`);
  return lines.length > 0 ? lines.join("\n") : "(No evidence units registered.)";
}

function remapShortCitationsStrict(
  text: string,
  registry: ShortTagRegistry,
  evidenceRegistry: Map<string, DrEvidenceItem>,
  context: string,
): string {
  const numberedTags = [...new Set([...text.matchAll(/\[(\d+)\]/gu)].map((match) => match[0]))];
  if (numberedTags.length > 0) {
    throw new WriterCitationInvariantError(
      `${context} invented pre-assembly numbered citations: ${numberedTags.join(", ")}`,
    );
  }
  const directCanonicalIds = [...new Set(extractCanonicalCitationIds(text))];
  if (directCanonicalIds.length > 0) {
    throw new WriterCitationInvariantError(
      `${context} typed canonical citation IDs directly instead of using visible short tags: ${directCanonicalIds.join(", ")}`,
    );
  }
  if (text.includes("[INVALID_CITATION:")) {
    throw new WriterCitationInvariantError(`${context} contains an invalid citation placeholder`);
  }
  const remapped = remapShortCitations(text, registry.toCanonicalMap());
  const unresolved = [...new Set([...remapped.matchAll(/\[(E\d+)\]/g)].map((match) => match[1]!))];
  if (unresolved.length > 0) {
    throw new WriterCitationInvariantError(
      `${context} used citation tags that were never returned by an evidence tool: ${unresolved.join(", ")}`,
    );
  }
  const unregisteredCanonicalIds = [...new Set(extractCanonicalCitationIds(remapped))].filter(
    (canonicalId) => !evidenceRegistry.has(canonicalId),
  );
  if (unregisteredCanonicalIds.length > 0) {
    throw new WriterCitationInvariantError(
      `${context} mapped citations outside the shared evidence registry: ${unregisteredCanonicalIds.join(", ")}`,
    );
  }
  return remapped;
}

const STANDALONE_SOURCE_LIMITATION_PATTERN =
  /^\s*(?:#{1,6}\s+(?:source limitation|evidence limitations?|unresolved source limitations?|来源局限|证据来源局限)|\*{1,2}(?:source limitation|evidence limitations?|unresolved source limitations?|来源局限|证据来源局限)|(?:source limitation|evidence limitations?|unresolved source limitations?|来源局限|证据来源局限)\s*[:：])/imu;

function findStandaloneSourceLimitationIssues(abstract: string, sections: WrittenSection[]): string[] {
  const issues: string[] = [];
  if (STANDALONE_SOURCE_LIMITATION_PATTERN.test(abstract)) issues.push("abstract: standalone source-limitation block");
  for (const section of sections) {
    if (STANDALONE_SOURCE_LIMITATION_PATTERN.test(section.text)) {
      issues.push(`${section.title}: standalone source-limitation block`);
    }
  }
  return issues;
}

async function generateOutline(
  question: string,
  handoff: WriterHandoff,
  config: LlmProvider,
  signal?: AbortSignal,
): Promise<z.infer<typeof writerOutlineSchema>> {
  const corpusLine =
    `Corpus: ${handoff.corpusOverview.totalPapers} papers, ${(handoff.corpusOverview.fullTextRate * 100).toFixed(0)}% full-text, years ${handoff.corpusOverview.yearRange[0]}-${handoff.corpusOverview.yearRange[1]}` +
    (handoff.corpusOverview.topJournals.length > 0
      ? `. Top journals: ${handoff.corpusOverview.topJournals.join(", ")}`
      : "");

  const unresolvedClaims = formatUnresolvedSourceClaims(handoff);
  const evidencePlan = formatEvaluatorEvidencePlan(handoff);
  const evaluatorContext = [
    handoff.evaluatorAssessment,
    `Structured claim evidence plan:\n${evidencePlan}`,
    unresolvedClaims === "(None.)"
      ? ""
      : `Unresolved source limitations that the report must disclose. Blocking gaps cannot be silently substituted; non-blocking registry-only fallbacks still require an explicit confidence downgrade:\n${unresolvedClaims}`,
  ]
    .filter((part) => part.length > 0)
    .join("\n\n");
  const prompt = buildOutlineUserPrompt(question, evaluatorContext, handoff.researchSummaries, corpusLine);
  let correction = "";
  let lastFailure = "unknown structured-output failure";
  for (let attempt = 0; attempt < 2; attempt++) {
    const resp = await chatComplete(
      OUTLINE_SYSTEM_PROMPT,
      [prompt, correction].filter(Boolean).join("\n\n"),
      config,
      signal,
    );

    try {
      let raw = resp;
      const fenceMatch = resp.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
      if (fenceMatch != null) raw = fenceMatch[1]!;
      else {
        const firstBrace = raw.indexOf("{");
        const lastBrace = raw.lastIndexOf("}");
        if (firstBrace >= 0 && lastBrace > firstBrace) raw = raw.slice(firstBrace, lastBrace + 1);
      }
      const repaired = jsonrepair(raw);
      const json = JSON.parse(repaired);
      const parsed = writerOutlineSchema.safeParse(json);
      if (parsed.success) return parsed.data;
      const issues = JSON.stringify(parsed.error.issues).slice(0, 500);
      lastFailure = `schema validation failed: ${issues}`;
      log.warn({ module: "Writer" }, `Outline Zod validation failed: ${issues}`);
      correction = `The previous outline failed validation: ${issues}. Return valid JSON with 8-10 non-overlapping sections and never more than 12. Keep exactly one Discussion and one short Conclusion; do not add a separate overall-synthesis recap.`;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      lastFailure = `JSON parse failed: ${reason}`;
      log.warn({ module: "Writer" }, `Outline JSON parse failed: ${reason} Response: ${resp.slice(0, 200)}`);
      correction = `The previous outline was not valid JSON (${reason}). Return only the required JSON object with 8-10 non-overlapping sections and never more than 12.`;
    }
  }
  throw new Error(`Writer outline generation failed after 2 correction attempts: ${lastFailure}`);
}

// ── Phase 2: Section writing with independent agent loop ────

const WRITER_EVIDENCE_TOOLS = ["search_library", "read_paper", "get_trial_details", "batch_execute"] as const;

function stripWriterProcessPreamble(content: string): string {
  let candidate = content.replace(/^[\s\S]*?HANDOFF_END\s*/u, "").trim();
  const processSentence =
    /^(?:I'll|I will|Let me|I already|I(?:'m| am) going to|First,? I|Here is|Based on (?:the )?(?:search|evidence))[^.!?]{0,500}[.!?]\s*/iu;
  for (let i = 0; i < 8 && processSentence.test(candidate); i++) {
    candidate = candidate.replace(processSentence, "").trimStart();
  }
  return candidate;
}

function extractExpectedSectionText(content: string, expectedTitle: string): string | null {
  const proseOnly = stripHandoffFromText(content);
  const completion = new RegExp(`^${SECTION_PROSE_END}\\s*$`, "mu").exec(proseOnly);
  if (completion == null) return null;

  const completed = proseOnly.slice(0, completion.index).trim();
  const expected = normalizedSectionTitle(expectedTitle);
  for (const match of completed.matchAll(/^## ([^\n]+)$/gmu)) {
    const candidateTitle = normalizedSectionTitle(match[1] ?? "");
    if (candidateTitle === expected || candidateTitle.endsWith(expected) || expected.endsWith(candidateTitle)) {
      return completed.slice(match.index ?? 0).trim();
    }
  }

  // A missing H2 is a formatting defect, not evidence that the prose is stale. This fallback is
  // still restricted to the post-evidence message and requires the explicit completion marker.
  const withoutPreamble = stripWriterProcessPreamble(completed);
  return withoutPreamble.length > 0 ? withoutPreamble : null;
}

async function writeSectionWithAgentLoop(
  question: string,
  handoff: WriterHandoff,
  outline: z.infer<typeof writerOutlineSchema>,
  previousSections: WrittenSection[],
  currentSection: OutlineSection,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  signal?: AbortSignal,
  prevSectionHandoff?: string,
): Promise<{ text: string; handoffNote: string }> {
  const outlineSummary = outline.sections.map((s, i) => `${i + 1}. ${s.title} — ${s.direction}`).join("\n");

  const previousSectionText =
    previousSections.length > 0
      ? previousSections.map((s) => `### ${s.title}\n${s.text.replace(canonicalCitationRegex(), "")}`).join("\n\n")
      : "(This is the first section)";

  const clinicalEvidenceText =
    handoff.clinicalEvidence != null && handoff.clinicalEvidence.length > 0
      ? handoff.clinicalEvidence
          .map((trial) => {
            const linked = (trial.linkedPublications ?? [])
              .slice(0, 8)
              .map((publication) => {
                const id =
                  publication.doi != null
                    ? `DOI ${publication.doi}`
                    : publication.pmid != null
                      ? `PMID ${publication.pmid}`
                      : publication.citation.slice(0, 160);
                return `${publication.type ?? "linked"}: ${id}`;
              })
              .join("; ");
            return `- ${trial.nctId}${trial.acronym != null ? ` (${trial.acronym})` : ""}: ${trial.title} | ${trial.phase ?? "phase n/a"} | ${trial.status ?? "status n/a"} | ${trial.hasResults ? "results posted" : "no posted results"} | ${trial.linkedPublicationCount} linked publication(s)${linked.length > 0 ? ` | ${linked}` : ""}`;
          })
          .join("\n")
      : "(No detailed clinical-trial snapshots were reviewed before writing.)";
  const keyPaperText =
    handoff.keyPaperIds != null && handoff.keyPaperIds.length > 0
      ? handoff.keyPaperIds.join(", ")
      : "(No key paper IDs were selected by the Evaluator.)";
  const unresolvedSourceClaims = formatUnresolvedSourceClaims(handoff);
  const evaluatorEvidencePlan = formatEvaluatorEvidencePlan(handoff);
  const sectionIndex = outline.sections.indexOf(currentSection);
  const inferredRole =
    currentSection.role ??
    (sectionIndex === outline.sections.length - 1
      ? "conclusion"
      : sectionIndex === outline.sections.length - 2
        ? "discussion"
        : "analysis");
  const sectionLengthBudget =
    inferredRole === "introduction"
      ? "400-550 words"
      : inferredRole === "foundation"
        ? "350-500 words"
        : inferredRole === "discussion"
          ? "550-750 words"
          : inferredRole === "conclusion"
            ? "300-450 words"
            : "500-700 words";

  // Prefix-cache–friendly layout: stable → monotonically growing → per-section variable (small)
  // previousSectionText grows by one section each iteration — placing it before per-section
  // variables lets cross-section prefix caching reuse all prior sections' tokens.
  // outline no longer carries [done] markers (redundant: the LLM sees which sections are written).
  const userMessage = [
    // ── Stable across all sections (cached from section 1 onward) ──
    `# Research Question`,
    question,
    ``,
    `# Research Context`,
    `Library: ${handoff.corpusOverview.totalPapers} papers available.`,
    `Evaluator-selected key paper IDs: ${keyPaperText}`,
    `Evaluator claim-to-paper plan:`,
    evaluatorEvidencePlan,
    `Clinical trial snapshots reviewed in this run:`,
    clinicalEvidenceText,
    `Unresolved source limitations:`,
    unresolvedSourceClaims,
    ``,
    `# Reminder`,
    `Choose the design that can answer the claim, then use the most direct, least biased cite-ready source in that design class. For an NCT ID listed above, call get_trial_details to retrieve the same frozen snapshot and inspect linked publications; do not repeat the live search. Use the primary results paper for that trial's efficacy and common treatment-emergent outcomes, observational evidence for rare/long-term harms or real-world implementation, direct experiments for mechanism, and the registry for status, protocol, posted-only results, or discrepancies.`,
    `If an unresolved source limitation is relevant to this section, disclose it and downgrade the conclusion. Blocking gaps cannot be substituted; non-blocking registry-only fallbacks still require explicit labeling. Do not present registry-only or review-only evidence as though an unavailable primary paper had been verified.`,
    `Write this section using the short [E#] citation tags shown at the start of each paper or trial detail result.`,
    `Write in the SAME language as the research question. Keep technical terms in English.`,
    ``,
    `# Report Outline`,
    outlineSummary,
    ``,
    // ── Monotonically growing (prefix-compatible across sections) ──
    `# Previously Written Sections`,
    previousSectionText,
    ``,
    // ── Per-section variable (~600 tokens, past the cache boundary) ──
    `# Your Task: Write "${currentSection.title}"`,
    `Section role: ${inferredRole}`,
    `Argument direction: ${currentSection.direction}`,
    `Length budget: ${sectionLengthBudget}. Treat the upper bound as an editorial ceiling. If evidence is abundant, prioritize the sources and inferences that advance this section's unique argument; do not repeat another section's trial map, mechanism primer, or conclusion.`,
    ...(inferredRole === "discussion" || inferredRole === "conclusion"
      ? [
          `This is a high-salience ${inferredRole} section. Carry forward every unresolved source limitation assigned to ${inferredRole}; do not repeat an affected headline claim without its confidence downgrade.`,
        ]
      : []),
    ``,
    ...(prevSectionHandoff != null && prevSectionHandoff.length > 50
      ? [`# Previous Section Writer's Notes`, prevSectionHandoff, ``]
      : []),
  ].join("\n");

  // Create a fresh TodoState for this section's agent loop
  const sectionTodoState = new TodoState();
  // Fresh short-tag registry per section: evidence is shown with copy-reliable [E#] tags and remapped
  // to canonical ids after this section, so downstream assembly/checks see [ctx-…] exactly as before.
  const sectionShortTags = new ShortTagRegistry();
  const sectionCtx: ToolContext = {
    ...ctx,
    todoState: sectionTodoState,
    agentId: `writer-section-${outline.sections.indexOf(currentSection) + 1}`,
    shortTagRegistry: sectionShortTags,
    signal,
  };

  const result = await runAgentLoop({
    systemPrompt: buildWriterSectionPrompt(),
    userMessage,
    tools: WRITER_TOOLS,
    config,
    ctx: sectionCtx,
    maxSteps: drConfig.maxWriterSteps,
    terminalTools: [],
    executeTool,
    preSummaryPrompt: SECTION_PROSE_PROMPT,
    summaryPrompt: SECTION_HANDOFF_PROMPT,
    requiredAnyTools: [...WRITER_EVIDENCE_TOOLS],
  });

  // Extract section prose: find the last assistant message containing the section heading.
  // The prose is in resp.text of a step where the model outputs content (with or without tool calls).
  // lastResponse may be the handoff note from the summary step — do NOT use it as section text.
  // Extract section prose: find the longest assistant message with a ## heading.
  // Skip tool-calling steps (they have toolCalls) and short messages (<500 chars).
  if (sectionShortTags.size === 0) {
    throw new WriterCitationInvariantError(`Section "${currentSection.title}" completed without cite-ready evidence`);
  }

  const firstEvidenceToolResult = result.messages.findIndex(
    (message) =>
      message.role === "tool" && WRITER_EVIDENCE_TOOLS.includes(message.name as (typeof WRITER_EVIDENCE_TOOLS)[number]),
  );
  if (firstEvidenceToolResult < 0) {
    throw new WriterCitationInvariantError(
      `Section "${currentSection.title}" has no evidence-tool result in its message history`,
    );
  }

  let sectionText = "";
  for (let i = result.messages.length - 1; i > firstEvidenceToolResult; i--) {
    const msg = result.messages[i];
    if (msg?.role !== "assistant" || typeof msg.content !== "string" || msg.toolCalls != null) continue;
    const candidate = extractExpectedSectionText(msg.content, currentSection.title);
    if (candidate == null || candidate.length < 500) continue;
    const proseOnly = stripHandoffFromText(candidate);
    if (!/\[E\d+\]/u.test(proseOnly)) continue;
    if (!sectionProseIsComplete(proseOnly)) continue;
    sectionText = proseOnly;
    break;
  }

  if (sectionText.length === 0) {
    throw new WriterCitationInvariantError(
      `Section "${currentSection.title}" produced no complete post-evidence prose with the expected heading`,
    );
  }

  // Extract handoff note: lastResponse is from the summary step (handoff), not the prose step.
  // Positive match on HANDOFF_START/HANDOFF_END fence — no longer relies on absence of ## heading.
  const lastRespText = result.lastResponse?.text ?? "";
  const handoffNote = extractHandoffFromText(lastRespText);

  // Strip preamble before heading
  const headingIdx = sectionText.indexOf("## ");
  if (headingIdx > 0) {
    sectionText = sectionText.slice(headingIdx);
  }

  // Strip handoff note if model appended it to the prose message.
  // DeepSeek reasoner sometimes outputs prose + handoff in a single message.
  // Check for HANDOFF_START/END fence first, then fall back to heading-based detection.
  sectionText = stripHandoffFromText(sectionText);

  // Section prose already streamed via dr_agent_text during the prose step.
  // No separate emission needed — handoff is internal, not pushed to client.

  // Ensure section has a heading
  if (!sectionText.startsWith("##")) {
    sectionText = `## ${currentSection.title}\n\n${sectionText}`;
  }

  log.info(
    { module: "Writer" },
    `Section "${currentSection.title}" done: ${sectionText.length} chars` +
      (handoffNote.length > 0 ? `, handoff: ${handoffNote.length} chars` : "") +
      `, ${result.stats.steps} steps, ${result.stats.toolCalls} tool calls`,
  );

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: sectionCtx.agentId, stats: result.stats });

  // Citation IDs are a binary invariant: a section with an invented short tag must not be published
  // with the tag (or the attached claim) silently removed.
  if (ctx.evidenceRegistry == null) throw new Error("Writer section requires the shared evidence registry");
  sectionText = remapShortCitationsStrict(
    sectionText,
    sectionShortTags,
    ctx.evidenceRegistry,
    `Section "${currentSection.title}"`,
  );
  sectionText = normalizeSectionHeading(sectionText, outline.sections.indexOf(currentSection), currentSection.title);

  return { text: sectionText, handoffNote };
}

// ── Handoff fence utilities ───────────────────────────────────

/** Extract handoff content from between HANDOFF_START/HANDOFF_END markers. Returns "" if not found. */
function extractHandoffFromText(text: string): string {
  const startIdx = text.indexOf("HANDOFF_START");
  if (startIdx < 0) return "";
  const contentStart = startIdx + "HANDOFF_START".length;
  const endIdx = text.indexOf("HANDOFF_END", contentStart);
  if (endIdx > contentStart) {
    return text.slice(contentStart, endIdx).trim();
  }
  // No END marker — take everything after START (model may omit END)
  return text.slice(contentStart).trim();
}

/** Strip HANDOFF_START...HANDOFF_END fence (and content between) from prose text.
 *  Falls back to heading-based detection for models that ignore the marker instruction. */
function stripHandoffFromText(text: string): string {
  // Strategy 1: HANDOFF_START/END fence
  const startIdx = text.indexOf("HANDOFF_START");
  if (startIdx > 200) {
    const endIdx = text.indexOf("HANDOFF_END", startIdx);
    if (endIdx > startIdx) {
      // Remove the fenced block; keep anything after HANDOFF_END (unlikely but safe)
      return (text.slice(0, startIdx) + text.slice(endIdx + "HANDOFF_END".length)).trimEnd();
    }
    // No END — strip from START to end of text
    return text.slice(0, startIdx).trimEnd();
  }

  // Strategy 2: explicit heading fallback (model ignored marker instruction). DeepSeek often
  // emits a bold "Handoff for Section..." label instead of the requested fence.
  const handoffHeadingRegex =
    /(?:^|\n)(?:#{2,6}\s+|\*{1,2}|_{1,2})?(?:Handoff(?:\s+for\s+Section)?|Hand-off(?:\s+for\s+Section)?|Writer['’]s Notes?|交接)[^\n]*(?:\*{1,2}|_{1,2})?/iu;
  const handoffMatch = handoffHeadingRegex.exec(text);
  if (handoffMatch != null && handoffMatch.index > 200) {
    return text.slice(0, handoffMatch.index).trimEnd();
  }

  return text;
}

// ── Evidence extraction ─────────────────────────────────────

interface EvidenceChunk {
  objectId: string;
  paperId: string;
  paperTitle: string;
  authors: string[];
  journal: string;
  doi: string | null;
  quartile: string | null;
  year: number;
  content: string;
}

function evidenceRegistryToChunks(registry: Map<string, DrEvidenceItem>): EvidenceChunk[] {
  const chunks: EvidenceChunk[] = [];
  for (const item of registry.values()) {
    if (item.kind !== "paper_chunk") continue;
    const r = item.result;
    chunks.push({
      objectId: r.objectId,
      paperId: r.paperId,
      paperTitle: r.paperTitle,
      authors: r.authors,
      journal: r.journal,
      doi: r.doi,
      quartile: r.quartile,
      year: r.year,
      content: r.content,
    });
  }
  return chunks;
}

// ── Phase 3: Abstract ───────────────────────────────────────

function abstractProseIsComplete(text: string): boolean {
  const prose = text.trim();
  if (prose.length < 200 || !/[.!?。！？]["'’”\)\]]*$/u.test(prose)) return false;
  if (/[\u3400-\u9fff]/u.test(prose)) return prose.length <= 2200;
  const words = prose.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu)?.length ?? 0;
  return words >= 120 && words <= 450;
}

const ABSTRACT_QUANTITATIVE_CLAIM_PATTERN =
  /(?:[+\-−–]?\d+(?:\.\d+)?\s*(?:%|percentage points?|events? per (?:hour|100|1,?000))|\b\d+\s+(?:of|\/)\s*\d+\b|\b\d{1,3}(?:,\d{3})+\b|\b(?:HR|OR|RR)\s*[=:]?\s*\d|\b(?:hazard|odds|risk) ratio\b|\b(?:least-squares )?mean difference\b|\bconfidence interval\b)/iu;

function findUncitedAbstractQuantitativeClaims(text: string): string[] {
  return text
    .split(/(?<=[.!?。！？])(?:\s+|(?=[\p{L}"“‘]))/u)
    .map((sentence) => sentence.trim())
    .filter(
      (sentence) => ABSTRACT_QUANTITATIVE_CLAIM_PATTERN.test(sentence) && !canonicalCitationRegex().test(sentence),
    )
    .map((sentence) => sentence.slice(0, 220));
}

async function generateAbstract(
  question: string,
  sections: WrittenSection[],
  handoff: WriterHandoff,
  evidenceRegistry: Map<string, DrEvidenceItem>,
  config: LlmProvider,
  signal?: AbortSignal,
  reviewerFeedback = "",
): Promise<string> {
  const abstractShortTags = new ShortTagRegistry();
  const bodySummary = convertCanonicalCitationsToRevisionTags(
    sections.map((s) => `## ${s.title}\n${s.text}`).join("\n\n"),
    abstractShortTags,
    evidenceRegistry,
  );
  const taggedReviewerFeedback = convertCanonicalCitationsToRevisionTags(
    reviewerFeedback,
    abstractShortTags,
    evidenceRegistry,
  );
  let rejectionReason = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    const generated = await chatComplete(
      ABSTRACT_SYSTEM_PROMPT,
      buildAbstractUserPrompt(
        question,
        bodySummary,
        formatUnresolvedSourceClaims(handoff),
        [taggedReviewerFeedback, rejectionReason].filter(Boolean).join("\n"),
      ),
      config,
      signal,
    );
    const marker = new RegExp(`^${ABSTRACT_END}\\s*$`, "m").exec(generated);
    if (marker == null || generated.slice(marker.index + marker[0].length).trim().length > 0) {
      rejectionReason = `The previous abstract was rejected because the required ${ABSTRACT_END} terminal marker was missing or was not the final output. Return the complete abstract followed by the marker on its own line.`;
      continue;
    }
    const prose = generated.slice(0, marker.index).trim();
    if (!abstractProseIsComplete(prose)) {
      rejectionReason =
        "The previous abstract was rejected because it was incomplete or ended mid-sentence. Rewrite a complete 200-300 word abstract.";
      continue;
    }

    const numberedTags = [...new Set([...prose.matchAll(/\[(\d+)\]/gu)].map((match) => match[0]))];
    if (numberedTags.length > 0) {
      rejectionReason = `The previous abstract was rejected because it invented final numbered citations (${numberedTags.join(", ")}). Use only the supplied short [E#] tags.`;
      continue;
    }

    let finalized: string;
    try {
      finalized = remapShortCitationsStrict(prose, abstractShortTags, evidenceRegistry, "Abstract");
    } catch (err) {
      rejectionReason = `The previous abstract was rejected because it used an unavailable citation tag: ${err instanceof Error ? err.message : String(err)}. Use only [E#] tags shown in the body.`;
      continue;
    }

    const uncitedQuantitativeClaims = findUncitedAbstractQuantitativeClaims(finalized);
    if (uncitedQuantitativeClaims.length > 0) {
      rejectionReason = `The previous abstract was rejected because precise quantitative claims lacked sentence-level citations: ${uncitedQuantitativeClaims.join(" | ")}`;
      continue;
    }
    const standaloneIssues = findStandaloneSourceLimitationIssues(finalized, []);
    if (standaloneIssues.length > 0) {
      rejectionReason = `The previous abstract used a forbidden standalone limitation block. Integrate the limitation into ordinary prose without a heading, bold label, list, or DOI inventory.`;
      continue;
    }
    return finalized;
  }
  throw new WriterCitationInvariantError(rejectionReason || "Abstract did not satisfy the atomic completion contract");
}

// ── Phase 4: Code-level hard checks ──────────────────────────

interface HardCheckResult {
  issues: string[];
  stopFlags: string[];
  zeroCitationParagraphRate: number;
}

function runHardChecks(sections: WrittenSection[], evidenceRegistry: Map<string, DrEvidenceItem>): HardCheckResult {
  const issues: string[] = [];
  const stopFlags: string[] = [];

  const allText = sections.map((s) => s.text).join("\n");

  // Check 1: Zero-citation paragraphs (> 30% → stop flag)
  const paragraphs = allText
    .split(/\n\n+/)
    .filter((p) => p.trim().length > 100 && !p.trim().startsWith("##") && !p.trim().startsWith("|"));
  const zeroCiteParagraphs = paragraphs.filter((p) => !canonicalCitationRegex().test(p));
  const zeroCiteRate = paragraphs.length > 0 ? zeroCiteParagraphs.length / paragraphs.length : 0;
  if (zeroCiteRate > 0.3) {
    stopFlags.push(`zero_citation_paragraphs: ${(zeroCiteRate * 100).toFixed(0)}%`);
  }

  // Check 2: Hallucination detection — canonical citation not in evidenceRegistry
  const allCanonicalIds = extractCanonicalCitationIds(allText);
  const unmatchedCitations = allCanonicalIds.filter((id) => !evidenceRegistry.has(id));
  if (unmatchedCitations.length > 0) {
    const unique = [...new Set(unmatchedCitations)];
    stopFlags.push(`hallucinated_citations: ${unique.length} canonical tags not in evidence registry`);
    issues.push(`Hallucinated citations: ${unique.slice(0, 5).join(", ")}`);
  }

  // Candidate-use percentage is intentionally not a hard check. Reviewer/revision verification
  // searches share this registry, and source-role fit outranks citing an arbitrary fraction of
  // retrieved candidates. Bibliographic diversity is evaluated semantically by the reviewer.

  return {
    issues,
    stopFlags,
    zeroCitationParagraphRate: zeroCiteRate,
  };
}

// ── Phase 5: Independent Reviewer ───────────────────────────

interface ReviewFeedback {
  feedbackText: string;
  scores: { D1: number; D2: number; D3: number; D4: number; D5: number };
  criticalCount: number;
}

async function runReviewer(
  question: string,
  sections: WrittenSection[],
  abstract: string,
  handoff: WriterHandoff,
  resolvedSourceClaims: SourceClaim[],
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  signal?: AbortSignal,
): Promise<ReviewFeedback> {
  const fullReport = [`## Abstract\n\n${abstract}`, ...sections.map((s) => s.text)].join("\n\n");

  const userMessage = [
    `# Research Question`,
    question,
    ``,
    `# Unresolved Source Limitations`,
    formatUnresolvedSourceClaims(handoff),
    ``,
    `# Source Targets Resolved by Cite-Ready Evidence During Writing`,
    resolvedSourceClaims.length > 0
      ? resolvedSourceClaims
          .map(
            (claim) =>
              `- ${sourceTargetLabel(claim) || claim.claim}: evidence is present; any statement that this source is unavailable is stale`,
          )
          .join("\n")
      : "(None.)",
    ``,
    `# Evidence Unit Map`,
    formatEvidenceUnitMap(ctx.evidenceRegistry ?? new Map<string, DrEvidenceItem>()),
    ``,
    `# Full Report to Review (${sections.length} sections)`,
    fullReport,
    ``,
    `# Reminder`,
    `Review this report using the 5-dimension rubric (D1-D5) in your system prompt.`,
    `Use get_corpus_overview to check library coverage. Cite specific sections and paragraphs for every issue.`,
    `Treat silent substitution of registry-only, narrative-review, or indirect evidence for an unresolved blocking primary-source gap as a CRITICAL evidence error. Do not claim a blocking gap is resolved unless cite-ready evidence for that exact source is present.`,
    `Also flag a non-blocking registry-only limitation when the report materially relies on that fallback but fails to label it or calibrate confidence. Do not demand that section-only limitations be repeated in unrelated Discussion or Conclusion prose.`,
    `Treat all chunks/workIds sharing sourceUnit as one paper. Treat a paper and registry sharing studyUnit as one underlying trial; they may serve different source roles but can never count as independent corroboration.`,
    `Check citation adjacency sentence by sentence. A primary-outcome number must be followed by the primary-paper tag in that same sentence; a registry tag elsewhere in the paragraph does not support it.`,
    `End with SCORES: D1=X D2=X D3=X D4=X D5=X and CRITICAL count: N.`,
  ].join("\n");

  const reviewerTodoState = new TodoState();
  const reviewerCtx: ToolContext = {
    ...ctx,
    todoState: reviewerTodoState,
    agentId: "reviewer",
    signal,
  };

  const result = await runAgentLoop({
    systemPrompt: buildReviewerPrompt(),
    userMessage,
    tools: REVIEWER_TOOLS,
    config,
    ctx: reviewerCtx,
    maxSteps: drConfig.maxReviewerSteps,
    terminalTools: [],
    executeTool,
    summaryPrompt: REVIEWER_SUMMARY_PROMPT,
  });

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: reviewerCtx.agentId, stats: result.stats });

  const feedbackText = result.lastResponse?.text ?? "";

  // Extract only scores and critical count from text — rest passed as free text to Writer
  const scores = { D1: 1, D2: 1, D3: 1, D4: 1, D5: 1 };
  const scoresMatch = feedbackText.match(
    /\*{0,2}SCORES:?\*{0,2}\s*D1\s*=\s*(\d)\s*D2\s*=\s*(\d)\s*D3\s*=\s*(\d)\s*D4\s*=\s*(\d)(?:\s*D5\s*=\s*(\d))?/,
  );
  if (scoresMatch != null) {
    scores.D1 = parseInt(scoresMatch[1]!, 10);
    scores.D2 = parseInt(scoresMatch[2]!, 10);
    scores.D3 = parseInt(scoresMatch[3]!, 10);
    scores.D4 = parseInt(scoresMatch[4]!, 10);
    if (scoresMatch[5] != null) scores.D5 = parseInt(scoresMatch[5], 10);
  }

  let criticalCount = 0;
  const criticalMatch = feedbackText.match(/\*{0,2}CRITICAL count:?\*{0,2}\s*(\d+)/);
  if (criticalMatch != null) criticalCount = parseInt(criticalMatch[1]!, 10);
  // Also count CRITICAL occurrences in issue blocks as fallback
  const criticalMentions = [...feedbackText.matchAll(/Severity:\s*CRITICAL/g)].length;
  criticalCount = Math.max(criticalCount, criticalMentions);

  return { feedbackText, scores, criticalCount };
}

// ── Phase 6: Targeted Revision ──────────────────────────────

/** Find the longest assistant message containing ## headings (prose output from agent loop). */
function extractProseFromMessages(messages: Array<{ role: string; content: unknown; toolCalls?: unknown }>): string {
  let best = "";
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg?.role !== "assistant" || typeof msg.content !== "string" || msg.toolCalls != null) continue;
    if (!msg.content.includes("## ") || msg.content.length < 500) continue;
    const hIdx = msg.content.indexOf("## ");
    const candidate = hIdx >= 0 ? msg.content.slice(hIdx) : msg.content;
    if (candidate.length > best.length) best = candidate;
  }
  return best;
}

const REVISION_SECTION_END = "REVISION_SECTION_END";

function convertCanonicalCitationsToRevisionTags(
  text: string,
  registry: ShortTagRegistry,
  evidenceRegistry: Map<string, DrEvidenceItem>,
): string {
  return text.replace(canonicalCitationRegex(), (_whole, canonicalId: string) => {
    if (!evidenceRegistry.has(canonicalId)) return `[INVALID_CITATION:${canonicalId}]`;
    return `[${registry.tagFor(canonicalId)}]`;
  });
}

async function runTargetedRevision(
  question: string,
  sections: WrittenSection[],
  reviewerFeedback: string,
  codeIssues: string[],
  handoff: WriterHandoff,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  signal?: AbortSignal,
): Promise<WrittenSection[]> {
  const evidenceRegistry = ctx.evidenceRegistry;
  if (evidenceRegistry == null) throw new Error("Revision requires the shared evidence registry");
  const revisionShortTags = new ShortTagRegistry();
  const fullDraft = convertCanonicalCitationsToRevisionTags(
    sections.map((s) => s.text).join("\n\n"),
    revisionShortTags,
    evidenceRegistry,
  );
  const taggedReviewerFeedback = convertCanonicalCitationsToRevisionTags(
    reviewerFeedback,
    revisionShortTags,
    evidenceRegistry,
  );
  const taggedCodeIssues = codeIssues.map((issue) =>
    convertCanonicalCitationsToRevisionTags(issue, revisionShortTags, evidenceRegistry),
  );

  const userMessage = [
    `# Task: Revise Report Based on Reviewer Feedback`,
    ``,
    `## Research Question`,
    question,
    ``,
    `## Full Report Draft`,
    fullDraft,
    ``,
    `## Independent Reviewer Feedback`,
    taggedReviewerFeedback,
    ``,
    `## Code-Level Blocking Findings`,
    taggedCodeIssues.length > 0 ? taggedCodeIssues.map((issue) => `- ${issue}`).join("\n") : "(None.)",
    ``,
    `## Unresolved Source Limitations`,
    formatUnresolvedSourceClaims(handoff),
    ``,
    `## Instructions`,
    `1. Read the reviewer feedback and code-level findings carefully. Fix every CRITICAL, MAJOR, and invalid-citation issue.`,
    `2. Use search_library / read_paper for paper claims and get_trial_details for clinical-trial claims when the reviewer flags wrong citations or fabricated claims.`,
    `3. Output ONLY the sections that you actually changed. Omit unchanged sections; the code will preserve them verbatim.`,
    `- Preserve every unresolved source disclosure and confidence downgrade; blocking gaps cannot be substituted, and non-blocking registry-only fallbacks must remain explicitly labeled`,
    `- Integrate limitations into the affected analytical prose and consolidate related items into one concise paragraph per required high-salience section. Never output Source limitation/Evidence limitations headings, bold labels, bullet inventories, or one template paragraph per claim`,
    `- A claim without a structured target is an evidence/design/mechanistic gap, not a missing source. State the absent evidence directly and never say that this claim itself was "not directly verified"`,
    `- Remove any source-unavailable statement identified as stale by the code-level findings; cite-ready evidence in the shared registry supersedes an older ledger entry`,
    `- For exact trial estimands, confidence intervals, subgroup results, or adverse-event percentages, never cite an observational cohort or review as though it were the trial report. If the primary report is unavailable, cite the frozen registry only for posted results and say the primary report was not directly verified`,
    `- Keep each citation tag attached to the exact sentence it supports. Primary-outcome numbers require the primary-paper tag in the same sentence. Registry tags may support only registry status, protocol, dates, eligibility, or explicitly labeled posted-only fallback results`,
    `- Do not move, merge, or reuse a citation tag across sentences with different source roles during revision`,
    `- When the reviewer flags cross-section redundancy, delete repeated data blocks and recap paragraphs. Give each quantitative anchor one owning body section; Discussion advances the synthesis and Conclusion stays short rather than repeating the evidence map`,
    `- If a reviewer allegation is false after source verification, do not rewrite that section merely to satisfy the allegation`,
    `- Preserve only the short [E#] citation tags shown in this draft or returned by evidence tools; never type a canonical ctx-/nct- ID yourself`,
    `- Every returned section must start with the exact original ## heading and end with ${REVISION_SECTION_END} on its own line`,
    `- Keep the same language as the original`,
  ].join("\n");

  const revisionCtx: ToolContext = {
    ...ctx,
    todoState: new TodoState(),
    agentId: "revision",
    shortTagRegistry: revisionShortTags,
    signal,
  };

  const result = await runAgentLoop({
    systemPrompt: buildRevisionPrompt(),
    userMessage,
    tools: WRITER_TOOLS,
    config,
    ctx: revisionCtx,
    maxSteps: drConfig.maxWriterSteps,
    terminalTools: [],
    executeTool,
    preSummaryPrompt: buildRevisionProsePrompt(),
    summaryPrompt: false,
  });

  const revisedText = extractProseFromMessages(result.messages);
  if (revisedText.length === 0) {
    log.warn({ module: "Writer" }, "Revision produced no output, keeping original");
    return sections;
  }

  const sectionRegex = /^## .+$/gm;
  const matches: Array<{ title: string; index: number }> = [];
  let m;
  while ((m = sectionRegex.exec(revisedText)) != null) {
    matches.push({ title: m[0].slice(3).trim(), index: m.index });
  }

  // Parse changed sections atomically. A section is accepted only when its explicit terminal marker
  // arrived; an output-capped final section therefore cannot replace a complete original.
  const revisedParsed: Array<{
    title: string;
    text: string;
    terminalMarker: boolean;
    citationError: string | null;
  }> = [];
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i]!.index;
    const end = i + 1 < matches.length ? matches[i + 1]!.index : revisedText.length;
    const segment = revisedText.slice(start, end).trim();
    const markerMatch = new RegExp(`^${REVISION_SECTION_END}\\s*$`, "m").exec(segment);
    const withoutMarker = markerMatch != null ? segment.slice(0, markerMatch.index).trim() : segment;
    let remapped = withoutMarker;
    let citationError: string | null = null;
    try {
      remapped = remapShortCitationsStrict(
        withoutMarker,
        revisionShortTags,
        evidenceRegistry,
        `Revised section "${matches[i]!.title}"`,
      );
    } catch (err) {
      citationError = err instanceof Error ? err.message : String(err);
    }
    revisedParsed.push({
      title: matches[i]!.title,
      text: remapped,
      terminalMarker: markerMatch != null,
      citationError,
    });
  }

  // Per-section matching: apply only complete returned sections. Unreturned sections are unchanged,
  // and an output-capped final section is rejected instead of replacing a complete original.
  const revisedByTitle = new Map(revisedParsed.map((s) => [normalizedSectionTitle(s.title), s]));
  let matched = 0;
  const merged = sections.map((orig, index) => {
    const key = normalizedSectionTitle(orig.title);
    const exact = revisedByTitle.get(key);
    if (exact != null) {
      revisedByTitle.delete(key);
      if (!exact.terminalMarker || exact.citationError != null || !sectionProseIsComplete(exact.text)) {
        log.warn(
          { module: "Writer" },
          `Rejected invalid/incomplete revised section "${exact.title}" (marker=${exact.terminalMarker}, citation=${exact.citationError ?? "valid"})`,
        );
        return { ...orig, text: normalizeSectionHeading(orig.text, index, orig.title) };
      }
      matched++;
      return { ...orig, text: normalizeSectionHeading(exact.text, index, orig.title) };
    }
    // Fuzzy fallback for harmless punctuation/title-prefix differences.
    for (const [rKey, rVal] of revisedByTitle) {
      if (rKey.includes(key) || key.includes(rKey)) {
        revisedByTitle.delete(rKey);
        if (!rVal.terminalMarker || rVal.citationError != null || !sectionProseIsComplete(rVal.text)) {
          log.warn(
            { module: "Writer" },
            `Rejected invalid/incomplete revised section "${rVal.title}" (marker=${rVal.terminalMarker}, citation=${rVal.citationError ?? "valid"})`,
          );
          return { ...orig, text: normalizeSectionHeading(orig.text, index, orig.title) };
        }
        matched++;
        return { ...orig, text: normalizeSectionHeading(rVal.text, index, orig.title) };
      }
    }
    return { ...orig, text: normalizeSectionHeading(orig.text, index, orig.title) };
  });

  if (matches.length === 0 || matches.length > sections.length) {
    log.warn(
      { module: "Writer" },
      `Revision returned ${matches.length} section(s) for ${sections.length} originals; matched ${matched} by title`,
    );
  }

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: revisionCtx.agentId, stats: result.stats });

  log.info(
    { module: "Writer" },
    `Revision: ${matched} targeted section(s) revised, ${sections.length - matched} kept original (${result.stats.toolCalls} tool calls)`,
  );
  return merged;
}

// ── Phase 7: Assembly ───────────────────────────────────────

export interface AssemblyResult {
  text: string;
  references: DrReportReference[];
}

function normalizeBibliographicText(value: string): string {
  const decodeCodePoint = (raw: string, radix: number, fallback: string): string => {
    const codePoint = Number.parseInt(raw, radix);
    return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
      ? String.fromCodePoint(codePoint)
      : fallback;
  };
  return value
    .replace(/<[^>]+>/gu, " ")
    .replace(/&amp;/giu, "&")
    .replace(/&quot;/giu, '"')
    .replace(/&apos;|&#39;/giu, "'")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">")
    .replace(/&nbsp;/giu, " ")
    .replace(/&#(\d+);/gu, (whole, code: string) => decodeCodePoint(code, 10, whole))
    .replace(/&#x([0-9a-f]+);/giu, (whole, code: string) => decodeCodePoint(code, 16, whole))
    .replace(/\s+/gu, " ")
    .trim();
}

function stripTerminalPeriods(value: string): string {
  return normalizeBibliographicText(value).replace(/[.\s]+$/u, "");
}

function formatReferenceTitle(value: string): string {
  const title = normalizeBibliographicText(value).replace(/\.+$/u, "");
  if (title.length === 0) return "Untitled.";
  return /[!?]$/u.test(title) ? title : `${title}.`;
}

function normalizeReferenceAuthors(authors: string[]): string[] {
  return authors
    .map(stripTerminalPeriods)
    .filter((author) => author.length > 0 && !/^(?:unknown|unknown author|author unknown)$/iu.test(author));
}

function normalizeReferenceJournal(value: string): string | null {
  const journal = normalizeBibliographicText(value);
  if (journal.length === 0 || /^(?:unknown|unknown journal|journal unknown)$/iu.test(journal)) return null;
  return journal;
}

function normalizeReferenceDoi(value: string | null): string | null {
  return normalizeEvidenceDoi(value);
}

function paperReferenceCompleteness(paper: PaperEvidenceResult): number {
  return (
    (normalizeReferenceAuthors(paper.authors).length > 0 ? 2 : 0) +
    (normalizeReferenceJournal(paper.journal) != null ? 2 : 0) +
    (paper.year > 0 ? 1 : 0) +
    (normalizeReferenceDoi(paper.doi) != null || normalizeEvidencePmid(paper.pmid) != null ? 1 : 0) +
    (normalizeBibliographicText(paper.paperTitle).length > 0 ? 1 : 0)
  );
}

function formatPaperReference(refNum: number, paper: PaperEvidenceResult): string {
  const authors = normalizeReferenceAuthors(paper.authors);
  const authorText = authors.length === 0 ? "" : authors.length > 1 ? `${authors[0]} et al. ` : `${authors[0]}. `;
  const title = formatReferenceTitle(paper.paperTitle);
  const journalName = normalizeReferenceJournal(paper.journal);
  const journalText =
    journalName == null ? "" : paper.quartile != null ? ` *${journalName}* (${paper.quartile}),` : ` *${journalName}*,`;
  const year = paper.year > 0 ? `${paper.year}.` : "n.d.";
  const normalizedDoi = normalizeReferenceDoi(paper.doi);
  const doi = normalizedDoi != null ? ` DOI: ${normalizedDoi}` : "";
  const pmid =
    normalizedDoi == null && normalizeEvidencePmid(paper.pmid) != null
      ? ` PMID: ${normalizeEvidencePmid(paper.pmid)}`
      : "";
  return `[${refNum}] ${authorText}"${title}"${journalText} ${year}${doi}${pmid}`;
}

export function assembleReport(
  abstract: string,
  sections: WrittenSection[],
  evidenceRegistry: Map<string, DrEvidenceItem>,
): AssemblyResult {
  const cleanAbstract = abstract.trim();
  const fullText = [cleanAbstract, ...sections.map((s) => s.text)].join("\n\n");
  const preAssemblyNumbered = [...new Set([...fullText.matchAll(/\[(\d+)\]/gu)].map((match) => match[0]))];
  const unresolvedShortTags = [...new Set([...fullText.matchAll(/\[(E\d+)\]/gu)].map((match) => match[1]!))];
  if (preAssemblyNumbered.length > 0 || unresolvedShortTags.length > 0 || fullText.includes("[INVALID_CITATION:")) {
    throw new Error(
      `Report assembly refused invalid pre-assembly citation syntax: numbered=${preAssemblyNumbered.join(",") || "none"}; unresolved=${unresolvedShortTags.join(",") || "none"}; invalidPlaceholder=${fullText.includes("[INVALID_CITATION:")}`,
    );
  }

  // Step 1: Collect canonical citations in order of first appearance.
  const seenCanonicalIds: string[] = [];
  const seenSet = new Set<string>();
  for (const canonicalId of extractCanonicalCitationIds(fullText)) {
    if (!seenSet.has(canonicalId)) {
      seenSet.add(canonicalId);
      seenCanonicalIds.push(canonicalId);
    }
  }

  const unmatchedCanonicalIds = seenCanonicalIds.filter((canonicalId) => !evidenceRegistry.has(canonicalId));
  if (unmatchedCanonicalIds.length > 0) {
    throw new Error(
      `Report assembly refused ${unmatchedCanonicalIds.length} unmapped canonical citation(s): ${unmatchedCanonicalIds.join(", ")}`,
    );
  }

  // Step 2: One number per bibliographic paper identity or NCT record. Paper aliases are unioned
  // across paperId, DOI, PMID, and exact normalized title, so incomplete duplicate records merge.
  const citedPaperEntries = seenCanonicalIds
    .map((canonicalId) => [canonicalId, evidenceRegistry.get(canonicalId)] as const)
    .filter(
      (entry): entry is readonly [string, Extract<DrEvidenceItem, { kind: "paper_chunk" }>] =>
        entry[1]?.kind === "paper_chunk",
    );
  const citedPaperGroups = paperIdentityGroups(citedPaperEntries.map(([, evidence]) => evidence.result));
  const paperSourceKeyByCanonicalId = new Map(
    citedPaperEntries.map(([canonicalId], index) => [canonicalId, `paper-group:${citedPaperGroups[index]}`]),
  );
  const sourceKeyToNum = new Map<string, number>();
  const sourceKeyToRefIndex = new Map<string, number>();
  const canonicalIdToNum = new Map<string, number>();
  const refList: Array<{ num: number; canonicalId: string; evidence: DrEvidenceItem }> = [];
  let refCounter = 1;

  for (const canonicalId of seenCanonicalIds) {
    const evidence = evidenceRegistry.get(canonicalId);
    if (evidence == null) throw new Error(`Evidence registry changed during assembly: ${canonicalId}`);
    const sourceKey =
      evidence.kind === "paper_chunk"
        ? paperSourceKeyByCanonicalId.get(canonicalId)
        : `clinical_trial:${evidence.nctId}`;
    if (sourceKey == null) throw new Error(`Missing bibliographic source group for ${canonicalId}`);
    const existingNum = sourceKeyToNum.get(sourceKey);
    if (existingNum != null) {
      canonicalIdToNum.set(canonicalId, existingNum);
      const refIndex = sourceKeyToRefIndex.get(sourceKey);
      const current = refIndex != null ? refList[refIndex] : undefined;
      if (
        refIndex != null &&
        current?.evidence.kind === "paper_chunk" &&
        evidence.kind === "paper_chunk" &&
        paperReferenceCompleteness(evidence.result) > paperReferenceCompleteness(current.evidence.result)
      ) {
        refList[refIndex] = { ...current, canonicalId, evidence };
      }
    } else {
      sourceKeyToNum.set(sourceKey, refCounter);
      sourceKeyToRefIndex.set(sourceKey, refList.length);
      canonicalIdToNum.set(canonicalId, refCounter);
      refList.push({ num: refCounter, canonicalId, evidence });
      refCounter++;
    }
  }

  // Step 3: Replace canonical tags with [N]. Unmatched tags were rejected above; no factual claim
  // can lose its citation silently during formatting.
  const remapCitations = (text: string): string => {
    const remapped = text.replace(canonicalCitationRegex(), (_tag, canonicalId: string) => {
      const num = canonicalIdToNum.get(canonicalId);
      if (num == null || num <= 0) throw new Error(`Missing reference number for ${canonicalId}`);
      return `[${num}]`;
    });
    // Different chunks from one paper can appear more than once in the same citation cluster,
    // including non-adjacent repeats such as [22][21][22]. Preserve first-seen order and emit each
    // bibliographic source only once per cluster.
    return remapped.replace(/\[\d+\](?:[ \t]*\[\d+\])+/g, (cluster) => {
      const seen = new Set<string>();
      return [...cluster.matchAll(/\[(\d+)\]/g)]
        .map((match) => match[1]!)
        .filter((refNum) => {
          if (seen.has(refNum)) return false;
          seen.add(refNum);
          return true;
        })
        .map((refNum) => `[${refNum}]`)
        .join("");
    });
  };

  const remappedAbstract = remapCitations(abstract);
  const remappedSections = sections.map((s) => ({ ...s, text: remapCitations(s.text) }));

  // Step 4: Render each reference by evidence kind.
  const references = refList
    .map((ref) => {
      const e = ref.evidence;
      if (e.kind === "paper_chunk") {
        return formatPaperReference(ref.num, e.result);
      }
      const trialMeta = [e.snapshot.phase, e.snapshot.status].filter((value): value is string => value != null);
      const metaText = trialMeta.length > 0 ? ` ${trialMeta.join("; ")}.` : "";
      const resultsText = e.snapshot.hasResults ? " Results posted." : " No posted results.";
      return `[${ref.num}] ClinicalTrials.gov. "${formatReferenceTitle(e.snapshot.title)}" [${e.nctId}](${e.url}).${metaText}${resultsText} Accessed ${e.accessDate}.`;
    })
    .join("\n");

  const parts = [
    `## Abstract\n\n${remappedAbstract}`,
    ...remappedSections.map((s) => s.text),
    references.length > 0 ? `## References\n\n${references}` : "",
  ].filter(Boolean);

  const assembledRefs: DrReportReference[] = refList.map((ref) => {
    const evidence = ref.evidence;
    if (evidence.kind === "paper_chunk") {
      const paper = evidence.result;
      return {
        kind: "paper",
        refNum: ref.num,
        canonicalId: ref.canonicalId,
        paperId: paper.paperId,
        paperTitle: normalizeBibliographicText(paper.paperTitle),
        // Freeze the source metadata verbatim. Rendering normalizes punctuation separately;
        // the persisted reference remains suitable for later re-rendering and provenance audits.
        authors: [...paper.authors],
        year: paper.year,
        journal: normalizeReferenceJournal(paper.journal),
        doi: normalizeReferenceDoi(paper.doi),
        pmid: normalizeEvidencePmid(paper.pmid),
        quartile: paper.quartile,
        content: paper.content.slice(0, 500),
        pageNumber: paper.pageNumber,
      };
    }
    return {
      kind: "clinical_trial",
      refNum: ref.num,
      canonicalId: ref.canonicalId,
      nctId: evidence.nctId,
      title: evidence.snapshot.title,
      phase: evidence.snapshot.phase,
      status: evidence.snapshot.status,
      hasResults: evidence.snapshot.hasResults,
      accessDate: evidence.accessDate,
      url: evidence.url,
      snapshot: evidence.snapshot,
    };
  });

  return { text: parts.join("\n\n"), references: assembledRefs };
}

// ── Evidence Audit ──────────────────────────────────────────

interface EvidenceAudit {
  totalEvidence: number;
  /** Unique papers in evidence registry (includes cross-library search results). */
  totalPapers: number;
  /** Unique papers cited in the report body via [N] references. */
  citedPapers: number;
  /** citedPapers / totalPapers — measures what fraction of searched papers were cited. */
  coverageRatio: number;
  /** [ctx-xxx] tags that assembly failed to convert to [N] — indicates mapping failures. */
  unmatchedCitations: number;
  /** Distinct ClinicalTrials.gov records cited alongside the paper corpus. */
  citedClinicalTrials: number;
}

function auditEvidenceCoverage(
  allEvidence: EvidenceChunk[],
  references: DrReportReference[],
  preAssemblyText: string,
  evidenceRegistry: Map<string, DrEvidenceItem>,
): EvidenceAudit {
  const paperResults = [...evidenceRegistry.values()]
    .filter((item): item is Extract<DrEvidenceItem, { kind: "paper_chunk" }> => item.kind === "paper_chunk")
    .map((item) => item.result);
  const uniquePaperCount = new Set(paperIdentityGroups(paperResults)).size;
  const citedPapers = references.filter((reference) => reference.kind === "paper").length;
  const citedClinicalTrials = references.filter((reference) => reference.kind === "clinical_trial").length;
  // Count canonical tags in pre-assembly text that assembly could not map to the mixed registry.
  const unmatchedCitations = extractCanonicalCitationIds(preAssemblyText).filter(
    (canonicalId) => !evidenceRegistry.has(canonicalId),
  ).length;

  return {
    totalEvidence: allEvidence.length,
    totalPapers: uniquePaperCount,
    citedPapers,
    coverageRatio: uniquePaperCount > 0 ? Math.min(citedPapers / uniquePaperCount, 1) : 1,
    unmatchedCitations,
    citedClinicalTrials,
  };
}

// ── Helpers ─────────────────────────────────────────────────

export function countWords(text: string): number {
  // CJK Unified (4E00-9FFF), CJK Ext A (3400-4DBF), Hiragana (3040-309F), Katakana (30A0-30FF), Hangul (AC00-D7AF)
  const cjkRegex = /[一-鿿㐀-䶿぀-ゟ゠-ヿ가-힯]/g;
  const cjkChars = text.match(cjkRegex);
  const cjkCount = cjkChars?.length ?? 0;
  const nonCjk = text.replace(cjkRegex, " ");
  const wordCount = nonCjk.split(/\s+/).filter((w) => w.length > 0).length;
  return cjkCount + wordCount;
}
