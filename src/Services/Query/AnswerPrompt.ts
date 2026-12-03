import type {
  CandidateEvidence,
  LiteraturePreference,
  MetadataFallback,
  QueryFilters,
  QueryIntent,
  QueryPlan,
} from "@/Types/Query";
import { recentSinceYear } from "@/Lib/Query/OnlineRankScoring";
import type { DocMeta } from "@/Services/Query/EvidenceBuilder";
import type { ExtractionIssue } from "@/Types/Retrieval";
import { ctxId, metaId } from "@/Lib/Evidence/ContextIds";
import { TIER_LABELS } from "@/Lib/Evidence/EvidenceScore";
import { formatAbstractEvidence } from "@/Lib/Evidence/AbstractEvidence";
import { isAbstractSection } from "@/Lib/Evidence/ChunkFilter";
import { formatCitedPapers } from "@/Lib/Query/PaperMentions";
import { safeParseAuthors } from "@/Lib/Paper/StoredAuthors";
import { NON_ENGLISH_SCIENTIFIC_STYLE_RULE } from "@/Services/Query/LanguageStyleRules";
import type { CitedPaper } from "@/Types/Library";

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
2. **Domain knowledge** (definitions, mechanisms, established textbook facts) may be stated without citation, as is standard in academic writing.
3. **Synthesis and analysis** (comparing studies, drawing inferences) is encouraged and does not need per-sentence citation.
4. **Limitations** should be noted once at the end, not repeated after every claim. Write confidently when evidence supports the point. Limitations describe gaps in the supplied evidence for the asked question (missing comparisons, populations, follow-up); they are not a list of retrieved studies that were off-topic or excluded.
5. Do NOT fabricate data, study names, or citation tags not present in the evidence.
6. Write clear, flowing scientific prose rather than telegraphic shorthand or courtroom/audit language.
7. Respond in the same language as the user's question. ${NON_ENGLISH_SCIENTIFIC_STYLE_RULE}

## Critical Thinking

- Synthesize, compare, and evaluate; do not simply restate each source.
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
- **Stratify by evidence maturity**: Keep established results strictly separate from earlier-stage findings: approved clinical status and human trial outcomes apart from animal, cellular, or computational preclinical findings; results at deployment or full scale apart from prototypes, simulations, or small benchmarks. Always name the model system, setting, or clinical phase when reporting efficacy, biodistribution ratios, performance, or engineering advances.
- **Anchor quantitative claims in primary studies**: Each <evidence> block shows \`Source: type: ...\`. Narrative reviews (\`type: review\`) orient themes, whereas exact effect sizes and parameters (response rates, hazard ratios, and regimen parameters; benchmark scores, yields, or material properties) must be anchored in the primary trials or original experiments that measured them whenever present in the supplied evidence, preserving sample size and design boundaries (e.g., single-arm Phase II vs randomized trial; one benchmark vs many) instead of repeating broad promotional ranges from review introductions.
- **Recounted findings**: A passage that recounts earlier work (an introduction, a discussion, or a review summarizing other studies) reports that work's findings, not new data from its own paper. Use the finding, attribute it to the study it describes as reported by the citing paper, and count it once rather than as a further independent study or dataset.
- **Direct academic prose**: Start directly with the substantive answer or current state of the field. Skip textbook origin stories (such as 1930s-1950s history) unless the question specifically asks for historical evolution, avoid em-dashes (\`—\` / \`——\`), and avoid empty intensifiers ("至关重要", "范式转移", "令人瞩目", "pivotal", "paradigm shift").

## Citation Format

- Cite using EXACTLY the id attribute shown on each <evidence> tag (a short tag like [E1] or [E2])
- Copy the tag verbatim. NEVER invent a tag or alter it (e.g., a bare [1] or a made-up id are WRONG)
- Multiple sources for one claim: [E1][E2]
- A tag is only a bracketed citation after the claim it supports; to refer to a source in a sentence, name its study, authors or design (e.g., "a 2019 cohort study [E3] found …")
- Abstract-only evidence (tag marked type="abstract-only"): qualify with "Based on limited available evidence..."`;

  if (customPrompt === undefined || customPrompt.length === 0) return base;

  return `${base}

## User Instructions (override defaults above when conflicting)

${customPrompt}`;
}

