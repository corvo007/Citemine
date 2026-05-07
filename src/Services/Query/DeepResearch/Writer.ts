/* eslint-disable @typescript-eslint/no-non-null-assertion */
import type { z } from "zod";
import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { WRITER_TOOLS, REVIEWER_TOOLS, executeTool } from "./Tools";
import type { DeepResearchConfig, OutlineSection, WriterHandoff } from "@/Types/DeepResearch";
import { writerOutlineSchema } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import { buildWriterSectionPrompt, buildRevisionPrompt, buildReviewerPrompt } from "./Prompts";
import { chatComplete } from "@/Providers/LLM";
import { jsonrepair } from "jsonrepair";
import { TodoState } from "./TodoState";
import type { RetrieveResult } from "@/Types/Library";
import { log } from "@/Lib/Logger";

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
): Promise<string> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_progress", { phase: "writing" });

  // Initialize evidence registry — search_library/read_paper write structured data here during section agent loops
  const evidenceRegistry = new Map<string, RetrieveResult>();
  ctx.evidenceRegistry = evidenceRegistry;

  // ── Phase 1: Light outline generation ──
  emit("dr_progress", { phase: "writing_outline" });
  const outline = await generateOutline(question, handoff, config, signal);
  emit("dr_writing_outline", { sections: outline.sections });
  log.info({ module: "Writer" }, `Phase 1: outline with ${outline.sections.length} sections`);

  // ── Phase 2: Sequential section writing (independent agent loop per section) ──
  emit("dr_progress", { phase: "writing_sections" });
  const sections = outline.sections;
  const writtenSections: Array<{ title: string; text: string }> = [];
  let prevSectionHandoff = "";

  for (let i = 0; i < sections.length; i++) {
    const section = sections[i]!;
    emit("dr_writing_section", { sectionIndex: i, title: section.title, status: "writing" });
    log.info({ module: "Writer" }, `Phase 2: writing section ${i + 1}/${sections.length} "${section.title}"...`);

    const result = await writeSectionWithAgentLoop(
      question,
      handoff,
      outline,
      writtenSections,
      section,
      config,
      ctx,
      drConfig,
      signal,
      prevSectionHandoff,
    );

    writtenSections.push({ title: section.title, text: result.text });
    prevSectionHandoff = result.handoffNote;
    emit("dr_writing_section", { sectionIndex: i, title: section.title, status: "done" });
  }

  // Evidence statistics for refusal threshold
  const allEvidence = evidenceRegistryToChunks(evidenceRegistry);
  const uniqueSourcePapers = new Set(allEvidence.map((e) => e.paperId)).size;
  if (allEvidence.length < 5 || uniqueSourcePapers < 2) {
    log.warn(
      { module: "Writer" },
      `Insufficient evidence: ${allEvidence.length} chunks from ${uniqueSourcePapers} papers — refusing to write`,
    );
    const refusal =
      `# ${question}\n\n` +
      `## Evidence Assessment\n\n` +
      `Insufficient evidence was found in the research corpus to produce a reliable report.\n\n` +
      `- Evidence chunks: ${allEvidence.length} (minimum: 5)\n` +
      `- Unique papers: ${uniqueSourcePapers} (minimum: 2)\n\n` +
      `Further literature search is recommended.`;
    emit("answer_delta", { text: refusal });
    emit("answer", { text: refusal });
    return refusal;
  }

  // ── Phase 3: Abstract (written last) ──
  log.info({ module: "Writer" }, `Phase 3: generating abstract...`);
  emit("dr_progress", { phase: "writing_abstract" });
  const abstract = await generateAbstract(question, writtenSections, config, signal);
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
  const reviewFeedback = await runReviewer(question, writtenSections, abstract, config, ctx, drConfig, signal);
  emit("dr_review_feedback", {
    scores: reviewFeedback.scores,
    criticalCount: reviewFeedback.criticalCount,
  });
  log.info(
    { module: "Writer" },
    `Phase 5: review done — D1=${reviewFeedback.scores.D1} D2=${reviewFeedback.scores.D2} D3=${reviewFeedback.scores.D3} D4=${reviewFeedback.scores.D4}, ${reviewFeedback.criticalCount} critical`,
  );

  // ── Phase 6: Targeted Revision ──
  let revisedSections = writtenSections;
  if (reviewFeedback.feedbackText.length > 100) {
    emit("dr_progress", { phase: "revising" });
    emit("dr_revision_start", { phase: "revision" });
    log.info({ module: "Writer" }, `Phase 6: revising based on reviewer feedback...`);
    revisedSections = await runTargetedRevision(
      question,
      writtenSections,
      reviewFeedback.feedbackText,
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

  // ── Phase 7: Assembly + Audit ──
  const fullReport = assembleReport(abstract, revisedSections, evidenceRegistry);

  // Audit: how much of the library is represented in evidence?
  const audit = auditEvidenceCoverage(allEvidence, fullReport);
  emit("dr_evidence_audit", audit);
  if (audit.citedPapers < 5) {
    log.error(
      { module: "Writer" },
      `CRITICAL: Only ${audit.citedPapers} papers cited — report may lack sufficient evidence`,
    );
  } else if (audit.unmatchedCitations > 0) {
    log.warn(
      { module: "Writer" },
      `${audit.unmatchedCitations} [ctx-xxx] citations not mapped to references — check assembly`,
    );
  }

  emit("answer_delta", { text: fullReport });
  emit("answer", { text: fullReport });
  ctx.emitDrEvent?.flush();
  return fullReport;
}

// ── Phase 1: Light Outline ──────────────────────────────────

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

  const prompt = [
    `Create a lightweight outline for a narrative research review answering: "${question}"`,
    ``,
    `## Evaluator Assessment`,
    handoff.evaluatorAssessment.length > 0 ? handoff.evaluatorAssessment : "(No evaluator assessment available)",
    ``,
    `## Research Agent Summaries`,
    ...handoff.researchSummaries.map((s, i) => `### Agent ${i + 1}\n${s}`),
    ``,
    corpusLine,
    ``,
    `## Output Format`,
    `JSON object: {"sections":[{"title":"Section Title","direction":"1-2 sentence argument direction for this section"}]}`,
    ``,
    `## Structure: Funnel from broad to deep`,
    `The outline MUST follow a funnel structure that guides a newcomer from zero knowledge to domain understanding:`,
    ``,
    `1. **Introduction / Big Picture** (1 section) — Why does this topic matter? What is the clinical/scientific context? Establish the landscape before diving into mechanisms. End with a scope statement: "In this review, we examine/discuss/focus on [specific scope], with emphasis on [angle]."`,
    `2. **Foundations** (1-2 sections) — Core concepts the reader needs before understanding the debates. E.g., how the system works, key components, design parameters. NOT a textbook chapter — focus on what's needed to understand the tensions that follow.`,
    `3. **Deep Analysis** (3-5 sections) — The analytical core. Organized around debates, paradoxes, tradeoffs, and unresolved questions. Each section should have a thesis, not just a topic.`,
    `4. **Applications / Frontiers** (1-2 sections) — How does this translate to practice? What are the emerging directions? Connect mechanisms to real-world impact.`,
    `5. **Discussion + Conclusion** (2 sections) — Discussion should make NEW cross-cutting connections not stated in earlier sections (how does theme A interact with theme B? what emergent patterns span the whole review?). It must NOT summarize or repeat section endings. Conclusion should be concise (1 page max): key takeaway + 3-4 specific future directions.`,
    ``,
    `A reader who knows nothing about this field should be able to read from top to bottom and build understanding progressively. Do NOT start with deep mechanistic analysis — start with context.`,
    ``,
    `## Requirements`,
    `- 8-12 sections total`,
    `- Sections should be organized around analytical THEMES (debates, tradeoffs, unresolved questions) in the Deep Analysis layer`,
    `- NOT encyclopedic categories — avoid organizing by simple topic taxonomy`,
    `- Each section's "direction" should state the analytical argument, not just "discuss X"`,
    `- BAD direction: "Review LNP delivery methods"`,
    `- GOOD direction: "Argue that LNP efficiency-safety tradeoff remains the central challenge, comparing ionizable lipid optimization against targeting limitations"`,
    `- Do NOT include Abstract — it will be written separately`,
    `- Do NOT pre-allocate evidence — the Writer will search for evidence during writing`,
    `- Section titles in the SAME language as the research question`,
  ].join("\n");

  const resp = await chatComplete(
    "You are a research outline planner. Create a thematic, argument-driven outline for a narrative review. Output valid JSON.",
    prompt,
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
    log.warn(
      { module: "Writer" },
      `Outline Zod validation failed: ${JSON.stringify(parsed.error.issues).slice(0, 300)}`,
    );
  } catch (err) {
    log.warn(
      { module: "Writer" },
      `Outline JSON parse failed: ${(err as Error).message} Response: ${resp.slice(0, 200)}`,
    );
  }

  // Fallback: minimal outline
  log.warn({ module: "Writer" }, "Outline parse failed, using minimal outline");
  return {
    sections: [
      {
        title: "Introduction",
        direction:
          "Establish the clinical/scientific context, why this topic matters, and what questions remain unresolved",
      },
      {
        title: "Foundations",
        direction: "Core concepts and design parameters the reader needs to understand the debates that follow",
      },
      {
        title: "Key Findings and Debates",
        direction: "Synthesize the main evidence, identify contradictions, and adjudicate competing positions",
      },
      {
        title: "Applications and Emerging Directions",
        direction: "How findings translate to practice, and where the field is heading",
      },
      {
        title: "Discussion",
        direction: "Cross-cutting connections between themes, unresolved questions, and research priorities",
      },
      {
        title: "Conclusion",
        direction: "Concise takeaway: what the reader should remember and what to watch for next",
      },
    ],
  };
}

