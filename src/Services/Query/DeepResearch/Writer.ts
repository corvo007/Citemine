import { z } from "zod";
import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { WRITER_TOOLS, executeTool } from "./Tools";
import type { EvaluationResult, DeepResearchConfig, OutlineSection } from "@/Types/DeepResearch";
import { writerOutlineSchema } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import type { SseEventType } from "@/Types/Query";
import { buildWriterEvidenceGatheringPrompt } from "./Prompts";
import { chatComplete, streamChatWithHistory } from "@/Providers/LLM";
import type { ChatMessage } from "@/Providers/LLMTools";
import { jsonrepair } from "jsonrepair";
import { TodoState } from "./TodoState";

/**
 * Writer agent: multi-phase pipeline.
 *
 * Phase 1:   Evidence gathering (AgentLoop with tools, prefilled from Evaluator)
 * Phase 2:   Outline generation + evidence allocation (redistribute unallocated)
 * Phase 3:   Section generation (intro serial → body parallel → synth serial)
 * Phase 3.5: Citation gap check → rewrite low-citation sections
 * Phase 4:   Abstract (written last, from body summaries)
 * Phase 4.5: Coherence review (academic editor, full text revision)
 * Phase 5:   Assembly (citation remap [ctx-xxx]→[N], References) + audit
 */
