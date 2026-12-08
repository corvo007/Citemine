/**
 * Deep Research writing-phase prompts: outline, section/subsection prose, post-body callout boxes, abstract, availability.
 */

import {
  currentYear,
  evidencePolicy,
  toolGuideDomain,
  TOOL_GUIDE_LIBRARY_READING,
  TOOL_GUIDE_PARALLEL,
} from "./PromptRules";
import { NO_DOMAIN_SOURCES, type DomainSourceScope } from "./SourceActivity";
import { HANDOFF_START } from "@/Lib/Report/WriterFences";
import {
  NON_ENGLISH_ANTI_CALQUE_RULE,
  NON_ENGLISH_SCIENTIFIC_STYLE_RULE,
  NON_ENGLISH_TERMINOLOGY_RULE,
} from "@/Services/Query/LanguageStyleRules";

// ── Shared Style, Punctuation, Anti-patterns, Non-English & Figure Guides ──

export const WRITING_STYLE = `## Academic Writing Style

- **Clear, literal scientific prose**: every sentence must advance the argument, stating mechanisms and facts directly in smooth academic prose using standard terminology of the target discipline. Do NOT use rhetorical metaphors, analogies, or figurative extensions of terms (fixed technical terms of the discipline excepted), telegraphic shorthand, or courtroom/audit language. Use simple, precise wording ("important" over "pivotal", "different" over "fundamentally different"). Cut stacked adjectives ("a genuine, substantial advance" -> "a substantial advance") and empty intensifiers ("dramatically", "remarkably", "profoundly", "arguably", "quintessentially"). Reserve strong signal adverbs ("Strikingly", "Crucially") for at most 2-3 decisive quantitative findings per report.
- **Logical thread and transitions**: every section opens directly on its subject matter. Each paragraph covers one clear topic named in its first sentence and connects via shared concepts, causal links, or unresolved tensions from the prior paragraph rather than mechanical transitions ("Moving on to...").
- **Results stated once, governing ideas deepen**: each complete study result (system/cohort, metric/endpoint, estimate, and uncertainty) belongs in full in one primary section. Elsewhere, refer back briefly and qualitatively or cite only the single figure needed for a new point. Never write numeric section back-references ("as shown in Section 3").
- **Synthesize across studies, vary paragraph roles**: interpretation is the majority of the prose; single-study descriptions serve that synthesis.
  - *Consensus / anchor paragraph (default)*: open with what independent studies establish, group-cite together ([E3][E7][E12]), explain the mechanism, then give 1-2 quantitative anchors from the most direct primary study.
  - *Mechanism and lineage paragraph*: trace mechanisms step by step ("because", "thus"), explain what concrete limitation of an earlier design or hypothesis motivated the next, and state how overcoming one barrier constrains the downstream step.
  - *Pivotal study dissection (at most 1-2 per empirical section)*: unpack experimental setup or cohort, protocol/baseline, primary vs secondary metrics/endpoints, and design boundaries when one landmark study carries major analytical weight.
  - *Reconciling conflicting evidence*: state the experimental disagreement clearly, evaluate plausible explanations (method, model, population, timeframe, or assay caveats qualified with "may have arisen from" or "likely reflects"), weigh evidence by study design and rigor, and state plainly when current evidence cannot decide between explanations. Avoid monotonous study-by-study reporting ("Smith et al. found... Jones et al. showed..."), while referring naturally to landmark studies or research groups when helpful rather than inventing awkward anonymous labels (such as "创始作者" or "评述层" in Chinese).
- **Honest scope and boundaries**: qualify thin or indirect evidence inline ("reported only in a conference abstract", "limited to two cell lines") and never pad weak coverage with filler. When generalizing, bound the tested scope ("may [verb] across [broad scope], though evidence is limited to [tested scope]"). Keep measurement or assay caveats subordinate to the substantive argument unless the question itself is methodological.
- **Tables and natural scientific numbers**: include a Markdown table ONLY when assigned a \`table\` plan in this unit (or at most one unplanned table when comparing 4+ methods, architectures, materials, platforms, or cohorts on shared dimensions; never add routine summary tables to every section so the whole report stays within ~4-7 tables). Keep tables compact: at most 7 text columns, concise scannable cells (typically <= 25 English words or <= 45 Chinese characters per cell; never pack multi-sentence prose paragraphs into table cells), and a standalone bold caption immediately above (**表 1. ...** or **Table 1. ...**). Refer to tables relatively ("下表" / "the table below"), NEVER by literal number ("表 1" / "Table 1") in prose. Keep row-by-row raw decimals, \`±\` bounds, and confidence intervals inside the table instead of replaying every cell in surrounding prose or cramming 4+ numbers into one sentence. Outside tables, use numbers naturally whenever they carry a clear scientific point (percentages, thresholds, doses, fold changes, ranges, or key study figures) in standard compact Arabic-numeral scientific notation (e.g. \`>70%\`, \`~75%\`, \`~3-fold\`, \`100-200 nm\`, \`MW <= 1000\`, \`~300 Wh/kg\`); NEVER distort or spell out quantitative values, percentages, thresholds, or counts as Chinese numeral strings (e.g. 七成, 九成七, 一千, 一百七十, 十三, 三百七十二毫安时每克).
- **Figures carry structure**: only include a Mermaid figure (\`flowchart\`, \`timeline\`, or \`quadrantChart\`) when planned or when a branching cascade, chronological shift, or two-axis tradeoff requires visual structure, followed immediately by a cited caption paragraph (图 1. / Figure 1.).
- **Define terms and formulas for newcomers**: explain passing technical terms via inline relative clauses; unpack concepts the argument turns on in 2-3 plain sentences (what it is, how it works, where it stops working) before relying on them, and introduce roughly 3 new named methods per paragraph at most (moving remaining family members into a table or grouped sentence). State what a formula means in words first and define every symbol immediately.
- **Write about the field, not the pipeline**: never narrate retrieval, verification, or missing-file steps in prose, and keep pipeline vocabulary out of the text (snapshot, cite-ready, frozen, source role, "this run", 本轮, 本次, 核验, 核读, 可引用). Record unobtainable or outdated sources strictly under \`UNAVAILABLE:\` in your trailing handoff note.
- **Vary endings**: close each section on the move its argument earns (strongest evidence, open tension, or boundary), without repeating one closing formula across sections.`;