const FORMAT_INSTRUCTIONS: Record<QueryIntent, string> = {
  comparison: `## Required Format

This is a COMPARISON query. Structure your response as follows:
1. **Direct Takeaway** (1-2 sentences stating the core difference and boundary conditions)
2. **Dimension-by-Dimension Synthesis** (short thematic paragraphs or bullets)
3. **Comparison Table** (required when comparing >=2 items): choose columns from the requested outcomes, systems, and conditions; cite every cell's claim with the short [E#] tag verbatim. Do not add unrequested selection or clinical-practice advice.
4. **Trade-offs & Evidence Limits** (1 short paragraph)

If the question names examples with "etc." or "such as", include additional relevant approaches found in the supplied evidence.
Target length: 450-850 words (700-1,250 Chinese characters). Treat the upper bound as a ceiling.`,

  survey: `## Required Format

This is a STATE-OF-THE-ART / SURVEY query. Structure your response as:
1. **Core Takeaway** (2-3 sentences distinguishing well-established findings or deployed practice from emerging, experimental, or contested frontiers)
2. **Thematic Synthesis** (3-4 \`###\` sections grouped by technical axis or evidence tier, never paper-by-paper; keep established results strictly separate from early-stage ones, such as human clinical or full-scale deployment data from animal, in vitro, simulation, or small-benchmark results; include one compact Markdown table with [E#] tags when comparing >=3 platforms, cohorts, or approaches)
3. **Key Bottlenecks & Evidence Limits** (1 concise paragraph)

Target length: 500-900 words (750-1,300 Chinese characters). Treat the upper bound as a ceiling so the answer finishes cleanly without truncation.`,

  factual: `## Required Format

This is a FACTUAL query. Be concise and direct:
1. Direct answer with concrete parameters/conditions in the FIRST sentence without preamble
2. Supporting study context, cohort/model boundaries, and caveats in 1-2 short paragraphs
3. Do NOT use \`###\` headings or review templates.
4. Target length: under 200 words (320 Chinese characters) for simple facts, under 400 words (650 Chinese characters) for multi-regimen or conditional facts.`,

  mechanism: `## Required Format

This is a MECHANISM query. Explain clearly:
1. **Core Mechanism** (1-2 sentences)
2. **Step-by-Step Causal Chain** (numbered or structured steps connecting each physical/chemical/biological transition, naming the experimental model tested)
3. **Evidence Strength & Unresolved Steps** (1 short paragraph)

Target length: 400-700 words (650-1,050 Chinese characters).`,

  trend: `## Required Format

This is a TREND / EVOLUTION query:
1. Match the starting period to the question: begin from early historical origins ONLY when the user asks for full history or origin-to-present evolution; for recent trends, start from the modern baseline of the past 5-10 years.
2. Organize by decisive paradigm or methodological shifts with approximate years and primary anchors.
3. Close with current status and unresolved bottlenecks.

Target length: 450-800 words (700-1,150 Chinese characters).`,

  controversy: `## Required Format

This is a CONTROVERSY query. Weigh both sides:
1. **Core Disagreement** (1-2 sentences naming what conflicts)
2. **Competing Evidence & Protocols** (compare supporting vs opposing primary studies, sample sizes, models, and assay/endpoint differences)
3. **Methodological Synthesis** (1 paragraph explaining the most plausible drivers of the discrepancy and what remains untested)

Target length: 450-800 words (700-1,150 Chinese characters).`,

  other: `## Required Format

Structure your response directly around the question:
1. **Direct Synthesis** (2-3 sentences)
2. **Focused Analysis** (2-3 \`###\` sections if multi-faceted, or concise paragraphs)
3. **Limitations & Caveats** (1 short paragraph)

Target length: 400-750 words (650-1,100 Chinese characters).`,
};

/**
 * The user's choice, per question, of which studies to see first (11-10). It changes which papers an
 * online search fetches; here it tells the answer how to open. Balanced is the prompt as it was.
 */
