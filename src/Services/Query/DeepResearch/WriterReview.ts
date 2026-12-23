/** Writer phases 5–6: the independent reviewer and two-step per-section targeted revision. */

import pMap from "p-map";
import { abortableSleep } from "@/Lib/Concurrency/Retry";
import { runAgentLoop } from "@/Services/Query/DeepResearch/AgentLoop";
import { type ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import {
  WRITER_TOOLS,
  WRITER_SECTION_TOOLS,
  REVIEWER_TOOLS,
  resolveTools,
} from "@/Services/Query/DeepResearch/ToolSpecs";
import { settleEmbeddedBlocks } from "@/Lib/Report/EmbeddedBlocks";
import {
  expandSingleSectionSubsectionPatches,
  extractValidatedSingleSectionFromMessages,
} from "@/Lib/Report/RevisionPatch";
import { executeTool } from "@/Services/Query/DeepResearch/Tools";
import type { DeepResearchConfig, DrEvidenceItem, PersistedWriterOutline, WriterHandoff } from "@/Types/DeepResearch";
import type { RevisionDisposition } from "@/Types/DrTools";
import type { WriterReviewFeedback, NumberedReviewIssue, ReviewDimension } from "@/Types/DrCheckpoints";
import type { LlmProvider } from "@/Types/Settings";
import {
  buildReviewerPrompt,
  buildRevisionPlannerPrompt,
  buildSectionRevisionPrompt,
  buildSectionRevisionProsePrompt,
  REVIEWER_SUMMARY_PROMPT,
} from "@/Services/Query/DeepResearch/ReviewPrompts";
import { TodoState, emitTodoPlan } from "@/Services/Query/DeepResearch/TodoState";
import {
  comparableFigureTitle,
  figuresDroppedByRevision,
  formatFigureSources,
  sectionsWithFigureIssues,
  sectionsWithTableIssues,
  tablesDroppedByRevision,
} from "@/Lib/Report/Figures";
import { boxesDroppedByRevision, formatBoxSources, sectionsWithBoxIssues } from "@/Lib/Report/CalloutBoxes";
import {
  collectReviewIssues,
  formatAntithesisCounts,
  formatReviewIssues,
  formatUncitedEvidence,
  issueBodySections,
  issuesWithoutDisposition,
  parseReviewDimensionOutput,
  readRevisionPlan,
  type CollectedReview,
} from "@/Services/Query/DeepResearch/ReviewIssues";
import {
  DISPOSITIONS_ITEM_ID,
  dispositionsItemDescription,
  REVIEW_DIMENSIONS,
  type AllowedBlockRemoval,
  type RevisionPlan,
  type SectionEditTask,
} from "@/Types/ReviewPlan";
import { parseLlmJsonRecord } from "@/Lib/Models/LlmJson";
import { extractCanonicalCitationIds, remapShortCitations } from "@/Lib/Report/CitationRepair";
import { normalizedSectionTitle, stripSectionNumber } from "@/Lib/Evidence/SectionTitle";
import { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { log } from "@/Lib/Logger";
import { ServiceDownError } from "@/Lib/Errors/ServiceHealth";
import {
  deduplicateChapterBilingualAbbreviations,
  normalizeSectionHeading,
  revisionHeadingTitles,
  sectionHasSingleExpectedH2,
  sectionProseIsComplete,
  stripSingleSectionRevisionPreamble,
  validateSingleRevisedSection,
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
import type { DomainSourceScope } from "@/Services/Query/DeepResearch/SourceActivity";

export interface ResolvedSectionEditTask extends SectionEditTask {
  sectionIndex: number;
}

export interface RevisionOutcome {
  sections: WrittenSection[];
  dispositions: RevisionDisposition[];
  changedTitles: string[];
  unappliedIssueIds: string[];
}

/** Head start for revision worker 0 to warm the shared revision prefix cache, plus sibling spacing (lesson #72). */
const REVISION_CACHE_WARM_MS = 1500;
const REVISION_SIBLING_SPACING_MS = 300;

export function revisionWorkerStaggerMs(position: number, maxParallelAgents: number): number {
  const concurrency = Math.max(1, maxParallelAgents);
  const slot = Math.min(Math.max(0, position), concurrency - 1);
  return slot === 0 ? 0 : REVISION_CACHE_WARM_MS + (slot - 1) * REVISION_SIBLING_SPACING_MS;
}

function reviewDimensionLabel(dimension: ReviewDimension): string {
  return REVIEW_DIMENSIONS.find((entry) => entry.id === dimension)?.description ?? dimension;
}

/**
 * Assemble final `WriterReviewFeedback` from collected per-dimension outputs.
 * Any dimension the reviewer failed to submit is set to score 0 (never silently kept at 1),
 * recorded as an explicit issue in `issues`, and surfaced in `feedbackText` so checkpoints and
 * users see the incomplete review instead of mistaking missing output for a clean pass.
 */
export function finalizeReviewFeedback(
  rawFeedbackText: string,
  review: CollectedReview,
  sections: ReadonlyArray<{ title: string }>,
): WriterReviewFeedback {
  const scores: Record<ReviewDimension, number> = { ...review.scores };
  const issues: NumberedReviewIssue[] = [...review.issues];
  let feedbackText = rawFeedbackText.trim();

  if (review.missingDimensions.length > 0) {
    const missingLabels = review.missingDimensions.map((dim) => reviewDimensionLabel(dim));
    const defaultSection = sections[0]?.title ?? "Report";
    const affectedSections = sections.length > 0 ? sections.map((s) => s.title) : undefined;
    for (const dimension of review.missingDimensions) {
      scores[dimension] = 0;
      const label = reviewDimensionLabel(dimension);
      issues.push({
        id: `R${issues.length + 1}`,
        dimension,
        obligation: "advisory",
        impact: "major",
        maxEditScope: "multi_section",
        validationMode: "validate_before_edit",
        section: defaultSection,
        affectedSections,
        problem: `Reviewer did not submit dimension ${label}; score defaulted to 0 and this dimension was not audited.`,
        suggestedAction: `Inspect the report for ${label} before final sign-off.`,
      });
    }
    const missingNotice = `[Incomplete review] Reviewer did not submit ${missingLabels.join(", ")}. Missing dimension score(s) set to 0 and recorded in the issue list.`;
    feedbackText = feedbackText.length > 0 ? `${feedbackText}\n\n${missingNotice}` : missingNotice;
  }

  const criticalCount = issues.filter((issue) => issue.obligation === "required" && issue.impact === "critical").length;
  return { feedbackText, scores, issues, criticalCount };
}

// ── Phase 5: Independent Reviewer ───────────────────────────

export async function runReviewer(
  question: string,
  sections: WrittenSection[],
  handoff: WriterHandoff,
  resolvedSourceClaims: SourceClaim[],
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  domainSources: DomainSourceScope,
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
    `# Source Targets Resolved by Retrieved Evidence During Writing`,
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
    `Treat a conclusion that silently rests on weaker substitute evidence for an unresolved blocking gap as a CRITICAL evidence error. Do not claim a blocking gap is resolved unless citable evidence for that exact source is present. Do not ask for limitations to be repeated where they do not qualify a conclusion.`,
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
      `Reviewer did not submit ${review.missingDimensions.join(", ")}; recording missing dimensions in feedback and issue list with score 0`,
    );
  }
  return finalizeReviewFeedback(result.lastResponse?.text ?? "", review, sections);
}

// ── Phase 6 Helpers: Task Resolution & Deterministic Code Mapping ──

function buildSectionIndexLookup(
  sections: readonly WrittenSection[],
  expectedTitles: readonly string[],
): Map<string, number> {
  const byNorm = new Map<string, number>();
  sections.forEach((section, index) => {
    byNorm.set(normalizedSectionTitle(section.title), index);
    const headingTitle = expectedTitles[index];
    if (headingTitle != null) byNorm.set(normalizedSectionTitle(headingTitle), index);
  });
  return byNorm;
}

function mergeResolvedTasks(tasks: readonly ResolvedSectionEditTask[]): ResolvedSectionEditTask[] {
  const byIndex = new Map<number, ResolvedSectionEditTask>();
  for (const task of tasks) {
    const existing = byIndex.get(task.sectionIndex);
    if (existing == null) {
      byIndex.set(task.sectionIndex, {
        sectionIndex: task.sectionIndex,
        sectionTitle: task.sectionTitle,
        issueIds: [...new Set(task.issueIds)],
        instructions: task.instructions.trim(),
        allowedBlockRemovals: [...new Set(task.allowedBlockRemovals)],
      });
    } else {
      const mergedInstructions =
        existing.instructions === task.instructions.trim()
          ? existing.instructions
          : [existing.instructions, task.instructions.trim()].filter((s) => s.length > 0).join("\n\n");
      byIndex.set(task.sectionIndex, {
        sectionIndex: existing.sectionIndex,
        sectionTitle: existing.sectionTitle,
        issueIds: [...new Set([...existing.issueIds, ...task.issueIds])],
        instructions: mergedInstructions,
        allowedBlockRemovals: [...new Set([...existing.allowedBlockRemovals, ...task.allowedBlockRemovals])],
      });
    }
  }
  return [...byIndex.values()].sort((a, b) => a.sectionIndex - b.sectionIndex);
}

/**
 * Deterministically map code-level hard-check findings to per-section edit tasks, so pure code
 * invariant repairs (Phase 6b) skip the Step 1 LLM coordinator and Step 1 plans never drop a
 * code-level finding.
 */
export function buildCodeOnlySectionTasks(
  sections: readonly WrittenSection[],
  taggedCodeIssues: readonly string[],
  evidenceRegistry: ReadonlyMap<string, DrEvidenceItem>,
): ResolvedSectionEditTask[] {
  if (sections.length === 0 || taggedCodeIssues.length === 0) return [];
  const expectedTitles = revisionHeadingTitles([...sections]);
  const indexByNorm = buildSectionIndexLookup(sections, expectedTitles);
  const bracketedScan = findBracketedSectionCrossReferences([...sections]);
  const issuesBySection = new Map<number, Array<{ id: string; text: string }>>();

  const addForSection = (sectionIndex: number, id: string, text: string): void => {
    const list = issuesBySection.get(sectionIndex) ?? [];
    list.push({ id, text });
    issuesBySection.set(sectionIndex, list);
  };

  taggedCodeIssues.forEach((issue, idx) => {
    const issueId = `C${idx + 1}`;
    const matched = new Set<number>();

    // 1. Explicit `Section "<title>" ...` prefix (invalid H2 or heading hierarchy).
    const explicitSection = /^Section\s+"([^"]+)"/u.exec(issue);
    if (explicitSection?.[1] != null) {
      const found = indexByNorm.get(normalizedSectionTitle(explicitSection[1]));
      if (found != null) matched.add(found);
    }

    // 2. Hallucinated canonical citations: inspect every section directly against evidenceRegistry.
    if (/^Hallucinated citations:/iu.test(issue)) {
      sections.forEach((section, secIdx) => {
        if (
          section.text.includes("[INVALID_CITATION:") ||
          extractCanonicalCitationIds(section.text).some((id) => !evidenceRegistry.has(id))
        ) {
          matched.add(secIdx);
        }
      });
    }

    // 3. Bracketed section-name pseudo-citations.
    if (/^Bracketed section-name pseudo-citations/iu.test(issue)) {
      for (const entry of bracketedScan) {
        const sep = entry.indexOf(": [");
        if (sep > 0) {
          const found = indexByNorm.get(normalizedSectionTitle(entry.slice(0, sep)));
          if (found != null) matched.add(found);
        }
      }
      const colonIdx = issue.indexOf("requires one:");
      if (colonIdx >= 0) {
        for (const rawEntry of issue.slice(colonIdx + "requires one:".length).split(" | ")) {
          const sep = rawEntry.indexOf(": [");
          if (sep > 0) {
            const found = indexByNorm.get(normalizedSectionTitle(rawEntry.slice(0, sep).trim()));
            if (found != null) matched.add(found);
          }
        }
      }
    }

    // 4. Internal candidate/work identifiers leaked into prose.
    if (/^Internal candidate identifiers leaked/iu.test(issue)) {
      const leakedPattern = /(?:^|[^\w-])(?:online|work|cand)-[A-Za-z0-9_-]+/u;
      sections.forEach((section, secIdx) => {
        if (leakedPattern.test(section.text)) matched.add(secIdx);
      });
    }

    // 5. Fallback match if the issue explicitly mentions a section title.
    if (matched.size === 0) {
      sections.forEach((section, secIdx) => {
        const bare = stripSectionNumber(section.title).trim();
        if (bare.length >= 3 && issue.includes(bare)) matched.add(secIdx);
      });
    }

    // 6. Global findings (e.g. missing requested domain source/database) fall back to final synthesis section.
    if (matched.size === 0) {
      matched.add(sections.length - 1);
    }

    for (const secIdx of matched) addForSection(secIdx, issueId, issue);
  });

  const tasks: ResolvedSectionEditTask[] = [];
  for (const [sectionIndex, items] of [...issuesBySection.entries()].sort((a, b) => a[0] - b[0])) {
    const sectionTitle = expectedTitles[sectionIndex] ?? sections[sectionIndex]?.title;
    if (sectionTitle == null) continue;
    tasks.push({
      sectionIndex,
      sectionTitle,
      issueIds: items.map((item) => item.id),
      instructions: items.map((item) => `- [${item.id}] Fix code-level blocking finding: ${item.text}`).join("\n"),
      allowedBlockRemovals: [],
    });
  }
  return tasks;
}