export async function runWriter(
  question: string,
  evaluation: EvaluationResult,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  signal?: AbortSignal,
  prefilledEvidence?: import("@/Types/Library").RetrieveResult[],
): Promise<string> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_progress", { phase: "writing" });

  // ── Phase 1: Evidence gathering ──
  const todoState = new TodoState();
  ctx.todoState = todoState;
  // Initialize evidence registry — search_library/read_paper write structured data here
  const evidenceRegistry = new Map<string, import("@/Types/Library").RetrieveResult>();
  ctx.evidenceRegistry = evidenceRegistry;

  // Pre-populate with Evaluator's verified evidence (evidence handoff — avoids redundant searches)
  if (prefilledEvidence != null && prefilledEvidence.length > 0) {
    for (const e of prefilledEvidence) evidenceRegistry.set(e.objectId, e);
    const papers = new Set(prefilledEvidence.map((e) => e.paperId)).size;
    console.log(`[Writer] Pre-filled ${prefilledEvidence.length} evidence chunks from ${papers} verified papers`);
  }

  const prefillCount = evidenceRegistry.size;
  const phase1Result = await runAgentLoop({
    systemPrompt: buildWriterEvidenceGatheringPrompt(),
    userMessage: formatWriterTask(question, evaluation, prefillCount),
    tools: WRITER_TOOLS,
    config,
    ctx,
    maxSteps: drConfig.maxWriterSteps, // Phase 2-5 don't use AgentLoop, so no need to reserve budget
    terminalTools: [],
    executeTool,
  });

  // Read evidence from structured registry (populated by search_library/read_paper during Phase 1)
  const allEvidence = evidenceRegistryToChunks(evidenceRegistry);

  if (allEvidence.length === 0) {
    throw new Error(
      `Writer evidence registry is empty after Phase 1 (${phase1Result.messages.length} messages). ` +
        `search_library/read_paper should populate ctx.evidenceRegistry during execution.`,
    );
  }

  // ── Phase 2: Outline generation ──
  emit("dr_progress", { phase: "writing_outline" });
  const outline = await generateOutline(question, allEvidence, phase1Result.messages, config, signal);
  emit("dr_writing_outline", { sections: outline.sections });

  // Allocate evidence to sections (with unallocated redistribution)
  const evidenceMap = allocateEvidence(outline.sections, allEvidence);

  // Evidence statistics for refusal threshold
  const totalEvidence = [...evidenceMap.values()].reduce((sum, ev) => sum + ev.length, 0);
  const uniqueSourcePapers = new Set(allEvidence.map((e) => e.paperId)).size;
  emit("dr_writing_facts", {
    sections: outline.sections.map((_, i) => ({
      sectionId: `section-${i + 1}`,
      factCount: evidenceMap.get(`section-${i + 1}`)?.length ?? 0,
      deduplicatedFrom: evidenceMap.get(`section-${i + 1}`)?.length ?? 0,
    })),
  });

  // Global evidence threshold: refuse only when truly nothing found
  if (totalEvidence < 5 || uniqueSourcePapers < 2) {
    console.warn(
      `[Writer] Insufficient evidence: ${totalEvidence} chunks from ${uniqueSourcePapers} papers — refusing to write`,
    );
    const refusal =
      `# ${question}\n\n` +
      `## Evidence Assessment\n\n` +
      `Insufficient evidence was found in the research corpus to produce a reliable report.\n\n` +
      `- Evidence chunks: ${totalEvidence} (minimum: 5)\n` +
      `- Unique papers: ${uniqueSourcePapers} (minimum: 2)\n\n` +
      `Further literature search is recommended. The research library may not contain papers relevant to this question.`;
    emit("answer_delta", { text: refusal });
    emit("answer", { text: refusal });
    return refusal;
  }

  // ── Phase 3: Section generation (parallel body + serial bookends) ──
  //
  // Structure: Introduction (serial) → Body sections (parallel) → Discussion + Conclusion (serial)
  // Body sections are independent — each has its own evidence, no cross-references.
  // Discussion/Conclusion see all prior sections for synthesis.
  emit("dr_progress", { phase: "writing_sections" });
  const sections = outline.sections.filter((s): s is OutlineSection => s != null);

  // Classify sections: first = intro, last 2 = discussion+conclusion, middle = body (parallelizable)
  const introSection = sections[0];
  const bodyStart = 1;
  const synthStart = Math.max(bodyStart, sections.length - 2); // last 2 sections are synthesis
  const bodySections = sections.slice(bodyStart, synthStart);
  const synthSections = sections.slice(synthStart);

  // Enrich synthesis sections (Discussion/Conclusion) with ALL evidence for cross-section synthesis
  for (let i = synthStart; i < sections.length; i++) {
    const synthId = `section-${i + 1}`;
    const existing = evidenceMap.get(synthId) ?? [];
    if (existing.length < 5) {
      const seen = new Set(existing.map((e) => e.objectId));
      const additional = allEvidence.filter((e) => !seen.has(e.objectId));
      evidenceMap.set(synthId, [...existing, ...additional]);
      console.log(
        `[Writer] Enriched synthesis section "${sections[i]!.title}" with ${additional.length} additional evidence (${existing.length} → ${existing.length + additional.length})`,
      );
    }
  }

  const writtenSections: Array<{ title: string; text: string }> = [];

  // Helper: generate or placeholder
  const writeOne = async (
    section: OutlineSection,
    idx: number,
    prevSections: Array<{ title: string; text: string }>,
    mode: "standalone" | "sequential",
  ): Promise<{ title: string; text: string }> => {
    const sectionId = `section-${idx + 1}`;
    const evidence = evidenceMap.get(sectionId) ?? [];
    const isTopicSection = idx > 0 && idx < synthStart;
    emit("dr_writing_section", { sectionId, title: section.title });

    // Only topic sections with 0 evidence get placeholder — intro/synthesis can write without dedicated evidence
    if (evidence.length === 0 && isTopicSection) {
      console.log(`[Writer] Section "${section.title}" — 0 evidence (topic section), inserting placeholder`);
      return {
        title: section.title,
        text: `## ${section.title}\n\nInsufficient evidence was found in the research corpus to address this topic. Further literature search is recommended.`,
      };
    }

    const evidenceLimited = isTopicSection && evidence.length > 0 && evidence.length < 3;
    console.log(
      `[Writer] Section "${section.title}" — ${evidence.length} evidence chunks, generating (${mode})${evidenceLimited ? " [evidence-limited]" : ""}...`,
    );
    const text = await generateSection(
      question,
      sections,
      mode === "standalone" ? [] : prevSections,
      section,
      evidence,
      config,
      signal,
      mode === "sequential" ? emit : undefined,
      evidenceLimited,
    );
    return { title: section.title, text };
  };

  // Phase 3a: Introduction (serial — sets the stage)
  if (introSection != null) {
    writtenSections.push(await writeOne(introSection, 0, [], "sequential"));
  }

  // Phase 3b: Body sections (parallel — independent, self-contained evidence)
  if (bodySections.length > 0) {
    console.log(`[Writer] Phase 3b: writing ${bodySections.length} body sections in parallel...`);
    const bodyResults = await Promise.all(
      bodySections.map((section, i) => writeOne(section, bodyStart + i, [], "standalone")),
    );
    writtenSections.push(...bodyResults);
  }

  // Phase 3c: Discussion + Conclusion (serial — synthesize all above)
  for (let i = 0; i < synthSections.length; i++) {
    const section = synthSections[i]!;
    writtenSections.push(await writeOne(section, synthStart + i, writtenSections, "sequential"));
  }

  // ── Phase 3.5: Citation gap check — rewrite sections with low citation rate ──
  const CITATION_REWRITE_THRESHOLD = 0.4; // rewrite if < 40% of allocated evidence cited
  for (let i = 0; i < writtenSections.length; i++) {
    const sectionId = `section-${i + 1}`;
    const allocated = evidenceMap.get(sectionId) ?? [];
    if (allocated.length < 3) continue; // too few evidence to judge

    const sectionCited = new Set(
      [...writtenSections[i]!.text.matchAll(/\[ctx-[a-f0-9]+\]/g)].map((m) => m[0].slice(1, -1)),
    );
    const citationRate = sectionCited.size / allocated.length;

    if (citationRate < CITATION_REWRITE_THRESHOLD) {
      const missed = allocated.filter((e) => !sectionCited.has(e.objectId));
      console.warn(
        `[Writer] Section "${writtenSections[i]!.title}" cited ${sectionCited.size}/${allocated.length} (${(citationRate * 100).toFixed(0)}%) — rewriting with ${missed.length} missed evidence`,
      );
      // Rewrite with ALL evidence (original + missed) and a hint about what was missed
      const rewriteEvidence = [...allocated]; // full set, not just missed
      const isTopicSection = i > 0 && i < synthStart;
      const text = await generateSection(
        question,
        sections,
        i > 0 ? writtenSections.slice(0, i) : [],
        sections[i]!,
        rewriteEvidence,
        config,
        signal,
        undefined, // no streaming on rewrite (don't double-stream)
        isTopicSection && rewriteEvidence.length < 3,
      );
      writtenSections[i] = { title: writtenSections[i]!.title, text };
    }
  }

  // ── Phase 4: Abstract (written last) ──
  console.log(`[Writer] Phase 4: generating abstract...`);
  emit("dr_progress", { phase: "writing_abstract" });
  const abstract = await generateAbstract(question, writtenSections, config, signal);
  console.log(`[Writer] Phase 4: abstract done (${abstract.length} chars)`);

  // ── Phase 4.5: Coherence review (non-critical — fall back to original if LLM/network fails) ──
  console.log(`[Writer] Phase 4.5: coherence review...`);
  emit("dr_progress", { phase: "writing_coherence" });
  let revisedSections = writtenSections;
  try {
    revisedSections = await reviewCoherence(question, writtenSections, abstract, config, signal);
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    console.warn(
      `[Writer] Coherence review failed, keeping original sections: ${err instanceof Error ? err.message : err}`,
    );
  }

  // ── Phase 5: Assembly + Audit ──
  // All evidence allocated to sections is considered "cited" (structural tracking, not regex on LLM output — lesson #38)
  const citedObjectIds = new Set<string>();
  for (const ev of evidenceMap.values()) {
    for (const e of ev) citedObjectIds.add(e.objectId);
  }
  const fullReport = assembleReport(abstract, revisedSections, allEvidence, citedObjectIds);

  // Post-hoc citation audit: compare allocated evidence vs actually cited in report text
  // This is validation, not data flow — scanning final output to detect Writer omissions
  const actualCitedIds = new Set([...fullReport.matchAll(/\[ctx-[a-f0-9]+\]/g)].map((m) => m[0].slice(1, -1)));
  const allocatedCount = citedObjectIds.size;
  const actuallyCited = actualCitedIds.size;
  const missedCitations = [...citedObjectIds].filter((id) => !actualCitedIds.has(id));
  const missedPapers = new Set(
    missedCitations.map((id) => allEvidence.find((e) => e.objectId === id)?.paperId).filter(Boolean),
  );
  if (missedCitations.length > 0) {
    console.warn(
      `[Writer] Citation gap: ${actuallyCited}/${allocatedCount} evidence chunks actually cited in text, ${missedPapers.size} papers with unused evidence`,
    );
  }

  const audit = auditEvidenceCoverage(allEvidence, citedObjectIds);
  // Extend audit with actual citation data
  const extendedAudit = { ...audit, actuallyCitedChunks: actuallyCited, missedChunks: missedCitations.length };
  emit("dr_evidence_audit", extendedAudit);
  if (audit.coverageRatio < 0.3 && audit.totalPapers > 0) {
    console.error(
      `[Writer] CRITICAL: Evidence coverage ${(audit.coverageRatio * 100).toFixed(0)}% — report may contain unsupported claims`,
    );
  } else if (audit.coverageRatio < 0.8) {
    console.warn(`[Writer] Evidence coverage ratio ${(audit.coverageRatio * 100).toFixed(0)}% < 80%`);
  }

  emit("answer_delta", { text: fullReport });
  emit("answer", { text: fullReport });
  ctx.emitDrEvent?.flush();
  return fullReport;
}

