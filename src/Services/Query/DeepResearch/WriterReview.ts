/* eslint-disable @typescript-eslint/no-non-null-assertion */
/** Writer phases 5–6: the independent reviewer and the targeted revision of flagged sections. */

import { runAgentLoop } from "@/Services/Query/DeepResearch/AgentLoop";
import { type ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import {
  WRITER_TOOLS,
  WRITER_SECTION_TOOLS,
  REVIEWER_TOOLS,
  resolveTools,
} from "@/Services/Query/DeepResearch/ToolSpecs";
import { getModelCapabilities } from "@/Lib/Models/ModelCapabilities";
import { observedOutputCeiling } from "@/Lib/Models/OutputCeiling";
import {
  computeRevisionSectionCap,
  expandRevisionSubsectionPatches,
  extractValidatedRevisionFromMessages,
} from "@/Lib/Report/RevisionPatch";
import { executeTool } from "@/Services/Query/DeepResearch/Tools";
import type { DeepResearchConfig, DrEvidenceItem, PersistedWriterOutline, WriterHandoff } from "@/Types/DeepResearch";
import type { RevisionDisposition } from "@/Types/DrTools";
import type { WriterReviewFeedback, NumberedReviewIssue } from "@/Types/DrCheckpoints";
import type { LlmProvider } from "@/Types/Settings";
import { REVISION_SECTION_END } from "@/Lib/Report/WriterFences";
import {
  buildRevisionPrompt,
  buildReviewerPrompt,
  buildRevisionProsePrompt,
  REVIEWER_SUMMARY_PROMPT,
} from "@/Services/Query/DeepResearch/ReviewPrompts";
import { TodoState, emitTodoPlan } from "@/Services/Query/DeepResearch/TodoState";
import {
  figuresDroppedByRevision,
  formatFigureSources,
  inlineTableNumberIssue,
  MAX_FIGURES_PER_SECTION,
  sectionsWithFigureIssues,
  sectionsWithTableIssues,
  tablesDroppedByRevision,
  validateFigures,
} from "@/Lib/Report/Figures";
import {
  boxRuleIssue,
  boxesDroppedByRevision,
  extractBoxes,
  formatBoxSources,
  inlineBoxNumberIssue,
  MAX_BOXES_PER_SECTION,
  sectionsWithBoxIssues,
} from "@/Lib/Report/CalloutBoxes";
import {
  collectReviewIssues,
  formatAntithesisCounts,
  formatReviewIssues,
  formatUncitedEvidence,
  parseReviewDimensionOutput,
  issuesWithoutDisposition,
  readDispositions,
} from "@/Services/Query/DeepResearch/ReviewIssues";
import { DISPOSITIONS_ITEM_ID, dispositionsItemDescription, REVIEW_DIMENSIONS } from "@/Types/ReviewPlan";
import { remapShortCitations } from "@/Lib/Report/CitationRepair";
import { normalizedSectionTitle } from "@/Lib/Evidence/SectionTitle";
import { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { log } from "@/Lib/Logger";
import {
  deduplicateChapterBilingualAbbreviations,
  stripKnownRevisionTransportResidue,
  validateRevisionProse,
  revisionHeadingTitles,
  sectionProseIsComplete,
  sectionHasSingleExpectedH2,
  normalizeSectionHeading,
} from "@/Lib/Report/SectionProse";
import type { HeadingHierarchyOptions, WrittenSection } from "@/Lib/Report/SectionProse";
import { formatUnresolvedSourceClaims, sourceTargetLabel } from "@/Lib/Report/SourceClaims";
import type { SourceClaim } from "@/Lib/Report/SourceClaims";
import {
  formatEvidenceUnitMap,
  convertCanonicalCitationsToRevisionTags,
  remapShortCitationsStrict,
} from "@/Lib/Report/CitationMapping";
import {
  sourceActivitySection,
  formatRunSourceActivity,
  formatOutlineMap,
} from "@/Services/Query/DeepResearch/WriterMaterials";
import { WRITER_SEARCH_LIBRARY_POLICY } from "@/Services/Query/DeepResearch/WriterSectionShared";
import { findBracketedSectionCrossReferences } from "@/Services/Query/DeepResearch/WriterHardChecks";

/** Revision passes in total. Each returns at most six sections. */
export const REVISION_MAX_PASSES = 3;

// ── Phase 5: Independent Reviewer ───────────────────────────

export async function runReviewer(
  question: string,
  sections: WrittenSection[],
  handoff: WriterHandoff,
  resolvedSourceClaims: SourceClaim[],
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  domainSources: boolean,
  signal?: AbortSignal,
  outline?: PersistedWriterOutline,
): Promise<WriterReviewFeedback> {
  const fullReport = sections.map((s) => s.text).join("\n\n");
  const antithesisCounts = formatAntithesisCounts(sections);
  const uncitedEvidence = formatUncitedEvidence(sections);
  const figureSources = formatFigureSources(sections);
  const boxSources = formatBoxSources(sections);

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
              `- ${sourceTargetLabel(claim) || claim.claim}: evidence is present. Any statement that this source is unavailable is stale`,
          )
          .join("\n")
      : "(None.)",
    ``,
    `# Evidence Unit Map`,
    formatEvidenceUnitMap(ctx.evidenceRegistry ?? new Map<string, DrEvidenceItem>()),
    ``,
    ...sourceActivitySection(
      "# Source Activity Recorded by Code",
      formatRunSourceActivity(question, ctx, fullReport),
      "A source described as searched that shows no query, or described as yielding nothing while its records are cited, is a D4 factual error.",
    ),
    ...(uncitedEvidence.length > 0
      ? [
          `# Papers Shown to Each Section Writer but Not Cited, by Code`,
          uncitedEvidence,
          `These papers were in the writer's search results and were left out. Many are rightly left out. For the D4 single-source check, read the section's claims against this list: a claim presented as established or replicated, cited to one source while a listed paper reports the same result, is a required issue that names the paper to add.`,
          ``,
        ]
      : []),
    ...(figureSources.length > 0
      ? [
          `# Figures in the Report, by Code`,
          figureSources,
          `Syntax, type, size and caption citations were already checked by code. For D1, judge each figure's reason to exist: it earns its place only when it carries a structure the prose would otherwise need a paragraph for (a time order, a taxonomy, two independent variables, a flow). A figure that redraws the paragraph beside it or duplicates a table is a required minor issue naming the figure. Nodes that contradict the section's text or its evidence are MAJOR.`,
          ``,
        ]
      : []),
    ...(boxSources.length > 0
      ? [
          `# Callout Boxes in the Report, by Code`,
          boxSources,
          `Length, citation presence, and literal box-number avoidance were already checked by code. For D1 and D4, verify that each box genuinely offloads a local conceptual primer, measurement/experimental convention, or compact criteria guide rather than repeating surrounding prose or a table, and check that every factual claim inside it matches its cited evidence.`,
          ``,
        ]
      : []),
    ...(antithesisCounts.length > 0
      ? [
          `# Repetitive Binary Epigrams Found by Code`,
          antithesisCounts,
          `At most one "not X, but Y" / "不是…而是…" contrast per section is acceptable for a genuine misconception. File one required minor issue (validationMode direct, maxEditScope paragraph) that quotes these sentences and asks each to express the relationship in direct causal prose.`,
          ``,
        ]
      : []),
    `# Report Structure Map`,
    formatOutlineMap(sections, outline),
    `The final section is the report's closing cross-cutting synthesis, regardless of its title.`,
    ``,
    `# Full Report to Review (${sections.length} sections)`,
    fullReport,
    ``,
    `# Reminder`,
    `Review this report using the 5-dimension rubric (D1-D5) in your system prompt.`,
    `Use get_corpus_overview to check library coverage. Cite specific sections and paragraphs for every issue.`,
    `Treat a conclusion that silently rests on weaker substitute evidence for an unresolved blocking gap as a CRITICAL evidence error. Do not claim a blocking gap is resolved unless cite-ready evidence for that exact source is present. Do not ask for limitations to be repeated where they do not qualify a conclusion.`,
    `Treat all chunks/workIds sharing sourceUnit as one paper, and records sharing studyUnit as one study. They never count as independent corroboration.`,
    `Check citation adjacency sentence by sentence: a study's result carries that study's tag in the same sentence.`,
    `Read the prose as a researcher would: flag process narration, number-dense description, and (for non-English reports) literal English calques or bare English concept words under D5.`,
    `Submit each dimension D1 to D5 with manage_todo(check), giving its score and its issues in the structured format of your system prompt.`,
  ].join("\n");

  const reviewerTodoState = new TodoState();
  reviewerTodoState.initializeFixedPlan([...REVIEW_DIMENSIONS]);
  const reviewerCtx: ToolContext = {
    ...ctx,
    todoState: reviewerTodoState,
    todoOutputValidator: (_itemId, output) => parseReviewDimensionOutput(output),
    agentId: "reviewer",
    signal,
  };
  emitTodoPlan(ctx.emitDrEvent ?? ctx.write, reviewerCtx.agentId, reviewerTodoState);

  const result = await runAgentLoop({
    systemPrompt: buildReviewerPrompt(domainSources),
    userMessage,
    tools: resolveTools(REVIEWER_TOOLS),
    config,
    ctx: reviewerCtx,
    maxSteps: drConfig.maxReviewerSteps,
    terminalTools: [],
    executeTool,
    summaryPrompt: REVIEWER_SUMMARY_PROMPT,
  });

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: reviewerCtx.agentId, stats: result.stats });

  const review = collectReviewIssues(reviewerTodoState.snapshot());
  if (review.missingDimensions.length > 0) {
    log.warn(
      { module: "Writer" },
      `Reviewer did not submit ${review.missingDimensions.join(", ")}; those dimensions raise no issues`,
    );
  }
  const criticalCount = review.issues.filter(
    (issue) => issue.obligation === "required" && issue.impact === "critical",
  ).length;
  return { feedbackText: result.lastResponse?.text ?? "", scores: review.scores, issues: review.issues, criticalCount };
}

