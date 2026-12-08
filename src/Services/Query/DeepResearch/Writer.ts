/* eslint-disable @typescript-eslint/no-non-null-assertion */
import { setTimeout as delay } from "node:timers/promises";
import type { RetrieveResult } from "@/Types/Library";
import { type ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { withoutRawRecord } from "@/Lib/Report/DomainReference";
import type {
  DeepResearchConfig,
  DrEvidenceItem,
  DrReportReference,
  PersistedWriterOutline,
  WriterHandoff,
} from "@/Types/DeepResearch";
import type { WriterProgressCheckpoint, SectionEvidenceCoverage, WriterDraftSection } from "@/Types/DrCheckpoints";
import type { RevisionDisposition } from "@/Types/DrTools";
import type { LlmProvider } from "@/Types/Settings";
import { pairStraightQuotes } from "@/Lib/Report/CjkTypography";
import { hasUnavailableHandoffItems } from "@/Lib/Report/WriterHandoff";
import { deferredIssues, formatRegeneratedSectionIssues, revisionIssues } from "./ReviewIssues";
import { extractCanonicalCitationIds } from "@/Lib/Report/CitationRepair";
import { batchGetPaperSummaries } from "@/Services/Library/PaperRepository";
import { log } from "@/Lib/Logger";
import { paperIdentityGroups } from "@/Lib/Evidence/EvidenceIdentity";
import { domainSourcesInPlay } from "./SourceActivity";
import { reconcileSourceClaims } from "@/Lib/Report/SourceClaims";
import type { WrittenSection } from "@/Lib/Report/SectionProse";
import { generateOutline } from "@/Services/Query/DeepResearch/WriterOutline";
import { writeSectionWithAgentLoop } from "@/Services/Query/DeepResearch/WriterSections";
import { prefetchOutlineInventories } from "@/Services/Query/DeepResearch/SectionInventory";
import { searchedLibraries } from "@/Services/Query/DeepResearch/PaperTools";
import { generateAndInsertCalloutBoxes } from "@/Services/Query/DeepResearch/WriterBoxes";
import { evidenceRegistryToChunks, assembleReport, auditEvidenceCoverage } from "@/Lib/Report/Assembly";
import { generateAbstract, generateAvailabilitySection } from "@/Services/Query/DeepResearch/WriterAbstract";
import { formatRunSourceActivity } from "@/Services/Query/DeepResearch/WriterMaterials";
import { runHardChecks } from "@/Services/Query/DeepResearch/WriterHardChecks";
import { runReviewer, runTargetedRevision, REVISION_MAX_PASSES } from "@/Services/Query/DeepResearch/WriterReview";
import { storeRunEvidence } from "@/Services/Query/DeepResearch/RunEvidenceRepository";

export interface WriterResult {
  text: string;
  references: DrReportReference[];
}

export interface WriterResumeState {
  outline: PersistedWriterOutline;
  sections: WriterDraftSection[];
  abstract?: string;
  progress?: WriterProgressCheckpoint;
}

/**
 * Writer agent: multi-phase pipeline.
 *
 * Phase 1:   Hybrid outline loop (prefetched catalog + abstracts + optional 0-4 tool steps)
 * Phase 2:   Sequential chapters (flat or lead + staggered concurrent subsections) with inline handoffs
 * Phase 3:   Post-body reader callout box insertion (0-3 boxes, before review)
 * Phase 4:   Code-level hard checks (heading hierarchy, hallucination detection, source invariants)
 * Phase 5:   Independent Reviewer (5-dimension rubric, structured feedback)
 * Phase 6:   Targeted revision (only flagged sections/paragraphs) + parallel Abstract & conditional Availability
 * Phase 7:   Assembly ([ctx-xxx] → [N], table/figure/box renumbering, References) + audit
 */
export async function runWriter(
  question: string,
  handoff: WriterHandoff,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  signal?: AbortSignal,
  resumeState?: WriterResumeState,
  /** Called after each completed writing/review/revision/finalization operation. */
  onCheckpoint?: (draft: {
    outline: PersistedWriterOutline;
    sections: WriterDraftSection[];
    paperEvidence: RetrieveResult[];
    progress: WriterProgressCheckpoint;
  }) => void,
): Promise<WriterResult> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  const emitWithStored = (eventType: "dr_writing_facts", data: unknown, stored: unknown): void => {
    if (ctx.emitDrEvent != null) ctx.emitDrEvent(eventType, data, stored);
    else void ctx.write(eventType, data);
  };
  const progress: WriterProgressCheckpoint = structuredClone(resumeState?.progress ?? {});
  if (progress.reviewFeedback == null) emit("dr_progress", { phase: "writing" });

  const evidenceRegistry = ctx.evidenceRegistry ?? new Map<string, DrEvidenceItem>();
  ctx.evidenceRegistry = evidenceRegistry;
  // Fixed for the whole writing phase so every section, the reviewer and the revision share one rule set.
  const domainSources = domainSourcesInPlay(question, evidenceRegistry);
  // Chinese prose takes paired “” quotes. Straight quotes are converted in code, never reworded.
  const typeset = (text: string): string => (/[\u3400-\u9fff]/u.test(question) ? pairStraightQuotes(text) : text);
  let sourceReconciliation = reconcileSourceClaims(handoff, evidenceRegistry);
  let activeHandoff = sourceReconciliation.handoff;
  const writtenSections: WrittenSection[] = [];
  // Section writers record the sources they could not read here; the availability section lists them.
  const sectionHandoffNotes: string[] = [...(progress.sectionHandoffNotes ?? [])];
  let outline: PersistedWriterOutline;
  if (resumeState == null) {
    // ── Phase 1: Hybrid outline generation ──
    emit("dr_progress", { phase: "writing_outline" });
    outline = await generateOutline(question, activeHandoff, config, ctx, domainSources, signal);
    emit("dr_writing_outline", {
      thesis: outline.thesis,
      axis: outline.axis,
      orderRationale: outline.orderRationale,
      sections: outline.sections,
    });
    log.info({ module: "Writer" }, `Phase 1: outline with ${outline.sections.length} sections`);
  } else {
    outline = resumeState.outline;
    if (resumeState.sections.length > outline.sections.length) {
      throw new Error(
        `Writer resume contains ${resumeState.sections.length} sections for a ${outline.sections.length}-section outline`,
      );
    }
    for (let index = 0; index < resumeState.sections.length; index++) {
      const restored = resumeState.sections[index]!;
      const planned = outline.sections[index]!;
      const plannedRole = "role" in planned ? planned.role : undefined;
      if (
        restored.title !== planned.title ||
        (restored.role != null && plannedRole != null && restored.role !== plannedRole)
      ) {
        throw new Error(`Writer resume section ${index + 1} does not match the persisted outline`);
      }
    }
    writtenSections.push(...resumeState.sections);
    if (progress.reviewFeedback == null)
      emit("dr_progress", {
        phase: "writing_sections_restored",
        sectionCount: resumeState.sections.length,
        totalSectionCount: outline.sections.length,
      });
    log.info(
      { module: "Writer" },
      `Restored ${resumeState.sections.length}/${outline.sections.length} canonical sections`,
    );
  }

  /** The evidence a section's text cites, stored in the run's evidence store: the section event names it by id. */
  const storeCitedEvidence = (text: string): string[] => {
    const cited = [...new Set(extractCanonicalCitationIds(text))]
      .map((canonicalId) => evidenceRegistry.get(canonicalId))
      .filter((item): item is DrEvidenceItem => item != null);
    if (ctx.emitDrEvent != null) storeRunEvidence(ctx.queryId, cited);
    return cited.map((item) => item.canonicalId);
  };

  const saveCheckpoint = (sections: WrittenSection[] = writtenSections): void => {
    onCheckpoint?.({
      outline,
      sections: sections.map((section) => ({ ...section })),
      // Review tools may find evidence not yet cited by the body; keep it for the pending revision.
      paperEvidence: [...evidenceRegistry.values()].flatMap((item) =>
        item.kind === "paper_chunk" ? [item.result] : [],
      ),
      progress: { ...progress, sectionHandoffNotes: [...sectionHandoffNotes] },
    });
  };
  saveCheckpoint();

  if (writtenSections.length < outline.sections.length) {
    // ── Phase 2: Sequential section writing (independent agent loop per section) ──
    emit("dr_progress", { phase: "writing_sections" });
    const sections = outline.sections;
    const inventoryPrefetch = prefetchOutlineInventories(
      outline,
      searchedLibraries(ctx),
      writtenSections.length,
      signal,
    );
    let prevSectionHandoff = progress.previousSectionHandoff ?? "";

    for (let i = writtenSections.length; i < sections.length; i++) {
      const section = sections[i]!;
      const hasSubsections = (section.subsections?.length ?? 0) > 0;
      if (!hasSubsections) {
        emit("dr_writing_section", { sectionIndex: i, title: section.title, status: "writing" });
      }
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
          domainSources,
          signal,
          prevSectionHandoff,
          inventoryPrefetch,
        );
        sourceReconciliation = reconcileSourceClaims(handoff, evidenceRegistry);
        activeHandoff = sourceReconciliation.handoff;
        return result;
      };

      const saveCompletedSection = (result: {
        text: string;
        handoffNote: string;
        readerHandoff: string;
        evidenceCoverage: SectionEvidenceCoverage;
      }) => {
        const legacyRole = "role" in section ? section.role : undefined;
        writtenSections.push({
          title: section.title,
          text: result.text,
          ...(legacyRole != null ? { role: legacyRole } : {}),
          evidenceCoverage: result.evidenceCoverage,
        });
        prevSectionHandoff = result.handoffNote;
        progress.previousSectionHandoff = result.handoffNote;
        if (result.handoffNote.length > 0) sectionHandoffNotes.push(`### ${section.title}\n${result.handoffNote}`);
        emit("dr_writing_section", {
          sectionIndex: i,
          title: section.title,
          status: "done",
          ...(legacyRole != null ? { role: legacyRole } : {}),
          ...(hasSubsections ? { assembled: true } : {}),
          text: result.text,
          evidenceIds: storeCitedEvidence(result.text),
          handoff: result.readerHandoff,
        });
        saveCheckpoint();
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
          await delay(5000, undefined, { signal });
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
  for (const section of writtenSections) section.text = typeset(section.text);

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

  // ── Phase 3: Post-body callout box insertion (0-3 boxes, before review) ──
  if (progress.boxesInserted !== true && progress.reviewFeedback == null) {
    emit("dr_progress", { phase: "writing_boxes" });
    const boxOutcome = await generateAndInsertCalloutBoxes(question, writtenSections, evidenceRegistry, config, signal);
    if (boxOutcome.insertedCount > 0) {
      boxOutcome.sections.forEach((updated, index) => {
        if (writtenSections[index] != null) writtenSections[index]!.text = typeset(updated.text);
      });
    }
    progress.boxesInserted = true;
    saveCheckpoint();
    emit("dr_progress", { phase: "writing_boxes_done", insertedCount: boxOutcome.insertedCount });
    log.info({ module: "Writer" }, `Phase 3: callout box pass complete (${boxOutcome.insertedCount} inserted)`);
  }

  // ── Phase 4: Code-level hard checks ──
  const checkHardInvariants = (target: WrittenSection[]) =>
    runHardChecks(question, target, evidenceRegistry, ctx.domainEvidenceStore.activity.list(), outline.sections);
  const hardCheckResults = checkHardInvariants(writtenSections);
  if (hardCheckResults.issues.length > 0) {
    log.warn(
      { module: "Writer" },
      `Hard checks found ${hardCheckResults.issues.length} issues: ${hardCheckResults.issues.join("; ")}`,
    );
  }

  // ── Phase 5: Independent Reviewer ──
  let reviewFeedback = progress.reviewFeedback;
  if (reviewFeedback == null) {
    emit("dr_progress", { phase: "reviewing" });
    emit("dr_review_start", { phase: "review" });
    log.info({ module: "Writer" }, "Phase 5: independent review...");
    reviewFeedback = await runReviewer(
      question,
      writtenSections,
      activeHandoff,
      sourceReconciliation.resolvedClaims,
      config,
      ctx,
      drConfig,
      domainSources,
      signal,
      outline,
    );
    progress.reviewFeedback = reviewFeedback;
    saveCheckpoint();
    emit("dr_review_feedback", {
      scores: reviewFeedback.scores,
      criticalCount: reviewFeedback.criticalCount,
      issues: reviewFeedback.issues,
    });
    log.info(
      { module: "Writer" },
      `Phase 5: review done — D1=${reviewFeedback.scores.D1} D2=${reviewFeedback.scores.D2} D3=${reviewFeedback.scores.D3} D4=${reviewFeedback.scores.D4} D5=${reviewFeedback.scores.D5}, ${reviewFeedback.criticalCount} critical`,
    );
  }

  // ── Phase 6: Targeted Revision ──
  let revisedSections = writtenSections;
  sourceReconciliation = reconcileSourceClaims(handoff, evidenceRegistry);
  activeHandoff = sourceReconciliation.handoff;
  // Scores summarize the review; only required issues and code-level findings reach the revision.
  const requiredIssues = revisionIssues(reviewFeedback.issues);
  const runRevisionPass = (
    target: WrittenSection[],
    issues: typeof requiredIssues,
    codeFindings: string[],
    settledDispositions?: RevisionDisposition[],
  ) =>
    runTargetedRevision(
      question,
      target,
      issues,
      codeFindings,
      activeHandoff,
      config,
      ctx,
      drConfig,
      domainSources,
      signal,
      outline,
      settledDispositions,
    );
  if (
    progress.revisionComplete !== true &&
    (progress.revisionState != null || requiredIssues.length > 0 || hardCheckResults.issues.length > 0)
  ) {
    emit("dr_progress", { phase: "revising" });
    emit("dr_revision_start", { phase: "revision" });
    log.info({ module: "Writer" }, `Phase 6: revising based on reviewer feedback...`);
    if (progress.revisionState == null) {
      const firstPass = await runRevisionPass(writtenSections, requiredIssues, hardCheckResults.issues);
      revisedSections = firstPass.sections;
      progress.revisionState = {
        nextPass: 2,
        pendingIssues: deferredIssues(requiredIssues, firstPass.dispositions, firstPass.changedTitles),
        dispositions: firstPass.dispositions,
      };
      saveCheckpoint(revisedSections);
    }
    // Each issue's latest disposition: a later pass decides again on the issues it was given.
    const dispositions = new Map(
      progress.revisionState.dispositions.map((disposition) => [disposition.issueId, disposition]),
    );
    // Accepted issues whose section a pass did not return continue into subsequent passes until none remain.
    let deferred = progress.revisionState.pendingIssues;
    for (let pass = progress.revisionState.nextPass; deferred.length > 0 && pass <= REVISION_MAX_PASSES; pass++) {
      log.info(
        { module: "Writer" },
        `Phase 6: revision pass ${pass} for ${deferred.length} deferred accepted issue(s)`,
      );
      const settledForDeferred = deferred
        .map((issue) => dispositions.get(issue.id))
        .filter((disposition): disposition is RevisionDisposition => disposition != null);
      const outcome = await runRevisionPass(revisedSections, deferred, [], settledForDeferred);
      revisedSections = outcome.sections;
      for (const disposition of outcome.dispositions) dispositions.set(disposition.issueId, disposition);
      deferred = deferredIssues(deferred, outcome.dispositions, outcome.changedTitles);
      progress.revisionState = {
        nextPass: pass + 1,
        pendingIssues: deferred,
        dispositions: [...dispositions.values()],
      };
      saveCheckpoint(revisedSections);
    }
    // How each required issue ended: the report shows a reviewer's finding only beside its outcome.
    // Deferred issues were accepted but left unedited when the pass budget ran out.
    emit("dr_revision_done", {
      round: 1,
      dispositions: [...dispositions.values()],
      deferredIssueIds: deferred.map((issue) => issue.id),
    });
    log.info({ module: "Writer" }, `Phase 6: revision done`);

    // Round 2: re-check stop flags after revision
    if (hardCheckResults.stopFlags.length > 0) {
      const round2Checks = checkHardInvariants(revisedSections);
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

  const extractFatalFinalFlags = (flags: readonly string[]): string[] =>
    flags.filter(
      (flag) =>
        flag.startsWith("hallucinated_citations:") ||
        flag.startsWith("invalid_section_structure:") ||
        flag.startsWith("requested_domain_source_missing:") ||
        flag.startsWith("section_cross_reference_labels:"),
    );

  revisedSections = revisedSections.map((section) => ({ ...section, text: typeset(section.text) }));
  let finalChecks = checkHardInvariants(revisedSections);
  let fatalFinalFlags = extractFatalFinalFlags(finalChecks.stopFlags);
  if (fatalFinalFlags.length > 0) {
    log.warn(
      { module: "Writer" },
      `Final hard checks found ${fatalFinalFlags.length} fatal invariant(s) (${fatalFinalFlags.join("; ")}); running targeted repair pass`,
    );
    const repairOutcome = await runRevisionPass(revisedSections, [], finalChecks.issues);
    revisedSections = repairOutcome.sections.map((section) => ({ ...section, text: typeset(section.text) }));
    finalChecks = checkHardInvariants(revisedSections);
    fatalFinalFlags = extractFatalFinalFlags(finalChecks.stopFlags);
  }
  if (fatalFinalFlags.length > 0) {
    // Later passes carry no code-level issues, so a resume that kept the pass state would restore
    // these sections and fail the same way. Drop it: the resume's first pass then revises the kept
    // sections with these findings, as a resume did before revision passes were checkpointed.
    if (progress.revisionState != null) {
      progress.revisionState = undefined;
      saveCheckpoint(revisedSections);
    }
    throw new Error(`Writer could not resolve evidence invariants: ${fatalFinalFlags.join("; ")}`);
  }
  if (progress.revisionComplete !== true) {
    progress.revisionComplete = true;

    // Persist one self-contained canonical post-revision checkpoint. Earlier section events describe
    // the draft as it existed before independent review; resume tooling must not replay those stale
    // versions or reconstruct canonical citations from the assembled numbered report.
    emit(
      "dr_writing_outline",
      "thesis" in outline
        ? {
            thesis: outline.thesis,
            axis: outline.axis,
            orderRationale: outline.orderRationale,
            sections: outline.sections,
            final: true,
          }
        : { sections: outline.sections, final: true },
    );
    revisedSections.forEach((section, sectionIndex) => {
      emit("dr_writing_section", {
        sectionIndex,
        title: section.title,
        status: "done",
        ...(section.role != null ? { role: section.role } : {}),
        text: section.text,
        evidenceIds: storeCitedEvidence(section.text),
        final: true,
      });
    });
    saveCheckpoint(revisedSections);
  }

  // Phase 6b: parallel final Abstract + conditional Availability (only when unresolved gaps or domain sources apply).
  const needsAvailability =
    (activeHandoff.unresolvedSourceClaims?.length ?? 0) > 0 ||
    hasUnavailableHandoffItems(sectionHandoffNotes) ||
    domainSources.any ||
    ctx.domainEvidenceStore.activity.list().some((entry) => entry.searches + entry.reads > 0);
  const readerSourceActivity = formatRunSourceActivity(question, ctx, revisedSections.map((s) => s.text).join("\n"), {
    audience: "reader",
  });
  if (progress.finalAbstract == null || (needsAvailability && progress.availability == null)) {
    emit("dr_progress", { phase: "writing_abstract" });
    log.info(
      { module: "Writer" },
      `Phase 6b: generating final abstract${needsAvailability ? " and availability section in parallel" : ""}...`,
    );
  }
  const [generatedAbstract, generatedAvailability] = await Promise.all([
    progress.finalAbstract != null
      ? Promise.resolve(progress.finalAbstract)
      : generateAbstract(
          question,
          revisedSections,
          activeHandoff,
          evidenceRegistry,
          readerSourceActivity,
          config,
          signal,
          formatRegeneratedSectionIssues(reviewFeedback.issues, "abstract"),
          domainSources,
        ),
    progress.availability != null
      ? Promise.resolve(progress.availability)
      : needsAvailability
        ? generateAvailabilitySection(
            question,
            revisedSections,
            activeHandoff,
            sectionHandoffNotes,
            evidenceRegistry,
            readerSourceActivity,
            config,
            signal,
            formatRegeneratedSectionIssues(reviewFeedback.issues, "availability"),
          )
        : Promise.resolve(null),
  ]);
  const abstract = typeset(generatedAbstract);
  const availability =
    generatedAvailability != null ? { ...generatedAvailability, text: typeset(generatedAvailability.text) } : null;
  let finalMetaChanged = false;
  if (progress.finalAbstract == null) {
    progress.finalAbstract = abstract;
    finalMetaChanged = true;
    emit("dr_progress", { phase: "writing_abstract_done", text: abstract, final: true });
  }
  if (availability != null && progress.availability == null) {
    progress.availability = availability;
    finalMetaChanged = true;
    emit("dr_progress", { phase: "writing_availability_done", text: availability.text });
  }
  if (finalMetaChanged) saveCheckpoint(revisedSections);

  // ── Phase 7: Assembly + Audit ──
  const assembledSections = availability != null ? [...revisedSections, availability] : revisedSections;
  const preAssemblyText = assembledSections.map((s) => s.text).join("\n") + "\n" + abstract;
  const paperIds = [...evidenceRegistry.values()].flatMap((item) =>
    item.kind === "paper_chunk" ? [item.result.paperId] : [],
  );
  const localPdfPaperIds = new Set(
    [...batchGetPaperSummaries([...new Set(paperIds)]).values()].filter((p) => p.hasLocalPdf).map((p) => p.paperId),
  );
  const assembly = assembleReport(abstract, assembledSections, evidenceRegistry, localPdfPaperIds);
  const fullReport = assembly.text;
  // Reviewer/revision tools can add evidence after the refusal gate; rebuild from the shared
  // registry so final facts and coverage use the actual final evidence set.
  const finalPaperEvidence = evidenceRegistryToChunks(evidenceRegistry);

  // The page's copy of the references; queries.references keeps the raw payloads for follow-ups.
  // The row keeps the passages' ids, the run's evidence store the passages: replay joins them back.
  const references = assembly.references.map((reference) => withoutRawRecord(reference));
  if (ctx.emitDrEvent != null) {
    storeRunEvidence(
      ctx.queryId,
      [...evidenceRegistry.values()].filter((item) => item.kind === "paper_chunk"),
    );
  }
  emitWithStored(
    "dr_writing_facts",
    { references, evidenceChunks: finalPaperEvidence },
    { references, evidenceChunkIds: finalPaperEvidence.map((chunk) => chunk.objectId) },
  );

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