// ── Phase 2: Outline ──────────────────────────────────────

async function generateOutline(
  question: string,
  evidence: EvidenceChunk[],
  messages: ChatMessage[],
  config: LlmProvider,
  signal?: AbortSignal,
): Promise<z.infer<typeof writerOutlineSchema>> {
  const evidenceSummary = evidence
    .slice(0, 30) // Cap to prevent token explosion
    .map((e) => `[${e.objectId}] ${e.paperTitle} (${e.year}): ${e.content.slice(0, 150)}`)
    .join("\n");

  const prompt = [
    `Based on your evidence gathering, create a detailed outline for a research report answering: "${question}"`,
    ``,
    `Available evidence (${evidence.length} chunks):`,
    evidenceSummary,
    ``,
    `Output a JSON object:`,
    `{"sections":[{"title":"Section Title","keyPoints":["point 1","point 2"],"evidenceIds":["ctx-42","ctx-108"]}]}`,
    ``,
    `Requirements:`,
    `- 6-10 sections (do NOT include Abstract — it will be written separately)`,
    `- Start with Introduction, end with Discussion then Conclusion`,
    `- Each section should cite ≥3 different evidence chunks`,
    `- Allocate ALL ${evidence.length} evidence chunks to sections — do NOT leave any unused`,
    `- evidenceIds must use the objectId values from the evidence list above (e.g. ctx-1c317a75)`,
    `- keyPoints should be specific enough to guide writing (not generic like "discuss findings")`,
    `- Section titles should be in the SAME language as the research question`,
  ].join("\n");

  // Use the existing conversation as context for better outline
  const outlineMessages: ChatMessage[] = [
    ...messages.slice(0, 2), // system + user
    { role: "user", content: prompt },
  ];
  const resp = await chatComplete(outlineMessages[0]?.content ?? "", prompt, config, signal);

  try {
    // Extract JSON from response — LLM may wrap it in markdown, code fences, or preamble text
    let raw = resp;
    // Try extracting from code fence first
    const fenceMatch = resp.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
    if (fenceMatch != null) raw = fenceMatch[1]!;
    // Otherwise find the first { to last }
    else {
      const firstBrace = raw.indexOf("{");
      const lastBrace = raw.lastIndexOf("}");
      if (firstBrace >= 0 && lastBrace > firstBrace) raw = raw.slice(firstBrace, lastBrace + 1);
    }
    const repaired = jsonrepair(raw);
    const json = JSON.parse(repaired);
    const parsed = writerOutlineSchema.safeParse(json);
    if (parsed.success) return parsed.data;
    console.warn("[Writer] Outline Zod validation failed:", JSON.stringify(parsed.error.issues).slice(0, 300));
  } catch (err) {
    console.warn("[Writer] Outline JSON parse failed:", (err as Error).message, "Response:", resp.slice(0, 200));
  }

  // Fallback: minimal outline
  console.warn("[Writer] Outline parse failed, using minimal outline");
  return {
    sections: [
      { title: "Introduction", keyPoints: ["Background and context"], evidenceIds: [] },
      { title: "Findings", keyPoints: ["Key results"], evidenceIds: evidence.slice(0, 5).map((e) => e.objectId) },
      { title: "Discussion", keyPoints: ["Synthesis and limitations"], evidenceIds: [] },
      { title: "Conclusion", keyPoints: ["Summary"], evidenceIds: [] },
    ],
  };
}