function resolveAndMergePlannerTasks(
  rawTasks: readonly SectionEditTask[],
  sections: readonly WrittenSection[],
  expectedTitles: readonly string[],
): ResolvedSectionEditTask[] {
  const indexByNorm = buildSectionIndexLookup(sections, expectedTitles);
  const resolved: ResolvedSectionEditTask[] = [];
  for (const task of rawTasks) {
    const found = indexByNorm.get(normalizedSectionTitle(task.sectionTitle));
    if (found == null) {
      throw new Error(
        `Unknown sectionTitle "${task.sectionTitle}" in sectionTasks. Each task must match one of: ${expectedTitles.join(" | ")}`,
      );
    }
    const sectionTitle = expectedTitles[found] ?? sections[found]?.title;
    if (sectionTitle == null) continue;
    resolved.push({
      sectionIndex: found,
      sectionTitle,
      issueIds: task.issueIds,
      instructions: task.instructions,
      allowedBlockRemovals: task.allowedBlockRemovals,
    });
  }
  return mergeResolvedTasks(resolved);
}

function tryExtractPlanJsonFromText(text: string | undefined): RevisionPlan | null {
  if (text == null || !text.includes("dispositions")) return null;
  const parsed = parseLlmJsonRecord(text);
  if (parsed == null) return null;
  try {
    return readRevisionPlan(parsed);
  } catch {
    return null;
  }
}