// ── Phase 2: Section writing with independent agent loop ────

async function writeSectionWithAgentLoop(
  question: string,
  handoff: WriterHandoff,
  outline: z.infer<typeof writerOutlineSchema>,
  previousSections: Array<{ title: string; text: string }>,
  currentSection: OutlineSection,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  signal?: AbortSignal,
  prevSectionHandoff?: string,
): Promise<{ text: string; handoffNote: string }> {
  // Build the user message with outline context, previous sections, and current section direction
  const outlineSummary = outline.sections
    .map((s, i) => {
      const done = previousSections.some((p) => p.title === s.title);
      return `${done ? "[done]" : "[ ]"} ${i + 1}. ${s.title} — ${s.direction}`;
    })
    .join("\n");

  const previousSectionText =
    previousSections.length > 0
      ? previousSections.map((s) => `### ${s.title}\n${s.text}`).join("\n\n")
      : "(This is the first section)";

  // Stable prefix first (shared across sections for cache reuse), variable suffix last
  const userMessage = [
    // ── Stable across all sections ──
    `# Research Question`,
    question,
    ``,
    `# Research Context`,
    `Library: ${handoff.corpusOverview.totalPapers} papers available.`,
    ``,
    `# Reminder`,
    `Search the library for evidence, then write this section using [ctx-objectId] citations.`,
    `Write in the SAME language as the research question. Keep technical terms in English.`,
    ``,
    // ── Variable per section (below this point, prefix cache diverges) ──
    `# Report Outline`,
    outlineSummary,
    ``,
    `# Your Task: Write "${currentSection.title}"`,
    `Argument direction: ${currentSection.direction}`,
    ``,
    ...(prevSectionHandoff != null && prevSectionHandoff.length > 50
      ? [`# Previous Section Writer's Notes`, prevSectionHandoff, ``]
      : []),
    `# Previously Written Sections`,
    previousSectionText,
  ].join("\n");

  // Create a fresh TodoState for this section's agent loop
  const sectionTodoState = new TodoState();
  const sectionCtx: ToolContext = {
    ...ctx,
    todoState: sectionTodoState,
    agentId: `writer-section-${outline.sections.indexOf(currentSection) + 1}`,
    signal,
  };

  const maxSectionSteps = drConfig.maxWriterSteps;
  const sectionProsePrompt =
    "SYSTEM: All research tasks complete. Now write the section. " +
    "Output the full section text starting with the ## heading. " +
    "Follow all writing rules from your system prompt. Cite evidence using [ctx-objectId] tags.";
  const sectionSummaryPrompt =
    "SYSTEM: Section text captured. Now write a brief HANDOFF NOTE for the next section's writer. Include: " +
    "(1) key cross-cutting themes that the next section should connect to, " +
    "(2) any contradictions or surprises you encountered, " +
    "(3) evidence gaps the next section or Discussion should address. " +
    "Output ONLY the handoff note, NOT the section prose.";
  const result = await runAgentLoop({
    systemPrompt: buildWriterSectionPrompt(),
    userMessage,
    tools: WRITER_TOOLS,
    config,
    ctx: sectionCtx,
    maxSteps: maxSectionSteps,
    terminalTools: [],
    executeTool,
    preSummaryPrompt: sectionProsePrompt,
    summaryPrompt: sectionSummaryPrompt,
  });

  // Extract section prose: find the last assistant message containing the section heading.
  // The prose is in resp.text of a step where the model outputs content (with or without tool calls).
  // lastResponse may be the handoff note from the summary step — do NOT use it as section text.
  // Extract section prose: find the longest assistant message with a ## heading.
  // Skip tool-calling steps (they have toolCalls) and short messages (<500 chars).
  let sectionText = "";
  let bestLength = 0;
  for (let i = result.messages.length - 1; i >= 0; i--) {
    const msg = result.messages[i];
    if (msg?.role !== "assistant" || typeof msg.content !== "string" || msg.toolCalls != null) continue;
    if (!msg.content.includes("## ") || msg.content.length < 500) continue;
    const hIdx = msg.content.indexOf("## ");
    const candidate = hIdx >= 0 ? msg.content.slice(hIdx) : msg.content;
    if (candidate.length > bestLength) {
      sectionText = candidate;
      bestLength = candidate.length;
    }
  }

  if (sectionText.length === 0) {
    log.warn(
      { module: "Writer" },
      `Section "${currentSection.title}": no prose found in messages, using lastResponse fallback`,
    );
    const fallback = result.lastResponse?.text ?? "";
    const hIdx = fallback.indexOf("## ");
    if (hIdx >= 0 && fallback.length - hIdx > 200) sectionText = fallback.slice(hIdx);
  }

  // Extract handoff note: lastResponse is from the summary step (handoff), not the prose step.
  // It's a handoff if it doesn't look like section prose (no ## heading).
  const handoffNote = result.lastResponse?.text ?? "";
  const isHandoff = handoffNote.length > 50 && !handoffNote.includes("## ");

  // Strip preamble before heading
  const headingIdx = sectionText.indexOf("## ");
  if (headingIdx > 0) {
    sectionText = sectionText.slice(headingIdx);
  }

  // Section prose already streamed via dr_agent_text during the prose step.
  // No separate emission needed — handoff is internal, not pushed to client.

  // Ensure section has a heading
  if (!sectionText.startsWith("##")) {
    sectionText = `## ${currentSection.title}\n\n${sectionText}`;
  }

  log.info(
    { module: "Writer" },
    `Section "${currentSection.title}" done: ${sectionText.length} chars` +
      (isHandoff ? `, handoff: ${handoffNote.length} chars` : "") +
      `, ${result.stats.steps} steps, ${result.stats.toolCalls} tool calls`,
  );

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: sectionCtx.agentId, stats: result.stats });

  return { text: sectionText, handoffNote: isHandoff ? handoffNote : "" };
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