// ── Evidence extraction & allocation ──────────────────────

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

/** Convert structured evidence registry to EvidenceChunk array for outline/fact extraction. */
function evidenceRegistryToChunks(registry: Map<string, import("@/Types/Library").RetrieveResult>): EvidenceChunk[] {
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

/** Map section IDs → evidence chunks using outline's evidenceIds, then redistribute unallocated. */
function allocateEvidence(sections: OutlineSection[], allEvidence: EvidenceChunk[]): Map<string, EvidenceChunk[]> {
  const evidenceById = new Map(allEvidence.map((e) => [e.objectId, e]));
  const result = new Map<string, EvidenceChunk[]>();
  const allocated = new Set<string>();

  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    if (section == null) continue;
    const sectionId = `section-${i + 1}`;
    const sectionEvidence = section.evidenceIds
      .map((id) => evidenceById.get(id))
      .filter((e): e is EvidenceChunk => e != null);
    for (const e of sectionEvidence) allocated.add(e.objectId);
    result.set(sectionId, sectionEvidence);
  }

  // Redistribute unallocated evidence to body sections (not intro/synthesis)
  const unallocated = allEvidence.filter((e) => !allocated.has(e.objectId));
  if (unallocated.length > 0) {
    const bodyStart = 1;
    const synthStart = Math.max(bodyStart, sections.length - 2);
    const bodySectionIds = Array.from({ length: synthStart - bodyStart }, (_, i) => `section-${bodyStart + i + 1}`);
    if (bodySectionIds.length > 0) {
      console.log(
        `[Writer] ${unallocated.length}/${allEvidence.length} evidence chunks unallocated, redistributing to ${bodySectionIds.length} body sections`,
      );
      bodySectionIds.sort((a, b) => (result.get(a)?.length ?? 0) - (result.get(b)?.length ?? 0));
      for (let i = 0; i < unallocated.length; i++) {
        const targetId = bodySectionIds[i % bodySectionIds.length]!;
        result.get(targetId)!.push(unallocated[i]!);
      }
    }
  }

  return result;
}

