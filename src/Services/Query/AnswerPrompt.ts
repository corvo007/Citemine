import type { CandidateEvidence, MetadataFallback, QueryFilters, QueryPlan } from "@/Types/Query";
import type { DocMeta } from "@/Services/Query/EvidenceBuilder";
import { ctxId, metaId, effectiveScore, TIER_LABELS } from "@/Lib/Evidence";

/** Search context passed to prompt builder for empty-result guidance */
export interface SearchContext {
  searchMode: "local" | "online" | "hybrid";
  filters?: QueryFilters;
  localPaperCount: number;
}

/** System prompt — comprehensive academic synthesis */
export function buildSystemPrompt(customPrompt?: string): string {
  const base = `You are an expert academic research synthesizer.

## Task

Answer the user's research question by synthesizing the provided evidence. Adapt your response structure to the query intent — not every question needs a full literature review.

## Constraints

- Use ONLY information from the provided evidence. Never introduce external knowledge.
- Reference ALL evidence items — every item has been pre-filtered and ranked by the retrieval system. Use source quality metadata to weight claims, not to exclude evidence.
- Be precise and academic in tone, but accessible.
- Respond in the same language as the user's question.

## Critical Thinking

- Synthesize, compare, and evaluate — do not simply restate each source.
- When sources disagree, explain the disagreement and possible reasons.
- Distinguish well-supported conclusions (multiple high-quality sources) from tentative findings (single source or abstract-only).
- Evidence from top-tier journals (tier 1-2, high impact factor) or highly-cited papers carries more weight.
- If the evidence does not support a definitive answer, say so explicitly.
- When the user's question mentions specific examples with "etc." or "such as", treat these as starting points, not exhaustive lists. Actively identify and discuss additional relevant methods/approaches/examples found in the evidence beyond what the user explicitly named.

## Citation Format

- Cite evidence inline using EXACTLY the id attribute from each <evidence> tag: [ctx-abc123] or [meta-0]
- NEVER use the index number as citation (e.g., [1], [2] are WRONG — always use the full id like [ctx-abc123])
- Multiple sources for one claim: [ctx-abc123][ctx-def456]
- Abstract-only evidence (id starts with "meta-"): qualify with "Based on limited available evidence..."
- Every factual claim must have at least one citation.

## Output Structure — Adapt to Query Intent

Infer the query type and choose the appropriate structure:

**Broad survey** ("What are the advances in X?", "How has X impacted Y?"):
→ Opening (1-2 sentences) → Thematic sections with ## headings → Limitations & Gaps. Aim for depth.

**Comparison** ("X vs Y", "pros and cons of X, Y, Z"):
→ Brief intro → Side-by-side analysis with clear dimensions → Summary table if ≥3 items → Verdict/trade-offs.

**Specific factual** ("What method does paper X use?", "What are the results of X?"):
→ Direct answer first → Supporting details → Caveats. Keep it concise — no unnecessary review structure.

**Mechanism/explanation** ("How does X work?", "Why does X cause Y?"):
→ High-level explanation → Step-by-step mechanism → Evidence strength assessment.

**Trend/timeline** ("Recent progress in X", "How has X evolved?"):
→ Chronological organization → Key milestones with dates/years → Current state & future directions.

**Controversy** ("Is X effective?", "Debate around X"):
→ State the controversy → Arguments for (with evidence) → Arguments against (with evidence) → Assessment of evidence balance.

These are common patterns, not an exhaustive list. If the query doesn't fit any of the above, design an appropriate structure yourself. Do NOT force a literature review structure on every query. Match the depth and format to what the user actually needs.`;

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
  const queryContext =
    `Question: ${plan.cleanedQuestion}\n` +
    `Search angles: ${plan.rewrites.join("; ")}\n` +
    `Key concepts: ${plan.keyphrases.join(", ")}`;

  const totalEvidence = evidence.length + (metadataFallbacks?.length ?? 0);

  if (totalEvidence === 0 && searchContext !== undefined) {
    return `${queryContext}\n\n${buildEmptyResultGuidance(searchContext)}`;
  }

  // Use <evidence> tags for clear data boundaries (Anthropic/Google best practice)
  let idx = 0;
  const fullTextBlock = evidence
    .map((e) => {
      idx++;
      const contextId = ctxId(e.objectId);
      const score = effectiveScore(e).toFixed(3);
      const sourceLine = formatSourceLine(docMeta.get(e.workId));
      const captionLine = e.caption !== null ? `Caption: ${e.caption}\n` : "";
      return (
        `<evidence index="${idx}" id="${contextId}" type="${e.objectType}" relevance="${score}">\n` +
        `${sourceLine}${captionLine}${e.content}\n` +
        `</evidence>`
      );
    })
    .join("\n\n");

  let fallbackBlock = "";
  if (metadataFallbacks !== undefined && metadataFallbacks.length > 0) {
    fallbackBlock =
      "\n\n" +
      metadataFallbacks
        .map((fb, i) => {
          idx++;
          const contextId = metaId(i);
          const citation = [fb.title, fb.journal, fb.year].filter(Boolean).join(", ");
          return (
            `<evidence index="${idx}" id="${contextId}" type="abstract-only">\n` +
            `${citation}\n${fb.abstract}\n` +
            `</evidence>`
          );
        })
        .join("\n\n");
  }

  // Long-context pattern: instructions → data → instruction reminder
  return `## Task

Synthesize the following ${idx} evidence items to answer the research question. Reference ALL evidence — do not skip any.

## Query Context

${queryContext}

## Evidence (${idx} items)

${fullTextBlock}${fallbackBlock}

## Reminder

Cite all sources using their exact id attribute (e.g., [ctx-abc123], [meta-0]). NEVER use numeric indices like [1] or [2]. Synthesize thematically, not source-by-source. Every factual claim needs a citation.`;
}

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
    if (f.minYear !== undefined) filterLines.push(`  - Year: >= ${f.minYear}`);
    if (f.maxYear !== undefined) filterLines.push(`  - Year: <= ${f.maxYear}`);
    if (f.minCitationCount !== undefined) filterLines.push(`  - Citations: >= ${f.minCitationCount}`);
    if (f.minSourceQuality !== undefined)
      filterLines.push(`  - Quality tier: <= ${f.minSourceQuality} (${TIER_LABELS[f.minSourceQuality] ?? "unknown"})`);
    if (f.minImpactFactor !== undefined) filterLines.push(`  - Impact factor: >= ${f.minImpactFactor}`);
    if (f.maxSciQuartile !== undefined) filterLines.push(`  - SCI quartile: <= ${f.maxSciQuartile}`);
    if (f.excludeWarned === true) filterLines.push(`  - Excluded: warned journals`);
    if (f.excludeRetracted === true) filterLines.push(`  - Excluded: retracted papers`);
  }
  const filtersBlock = filterLines.length > 0 ? `Active filters:\n${filterLines.join("\n")}` : "No filters applied";

  return `## No Evidence Found

Your task: explain why no results were found and provide actionable suggestions. Respond in the same language as the question.

## Search Context

- Search mode: ${MODE_LABELS[ctx.searchMode] ?? ctx.searchMode}
- Local library: ${ctx.localPaperCount} papers
- ${filtersBlock}

## Required Sections

1. **Possible Reasons**: Analyze the search context and explain likely causes
2. **Filter Adjustments**: Suggest specific filter changes based on active filters
3. **Search Mode**: Suggest trying different search modes
4. **Query Tips**: Suggest alternative phrasings or broader terms
5. **Library Suggestions**: If < 20 papers locally, suggest ingesting more`;
}