function evidenceRegistryToChunks(registry: Map<string, RetrieveResult>): EvidenceChunk[] {
  return [...registry.values()].map((r) => ({
    objectId: r.objectId,
    paperId: r.paperId,
    paperTitle: r.paperTitle,
    authors: r.authors,
    journal: r.journal,
    doi: r.doi,
    quartile: r.quartile,
    year: r.year,
    content: r.content,
  }));
}

// ── Phase 3: Abstract ───────────────────────────────────────

async function generateAbstract(
  question: string,
  sections: Array<{ title: string; text: string }>,
  config: LlmProvider,
  signal?: AbortSignal,
): Promise<string> {
  const bodySummary = sections.map((s) => `## ${s.title}\n${s.text}`).join("\n\n");

  const prompt = [
    `Write a concise abstract (200-300 words) for a research report answering: "${question}"`,
    ``,
    `The report contains these sections:`,
    bodySummary,
    ``,
    `The abstract must cover 4 elements in order:`,
    `1. What has been achieved/found? — Lead with the key insight, not background`,
    `2. Why is this hard and important? — Position within the field`,
    `3. How was it done? — Scope and approach of the review`,
    `4. What is the most remarkable finding + confidence level? — Include specific numbers`,
    ``,
    `Rules:`,
    `- Do NOT start with a generic opener ("In recent years...", "X has attracted growing attention...")`,
    `- Do NOT include any citation tags ([1], [ctx-xxx], etc.) — the abstract is citation-free`,
    `- End with key limitations and confidence assessment`,
    `- Write in the SAME language as the research question. Keep technical terms in English.`,
  ].join("\n");

  return chatComplete(
    "You are a scientific writing assistant. Write a concise, informative abstract in the same language as the research question. Keep technical terms in English.",
    prompt,
    config,
    signal,
  );
}