// ── Evidence capping ──────────────────────────────────────

/** Cap evidence to topN, prioritizing diversity (unique papers first, then by score). */
function capEvidence(evidence: EvidenceChunk[], topN: number): EvidenceChunk[] {
  if (evidence.length <= topN) return evidence;
  // First pass: pick best chunk per paper (by content length as proxy for richness)
  const byPaper = new Map<string, EvidenceChunk>();
  for (const e of evidence) {
    const existing = byPaper.get(e.paperId);
    if (existing == null || e.content.length > existing.content.length) {
      byPaper.set(e.paperId, e);
    }
  }
  const diverse = [...byPaper.values()].slice(0, topN);
  if (diverse.length >= topN) return diverse;
  // Fill remaining slots with additional chunks
  const used = new Set(diverse.map((e) => e.objectId));
  for (const e of evidence) {
    if (diverse.length >= topN) break;
    if (!used.has(e.objectId)) {
      diverse.push(e);
      used.add(e.objectId);
    }
  }
  return diverse;
}

// ── Phase 3: Section-by-section generation ────────────────

async function generateSection(
  question: string,
  allSections: OutlineSection[],
  previousSections: Array<{ title: string; text: string }>,
  currentSection: OutlineSection,
  evidence: EvidenceChunk[],
  config: LlmProvider,
  signal?: AbortSignal,
  emit?: (event: SseEventType, data: unknown) => void,
  evidenceLimited?: boolean,
): Promise<string> {
  const outlineSummary = allSections
    .map((s, i) => {
      const done = previousSections.some((p) => p.title === s.title);
      return `${done ? "[x]" : "[ ]"} ${i + 1}. ${s.title}`;
    })
    .join("\n");

  const isStandalone = previousSections.length === 0 && allSections.indexOf(currentSection) > 0;
  const previousSummary = isStandalone
    ? "(This section is written independently — do NOT reference other sections. Write as self-contained.)"
    : previousSections.length > 0
      ? previousSections.map((s) => `### ${s.title}\n${summarizeSection(s.text)}`).join("\n\n")
      : "(This is the first section)";

  // Pass evidence chunks directly — cap at top 15 by diversity (unique papers first)
  const cappedEvidence = capEvidence(evidence, 15);
  const evidenceText = cappedEvidence
    .map((e, i) => {
      const authorStr = e.authors.length > 0 ? `${e.authors[0]}${e.authors.length > 1 ? " et al." : ""}` : "";
      const header =
        authorStr.length > 0
          ? `[E${i + 1}] ${authorStr} (${e.year}). "${e.paperTitle}". ${e.journal}`
          : `[E${i + 1}] "${e.paperTitle}" (${e.year}). ${e.journal}`;
      return `${header}\nobjectId: ${e.objectId}\n${e.content}`;
    })
    .join("\n\n");

  // Detect quantitative data for table hint (regex on evidence text)
  const quantPattern = /(?:HR|OR|RR|CI|hazard ratio|odds ratio|risk ratio|confidence interval|p\s*[=<])\s*[\d.]/i;
  const quantEvidence = cappedEvidence.filter((e) => quantPattern.test(e.content));
  const uniqueQuantPapers = new Set(quantEvidence.map((e) => e.paperId)).size;
  const tableHint =
    quantEvidence.length >= 3 && uniqueQuantPapers >= 3
      ? `\n\n# TABLE REQUIRED\nThe evidence contains ${quantEvidence.length} sources with quantitative data (HR, OR, CI, p-values) from ${uniqueQuantPapers} different studies. You MUST include a Markdown comparison table (columns: Study, Key Metric, Result, 95% CI, p-value, [Citation]).`
      : "";

  const prompt = [
    `# Research Question`,
    question,
    ``,
    `# Report Outline`,
    outlineSummary,
    ``,
    `# Previously Written Sections (summaries)`,
    previousSummary,
    ``,
    `# Current Section: ${currentSection.title}`,
    `Key points to cover: ${currentSection.keyPoints.join("; ")}`,
    ``,
    `# Evidence from Research Library (${cappedEvidence.length} chunks from ${new Set(cappedEvidence.map((e) => e.paperId)).size} papers)`,
    evidenceText,
    ``,
    `# Writing Rules`,
    `1. **Factual claims** (data, statistics, study results) MUST cite their source using [objectId] tags (e.g. [ctx-xxxxxxxx]). Do NOT invent citation tags.`,
    `2. **Domain knowledge** (definitions, mechanisms, established facts) may be stated without citation — this is expected in academic writing.`,
    `3. **Analysis and synthesis** (comparing studies, drawing inferences from cited data) is encouraged — this is the core value of a review.`,
    `4. **Limitations** should be noted ONCE at the end of the section, not repeated after every claim. Write confidently when evidence supports the point.`,
    `5. Do NOT fabricate data, study names, or citation tags not present in the evidence above.`,
    ``,
    `# Instructions`,
    `Write this section in Markdown (## heading level).`,
    ...(evidenceLimited === true
      ? [
          `NOTE: This section has limited evidence (${evidence.length} chunk${evidence.length === 1 ? "" : "s"}). Write a concise overview (150-250 words) of available findings and note that further research is needed.`,
        ]
      : [`Minimum 400 words (English) or 600 characters (Chinese/Japanese/Korean).`]),
    `Synthesize across sources — compare, contrast, and evaluate. Do not list findings sequentially.`,
    `Write in formal academic prose with flowing paragraphs.`,
    `IMPORTANT: Write in the SAME language as the research question above. Keep technical terms and citations in English.`,
    ...(tableHint.length > 0 ? [tableHint] : []),
  ].join("\n");

  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You are a scientific report writer. Write one section of a research report by synthesizing the provided evidence. Use formal academic prose. Cite factual claims using [objectId] tags. Domain knowledge and analytical synthesis are allowed without citation. Write in the same language as the research question.",
    },
    { role: "user", content: prompt },
  ];

  let sectionText = "";
  for await (const delta of streamChatWithHistory(messages, config, signal)) {
    sectionText += delta;
    emit?.("answer_delta", { text: delta });
  }

  return sectionText;
}