function synthesizeFallbackPlan(
  requiredIssues: readonly NumberedReviewIssue[],
  sections: readonly WrittenSection[],
  expectedTitles: readonly string[],
  existingDispositions: readonly RevisionDisposition[],
): { dispositions: RevisionDisposition[]; sectionTasks: ResolvedSectionEditTask[] } {
  const indexByNorm = buildSectionIndexLookup(sections, expectedTitles);
  const byIssueId = new Map(existingDispositions.map((d) => [d.issueId, d]));
  const dispositions: RevisionDisposition[] = requiredIssues.map((issue) => {
    const prior = byIssueId.get(issue.id);
    if (prior != null) return prior;
    return {
      issueId: issue.id,
      status: "accepted" as const,
      rationale:
        "Fallback: revision coordinator exited before recording dispositions; forwarding reviewer issue directly.",
      requiresEdit: true,
      targetSections: issueBodySections(issue),
    };
  });

  const tableIssueSections = sectionsWithTableIssues([...requiredIssues]);
  const figureIssueSections = sectionsWithFigureIssues([...requiredIssues]);
  const boxIssueSections = sectionsWithBoxIssues([...requiredIssues]);
  const tasks: ResolvedSectionEditTask[] = [];

  for (const issue of requiredIssues) {
    const disposition = dispositions.find((d) => d.issueId === issue.id);
    if (disposition?.status !== "accepted" || !disposition.requiresEdit) continue;
    const rawTargets = [
      ...(disposition.targetSections.length > 0 ? disposition.targetSections : issueBodySections(issue)),
      ...(issue.affectedSections ?? []),
    ];
    const targetIndices = new Set<number>();
    for (const rawTitle of rawTargets) {
      const idx = indexByNorm.get(normalizedSectionTitle(rawTitle));
      if (idx != null) targetIndices.add(idx);
    }
    if (targetIndices.size === 0 && sections.length > 0) targetIndices.add(sections.length - 1);

    for (const secIdx of targetIndices) {
      const title = expectedTitles[secIdx] ?? sections[secIdx]?.title;
      if (title == null) continue;
      const comparable = comparableFigureTitle(title);
      const allowedBlockRemovals: AllowedBlockRemoval[] = [
        ...(tableIssueSections.has(comparable) ? (["table"] as const) : []),
        ...(figureIssueSections.has(comparable) ? (["figure"] as const) : []),
        ...(boxIssueSections.has(comparable) ? (["box"] as const) : []),
      ];
      const anchor = issue.paragraphAnchor != null ? ` (paragraph: ${issue.paragraphAnchor})` : "";
      const ownerNote = issue.owner != null ? ` [Redundancy owner: ${issue.owner}]` : "";
      tasks.push({
        sectionIndex: secIdx,
        sectionTitle: title,
        issueIds: [issue.id],
        instructions: `- [${issue.id} | ${issue.impact} | max scope: ${issue.maxEditScope}]${anchor}${ownerNote}\n  Problem: ${issue.problem}\n  Action: ${issue.suggestedAction}`,
        allowedBlockRemovals,
      });
    }
  }

  return { dispositions, sectionTasks: mergeResolvedTasks(tasks) };
}