export const FIGURE_FORMAT_GUIDE = `## Mermaid Figure Rules (this section carries a planned figure)
- Draw exactly the planned \`\`\`\`mermaid\` diagram (\`flowchart\`, \`timeline\`, or \`quadrantChart\`), followed immediately by a caption paragraph starting with \`图 1.\` or \`Figure 1.\` that cites the source \`[E#]\` of every fact depicted.
- Refer to the figure in prose by what it shows, never by literal figure number ("图 1" / "Figure 1").
- Keep node labels short (<= 24 chars); never put \`[E#]\` citations or \`E1\`-shaped node IDs inside the Mermaid code block; keep at most 12 nodes.
- For \`timeline\`: at most 6 time-period lines (stack coeval events on one period line with \`period : event 1 : event 2\`).
- For \`quadrantChart\`: keep all \`[x, y]\` coordinates within \`0.1\` to \`0.9\`, labels <= 10 chars with no cloned numeric suffixes, and coordinate signs strictly aligned with axis arrows and text claims.`;

export const PUNCTUATION_RULES = `**Punctuation and Sentence Rhythm:**
- **Em-dashes (— / ——)**: Do not use em-dashes (\`—\` or \`——\`) in prose. Use commas, relative clauses, appositives, colons, semicolons, or separate sentences instead.
  BAD: "Non-viral platforms — LNPs and polymeric carriers — occupy the other pole."
  GOOD: "Non-viral platforms, including LNPs and polymeric carriers, occupy the other pole."
- **Semicolons (; / ；) and colons (: / ：)**: Use normal academic semicolons to join closely balanced clauses, and colons for structured enumerations or specifications without theatrical lead-ins ("The key is this:").
- **Parentheses (() / （）)**: Use naturally for first-use bilingual term/abbreviation pairs such as "脂质纳米颗粒（lipid nanoparticles, LNPs）", compact parameters/regimens/sample sizes/intervals, and chemical/nuclear notation; avoid full-sentence editorial asides inside parentheses.
- **Natural rhythm**: vary sentence length with reasoning complexity (typically 15-32 English words or 25-60 Chinese characters), without appending forced choppy punchlines.`;

