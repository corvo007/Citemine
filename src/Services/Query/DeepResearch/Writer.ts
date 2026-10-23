/* eslint-disable @typescript-eslint/no-non-null-assertion */
import type { z } from "zod";
import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { WRITER_TOOLS, REVIEWER_TOOLS, executeTool } from "./Tools";
import type {
  CanonicalMandatoryDisclosureSection,
  DeepResearchConfig,
  DrEvidenceItem,
  DrReportReference,
  OutlineSection,
  UnverifiedClaim,
  WriterHandoff,
  WriterOutline,
} from "@/Types/DeepResearch";
import { canonicalizeMandatoryDisclosureSections, writerOutlineSchema } from "@/Types/DeepResearch";
import { DATABASE_SOURCE_NAMES } from "@/Types/Database";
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
  SECTION_PROSE_START,
  SECTION_PROSE_END,
  SECTION_HANDOFF_PROMPT,
  buildRevisionProsePrompt,
  REVIEWER_SUMMARY_PROMPT,
} from "./Prompts";
import { chatComplete } from "@/Providers/LLM";
import { jsonrepair } from "jsonrepair";
import { extractMarkdownH2s } from "@/Lib/MarkdownHeadings";
import { TodoState } from "./TodoState";
import {
  CANONICAL_CITATION_ID_SOURCE,
  canonicalCitationRegex,
  extractCanonicalCitationIds,
  remapShortCitations,
} from "@/Services/Query/CitationRepair";
import { ShortTagRegistry } from "@/Lib/ShortTags";
import { log } from "@/Lib/Logger";
import {
  normalizeEvidenceDoi,
  normalizeEvidencePmid,
  harmonizePaperEvidence,
  paperIdentityGroups,
  paperSourceUnit,
} from "@/Services/Query/DeepResearch/EvidenceIdentity";
import { detectRequestedDomainEvidence } from "@/Lib/RequestedDomainEvidence";
import { formatSourceActivity, type SourceActivityEntry } from "./SourceActivity";

export interface WriterResult {
  text: string;
  references: DrReportReference[];
}

export interface WriterDraftSection {
  title: string;
  text: string;
  role?: OutlineSection["role"];
}

export interface WriterResumeState {
  outline: WriterOutline;
  sections: WriterDraftSection[];
  abstract?: string;
}

type WrittenSection = WriterDraftSection;

function formatSectionRoleMap(sections: WrittenSection[]): string {
  return sections
    .map((section, index) => {
      const role = section.role ?? (index === sections.length - 1 ? "discussion" : "analysis");
      const terminal = role === "discussion" ? " (terminal synthesis)" : "";
      return `${index + 1}. ${section.title} — role=${role}${terminal}`;
    })
    .join("\n");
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
  resumeState?: WriterResumeState,
): Promise<WriterResult> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_progress", { phase: "writing" });

  const evidenceRegistry = ctx.evidenceRegistry ?? new Map<string, DrEvidenceItem>();
  ctx.evidenceRegistry = evidenceRegistry;
  let sourceReconciliation = reconcileSourceClaims(handoff, evidenceRegistry);
  let activeHandoff = sourceReconciliation.handoff;
  const writtenSections: WrittenSection[] = [];
  let outline: WriterOutline;
  if (resumeState == null) {
    // ── Phase 1: Light outline generation ──
    emit("dr_progress", { phase: "writing_outline" });
    outline = await generateOutline(question, activeHandoff, config, signal);
    emit("dr_writing_outline", { sections: outline.sections });
    log.info({ module: "Writer" }, `Phase 1: outline with ${outline.sections.length} sections`);
  } else {
    outline = resumeState.outline;
    if (resumeState.sections.length === 0) {
      throw new Error("Writer resume requires at least one completed draft section");
    }
    if (resumeState.sections.length > outline.sections.length) {
      throw new Error(
        `Writer resume contains ${resumeState.sections.length} sections for a ${outline.sections.length}-section outline`,
      );
    }
    for (let index = 0; index < resumeState.sections.length; index++) {
      const restored = resumeState.sections[index]!;
      const planned = outline.sections[index]!;
      if (restored.title !== planned.title || (restored.role != null && restored.role !== planned.role)) {
        throw new Error(`Writer resume section ${index + 1} does not match the persisted outline`);
      }
    }
    writtenSections.push(...resumeState.sections);
    emit("dr_progress", {
      phase: "writing_sections_restored",
      sectionCount: resumeState.sections.length,
      totalSectionCount: outline.sections.length,
    });
    log.info(
      { module: "Writer" },
      `Restored ${resumeState.sections.length}/${outline.sections.length} canonical draft sections`,
    );
  }

  if (writtenSections.length < outline.sections.length) {
    // ── Phase 2: Sequential section writing (independent agent loop per section) ──
    emit("dr_progress", { phase: "writing_sections" });
    const sections = outline.sections;
    let prevSectionHandoff = "";

    for (let i = writtenSections.length; i < sections.length; i++) {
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

      const saveCompletedSection = (result: { text: string; handoffNote: string }) => {
        writtenSections.push({ title: section.title, text: result.text, role: section.role });
        prevSectionHandoff = result.handoffNote;
        const citedEvidence = [...new Set(extractCanonicalCitationIds(result.text))]
          .map((canonicalId) => evidenceRegistry.get(canonicalId))
          .filter((item): item is DrEvidenceItem => item != null);
        emit("dr_writing_section", {
          sectionIndex: i,
          title: section.title,
          status: "done",
          role: section.role,
          text: result.text,
          evidence: citedEvidence,
        });
      };

      try {
        saveCompletedSection(await writeAttempt());
      } catch (err) {
        if (signal?.aborted ?? false) throw err;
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
          if (signal?.aborted ?? false) throw err;
          saveCompletedSection(await writeAttempt());
        } catch (retryErr) {
          if (signal?.aborted ?? false) throw retryErr;
          log.error(
            { module: "Writer" },
            `Section "${section.title}" failed after retry: ${retryErr instanceof Error ? retryErr.message : String(retryErr)}`,
          );
          throw retryErr;
        }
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
  let abstract: string;
  if (resumeState?.abstract != null) {
    abstract = resumeState.abstract;
    emit("dr_progress", { phase: "writing_abstract_restored" });
    log.info({ module: "Writer" }, `Restored canonical abstract (${abstract.length} chars)`);
  } else {
    log.info({ module: "Writer" }, `Phase 3: generating abstract...`);
    emit("dr_progress", { phase: "writing_abstract" });
    abstract = await generateAbstract(
      question,
      writtenSections,
      activeHandoff,
      evidenceRegistry,
      formatRunSourceActivity(question, ctx, writtenSections.map((s) => s.text).join("\n")),
      config,
      signal,
    );
    emit("dr_progress", { phase: "writing_abstract_done", text: abstract });
    log.info({ module: "Writer" }, `Phase 3: abstract done (${abstract.length} chars)`);
  }

  // ── Phase 4: Code-level hard checks ──
  const hardCheckResults = runHardChecks(
    question,
    writtenSections,
    evidenceRegistry,
    ctx.domainEvidenceStore.activity.list(),
  );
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
    const revisionRequired =
      hardCheckResults.issues.length > 0 ||
      reviewFeedback.criticalCount > 0 ||
      Object.values(reviewFeedback.scores).some((score) => score <= 1);
    emit("dr_progress", { phase: "revising" });
    emit("dr_revision_start", { phase: "revision" });
    log.info({ module: "Writer" }, `Phase 6: revising based on reviewer feedback...`);
    revisedSections = await runTargetedRevision(
      question,
      writtenSections,
      reviewFeedback.feedbackText,
      hardCheckResults.issues,
      revisionRequired,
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
      const round2Checks = runHardChecks(
        question,
        revisedSections,
        evidenceRegistry,
        ctx.domainEvidenceStore.activity.list(),
      );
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
      true,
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

  const finalChecks = runHardChecks(
    question,
    revisedSections,
    evidenceRegistry,
    ctx.domainEvidenceStore.activity.list(),
  );
  const fatalFinalFlags = finalChecks.stopFlags.filter(
    (flag) =>
      flag.startsWith("hallucinated_citations:") ||
      flag.startsWith("invalid_section_structure:") ||
      flag.startsWith("requested_domain_source_missing:") ||
      flag.startsWith("stale_regulatory_status:") ||
      flag.startsWith("product_label_class_scope:") ||
      flag.startsWith("section_cross_reference_labels:"),
  );
  if (fatalFinalFlags.length > 0) {
    throw new Error(`Writer could not resolve evidence invariants: ${fatalFinalFlags.join("; ")}`);
  }

  // Persist one self-contained canonical post-revision checkpoint. Earlier section events describe
  // the draft as it existed before independent review; resume tooling must not replay those stale
  // versions or reconstruct canonical citations from the assembled numbered report.
  emit("dr_writing_outline", { sections: outline.sections, final: true });
  revisedSections.forEach((section, sectionIndex) => {
    const citedEvidence = [...new Set(extractCanonicalCitationIds(section.text))]
      .map((canonicalId) => evidenceRegistry.get(canonicalId))
      .filter((item): item is DrEvidenceItem => item != null);
    emit("dr_writing_section", {
      sectionIndex,
      title: section.title,
      status: "done",
      role: section.role,
      text: section.text,
      evidence: citedEvidence,
      final: true,
    });
  });

  // The draft abstract exists only so the independent reviewer can inspect it. This single final
  // generation consumes the revised body plus the review as free-text guidance. The Abstract model
  // selects only relevant findings; code does not reverse-parse another model's prose for ownership.
  log.info({ module: "Writer" }, "Phase 6b: generating final abstract from revised body...");
  abstract = await generateAbstract(
    question,
    revisedSections,
    activeHandoff,
    evidenceRegistry,
    formatRunSourceActivity(question, ctx, revisedSections.map((s) => s.text).join("\n")),
    config,
    signal,
    reviewFeedback.feedbackText,
  );
  emit("dr_progress", { phase: "writing_abstract_done", text: abstract, final: true });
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
      `Final report cites ${audit.citedPapers} paper(s), ${audit.citedClinicalTrials} clinical-trial record(s), ${audit.citedFdaLabels} FDA label(s), and ${audit.citedFdaSafetySnapshots} FAERS snapshot(s); semantic review determines whether that source mix fits the claims`,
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
            ? ` Scope: disclose only where the affected claim is analyzed; do not repeat it in an unrelated terminal Discussion as a ledger item.`
            : ` Scope: integrate only where relevant; never create a standalone limitation inventory.`;
      return `- [${priority}; ${gapKind}] ${claim.claim}${target}${reason}${affected}${mandatory}`;
    })
    .join("\n");
}