function cloneShortTagRegistry(source: ShortTagRegistry): ShortTagRegistry {
  const copy = new ShortTagRegistry();
  for (const [tag, canonicalId] of source.toCanonicalMap()) {
    const num = Number(tag.slice(1));
    if (Number.isInteger(num) && num > 0) copy.reserve(canonicalId, num);
  }
  return copy;
}

function formatCoordinatorReferencedEvidence(
  instructions: string,
  sectionText: string,
  shortTags: ShortTagRegistry,
  evidenceRegistry: ReadonlyMap<string, DrEvidenceItem>,
): string {
  const inSection = new Set(
    [...sectionText.matchAll(/\[(E\d+)\]/gu)].map((m) => m[1]).filter((tag): tag is string => tag != null),
  );
  const inTask = [
    ...new Set([...instructions.matchAll(/\[(E\d+)\]/gu)].map((m) => m[1]).filter((tag): tag is string => tag != null)),
  ].filter((tag) => !inSection.has(tag));
  if (inTask.length === 0) return "";

  const tagToCanonical = shortTags.toCanonicalMap();
  const blocks: string[] = [];
  for (const tag of inTask) {
    const canonicalId = tagToCanonical.get(tag);
    if (canonicalId == null) continue;
    const item = evidenceRegistry.get(canonicalId);
    if (item == null) continue;
    if (item.kind === "paper_chunk") {
      const r = item.result;
      blocks.push(`[${tag}] ${r.paperTitle} (${r.year ?? "n.d."})\n${r.content.slice(0, 1200)}`);
    } else if (item.kind === "clinical_trial") {
      blocks.push(`[${tag}] ClinicalTrials.gov ${item.nctId}\n${item.formattedSnapshot.slice(0, 1200)}`);
    } else if (item.kind === "fda_label") {
      const sectionLines = Object.entries(item.snapshot.sections)
        .map(([name, paragraphs]) => `${name}: ${(paragraphs ?? []).join(" ")}`)
        .join(" | ");
      blocks.push(`[${tag}] FDA Label ${item.setId}\n${sectionLines.slice(0, 1200)}`);
    } else if (item.kind === "fda_safety") {
      const s = item.snapshot;
      const top = s.topReactions
        .slice(0, 8)
        .map((r) => `${r.term} (${r.reportCount})`)
        .join(", ");
      blocks.push(
        `[${tag}] FAERS ${s.identity.matchedConcept.name} | total=${s.totalReportCount}, serious=${s.seriousReportCount}, death=${s.deathReportCount} | top reactions: ${top}`,
      );
    } else if (item.kind === "database_record") {
      const summary = item.snapshot.sections.map((s) => `${s.title}: ${s.text}`).join(" | ");
      blocks.push(
        `[${tag}] ${item.snapshot.source}:${item.snapshot.id} (${item.snapshot.title})\n${summary.slice(0, 1200)}`,
      );
    }
  }
  return blocks.join("\n\n");
}

// ── Phase 6 Step 1: Revision Coordinator (Plan & Dispositions) ──