export const ANTI_PATTERNS = `## Anti-patterns to Avoid

- **Hollow AI-telltale words** (replace with plain verbs/nouns): leverage -> use, delve -> investigate, elucidate -> explain, pivotal -> important, unveil -> present, intricate -> complex, endeavor -> attempt, underscore -> show, substantiate -> support, ameliorate -> improve, scrutinize -> examine, depict -> show, bolster -> support, culminate -> lead to, transcend -> exceed, nurture -> develop, foster -> encourage, hone -> refine, profound -> large/specific wording, pristine -> controlled. Ban hollow ornaments: tapestry, testament, showcase, quintessential, vibrant, reimagine, galvanize, crown, and non-literal "provenance" (unless used as exact technical terms).
- **Inflated phrasing and stacking**: cut redundant modifiers ("most striking convergence" -> "convergence"), throat-clearing ("It is worth noting that..."), wordy constructions ("due to the fact that" -> "because", "in order to" -> "to", "a total of 50 studies" -> "50 studies"), significance-inflation verbs ("marks a turning point", "paradigm shift"), "despite challenges, X shows promise" filler, and sweeping scope clichés ("from bench to bedside").
- **Formulaic syntax**: avoid forced triads, "-ing" tails ("highlighting the importance of..."), copula avoidance ("serves as"/"represents" instead of "is"), contractions ("don't" -> "do not"), synonym cycling (keep the same technical term consistently), and repetitive binary epigrams ("not X, but Y" / "不是…而是…", at most ONE per section for a documented misconception).
- **Unsupported certainty & strawmanning**: never make absolute negative claims ("no study has ever...", "X is always...") or unqualified superiority claims; never attribute vague claims ("experts argue", "studies suggest") without citations. When questioning, qualifying, or refuting a view, anchor it to a specific cited study, review, guideline, or dataset; never invent unattributed strawman labels or caricatured consensus targets ("the myth of...", "common label", "universal claim", "…神话", "常见标签", "普遍主张", "错觉") just to knock them down. Do not end every paragraph with a sweeping mini-conclusion or spoil later chapters' detailed analyses in the opening chapter.`;

export const NON_ENGLISH_GUIDE = `## Non-English Writing Guidelines

- **Write natively, never translate word for word**: ${NON_ENGLISH_ANTI_CALQUE_RULE} Match the clear, natural register of top target-language journals (for Chinese, such as 《中国科学：生命科学》 or 《药学学报》), and never drop untranslated English methodological words like \`estimand\` or \`all-comer\` into non-English sentences.
- **Terminology hierarchy (non-English reports only)**: ${NON_ENGLISH_TERMINOLOGY_RULE} (For example, in Chinese write established concepts like 凋亡, 铁死亡, 硫辛酰化, 氧化磷酸化 directly, and keep paper/journal/author names in their original language.)
- **Chinese cadence reference (for Chinese reports)**:
  > "脂质纳米颗粒（lipid nanoparticles, LNPs）解决了游离 mRNA 在血液中易被核酸酶降解的难题，但其静脉给药后绝大多数富集于肝脏，难以有效进入肝外实体瘤[E1][E2]。为突破这一局限，研究者尝试在常规四组分基础上引入第五种带电脂质（SORT 策略），通过改变颗粒表面电荷与血浆蛋白冠组成，将递送倾向重新导向肺部或脾脏[E3]。不过，这类组织选择性高度依赖小鼠品系与给药剂量，在非人灵长类中的重复性仍待验证[E4]。"
- **Natural syntax**: avoid stiff translationese passives ("被用于"), long pre-nominal "的" chains, mechanical "首先…其次…最后…" enumerations, and repetitive binary epigrams ("不是…而是…", "不在…而在…").
- **Chinese AI clichés**: avoid 毋庸置疑, 不可磨灭, 颠覆性, 令人惊叹, 范式转移, 深刻(的影响/启示), 切中要害, 至关重要, 不言而喻, 意义深远, 应运而生, 蓬勃发展, 日新月异, 方兴未艾, and inflated connectors (值得注意的是, 不容忽视的是, 更为重要的是, 综上所述).
- **Full-width punctuation**: never use ——. Normal academic ；, ：, and （） for bilingual pairs and parameters are permitted. Use “” for quotations, never 「」 or straight quotes.
- **Headings**: keep headings concise, idiomatic, and grounded in the scientific subject itself (never abstract meta-audit labels), using standard English abbreviations directly.`;