/** Summarize a written section to ~100 words for context in subsequent sections. */
function summarizeSection(text: string): string {
  // Split on sentence boundaries (English: .!? + space; CJK: 。！？)
  const sentences = text.split(/(?<=[.!?。！？])\s*/).filter((s) => s.length > 10);
  if (sentences.length <= 3) return text.slice(0, 400);
  const first2 = sentences.slice(0, 2).join(" ");
  const last = sentences[sentences.length - 1] ?? "";
  return `${first2} ... ${last}`.slice(0, 400);
}

// ── Phase 4: Abstract ─────────────────────────────────────

async function generateAbstract(
  question: string,
  sections: Array<{ title: string; text: string }>,
  config: LlmProvider,
  signal?: AbortSignal,
): Promise<string> {
  const bodySummary = sections.map((s) => `## ${s.title}\n${summarizeSection(s.text)}`).join("\n\n");

  const prompt = [
    `Write a concise abstract (200-300 words) for a research report answering: "${question}"`,
    ``,
    `The report contains these sections:`,
    bodySummary,
    ``,
    `The abstract should:`,
    `- State the research question and scope`,
    `- Summarize key findings with quantitative data where available`,
    `- State main conclusions and their confidence level`,
    `- Note key limitations`,
    `- IMPORTANT: Write in the SAME language as the research question. Keep technical terms in English.`,
  ].join("\n");

  return chatComplete(
    "You are a scientific writing assistant. Write a concise, informative abstract in the same language as the research question. Keep technical terms in English.",
    prompt,
    config,
    signal,
  );
}

// ── Phase 4.5: Coherence review ──────────────────────────

/**
 * Academic editor pass: receives full report, outputs revised full report.
 * Focuses on cross-section coherence — contradictions, redundancy, transitions.
 * No JSON diffs — just returns the edited manuscript directly.
 */
