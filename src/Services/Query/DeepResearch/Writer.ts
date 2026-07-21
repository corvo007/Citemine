/* eslint-disable @typescript-eslint/no-non-null-assertion */
import type { z } from "zod";
import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { WRITER_TOOLS, REVIEWER_TOOLS, executeTool } from "./Tools";
import type { DeepResearchConfig, OutlineSection, WriterHandoff } from "@/Types/DeepResearch";
import { writerOutlineSchema } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import {
  buildWriterSectionPrompt,
  buildRevisionPrompt,
  buildReviewerPrompt,
  OUTLINE_SYSTEM_PROMPT,
  buildOutlineUserPrompt,
  ABSTRACT_SYSTEM_PROMPT,
  buildAbstractUserPrompt,
  SECTION_PROSE_PROMPT,
  SECTION_HANDOFF_PROMPT,
  buildRevisionProsePrompt,
  REVIEWER_SUMMARY_PROMPT,
} from "./Prompts";
import { chatComplete } from "@/Providers/LLM";
import { jsonrepair } from "jsonrepair";
import { TodoState } from "./TodoState";
import type { RetrieveResult } from "@/Types/Library";
import { ShortTagRegistry, remapShortCitations } from "@/Services/Query/CitationRepair";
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

  const evidenceRegistry = ctx.evidenceRegistry ?? new Map<string, RetrieveResult>();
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

    const writeAttempt = async () =>
      writeSectionWithAgentLoop(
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

    const insertPlaceholder = () => {
      writtenSections.push({
        title: section.title,
        text: `## ${section.title}\n\n*[This section could not be generated due to a transient error. The evidence for this topic is available in the research library.]*`,
      });
      prevSectionHandoff = "";
      emit("dr_writing_section", { sectionIndex: i, title: section.title, status: "done" });
    };

    try {
      const result = await writeAttempt();
      writtenSections.push({ title: section.title, text: result.text });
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
        insertPlaceholder();
        continue;
      }
      log.warn(
        { module: "Writer" },
        `Section "${section.title}" failed (retryable), retrying after 5s: ${err instanceof Error ? err.message : String(err)}`,
      );
      try {
        await new Promise((r) => setTimeout(r, 5000));
        if (signal?.aborted) throw err;
        const result = await writeAttempt();
        writtenSections.push({ title: section.title, text: result.text });
        prevSectionHandoff = result.handoffNote;
        emit("dr_writing_section", { sectionIndex: i, title: section.title, status: "done" });
      } catch (retryErr) {
        if (signal?.aborted) throw retryErr;
        log.error({ module: "Writer" }, `Section "${section.title}" failed after retry. Inserting placeholder.`);
        insertPlaceholder();
      }
    }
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
    `Phase 5: review done — D1=${reviewFeedback.scores.D1} D2=${reviewFeedback.scores.D2} D3=${reviewFeedback.scores.D3} D4=${reviewFeedback.scores.D4} D5=${reviewFeedback.scores.D5}, ${reviewFeedback.criticalCount} critical`,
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
  const preAssemblyText = revisedSections.map((s) => s.text).join("\n") + "\n" + abstract;
  const assembly = assembleReport(abstract, revisedSections, evidenceRegistry);
  const fullReport = assembly.text;

  emit("dr_writing_facts", { references: assembly.references, evidenceChunks: allEvidence });

  const audit = auditEvidenceCoverage(allEvidence, fullReport, preAssemblyText);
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

  const prompt = buildOutlineUserPrompt(question, handoff.evaluatorAssessment, handoff.researchSummaries, corpusLine);

  const resp = await chatComplete(OUTLINE_SYSTEM_PROMPT, prompt, config, signal);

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
  const outlineSummary = outline.sections.map((s, i) => `${i + 1}. ${s.title} — ${s.direction}`).join("\n");

  const previousSectionText =
    previousSections.length > 0
      ? previousSections.map((s) => `### ${s.title}\n${s.text}`).join("\n\n")
      : "(This is the first section)";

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
    ``,
    `# Reminder`,
    `Search the library for evidence, then write this section using the short [E#] citation tags shown at the start of each result.`,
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
    `Argument direction: ${currentSection.direction}`,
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

  // Remap this section's [E#] short tags back to canonical [ctx-…] for downstream assembly; drop any
  // [E#] the model invented that the registry can't resolve (a dropped citation beats a wrong one).
  sectionText = remapShortCitations(sectionText, sectionShortTags.toCanonicalMap()).replace(/\[E\d+\]/g, "");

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

  // Strategy 2: heading-based fallback (model ignored marker instruction)
  const handoffHeadingRegex = /\n## (?:Handoff|Hand-off|HANDOFF|交接)[^\n]*/i;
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
  return chatComplete(ABSTRACT_SYSTEM_PROMPT, buildAbstractUserPrompt(question, bodySummary), config, signal);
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
  scores: { D1: number; D2: number; D3: number; D4: number; D5: number };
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

  const result = await runAgentLoop({
    systemPrompt: buildRevisionPrompt(),
    userMessage,
    tools: WRITER_TOOLS,
    config,
    ctx: revisionCtx,
    maxSteps: drConfig.maxWriterSteps,
    terminalTools: [],
    executeTool,
    preSummaryPrompt: buildRevisionProsePrompt(sections.length),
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

  // Parse revised sections from output
  const revisedParsed: Array<{ title: string; text: string }> = [];
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i]!.index;
    const end = i + 1 < matches.length ? matches[i + 1]!.index : revisedText.length;
    revisedParsed.push({ title: matches[i]!.title, text: revisedText.slice(start, end).trim() });
  }

  // Per-section matching: match revised sections to originals by title similarity,
  // apply matched revisions, keep originals for unmatched sections.
  // This prevents truncated revision output from silently dropping sections.
  const revisedByTitle = new Map(revisedParsed.map((s) => [s.title.toLowerCase(), s]));
  let matched = 0;
  const merged = sections.map((orig) => {
    const key = orig.title.toLowerCase();
    const exact = revisedByTitle.get(key);
    if (exact != null) {
      revisedByTitle.delete(key);
      matched++;
      return exact;
    }
    // Fuzzy: check if any revised title starts with or contains the original title
    for (const [rKey, rVal] of revisedByTitle) {
      if (rKey.includes(key) || key.includes(rKey)) {
        revisedByTitle.delete(rKey);
        matched++;
        return rVal;
      }
    }
    return orig;
  });

  if (matches.length !== sections.length) {
    log.warn(
      { module: "Writer" },
      `Revision structure mismatch (got ${matches.length} sections, expected ${sections.length}), matched ${matched} by title`,
    );
  }

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: revisionCtx.agentId, stats: result.stats });

  log.info(
    { module: "Writer" },
    `Revision: ${matched}/${sections.length} sections revised, ${sections.length - matched} kept original (${result.stats.toolCalls} tool calls)`,
  );
  return merged;
}