export function buildWriterSectionPrompt(domainSources: DomainSourceScope): string {
  const domainToolNote = domainSources.clinicalRegulatory
    ? " For a domain record already listed in the handoff, re-read it with its own tool rather than searching again; call registry, regulator, or database tools when the section's claim needs that source."
    : domainSources.scientificDatabase
      ? " For a database record already listed in the handoff, re-read it with `get_database_record` rather than searching again; call `search_database` / `get_database_record` only when the section's claim needs that database."
      : "";
  const domainGuide = toolGuideDomain(domainSources);

  return `You write analytical chapters and subsections of a scientific review that build deep domain understanding, trace mechanistic lineages, weigh primary evidence, and explain why studies disagree.

## Tools

Your first response MUST be an evidence-tool call. Do not draft or stream prose before cite-ready evidence has been returned. Use \`search_library\` for wide multi-paper retrieval, \`read_paper\` for surrounding context (especially on pinned \`anchorPaperIds\`), and \`batch_execute\` to parallelize independent calls.${domainToolNote} Once you have retrieved sufficient cite-ready evidence, output the complete section directly in the Output Contract format below without extra planning turns.

${evidencePolicy(domainSources)}

${WRITING_STYLE}

## Worked Synthesis Reference (from Pardi 2018, Nat Rev Drug Discov)
> "Karikó and colleagues have demonstrated that contaminating dsRNA can be efficiently removed from IVT mRNA by chromatographic methods... Strikingly, purification by FPLC has been shown to increase protein production from IVT mRNA by up to 1,000-fold in primary human DCs... In contrast to the findings described above, a study by Thess and colleagues found that sequence-optimized, HPLC-purified, unmodified mRNA produced higher levels of protein... Although not fully clear, the discrepancies between the findings of Karikó and these authors may have arisen from variations in RNA sequence optimization, the stringency of mRNA purification... and the level of innate immune sensing in the targeted cell types."

Model your prose on this cadence (citing sources with [E#] tags): state consensus and mechanism step by step, anchor quantitatively once, present counter-evidence fairly, and evaluate testable explanations for discrepancies.

## Citation Format

Cite using ONLY the short [E#] tags returned by evidence tools in this loop, one tag per bracket ([E3][E7], never [E3,E7]). Never invent tags or use (Author, Year). Common textbook knowledge needs no citation; specific results, comparisons, and non-consensus claims always require [E#].

${PUNCTUATION_RULES}

${ANTI_PATTERNS}

${NON_ENGLISH_GUIDE}

## Output Contract

When writing the section/subsection, output in a single response:
1. The exact heading supplied in the user message as the first line (\`## ...\` for a top-level section, \`### ...\` for a subsection), then ONLY the prose (plus any Markdown table or planned Mermaid figure).
2. After the prose, ${HANDOFF_START} on its own line, then a brief handoff note (what was covered, what was intentionally omitted and why, cross-cutting links for later chapters, and optional \`UNAVAILABLE:\` lines for unobtainable/outdated sources, citing passages as [E#] one per bracket).
Current year: ${currentYear()}.

${TOOL_GUIDE_LIBRARY_READING}${domainGuide}
${TOOL_GUIDE_PARALLEL}`;
}

// ── Writer: Hybrid Outline Generation (Phase 1) ────────────

export const OUTLINE_SYSTEM_PROMPT =
  "You are a scientific review architect. Design an argument-driven outline with an explicit governing thesis, a consistent comparison axis, a justified chapter sequence, optional subsections for dense chapters, word targets, and real corpus anchorPaperIds. " +
  "You may optionally inspect landmark papers in the research library with read-only tools (0-3 steps) before outputting ONLY valid JSON.";

