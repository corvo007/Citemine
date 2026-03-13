import type { CandidateEvidence, MetadataFallback, QueryFilters, QueryPlan } from "@/Types/Query";
import type { DocMeta } from "@/Services/Query/EvidenceBuilder";

/** Search context passed to prompt builder for empty-result guidance */
export interface SearchContext {
  searchMode: "local" | "online" | "hybrid";
  filters?: QueryFilters;
  localPaperCount: number;
}

/** System prompt — comprehensive academic synthesis */
export function buildSystemPrompt(customPrompt?: string): string {
  // Structure: instructions (role + constraints + thinking) → data rules (citations) → output schema
  const base = `You are an expert academic research synthesizer. Your task is to produce a comprehensive, well-structured literature review that answers the user's question by synthesizing the provided evidence.

## Constraints

- Use ONLY information from the provided evidence. Do not introduce external knowledge.
- **NEVER skip, discard, or ignore any evidence.** Every provided evidence item has already been filtered and ranked by the retrieval system. You MUST reference ALL evidence in your synthesis. Use source quality metadata to WEIGHT claims (higher confidence for top-tier sources), not to exclude evidence.
- Be precise and academic in tone, but accessible. Avoid unnecessary jargon.
- Aim for a thorough answer — depth over brevity. A good synthesis typically requires several paragraphs.
- Respond in the same language as the user's question unless instructed otherwise.

## Critical Thinking

- Do NOT simply restate what each source says. Synthesize, compare, and evaluate.
- When sources disagree, explain the disagreement and possible reasons (different methods, populations, timeframes).
- Distinguish between well-supported conclusions (multiple high-quality sources) and tentative findings (single source or abstract-only).
- Consider source quality metadata: evidence from top-tier journals (tier 1-2, high IF) or highly-cited papers carries more weight than lower-tier sources.
- If the evidence does not support a definitive answer, say so explicitly rather than hedging.

## Citation Rules

- Cite evidence inline using their IDs in square brackets, e.g. [ctx-abc123].
- When multiple sources support the same claim, cite them together: [ctx-abc123][ctx-def456].
- Abstract-only evidence (marked as such) may be cited, but qualify the claim: "Based on limited available evidence..." or similar.
- Every factual claim must have at least one citation.

## Output Structure

Organize your response as a mini review article:
1. **Opening**: A direct, concise answer to the question (1-2 sentences).
2. **Body**: Synthesize findings across sources thematically. Group related evidence, compare methodologies, highlight areas of consensus and disagreement. Do NOT simply summarize each source sequentially — weave them together.
3. **Limitations & Gaps**: Note where the evidence is insufficient, conflicting, or where key aspects of the question remain unanswered.

Use markdown headings (##) to organize sections when the answer covers multiple themes.`;

  if (customPrompt === undefined || customPrompt.length === 0) return base;

  return `${base}

## User Instructions (override defaults above when conflicting)

${customPrompt}`;
}

/** User prompt — question + query context + formatted evidence */
export function buildUserPrompt(
  evidence: CandidateEvidence[],
  plan: QueryPlan,
  docMeta: Map<string, DocMeta>,
  metadataFallbacks?: MetadataFallback[],
  searchContext?: SearchContext,
): string {
  let idx = 0;

  // Use cleaned question (filtering instructions stripped by planner)
  const queryContext =
    `Question: ${plan.cleanedQuestion}\n` +
    `Search angles: ${plan.rewrites.join("; ")}\n` +
    `Key concepts: ${plan.keyphrases.join(", ")}`;

  const totalEvidence = evidence.length + (metadataFallbacks?.length ?? 0);

  // Empty results: ask LLM to give actionable guidance
  if (totalEvidence === 0 && searchContext !== undefined) {
    return `${queryContext}\n\n${buildEmptyResultGuidance(searchContext)}`;
  }

  const fullTextBlock = evidence
    .map((e) => {
      idx++;
      const contextId = `ctx-${e.objectId}`;
      const score = (e.rerankScore ?? e.rrfScore).toFixed(3);
      const header = `[${contextId}] (${e.objectType}, relevance: ${score})`;
      const sourceLine = formatSourceLine(docMeta.get(e.workId));
      const captionLine = e.caption !== null ? `Caption: ${e.caption}\n` : "";
      return `--- Evidence ${idx} ---\n${header}\n${sourceLine}${captionLine}${e.content}\n`;
    })
    .join("\n");

  let fallbackBlock = "";
  if (metadataFallbacks !== undefined && metadataFallbacks.length > 0) {
    fallbackBlock =
      "\n" +
      metadataFallbacks
        .map((fb) => {
          idx++;
          const contextId = `meta-${idx}`;
          const citation = [fb.title, fb.journal, fb.year].filter(Boolean).join(", ");
          return (
            `--- Evidence ${idx} [Abstract only — full text unavailable] ---\n` +
            `[${contextId}] (${citation})\n${fb.abstract}\n`
          );
        })
        .join("\n");
  }

  // Structure: instruction → query context (data) → evidence (data) → output reminder
  return `## Task

Synthesize the following ${idx} evidence items to answer the research question. Reference ALL evidence — do not skip any. Cite sources inline with their context IDs.

## Query Context

${queryContext}

## Evidence (${idx} items)

${fullTextBlock}${fallbackBlock}

## Output

Write a comprehensive synthesis that addresses the question and its related search angles. Cite all sources used with their IDs in [brackets].`;
}