async function reviewCoherence(
  question: string,
  sections: Array<{ title: string; text: string }>,
  abstract: string,
  config: LlmProvider,
  signal?: AbortSignal,
): Promise<Array<{ title: string; text: string }>> {
  const fullDraft = sections.map((s) => s.text).join("\n\n");

  const prompt = [
    `# Research Question`,
    question,
    ``,
    `# Abstract`,
    abstract,
    ``,
    `# Full Report Draft (${sections.length} sections)`,
    fullDraft,
    ``,
    `# Your Role`,
    `You are the academic editor for this report. Output the COMPLETE revised report.`,
    ``,
    `# Edit Priorities`,
    `1. **Cross-section contradictions**: Same finding described differently in two sections — reconcile`,
    `2. **Cross-section redundancy**: Same data point detailed in two sections — keep first, replace second with brief cross-reference`,
    `3. **Transitions**: Body sections were written independently — add 1 connecting sentence at the start of each to link to the previous section`,
    `4. **Academic polish**: Fix informal expressions, improve flow between paragraphs`,
    ``,
    `# Rules`,
    `- Output the COMPLETE revised report with ALL ${sections.length} sections`,
    `- Each section starts with its original ## heading`,
    `- Preserve ALL citation tags [ctx-*] exactly — do NOT remove, add, or renumber any`,
    `- Preserve ALL tables, numbers, and quantitative data exactly`,
    `- Make only necessary edits — do not rewrite content that is already good`,
    `- Write in the SAME language as the original report`,
  ].join("\n");

  const resp = await chatComplete(
    "You are an academic editor. Revise the report for coherence: fix contradictions, remove cross-section redundancy, add transitions between sections, and polish academic language. Output the complete revised report. Preserve all citations and data exactly.",
    prompt,
    config,
    signal,
  );

  // Parse revised sections by splitting on ## headings
  const sectionRegex = /^## .+$/gm;
  const matches: Array<{ title: string; index: number }> = [];
  let match;
  while ((match = sectionRegex.exec(resp)) != null) {
    matches.push({ title: match[0].slice(3).trim(), index: match.index });
  }

  if (matches.length < sections.length) {
    console.warn(
      `[Writer] Coherence review: got ${matches.length} sections (expected ${sections.length}), keeping original`,
    );
    return sections;
  }

  const revised: Array<{ title: string; text: string }> = [];
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i]!.index;
    const end = i + 1 < matches.length ? matches[i + 1]!.index : resp.length;
    revised.push({ title: matches[i]!.title, text: resp.slice(start, end).trim() });
  }

  // Safety check: verify citations were preserved (not added or removed)
  const originalCitations = new Set([...fullDraft.matchAll(/\[ctx-[a-f0-9]+\]/g)].map((m) => m[0]));
  const revisedText = revised.map((s) => s.text).join("\n");
  const revisedCitations = new Set([...revisedText.matchAll(/\[ctx-[a-f0-9]+\]/g)].map((m) => m[0]));
  const droppedCitations = [...originalCitations].filter((c) => !revisedCitations.has(c));
  if (droppedCitations.length > 0) {
    console.warn(`[Writer] Coherence review dropped ${droppedCitations.length} citations — keeping original`);
    return sections;
  }

  console.log(`[Writer] Coherence review: revised ${revised.length} sections`);
  return revised;
}

// ── Phase 5: Assembly ─────────────────────────────────────