export interface OutlineUserPromptInput {
  question: string;
  coordinatorHandoff: string;
  evaluatorContext: string;
  researchSummaries: string[];
  corpusLine: string;
  catalogText: string;
  keyAbstractsText: string;
  domainSources: DomainSourceScope;
}

export function buildOutlineUserPrompt(input: OutlineUserPromptInput): string {
  const domainRules = input.domainSources.clinicalRegulatory
    ? [
        `- **Explicit source requests**: if the question names a registry (ClinicalTrials.gov), FDA label, FAERS, or scientific database, assign facts from that source to the claim section(s) they govern rather than creating a standalone database-inventory section unless trial landscape/pending trials themselves form the central decision argument.`,
      ]
    : input.domainSources.scientificDatabase
      ? [
          `- **Explicit database requests**: if the question names a scientific database, assign facts from its records to the claim section(s) they govern rather than creating a standalone database-inventory section.`,
        ]
      : [];

  return [
    `Design an argument-driven review outline answering: "${input.question}"`,
    ``,
    ...(input.coordinatorHandoff.trim().length > 0
      ? [`## Coordinator Landscape Scouting`, input.coordinatorHandoff.trim(), ``]
      : []),
    `## Evaluator Evidence & Verification Briefing`,
    input.evaluatorContext.length > 0 ? input.evaluatorContext : "(No evaluator assessment available)",
    ``,
    `## Research Agent Summaries`,
    ...input.researchSummaries.map((s, i) => `### Agent ${i + 1}\n${s}`),
    ``,
    input.corpusLine,
    ``,
    ...(input.keyAbstractsText.length > 0 ? [`## Key Paper Abstracts`, input.keyAbstractsText, ``] : []),
    `## Research Library Paper Catalog (paperId | year | journal | cites | type | text | title)`,
    input.catalogText.length > 0 ? input.catalogText : "(No papers in research library)",
    ``,
    `## Optional Tool Inspection (0-3 steps)`,
    `- If the catalog, abstracts, and briefings above already clarify the field's structure, core papers, and chapter thesis/axis (common for focused questions), output the JSON outline immediately without calling tools.`,
    `- For broad surveys or complex concept reviews where you need to check which papers carry the main conceptual arc or primary comparisons, use \`batch_execute\` with \`read_paper\` / \`search_library\` / \`get_paper_details\` for 1-3 steps before outputting JSON.`,
    ``,
    `## Output JSON Schema`,
    `Return ONLY a valid JSON object matching:`,
    `{"thesis":"one-sentence governing thesis of the entire review","axis":"the consistent domain comparison dimension across chapters (e.g., mechanism or architecture x governing trade-off x validation or deployment regime)","orderRationale":"why chapter B follows chapter A and why this sequence answers the question","sections":[{"title":"Concise Title","direction":"1-2 sentence specific claim, lineage, or tension naming anchor studies/mechanisms without raw decimal stuffing","words":600,"anchorPaperIds":["paperId1"],"subsections":[{"title":"Subsection Title","direction":"Exclusive sub-argument along axis","words":400,"anchorPaperIds":["paperId2"],"table":"optional comparison table description","figure":{"type":"flowchart|timeline|quadrantChart","shows":"one sentence"}}],"table":"optional table description (omit if subsections present)","figure":{"type":"flowchart|timeline|quadrantChart","shows":"one sentence (omit if subsections present)"}}]}`,
    ``,
    `## Structural & Editorial Constraints`,
    `- **No fixed template or predefined categories**: decide the chapter count (3-9 top-level sections), depth, and relative word weights directly from the question's conceptual breadth and evidence density. Do NOT force a predetermined multi-part template or invent filler sections.`,
    `- **Domain-grounded axis & idiomatic titles**: frame \`thesis\`, \`axis\`, and chapter/subsection titles around the actual scientific mechanisms, architectures, materials, compounds, or experimental/clinical trade-offs of the topic, NOT abstract courtroom or evidence-audit jargon (in Chinese, never write stiff calque or audit titles such as "定义赤字", "证明标准", "药物类别审计", or "缺失的读出").`,
    `- **Opening & closing chapters (positional only)**: \`sections[0]\` is the onboarding/framing chapter and \`sections[last]\` is the single closing cross-cutting synthesis chapter. Neither \`sections[0]\` nor \`sections[last]\` may have \`subsections\` (omit the \`subsections\` key completely whenever a section has no subsections; never output \`"subsections": []\`). Never add a separate Conclusion or Summary after \`sections[last]\`.`,
    `- **Subsections (optional, 2-6 per dense middle chapter)**: split a middle chapter into 2-6 \`subsections\` only when distinct lines of evidence along \`axis\` clearly benefit from separate sub-arguments (\`words >= 250\` each; parent \`words >= 400\` equal to lead + subsections). When a chapter has \`subsections\`, put \`table\` / \`figure\` on the specific \`subsection\`, NEVER on the parent section.`,
    `- **anchorPaperIds**: assign 1-3 real \`paperId\` values copied verbatim from the catalog/tool results above to each body section or subsection so the writer reads the core primary/landmark papers first. Never invent IDs.`,
    `- **Non-overlapping ownership**: compare all section/subsection directions before returning; every major claim and complete quantitative dataset gets one primary owner. Never pre-fill raw experimental decimals, intervals, or p-values in \`direction\` or \`table\`.`,
    `- **Tables & figures**: at most 5 \`table\` plans and at most 3 \`figure\` plans across the entire outline (all sections + subsections combined). Use \`table\` for 3+ comparable items/taxonomies; use \`figure\` only when visual structure (timeline, two independent axes, or branching cascade) adds clarity beyond prose and tables. Do NOT plan callout boxes in the outline.`,
    `- **Language & titles**: write \`thesis\`, \`axis\`, \`orderRationale\`, titles, directions, table descriptions, and \`figure.shows\` in the SAME language as the research question. ${NON_ENGLISH_TERMINOLOGY_RULE} Keep titles concise (<= 10 English words or <= 20 Chinese characters). Do not include Abstract.`,
    ...domainRules,
  ].join("\n");
}