function preferenceLine(preference: LiteraturePreference): string {
  switch (preference) {
    case "balanced":
      return "";
    case "classic":
      return "\nThe user asked to see the field's foundational studies first: where the evidence includes them, open with them and place later work after.";
    case "recent":
      return `\nThe user asked to see recent studies first (published ${recentSinceYear(new Date().getFullYear())} or later): where the evidence includes them, open with them and use older studies as background.`;
  }
}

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
  /** Papers the question cites with @: part of what it asks about. */
  cited: CitedPaper[] = [],
  /** The user's choice of which studies to see first; balanced adds nothing to the prompt. */
  preference: LiteraturePreference = "balanced",
): UserPromptBuild {
  const citedContext =
    cited.length > 0
      ? `Papers the user cited (written as @ in the question; their items are marked "Cited by the user"); say what each one's items show on the question, or that they do not address it:\n${formatCitedPapers(cited)}\n`
      : "";
  const citedLabel = new Map(cited.map((paper) => [paper.paperId, paper.label]));
  const queryContext =
    `Question: ${plan.originalQuestion}\n` +
    citedContext +
    (plan.questionAnalysis == null
      ? ""
      : `Interpreted requirements (the original question takes precedence; preferences are optional and missing evidence remains unknown): ${JSON.stringify(plan.questionAnalysis)}\n`) +
    `Search angles: ${plan.rewrites.join("; ")}\n` +
    `Key concepts: ${plan.keyphrases.join(", ")}` +
    preferenceLine(preference);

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
  // Passages are ordered by score, so one paper's passages are not adjacent: its first passage
  // carries the abstract (species, phase, population), the later ones point back to it.
  const firstIdByWork = new Map<string, string>();
  const fullTextBlock = evidence
    .map((e) => {
      idx++;
      const shortId = `E${idx}`;
      idMap.set(shortId, ctxId(e.objectId));
      const doc = docMeta.get(e.workId);
      const sourceLine = formatSourceLine(doc);
      const firstId = firstIdByWork.get(e.workId);
      if (firstId == null) firstIdByWork.set(e.workId, shortId);
      const abstract = doc?.abstract?.trim() ?? "";
      // A passage that is the paper's abstract already carries the study context.
      const abstractLine =
        firstId != null
          ? `Study context: same paper as [${firstId}]\n`
          : abstract.length > 0 && !isAbstractSection(e.caption)
            ? `Study context (abstract): ${abstract}\n`
            : "";
      const captionLine = e.caption !== null ? `Caption: ${e.caption}\n` : "";
      const label = citedLabel.get(e.workId);
      const citedLine = label != null ? `Cited by the user as @${label}\n` : "";
      const issue = extractionIssues?.get(e.objectId);
      const issueLine = issue != null ? `Extraction note: ${issue.detail}\n` : "";
      // Source text and checkable facts only; the order carries the reranker's ranking. Its score read as
      // an unexplained relevance verdict (lesson #81; 11-15 review R2, lesson #86).
      return (
        `<evidence id="${shortId}" type="${e.objectType}">\n` +
        `${sourceLine}${citedLine}${abstractLine}${issueLine}${captionLine}${e.content}\n` +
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
          return `<evidence id="${shortId}" type="abstract-only">\n${formatAbstractEvidence(fb)}\n</evidence>`;
        })
        .join("\n\n");
  }

  // Long-context pattern: instructions → data → instruction reminder
  const prompt = `## Task

Answer the original question from those of the following ${idx} candidate evidence items that match its required comparison, population/system, and exclusions. Build the answer only from matching items; the rest take no part in it, neither cited nor described. If no item supports a required comparison or population/system, state the evidence gap without substituting another question.

## Query Context

${queryContext}

${formatInstruction}

## Evidence (${idx} items)

${fullTextBlock}${fallbackBlock}

## Reminder

Cite the sources you use with the exact id attribute shown on each <evidence> tag (e.g., [E1], [E2]). Copy the tag verbatim; do not invent or alter ids. Synthesize thematically, not source-by-source. Every factual claim needs a citation. User scope and exclusions take precedence over filling format sections or using all evidence. Follow the Required Format above.`;
  return { prompt, idMap };
}

function formatSourceLine(doc: DocMeta | undefined): string {
  if (doc === undefined) return "";
  const parts: string[] = [];
  if (doc.paperType !== null) parts.push(`type: ${doc.paperType}`);
  // The prompt lets the answer name a study by its authors: without them here it could only guess.
  const authors = safeParseAuthors(doc.authors) ?? [];
  if (authors.length > 0) parts.push(`${authors[0]}${authors.length > 1 ? " et al." : ""}`);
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