async function planRevision(opts: {
  question: string;
  sections: WrittenSection[];
  taggedSections: WrittenSection[];
  expectedTitles: string[];
  requiredIssues: NumberedReviewIssue[];
  taggedCodeIssues: string[];
  handoff: WriterHandoff;
  config: LlmProvider;
  ctx: ToolContext;
  drConfig: DeepResearchConfig;
  domainSources: DomainSourceScope;
  revisionShortTags: ShortTagRegistry;
  evidenceRegistry: Map<string, DrEvidenceItem>;
  signal?: AbortSignal;
  outline?: PersistedWriterOutline;
}): Promise<{ dispositions: RevisionDisposition[]; sectionTasks: ResolvedSectionEditTask[] }> {
  const {
    question,
    sections,
    taggedSections,
    expectedTitles,
    requiredIssues,
    taggedCodeIssues,
    handoff,
    config,
    ctx,
    drConfig,
    domainSources,
    revisionShortTags,
    evidenceRegistry,
    signal,
    outline,
  } = opts;
  const emit = ctx.emitDrEvent ?? ctx.write;
  const fullDraft = taggedSections.map((s) => s.text).join("\n\n");
  const taggedReviewerIssues = convertCanonicalCitationsToRevisionTags(
    formatReviewIssues(requiredIssues),
    revisionShortTags,
    evidenceRegistry,
  );

  const verifyRecordNote = domainSources.clinicalRegulatory
    ? ", or with the record's own tool for a registry, regulator or database claim"
    : domainSources.scientificDatabase
      ? ", or with get_database_record for a database claim"
      : "";

  const userMessage = [
    `# Task: Plan Targeted Revision (Step 1 Coordinator)`,
    ``,
    `## Research Question`,
    question,
    ``,
    `## Report Structure Map`,
    formatOutlineMap(sections, outline),
    `Valid exact section titles for sectionTasks: ${expectedTitles.map((t) => `"${t}"`).join(", ")}`,
    ``,
    `## Full Report Draft`,
    fullDraft,
    ``,
    `## Required Reviewer Issues`,
    taggedReviewerIssues,
    ``,
    `## Code-Level Blocking Findings`,
    taggedCodeIssues.length > 0 ? taggedCodeIssues.map((issue, i) => `- C${i + 1}: ${issue}`).join("\n") : "(None.)",
    ``,
    `## Unresolved Source Limitations`,
    formatUnresolvedSourceClaims(handoff),
    ``,
    `## Shared Evidence Unit Map`,
    formatEvidenceUnitMap(evidenceRegistry),
    ``,
    ...sourceActivitySection(
      "## Source Activity Recorded by Code",
      formatRunSourceActivity(question, ctx, sections.map((s) => s.text).join("\n\n")),
      "A source you query during this verification is recorded for the final abstract.",
    ),
    `## Instructions`,
    `1. Verify every validate_before_edit issue with search_library / read_paper${verifyRecordNote}. Retrieve any replacement evidence needed now so its [E#] tags can be cited in sectionTasks.`,
    `2. Resolve all cross-section redundancy and OUTLINE-LEVEL CONFLICT issues by assigning one primary owner section to retain the full result and secondary sections to delete repetition and keep at most a brief qualitative callback.`,
    `3. The fixed todo item "${DISPOSITIONS_ITEM_ID}" is already installed; do NOT call manage_todo(plan). Call manage_todo(check) on item "${DISPOSITIONS_ITEM_ID}" with JSON:`,
    `   {"dispositions": [{"issueId": "R1", "status": "accepted" | "rejected" | "unresolved", "rationale": "...", "requiresEdit": true, "targetSections": ["exact section title"]}], "sectionTasks": [{"sectionTitle": "exact section title", "issueIds": ["R1"], "instructions": "concrete non-overlapping single-chapter instructions", "allowedBlockRemovals": []}]}`,
    `   Keep each rationale <= 2 sentences and each chapter's instructions <= 5 short bullets (do not draft prose paragraphs; workers already see their assigned reviewer issues).`,
    `4. Include one disposition for EVERY required issue (${requiredIssues.map((i) => i.id).join(", ")}). Include ONLY sections that actually require edits in sectionTasks. Do NOT write revised Markdown prose.`,
  ].join("\n");

  const revisionTodo = new TodoState();
  revisionTodo.initializeFixedPlan([
    {
      id: DISPOSITIONS_ITEM_ID,
      description: dispositionsItemDescription(requiredIssues.map((issue) => issue.id)),
    },
  ]);

  let validatedDispositions: RevisionDisposition[] = [];
  let validatedTasks: ResolvedSectionEditTask[] = [];

  const plannerCtx: ToolContext = {
    ...ctx,
    todoState: revisionTodo,
    todoOutputValidator: (itemId: string, output: Record<string, unknown>) => {
      if (itemId !== DISPOSITIONS_ITEM_ID) return output;
      const parsed = readRevisionPlan(output);
      const missing = issuesWithoutDisposition(requiredIssues, parsed.dispositions);
      if (missing.length > 0) {
        throw new Error(
          `Missing dispositions for required issue(s): ${missing.join(", ")}. Submit one disposition for every required issue.`,
        );
      }
      const normalizedTasks = resolveAndMergePlannerTasks(parsed.sectionTasks, sections, expectedTitles);
      const needsEdits = taggedCodeIssues.length > 0 || parsed.dispositions.some((d) => d.requiresEdit);
      if (needsEdits && normalizedTasks.length === 0) {
        throw new Error(
          `At least one sectionTasks entry is required because code-level findings exist or at least one disposition has requiresEdit=true`,
        );
      }
      validatedDispositions = parsed.dispositions;
      validatedTasks = normalizedTasks;
      return { dispositions: parsed.dispositions, sectionTasks: normalizedTasks };
    },
    agentId: "revision-planner",
    shortTagRegistry: revisionShortTags,
    searchLibraryPolicy: WRITER_SEARCH_LIBRARY_POLICY,
    signal,
  };
  emitTodoPlan(emit, plannerCtx.agentId, revisionTodo);

  const result = await runAgentLoop({
    systemPrompt: buildRevisionPlannerPrompt(domainSources),
    userMessage,
    tools: resolveTools(WRITER_TOOLS),
    config,
    ctx: plannerCtx,
    maxSteps: Math.min(drConfig.maxWriterSteps, 12),
    terminalTools: [],
    executeTool,
    summaryPrompt: false,
  });

  emit("dr_agent_done", { agentId: plannerCtx.agentId, stats: result.stats });

  if (!revisionTodo.isComplete()) {
    const recovered = tryExtractPlanJsonFromText(result.lastResponse?.text);
    if (recovered != null) {
      try {
        validatedTasks = resolveAndMergePlannerTasks(recovered.sectionTasks, sections, expectedTitles);
        validatedDispositions = recovered.dispositions;
      } catch {
        // Fall through to deterministic fallback below.
      }
    }
    const stillMissing = issuesWithoutDisposition(requiredIssues, validatedDispositions);
    const needsFallback =
      stillMissing.length > 0 ||
      ((taggedCodeIssues.length > 0 || validatedDispositions.some((d) => d.requiresEdit)) &&
        validatedTasks.length === 0);
    if (needsFallback) {
      const fallback = synthesizeFallbackPlan(requiredIssues, sections, expectedTitles, validatedDispositions);
      validatedDispositions = fallback.dispositions;
      validatedTasks = mergeResolvedTasks([...validatedTasks, ...fallback.sectionTasks]);
      log.warn(
        { module: "Writer" },
        `Revision planner exited without completing dispositions todo (${result.reason}); synthesized fallback plan for ${validatedTasks.length} section(s)`,
      );
    }
  }

  const revisionTags = revisionShortTags.toCanonicalMap();
  const remappedDispositions = validatedDispositions.map((d) => ({
    ...d,
    rationale: remapShortCitations(d.rationale, revisionTags),
  }));
  emit("dr_progress", { phase: "revision_dispositions", dispositions: remappedDispositions });

  const undisposed = issuesWithoutDisposition(requiredIssues, remappedDispositions);
  if (undisposed.length > 0) {
    log.warn({ module: "Writer" }, `Revision planner recorded no disposition for ${undisposed.join(", ")}`);
  }

  return { dispositions: remappedDispositions, sectionTasks: validatedTasks };
}