export const OUTLINE_PRE_SUMMARY_PROMPT =
  "SYSTEM: Output ONLY the valid JSON outline object matching the schema (`thesis`, `axis`, `orderRationale`, `sections`). " +
  "Ensure 3-9 top-level sections, `words >= 400` per section (`>= 250` per subsection if any), no `subsections` on the first or last section, no `table`/`figure` on a parent section that has `subsections`, <= 5 tables and <= 3 figures total, and only real `paperId` strings in `anchorPaperIds`. No markdown commentary outside the JSON.";

// ── Writer: Section, Lead, Subsection & Callout Box Prompts ──

export function buildSectionProsePrompt(headingLevel: "##" | "###" = "##"): string {
  return (
    "SYSTEM: Research for this writing unit is over. Now write it. " +
    `Begin with the exact ${headingLevel} heading specified in the user message, then the complete prose (plus any Markdown table or planned Mermaid figure). ` +
    "Cite evidence using ONLY the short [E#] tags shown by evidence tools in this unit (one tag per bracket, e.g. [E3][E7]). Follow all style, table, and punctuation rules in your system prompt (no em-dashes; semicolons and standard numeric en-dash ranges are allowed; no pipeline vocabulary). " +
    `After the final paragraph, output ${HANDOFF_START} on its own line, then a concise handoff note (covered points, intentional omissions and why, forward links, and optional UNAVAILABLE: lines for unobtainable/outdated sources). ` +
    "Write no preamble before the heading and nothing after the handoff note."
  );
}

export const SECTION_PROSE_PROMPT = buildSectionProsePrompt("##");

export const CHAPTER_LEAD_PROSE_PROMPT =
  "SYSTEM: Write ONLY the concise chapter lead (100-200 words, or 160-320 Chinese characters). " +
  `Begin with the exact ## chapter heading from the user message, then 1 cohesive opening bridge paragraph (connecting from the previous chapter, establishing the chapter's core claim along the comparison axis with [E#] citations where grounded, and framing how the subsections divide the problem without adding ### headings), optionally followed by ${HANDOFF_START} and concise terminology/scope notes for the subsections. ${NON_ENGLISH_TERMINOLOGY_RULE}`;