function assembleReport(
  abstract: string,
  sections: Array<{ title: string; text: string }>,
  allEvidence: EvidenceChunk[],
  citedObjectIds: Set<string>,
): string {
  // Step 1: Group cited evidence by paperId (one reference per paper, not per chunk)
  const paperMap = new Map<string, { paper: EvidenceChunk; objectIds: Set<string> }>();
  for (const e of allEvidence) {
    if (!citedObjectIds.has(e.objectId)) continue;
    const existing = paperMap.get(e.paperId);
    if (existing != null) {
      existing.objectIds.add(e.objectId);
    } else {
      paperMap.set(e.paperId, { paper: e, objectIds: new Set([e.objectId]) });
    }
  }

  // Step 2: Assign numeric reference numbers and build objectId → refNum mapping
  const papers = [...paperMap.values()];
  const objectIdToRefNum = new Map<string, number>();
  for (let i = 0; i < papers.length; i++) {
    for (const oid of papers[i]!.objectIds) {
      objectIdToRefNum.set(oid, i + 1);
    }
  }

  // Step 3: Replace [ctx-xxx] citations with [N] in all text
  const remapCitations = (text: string): string =>
    text.replace(/\[ctx-[a-f0-9]+\]/g, (match) => {
      const id = match.slice(1, -1);
      const num = objectIdToRefNum.get(id);
      return num != null ? `[${num}]` : match;
    });

  const remappedAbstract = remapCitations(abstract);
  const remappedSections = sections.map((s) => ({ ...s, text: remapCitations(s.text) }));

  // Step 4: Format references with full metadata (authors, journal, DOI, quartile)
  const references = papers
    .map((entry, i) => {
      const p = entry.paper;
      const authorStr = p.authors.length > 0 ? `${p.authors[0]}${p.authors.length > 1 ? " et al." : ""}` : "";
      const journal = p.quartile != null ? `*${p.journal}* (${p.quartile})` : `*${p.journal}*`;
      const doi = p.doi != null ? ` DOI: ${p.doi}` : "";
      return authorStr.length > 0
        ? `[${i + 1}] ${authorStr}. "${p.paperTitle}." ${journal}, ${p.year}.${doi}`
        : `[${i + 1}] "${p.paperTitle}." ${journal}, ${p.year}.${doi}`;
    })
    .join("\n");

  const parts = [
    `## Abstract\n\n${remappedAbstract}`,
    ...remappedSections.map((s) => s.text),
    references.length > 0 ? `## References\n\n${references}` : "",
  ].filter(Boolean);

  return parts.join("\n\n");
}

// ── Evidence Audit ────────────────────────────────────────

interface EvidenceAudit {
  totalEvidence: number;
  citedEvidence: number;
  uncitedEvidence: number;
  totalPapers: number;
  citedPapers: number;
  coverageRatio: number;
}

function auditEvidenceCoverage(allEvidence: EvidenceChunk[], citedObjectIds: Set<string>): EvidenceAudit {
  const uniquePapers = new Set(allEvidence.map((e) => e.paperId).filter((id) => id.length > 0));
  const citedPapers = new Set(
    allEvidence
      .filter((e) => citedObjectIds.has(e.objectId))
      .map((e) => e.paperId)
      .filter((id) => id.length > 0),
  );

  return {
    totalEvidence: allEvidence.length,
    citedEvidence: citedObjectIds.size,
    uncitedEvidence: allEvidence.length - citedObjectIds.size,
    totalPapers: uniquePapers.size,
    citedPapers: citedPapers.size,
    coverageRatio: uniquePapers.size > 0 ? citedPapers.size / uniquePapers.size : 1,
  };
}

// ── Helpers ───────────────────────────────────────────────

function formatWriterTask(question: string, evaluation: EvaluationResult, prefillCount: number): string {
  const parts = [`# Research Question\n${question}\n`, `# Evaluator Assessment\n${evaluation.overallAssessment}\n`];

  if (evaluation.conflicts.length > 0) {
    parts.push(`# Conflicts to Address`);
    for (const c of evaluation.conflicts) {
      parts.push(
        `- ${c.claim}: supported by [${c.supportingEvidence.join(",")}], contradicted by [${c.contradictingEvidence.join(",")}]`,
      );
    }
    parts.push("");
  }

  parts.push(`# Instructions`);
  if (prefillCount > 0) {
    parts.push(
      `NOTE: ${prefillCount} evidence chunks from Evaluator-verified papers are already pre-loaded. Focus on SUPPLEMENTARY searches for gaps — do not re-search what's already available.`,
    );
  }
  parts.push(`1. Use get_corpus_overview to understand what papers are available`);
  parts.push(`2. Use search_library with targeted queries to gather evidence for each planned section`);
  parts.push(`3. Use get_paper_details for citation metadata (authors, journal, DOI, year)`);
  parts.push(
    `4. When you have enough evidence (≥3 chunks per planned section, or half your step budget used), stop calling tools`,
  );

  return parts.join("\n");
}

/**
 * Count words — handles both space-separated languages (English) and CJK (Chinese/Japanese/Korean).
 * CJK characters are counted individually (each character ≈ one word).
 * Mixed text (e.g. Chinese with English terms) counts both.
 */
export function countWords(text: string): number {
  // Count CJK characters (each one ≈ a word)
  const cjkChars = text.match(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/g);
  const cjkCount = cjkChars?.length ?? 0;

  // Remove CJK characters, then count space-separated words for the rest
  const nonCjk = text.replace(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/g, " ");
  const wordCount = nonCjk.split(/\s+/).filter((w) => w.length > 0).length;

  return cjkCount + wordCount;
}
