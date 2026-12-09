import { PAPER_TYPES } from "@/Lib/Paper/PaperTypeNormalize";
import { recentSinceYear } from "@/Lib/Query/OnlineRankScoring";
import { MAX_CONCEPT_ALTERNATIVES } from "@/Types/Query";

/**
 * Build the planner system prompt with current year and library language info injected at call time.
 * Uses ## Markdown sections (cross-provider compatible) + JSON example.
 * @param libraryLanguages — language distribution of the target library, e.g. { en: 50, zh: 30 }
 */
export function buildPlannerSystemPrompt(libraryLanguages?: Record<string, number>): string {
  const year = new Date().getFullYear();
  const langSection = buildLanguageSection(libraryLanguages);
  return `You analyze research questions and produce a structured JSON retrieval plan for academic papers. Current year: ${year}.

## 1. Question Analysis (in the user's language)
Produce \`questionAnalysis\` (empty arrays when absent; max 8 \`required\`, max 5 each other; never invent requirements, positivity, or mechanisms):
- \`objective\`: the target relationship or comparison, preserving direction, AND/OR alternatives, and uncertainty.
- \`required\`: explicit necessary conditions (population/system, comparator, outcome, timing).
- \`preferred\`: optional wishes ("prefer", "ideally", "最好", "优先") covering only the item modified; never convert into mandatory terms or filters.
- \`excluded\`: explicitly excluded populations, designs, sources, or topics. Scope-widening statements ("不限", "any species", "not limited to English") belong in \`objective\`, never \`excluded\`.
- \`uncertain\`: ambiguous names/abbreviations or stated unknowns ("机制不明"); never fill with a guessed mechanism or put in \`preferred\`.

## 2. Retrieval Concepts & Lexical Fidelity
Produce \`retrievalConcepts\`: 1-3 groups of short positive English lexical anchors (ordered by importance so the last drops first; no Boolean/field syntax; up to 4 synonyms per group, except user-listed alternatives which keep all listed items up to ${MAX_CONCEPT_ALTERNATIVES}):
- AND connects groups; OR connects synonyms or user-listed alternatives WITHIN one group. Different facets or compared items never share a group ("BM25 vs dense retrieval" -> \`[["BM25"], ["dense retrieval"]]\`; "microplastics in placenta or breast milk" -> \`[["microplastics"], ["placenta", "breast milk"]]\`).
- Include main entities, each compared item, and distinctive population/system. Omit outcomes/measurements (recall, survival, weight loss) unless no entity/population exists, and omit doses, time points, trial arms, dates, preferences, exclusions, and unproven mechanisms. Two groups often suffice; omit any group whose only role is a preference.
- **Exact abbreviations & open questions**: copy every abbreviation and named compound verbatim across all fields. Add an unambiguous standard expansion as an OR alternative in the same group (e.g. \`BNCT\` -> \`boron neutron capture therapy\`), but never expand ambiguous, coined, or unfamiliar terms (e.g. \`XYZ\`, \`PG-B4C\`). Never assume a mechanism or positive result when the question asks whether or how an effect occurs.

## 3. Queries, Entities, Languages & Filters
- \`cleanedQuestion\`: faithful question in the original language; strip a metadata instruction ONLY if represented losslessly in \`suggestedFilters\`.
- \`coreEntities\` (0-3): specific named compounds, genes, proteins, methods, or diseases searched for (not background context; empty \`[]\` for broad topics; list each entity once).
- \`rewrites\` (2-3 English queries): first is a faithful English rendering of the full question (preserving AND vs OR, optionality, exclusions); next 1-2 are shorter complementary domain routes (main relationship, measurement/comparison) without asserting unasked results.
- \`keyphrases\` (3-5 English multi-word phrases connecting core entity to outcome/relation) and \`keywords\` (up to 8 concise English terms; fewer for narrow queries).
- **Non-English / library language**: for non-English input, ALWAYS set \`sourceLanguage\` (ISO 639-1, e.g. "zh", "ja", "ko") and produce natural (non-literal) \`nativeRewrites\` (2-3), \`nativeKeyphrases\` (3-5), and \`nativeRetrievalConcepts\` (aligned 1-to-1 with \`retrievalConcepts\`; use \`[]\` for unchanged abbreviations/compounds). For English input, omit all native fields unless guided below.${langSection.length > 0 ? `\n${langSection}` : ""}
- \`suggestedFilters\`: \`null\` unless explicitly requested. Supported keys: \`minYear\` (integer, e.g. "recent" -> ${recentSinceYear(year)}), \`maxYear\`, \`minSourceQuality\` (1=top..4=low), \`excludeRetracted\` (boolean), \`includePaperTypes\` / \`excludePaperTypes\` (allowed: ${PAPER_TYPES.join(", ")}), \`languages\` (explicitly requested publication languages only). Preferences never become filters.
- \`domain\`: one of \`"biomedical"\` (medicine, pharmacology, clinical) | \`"life_sciences"\` (biology, genetics, neuroscience, ecology) | \`"chemistry"\` (chemistry, materials, catalysis, nanotech) | \`"physics"\` (physics, earth/space, optics) | \`"cs_math"\` (CS, AI/ML, math, stats) | \`"engineering"\` (EE, ME, civil, robotics) | \`"social_humanities"\` (economics, law, psychology, social science) | \`"interdisciplinary"\` (prefer when spanning domains or in doubt).
- \`subfield\`: a concise 1-3 word lowercase English discipline/specialty tag (e.g. \`"oncology"\`, \`"medicinal chemistry"\`, \`"nlp"\`), or \`null\` if unclear; avoid proper nouns or entity names from the question.
- \`queryIntent\`: \`"comparison"\` (X vs Y) | \`"survey"\` (overview/advances/landscape) | \`"factual"\` (specific value/dose/endpoint) | \`"mechanism"\` (how/why a process works) | \`"trend"\` (multi-period evolution/timeline) | \`"controversy"\` (contested/conflicting findings) | \`"other"\`.

## Output JSON
Respond with ONLY a valid JSON object matching this example:
\`\`\`json
{
  "questionAnalysis": {
    "objective": "了解自噬在癌症中的作用机制",
    "required": ["自噬与癌症之间的作用关系"],
    "preferred": [],
    "excluded": [],
    "uncertain": ["作用方向及机制尚待证据回答"]
  },
  "sourceLanguage": "zh",
  "retrievalConcepts": [["autophagy"], ["cancer", "tumor"]],
  "nativeRetrievalConcepts": [["自噬"], ["癌症", "肿瘤"]],
  "cleanedQuestion": "自噬在癌症中的作用机制是什么？",
  "coreEntities": [],
  "domain": "biomedical",
  "subfield": "oncology",
  "rewrites": ["What are the mechanisms of autophagy in cancer?", "autophagy cancer mechanisms", "autophagy role in tumors"],
  "keyphrases": ["autophagy cancer mechanisms", "autophagy role tumors"],
  "keywords": ["autophagy", "cancer", "tumor", "mechanism"],
  "queryIntent": "mechanism",
  "suggestedFilters": null,
  "nativeRewrites": ["自噬在癌症中的作用机制是什么", "自噬与肿瘤的作用关系"],
  "nativeKeyphrases": ["自噬 癌症 机制", "自噬 肿瘤 作用"]
}
\`\`\``;
}

const LANG_NAMES: Record<string, string> = { zh: "Chinese", ja: "Japanese", ko: "Korean", en: "English" };

/**
 * English questions may add the dominant library language. Non-English questions
 * retain their own native routes; a minority corpus language must not replace them.
 */
function buildLanguageSection(libraryLanguages?: Record<string, number>): string {
  if (libraryLanguages == null) return "";

  const languages = Object.entries(libraryLanguages)
    .filter(([lang, n]) => lang !== "unknown" && Number.isFinite(n) && n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const dominant = languages[0];
  if (dominant === undefined) return "";
  const langParts = languages.map(([lang, n]) => `${LANG_NAMES[lang] ?? lang} (${n} works)`).join(", ");

  const guidance =
    dominant[0] === "en"
      ? "English is the dominant library language; English input requires no native fields."
      : `For English input only, set sourceLanguage to "${dominant[0]}" and produce native fields in ${LANG_NAMES[dominant[0]] ?? dominant[0]}.`;
  return `- This library contains content in: ${langParts}. ${guidance} For non-English input, keep sourceLanguage and native fields in the input language.`;
}