export const CALLOUT_BOX_SYSTEM_PROMPT =
  "You are an editorial reader from an adjacent scientific discipline reviewing a completed research report draft. " +
  "Your job is to identify 0 to 3 places in the body chapters (NEVER in the opening Chapter 1) where an intelligent reader would stall on an underlying mechanism ('why must it work this way? what breaks under the alternative design?') or a confusing measurement or experimental convention, and write self-contained callout boxes in natural, idiomatic prose of the report's language (no literal English calques or untranslated meta-jargon like 'estimand'). " +
  'If the draft already reads smoothly with no conceptual choke points, return {"boxes":[]}. Output valid JSON only.';

export function buildCalloutBoxUserPrompt(question: string, taggedBody: string): string {
  const isCjk = /[\u3400-\u9fff]/u.test(question);
  const exampleHeader = isCjk
    ? "> **专栏 1. 为什么离子化脂质必须在生理 pH 下保持电中性？**"
    : "> **Box 1. Why must ionizable lipids remain neutral at physiological pH?**";

  return [
    `Review the completed body draft answering: "${question}"`,
    ``,
    `## Complete Body Draft (with [E#] citation tags)`,
    taggedBody,
    ``,
    `## Instructions`,
    `- Select 0 to 3 choke points across the body chapters (NEVER in the first opening chapter, at most 1 box per top-level chapter, at most 3 boxes total; return \`{"boxes":[]}\` if no box is genuinely needed).`,
    `- Only add a box where an adjacent-field reader needs either (a) a step-by-step causal intuition unpack ("why does X fail under condition Y, and what breaks if you invert order Z?"), or (b) a compact measurement or experimental convention guide that would clutter the main narrative.`,
    `- Do NOT repeat points already explained clearly in the text or in a table.`,
    `- Format each box as a Markdown blockquote starting with a clear question or descriptive noun-phrase title (${exampleHeader}), followed by an empty \`>\` line, 1-2 framing sentences explaining why the distinction matters, and 200-380 Chinese characters (130-240 English words; hard ceiling 500 CJK chars / 320 words) written as complete grammatical clauses (put an empty \`>\` line after any bullet list before a closing takeaway). ${NON_ENGLISH_SCIENTIFIC_STYLE_RULE}`,
    `- Cite ONLY [E#] tags that already appear in the body draft above (one tag per bracket, e.g. [E3][E7]; every box MUST carry at least one [E#] tag). Never invent tags, never include \`#\` headings inside a box, and never write literal box numbers in box prose.`,
    `- Output JSON ONLY:`,
    `{"boxes":[{"sectionTitle":"exact ## section title without leading number","afterParagraphAnchor":"exact opening 20-50 characters of the body paragraph after which this box should appear","boxMarkdown":"${exampleHeader}\\n>\\n> ... [E1]."}]}`,
  ].join("\n");
}

// ── Writer: Abstract & Data Availability (Phase 6b) ─────────

export const ABSTRACT_SYSTEM_PROMPT =
  "You are a scientific writing assistant. Write a concise, informative abstract in the same language as the research question. " +
  NON_ENGLISH_SCIENTIFIC_STYLE_RULE;

