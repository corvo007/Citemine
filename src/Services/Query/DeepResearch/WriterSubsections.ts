/** Writer phase 2: one subsection, and the staggered concurrent run of a chapter's subsections. */

import pMap from "p-map";
import { setTimeout as delay } from "node:timers/promises";
import { runAgentLoop } from "@/Services/Query/DeepResearch/AgentLoop";
import { type ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { WRITER_SECTION_TOOLS, resolveTools } from "@/Services/Query/DeepResearch/ToolSpecs";
import { executeTool } from "@/Services/Query/DeepResearch/Tools";
import type {
  DeepResearchConfig,
  OutlineSubsection,
  PersistedOutlineSection,
  PersistedWriterOutline,
} from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import {
  buildSectionProsePrompt,
  buildWriterSectionPrompt,
  FIGURE_FORMAT_GUIDE,
} from "@/Services/Query/DeepResearch/WriterPrompts";
import { HANDOFF_START } from "@/Lib/Report/WriterFences";
import { extractFigures, hasMarkdownTable, missingTableCaptionIssue } from "@/Lib/Report/Figures";
import { settleEmbeddedBlocks } from "@/Lib/Report/EmbeddedBlocks";
import { remapShortCitations } from "@/Lib/Report/CitationRepair";
import { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { log } from "@/Lib/Logger";
import { ServiceDownError } from "@/Lib/Errors/ServiceHealth";
import { buildPositionalTaskInstructions } from "@/Services/Query/DeepResearch/WriterMaterials";
import type { DomainSourceScope } from "@/Services/Query/DeepResearch/SourceActivity";
import { normalizeSubsectionHeading, validateWriterSubsectionProse } from "@/Lib/Report/SectionProse";
import { WriterCitationInvariantError, remapShortCitationsStrict } from "@/Lib/Report/CitationMapping";
import { handoffWithoutUnavailable } from "@/Lib/Report/WriterHandoff";
import {
  computeEvidenceCoverage,
  countAllPlannedFiguresBefore,
  extractMatchedUnitFromMessages,
  formatLengthGuide,
  formatTableTaskInstruction,
  type SectionWriteResult,
  WRITER_EVIDENCE_TOOLS,
  WRITER_SEARCH_LIBRARY_POLICY,
} from "@/Services/Query/DeepResearch/WriterSectionShared";

/** Subsections share the chapter's prompt prefix, so it is assembled once by their caller. */
export interface ChapterLeadMaterial {
  readonly question: string;
  readonly sharedPrefix: string;
  readonly leadTextForPrefix: string;
  readonly leadHandoffNote: string;
}

/** Head start for subsection 0 to warm the shared chapter prefix cache, plus light sibling spacing. */
const SUBSECTION_CACHE_WARM_MS = 1500;
const SUBSECTION_SIBLING_SPACING_MS = 300;

/**
 * Every subsection of one chapter, written concurrently. They share a long prompt prefix, so the
 * first one goes alone and warms the server-side cache before its siblings start (lesson #72).
 *
 * A subsection that fails takes only itself down: its siblings keep writing and it alone is written
 * again, where rerunning the chapter would pay for the lead and every sibling a second time. The
 * exception is a service that is down, which stops the chapter at once instead of leaving every
 * sibling to wait out the same outage.
 */
export async function writeSubsections(
  subsections: readonly OutlineSubsection[],
  subInventories: readonly string[],
  lead: ChapterLeadMaterial,
  outline: PersistedWriterOutline,
  currentSection: PersistedOutlineSection,
  sectionIndex: number,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  domainSources: DomainSourceScope,
  signal?: AbortSignal,
  prevSectionHandoff?: string,
): Promise<SectionWriteResult[]> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  const chapterAbort = new AbortController();
  const subSignal = signal == null ? chapterAbort.signal : AbortSignal.any([signal, chapterAbort.signal]);
  const written = new Map<number, SectionWriteResult>();
  const failed = new Map<number, Error>();
  let outage: ServiceDownError | null = null;

  const writeOne = async (sub: OutlineSubsection, subIndex: number, position: number): Promise<void> => {
    const slot = Math.min(position, drConfig.maxParallelAgents - 1);
    const staggerMs = slot === 0 ? 0 : SUBSECTION_CACHE_WARM_MS + (slot - 1) * SUBSECTION_SIBLING_SPACING_MS;
    const subAgentId = `writer-section-${sectionIndex + 1}-${subIndex + 1}`;
    try {
      if (staggerMs > 0) await delay(staggerMs, undefined, { signal: subSignal });
      emit("dr_writing_section", {
        sectionIndex,
        subIndex,
        agentId: subAgentId,
        title: sub.title,
        status: "writing",
      });
      const res = await writeSubsectionWithAgentLoop(
        lead.question,
        lead.sharedPrefix,
        lead.leadTextForPrefix,
        lead.leadHandoffNote,
        outline,
        currentSection,
        sectionIndex,
        sub,
        subIndex,
        subInventories[subIndex] ?? "",
        config,
        ctx,
        drConfig,
        domainSources,
        subSignal,
        prevSectionHandoff,
      );
      emit("dr_writing_section", {
        sectionIndex,
        subIndex,
        agentId: subAgentId,
        title: sub.title,
        status: "done",
        text: res.text,
      });
      written.set(subIndex, res);
      failed.delete(subIndex);
    } catch (err) {
      if (signal?.aborted === true) throw err;
      const stoppedByOutage = chapterAbort.signal.aborted;
      if (err instanceof ServiceDownError) {
        outage ??= err;
        chapterAbort.abort(err);
      }
      failed.set(subIndex, err instanceof Error ? err : new Error(String(err)));
      // A sibling the outage cut short is explained by the chapter's own error, not by its own line.
      if (!stoppedByOutage) {
        log.warn(
          { module: "Writer" },
          `Subsection "${sub.title}" failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  };

  const wave = async (indices: readonly number[]): Promise<void> => {
    await pMap(
      indices,
      async (subIndex, position) => {
        const sub = subsections[subIndex];
        if (sub != null) await writeOne(sub, subIndex, position);
      },
      { concurrency: drConfig.maxParallelAgents },
    );
    if (outage != null) throw outage;
  };

  await wave(subsections.map((_, subIndex) => subIndex));
  if (failed.size > 0) {
    log.warn(
      { module: "Writer" },
      `Chapter "${currentSection.title}": ${failed.size} of ${subsections.length} subsections failed, writing those again after 5s`,
    );
    await delay(5000, undefined, { signal });
    await wave([...failed.keys()]);
  }

  const results: SectionWriteResult[] = [];
  for (const [subIndex, sub] of subsections.entries()) {
    const res = written.get(subIndex);
    if (res == null) throw failed.get(subIndex) ?? new Error(`Subsection "${sub.title}" produced no prose`);
    results.push(res);
  }
  return results;
}

async function writeSubsectionWithAgentLoop(
  question: string,
  sharedPrefix: string,
  leadTextForPrefix: string,
  leadHandoffNote: string,
  outline: PersistedWriterOutline,
  currentSection: PersistedOutlineSection,
  sectionIndex: number,
  sub: OutlineSubsection,
  subIndex: number,
  subInventory: string,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  domainSources: DomainSourceScope,
  signal?: AbortSignal,
  prevSectionHandoff?: string,
): Promise<SectionWriteResult> {
  const subAgentId = `writer-section-${sectionIndex + 1}-${subIndex + 1}`;
  const plannedFigure = sub.figure;
  const figureOrdinal = countAllPlannedFiguresBefore(outline.sections, sectionIndex, subIndex);

  const userMessage = [
    sharedPrefix,
    ``,
    `# Chapter Lead for "## ${currentSection.title}"`,
    leadTextForPrefix,
    ``,
    `# Your Task: Write Subsection "### ${sub.title}"`,
    `Exact output contract: the first content line MUST be exactly:`,
    `### ${sub.title}`,
    `Do not output a ## heading, do not add #### headings, and do not rename or omit this ### heading. After the subsection, output ${HANDOFF_START} on its own line and then the handoff note.`,
    `Parent chapter direction: ${currentSection.direction}`,
    `Subsection direction: ${sub.direction}`,
    formatLengthGuide(question, sub.words),
    formatTableTaskInstruction(sub.table),
    plannedFigure != null
      ? `Figure: this subsection carries Figure ${figureOrdinal} of the report, a ${plannedFigure.type} that shows: ${plannedFigure.shows}.\n${FIGURE_FORMAT_GUIDE}`
      : `Figure: none is planned for this subsection. Do NOT draw any Mermaid diagram here.`,
    ...buildPositionalTaskInstructions("body"),
    ``,
    ...(subInventory.length > 0
      ? [
          `# Library Papers Matching This Subsection`,
          `Metadata only. Read pinned anchor papers first with read_paper or search_library(paperIds) before citing.`,
          subInventory,
          ``,
        ]
      : []),
    ...(leadHandoffNote.length > 0 || (prevSectionHandoff != null && prevSectionHandoff.length > 50)
      ? [
          `# Chapter Lead & Prior Notes`,
          ...(leadHandoffNote.length > 0 ? [`Lead note: ${leadHandoffNote}`] : []),
          ...(prevSectionHandoff != null && prevSectionHandoff.length > 50 ? [prevSectionHandoff] : []),
          ``,
        ]
      : []),
  ].join("\n");

  const subShortTags = new ShortTagRegistry();
  const subCtx: ToolContext = {
    ...ctx,
    todoState: undefined,
    agentId: subAgentId,
    shortTagRegistry: subShortTags,
    searchLibraryPolicy: WRITER_SEARCH_LIBRARY_POLICY,
    signal,
  };

  const result = await runAgentLoop({
    systemPrompt: buildWriterSectionPrompt(domainSources),
    userMessage,
    tools: resolveTools(WRITER_SECTION_TOOLS),
    config,
    ctx: subCtx,
    maxSteps: drConfig.maxWriterSteps,
    terminalTools: [],
    executeTool,
    preSummaryPrompt: buildSectionProsePrompt("###"),
    summaryPrompt: false,
    requiredAnyTools: [...WRITER_EVIDENCE_TOOLS],
    preSummaryValidator: async (text) => {
      const prose = validateWriterSubsectionProse(text, sub.title);
      if (prose.issue != null || prose.text == null) return prose.issue;
      if (sub.table != null && !hasMarkdownTable(prose.text)) {
        return `the outline assigns this subsection a Markdown table (${sub.table}). Build the table with a standalone bold caption line above it and move row numbers into it`;
      }
      if (hasMarkdownTable(prose.text)) {
        const tableCaptionIssue = missingTableCaptionIssue(prose.text);
        if (tableCaptionIssue != null) return tableCaptionIssue;
      }
      const drawn = extractFigures(prose.text);
      if (plannedFigure == null && drawn.length > 0) {
        return `this subsection has no planned figure; remove the Mermaid diagram so concurrent subsections never exceed the report figure budget`;
      }
      if (plannedFigure != null && drawn.length === 0) {
        return `the outline assigns this subsection a ${plannedFigure.type} figure that shows: ${plannedFigure.shows}. Draw it as a \`\`\`mermaid block with a cited caption paragraph`;
      }
      return null;
    },
  });

  if (subShortTags.size === 0) {
    throw new WriterCitationInvariantError(`Subsection "${sub.title}" completed without cite-ready evidence`);
  }
  const firstEvidenceIdx = result.messages.findIndex(
    (m) => m.role === "tool" && WRITER_EVIDENCE_TOOLS.includes(m.name as (typeof WRITER_EVIDENCE_TOOLS)[number]),
  );
  if (firstEvidenceIdx < 0) {
    throw new WriterCitationInvariantError(`Subsection "${sub.title}" has no evidence-tool result`);
  }

  const { proseText, handoffNote } = extractMatchedUnitFromMessages(
    result.messages,
    firstEvidenceIdx,
    (content) => validateWriterSubsectionProse(content, sub.title),
    `Subsection "${sub.title}"`,
    200,
    result.proseError,
    result.proseResponse?.text,
  );

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: subAgentId, stats: result.stats });

  if (ctx.evidenceRegistry == null) throw new Error("Writer subsection requires the shared evidence registry");
  let subText = remapShortCitationsStrict(proseText, subShortTags, ctx.evidenceRegistry, `Subsection "${sub.title}"`);
  subText = normalizeSubsectionHeading(subText, sub.title);
  const settledBlocks = await settleEmbeddedBlocks(subText, { maxFigures: plannedFigure == null ? 0 : 1 });
  subText = settledBlocks.text;
  if (settledBlocks.issue != null) {
    log.warn({ module: "Writer" }, `Subsection "${sub.title}" keeps a block problem: ${settledBlocks.issue}`);
  }

  log.info(
    { module: "Writer" },
    `Subsection "${sub.title}" done: ${subText.length} chars, ${result.stats.steps} steps, ${result.stats.toolCalls} tool calls`,
  );

  return {
    text: subText,
    handoffNote,
    readerHandoff: remapShortCitations(handoffWithoutUnavailable(handoffNote), subShortTags.toCanonicalMap()),
    evidenceCoverage: computeEvidenceCoverage(subText, subShortTags, ctx.evidenceRegistry),
  };
}
