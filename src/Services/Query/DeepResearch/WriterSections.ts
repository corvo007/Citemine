/** Writer phase 2: sequential top-level section writing, and each chapter's lead. */

import { runAgentLoop } from "@/Services/Query/DeepResearch/AgentLoop";
import { type ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { WRITER_SECTION_TOOLS, resolveTools } from "@/Services/Query/DeepResearch/ToolSpecs";
import { executeTool } from "@/Services/Query/DeepResearch/Tools";
import { searchedLibraries } from "@/Services/Query/DeepResearch/PaperTools";
import type {
  DeepResearchConfig,
  OutlineSubsection,
  PersistedOutlineSection,
  PersistedWriterOutline,
  WriterHandoff,
} from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import {
  buildWriterSectionPrompt,
  CHAPTER_LEAD_PROSE_PROMPT,
  FIGURE_FORMAT_GUIDE,
  SECTION_PROSE_PROMPT,
} from "@/Services/Query/DeepResearch/WriterPrompts";
import { HANDOFF_START } from "@/Lib/Report/WriterFences";
import {
  buildSectionPaperInventory,
  type OutlineInventoryPrefetch,
} from "@/Services/Query/DeepResearch/SectionInventory";
import {
  countFigures,
  extractFigures,
  hasMarkdownTable,
  MAX_FIGURES_PER_REPORT,
  missingTableCaptionIssue,
} from "@/Lib/Report/Figures";
import { settleEmbeddedBlocks } from "@/Lib/Report/EmbeddedBlocks";
import { canonicalCitationRegex, remapShortCitations } from "@/Lib/Report/CitationRepair";
import { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { log } from "@/Lib/Logger";
import { buildPositionalTaskInstructions, type SectionPosition } from "@/Services/Query/DeepResearch/WriterMaterials";
import type { DomainSourceScope } from "@/Services/Query/DeepResearch/SourceActivity";
import {
  deduplicateChapterBilingualAbbreviations,
  normalizeSectionHeading,
  validateChapterLeadProse,
  validateWriterSectionProse,
  type WrittenSection,
} from "@/Lib/Report/SectionProse";
import { WriterCitationInvariantError, remapShortCitationsStrict } from "@/Lib/Report/CitationMapping";
import { handoffWithoutUnavailable } from "@/Lib/Report/WriterHandoff";
import {
  buildSharedSectionPrefix,
  computeEvidenceCoverage,
  countAllPlannedFiguresBefore,
  extractMatchedUnitFromMessages,
  formatLengthGuide,
  formatTableTaskInstruction,
  mergeEvidenceCoverage,
  type SectionWriteResult,
  WRITER_EVIDENCE_TOOLS,
  WRITER_SEARCH_LIBRARY_POLICY,
} from "@/Services/Query/DeepResearch/WriterSectionShared";
import { writeSubsections } from "@/Services/Query/DeepResearch/WriterSubsections";

async function writeSingleSection(
  question: string,
  handoff: WriterHandoff,
  outline: PersistedWriterOutline,
  previousSections: WrittenSection[],
  currentSection: PersistedOutlineSection,
  sectionIndex: number,
  position: SectionPosition,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  domainSources: DomainSourceScope,
  signal?: AbortSignal,
  prevSectionHandoff?: string,
  inventoryPrefetch?: OutlineInventoryPrefetch,
): Promise<SectionWriteResult> {
  const sharedPrefix = buildSharedSectionPrefix(question, handoff, outline, previousSections, domainSources);
  const paperInventory = await (inventoryPrefetch?.get(sectionIndex) ??
    buildSectionPaperInventory(currentSection, searchedLibraries(ctx), signal));
  const figuresUsed = countFigures(previousSections.map((s) => s.text));
  const figureBudgetLeft = Math.max(0, MAX_FIGURES_PER_REPORT - figuresUsed);
  const plannedFigure = currentSection.figure;
  const targetWords = currentSection.words ?? (position === "opening" ? 600 : 750);

  const userMessage = [
    sharedPrefix,
    ``,
    `# Your Task: Write "${currentSection.title}"`,
    `Exact output contract: the first content line MUST be exactly:`,
    `## ${currentSection.title}`,
    `Do not shorten, paraphrase, renumber, or omit that heading. After the section, output ${HANDOFF_START} on its own line and then the handoff note.`,
    `Argument direction: ${currentSection.direction}`,
    formatLengthGuide(question, targetWords),
    `Citation breadth: cite all independent retrieved studies supporting a shared claim together ([E3][E7][E12]), and use tables or grouped sentences rather than listing family members clause by clause.`,
    formatTableTaskInstruction(currentSection.table),
    plannedFigure != null
      ? `Figure: this section carries Figure ${countAllPlannedFiguresBefore(outline.sections, sectionIndex)} of the report, a ${plannedFigure.type} that shows: ${plannedFigure.shows}.\n${FIGURE_FORMAT_GUIDE}`
      : figureBudgetLeft > 0
        ? `Figure: none is planned for this section. Draw one only if its argument turns out to depend on a visual structure (a timeline, two independent continuous axes, or a branching cascade) that prose and tables cannot convey (${figuresUsed} of ${MAX_FIGURES_PER_REPORT} used so far).`
        : `Figure: none is planned and the report's budget of ${MAX_FIGURES_PER_REPORT} is spent. Use prose and tables only.`,
    ...buildPositionalTaskInstructions(position, handoff.unresolvedSourceClaims),
    ``,
    ...(paperInventory.length > 0
      ? [
          `# Library Papers Matching This Section`,
          `Metadata only. Read pinned anchor papers first with read_paper or search_library(paperIds) before citing.`,
          paperInventory,
          ``,
        ]
      : []),
    ...(prevSectionHandoff != null && prevSectionHandoff.length > 50
      ? [`# Previous Section Writer's Notes`, prevSectionHandoff, ``]
      : []),
  ].join("\n");

  const sectionShortTags = new ShortTagRegistry();
  const sectionCtx: ToolContext = {
    ...ctx,
    todoState: undefined,
    agentId: `writer-section-${sectionIndex + 1}`,
    shortTagRegistry: sectionShortTags,
    searchLibraryPolicy: WRITER_SEARCH_LIBRARY_POLICY,
    signal,
  };

  const result = await runAgentLoop({
    systemPrompt: buildWriterSectionPrompt(domainSources),
    userMessage,
    tools: resolveTools(WRITER_SECTION_TOOLS),
    config,
    ctx: sectionCtx,
    maxSteps: drConfig.maxWriterSteps,
    terminalTools: [],
    executeTool,
    preSummaryPrompt: SECTION_PROSE_PROMPT,
    summaryPrompt: false,
    requiredAnyTools: [...WRITER_EVIDENCE_TOOLS],
    preSummaryValidator: async (text) => {
      const prose = validateWriterSectionProse(text, currentSection.title, {
        forbidH3: position !== "body",
      });
      if (prose.issue != null || prose.text == null) return prose.issue;
      if (currentSection.table != null && !hasMarkdownTable(prose.text)) {
        return `the outline assigns this section a Markdown table (${currentSection.table}). Build the table with a standalone bold caption line above it (**表 1. ...** or **Table 1. ...**) and move row numbers into it`;
      }
      if (hasMarkdownTable(prose.text)) {
        const tableCaptionIssue = missingTableCaptionIssue(prose.text);
        if (tableCaptionIssue != null) return tableCaptionIssue;
      }
      // What the section must contain is still binary. How its figures, tables and boxes are built
      // is settled afterwards without a rewrite (Lib/Report/EmbeddedBlocks).
      if (plannedFigure != null && extractFigures(prose.text).length === 0) {
        return `the outline assigns this section a ${plannedFigure.type} figure that shows: ${plannedFigure.shows}. Draw it as a \`\`\`mermaid block with a cited caption paragraph`;
      }
      return null;
    },
  });

  if (sectionShortTags.size === 0) {
    throw new WriterCitationInvariantError(`Section "${currentSection.title}" completed without cite-ready evidence`);
  }
  const firstEvidenceIdx = result.messages.findIndex(
    (m) => m.role === "tool" && WRITER_EVIDENCE_TOOLS.includes(m.name as (typeof WRITER_EVIDENCE_TOOLS)[number]),
  );
  if (firstEvidenceIdx < 0) {
    throw new WriterCitationInvariantError(`Section "${currentSection.title}" has no evidence-tool result`);
  }

  const { proseText, handoffNote } = extractMatchedUnitFromMessages(
    result.messages,
    firstEvidenceIdx,
    (content) => validateWriterSectionProse(content, currentSection.title, { forbidH3: position !== "body" }),
    `Section "${currentSection.title}"`,
    500,
    result.proseError,
    result.proseResponse?.text,
  );

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: sectionCtx.agentId, stats: result.stats });

  if (ctx.evidenceRegistry == null) throw new Error("Writer section requires the shared evidence registry");
  let sectionText = remapShortCitationsStrict(
    proseText,
    sectionShortTags,
    ctx.evidenceRegistry,
    `Section "${currentSection.title}"`,
  );
  sectionText = normalizeSectionHeading(sectionText, sectionIndex, currentSection.title);
  const settledBlocks = await settleEmbeddedBlocks(sectionText, {
    maxFigures: plannedFigure == null ? Math.max(0, MAX_FIGURES_PER_REPORT - figuresUsed) : undefined,
  });
  sectionText = settledBlocks.text;
  if (settledBlocks.issue != null) {
    log.warn({ module: "Writer" }, `Section "${currentSection.title}" keeps a block problem: ${settledBlocks.issue}`);
  }

  log.info(
    { module: "Writer" },
    `Section "${currentSection.title}" done: ${sectionText.length} chars${handoffNote.length > 0 ? `, handoff: ${handoffNote.length} chars` : ""}, ${result.stats.steps} steps, ${result.stats.toolCalls} tool calls`,
  );

  return {
    text: sectionText,
    handoffNote,
    readerHandoff: remapShortCitations(handoffWithoutUnavailable(handoffNote), sectionShortTags.toCanonicalMap()),
    evidenceCoverage: computeEvidenceCoverage(sectionText, sectionShortTags, ctx.evidenceRegistry),
  };
}