// ── Phase 4: Code-level hard checks ──────────────────────────

interface HardCheckResult {
  issues: string[];
  stopFlags: string[];
  zeroCitationParagraphRate: number;
}

function runHardChecks(
  sections: Array<{ title: string; text: string }>,
  evidenceRegistry: Map<string, RetrieveResult>,
): HardCheckResult {
  const issues: string[] = [];
  const stopFlags: string[] = [];

  const allText = sections.map((s) => s.text).join("\n");

  // Check 1: Zero-citation paragraphs (> 30% → stop flag)
  const paragraphs = allText
    .split(/\n\n+/)
    .filter((p) => p.trim().length > 100 && !p.trim().startsWith("##") && !p.trim().startsWith("|"));
  const zeroCiteParagraphs = paragraphs.filter((p) => !/\[ctx-[a-f0-9-]+\]/.test(p));
  const zeroCiteRate = paragraphs.length > 0 ? zeroCiteParagraphs.length / paragraphs.length : 0;
  if (zeroCiteRate > 0.3) {
    stopFlags.push(`zero_citation_paragraphs: ${(zeroCiteRate * 100).toFixed(0)}%`);
  }

  // Check 2: Hallucination detection — [ctx-xxx] not in evidenceRegistry
  const allCtxTags = [...allText.matchAll(/\[ctx-[a-f0-9-]+\]/g)].map((m) => m[0].slice(1, -1));
  const unmatchedCitations = allCtxTags.filter((id) => !evidenceRegistry.has(id));
  if (unmatchedCitations.length > 0) {
    const unique = [...new Set(unmatchedCitations)];
    stopFlags.push(`hallucinated_citations: ${unique.length} [ctx-xxx] tags not in evidence registry`);
    issues.push(`Hallucinated citations: ${unique.slice(0, 5).join(", ")}`);
  }

  // Check 3: Library coverage — < 50% of registry papers cited in text
  const citedPaperIds = new Set<string>();
  for (const id of allCtxTags) {
    const evidence = evidenceRegistry.get(id);
    if (evidence != null) citedPaperIds.add(evidence.paperId);
  }
  const uniqueRegistryPapers = new Set([...evidenceRegistry.values()].map((e) => e.paperId)).size;
  const coverageRate = uniqueRegistryPapers > 0 ? citedPaperIds.size / uniqueRegistryPapers : 1;
  if (coverageRate < 0.5) {
    stopFlags.push(`citation_coverage: ${(coverageRate * 100).toFixed(0)}% of library papers cited`);
  }

  return {
    issues,
    stopFlags,
    zeroCitationParagraphRate: zeroCiteRate,
  };
}

