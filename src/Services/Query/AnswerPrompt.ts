import type { CandidateEvidence, MetadataFallback, QueryFilters, QueryIntent, QueryPlan } from "@/Types/Query";
import type { DocMeta } from "@/Services/Query/EvidenceBuilder";
import type { ExtractionIssue } from "@/Types/Retrieval";
import { ctxId, metaId, effectiveScore, TIER_LABELS } from "@/Services/Query/Evidence";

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

Answer the user's research question by synthesizing the provided evidence. The required output format will be specified in the user message based on the query type.

## Writing Rules

1. **Factual claims** (data, statistics, study results) MUST cite their source using the id attribute from <evidence> tags.
2. **Domain knowledge** (definitions, mechanisms, established textbook facts) may be stated without citation — this is expected in academic writing.
3. **Synthesis and analysis** (comparing studies, drawing inferences) is encouraged and does not need per-sentence citation.
4. **Limitations** should be noted once at the end, not repeated after every claim. Write confidently when evidence supports the point. Limitations describe gaps in the supplied evidence for the asked question (missing comparisons, populations, follow-up); they are not a list of retrieved studies that were off-topic or excluded.
5. Do NOT fabricate data, study names, or citation tags not present in the evidence.
6. Be precise and academic in tone, but accessible.
7. Respond in the same language as the user's question.

## Critical Thinking

- Synthesize, compare, and evaluate — do not simply restate each source.
- When sources disagree, explain the disagreement and possible reasons.
- Distinguish well-supported conclusions (multiple high-quality sources) from tentative findings (single source or abstract-only).
- Evidence from top-tier journals (tier 1-2, high impact factor) or highly-cited papers carries more weight.
- If the evidence does not support a definitive answer, say so explicitly.
- When the user's question mentions specific examples with "etc." or "such as", treat these as starting points, not exhaustive lists. Actively identify and discuss additional relevant methods/approaches/examples found in the evidence beyond what the user explicitly named.
- Use evidence that contributes to the requested answer. Omit unrelated or excluded items without listing or citing them in a rejection catalogue.
- Check evidence against the original question's required relationship, population, comparator, timing and explicit exclusions. Preferences are optional; missing eligibility information remains unknown. Do not introduce excluded studies as background or treat keyword co-occurrence as direct evidence.
- A retrieved sample cannot establish that a study is the only, first or largest one in the literature. Scope availability to the supplied sources ("among the supplied evidence", "在提供的证据中"), never "the only trial" / "唯一" for the literature as a whole.
- Describe a source by its Title and type line: an original trial is not a review because one of its paragraphs discusses other studies.
- An "Extraction note" means the PDF could not be extracted cleanly: table rows/columns may be misaligned, or a character such as a minus sign may be missing (shown as \uFFFD). Do not restore missing characters or infer cell alignment; when a claim depends on such evidence, say the value is unverified.

## Citation Format

- Cite using EXACTLY the id attribute shown on each <evidence> tag — a short tag like [E1] or [E2]
- Copy the tag verbatim. NEVER invent a tag or alter it (e.g., a bare [1] or a made-up id are WRONG)
- Multiple sources for one claim: [E1][E2]
- Abstract-only evidence (tag marked type="abstract-only"): qualify with "Based on limited available evidence..."`;

  if (customPrompt === undefined || customPrompt.length === 0) return base;

  return `${base}

## User Instructions (override defaults above when conflicting)

${customPrompt}`;
}

const FORMAT_INSTRUCTIONS: Record<QueryIntent, string> = {
  comparison: `## Required Format

This is a COMPARISON query. You MUST structure your response as follows:
1. Brief intro (1-2 sentences)
2. For each dimension of comparison: a short paragraph or bullet analysis
3. A Markdown comparison table summarizing key differences (required when comparing ≥2 items):
   Choose columns from the user's requested outcomes and conditions. Do not add treatment-selection advice, mechanisms or "best for" recommendations unless requested.
4. Verdict/trade-offs paragraph

If the question names specific examples with "etc.", "such as", or similar, treat them as starting points — include additional relevant methods/approaches found in the evidence beyond what the user explicitly named.
IMPORTANT: Even inside tables, cite using the short [E1] tag from each <evidence> — copy it verbatim, never invent or alter ids.`,

  survey: `## Required Format

This is a SURVEY query. Structure your response as:
1. Opening synthesis (2-3 sentences)
2. Thematic sections with ### headings (group by theme, not by paper)
3. Limitations & Gaps section at the end`,

  factual: `## Required Format

This is a FACTUAL query. Be concise and direct:
1. Direct answer in the FIRST sentence — no preamble
2. Supporting details and caveats in 1-2 short paragraphs
3. Do NOT use ### headings. Do NOT write a review structure. Just answer the question directly.
4. Target: under 200 words for simple facts, under 400 for complex ones.`,

  mechanism: `## Required Format

This is a MECHANISM query. Explain clearly:
1. High-level overview (1-2 sentences)
2. Step-by-step mechanism with numbered steps for sequential processes
3. Evidence strength assessment at the end`,

  trend: `## Required Format