// ── Phase 6 Step 2: Parallel Single-Chapter Revisers ────────

async function reviseSectionsParallel(opts: {
  question: string;
  sections: WrittenSection[];
  taggedSections: WrittenSection[];
  expectedTitles: string[];
  sectionTasks: ResolvedSectionEditTask[];
  requiredIssues: NumberedReviewIssue[];
  handoff: WriterHandoff;
  config: LlmProvider;
  ctx: ToolContext;
  drConfig: DeepResearchConfig;
  domainSources: DomainSourceScope;
  revisionShortTags: ShortTagRegistry;
  evidenceRegistry: Map<string, DrEvidenceItem>;
  signal?: AbortSignal;
  outline?: PersistedWriterOutline;
}): Promise<{ sections: WrittenSection[]; changedTitles: string[] }> {
  const {
    question,
    sections,
    taggedSections,
    expectedTitles,
    sectionTasks,
    requiredIssues,
    handoff,
    config,
    ctx,
    drConfig,
    domainSources,
    revisionShortTags,
    evidenceRegistry,
    signal,
    outline,
  } = opts;
  const emit = ctx.emitDrEvent ?? ctx.write;
  const outlineMap = formatOutlineMap(sections, outline);
  const limitationsText = formatUnresolvedSourceClaims(handoff);
  const evidenceUnitMap = formatEvidenceUnitMap(evidenceRegistry);
  const allSectionTitles = sections.map((s) => s.title);
  const issueTableSections = sectionsWithTableIssues(requiredIssues);
  const issueBoxSections = sectionsWithBoxIssues(requiredIssues);
  const issueFigureSections = sectionsWithFigureIssues(requiredIssues);
  const internalPrefixList = [
    "ctx-...",
    "meta-...",
    ...(domainSources.databaseTool ? ["db-..."] : []),
    ...(domainSources.clinicalRegulatory ? ["nct-...", "fda-..."] : []),
  ].join(", ");

  const batchAbort = new AbortController();
  const workerSignal = signal == null ? batchAbort.signal : AbortSignal.any([signal, batchAbort.signal]);
  let outage: ServiceDownError | null = null;
  const revisedByIndex = new Map<number, WrittenSection>();
  let totalWorkerToolCalls = 0;

  const reviseOneSection = async (task: ResolvedSectionEditTask, position: number): Promise<void> => {
    const secIdx = task.sectionIndex;
    const origSection = sections[secIdx];
    const taggedOriginalSection = taggedSections[secIdx];
    const expectedTitle = expectedTitles[secIdx];
    if (origSection == null || taggedOriginalSection == null || expectedTitle == null) return;

    const workerAgentId = `revision-section-${secIdx + 1}`;
    const workerShortTags = cloneShortTagRegistry(revisionShortTags);
    const plannedSubsections = outline?.sections[secIdx]?.subsections?.map((sub) => sub.title);
    const hasSubsections = (plannedSubsections?.length ?? 0) > 0;
    const hierarchy: HeadingHierarchyOptions = {
      forbidH3: sections.length >= 2 && (secIdx === 0 || secIdx === sections.length - 1),
      expectedSubsections: plannedSubsections,
    };

    const comparableTarget = comparableFigureTitle(expectedTitle);
    const allowedTables = new Set(issueTableSections);
    if (task.allowedBlockRemovals.includes("table")) allowedTables.add(comparableTarget);
    const allowedBoxes = new Set(issueBoxSections);
    if (task.allowedBlockRemovals.includes("box")) allowedBoxes.add(comparableTarget);
    const allowedFigures = new Set(issueFigureSections);
    if (task.allowedBlockRemovals.includes("figure")) allowedFigures.add(comparableTarget);

    const taskIssueSet = new Set(task.issueIds);
    const relatedRequiredIssues = requiredIssues.filter((issue) => taskIssueSet.has(issue.id));
    const taggedRelatedIssues =
      relatedRequiredIssues.length > 0
        ? convertCanonicalCitationsToRevisionTags(
            formatReviewIssues(relatedRequiredIssues),
            workerShortTags,
            evidenceRegistry,
          )
        : "";
    const extraEvidenceText = formatCoordinatorReferencedEvidence(
      task.instructions,
      taggedOriginalSection.text,
      workerShortTags,
      evidenceRegistry,
    );

    const removalNotice =
      task.allowedBlockRemovals.length > 0
        ? `Authorized embedded block removals for this chapter: ${task.allowedBlockRemovals.join(", ")}. Preserve all other existing tables, figures, and callout boxes verbatim.`
        : `Authorized embedded block removals: none. Preserve EVERY existing Markdown table, Mermaid figure, and callout box in this chapter verbatim.`;

    const userMessage = [
      `# Shared Revision Context (read-only across chapters)`,
      ``,
      `## Research Question`,
      question,
      ``,
      `## Read-Only Report Structure Map (context only)`,
      outlineMap,
      ``,
      `## Unresolved Source Limitations`,
      limitationsText,
      ``,
      `## Shared Evidence Unit Map`,
      evidenceUnitMap,
      ``,
      `# Assigned Chapter Task: "## ${expectedTitle}"`,
      `Target section: ${expectedTitle}`,
      `Issue IDs: ${task.issueIds.length > 0 ? task.issueIds.join(", ") : "(code-level repair)"}`,
      removalNotice,
      ``,
      `### Coordinator Instructions (authoritative for this chapter)`,
      task.instructions,
      ...(taggedRelatedIssues.length > 0
        ? [
            ``,
            `### Related Reviewer Issue Context (for anchors & maxEditScope; Coordinator instructions above govern cross-section ownership)`,
            taggedRelatedIssues,
          ]
        : []),
      ...(extraEvidenceText.length > 0
        ? [``, `## Additional Verified Evidence Referenced by Coordinator`, extraEvidenceText]
        : []),
      ``,
      `## Current Draft of "## ${expectedTitle}" (tagged with [E#])`,
      taggedOriginalSection.text,
      ``,
      `## Output Rules`,
      `- Return ONLY "## ${expectedTitle}"${hasSubsections ? ` (or ONLY the changed ### subsection(s) under "## ${expectedTitle}"; untouched ### subsections and chapter lead are preserved verbatim by code)` : ""}.`,
      `- No preamble, no change summary, and no other chapters.`,
      `- Use only short [E#] tags present in this chapter, in the Coordinator's task, or returned by evidence tools. Never type internal canonical IDs (${internalPrefixList}).`,
      `- Keep each [E#] tag attached to the exact sentence it supports, keep the original report language, and preserve all planned ### headings verbatim (never rename a planned heading, never use ####, and never add ### to opening or closing chapters).`,
    ].join("\n");

    const workerCtx: ToolContext = {
      ...ctx,
      todoState: undefined,
      todoOutputValidator: undefined,
      agentId: workerAgentId,
      shortTagRegistry: workerShortTags,
      searchLibraryPolicy: WRITER_SEARCH_LIBRARY_POLICY,
      signal: workerSignal,
    };

    const discardSection = (reason: string): void => {
      log.error(
        { module: "Writer" },
        `Revision for section "${origSection.title}" discarded, original kept verbatim: ${reason}`,
      );
      emit("dr_progress", { phase: "revision_discarded", sectionTitle: origSection.title, reason });
    };

    try {
      const staggerMs = revisionWorkerStaggerMs(position, drConfig.maxParallelAgents);
      if (staggerMs > 0) await abortableSleep(staggerMs, workerSignal);

      const result = await runAgentLoop({
        systemPrompt: buildSectionRevisionPrompt(domainSources),
        userMessage,
        tools: resolveTools(WRITER_SECTION_TOOLS),
        config,
        ctx: workerCtx,
        maxSteps: drConfig.maxWriterSteps,
        terminalTools: [],
        executeTool,
        preSummaryPrompt: buildSectionRevisionProsePrompt(expectedTitle, hasSubsections),
        preSummaryValidator: async (text) => {
          const stripped = stripSingleSectionRevisionPreamble(text, expectedTitle, hierarchy.expectedSubsections);
          const expanded = expandSingleSectionSubsectionPatches(stripped, taggedOriginalSection);
          if (expanded.error != null) return expanded.error;
          const validated = validateSingleRevisedSection(expanded.text, expectedTitle, hierarchy);
          if (validated.issue != null || validated.text == null) return validated.issue;

          const droppedTables = tablesDroppedByRevision([origSection], validated.text, allowedTables);
          if (droppedTables.length > 0) {
            return `the revised section "${droppedTables[0]}" lost the Markdown table the original carried and no edit task authorized removing it. Keep the table and its caption, and edit the prose around it`;
          }
          const droppedBoxes = boxesDroppedByRevision([origSection], validated.text, allowedBoxes);
          if (droppedBoxes.length > 0) {
            return `the revised section "${droppedBoxes[0]}" lost the callout box the original carried and no edit task authorized removing it. Keep the callout box, and edit the prose around it`;
          }
          const droppedFigures = figuresDroppedByRevision([origSection], validated.text, allowedFigures);
          if (droppedFigures.length > 0) {
            return `the revised section "${droppedFigures[0]}" lost the figure the original carried and no edit task authorized removing it. Keep the figure and its caption, and edit the prose around it`;
          }
          const bracketedRefs = findBracketedSectionCrossReferences(
            [{ title: origSection.title, text: validated.text }],
            allSectionTitles,
          );
          if (bracketedRefs.length > 0) {
            return `bracketed section-name pseudo-citations are forbidden (${bracketedRefs.join(" | ")}). Replace each with direct prose and an evidence citation [E#] where needed`;
          }
          return null;
        },
        summaryPrompt: false,
      });

      totalWorkerToolCalls += result.stats.toolCalls;
      emit("dr_agent_done", { agentId: workerAgentId, stats: result.stats });

      if (result.proseResponse == null && result.proseError != null) {
        discardSection(result.proseError);
        return;
      }
      const validated = extractValidatedSingleSectionFromMessages(
        result.messages,
        taggedOriginalSection,
        expectedTitle,
        hierarchy,
        result.proseResponse?.text,
      );
      if (validated.issue != null || validated.text == null) {
        discardSection(validated.issue ?? result.proseError ?? "no validated section prose");
        return;
      }

      let remapped: string;
      try {
        remapped = remapShortCitationsStrict(
          validated.text,
          workerShortTags,
          evidenceRegistry,
          `Revised section "${origSection.title}"`,
        );
      } catch (err) {
        discardSection(err instanceof Error ? err.message : String(err));
        return;
      }

      if (!sectionProseIsComplete(remapped)) {
        discardSection("remapped section prose is incomplete");
        return;
      }
      if (!sectionHasSingleExpectedH2(remapped, origSection.title)) {
        discardSection(`remapped section H2 does not match "${origSection.title}"`);
        return;
      }

      const normalized = normalizeSectionHeading(remapped, secIdx, origSection.title);
      const deduped = hasSubsections ? deduplicateChapterBilingualAbbreviations(normalized) : normalized;
      const settledBlocks = await settleEmbeddedBlocks(deduped);
      if (settledBlocks.issue != null) {
        log.warn(
          { module: "Writer" },
          `Revised section "${origSection.title}" keeps a block problem: ${settledBlocks.issue}`,
        );
      }
      revisedByIndex.set(secIdx, { ...origSection, text: settledBlocks.text });
    } catch (err) {
      if (signal?.aborted === true) throw err;
      const stoppedByOutage = batchAbort.signal.aborted;
      if (err instanceof ServiceDownError) {
        outage ??= err;
        batchAbort.abort(err);
        return;
      }
      if (!stoppedByOutage) {
        discardSection(err instanceof Error ? err.message : String(err));
      }
    }
  };

  await pMap(sectionTasks, reviseOneSection, {
    concurrency: Math.max(1, drConfig.maxParallelAgents),
  });
  if (outage != null) throw outage;

  const changedTitles: string[] = [];
  const merged = sections.map((orig, index) => {
    const revised = revisedByIndex.get(index);
    if (revised != null) {
      changedTitles.push(orig.title);
      return revised;
    }
    return { ...orig, text: normalizeSectionHeading(orig.text, index, orig.title) };
  });

  log.info(
    { module: "Writer" },
    `Revision: ${changedTitles.length}/${sectionTasks.length} targeted section(s) revised, ${sections.length - changedTitles.length} kept original (${totalWorkerToolCalls} worker tool calls)`,
  );
  return { sections: merged, changedTitles };
}

// ── Phase 6 Entry Point: Targeted Revision ──────────────────

export async function runTargetedRevision(
  question: string,
  sections: WrittenSection[],
  requiredIssues: NumberedReviewIssue[],
  codeIssues: string[],
  handoff: WriterHandoff,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  domainSources: DomainSourceScope,
  signal?: AbortSignal,
  outline?: PersistedWriterOutline,
): Promise<RevisionOutcome> {
  const evidenceRegistry = ctx.evidenceRegistry;
  if (evidenceRegistry == null) throw new Error("Revision requires the shared evidence registry");

  const revisionShortTags = new ShortTagRegistry();
  const taggedSections: WrittenSection[] = sections.map((section) => ({
    ...section,
    text: convertCanonicalCitationsToRevisionTags(section.text, revisionShortTags, evidenceRegistry),
  }));
  const taggedCodeIssues = codeIssues.map((issue) =>
    convertCanonicalCitationsToRevisionTags(issue, revisionShortTags, evidenceRegistry),
  );
  const expectedTitles = revisionHeadingTitles(sections);
  const deterministicCodeTasks = buildCodeOnlySectionTasks(sections, taggedCodeIssues, evidenceRegistry);

  let dispositions: RevisionDisposition[] = [];
  let sectionTasks: ResolvedSectionEditTask[];

  if (requiredIssues.length === 0) {
    // Path A: pure code-level invariant repair — skip Step 1 LLM coordinator.
    sectionTasks = deterministicCodeTasks;
  } else {
    // Path B: Step 1 revision coordinator verifies issues, emits dispositions, and decomposes tasks.
    const planned = await planRevision({
      question,
      sections,
      taggedSections,
      expectedTitles,
      requiredIssues,
      taggedCodeIssues,
      handoff,
      config,
      ctx,
      drConfig,
      domainSources,
      revisionShortTags,
      evidenceRegistry,
      signal,
      outline,
    });
    dispositions = planned.dispositions;
    sectionTasks = mergeResolvedTasks([...planned.sectionTasks, ...deterministicCodeTasks]);
  }

  if (sectionTasks.length === 0) {
    log.info({ module: "Writer" }, `Revision verified that no targeted section change is required`);
    return { sections, dispositions, changedTitles: [], unappliedIssueIds: [] };
  }

  const { sections: merged, changedTitles } = await reviseSectionsParallel({
    question,
    sections,
    taggedSections,
    expectedTitles,
    sectionTasks,
    requiredIssues,
    handoff,
    config,
    ctx,
    drConfig,
    domainSources,
    revisionShortTags,
    evidenceRegistry,
    signal,
    outline,
  });

  const changedNorms = new Set(changedTitles.map(normalizedSectionTitle));
  const plannedTargetsByIssue = new Map<string, string[]>();
  for (const task of sectionTasks) {
    const origTitle = sections[task.sectionIndex]?.title ?? task.sectionTitle;
    for (const issueId of task.issueIds) {
      const list = plannedTargetsByIssue.get(issueId) ?? [];
      list.push(origTitle);
      plannedTargetsByIssue.set(issueId, list);
    }
  }
  const requiredById = new Map(requiredIssues.map((issue) => [issue.id, issue]));
  const unappliedIssueIds: string[] = [];
  for (const disposition of dispositions) {
    if (disposition.status !== "accepted" || !disposition.requiresEdit) continue;
    const planned = plannedTargetsByIssue.get(disposition.issueId) ?? [];
    const fallbackTargets =
      disposition.targetSections.length > 0
        ? disposition.targetSections
        : (() => {
            const issue = requiredById.get(disposition.issueId);
            return issue != null ? issueBodySections(issue) : [];
          })();
    const targets = planned.length > 0 ? planned : fallbackTargets;
    if (!targets.some((title) => changedNorms.has(normalizedSectionTitle(title)))) {
      unappliedIssueIds.push(disposition.issueId);
    }
  }

  return { sections: merged, dispositions, changedTitles, unappliedIssueIds };
}