async function writeChapterLead(
  question: string,
  sharedPrefix: string,
  currentSection: PersistedOutlineSection,
  sectionIndex: number,
  subsections: readonly OutlineSubsection[],
  config: LlmProvider,
  ctx: ToolContext,
  domainSources: DomainSourceScope,
  signal?: AbortSignal,
  prevSectionHandoff?: string,
  inventoryPrefetch?: OutlineInventoryPrefetch,
): Promise<SectionWriteResult> {
  const leadAgentId = `writer-section-${sectionIndex + 1}-lead`;
  const leadInventory = await (inventoryPrefetch?.get(sectionIndex) ??
    buildSectionPaperInventory(currentSection, searchedLibraries(ctx), signal));
  const subList = subsections.map((sub, j) => `${j + 1}. ### ${sub.title}: ${sub.direction}`).join("\n");
  const isCjk = /[\u3400-\u9fff]/u.test(question);

  const userMessage = [
    sharedPrefix,
    ``,
    `# Your Task: Write Chapter Lead for "## ${currentSection.title}"`,
    `Exact output contract: start with:`,
    `## ${currentSection.title}`,
    `Write ONLY 1 cohesive opening bridge paragraph (${isCjk ? "160-320 Chinese characters" : "100-200 words"}), optionally followed by ${HANDOFF_START} and terminology/scope notes, that:`,
    `- connects smoothly from the previous chapter,`,
    `- defines shared bilingual terms/abbreviations once using exact corpus terminology,`,
    `- states the chapter's core analytical claim along the comparison axis (with [E#] citations from your read anchor/overview paper), and`,
    `- frames how the subsections divide the problem (do NOT write ### headings or pre-empt subsection details):`,
    subList,
    `Chapter direction: ${currentSection.direction}`,
    ...(leadInventory.length > 0
      ? [
          ``,
          `# Library Papers Matching This Chapter`,
          `Inspect 1-2 pinned anchor or overview papers quickly via read_paper / search_library to verify exact terms and [E#] citations:`,
          leadInventory,
        ]
      : []),
    ...(prevSectionHandoff != null && prevSectionHandoff.length > 50
      ? [``, `# Previous Chapter Writer's Notes`, prevSectionHandoff]
      : []),
  ].join("\n");

  const leadShortTags = new ShortTagRegistry();
  const leadCtx: ToolContext = {
    ...ctx,
    todoState: undefined,
    agentId: leadAgentId,
    shortTagRegistry: leadShortTags,
    searchLibraryPolicy: WRITER_SEARCH_LIBRARY_POLICY,
    signal,
  };

  const result = await runAgentLoop({
    systemPrompt: buildWriterSectionPrompt(domainSources),
    userMessage,
    tools: resolveTools(WRITER_SECTION_TOOLS),
    config,
    ctx: leadCtx,
    maxSteps: 3,
    terminalTools: [],
    executeTool,
    preSummaryPrompt: CHAPTER_LEAD_PROSE_PROMPT,
    summaryPrompt: false,
    requiredAnyTools: [...WRITER_EVIDENCE_TOOLS],
    preSummaryValidator: (text) => validateChapterLeadProse(text, currentSection.title).issue,
  });

  if (leadShortTags.size === 0) {
    throw new WriterCitationInvariantError(
      `Chapter lead "${currentSection.title}" completed without cite-ready evidence`,
    );
  }
  const firstEvidenceIdx = result.messages.findIndex(
    (m) => m.role === "tool" && WRITER_EVIDENCE_TOOLS.includes(m.name as (typeof WRITER_EVIDENCE_TOOLS)[number]),
  );
  if (firstEvidenceIdx < 0) {
    throw new WriterCitationInvariantError(`Chapter lead "${currentSection.title}" has no evidence-tool result`);
  }
  const { proseText, handoffNote } = extractMatchedUnitFromMessages(
    result.messages,
    firstEvidenceIdx,
    (content) => validateChapterLeadProse(content, currentSection.title),
    `Chapter lead "${currentSection.title}"`,
    80,
    result.proseError,
    result.proseResponse?.text,
  );

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: leadAgentId, stats: result.stats });

  if (ctx.evidenceRegistry == null) throw new Error("Writer chapter lead requires the shared evidence registry");
  const remapped = remapShortCitationsStrict(
    proseText,
    leadShortTags,
    ctx.evidenceRegistry,
    `Chapter lead "${currentSection.title}"`,
  );
  const normalized = normalizeSectionHeading(remapped, sectionIndex, currentSection.title);

  return {
    text: normalized,
    handoffNote,
    readerHandoff: remapShortCitations(handoffWithoutUnavailable(handoffNote), leadShortTags.toCanonicalMap()),
    evidenceCoverage: computeEvidenceCoverage(normalized, leadShortTags, ctx.evidenceRegistry),
  };
}