// ── Phase 5: Independent Reviewer ───────────────────────────

interface ReviewFeedback {
  feedbackText: string;
  scores: { D1: number; D2: number; D3: number; D4: number };
  criticalCount: number;
}

async function runReviewer(
  question: string,
  sections: Array<{ title: string; text: string }>,
  abstract: string,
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
    `# Full Report to Review (${sections.length} sections)`,
    fullReport,
    ``,
    `# Reminder`,
    `Review this report using the 4-dimension rubric (D1-D4) in your system prompt.`,
    `Use get_corpus_overview to check library coverage. Cite specific sections and paragraphs for every issue.`,
    `End with SCORES: D1=X D2=X D3=X D4=X and CRITICAL count: N.`,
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
  });

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: reviewerCtx.agentId, stats: result.stats });

  const feedbackText = result.lastResponse?.text ?? "";

  // Extract only scores and critical count from text — rest passed as free text to Writer
  const scores = { D1: 1, D2: 1, D3: 1, D4: 1 };
  const scoresMatch = feedbackText.match(
    /\*{0,2}SCORES:?\*{0,2}\s*D1\s*=\s*(\d)\s*D2\s*=\s*(\d)\s*D3\s*=\s*(\d)\s*D4\s*=\s*(\d)/,
  );
  if (scoresMatch != null) {
    scores.D1 = parseInt(scoresMatch[1]!, 10);
    scores.D2 = parseInt(scoresMatch[2]!, 10);
    scores.D3 = parseInt(scoresMatch[3]!, 10);
    scores.D4 = parseInt(scoresMatch[4]!, 10);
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

async function runTargetedRevision(
  question: string,
  sections: Array<{ title: string; text: string }>,
  reviewerFeedback: string,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  signal?: AbortSignal,
): Promise<Array<{ title: string; text: string }>> {
  const fullDraft = sections.map((s) => s.text).join("\n\n");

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
    reviewerFeedback,
    ``,
    `## Instructions`,
    `1. Read the reviewer feedback carefully. Focus on CRITICAL and MAJOR issues.`,
    `2. Use search_library / read_paper to find correct evidence when the reviewer flags wrong citations or fabricated claims.`,
    `3. When done searching, output the COMPLETE revised report with ALL ${sections.length} sections.`,
    `- Only modify parts flagged by the reviewer — preserve everything else`,
    `- Cite evidence using [ctx-objectId] tags from search_library results`,
    `- Keep all ## headings exactly as they are`,
    `- Keep the same language as the original`,
  ].join("\n");

  const revisionCtx: ToolContext = {
    ...ctx,
    todoState: new TodoState(),
    agentId: "revision",
    signal,
  };

  const prosePrompt =
    "SYSTEM: Research complete. Now output the COMPLETE revised report. " +
    `Include ALL ${sections.length} sections, each starting with its ## heading. ` +
    "Only modify parts flagged by the reviewer. Cite evidence using [ctx-objectId] tags.";

  const result = await runAgentLoop({
    systemPrompt: buildRevisionPrompt(),
    userMessage,
    tools: WRITER_TOOLS,
    config,
    ctx: revisionCtx,
    maxSteps: drConfig.maxWriterSteps,
    terminalTools: [],
    executeTool,
    preSummaryPrompt: prosePrompt,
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

  if (matches.length !== sections.length) {
    log.warn(
      { module: "Writer" },
      `Revision structure mismatch (got ${matches.length} sections, expected ${sections.length}), keeping original`,
    );
    return sections;
  }

  const revised: Array<{ title: string; text: string }> = [];
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i]!.index;
    const end = i + 1 < matches.length ? matches[i + 1]!.index : revisedText.length;
    revised.push({ title: matches[i]!.title, text: revisedText.slice(start, end).trim() });
  }

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: revisionCtx.agentId, stats: result.stats });

  log.info(
    { module: "Writer" },
    `Revision: ${revised.length} sections revised (agent loop, ${result.stats.toolCalls} tool calls)`,
  );
  return revised;
}