// ── Phase 7: Assembly ───────────────────────────────────────

interface AssembledReference {
  refNum: number;
  paperId: string;
  paperTitle: string;
  authors: string[];
  year: number;
  journal: string;
  doi: string | null;
  quartile: string | null;
  content: string;
  pageNumber: number | null;
}

interface AssemblyResult {
  text: string;
  references: AssembledReference[];
}

function assembleReport(
  abstract: string,
  sections: Array<{ title: string; text: string }>,
  evidenceRegistry: Map<string, RetrieveResult>,
): AssemblyResult {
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

  // Step 3: Replace [ctx-xxx] with [N] — strip unmatched (hallucinated citations are worse than no citation)
  const remapCitations = (text: string): string =>
    text.replace(/\[ctx-[a-f0-9-]+\]/g, (tag) => {
      const objectId = tag.slice(1, -1);
      const num = objectIdToNum.get(objectId);
      return num != null && num > 0 ? `[${num}]` : "";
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

  const assembledRefs: AssembledReference[] = refList.map((ref) => ({
    refNum: ref.num,
    paperId: ref.paperId,
    paperTitle: ref.evidence.paperTitle,
    authors: ref.evidence.authors,
    year: ref.evidence.year,
    journal: ref.evidence.journal,
    doi: ref.evidence.doi,
    quartile: ref.evidence.quartile,
    content: ref.evidence.content.slice(0, 500),
    pageNumber: ref.evidence.pageNumber,
  }));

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
}

function auditEvidenceCoverage(
  allEvidence: EvidenceChunk[],
  reportText: string,
  preAssemblyText: string,
): EvidenceAudit {
  const uniquePapers = new Set(allEvidence.map((e) => e.paperId).filter((id) => id.length > 0));

  // Count [N] references in assembled body (exclude References section)
  const refsStart = reportText.indexOf("## References");
  const bodyText = refsStart >= 0 ? reportText.slice(0, refsStart) : reportText;
  const numberedRefs = new Set([...bodyText.matchAll(/\[(\d+)\]/g)].map((m) => m[1]));
  // Count [ctx-xxx] in pre-assembly text — tags that assembly couldn't map to evidence registry
  const unmatchedCitations = [...preAssemblyText.matchAll(/\[ctx-[a-f0-9-]+\]/g)].filter(
    (m) => !allEvidence.some((e) => `[${e.objectId}]` === m[0]),
  ).length;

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
