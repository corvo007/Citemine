/* eslint-disable @typescript-eslint/no-non-null-assertion */
/** Writer phases 1–2: the light outline and each section's own agent loop. */

import type { z } from "zod";
import { runAgentLoop } from "@/Services/Query/DeepResearch/AgentLoop";
import { type SearchLibraryPolicy, type ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { WRITER_TOOLS, resolveTools } from "@/Services/Query/DeepResearch/ToolSpecs";
import { executeTool } from "@/Services/Query/DeepResearch/Tools";
import { searchedLibraries } from "@/Services/Query/DeepResearch/PaperTools";
import type { DeepResearchConfig, OutlineSection, WriterHandoff } from "@/Types/DeepResearch";
import type { SectionEvidenceCoverage } from "@/Types/DrCheckpoints";
import { writerOutlineSchema } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import {
  buildWriterSectionPrompt,
  OUTLINE_SYSTEM_PROMPT,
  buildOutlineUserPrompt,
  SECTION_PROSE_PROMPT,
  SECTION_WORD_BUDGETS,
  SECTION_HANDOFF_PROMPT,
} from "@/Services/Query/DeepResearch/WriterPrompts";
import { SECTION_PROSE_START } from "@/Lib/Report/WriterFences";
import { chatComplete } from "@/Providers/LLM";
import { jsonrepair } from "jsonrepair";
import { TodoState } from "@/Services/Query/DeepResearch/TodoState";
import { buildSectionPaperInventory } from "@/Services/Query/DeepResearch/SectionInventory";
import {
  countFigures,
  extractFigures,
  hasMarkdownTable,
  inlineTableNumberIssue,
  MAX_FIGURES_PER_REPORT,
  plannedFigureNumber,
  validateFigures,
} from "@/Lib/Report/Figures";
import {
  boxRuleIssue,
  countBoxes,
  extractBoxes,
  inlineBoxNumberIssue,
  MAX_BOXES_PER_REPORT,
  plannedBoxNumber,
} from "@/Lib/Report/CalloutBoxes";
import { canonicalCitationRegex, extractCanonicalCitationIds, remapShortCitations } from "@/Lib/Report/CitationRepair";
import { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { log } from "@/Lib/Logger";
import { formatUnresolvedSourceClaims } from "@/Lib/Report/SourceClaims";
import { formatEvaluatorEvidencePlan, buildRoleTaskInstructions } from "@/Services/Query/DeepResearch/WriterMaterials";
import { validateWriterSectionProse, normalizeSectionHeading } from "@/Lib/Report/SectionProse";
import type { WrittenSection } from "@/Lib/Report/SectionProse";
import { WriterCitationInvariantError, remapShortCitationsStrict } from "@/Lib/Report/CitationMapping";
import { extractHandoffFromText, stripHandoffFromText, handoffWithoutUnavailable } from "@/Lib/Report/WriterHandoff";

export async function generateOutline(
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
      : `Unresolved source limitations that the report must disclose. Blocking gaps cannot be silently substituted, and non-blocking registry-only fallbacks still require an explicit confidence downgrade:\n${unresolvedClaims}`,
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
      correction = `The previous outline failed validation: ${issues}. Return valid JSON with usually 4-9 non-overlapping sections and never more than 12. Use 4-5 for a narrow or evidence-sparse question and 6-9 for a broad, evidence-rich review. Four sections require two distinct body arguments between the Introduction and terminal Discussion, and never split one claim merely to increase the count. Keep exactly one final Discussion/synthesis section. Do not add a separate Conclusion, Summary, or overall-synthesis recap.`;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      lastFailure = `JSON parse failed: ${reason}`;
      log.warn({ module: "Writer" }, `Outline JSON parse failed: ${reason} Response: ${resp.slice(0, 200)}`);
      correction = `The previous outline was not valid JSON (${reason}). Return only the required JSON object with usually 4-9 non-overlapping sections and never more than 12, ending with exactly one Discussion/synthesis role. Foundations and implications/application are optional, and never add a filler section to reach a preferred count.`;
    }
  }
  throw new Error(`Writer outline generation failed after 2 correction attempts: ${lastFailure}`);
}

// ── Phase 2: Section writing with independent agent loop ────

/** Writer and revision searches read wide: at least ten chunks from ten papers, so a claim that several
 *  studies support can cite them all. Reviews of the same library cited 66–84 papers whatever its size
 *  while a page was five to eight chunks from two or three papers (docs/research/2026-10-24-dr-citation-breadth-review.md). */
