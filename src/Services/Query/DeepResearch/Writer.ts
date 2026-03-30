import { z } from "zod";
import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { WRITER_TOOLS, executeTool } from "./Tools";
import type { EvaluationResult, DeepResearchConfig, OutlineSection, ExtractedFact } from "@/Types/DeepResearch";
import { writerOutlineSchema, factExtractionResultSchema } from "@/Types/DeepResearch";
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
 * Phase 1: Evidence gathering (AgentLoop with tools)
 * Phase 2: Outline generation → todo items
 * Phase 2.5: Fact extraction + cross-source dedup
 * Phase 3: Section-by-section serial generation
 * Phase 4: Abstract (written last, based on body)
 * Phase 5: Assembly + output
 */
export async function runWriter(
  question: string,
  evaluation: EvaluationResult,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  signal?: AbortSignal,
): Promise<string> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_progress", { phase: "writing" });

  // ── Phase 1: Evidence gathering ──
  const todoState = new TodoState();
  ctx.todoState = todoState;
  // Initialize evidence registry — search_library/read_paper write structured data here
  const evidenceRegistry = new Map<string, import("@/Types/Library").RetrieveResult>();
  ctx.evidenceRegistry = evidenceRegistry;

  const phase1Result = await runAgentLoop({
    systemPrompt: buildWriterEvidenceGatheringPrompt(),
    userMessage: formatWriterTask(question, evaluation),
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

  // Allocate evidence to sections
  const evidenceMap = allocateEvidence(outline.sections, allEvidence);

  // ── Phase 2.5: Fact extraction + dedup ──
  emit("dr_progress", { phase: "writing_facts" });
  const sectionFacts = await extractAndDedup(outline.sections, evidenceMap, config, signal);
  const totalFacts = [...sectionFacts.values()].reduce((sum, facts) => sum + facts.length, 0);
  // Map objectId → paperId to count unique papers (not chunks) — objectId is a chunk ID, not a paper ID
  const objectToPaper = new Map(allEvidence.map((e) => [e.objectId, e.paperId]));
  const uniqueSourcePapers = new Set(
    [...sectionFacts.values()].flatMap((facts) => facts.map((f) => objectToPaper.get(f.objectId))).filter(Boolean),
  ).size;
  emit("dr_writing_facts", {
    sections: outline.sections.map((_, i) => ({
      sectionId: `section-${i + 1}`,
      factCount: sectionFacts.get(`section-${i + 1}`)?.length ?? 0,
      deduplicatedFrom: evidenceMap.get(`section-${i + 1}`)?.length ?? 0,
    })),
  });

  // Global evidence threshold: refuse to write with insufficient evidence
  if (totalFacts < 5 || uniqueSourcePapers < 3) {
    console.warn(
      `[Writer] Insufficient evidence: ${totalFacts} facts from ${uniqueSourcePapers} sources — refusing to write`,
    );
    const refusal =
      `# ${question}\n\n` +
      `## Evidence Assessment\n\n` +
      `Insufficient evidence was found in the research corpus to produce a reliable report.\n\n` +
      `- Facts extracted: ${totalFacts} (minimum: 5)\n` +
      `- Evidence sources: ${uniqueSourcePapers} (minimum: 3)\n` +
      `- Papers in library: ${allEvidence.length > 0 ? new Set(allEvidence.map((e) => e.paperId)).size : 0}\n\n` +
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

  const writtenSections: Array<{ title: string; text: string }> = [];

  // Helper: generate or placeholder
  const writeOne = async (
    section: OutlineSection,
    idx: number,
    prevSections: Array<{ title: string; text: string }>,
    mode: "standalone" | "sequential",
  ): Promise<{ title: string; text: string }> => {
    const sectionId = `section-${idx + 1}`;
    const facts = sectionFacts.get(sectionId) ?? [];
    emit("dr_writing_section", { sectionId, title: section.title });

    if (facts.length === 0) {
      console.log(`[Writer] Section "${section.title}" — 0 facts, inserting placeholder`);
      return {
        title: section.title,
        text: `## ${section.title}\n\nInsufficient evidence was found in the research corpus to address this topic. Further literature search is recommended.`,
      };
    }

    console.log(`[Writer] Section "${section.title}" — ${facts.length} facts, generating (${mode})...`);
    const text = await generateSection(
      question,
      sections,
      mode === "standalone" ? [] : prevSections, // standalone = no previous context
      section,
      facts,
      config,
      signal,
      mode === "sequential" ? emit : undefined, // only stream sequential sections (parallel would interleave)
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
  // Collect all cited objectIds from structured fact data (not regex on report text)
  const citedObjectIds = new Set<string>();
  for (const facts of sectionFacts.values()) {
    for (const f of facts) citedObjectIds.add(f.objectId);
  }
  const fullReport = assembleReport(abstract, revisedSections, allEvidence, citedObjectIds);
  const audit = auditEvidenceCoverage(allEvidence, citedObjectIds);
  emit("dr_evidence_audit", audit);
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
  year: number;
  content: string;
}

/** Convert structured evidence registry to EvidenceChunk array for outline/fact extraction. */
function evidenceRegistryToChunks(registry: Map<string, import("@/Types/Library").RetrieveResult>): EvidenceChunk[] {
  return [...registry.values()].map((r) => ({
    objectId: r.objectId,
    paperId: r.paperId,
    paperTitle: r.paperTitle,
    year: r.year,
    content: r.content,
  }));
}

/** Map section IDs → evidence chunks using outline's evidenceIds. */
function allocateEvidence(sections: OutlineSection[], allEvidence: EvidenceChunk[]): Map<string, EvidenceChunk[]> {
  const evidenceById = new Map(allEvidence.map((e) => [e.objectId, e]));
  const result = new Map<string, EvidenceChunk[]>();

  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    if (section == null) continue;
    const sectionId = `section-${i + 1}`;
    const sectionEvidence = section.evidenceIds
      .map((id) => evidenceById.get(id))
      .filter((e): e is EvidenceChunk => e != null);
    result.set(sectionId, sectionEvidence);
  }
  return result;
}

// ── Phase 2.5: Fact extraction + dedup ────────────────────

async function extractAndDedup(
  sections: OutlineSection[],
  evidenceMap: Map<string, EvidenceChunk[]>,
  config: LlmProvider,
  signal?: AbortSignal,
): Promise<Map<string, ExtractedFact[]>> {
  const sectionFacts = new Map<string, ExtractedFact[]>();

  // Parallel fact extraction — sections are independent
  const extractionTasks = sections.map((section, i) => {
    if (section == null) return null;
    const sectionId = `section-${i + 1}`;
    const evidence = evidenceMap.get(sectionId) ?? [];
    if (evidence.length === 0) {
      console.log(`[Writer] Fact extraction: ${sectionId} "${section.title}" — 0 evidence, skipping`);
      return { sectionId, facts: [] as ExtractedFact[] };
    }
    console.log(`[Writer] Fact extraction: ${sectionId} "${section.title}" — ${evidence.length} evidence chunks...`);
    return extractFacts(section.title, evidence, config, signal).then((facts) => {
      console.log(`[Writer] Fact extraction: ${sectionId} → ${facts.length} facts`);
      return { sectionId, facts };
    });
  });
  const results = await Promise.all(extractionTasks);
  for (const result of results) {
    if (result != null) sectionFacts.set(result.sectionId, result.facts);
  }

  // Cross-section dedup: same objectId's same fact → keep in first section only
  const globalSeen = new Map<string, string>(); // "objectId:factHash" → first sectionId
  for (const [sectionId, facts] of sectionFacts) {
    sectionFacts.set(
      sectionId,
      facts.map((f) => {
        const key = `${f.objectId}:${f.fact.slice(0, 50)}`;
        const firstUse = globalSeen.get(key);
        if (firstUse != null && firstUse !== sectionId) {
          return { ...f, fact: `(See ${firstUse}) ${f.fact.slice(0, 80)}...` };
        }
        globalSeen.set(key, sectionId);
        return f;
      }),
    );
  }

  return sectionFacts;
}

async function extractFacts(
  sectionTitle: string,
  evidence: EvidenceChunk[],
  config: LlmProvider,
  signal?: AbortSignal,
): Promise<ExtractedFact[]> {
  const prompt = [
    `Extract key factual findings from these evidence chunks for a section about "${sectionTitle}".`,
    ``,
    `For each distinct finding, output:`,
    `- fact: the specific finding (include numbers, effect sizes, sample sizes when available)`,
    `- objectId: which evidence chunk it comes from (use the ctx-ID exactly)`,
    `- quality: "high" (RCT, systematic review, meta-analysis), "medium" (observational, cohort), "low" (case report, opinion, editorial)`,
    `- dataPoints: quantitative data if available (e.g., "HR 0.87, 95% CI 0.78-0.97, p=0.01")`,
    ``,
    `IMPORTANT: If multiple evidence chunks report the SAME finding, keep only the one from the highest-quality source.`,
    ``,
    `Output JSON: {"facts":[{"fact":"...","objectId":"ctx-42","quality":"high","dataPoints":"..."}]}`,
    ``,
    `Evidence chunks:`,
    ...evidence.map((e) => `[${e.objectId}] ${e.paperTitle} (${e.year}):\n${e.content.slice(0, 600)}`),
  ].join("\n");

  try {
    const resp = await chatComplete(
      "You extract structured factual findings from academic evidence. Output valid JSON only.",
      prompt,
      config,
      signal,
    );
    const raw = resp.replace(/^```(?:json)?\s*/m, "").replace(/\s*```\s*$/m, "");
    const parsed = factExtractionResultSchema.safeParse(JSON.parse(jsonrepair(raw)));
    if (parsed.success) {
      // Filter out hallucinated objectIds — only keep facts referencing real evidence
      const allowedIds = new Set(evidence.map((e) => e.objectId));
      return parsed.data.facts.filter((f) => allowedIds.has(f.objectId));
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    console.warn(`[Writer] Fact extraction failed for "${sectionTitle}": ${err instanceof Error ? err.message : err}`);
  }

  // Fallback: convert raw evidence to facts
  return evidence.map((e) => ({
    fact: e.content.slice(0, 400),
    objectId: e.objectId,
    quality: "medium" as const,
  }));
}

// ── Phase 3: Section-by-section generation ────────────────

async function generateSection(
  question: string,
  allSections: OutlineSection[],
  previousSections: Array<{ title: string; text: string }>,
  currentSection: OutlineSection,
  facts: ExtractedFact[],
  config: LlmProvider,
  signal?: AbortSignal,
  emit?: (event: SseEventType, data: unknown) => void,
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

  // facts.length > 0 is guaranteed by code guard in Phase 3 loop (0-fact sections get placeholder, no LLM call)
  const factsText = facts
    .map((f, i) => {
      const qualityTag = f.quality.toUpperCase();
      const data = f.dataPoints != null ? ` (${f.dataPoints})` : "";
      return `${i + 1}. [${qualityTag}] ${f.fact}${data} [${f.objectId}]`;
    })
    .join("\n");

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
    `# Key Findings for This Section (deduplicated, quality-ranked)`,
    factsText,
    ``,
    `# CRITICAL: Evidence-Only Writing`,
    `You MUST ONLY use the evidence listed above. Do NOT use your own knowledge. Do NOT write any factual claim without a citation. If the evidence is insufficient for a point, state "evidence is limited" rather than filling in from memory. Unsourced claims = hallucination = unacceptable.`,
    ``,
    `# Instructions`,
    `Write this section in Markdown (## heading level). Cite findings using their objectId tags (e.g. [ctx-xxxxxxxx]) from the evidence above. Do NOT invent citation tags.`,
    `Minimum 400 words (English) or 600 characters (Chinese/Japanese/Korean). Include a comparison table if 3+ findings report the same metric.`,
    `Do NOT repeat content from previously written sections.`,
    `Synthesize across sources — compare, contrast, and evaluate. Do not list findings sequentially.`,
    `Write in formal academic prose with flowing paragraphs.`,
    `IMPORTANT: Write in the SAME language as the research question above. Keep technical terms and citations in English.`,
  ].join("\n");

  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You are a scientific report writer. Write one section of a research report based on the evidence provided. Use formal academic prose. Every factual claim MUST cite its source using the objectId from the evidence (e.g. [ctx-1c317a75]). Do NOT write unsourced claims or use your own knowledge. Write in the same language as the research question.",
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

/** Coherence edit schema — LLM outputs only the diffs, not the full report (saves ~20K tokens) */
const coherenceEditSchema = z.object({
  edits: z.array(
    z.object({
      sectionIndex: z.number(),
      original: z.string(),
      revised: z.string(),
      reason: z.string(),
    }),
  ),
});

async function reviewCoherence(
  question: string,
  sections: Array<{ title: string; text: string }>,
  abstract: string,
  config: LlmProvider,
  signal?: AbortSignal,
): Promise<Array<{ title: string; text: string }>> {
  const fullDraft = sections.map((s, i) => `[Section ${i}] ${s.text}`).join("\n\n");

  const prompt = [
    `# Research Question`,
    question,
    ``,
    `# Abstract`,
    abstract,
    ``,
    `# Full Report Draft`,
    fullDraft,
    ``,
    `# Review Instructions`,
    `Review this report for cross-section contradictions, redundancy, and logical flow.`,
    ``,
    `If NO coherence issues found, output: {"edits":[]}`,
    ``,
    `If issues found, output ONLY the changes as JSON:`,
    `{"edits":[{"sectionIndex":0,"original":"exact sentence to replace","revised":"corrected sentence","reason":"why"}]}`,
    ``,
    `Rules:`,
    `- Output valid JSON only, no markdown fences`,
    `- "original" must be an EXACT substring from the section text`,
    `- Preserve all citation tags [ctx-*] exactly`,
    `- Preserve all tables and quantitative data exactly`,
    `- Make MINIMAL edits — only fix genuine coherence issues`,
  ].join("\n");

  const resp = await chatComplete(
    'You are a scientific editor. Review for coherence issues and output structured edits as JSON. If no issues, output {"edits":[]}.',
    prompt,
    config,
    signal,
  );

  // Parse edits
  try {
    const raw = resp.replace(/^```(?:json)?\s*/m, "").replace(/\s*```\s*$/m, "");
    const parsed = coherenceEditSchema.safeParse(JSON.parse(jsonrepair(raw)));
    if (!parsed.success || parsed.data.edits.length === 0) {
      console.log(`[Writer] Coherence review: no edits needed`);
      return sections;
    }

    // Apply edits to copies of sections
    const result = sections.map((s) => ({ ...s }));
    let applied = 0;
    for (const edit of parsed.data.edits) {
      const section = result[edit.sectionIndex];
      if (section == null) continue;
      if (section.text.includes(edit.original)) {
        section.text = section.text.replace(edit.original, edit.revised);
        applied++;
      }
    }
    console.log(`[Writer] Coherence review: ${applied}/${parsed.data.edits.length} edits applied`);
    return result;
  } catch (err) {
    console.warn(`[Writer] Coherence review parse failed: ${err instanceof Error ? err.message : err}`);
    return sections;
  }
}

// ── Phase 5: Assembly ─────────────────────────────────────

function assembleReport(
  abstract: string,
  sections: Array<{ title: string; text: string }>,
  allEvidence: EvidenceChunk[],
  citedObjectIds: Set<string>,
): string {
  // Build references from structurally-tracked citations (not regex on report text)
  const references = allEvidence
    .filter((e) => citedObjectIds.has(e.objectId))
    .map((e, i) => `[${i + 1}] ${e.paperTitle} (${e.year}). [${e.objectId}]`)
    .join("\n");

  const parts = [
    `## Abstract\n\n${abstract}`,
    ...sections.map((s) => s.text),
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

function formatWriterTask(question: string, evaluation: EvaluationResult): string {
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