// ── Phase 6: Targeted Revision ──────────────────────────────

interface RevisionOutcome {
  sections: WrittenSection[];
  dispositions: RevisionDisposition[];
  changedTitles: string[];
}

export async function runTargetedRevision(
  question: string,
  sections: WrittenSection[],
  requiredIssues: NumberedReviewIssue[],
  codeIssues: string[],
  handoff: WriterHandoff,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  domainSources: boolean,
  signal?: AbortSignal,
  outline?: PersistedWriterOutline,
  settledDispositions?: readonly RevisionDisposition[],
): Promise<RevisionOutcome> {
  const evidenceRegistry = ctx.evidenceRegistry;
  if (evidenceRegistry == null) throw new Error("Revision requires the shared evidence registry");
  const revisionShortTags = new ShortTagRegistry();
  const taggedSections: WrittenSection[] = sections.map((section) => ({
    ...section,
    text: convertCanonicalCitationsToRevisionTags(section.text, revisionShortTags, evidenceRegistry),
  }));
  const fullDraft = taggedSections.map((s) => s.text).join("\n\n");
  const taggedReviewerIssues = convertCanonicalCitationsToRevisionTags(
    formatReviewIssues(requiredIssues),
    revisionShortTags,
    evidenceRegistry,
  );
  const settledMap = new Map((settledDispositions ?? []).map((d) => [d.issueId, d]));
  const hasSettledDispositions = requiredIssues.length > 0 && requiredIssues.every((issue) => settledMap.has(issue.id));
  // Code-level findings must be fixed; a reviewer issue makes an edit mandatory only once its
  // disposition says so, so a rejected allegation never forces a rewrite.
  let dispositions: RevisionDisposition[] = hasSettledDispositions
    ? requiredIssues.map((issue) => settledMap.get(issue.id)!)
    : [];
  const requireChanges = (): boolean => codeIssues.length > 0 || dispositions.some((d) => d.requiresEdit);
  const needsDispositionTodo = requiredIssues.length > 0 && !hasSettledDispositions;
  const revisionTodo = needsDispositionTodo ? new TodoState() : undefined;
  if (revisionTodo != null) {
    revisionTodo.initializeFixedPlan([
      {
        id: DISPOSITIONS_ITEM_ID,
        description: dispositionsItemDescription(requiredIssues.map((issue) => issue.id)),
      },
    ]);
  }
  const settledNotesText = hasSettledDispositions
    ? dispositions
        .map((d) => {
          const targets = d.targetSections.length > 0 ? ` | target sections: ${d.targetSections.join(", ")}` : "";
          const rationale = convertCanonicalCitationsToRevisionTags(d.rationale, revisionShortTags, evidenceRegistry);
          return `- ${d.issueId} (${d.status}${targets}): ${rationale}`;
        })
        .join("\n")
    : "";
  const taggedCodeIssues = codeIssues.map((issue) =>
    convertCanonicalCitationsToRevisionTags(issue, revisionShortTags, evidenceRegistry),
  );
  const expectedTitles = revisionHeadingTitles(sections);
  const modelCaps = await getModelCapabilities(config.model, config.baseModel);
  const maxSectionsThisPass = computeRevisionSectionCap(sections, {
    configuredMaxTokens: config.maxTokens,
    modelMaxOutputTokens: modelCaps?.maxOutputTokens,
    observedMaxOutputTokens: observedOutputCeiling(config.model),
    thinkingDisabled: config.thinking === "disabled",
  });
  const hierarchyByTitle = new Map<string, HeadingHierarchyOptions>(
    expectedTitles.map((title, index) => [
      title,
      {
        forbidH3: expectedTitles.length >= 2 && (index === 0 || index === expectedTitles.length - 1),
        expectedSubsections: outline?.sections[index]?.subsections?.map((sub) => sub.title),
      },
    ]),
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
    `## Report Structure Map`,
    formatOutlineMap(sections, outline),
    `The final section is the closing cross-cutting synthesis. Preserve that closing synthesis function under its existing heading. Do not create a separate Conclusion.`,
    ``,
    `## Required Reviewer Issues`,
    taggedReviewerIssues,
    ...(hasSettledDispositions
      ? [
          ``,
          `## Prior Pass Verified Dispositions (already accepted — do NOT re-verify unless an additional passage is needed)`,
          settledNotesText,
        ]
      : []),
    ``,
    `## Code-Level Blocking Findings`,
    taggedCodeIssues.length > 0 ? taggedCodeIssues.map((issue) => `- ${issue}`).join("\n") : "(None.)",
    ``,
    `## Unresolved Source Limitations`,
    formatUnresolvedSourceClaims(handoff),
    ``,
    `## Frozen Evidence Unit Map`,
    formatEvidenceUnitMap(evidenceRegistry),
    ``,
    ...sourceActivitySection(
      "## Source Activity Recorded by Code",
      formatRunSourceActivity(question, ctx, sections.map((s) => s.text).join("\n\n")),
      "A source you query during this revision is recorded for the final abstract.",
    ),
    `## Instructions`,
    ...(hasSettledDispositions
      ? [
          `1. The issues above were already verified and accepted in Pass 1. Do NOT re-verify settled claims; call read/search tools only if you need an additional passage, then output the revised sections directly.`,
        ]
      : [
          `1. Verify first. For each validate_before_edit issue, check the claim with search_library / read_paper, or with the record's own tool for a registry, regulator or database claim. Look up any replacement evidence you will need now.`,
        ]),
    ...(needsDispositionTodo
      ? [
          `2. Then call manage_todo(check) on item "${DISPOSITIONS_ITEM_ID}" with {"dispositions": [{"issueId": "R1", "status": "accepted" | "rejected" | "unresolved", "rationale": "...", "requiresEdit": true, "targetSections": ["exact section title"]}]}, one entry for every issue above. Submitting it ends the tool phase and starts the writing step.`,
        ]
      : []),
    `3. Fix code-level blocking findings, then the issues you accepted in order of impact, each within its max scope. Return at most ${maxSectionsThisPass} changed sections in this pass so every returned chapter completes cleanly within the output token budget; any remaining accepted issues will be handled in the next pass.`,
    `4. Output ONLY the sections that you actually changed (for a multi-subsection chapter, you may emit ONLY the changed ### subsection(s) under its exact original ## heading, omitting unchanged ### subsections — code splices them back and preserves untouched subsections verbatim). Omit unchanged sections.`,
    `- If a code-level finding exists or any disposition requires an edit, at least one complete revised section is mandatory. Otherwise output exactly NO_REVISIONS.`,
    `- Keep every confidence downgrade that an unresolved blocking gap requires. Weaker evidence cannot stand in for the missing source. Phrase the limitation as a fact about the evidence, inside the sentence it qualifies`,
    `- Never output limitation headings, bold labels, bullet inventories, or one template paragraph per claim`,
    `- A claim without a structured target is an evidence or design gap, not a missing source. State the absent evidence directly`,
    `- Remove any source-unavailable statement identified as stale by the code-level findings. Cite-ready evidence in the shared registry supersedes an older ledger entry`,
    `- A study's exact result is never cited to a different study, a review or a cohort as though it were that study's report`,
    `- Keep each citation tag attached to the exact sentence it supports, and do not move or merge tags while revising`,
    `- Every sentence you write follows the writing rules in your system prompt. A revision must not add banned punctuation or words, process narration, or number-dense sentences`,
    `- When the reviewer flags cross-section redundancy, delete repeated data blocks and recap paragraphs. Keep each complete study result in its best-fitting detailed section. Reframe or narrow the secondary section under its existing heading. The closing synthesis may refer back qualitatively or carry a single needed figure for a new inference, but must not repeat the body's detailed findings`,
    `- For an OUTLINE-LEVEL CONFLICT, revise only the named affected sections so their argumentative jobs become distinct. Do not invent a new heading, extra Conclusion, or whole-report structure`,
    `- If a reviewer allegation is false after source verification, do not rewrite that section merely to satisfy the allegation`,
    `- Preserve only the short [E#] citation tags shown in this draft or returned by evidence tools. Never type any canonical ctx-/meta-/nct-/fda- ID yourself`,
    `- Preserve all planned ### subsection headings in chapters that have them, and do not add ### subheadings to the opening or closing section`,
    `- Every returned section must start with the exact original ## heading and end with ${REVISION_SECTION_END} on its own line`,
    `- Keep the same language as the original`,
  ].join("\n");

  const revisionCtx: ToolContext = {
    ...ctx,
    todoState: revisionTodo,
    ...(needsDispositionTodo
      ? {
          todoOutputValidator: (itemId: string, output: Record<string, unknown>) => {
            if (itemId !== DISPOSITIONS_ITEM_ID) return output;
            dispositions = readDispositions(output);
            return { dispositions };
          },
        }
      : {}),
    agentId: "revision",
    shortTagRegistry: revisionShortTags,
    searchLibraryPolicy: WRITER_SEARCH_LIBRARY_POLICY,
    signal,
  };
  if (revisionTodo != null) emitTodoPlan(ctx.emitDrEvent ?? ctx.write, revisionCtx.agentId, revisionTodo);

  const result = await runAgentLoop({
    systemPrompt: buildRevisionPrompt(domainSources),
    userMessage,
    tools: resolveTools(needsDispositionTodo ? WRITER_TOOLS : WRITER_SECTION_TOOLS),
    config,
    ctx: revisionCtx,
    maxSteps: drConfig.maxWriterSteps,
    terminalTools: [],
    executeTool,
    preSummaryPrompt: buildRevisionProsePrompt(),
    preSummaryValidator: async (text) => {
      const stripped = stripKnownRevisionTransportResidue(text, expectedTitles);
      const expanded = expandRevisionSubsectionPatches(stripped, taggedSections);
      if (expanded.error != null) return expanded.error;
      const revision = validateRevisionProse(
        expanded.text,
        expectedTitles,
        requireChanges(),
        hierarchyByTitle,
        maxSectionsThisPass,
      );
      if (revision.issue != null || revision.text == null || revision.noRevisions) {
        if (revision.issue != null && /contains 0 REVISION_SECTION_END markers/u.test(revision.issue)) {
          return `${revision.issue}. Your output likely hit the token limit: return fewer sections (at most ${Math.min(maxSectionsThisPass, 2)} chapters, or for a heavy multi-subsection chapter emit ONLY its changed ### subsection(s) under the exact ## heading) completely in this pass; remaining accepted issues will be handled in the next pass`;
        }
        return revision.issue;
      }
      const droppedTables = tablesDroppedByRevision(sections, revision.text, sectionsWithTableIssues(requiredIssues));
      if (droppedTables.length > 0) {
        return `the revised section "${droppedTables[0]}" lost the Markdown table the original carried and no review issue asked for that. Keep the table and its caption, and edit the prose around it`;
      }
      const tableIssue = inlineTableNumberIssue(revision.text);
      if (tableIssue != null) return tableIssue;
      const droppedBoxes = boxesDroppedByRevision(sections, revision.text, sectionsWithBoxIssues(requiredIssues));
      if (droppedBoxes.length > 0) {
        return `the revised section "${droppedBoxes[0]}" lost the callout box the original carried and no review issue asked for that. Keep the callout box, and edit the prose around it`;
      }
      const boxInlineIssue = inlineBoxNumberIssue(revision.text);
      if (boxInlineIssue != null) return boxInlineIssue;
      const boxIssue = boxRuleIssue(extractBoxes(revision.text), revision.completedSections * MAX_BOXES_PER_SECTION);
      if (boxIssue != null) return boxIssue;
      const dropped = figuresDroppedByRevision(sections, revision.text, sectionsWithFigureIssues(requiredIssues));
      if (dropped.length > 0) {
        return `the revised section "${dropped[0]}" lost the figure the original carried and no review issue asked for that. Keep the figure and its caption, and edit the prose around it`;
      }
      const figureIssue = validateFigures(revision.text, revision.completedSections * MAX_FIGURES_PER_SECTION);
      if (figureIssue != null) return figureIssue;
      const bracketedRefs = findBracketedSectionCrossReferences(
        [{ title: "revision", text: revision.text }],
        sections.map((s) => s.title),
      );
      if (bracketedRefs.length > 0) {
        return `bracketed section-name pseudo-citations are forbidden (${bracketedRefs.join(" | ")}). Replace each with direct prose and an evidence citation [E#] where needed`;
      }
      return null;
    },
    summaryPrompt: false,
  });

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: revisionCtx.agentId, stats: result.stats });
  // A rationale cites passages by this revision's own [E#]; past this agent they are canonical ids.
  if (!hasSettledDispositions) {
    const revisionTags = revisionShortTags.toCanonicalMap();
    dispositions = dispositions.map((d) => ({ ...d, rationale: remapShortCitations(d.rationale, revisionTags) }));
    emit("dr_progress", { phase: "revision_dispositions", dispositions });
    const undisposed = issuesWithoutDisposition(requiredIssues, dispositions);
    if (undisposed.length > 0) {
      log.warn({ module: "Writer" }, `Revision recorded no disposition for ${undisposed.join(", ")}`);
    }
  }

  const validated = extractValidatedRevisionFromMessages(
    result.messages,
    taggedSections,
    expectedTitles,
    requireChanges(),
    hierarchyByTitle,
    maxSectionsThisPass,
  );
  if (validated.issue != null || validated.text == null) {
    // The prose step already had one correction attempt. A malformed revision is discarded, not fatal:
    // the sections stand as reviewed, and the deferred-issue pass that follows runs a fresh revision
    // agent. The 10-24 E2E lost a finished 10-section report to one missing end marker here.
    const reason = validated.issue ?? "no revision text";
    log.error({ module: "Writer" }, `Revision output discarded, sections kept as written: ${reason}`);
    emit("dr_progress", { phase: "revision_discarded", reason });
    return { sections, dispositions, changedTitles: [] };
  }
  if (validated.noRevisions) {
    log.info({ module: "Writer" }, `Revision verified that no targeted section change is required`);
    return { sections, dispositions, changedTitles: [] };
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

  const isInvalid = (section: (typeof revisedParsed)[number]) =>
    !section.terminalMarker ||
    section.citationError != null ||
    !sectionProseIsComplete(section.text) ||
    !expectedTitles.includes(section.title);
  const invalidReturned = revisedParsed.filter(isInvalid);
  const validReturned = revisedParsed.filter((section) => !isInvalid(section));
  if (invalidReturned.length > 0) {
    // Per section, as W-20 did for the whole output: a malformed returned section keeps its reviewed
    // text and the valid ones still apply. 12-05 lost a reviewed 10-section report to one bad section.
    const reason = `Revision returned invalid section(s), kept as written: ${invalidReturned
      .map((section) => `${section.title} (${section.citationError ?? "invalid completion envelope"})`)
      .join("; ")}`;
    log.error({ module: "Writer" }, reason);
    emit("dr_progress", { phase: "revision_discarded", reason });
    if (validReturned.length === 0) return { sections, dispositions, changedTitles: [] };
  }

  // Per-section matching: apply only complete returned sections. Unreturned sections are unchanged.
  const revisedByTitle = new Map(validReturned.map((s) => [normalizedSectionTitle(s.title), s]));
  let matched = 0;
  const changedTitles: string[] = [];
  const headingMismatch: string[] = [];
  const merged = sections.map((orig, index) => {
    const key = normalizedSectionTitle(orig.title);
    const exact = revisedByTitle.get(key);
    if (exact != null) {
      revisedByTitle.delete(key);
      if (sectionHasSingleExpectedH2(exact.text, orig.title)) {
        matched++;
        changedTitles.push(orig.title);
        const normalized = normalizeSectionHeading(exact.text, index, orig.title);
        const hasSubsections = (outline?.sections[index]?.subsections?.length ?? 0) > 0;
        return { ...orig, text: hasSubsections ? deduplicateChapterBilingualAbbreviations(normalized) : normalized };
      }
      headingMismatch.push(exact.title);
    }
    return { ...orig, text: normalizeSectionHeading(orig.text, index, orig.title) };
  });

  // Returned sections that no longer match their outline title, or match no draft section, keep the
  // draft as written, the same per-section fallback as the invalid ones above.
  const unmapped = [...headingMismatch, ...[...revisedByTitle.values()].map((section) => section.title)];
  if (unmapped.length > 0) {
    const reason = `Revision returned section(s) that did not map to the draft, kept as written: ${unmapped.join("; ")}`;
    log.error({ module: "Writer" }, reason);
    emit("dr_progress", { phase: "revision_discarded", reason });
  }

  log.info(
    { module: "Writer" },
    `Revision: ${matched} targeted section(s) revised, ${sections.length - matched} kept original (${result.stats.toolCalls} tool calls)`,
  );
  return { sections: merged, dispositions, changedTitles };
}