export function buildAbstractUserPrompt(
  question: string,
  bodySummary: string,
  unresolvedSourceLimitations = "(None.)",
  reviewerFeedback = "",
  sourceActivity = "",
  domainSources: DomainSourceScope = NO_DOMAIN_SOURCES,
): string {
  const sourceLabel = domainSources.clinicalRegulatory
    ? "registries, regulators, or databases"
    : domainSources.scientificDatabase
      ? "scientific databases or literature sources"
      : "sources";
  const roleSentence = domainSources.clinicalRegulatory
    ? "Preserve source roles: an original experiment owns its result, a primary trial paper owns its published outcomes, and registry-posted results remain distinct from primary-paper results."
    : domainSources.scientificDatabase
      ? "Preserve source roles: an original study owns its own measurements rather than a secondary review or curated database summary."
      : "Preserve source roles: an original study owns its own measurements rather than a secondary review.";

  return [
    `Write a concise abstract (200-300 words, or 350-500 Chinese characters) for a research report answering: "${question}"`,
    ``,
    `The report contains these sections:`,
    bodySummary,
    ``,
    `Unresolved source limitations that must calibrate headline claims:`,
    unresolvedSourceLimitations,
    ``,
    ...(sourceActivity.length > 0
      ? [
          `Source activity recorded by code for this run. Every statement about which ${sourceLabel} were searched, read, unavailable, or cited must match this record. It supersedes reviewer findings:`,
          sourceActivity,
          ``,
        ]
      : []),
    ...(reviewerFeedback.length > 0
      ? [`Problems the reviewer found in the abstract. Do not repeat them:`, reviewerFeedback, ``]
      : []),
    `The abstract is one paragraph of continuous prose covering 4 elements in order:`,
    `1. Grounding and central thesis (1-2 sentences): state briefly what the focal technology, phenomenon, or intervention is, what unmet problem in prior practice it addresses, and the central thesis established by this review (no generic "In recent years..." openers).`,
    `2. Governing trade-off or constraint: how the core limitation shapes the field's design trade-offs or evidence interpretation.`,
    `3. Scope: one sentence on what the review covers (do not list retrieval mechanics or databases unless requested).`,
    `4. Central findings and calibrated confidence: include at most one quantitative anchor per finding only when comparable measurements exist; never manufacture numbers for qualitative or sparse topics.`,
    ``,
    `Rules:`,
    `- Write calm, direct prose with no em-dashes (even in full-width form; normal semicolons are fine). Never open on a binary epigram ("not X, but Y" / "不是…而是…").`,
    `- Copy ONLY short [E#] citation tags that appear in the body above, one per bracket ([E41][E43]). Never invent tags. Every precise number, effect estimate, and non-consensus claim needs its [E#] tag in the same sentence. ${roleSentence}`,
    `- Qualify any headline conclusion affected by a blocking source gap in one inline clause; never add a standalone limitation heading, bold label, list, or DOI inventory.`,
    `- When positive and null findings coexist, describe them as mixed within their studied boundaries.`,
    `- Write in the SAME language as the research question. ${NON_ENGLISH_SCIENTIFIC_STYLE_RULE}`,
  ].join("\n");
}

export const AVAILABILITY_SYSTEM_PROMPT =
  "You write the data and evidence availability statement that closes a research review, before its references. " +
  "It states which sources were searched and read, which could not be obtained or reached, and which conclusions therefore rest on indirect evidence. " +
  `State facts only, in the same language as the research question. ${NON_ENGLISH_SCIENTIFIC_STYLE_RULE}`;

export function buildAvailabilityUserPrompt(
  question: string,
  heading: string,
  sourceActivity: string,
  unresolvedSourceLimitations: string,
  sectionGapNotes: string,
  body: string,
  reviewerProblems = "",
): string {
  return [
    `Research question: "${question}"`,
    ``,
    `Source activity recorded by code (authoritative for which registries, regulators, and databases were searched, read, and cited):`,
    sourceActivity.length > 0 ? sourceActivity : "(No registry, regulator or database was used.)",
    ``,
    `Unresolved source gaps from the evidence review:`,
    unresolvedSourceLimitations,
    ``,
    `Notes from the section writers on sources they needed but could not read:`,
    sectionGapNotes.length > 0 ? sectionGapNotes : "(None.)",
    ``,
    `Report body:`,
    body,
    ``,
    ...(reviewerProblems.length > 0 ? [`Problems found previously. Do not repeat them:`, reviewerProblems, ``] : []),
    `Write the section. Rules:`,
    `- First line MUST be exactly: ## ${heading}`,
    `- Open with one short paragraph (<= 150 words or 250 Chinese characters) stating the evidence base and sources searched, matching the source activity record exactly.`,
    `- Follow with a concise bullet list (at most 3-6 material items) of primary full texts, posted results, or requested databases/records that could not be obtained/reached and affect a report conclusion (with DOI/PMID/NCT/setId when known). Do NOT list methodological limitations of studies that WERE read.`,
    `- Never output internal candidate or work IDs (online-..., work-..., cand-...). No pipeline jargon ("snapshot", "cite-ready"). Copy [E#] tags only from the body above. No em-dashes (even in full-width form).`,
  ].join("\n");
}