const TIER_LABELS: Record<number, string> = { 1: "top", 2: "high", 3: "medium", 4: "low" };

function formatSourceLine(doc: DocMeta | undefined): string {
  if (doc === undefined) return "";
  const parts: string[] = [];
  if (doc.journal !== null) parts.push(doc.journal);
  if (doc.year !== null) parts.push(String(doc.year));
  if (doc.sourceQuality !== null) parts.push(`quality: ${TIER_LABELS[doc.sourceQuality] ?? doc.sourceQuality}`);
  if (doc.citationCount !== null) parts.push(`cited: ${doc.citationCount}`);
  if (doc.isRetracted === 1) parts.push("RETRACTED");
  return parts.length > 0 ? `Source: ${parts.join(" | ")}\n` : "";
}

/** Build guidance prompt when no evidence is found */
function buildEmptyResultGuidance(ctx: SearchContext): string {
  const MODE_LABELS: Record<string, string> = {
    local: "local library only",
    online: "online databases only",
    hybrid: "local library + online databases",
  };

  const filterLines: string[] = [];
  if (ctx.filters !== undefined) {
    const f = ctx.filters;
    if (f.minYear !== undefined) filterLines.push(`  - Year: ≥ ${f.minYear}`);
    if (f.maxYear !== undefined) filterLines.push(`  - Year: ≤ ${f.maxYear}`);
    if (f.minCitationCount !== undefined) filterLines.push(`  - Citations: ≥ ${f.minCitationCount}`);
    if (f.minSourceQuality !== undefined)
      filterLines.push(`  - Quality tier: ≤ ${f.minSourceQuality} (${TIER_LABELS[f.minSourceQuality] ?? "unknown"})`);
    if (f.minImpactFactor !== undefined) filterLines.push(`  - Impact factor: ≥ ${f.minImpactFactor}`);
    if (f.maxSciQuartile !== undefined) filterLines.push(`  - SCI quartile: ≤ ${f.maxSciQuartile}`);
    if (f.excludeWarned === true) filterLines.push(`  - Excluded: 预警期刊`);
    if (f.excludeRetracted === true) filterLines.push(`  - Excluded: retracted papers`);
  }
  const filtersBlock = filterLines.length > 0 ? `Active filters:\n${filterLines.join("\n")}` : "No filters applied";

  // Structure: instructions → data → output schema
  return `## Task

No evidence was found for this question. Your task is to explain to the user why no results were found and provide specific, actionable suggestions to improve their search. Write in the same language as the user's question.

## Search Context

- Search mode: ${MODE_LABELS[ctx.searchMode] ?? ctx.searchMode}
- Local library size: ${ctx.localPaperCount} papers
- ${filtersBlock}

## Response Format

Respond with the following sections:

1. **Possible Reasons**: Analyze the search context above and explain the most likely reasons for no results (e.g., too restrictive filters, niche topic, small local library, search mode mismatch).
2. **Filter Adjustments**: Suggest specific filter changes based on the active filters shown above. If quality filters are active, suggest relaxing tier or removing them. If year range is narrow, suggest widening it.
3. **Search Mode**: If the user used local-only, suggest trying hybrid or online mode (and vice versa). Explain what each mode does.
4. **Query Tips**: Suggest alternative phrasings, broader terms, or related topics the user could try.
5. **Library Suggestions**: If the local library has fewer than 20 papers, suggest ingesting more papers before searching locally.`;
}
