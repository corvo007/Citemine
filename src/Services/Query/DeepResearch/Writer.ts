import { z } from "zod";
import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { WRITER_TOOLS, executeTool } from "./Tools";
import type { EvaluationResult, DeepResearchConfig, OutlineSection, ExtractedFact } from "@/Types/DeepResearch";
import { writerOutlineSchema, factExtractionResultSchema } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import type { SseEventType } from "@/Types/Query";
import { buildWriterPrompt } from "./Prompts";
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

  const phase1Result = await runAgentLoop({
    systemPrompt: buildWriterPrompt(),
    userMessage: formatWriterTask(question, evaluation),
    tools: WRITER_TOOLS,
    config,
    ctx,
    maxSteps: drConfig.maxWriterSteps, // Phase 2-5 don't use AgentLoop, so no need to reserve budget
    terminalTools: [],
    executeTool,
  });

  // Extract evidence from Phase 1 conversation history
  const allEvidence = extractEvidenceFromHistory(phase1Result.messages);

  if (allEvidence.length === 0) {
    throw new Error(
      `Writer extracted 0 evidence chunks from ${phase1Result.messages.length} messages. ` +
        `This indicates a bug in extractEvidenceFromHistory — search_library results exist but were not parsed. ` +
        `Cannot write evidence-based report without evidence.`,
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
  emit("dr_writing_facts", {
    sections: outline.sections.map((_, i) => ({
      sectionId: `section-${i + 1}`,
      factCount: sectionFacts.get(`section-${i + 1}`)?.length ?? 0,
      deduplicatedFrom: evidenceMap.get(`section-${i + 1}`)?.length ?? 0,
    })),
  });

  // ── Phase 3: Section-by-section serial generation ──
  emit("dr_progress", { phase: "writing_sections" });
  const writtenSections: Array<{ title: string; text: string }> = [];

  for (let i = 0; i < outline.sections.length; i++) {
    const section = outline.sections[i];
    if (section == null) continue;
    const sectionId = `section-${i + 1}`;
    emit("dr_writing_section", { sectionId, title: section.title });

    const facts = sectionFacts.get(sectionId) ?? [];
    const sectionText = await generateSection(
      question,
      outline.sections,
      writtenSections,
      section,
      facts,
      config,
      signal,
      emit,
    );
    writtenSections.push({ title: section.title, text: sectionText });
  }

  // ── Phase 4: Abstract (written last) ──
  emit("dr_progress", { phase: "writing_abstract" });
  const abstract = await generateAbstract(question, writtenSections, config, signal);

  // ── Phase 5: Assembly + Audit ──
  const fullReport = assembleReport(abstract, writtenSections, allEvidence);
  const audit = auditEvidenceCoverage(writtenSections, allEvidence);
  emit("dr_evidence_audit", audit);
  if (audit.coverageRatio < 0.8) {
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
    `- evidenceIds must use the [ctx-N] IDs from the evidence list above`,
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
    const raw = resp.replace(/^```(?:json)?\s*/m, "").replace(/\s*```\s*$/m, "");
    const parsed = writerOutlineSchema.safeParse(JSON.parse(jsonrepair(raw)));
    if (parsed.success) return parsed.data;
  } catch {
    /* parse failure, fall through */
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

/** Extract evidence chunks from search_library tool results in message history. */
function extractEvidenceFromHistory(messages: ChatMessage[]): EvidenceChunk[] {
  const chunks: EvidenceChunk[] = [];
  const seen = new Set<string>();

  for (const msg of messages) {
    if (msg.role !== "tool") continue;

    // Collect raw content from direct search_library/read_paper calls AND batch_execute results
    const contentParts: string[] = [];
    if (msg.name === "search_library" || msg.name === "read_paper") {
      contentParts.push(msg.content);
    } else if (msg.name === "batch_execute") {
      // batch_execute returns JSON: [{tool, result}, ...] — extract search_library/read_paper results
      try {
        const batch = JSON.parse(msg.content) as Array<{ tool?: string; result?: string }>;
        for (const item of batch) {
          if ((item.tool === "search_library" || item.tool === "read_paper") && item.result != null) {
            contentParts.push(item.result);
          }
        }
      } catch {
        /* not JSON, skip */
      }
    }

    for (const content of contentParts) {
      // Parse evidence blocks: "[E1] Author (Year). "Title". Journal\ncontent\npaperId: xxx | objectId: yyy"
      const blocks = content.split(/\n(?=\[E\d+\])/);
      for (const block of blocks) {
        const objectIdMatch = block.match(/objectId:\s*(ctx-[^\s|]+)/);
        const paperIdMatch = block.match(/paperId:\s*([^\s|]+)/);
        const headerMatch = block.match(/\((\d{4})\)/);
        const titleMatch = block.match(/"([^"]+)"/);

        const objectId = objectIdMatch?.[1];
        if (objectId != null && !seen.has(objectId)) {
          seen.add(objectId);
          chunks.push({
            objectId,
            paperId: paperIdMatch?.[1] ?? "",
            paperTitle: titleMatch?.[1] ?? "Unknown",
            year: headerMatch?.[1] != null ? parseInt(headerMatch[1], 10) : 0,
            content: block,
          });
        }
      }
    }
  }
  return chunks;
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

  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    if (section == null) continue;
    const sectionId = `section-${i + 1}`;
    const evidence = evidenceMap.get(sectionId) ?? [];

    if (evidence.length === 0) {
      sectionFacts.set(sectionId, []);
      continue;
    }

    const facts = await extractFacts(section.title, evidence, config, signal);
    sectionFacts.set(sectionId, facts);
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
    if (parsed.success) return parsed.data.facts;
  } catch (err) {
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

  const previousSummary =
    previousSections.length > 0
      ? previousSections.map((s) => `### ${s.title}\n${summarizeSection(s.text)}`).join("\n\n")
      : "(This is the first section)";

  const factsText =
    facts.length > 0
      ? facts
          .map((f, i) => {
            const qualityTag = f.quality.toUpperCase();
            const data = f.dataPoints != null ? ` (${f.dataPoints})` : "";
            return `${i + 1}. [${qualityTag}] ${f.fact}${data} [${f.objectId}]`;
          })
          .join("\n")
      : "(No specific evidence allocated for this section)";

  const citationInstructions =
    facts.length > 0
      ? `Cite findings using their [ctx-N] tags from the evidence above. Do NOT invent citation tags.`
      : `WARNING: No evidence is available for this section. Write based on established knowledge but do NOT use any [ctx-N] citation tags. Instead, describe findings in general terms without specific citations.`;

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
    `# Instructions`,
    `Write this section in Markdown (## heading level). ${citationInstructions}`,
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
        "You are a scientific report writer. Write one section of a research report based on the outline and evidence provided. Use formal academic prose. Every factual claim must include a [ctx-N] citation. Write in the same language as the research question — keep technical terms and citation tags in English.",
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

// ── Phase 5: Assembly ─────────────────────────────────────

function assembleReport(
  abstract: string,
  sections: Array<{ title: string; text: string }>,
  allEvidence: EvidenceChunk[],
): string {
  // Extract all citation IDs from the body
  const citationIds = new Set<string>();
  for (const s of sections) {
    const matches = s.text.matchAll(/\[ctx-[^\]]+\]/g);
    for (const m of matches) citationIds.add(m[0].slice(1, -1)); // remove brackets
  }

  // Build references section from cited evidence
  const references = allEvidence
    .filter((e) => citationIds.has(e.objectId))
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

function auditEvidenceCoverage(
  sections: Array<{ title: string; text: string }>,
  allEvidence: EvidenceChunk[],
): EvidenceAudit {
  const fullText = sections.map((s) => s.text).join("\n");
  const citedIds = new Set(extractCitationIds(fullText));

  const uniquePapers = new Set(allEvidence.map((e) => e.paperId).filter((id) => id.length > 0));
  const citedPapers = new Set(
    allEvidence
      .filter((e) => citedIds.has(e.objectId))
      .map((e) => e.paperId)
      .filter((id) => id.length > 0),
  );

  return {
    totalEvidence: allEvidence.length,
    citedEvidence: citedIds.size,
    uncitedEvidence: allEvidence.length - citedIds.size,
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

/** Extract [ctx-N] citation IDs from text. */
export function extractCitationIds(text: string): string[] {
  const matches = text.matchAll(/\[(ctx-[^\]]+)\]/g);
  return [...new Set([...matches].map((m) => m[1]).filter((id): id is string => id != null))];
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