function stripSectionNumber(title: string): string {
  return title.trim().replace(/^\d+(?:\.\d+)*[.)]?\s+/u, "");
}

function normalizedSectionTitle(title: string): string {
  return stripSectionNumber(title)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['"`‘’“”]/gu, "")
    .replace(/[‐‑‒–—―−]/gu, "-")
    .replace(/\s+/gu, " ");
}

function canonicalAtxH2Title(text: string, start: number, end: number): string | null {
  const line = text.slice(start, end).replace(/(?:\r\n|\n|\r)$/u, "");
  return /^## ([^\r\n]+)$/u.exec(line)?.[1]?.trim() ?? null;
}

export function sectionHasSingleExpectedH2(text: string, expectedTitle: string): boolean {
  const headings = extractMarkdownH2s(text);
  const canonicalTitle = headings.length === 1 ? canonicalAtxH2Title(text, headings[0]!.start, headings[0]!.end) : null;
  return (
    headings.length === 1 &&
    headings[0]?.style === "atx" &&
    canonicalTitle != null &&
    normalizedSectionTitle(canonicalTitle) === normalizedSectionTitle(expectedTitle)
  );
}

function sectionProseIsComplete(text: string): boolean {
  const body = text.replace(/^## .+$/mu, "").trim();
  if (body.length < 200) return false;
  const trailingCitationPattern = new RegExp(`(?:\\[(?:E\\d+|${CANONICAL_CITATION_ID_SOURCE})\\]\\s*)+$`, "u");
  const withoutTrailingCitations = body.replace(trailingCitationPattern, "").trim();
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
): CanonicalMandatoryDisclosureSection[] {
  if (claim.blocking !== true || claim.materiality !== "main_conclusion") return [];
  return canonicalizeMandatoryDisclosureSections(["abstract", "discussion", ...(claim.mandatorySections ?? [])]);
}

/** Code-recorded source activity, so process claims never rest on a model's memory of earlier steps. */
function formatRunSourceActivity(question: string, ctx: ToolContext, citedText: string): string {
  return formatSourceActivity(
    question,
    ctx.domainEvidenceStore.activity.list(),
    ctx.evidenceRegistry ?? new Map<string, DrEvidenceItem>(),
    citedText,
  );
}

function sourceActivitySection(heading: string, activity: string, consequence: string): string[] {
  if (activity.length === 0) return [];
  return [
    heading,
    activity,
    `Statements about which sources were searched, read, unavailable, or cited must match this record. ${consequence}`,
    ``,
  ];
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

export function formatEvidenceUnitMap(evidenceRegistry: Map<string, DrEvidenceItem>): string {
  const paperUnits = new Map<string, { paperIds: Set<string>; linkedNctIds: Set<string> }>();
  const trialUnits = new Set<string>();
  const fdaLabelUnits = new Set<string>();
  const fdaSafetyUnits = new Map<string, Extract<DrEvidenceItem, { kind: "fda_safety" }>>();
  const paperResults = harmonizePaperEvidence(
    [...evidenceRegistry.values()]
      .filter((item): item is Extract<DrEvidenceItem, { kind: "paper_chunk" }> => item.kind === "paper_chunk")
      .map((item) => item.result),
  );
  for (const item of evidenceRegistry.values()) {
    if (item.kind === "clinical_trial") trialUnits.add(item.nctId);
    else if (item.kind === "fda_label") fdaLabelUnits.add(item.setId);
    else if (item.kind === "fda_safety") fdaSafetyUnits.set(item.canonicalId, item);
  }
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
  for (const item of evidenceRegistry.values()) {
    if (item.kind === "database_record")
      lines.push(
        `- database sourceUnit:${item.canonicalId} | ${item.snapshot.source}:${item.snapshot.id} | ${item.snapshot.coverage}`,
      );
  }
  for (const setId of fdaLabelUnits) lines.push(`- FDA SPL sourceUnit:${setId}`);
  for (const [canonicalId, item] of fdaSafetyUnits) {
    const query = item.snapshot.query;
    const identity = item.snapshot.identity;
    const dateStart = query.startDate ?? "earliest available";
    const dateEnd = query.endDate ?? "latest available";
    lines.push(
      `- FAERS queryUnit:${canonicalId} | drug: ${identity.matchedConcept.name} (RxCUI ${identity.matchedConcept.rxcui}) | scope: ${identity.queryScope}, ${query.searchField}.exact ${query.searchTerms.join(" OR ")} | report dates: ${dateStart} to ${dateEnd} | matching reports: ${item.snapshot.totalReportCount} | dataset updated: ${item.snapshot.datasetLastUpdated ?? "n/a"}`,
    );
  }
  return lines.length > 0 ? lines.join("\n") : "(No evidence units registered.)";
}

export function remapShortCitationsStrict(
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
  // A model may compress adjacent tags into forms such as [E41,E43]. The ordinary remapper only
  // handles atomic [E#] tags, so reject every bracket expression that still contains a short tag
  // after remapping rather than leaking it into the assembled report.
  const unresolved = [
    ...new Set([...remapped.matchAll(/\[[^\]\r\n]*\b(E\d+)\b[^\]\r\n]*\]/gu)].map((match) => match[0])),
  ];
  if (unresolved.length > 0) {
    throw new WriterCitationInvariantError(
      `${context} used non-atomic or unknown citation syntax; every citation must be its own [E#] tag: ${unresolved.join(", ")}`,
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
      correction = `The previous outline failed validation: ${issues}. Return valid JSON with usually 4-9 non-overlapping sections and never more than 12. Use 4-5 for a narrow or evidence-sparse question and 6-9 for a broad, evidence-rich review. Four sections require two distinct body arguments between the Introduction and terminal Discussion; never split one claim merely to increase the count. Keep exactly one final Discussion/synthesis section. Do not add a separate Conclusion, Summary, or overall-synthesis recap.`;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      lastFailure = `JSON parse failed: ${reason}`;
      log.warn({ module: "Writer" }, `Outline JSON parse failed: ${reason} Response: ${resp.slice(0, 200)}`);
      correction = `The previous outline was not valid JSON (${reason}). Return only the required JSON object with usually 4-9 non-overlapping sections and never more than 12, ending with exactly one Discussion/synthesis role. Foundations and implications/application are optional; never add a filler section to reach a preferred count.`;
    }
  }
  throw new Error(`Writer outline generation failed after 2 correction attempts: ${lastFailure}`);
}

// ── Phase 2: Section writing with independent agent loop ────

const WRITER_EVIDENCE_TOOLS = [
  "get_database_record",
  "search_library",
  "read_paper",
  "get_trial_details",
  "get_drug_label",
  "get_drug_safety",
  "batch_execute",
] as const;

export interface WriterSectionProseValidation {
  text: string | null;
  issue: string | null;
}

export function validateWriterSectionProse(content: string, expectedTitle: string): WriterSectionProseValidation {
  const proseOnly = stripHandoffFromText(content);
  const completion = new RegExp(`(?:^|[\\r\\n])${SECTION_PROSE_END}(?=$|[\\r\\n]|HANDOFF_START)`, "u").exec(proseOnly);
  if (completion == null) return { text: null, issue: `missing ${SECTION_PROSE_END} completion fence` };

  let completed = proseOnly.slice(0, completion.index).trim();
  const start = new RegExp(`^${SECTION_PROSE_START}\\s*$`, "mu").exec(completed);
  if (start != null) completed = completed.slice(start.index + start[0].length).trim();
  const headings = extractMarkdownH2s(completed);
  if (headings.length > 1) {
    return { text: null, issue: `contains ${headings.length} H2 headings; exactly one is required` };
  }

  let sectionText: string;
  if (headings.length === 0) {
    if (start == null) {
      return { text: null, issue: `missing the exact H2 heading and ${SECTION_PROSE_START} fence` };
    }
    sectionText = `## ${expectedTitle}\n\n${completed}`;
  } else {
    if (!sectionHasSingleExpectedH2(completed, expectedTitle)) {
      return { text: null, issue: `H2 heading does not exactly match "${expectedTitle}"` };
    }
    sectionText = completed.slice(headings[0]!.start).trim();
  }

  if (!/\[E\d+\]/u.test(sectionText)) {
    return { text: null, issue: "contains no cite-ready [E#] evidence tag" };
  }
  if (!sectionProseIsComplete(sectionText)) {
    return { text: null, issue: "body is too short or does not end with a complete sentence" };
  }
  return { text: sectionText, issue: null };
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

  const domainEvidence = handoff.domainEvidence ?? [];
  const hasClinicalEvidence = domainEvidence.some(
    (item) => item.kind === "clinical_trial" || (item.kind === "database_record" && item.source === "jrct"),
  );
  const hasFdaLabelEvidence = domainEvidence.some((item) => item.kind === "fda_label");
  const hasFdaSafetyEvidence = domainEvidence.some((item) => item.kind === "fda_safety");
  const domainEvidenceText =
    domainEvidence.length > 0
      ? domainEvidence
          .map((item) => {
            switch (item.kind) {
              case "database_record":
                return `- [${item.source}] ${item.id}: ${item.title} | ${item.coverage}. Read with get_database_record(${JSON.stringify({ source: item.source, id: item.id, dataCursor: item.dataCursor })}).`;
              case "clinical_trial": {
                const linked = (item.linkedPublications ?? [])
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
                return `- [ClinicalTrials.gov] ${item.nctId}${item.acronym != null ? ` (${item.acronym})` : ""}: ${item.title} | ${item.phase ?? "phase n/a"} | ${item.status ?? "status n/a"} | ${item.hasResults ? "results posted" : "no posted results"} | ${item.linkedPublicationCount} linked publication(s)${linked.length > 0 ? ` | ${linked}` : ""}`;
              }
              case "fda_label":
                return `- [FDA SPL] SPL set ${item.setId}: ${item.brandNames.join("/") || item.genericNames.join("/") || "unnamed"} | generic ${item.genericNames.join("/") || "n/a"} | product type ${item.productTypes.join("/") || "n/a"} | application ${item.applicationNumbers.join("/") || "n/a"} | route ${item.routes.join("/") || "n/a"} | effective ${item.effectiveTime ?? "n/a"}`;
              case "fda_safety":
                return `- [FAERS signal] ${item.drugName} (${item.queryScope}) | dates ${item.dateRange.startDate ?? "earliest"} to ${item.dateRange.endDate ?? "latest"} | top terms ${item.topReactionTerms.join(", ") || "none"} | dataset updated ${item.datasetLastUpdated ?? "n/a"}`;
            }
          })
          .join("\n")
      : null;
  const keyPaperText =
    handoff.keyPaperIds != null && handoff.keyPaperIds.length > 0
      ? handoff.keyPaperIds.join(", ")
      : "(No key paper IDs were selected by the Evaluator.)";
  const unresolvedSourceClaims = formatUnresolvedSourceClaims(handoff);
  const evaluatorEvidencePlan = formatEvaluatorEvidencePlan(handoff);
  const sectionIndex = outline.sections.indexOf(currentSection);
  const inferredRole =
    currentSection.role ?? (sectionIndex === outline.sections.length - 1 ? "discussion" : "analysis");
  const sectionLengthBudget =
    inferredRole === "introduction"
      ? "400-550 words"
      : inferredRole === "foundation"
        ? "350-500 words"
        : inferredRole === "discussion"
          ? "600-800 words"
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
    ...(domainEvidenceText != null ? [`Domain evidence snapshots reviewed in this run:`, domainEvidenceText] : []),
    `Unresolved source limitations:`,
    unresolvedSourceClaims,
    ``,
    `# Reminder`,
    `Choose the design that can answer the claim, then use the most direct, least biased cite-ready source in that design class and target system. Examples include controlled experiments for bounded mechanism claims, primary method papers plus independent validation for methodological claims, and systematic reviews for cross-study synthesis, but these examples are not exhaustive. Infer the appropriate evidence design from the actual question and sources. Do not generalize cell, animal, simulation, benchmark, or other single-context evidence beyond the tested system without naming the missing bridge.`,
    ...(hasClinicalEvidence
      ? [
          `For an NCT ID listed above, call get_trial_details to retrieve the same frozen snapshot and inspect linked publications; do not repeat the live search. Use the primary results paper for that trial's efficacy and common treatment-emergent outcomes, observational evidence for rare/long-term harms or real-world implementation, and the registry for status, protocol, posted-only results, or discrepancies.`,
        ]
      : [
          `No material clinical-trial snapshot was reviewed for this run. Do not manufacture a clinical, regulatory, patient-selection, or market-translation frame unless the research question and retrieved evidence actually require one.`,
        ]),
    ...(hasFdaLabelEvidence
      ? [
          `For an FDA SPL set listed above, call get_drug_label with its exact setId to retrieve the same frozen label. Use it for current labeled uses, dosage, contraindications, warnings, and regulatory wording. Describe a use as individually FDA-approved only when the returned application context supports that wording; OTC monograph or unclassified SPL records are not product-specific approval evidence. Do not treat label summaries of trials as independent trial confirmation.`,
        ]
      : []),
    ...(hasFdaSafetyEvidence
      ? [
          `For a FAERS snapshot listed above, call get_drug_safety with the same drug scope and date range to retrieve the frozen aggregate. Describe it only as a spontaneous-report signal; never infer incidence, causality, comparative drug safety, or absence of risk from report counts. The tool intentionally has no indication filter because openFDA cannot safely bind an indication to the same drug entry.`,
        ]
      : []),
    ...(!hasFdaLabelEvidence && !hasFdaSafetyEvidence
      ? [
          `No FDA snapshot was reviewed for this run. Use FDA tools only when the section actually depends on current U.S. labeling, regulatory wording, or postmarketing safety signals for a marketed drug; do not impose an FDA frame on non-drug, preclinical, non-U.S., or otherwise unrelated questions.`,
        ]
      : []),
    `If an unresolved source limitation is relevant to this section, disclose it and downgrade the conclusion. Blocking gaps cannot be substituted; non-blocking registry-only fallbacks still require explicit labeling. Do not present registry-only or review-only evidence as though an unavailable primary paper had been verified.`,
    `Write this section using the short [E#] citation tags shown at the start of each cite-ready paper or domain-evidence result.`,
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
    `Exact output contract: after ${SECTION_PROSE_START}, the first content line MUST be exactly:`,
    `## ${currentSection.title}`,
    `Do not shorten, paraphrase, renumber, or omit that heading.`,
    `Section role: ${inferredRole}`,
    `Argument direction: ${currentSection.direction}`,
    `Length budget: ${sectionLengthBudget}. Treat the upper bound as an editorial ceiling. If evidence is abundant, prioritize the sources and inferences that advance this section's unique argument; do not repeat another section's trial map, mechanism primer, or terminal synthesis.`,
    ...(inferredRole === "application"
      ? [
          `The internal application role means question-appropriate implications/frontiers, not mandatory clinical translation. Possible forms include, but are not limited to, experimental design, discriminating tests, methodological choice, theory, engineering, policy, clinical decisions, or another implication you infer from this question and evidence.`,
        ]
      : []),
    ...(inferredRole === "discussion"
      ? [
          `This is the single terminal Discussion/synthesis section. Carry forward every unresolved source limitation assigned to discussion; do not repeat an affected headline claim without its confidence downgrade.`,
          `Make new cross-cutting interpretations, integrate evidence limitations and confidence, explain practice or decision implications, and frame specific future questions. The final paragraph must answer the user's question directly. Do not add a forward transition or a separate Conclusion.`,
          `Use qualitative callbacks to earlier evidence. Do not replay a complete n/N + estimate + uncertainty endpoint tuple already owned by a body section; retain only the minimum numeric field required for a genuinely new inference.`,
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
    preSummaryValidator: (text) => validateWriterSectionProse(text, currentSection.title).issue,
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
  const rejectionReasons: string[] = [];
  for (let i = result.messages.length - 1; i > firstEvidenceToolResult; i--) {
    const msg = result.messages[i];
    if (msg?.role !== "assistant" || typeof msg.content !== "string" || msg.toolCalls != null) continue;
    const validation = validateWriterSectionProse(msg.content, currentSection.title);
    if (validation.text == null) {
      if (validation.issue != null) rejectionReasons.push(validation.issue);
      continue;
    }
    if (validation.text.length < 500) {
      rejectionReasons.push(`validated prose is only ${validation.text.length} characters`);
      continue;
    }
    sectionText = validation.text;
    break;
  }

  if (sectionText.length === 0) {
    const details = [...new Set(rejectionReasons)].slice(0, 4).join("; ");
    throw new WriterCitationInvariantError(
      `Section "${currentSection.title}" produced no valid post-evidence prose${details.length > 0 ? `: ${details}` : ""}`,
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
  sourceActivity: string,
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
        sourceActivity,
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

function citedEvidenceKinds(text: string, evidenceRegistry: Map<string, DrEvidenceItem>): Set<DrEvidenceItem["kind"]> {
  const kinds = new Set<DrEvidenceItem["kind"]>();
  for (const canonicalId of extractCanonicalCitationIds(text)) {
    const evidence = evidenceRegistry.get(canonicalId);
    if (evidence != null) kinds.add(evidence.kind);
  }
  return kinds;
}

function proseSentences(text: string): string[] {
  return text
    .replace(/^\|.*$/gmu, "")
    .split(/(?<=[.!?])\s+(?=[\p{L}\p{N}"'“‘])/gu)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

export function findStaleRegulatoryStatusClaims(text: string, evidenceRegistry: Map<string, DrEvidenceItem>): string[] {
  const currentYear = new Date().getUTCFullYear();
  const regulatorPattern =
    /\b(?:EMA|PRAC|FDA|European Medicines Agency|Food and Drug Administration|regulatory (?:review|assessment))\b/iu;
  const unresolvedStatusPattern =
    /\b(?:pending|ongoing|remains? (?:formally )?(?:under review|unsettled|unresolved|open)|has not (?:concluded|reported)|not yet (?:published|available|reported|completed|concluded)|may ultimately clarify|outcome (?:is )?not (?:available|reported))\b/iu;
  const labelPattern = /\b(?:FDA\s+)?(?:label(?:ing)?|prescribing information|package insert)\b/iu;
  const psychiatricRiskPattern = /\b(?:suicid\w*|self[- ]harm|depress\w*)\b/iu;
  const currentDirectivePattern =
    /\b(?:advises?|recommends?|warns?|includes?|carries|instructs?|requires?|calls for|directs?)\b/iu;

  const excerptAround = (sentence: string, pattern: RegExp): string => {
    const match = pattern.exec(sentence);
    if (match?.index == null || sentence.length <= 520) return sentence;
    const start = Math.max(0, match.index - 180);
    const end = Math.min(sentence.length, match.index + match[0].length + 300);
    return `${start > 0 ? "..." : ""}${sentence.slice(start, end)}${end < sentence.length ? "..." : ""}`;
  };

  const staleClaims: string[] = [];
  for (const sentence of proseSentences(text)) {
    const assertsUnresolvedRegulatorStatus = regulatorPattern.test(sentence) && unresolvedStatusPattern.test(sentence);
    const assertsCurrentPsychiatricLabelDirection =
      labelPattern.test(sentence) && psychiatricRiskPattern.test(sentence) && currentDirectivePattern.test(sentence);
    if (!assertsUnresolvedRegulatorStatus && !assertsCurrentPsychiatricLabelDirection) continue;

    // A frozen SPL is not evidence that a regulator's separate safety review is still open.
    if (assertsUnresolvedRegulatorStatus) {
      staleClaims.push(excerptAround(sentence, unresolvedStatusPattern));
      continue;
    }

    const cited = extractCanonicalCitationIds(sentence)
      .map((canonicalId) => evidenceRegistry.get(canonicalId))
      .filter((evidence): evidence is DrEvidenceItem => evidence != null);
    const labelSupportsDirective = cited.some((evidence) => {
      if (evidence.kind !== "fda_label" || !evidence.accessDate.startsWith(String(currentYear))) return false;
      const labelText = Object.values(evidence.snapshot.sections).flat().join(" ");
      return (
        psychiatricRiskPattern.test(labelText) &&
        /\b(?:monitor|observe|discontinue|avoid|warn|report|counsel)\w*\b/iu.test(labelText)
      );
    });
    if (!labelSupportsDirective) staleClaims.push(excerptAround(sentence, currentDirectivePattern));
  }
  return staleClaims;
}

function findProductLabelClassScopeClaims(text: string, evidenceRegistry: Map<string, DrEvidenceItem>): string[] {
  const classWidePattern =
    /\b(?:all|every)\s+(?:FDA[- ]approved\s+|approved\s+)?[^.!?]{0,80}\b(?:class|receptor agonists?|medications?|products?|drugs?)\b/iu;

  return proseSentences(text).filter((sentence) => {
    if (!classWidePattern.test(sentence)) return false;
    const cited = extractCanonicalCitationIds(sentence)
      .map((canonicalId) => evidenceRegistry.get(canonicalId))
      .filter((evidence): evidence is DrEvidenceItem => evidence != null);
    return (
      cited.some((evidence) => evidence.kind === "fda_label") &&
      cited.every((evidence) => evidence.kind !== "paper_chunk")
    );
  });
}

export function findBracketedSectionCrossReferences(sections: WrittenSection[]): string[] {
  const normalizedTitles = sections.map((section) => normalizedSectionTitle(section.title));
  const issues: string[] = [];

  for (const section of sections) {
    for (const match of section.text.matchAll(/\[([^\]\r\n]{3,120})\]/gu)) {
      const rawLabel = match[1]?.trim();
      if (rawLabel == null || rawLabel.length === 0) continue;
      if (
        /^(?:E\d+|\d+|(?:ctx|meta|fda|db)-[A-Za-z0-9-]+|nct-NCT\d{8})$/u.test(rawLabel) ||
        /^NCT\d{8}$/u.test(rawLabel)
      ) {
        continue;
      }
      const normalizedLabel = normalizedSectionTitle(rawLabel);
      if (normalizedLabel.length < 5) continue;
      const pointsAtSection = normalizedTitles.some(
        (title) =>
          title === normalizedLabel || title.startsWith(`${normalizedLabel}:`) || title.includes(normalizedLabel),
      );
      if (pointsAtSection) issues.push(`${section.title}: [${rawLabel}]`);
    }
  }

  return [...new Set(issues)];
}

function runHardChecks(
  question: string,
  sections: WrittenSection[],
  evidenceRegistry: Map<string, DrEvidenceItem>,
  sourceActivity: SourceActivityEntry[],
): HardCheckResult {
  const issues: string[] = [];
  const stopFlags: string[] = [];

  const allText = sections.map((s) => s.text).join("\n");

  for (const section of sections) {
    if (!sectionHasSingleExpectedH2(section.text, section.title)) {
      const issue = `Section "${section.title}" must contain exactly one H2 matching its outline title`;
      issues.push(issue);
      stopFlags.push(`invalid_section_structure: ${section.title}`);
    }
  }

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

  // Check 3: an explicitly named domain source is a binary coverage obligation. A paper that
  // analyzes registry or FAERS data does not replace the current frozen authoritative snapshot.
  const requested = detectRequestedDomainEvidence(question);
  const citedKinds = citedEvidenceKinds(allText, evidenceRegistry);
  const requestedSources: Array<{
    requested: boolean;
    kind: DrEvidenceItem["kind"];
    label: string;
    repair: string;
  }> = [
    {
      requested: requested.clinicalTrials,
      kind: "clinical_trial",
      label: "ClinicalTrials.gov",
      repair:
        "Retrieve a material NCT with get_trial_details and add a registry-specific status, protocol, posted-results, or paper-registry-discrepancy sentence with its cite-ready tag. Do not attach the registry tag to a published paper outcome.",
    },
    {
      requested: requested.fdaLabel,
      kind: "fda_label",
      label: "current FDA label",
      repair:
        "Retrieve the explicitly selected SPL set with get_drug_label and cite a current label-specific indication, dosage, contraindication, warning, or regulatory-wording sentence.",
    },
    {
      requested: requested.faers,
      kind: "fda_safety",
      label: "live FAERS snapshot",
      repair:
        "Call get_drug_safety for the marketed drug and cite one descriptive current spontaneous-report snapshot sentence. Keep report counts separate from incidence, causality, ROR estimates in papers, and comparative risk.",
    },
  ];
  for (const source of requestedSources) {
    if (!source.requested || citedKinds.has(source.kind)) continue;
    stopFlags.push(`requested_domain_source_missing: ${source.kind}`);
    issues.push(
      `The user explicitly requested ${source.label}, but the report cites no ${source.kind} evidence. ${source.repair}`,
    );
  }

  // Check 3b: a database the user named must at least be queried. Whether its records belong in
  // the prose is semantic, but a source this run never contacted cannot be reported as checked.
  const queriedSources = new Set(
    sourceActivity.filter((entry) => entry.searches + entry.reads > 0).map((entry) => entry.source),
  );
  for (const canonicalId of extractCanonicalCitationIds(allText)) {
    const evidence = evidenceRegistry.get(canonicalId);
    if (evidence?.kind === "database_record") queriedSources.add(evidence.snapshot.source);
  }
  for (const source of requested.databases) {
    if (queriedSources.has(source)) continue;
    stopFlags.push(`requested_database_not_queried: ${source}`);
    issues.push(
      `The user explicitly requested ${DATABASE_SOURCE_NAMES[source]}, but this run never queried it. Call search_database with source="${source}" and get_database_record for a relevant hit, then cite the record where it bears on a claim or state what the search returned. Never describe this source as searched or checked before it has been queried.`,
    );
  }

  // Check 4: "pending/ongoing" regulator status is temporally unstable. An older paper cannot
  // establish that a review is still open today; use current primary regulator evidence or remove
  // the claim. This catches stale review-status assertions without judging the regulator's outcome.
  const staleRegulatoryClaims = findStaleRegulatoryStatusClaims(allText, evidenceRegistry);
  if (staleRegulatoryClaims.length > 0) {
    stopFlags.push(`stale_regulatory_status: ${staleRegulatoryClaims.length} claim(s)`);
    issues.push(
      `Current regulator status is asserted from non-current or non-primary evidence. Verify against a current primary regulator source, or delete the status claim: ${staleRegulatoryClaims
        .slice(0, 3)
        .map((claim) => claim.slice(0, 260))
        .join(" | ")}`,
    );
  }

  // Check 5: one product's SPL cannot prove a class-wide "all/every product" statement.
  const productLabelClassClaims = findProductLabelClassScopeClaims(allText, evidenceRegistry);
  if (productLabelClassClaims.length > 0) {
    stopFlags.push(`product_label_class_scope: ${productLabelClassClaims.length} claim(s)`);
    issues.push(
      `A single-product FDA label is cited as support for a class-wide claim. Narrow the prose to the selected product or add independent class-level evidence: ${productLabelClassClaims
        .slice(0, 3)
        .map((claim) => claim.slice(0, 260))
        .join(" | ")}`,
    );
  }

  // Bracketed prose labels such as [Introduction] look like citations after assembly but map to no
  // evidence. They also become stale when sections are renamed. Cross-section synthesis must be
  // stated directly and supported by evidence, never by a pseudo-citation to another heading.
  const bracketedSectionReferences = findBracketedSectionCrossReferences(sections);
  if (bracketedSectionReferences.length > 0) {
    stopFlags.push(`section_cross_reference_labels: ${bracketedSectionReferences.length} label(s)`);
    issues.push(
      `Bracketed section-name pseudo-citations are forbidden. Replace each with direct prose and an evidence citation where the factual claim requires one: ${bracketedSectionReferences.join(" | ")}`,
    );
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
    `A FAERS count can verify or contradict another FAERS count only when both resolve to the same canonical FAERS queryUnit above. A different drug identity, ingredient/brand scope, search term set, or report-date range is a different estimand, not contrary evidence.`,
    ``,
    ...sourceActivitySection(
      "# Source Activity Recorded by Code",
      formatRunSourceActivity(question, ctx, fullReport),
      "A source described as searched that shows no query, or described as yielding nothing while its records are cited, is a D4 factual error.",
    ),
    `# Section Role Map`,
    formatSectionRoleMap(sections),
    `The final role=discussion section is the report's only terminal synthesis, regardless of its translated or argumentative title.`,
    ``,
    `# Full Report to Review (${sections.length} sections)`,
    fullReport,
    ``,
    `# Reminder`,
    `Review this report using the 5-dimension rubric (D1-D5) in your system prompt.`,
    `Use get_corpus_overview to check library coverage. Cite specific sections and paragraphs for every issue.`,
    `Treat silent substitution of registry-only, narrative-review, or indirect evidence for an unresolved blocking primary-source gap as a CRITICAL evidence error. Do not claim a blocking gap is resolved unless cite-ready evidence for that exact source is present.`,
    `Also flag a non-blocking registry-only limitation when the report materially relies on that fallback but fails to label it or calibrate confidence. Do not demand that section-only limitations be repeated in an unrelated terminal Discussion.`,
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

const REVISION_SECTION_END = "REVISION_SECTION_END";
const MAX_REVISION_SECTIONS = 4;

export interface RevisionProseValidation {
  text: string | null;
  issue: string | null;
  completedSections: number;
  noRevisions: boolean;
}

/**
 * Validate the revision agent's atomic output before it leaves the evidence-bearing context.
 * Relevance is semantic, but the output envelope is binary: no preamble, only exact existing H2s,
 * and every returned section must be complete and explicitly terminated.
 */
export function validateRevisionProse(
  content: string,
  expectedTitles: string[],
  requireChanges: boolean,
): RevisionProseValidation {
  const trimmed = content.trim();
  if (trimmed === "NO_REVISIONS") {
    return requireChanges
      ? {
          text: null,
          issue: "NO_REVISIONS is invalid because blocking, CRITICAL, or MAJOR changes are required",
          completedSections: 0,
          noRevisions: true,
        }
      : { text: trimmed, issue: null, completedSections: 0, noRevisions: true };
  }

  const headings = extractMarkdownH2s(trimmed);
  if (headings.length === 0) {
    return {
      text: null,
      issue: `contains no complete revised section and is not exactly NO_REVISIONS`,
      completedSections: 0,
      noRevisions: false,
    };
  }
  if (trimmed.slice(0, headings[0]!.start).trim().length > 0) {
    return {
      text: null,
      issue: "contains a preamble before the first revised section",
      completedSections: 0,
      noRevisions: false,
    };
  }
  const maxSections = Math.min(expectedTitles.length, MAX_REVISION_SECTIONS);
  if (headings.length > maxSections) {
    return {
      text: null,
      issue: `contains ${headings.length} revised sections; the bounded pass allows at most ${maxSections}`,
      completedSections: 0,
      noRevisions: false,
    };
  }

  const expected = new Set(expectedTitles);
  const seen = new Set<string>();
  for (let index = 0; index < headings.length; index++) {
    const heading = headings[index]!;
    const title = canonicalAtxH2Title(trimmed, heading.start, heading.end);
    if (heading.style !== "atx" || title == null || !expected.has(title)) {
      return {
        text: null,
        issue: `H2 heading ${title == null ? "is not canonical" : `does not exactly match an original title: "${title}"`}`,
        completedSections: index,
        noRevisions: false,
      };
    }
    if (seen.has(title)) {
      return {
        text: null,
        issue: `returns the original section "${title}" more than once`,
        completedSections: index,
        noRevisions: false,
      };
    }
    seen.add(title);

    const end = index + 1 < headings.length ? headings[index + 1]!.start : trimmed.length;
    const segment = trimmed.slice(heading.start, end).trim();
    const markers = [...segment.matchAll(new RegExp(`^${REVISION_SECTION_END}[ \\t]*\\r?$`, "gmu"))];
    if (markers.length !== 1) {
      return {
        text: null,
        issue: `section "${title}" contains ${markers.length} ${REVISION_SECTION_END} markers; exactly one is required`,
        completedSections: index,
        noRevisions: false,
      };
    }
    const marker = markers[0]!;
    const markerEnd = (marker.index ?? 0) + marker[0].length;
    if (segment.slice(markerEnd).trim().length > 0) {
      return {
        text: null,
        issue: `section "${title}" contains text after ${REVISION_SECTION_END}`,
        completedSections: index,
        noRevisions: false,
      };
    }
    const sectionText = segment.slice(0, marker.index).trim();
    if (!/\[E\d+\]/u.test(sectionText)) {
      return {
        text: null,
        issue: `section "${title}" contains no cite-ready [E#] evidence tag`,
        completedSections: index,
        noRevisions: false,
      };
    }
    if (!sectionProseIsComplete(sectionText)) {
      return {
        text: null,
        issue: `section "${title}" is too short or does not end with a complete sentence`,
        completedSections: index,
        noRevisions: false,
      };
    }
  }

  return { text: trimmed, issue: null, completedSections: headings.length, noRevisions: false };
}

function revisionHeadingTitles(sections: WrittenSection[]): string[] {
  return sections.map((section) => {
    const headings = extractMarkdownH2s(section.text);
    if (headings.length !== 1) return section.title;
    return canonicalAtxH2Title(section.text, headings[0]!.start, headings[0]!.end) ?? section.title;
  });
}

export function stripKnownRevisionTransportResidue(content: string, expectedTitles: string[]): string {
  const headings = extractMarkdownH2s(content);
  const firstExactHeading = headings.find((heading) => {
    const title = canonicalAtxH2Title(content, heading.start, heading.end);
    return title != null && expectedTitles.includes(title);
  });
  if (firstExactHeading == null) return content;
  const prefix = content.slice(0, firstExactHeading.start).trim();
  // DeepSeek can serialize the closing DSML transport token into the next no-tools turn.
  // Strip only that known bounded residue before an exact original heading. Arbitrary prose
  // preambles remain invalid.
  return prefix.startsWith("</｜｜DSML｜｜tool_calls>") && prefix.length <= 500
    ? content.slice(firstExactHeading.start)
    : content;
}

/** Scan newest-first and accept only an assistant message that satisfies the complete contract. */
function extractValidatedRevisionFromMessages(
  messages: Array<{ role: string; content: unknown; toolCalls?: unknown }>,
  expectedTitles: string[],
  requireChanges: boolean,
): RevisionProseValidation {
  let lastIssue = "revision produced no prose response";
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== "assistant" || typeof message.content !== "string" || message.toolCalls != null) continue;
    const content = stripKnownRevisionTransportResidue(message.content, expectedTitles);
    const validation = validateRevisionProse(content, expectedTitles, requireChanges);
    if (validation.issue == null) return validation;
    if (lastIssue === "revision produced no prose response") lastIssue = validation.issue;
  }
  return { text: null, issue: lastIssue, completedSections: 0, noRevisions: false };
}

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
  requireChanges: boolean,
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
  const expectedTitles = revisionHeadingTitles(sections);

  const userMessage = [
    `# Task: Revise Report Based on Reviewer Feedback`,
    ``,
    `## Research Question`,
    question,
    ``,
    `## Full Report Draft`,
    fullDraft,
    ``,
    `## Section Role Map`,
    formatSectionRoleMap(sections),
    `The final role=discussion section is the only terminal synthesis. Preserve that role under its existing heading; do not create a separate Conclusion.`,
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
    `## Frozen Evidence Unit Map`,
    formatEvidenceUnitMap(evidenceRegistry),
    `For FAERS, compare counts only within the same canonical queryUnit. If reviewer feedback used a different queryUnit, the allegation is scope-mismatched and does not authorize replacing the cited snapshot.`,
    ``,
    ...sourceActivitySection(
      "## Source Activity Recorded by Code",
      formatRunSourceActivity(question, ctx, sections.map((s) => s.text).join("\n\n")),
      "A source you query during this revision is recorded for the final abstract.",
    ),
    `## Instructions`,
    `1. Read the reviewer feedback and code-level findings carefully. Fix every CRITICAL, MAJOR, and invalid-citation issue.`,
    `- Priority order is strict: code-level blocking findings first, then CRITICAL findings, then MAJOR findings. Ignore every MINOR finding in this pass, even if it looks easy.`,
    `- Return at most ${MAX_REVISION_SECTIONS} changed sections. Choose the smallest set that resolves the blocking, CRITICAL, and MAJOR findings.`,
    `2. Use search_library / read_paper for paper claims, get_trial_details for registry claims, get_drug_label for FDA-label claims, and get_drug_safety for FAERS signal claims when the reviewer flags wrong citations or fabricated claims.`,
    `3. Output ONLY the sections that you actually changed. Omit unchanged sections; the code will preserve them verbatim.`,
    requireChanges
      ? `- At least one complete revised section is mandatory because blocking, CRITICAL, or MAJOR findings exist. NO_REVISIONS is forbidden.`
      : `- If verification shows that no CRITICAL, MAJOR, or blocking change is needed, output exactly NO_REVISIONS.`,
    `- Preserve every unresolved source disclosure and confidence downgrade; blocking gaps cannot be substituted, and non-blocking registry-only fallbacks must remain explicitly labeled`,
    `- Integrate limitations into the affected analytical prose and consolidate related items into one concise paragraph per required high-salience section. Never output Source limitation/Evidence limitations headings, bold labels, bullet inventories, or one template paragraph per claim`,
    `- A claim without a structured target is an evidence/design/mechanistic gap, not a missing source. State the absent evidence directly and never say that this claim itself was "not directly verified"`,
    `- Remove any source-unavailable statement identified as stale by the code-level findings; cite-ready evidence in the shared registry supersedes an older ledger entry`,
    `- For exact trial estimands, confidence intervals, subgroup results, or adverse-event percentages, never cite an observational cohort or review as though it were the trial report. If the primary report is unavailable, cite the frozen registry only for posted results and say the primary report was not directly verified`,
    `- FDA SPL labeling may support current labeled use, dosing, contraindications, warnings, and regulatory wording. Say individually FDA-approved only when the application context supports it; OTC monograph or unclassified SPL records are not product-specific approval evidence. A label is not an independent replication of the trials summarized in it`,
    `- FAERS report counts support only a spontaneous-report signal statement. Never rewrite them as incidence, prevalence, absolute/relative risk, causality, comparative safety, or evidence that an unreported risk is absent`,
    `- A FAERS verification/correction must resolve to the same canonical queryUnit as the cited claim. A different drug identity, ingredient/brand scope, search term set, or report-date range is not a correction. Keep the original snapshot unless the prose explicitly changes the estimand and cites the newly returned snapshot`,
    `- Keep each citation tag attached to the exact sentence it supports. Primary-outcome numbers require the primary-paper tag in the same sentence. Registry tags may support only registry status, protocol, dates, eligibility, or explicitly labeled posted-only fallback results`,
    `- Do not move, merge, or reuse a citation tag across sentences with different source roles during revision`,
    `- When the reviewer flags cross-section redundancy, delete repeated data blocks and recap paragraphs. Keep each complete endpoint tuple in its best-fitting detailed owner. Reframe or narrow the non-owner under its existing heading; the terminal Discussion may use a qualitative callback or minimum field for a new inference but must not replay the evidence map`,
    `- For an OUTLINE-LEVEL CONFLICT, revise only the named affected sections so their argumentative jobs become distinct. Do not invent a new heading, extra Conclusion, or whole-report structure`,
    `- If a reviewer allegation is false after source verification, do not rewrite that section merely to satisfy the allegation`,
    `- Preserve only the short [E#] citation tags shown in this draft or returned by evidence tools; never type any canonical ctx-/meta-/nct-/fda- ID yourself`,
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
    preSummaryValidator: (text) => validateRevisionProse(text, expectedTitles, requireChanges).issue,
    summaryPrompt: false,
  });

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: revisionCtx.agentId, stats: result.stats });

  const validated = extractValidatedRevisionFromMessages(result.messages, expectedTitles, requireChanges);
  if (validated.issue != null || validated.text == null) {
    throw new WriterCitationInvariantError(`Revision failed its atomic output contract: ${validated.issue}`);
  }
  if (validated.noRevisions) {
    log.info({ module: "Writer" }, `Revision verified that no targeted section change is required`);
    return sections;
  }
  const revisedText = validated.text;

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

  const invalidReturned = revisedParsed.filter(
    (section) =>
      !section.terminalMarker ||
      section.citationError != null ||
      !sectionProseIsComplete(section.text) ||
      !expectedTitles.includes(section.title),
  );
  if (invalidReturned.length > 0) {
    throw new WriterCitationInvariantError(
      `Revision returned invalid section(s): ${invalidReturned
        .map((section) => `${section.title} (${section.citationError ?? "invalid completion envelope"})`)
        .join("; ")}`,
    );
  }

  // Per-section matching: apply only complete returned sections. Unreturned sections are unchanged.
  const revisedByTitle = new Map(revisedParsed.map((s) => [normalizedSectionTitle(s.title), s]));
  let matched = 0;
  const merged = sections.map((orig, index) => {
    const key = normalizedSectionTitle(orig.title);
    const exact = revisedByTitle.get(key);
    if (exact != null) {
      revisedByTitle.delete(key);
      if (!sectionHasSingleExpectedH2(exact.text, orig.title)) {
        throw new WriterCitationInvariantError(`Revised section "${exact.title}" no longer matches its outline title`);
      }
      matched++;
      return { ...orig, text: normalizeSectionHeading(exact.text, index, orig.title) };
    }
    return { ...orig, text: normalizeSectionHeading(orig.text, index, orig.title) };
  });

  if (revisedByTitle.size > 0 || (requireChanges && matched === 0)) {
    throw new WriterCitationInvariantError(
      `Revision applied ${matched} complete section(s), but ${revisedByTitle.size} returned section(s) did not map to the draft`,
    );
  }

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

function evidenceSourceKey(
  canonicalId: string,
  evidence: DrEvidenceItem,
  paperSourceKeyByCanonicalId: Map<string, string>,
): string | undefined {
  switch (evidence.kind) {
    case "database_record":
      return evidence.canonicalId;
    case "paper_chunk":
      return paperSourceKeyByCanonicalId.get(canonicalId);
    case "clinical_trial":
      return `clinical_trial:${evidence.nctId}`;
    case "fda_label":
      return `fda_label:${evidence.setId.toLowerCase()}`;
    case "fda_safety":
      return `fda_safety:${evidence.canonicalId}`;
  }
}

function formatDomainReference(refNum: number, evidence: Exclude<DrEvidenceItem, { kind: "paper_chunk" }>): string {
  switch (evidence.kind) {
    case "database_record": {
      const version = evidence.snapshot.version != null ? ` Version ${evidence.snapshot.version}.` : "";
      return `[${refNum}] ${DATABASE_SOURCE_NAMES[evidence.snapshot.source]}. "${formatReferenceTitle(evidence.snapshot.title)}" [${evidence.snapshot.id}](${evidence.url}).${version} Accessed ${evidence.accessDate}.`;
    }
    case "clinical_trial": {
      const trialMeta = [evidence.snapshot.phase, evidence.snapshot.status].filter(
        (value): value is string => value != null,
      );
      const metaText = trialMeta.length > 0 ? ` ${trialMeta.join("; ")}.` : "";
      const resultsText = evidence.snapshot.hasResults ? " Results posted." : " No posted results.";
      return `[${refNum}] ClinicalTrials.gov. "${formatReferenceTitle(evidence.snapshot.title)}" [${evidence.nctId}](${evidence.url}).${metaText}${resultsText} Accessed ${evidence.accessDate}.`;
    }
    case "fda_label": {
      const name =
        evidence.snapshot.brandNames[0] ??
        evidence.snapshot.genericNames[0] ??
        evidence.snapshot.substanceNames[0] ??
        "Drug label";
      const application =
        evidence.snapshot.applicationNumbers.length > 0
          ? ` Application ${evidence.snapshot.applicationNumbers.join(", ")}.`
          : "";
      const effective = evidence.snapshot.effectiveTime != null ? ` Effective ${evidence.snapshot.effectiveTime}.` : "";
      const version = evidence.snapshot.version != null ? ` Version ${evidence.snapshot.version}.` : "";
      const isOtc = evidence.snapshot.productTypes.some((type) => /\bOTC\b/iu.test(type));
      const labelTitle = isOtc ? `${name} Drug Facts label` : `${name} Structured Product Label`;
      return `[${refNum}] U.S. Food and Drug Administration labeling record. "${formatReferenceTitle(labelTitle)}" [SPL set ${evidence.setId}](${evidence.url}).${application}${effective}${version} Accessed ${evidence.accessDate}.`;
    }
    case "fda_safety": {
      const name = evidence.snapshot.identity.matchedConcept.name;
      const query = evidence.snapshot.query;
      const searchTerms = query.searchTerms.map((term) => `"${term}"`).join(" OR ");
      const reportStart = query.startDate ?? "earliest available";
      const reportEnd = query.endDate ?? "latest available";
      const scope = ` Query scope: ${evidence.snapshot.identity.queryScope}; ${query.searchField} exact ${searchTerms}; report dates ${reportStart} to ${reportEnd}.`;
      const updated =
        evidence.snapshot.datasetLastUpdated != null
          ? ` Dataset last updated ${evidence.snapshot.datasetLastUpdated}.`
          : "";
      return `[${refNum}] openFDA FAERS. "${formatReferenceTitle(`Spontaneous adverse-event report summary for ${name}`)}" [Reproducible query](${evidence.url}).${scope}${updated} Accessed ${evidence.accessDate}.`;
    }
  }
}

export function assembleReport(
  abstract: string,
  sections: WrittenSection[],
  evidenceRegistry: Map<string, DrEvidenceItem>,
): AssemblyResult {
  const invalidSection = sections.find((section) => !sectionHasSingleExpectedH2(section.text, section.title));
  if (invalidSection != null) {
    throw new Error(
      `Report assembly refused section "${invalidSection.title}": expected exactly one H2 matching the outline title`,
    );
  }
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
    const sourceKey = evidenceSourceKey(canonicalId, evidence, paperSourceKeyByCanonicalId);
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
      return formatDomainReference(ref.num, e);
    })
    .join("\n");

  const parts = [
    `## Abstract\n\n${remappedAbstract}`,
    ...remappedSections.map((s) => s.text),
    references.length > 0 ? `## References\n\n${references}` : "",
  ].filter(Boolean);

  const assembledRefs: DrReportReference[] = refList.map((ref): DrReportReference => {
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
    switch (evidence.kind) {
      case "database_record":
        return { ...evidence, refNum: ref.num };
      case "clinical_trial":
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
      case "fda_label":
        return {
          kind: "fda_label",
          refNum: ref.num,
          canonicalId: ref.canonicalId,
          setId: evidence.setId,
          brandNames: [...evidence.snapshot.brandNames],
          genericNames: [...evidence.snapshot.genericNames],
          applicationNumbers: [...evidence.snapshot.applicationNumbers],
          productTypes: [...evidence.snapshot.productTypes],
          effectiveTime: evidence.snapshot.effectiveTime,
          version: evidence.snapshot.version,
          accessDate: evidence.accessDate,
          url: evidence.url,
          sourceUrl: evidence.sourceUrl,
          identity: evidence.identity,
          snapshot: evidence.snapshot,
        };
      case "fda_safety":
        return {
          kind: "fda_safety",
          refNum: ref.num,
          canonicalId: ref.canonicalId,
          drugName: evidence.snapshot.identity.matchedConcept.name,
          totalReportCount: evidence.snapshot.totalReportCount,
          seriousReportCount: evidence.snapshot.seriousReportCount,
          deathReportCount: evidence.snapshot.deathReportCount,
          datasetLastUpdated: evidence.snapshot.datasetLastUpdated,
          accessDate: evidence.accessDate,
          url: evidence.url,
          snapshot: evidence.snapshot,
        };
    }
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
  /** Distinct explicitly selected FDA SPL sets cited. */
  citedFdaLabels: number;
  /** Distinct frozen FAERS aggregate query snapshots cited. */
  citedFdaSafetySnapshots: number;
  citedDatabaseRecords: number;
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
  const citedFdaLabels = references.filter((reference) => reference.kind === "fda_label").length;
  const citedFdaSafetySnapshots = references.filter((reference) => reference.kind === "fda_safety").length;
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
    citedFdaLabels,
    citedFdaSafetySnapshots,
    citedDatabaseRecords: references.filter((reference) => reference.kind === "database_record").length,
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