This is a TREND/TIMELINE query. Organize chronologically:
1. Starting point / historical context
2. Key milestones with approximate dates/years
3. Current state
4. Future directions`,

  controversy: `## Required Format

This is a CONTROVERSY query. Present both sides:
1. State the controversy clearly
2. Arguments FOR (with evidence)
3. Arguments AGAINST (with evidence)
4. Assessment of evidence balance and your synthesis`,

  other: `## Required Format

Structure your response to match the query intent:
1. Opening synthesis
2. Thematic sections with ### headings
3. Limitations or caveats at the end`,
};

/** Result of building the answer user prompt: the prompt text + the short-tag → canonical-id map. */
export interface UserPromptBuild {
  prompt: string;
  /** Maps the short `E<n>` tag shown to the LLM back to the canonical `ctx-…`/`meta-…` id. */
  idMap: Map<string, string>;
}

/** User prompt — question + query context + formatted evidence */
export function buildUserPrompt(
  evidence: CandidateEvidence[],
  plan: QueryPlan,
  docMeta: Map<string, DocMeta>,
  metadataFallbacks?: MetadataFallback[],
  searchContext?: SearchContext,
  extractionIssues?: Map<string, ExtractionIssue>,
): UserPromptBuild {
  const queryContext =
    `Question: ${plan.originalQuestion}\n` +
    (plan.questionAnalysis == null
      ? ""
      : `Interpreted requirements (the original question takes precedence; preferences are optional and missing evidence remains unknown): ${JSON.stringify(plan.questionAnalysis)}\n`) +
    `Search angles: ${plan.rewrites.join("; ")}\n` +
    `Key concepts: ${plan.keyphrases.join(", ")}`;

  const totalEvidence = evidence.length + (metadataFallbacks?.length ?? 0);

  if (totalEvidence === 0 && searchContext !== undefined) {
    return { prompt: `${queryContext}\n\n${buildEmptyResultGuidance(searchContext)}`, idMap: new Map() };
  }

  const formatInstruction = FORMAT_INSTRUCTIONS[plan.queryIntent ?? "other"];

  // Show the LLM a short tag (E1, E2, …) instead of the opaque canonical id — a 2-char tag is copied
  // verbatim reliably, where a 12-hex id gets a character flipped. `idMap` translates it back after.
  const idMap = new Map<string, string>();

  // Use <evidence> tags for clear data boundaries (Anthropic/Google best practice)
  let idx = 0;
  const fullTextBlock = evidence
    .map((e) => {
      idx++;
      const shortId = `E${idx}`;
      idMap.set(shortId, ctxId(e.objectId));
      const score = effectiveScore(e).toFixed(3);
      const sourceLine = formatSourceLine(docMeta.get(e.workId));
      const captionLine = e.caption !== null ? `Caption: ${e.caption}\n` : "";
      const issue = extractionIssues?.get(e.objectId);
      const issueLine = issue != null ? `Extraction note: ${issue.detail}\n` : "";
      return (
        `<evidence id="${shortId}" type="${e.objectType}" relevance="${score}">\n` +
        `${sourceLine}${issueLine}${captionLine}${e.content}\n` +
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
          const shortId = `E${idx}`;
          idMap.set(shortId, metaId(i));
          const citation = [fb.title, fb.journal, fb.year].filter(Boolean).join(", ");
          return `<evidence id="${shortId}" type="abstract-only">\n` + `${citation}\n${fb.abstract}\n` + `</evidence>`;
        })
        .join("\n\n");
  }

  // Long-context pattern: instructions → data → instruction reminder
  const prompt = `## Task

Answer the original question from those of the following ${idx} candidate evidence items that match its required comparison, population and exclusions. Build the answer only from matching items; the rest take no part in it, neither cited nor described. If no item supports a required comparison or population, state the evidence gap without substituting another question.

## Query Context

${queryContext}

${formatInstruction}

## Evidence (${idx} items)

${fullTextBlock}${fallbackBlock}

## Reminder

Cite the sources you use with the exact id attribute shown on each <evidence> tag (e.g., [E1], [E2]). Copy the tag verbatim — do not invent or alter ids. Synthesize thematically, not source-by-source. Every factual claim needs a citation. User scope and exclusions take precedence over filling format sections or using all evidence. Follow the Required Format above.`;
  return { prompt, idMap };
}

function formatSourceLine(doc: DocMeta | undefined): string {
  if (doc === undefined) return "";
  const parts: string[] = [];
  if (doc.paperType !== null) parts.push(`type: ${doc.paperType}`);
  if (doc.journal !== null) parts.push(doc.journal);
  if (doc.year !== null) parts.push(String(doc.year));
  if (doc.sourceQuality !== null) parts.push(`quality: ${TIER_LABELS[doc.sourceQuality] ?? doc.sourceQuality}`);
  if (doc.citationCount !== null) parts.push(`cited: ${doc.citationCount}`);
  if (doc.isRetracted === 1) parts.push("RETRACTED");
  const titleLine = doc.title !== null ? `Title: ${doc.title}\n` : "";
  return titleLine + (parts.length > 0 ? `Source: ${parts.join(" | ")}\n` : "");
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