export async function writeSectionWithAgentLoop(
  question: string,
  handoff: WriterHandoff,
  outline: PersistedWriterOutline,
  previousSections: WrittenSection[],
  currentSection: PersistedOutlineSection,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  domainSources: DomainSourceScope,
  signal?: AbortSignal,
  prevSectionHandoff?: string,
  inventoryPrefetch?: OutlineInventoryPrefetch,
): Promise<SectionWriteResult> {
  const sectionIndex = (outline.sections as readonly PersistedOutlineSection[]).indexOf(currentSection);
  const position: SectionPosition =
    sectionIndex === 0 ? "opening" : sectionIndex === outline.sections.length - 1 ? "closing" : "body";
  const subsections = currentSection.subsections ?? [];

  if (subsections.length === 0) {
    return writeSingleSection(
      question,
      handoff,
      outline,
      previousSections,
      currentSection,
      sectionIndex,
      position,
      config,
      ctx,
      drConfig,
      domainSources,
      signal,
      prevSectionHandoff,
      inventoryPrefetch,
    );
  }

  const emit = ctx.emitDrEvent ?? ctx.write;
  const sharedPrefix = buildSharedSectionPrefix(question, handoff, outline, previousSections, domainSources);
  const leadAgentId = `writer-section-${sectionIndex + 1}-lead`;
  emit("dr_writing_section", {
    sectionIndex,
    subIndex: -1,
    agentId: leadAgentId,
    title: currentSection.title,
    status: "writing",
  });

  const [leadResult, subInventories] = await Promise.all([
    writeChapterLead(
      question,
      sharedPrefix,
      currentSection,
      sectionIndex,
      subsections,
      config,
      ctx,
      domainSources,
      signal,
      prevSectionHandoff,
      inventoryPrefetch,
    ),
    Promise.all(
      subsections.map(
        (sub, subIndex) =>
          inventoryPrefetch?.get(sectionIndex, subIndex) ??
          buildSectionPaperInventory(sub, searchedLibraries(ctx), signal),
      ),
    ),
  ]);

  emit("dr_writing_section", {
    sectionIndex,
    subIndex: -1,
    agentId: leadAgentId,
    title: currentSection.title,
    status: "done",
    text: leadResult.text,
  });

  const leadTextForPrefix = leadResult.text.replace(canonicalCitationRegex(), "");
  const subResults = await writeSubsections(
    subsections,
    subInventories,
    { question, sharedPrefix, leadTextForPrefix, leadHandoffNote: leadResult.handoffNote },
    outline,
    currentSection,
    sectionIndex,
    config,
    ctx,
    drConfig,
    domainSources,
    signal,
    prevSectionHandoff,
  );

  const chapterText = deduplicateChapterBilingualAbbreviations(
    [leadResult.text, ...subResults.map((r) => r.text)].join("\n\n"),
  );
  const handoffParts = [
    leadResult.handoffNote.length > 0 ? `Lead: ${leadResult.handoffNote}` : "",
    ...subResults.map((r, idx) => {
      const subTitle = subsections[idx]?.title;
      return r.handoffNote.length > 0 && subTitle != null ? `### ${subTitle}\n${r.handoffNote}` : "";
    }),
  ].filter((part) => part.length > 0);
  const readerHandoffParts = [
    leadResult.readerHandoff.length > 0 ? `Lead: ${leadResult.readerHandoff}` : "",
    ...subResults.map((r, idx) => {
      const subTitle = subsections[idx]?.title;
      return r.readerHandoff.length > 0 && subTitle != null ? `### ${subTitle}\n${r.readerHandoff}` : "";
    }),
  ].filter((part) => part.length > 0);

  return {
    text: chapterText,
    handoffNote: handoffParts.join("\n\n"),
    readerHandoff: readerHandoffParts.join("\n\n"),
    evidenceCoverage: mergeEvidenceCoverage([
      leadResult.evidenceCoverage,
      ...subResults.map((r) => r.evidenceCoverage),
    ]),
  };
}