export const WRITER_SEARCH_LIBRARY_POLICY: SearchLibraryPolicy = { minTopK: 10, maxChunksPerPaper: 1 };

const WRITER_EVIDENCE_TOOLS = [
  "get_database_record",
  "search_library",
  "read_paper",
  "get_trial_details",
  "get_drug_label",
  "get_drug_safety",
  "batch_execute",
] as const;

export async function writeSectionWithAgentLoop(
  question: string,
  handoff: WriterHandoff,
  outline: z.infer<typeof writerOutlineSchema>,
  previousSections: WrittenSection[],
  currentSection: OutlineSection,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  domainSources: boolean,
  signal?: AbortSignal,
  prevSectionHandoff?: string,
): Promise<{
  text: string;
  handoffNote: string;
  /** The handoff as the report's reader sees it: no UNAVAILABLE list, passages cited by canonical id. */
  readerHandoff: string;
  evidenceCoverage: SectionEvidenceCoverage;
}> {
  const outlineSummary = outline.sections
    .map(
      (s, i) =>
        `${i + 1}. ${s.title}: ${s.direction}${s.table != null ? ` [Table: ${s.table}]` : ""}${s.box != null ? ` [Box: ${s.box}]` : ""}${s.teaches != null && s.teaches.length > 0 ? ` [Teaches: ${s.teaches.join(" / ")}]` : ""}${s.figure != null ? ` [Figure: ${s.figure.type}]` : ""}`,
    )
    .join("\n");

  const previousSectionText =
    previousSections.length > 0
      ? previousSections.map((s) => s.text.replace(canonicalCitationRegex(), "")).join("\n\n")
      : "(This is the first section)";

  const domainEvidence = handoff.domainEvidence ?? [];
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
                  .join(", ");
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
  const [minWords, maxWords] = SECTION_WORD_BUDGETS[inferredRole];
  // A Chinese report needs the budget in characters; "words" leaves the unit to the model.
  const sectionLengthBudget = /[\u3400-\u9fff]/u.test(question)
    ? `${Math.round(minWords * 1.6)}-${Math.round(maxWords * 1.6)} Chinese characters`
    : `${minWords}-${maxWords} words`;
  const paperInventory = await buildSectionPaperInventory(currentSection, searchedLibraries(ctx), signal);
  const figuresUsed = countFigures(previousSections.map((s) => s.text));
  const figureBudgetLeft = Math.max(0, MAX_FIGURES_PER_REPORT - figuresUsed);
  const plannedFigure = currentSection.figure;
  const boxesUsed = countBoxes(previousSections.map((s) => s.text));
  const plannedBox = currentSection.box;
  const plannedTeaching = (currentSection.teaches ?? []).slice(0, 4);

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
    `Evaluator claim-to-paper plan (use this map to locate which papers address each claim and conflict, and follow your section's table-versus-prose numeric rules rather than copying raw numbers from this plan into prose):`,
    evaluatorEvidencePlan,
    ...(domainEvidenceText != null ? [`Domain evidence snapshots reviewed in this run:`, domainEvidenceText] : []),
    `Unresolved source limitations:`,
    unresolvedSourceClaims,
    ``,
    `# Reminder`,
    `Choose the design that can answer each claim and the most direct cite-ready source of that design. Do not generalize single-context evidence beyond the tested system without naming the missing bridge.`,
    domainEvidence.length > 0
      ? `Re-read a record listed above with its own tool (get_trial_details, get_drug_label with the exact setId, get_drug_safety with the same scope and dates, get_database_record) instead of searching again.`
      : `No registry, regulator or database record was reviewed for this run. Do not manufacture a clinical, regulatory or market-translation frame unless the question and the retrieved evidence require one.`,
    `If an unresolved limitation affects a conclusion in this section, qualify that conclusion where it is stated with a short phrase about the evidence. Do not disclose unavailable sources in the prose: record them in your handoff note, and the system lists them in a separate data-availability section. Never present weaker substitute evidence as if the missing source had been seen.`,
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
    `Length budget: ${sectionLengthBudget} of main-body prose (excluding Markdown tables, callout boxes, and Mermaid code blocks). Treat the upper bound as an editorial ceiling. Spend the budget unevenly: most of it goes to the two or three ideas this section turns on, and a supporting point gets a sentence or a table row. If evidence is abundant, prioritize the sources and inferences that advance this section's unique argument. Do not repeat another section's evidence map or terminal synthesis. A governing idea introduced earlier may return here one level deeper.`,
    `Citation breadth: each search page lists distinct papers. When more than one of them supports a claim you make, cite all of them at that claim. Members of one family that support the same point are cited together at the sentence about the group or in their table rows, and they do not each need a clause of prose. The reviewer receives the list of papers you were shown but did not cite.`,
    currentSection.table != null
      ? `Table: this section carries a planned Markdown table (${currentSection.table}). Place a standalone bold caption line (**表 1. ...** or **Table 1. ...**) immediately above the table, put exact decimals, percentages, intervals, sample sizes, and secondary parameters inside the table (at most 7 text columns), never replay individual table cell decimals or percentages in surrounding prose sentences (even when dissecting a pivotal cohort from that table), and never write literal table numbers (表 1 / Table 1) in prose sentences.`
      : `Table: none is pre-assigned, though you may include a Markdown table (with a standalone bold caption line above it, no literal table number in prose, and no table-cell decimal replay in surrounding sentences) if 3+ sources compare directly on shared dimensions.`,
    plannedFigure != null
      ? `Figure: this section carries Figure ${plannedFigureNumber(outline.sections, currentSection)} of the report, a ${plannedFigure.type} that shows: ${plannedFigure.shows}. Draw it as a \`\`\`mermaid ${plannedFigure.type} block at the point where the argument reaches that structure, followed by its caption paragraph (图 ${plannedFigureNumber(outline.sections, currentSection)}. / Figure ${plannedFigureNumber(outline.sections, currentSection)}.) that cites the sources of every fact in the diagram. The prose states the claim and does not re-describe what the figure shows.`
      : figureBudgetLeft > 0
        ? `Figure: none is planned for this section. Draw one only if its argument turns out to rest on a structure (a time order, a taxonomy, two independent variables, a multi-step flow) that the outline missed (${figuresUsed} of ${MAX_FIGURES_PER_REPORT} are used so far).`
        : `Figure: none is planned for this section and the report's budget of ${MAX_FIGURES_PER_REPORT} is spent. Use prose and tables only.`,
    ...(plannedBox != null
      ? [
          `Callout box: this section carries Box ${plannedBoxNumber(outline.sections, currentSection)} of the report (${plannedBox}). Place one Markdown blockquote starting with a plain descriptive title ("> **专栏 ${plannedBoxNumber(outline.sections, currentSection)}. 简明描述性标题**" or "> **Box ${plannedBoxNumber(outline.sections, currentSection)}. Plain Descriptive Title**", never a cryptic riddle), followed by ">" and 200 to 380 Chinese characters (130 to 240 English words) of self-contained explanation with [E#] citations. Open the box with 1 to 2 framing sentences explaining why the concept or convention matters, write every bullet or sentence as a complete grammatical clause rather than telegraphic number fragments, keep the main prose 100% self-sufficient if a reader skips the box, and never write literal box numbers (专栏 1 / Box 1) in prose sentences.`,
        ]
      : boxesUsed >= MAX_BOXES_PER_REPORT || inferredRole === "introduction"
        ? [`Callout box: do not include a callout box in this section.`]
        : []),
    ...(plannedTeaching.length > 0
      ? [
          `Concepts this section teaches: the outline planned that a reader new to the field can answer the questions below after reading this section. Answer each one in plain words with one concrete example or everyday comparison, and place the answer where the section first needs it: directly before the evidence that relies on that concept, so the explanation and the evidence about one subject sit together. In a Foundations section these answers are the body of the section, in the order listed. This list is a plan the reader never sees: each of these paragraphs opens by stating its subject as a plain declarative sentence, the way a textbook paragraph does. These paragraphs draw on textbook-level knowledge of the field and need no citation. Within each subject the plain explanation comes first, and the specialist detail, measurements, and named studies follow it.\n${plannedTeaching.map((item) => `- ${item}`).join("\n")}`,
        ]
      : []),
    ...buildRoleTaskInstructions(inferredRole, handoff.unresolvedSourceClaims),
    ``,
    ...(paperInventory.length > 0
      ? [
          `# Library Papers Matching This Section`,
          `Metadata only, in retrieval order. These lines are not evidence and carry no citation tag. To cite a paper, read its text first with search_library (optionally with paperIds) or read_paper. The list shows what the library holds for this section's argument, including studies your own queries may not surface.`,
          paperInventory,
          ``,
        ]
      : []),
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
    searchLibraryPolicy: WRITER_SEARCH_LIBRARY_POLICY,
    signal,
  };

  const result = await runAgentLoop({
    systemPrompt: buildWriterSectionPrompt(domainSources),
    userMessage,
    tools: resolveTools(WRITER_TOOLS),
    config,
    ctx: sectionCtx,
    maxSteps: drConfig.maxWriterSteps,
    terminalTools: [],
    executeTool,
    preSummaryPrompt: SECTION_PROSE_PROMPT,
    summaryPrompt: SECTION_HANDOFF_PROMPT,
    requiredAnyTools: [...WRITER_EVIDENCE_TOOLS],
    preSummaryValidator: async (text) => {
      const prose = validateWriterSectionProse(text, currentSection.title);
      if (prose.issue != null || prose.text == null) return prose.issue;
      if (currentSection.table != null && !hasMarkdownTable(prose.text)) {
        return `the outline assigns this section a Markdown table (${currentSection.table}). Build the table with a standalone bold caption line above it (**表 1. ...** or **Table 1. ...**) and move secondary numbers into it`;
      }
      const tableIssue = inlineTableNumberIssue(prose.text);
      if (tableIssue != null) return tableIssue;
      const drawnBoxes = extractBoxes(prose.text);
      if (plannedBox != null && drawnBoxes.length === 0) {
        const boxNum = plannedBoxNumber(outline.sections, currentSection) ?? 1;
        return `the outline assigns this section a callout box (${plannedBox}). Add one blockquote starting with "> **专栏 ${boxNum}. 标题**" or "> **Box ${boxNum}. Title**" and move that primer or criteria scaffold into it`;
      }
      if (plannedBox == null && inferredRole === "introduction" && drawnBoxes.length > 0) {
        return `the Introduction must not carry a callout box. Fold essential context directly into the opening funnel`;
      }
      if (plannedBox == null && boxesUsed + drawnBoxes.length > MAX_BOXES_PER_REPORT) {
        return `the report's budget of ${MAX_BOXES_PER_REPORT} callout boxes is spent, so this section must not add one`;
      }
      const boxInlineIssue = inlineBoxNumberIssue(prose.text);
      if (boxInlineIssue != null) return boxInlineIssue;
      const boxIssue = boxRuleIssue(drawnBoxes);
      if (boxIssue != null) return boxIssue;
      const drawn = extractFigures(prose.text);
      if (plannedFigure != null && drawn.length === 0) {
        return `the outline assigns this section a ${plannedFigure.type} figure that shows: ${plannedFigure.shows}. Draw it as a \`\`\`mermaid block with a cited caption paragraph`;
      }
      if (plannedFigure == null && figuresUsed + drawn.length > MAX_FIGURES_PER_REPORT) {
        return `the report's budget of ${MAX_FIGURES_PER_REPORT} figures is spent, so this section must not add one`;
      }
      return validateFigures(prose.text);
    },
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
  // Anchored to a line start, so a ### subheading is never taken for the section heading.
  const headingIdx = sectionText.search(/^## /mu);
  if (headingIdx > 0) {
    sectionText = sectionText.slice(headingIdx);
  }

  // Strip handoff note if model appended it to the prose message.
  // DeepSeek reasoner sometimes outputs prose + handoff in a single message.
  // Check for HANDOFF_START/END fence first, then fall back to heading-based detection.
  sectionText = stripHandoffFromText(sectionText);

  // Ensure section has a heading
  if (!sectionText.startsWith("## ")) {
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

  const paperOf = (canonicalId: string): { paperId: string; title: string } | null => {
    const item = ctx.evidenceRegistry?.get(canonicalId);
    return item?.kind === "paper_chunk" ? { paperId: item.result.paperId, title: item.result.paperTitle } : null;
  };
  const shown = new Map<string, { paperId: string; title: string }>();
  for (const canonicalId of sectionShortTags.toCanonicalMap().values()) {
    const paper = paperOf(canonicalId);
    if (paper != null) shown.set(paper.paperId, paper);
  }
  const citedPaperIds = [
    ...new Set(extractCanonicalCitationIds(sectionText).flatMap((id) => paperOf(id)?.paperId ?? [])),
  ];

  // The next writer gets the handoff as written: it has its own tags, and must never type canonical ids.
  // The reader's copy cites passages by canonical id, since this section's [E#] mean nothing outside it.
  const readerHandoff = remapShortCitations(handoffWithoutUnavailable(handoffNote), sectionShortTags.toCanonicalMap());
  return {
    text: sectionText,
    handoffNote,
    readerHandoff,
    evidenceCoverage: { shown: [...shown.values()], citedPaperIds },
  };
}