// ── Phase 7: Assembly ───────────────────────────────────────

function assembleReport(
  abstract: string,
  sections: Array<{ title: string; text: string }>,
  evidenceRegistry: Map<string, RetrieveResult>,
): string {
  const cleanAbstract = abstract.replace(/\[ctx-[a-f0-9-]+\]/g, "").replace(/\[\d+\]/g, "");
  const fullText = [cleanAbstract, ...sections.map((s) => s.text)].join("\n\n");

  // Step 1: Collect all [ctx-xxx] citations in order of first appearance
  const ctxRegex = /\[ctx-[a-f0-9-]+\]/g;
  const seenObjectIds: string[] = [];
  const seenSet = new Set<string>();
  let match;
  while ((match = ctxRegex.exec(fullText)) != null) {
    const objectId = match[0].slice(1, -1); // strip [ ]
    if (!seenSet.has(objectId)) {
      seenSet.add(objectId);
      seenObjectIds.push(objectId);
    }
  }

  // Step 2: Group by paperId — one reference number per paper, not per chunk
  const paperIdToNum = new Map<string, number>();
  const objectIdToNum = new Map<string, number>();
  const refList: Array<{ num: number; paperId: string; evidence: RetrieveResult }> = [];
  let refCounter = 1;

  for (const objectId of seenObjectIds) {
    const evidence = evidenceRegistry.get(objectId);
    if (evidence == null) {
      // Hallucinated citation — no match in registry
      objectIdToNum.set(objectId, 0); // will be left as [ctx-xxx] in output
      continue;
    }
    const existingNum = paperIdToNum.get(evidence.paperId);
    if (existingNum != null) {
      // Same paper already has a reference number
      objectIdToNum.set(objectId, existingNum);
    } else {
      paperIdToNum.set(evidence.paperId, refCounter);
      objectIdToNum.set(objectId, refCounter);
      refList.push({ num: refCounter, paperId: evidence.paperId, evidence });
      refCounter++;
    }
  }

  // Step 3: Replace [ctx-xxx] with [N] in text — graceful degradation for unmatched
  const remapCitations = (text: string): string =>
    text.replace(/\[ctx-[a-f0-9-]+\]/g, (tag) => {
      const objectId = tag.slice(1, -1);
      const num = objectIdToNum.get(objectId);
      return num != null && num > 0 ? `[${num}]` : tag;
    });

  const remappedAbstract = remapCitations(abstract);
  const remappedSections = sections.map((s) => ({ ...s, text: remapCitations(s.text) }));

  // Step 4: Build References list with full metadata
  const references = refList
    .map((ref) => {
      const e = ref.evidence;
      const authorStr = e.authors.length > 0 ? `${e.authors[0]}${e.authors.length > 1 ? " et al." : ""}` : "Unknown";
      const journal = e.quartile != null ? `*${e.journal}* (${e.quartile})` : `*${e.journal}*`;
      const doi = e.doi != null ? ` DOI: ${e.doi}` : "";
      return `[${ref.num}] ${authorStr}. "${e.paperTitle}." ${journal}, ${e.year}.${doi}`;
    })
    .join("\n");

  const parts = [
    `## Abstract\n\n${remappedAbstract}`,
    ...remappedSections.map((s) => s.text),
    references.length > 0 ? `## References\n\n${references}` : "",
  ].filter(Boolean);

  return parts.join("\n\n");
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
}

function auditEvidenceCoverage(allEvidence: EvidenceChunk[], reportText: string): EvidenceAudit {
  const uniquePapers = new Set(allEvidence.map((e) => e.paperId).filter((id) => id.length > 0));

  // Count [N] references in body (exclude References section)
  const refsStart = reportText.indexOf("## References");
  const bodyText = refsStart >= 0 ? reportText.slice(0, refsStart) : reportText;
  const numberedRefs = new Set([...bodyText.matchAll(/\[(\d+)\]/g)].map((m) => m[1]));
  // Count [ctx-xxx] that weren't converted — hallucinated or unmatched
  const unmatchedCitations = [...bodyText.matchAll(/\[ctx-[a-f0-9-]+\]/g)].length;

  return {
    totalEvidence: allEvidence.length,
    totalPapers: uniquePapers.size,
    citedPapers: numberedRefs.size,
    coverageRatio: uniquePapers.size > 0 ? Math.min(numberedRefs.size / uniquePapers.size, 1) : 1,
    unmatchedCitations,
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
