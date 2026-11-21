/**
 * Zero-network regression test for DR report information architecture.
 * Run: yarn -s tsx scripts/test-dr-report-architecture.ts
 */

import { pairStraightQuotes } from "@/Lib/Report/CjkTypography";
import { limitChunksPerPaper } from "@/Lib/Evidence/EvidenceIdentity";
import { CandidateCache } from "@/Services/Query/DeepResearch/CandidateCache";
import { formatUncitedEvidence, issueBodySections } from "@/Services/Query/DeepResearch/ReviewIssues";
import type { NormalizedPaper } from "@/Types/Retrieval";
import type { RetrieveResult } from "@/Types/Library";
import { formatEvidenceBlocks } from "@/Lib/Evidence/EvidenceBlocks";
import { extractFigures, figureRuleIssue, countFigures, plannedFigureNumber, figuresDroppedByRevision, sectionsWithFigureIssues, renumberFigureCaptions, hasMarkdownTable, inlineTableNumberIssue, renumberTableCaptions, tablesDroppedByRevision, sectionsWithTableIssues } from "@/Lib/Report/Figures";
import {
  extractBoxes,
  boxRuleIssue,
  inlineBoxNumberIssue,
  boxesDroppedByRevision,
  sectionsWithBoxIssues,
  plannedBoxNumber,
  renumberBoxTitles,
} from "@/Lib/Report/CalloutBoxes";
import { collapseRepeatedPaste } from "@/Lib/Query/InputNormalize";
import { WRITING_STYLE } from "@/Services/Query/DeepResearch/WriterPrompts";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import { batchExecuteParamsSchema } from "@/Types/DrTools";
import { drCheckpointSchema } from "@/Types/DrCheckpoints";
import { canonicalizeHistoricalMandatoryDisclosureSections, canonicalizeMandatoryDisclosureSections, unverifiedClaimSchema, writerOutlineSchema } from "@/Types/DeepResearch";
import {
  buildCoordinatorPrompt,
  buildEvaluatorPrompt,
  buildResearchAgentPrompt,
  DEFAULT_SUMMARY_PROMPT,
  EVALUATOR_SUMMARY_PROMPT,
} from "@/Services/Query/DeepResearch/Prompts";
import {
  ABSTRACT_SYSTEM_PROMPT,
  buildAbstractUserPrompt,
  buildOutlineUserPrompt,
  buildAvailabilityUserPrompt,
  buildWriterSectionPrompt,
  OUTLINE_SYSTEM_PROMPT,
  SECTION_HANDOFF_PROMPT,
  SECTION_PROSE_PROMPT,
} from "@/Services/Query/DeepResearch/WriterPrompts";
import {
  buildReviewerPrompt,
  buildRevisionPrompt,
  buildRevisionProsePrompt,
  REVIEWER_SUMMARY_PROMPT,
} from "@/Services/Query/DeepResearch/ReviewPrompts";
import { buildRoleTaskInstructions } from "@/Services/Query/DeepResearch/WriterMaterials";
import { findBracketedSectionCrossReferences } from "@/Services/Query/DeepResearch/WriterHardChecks";
import { hasMainConclusionSourceGap } from "@/Lib/Report/SourceClaims";
import { remapShortCitationsStrict } from "@/Lib/Report/CitationMapping";
import { sectionHasSingleExpectedH2, stripKnownRevisionTransportResidue, validateRevisionProse, validateWriterSectionProse } from "@/Lib/Report/SectionProse";
import { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { detectRequestedDomainEvidence } from "@/Lib/Query/RequestedDomainEvidence";
import { parseLlmArgs, sanitizeLlmArgs } from "@/Lib/Models/LlmToolArgs";
import { databaseReadSchema, databaseRecordSchema } from "@/Types/Database";
import { canonicalDatabaseId } from "@/Providers/Domain/DatabaseShared";
import { DomainEvidenceStore } from "@/Services/Query/DeepResearch/DomainEvidenceStore";
import {
  domainSourcesInPlay,
  formatSourceActivity,
  SourceActivityLog,
} from "@/Services/Query/DeepResearch/SourceActivity";
import { nestFlattenedBatchArguments } from "@/Services/Query/DeepResearch/Tools";
import { resolveTools, WRITER_TOOLS } from "@/Services/Query/DeepResearch/ToolSpecs";
import {
  collectReviewIssues,
  deferredIssues,
  formatAntithesisCounts,
  formatPunctuationCounts,
  formatRegeneratedSectionIssues,
  formatRepeatedEndings,
  issuesWithoutDisposition,
  readDispositions,
  revisionIssues,
} from "@/Services/Query/DeepResearch/ReviewIssues";
import type { DrEvidenceItem } from "@/Types/DeepResearch";
import { runToolCallGroup, scheduleToolCalls } from "@/Services/Query/DeepResearch/ToolCallSchedule";
import type { ToolCall } from "@/Providers/LLM";
import { coordinatorTodoOutputSchema, evaluatorTodoOutputSchema } from "@/Types/DeepResearch";
import { searchLibraryParamsSchema, searchOnlineParamsSchema } from "@/Types/DrTools";

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed++;
    console.log(`  ✓ ${name}${detail != null ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail != null ? ` — ${detail}` : ""}`);
  }
}

const validSections = [
  { title: "Why the comparison matters", direction: "Define the decision problem.", role: "introduction" },
  { title: "Evidence foundations", direction: "Define only concepts needed later.", role: "foundation" },
  { title: "Direct efficacy", direction: "Compare direct efficacy evidence.", role: "analysis" },
  { title: "Hard outcomes", direction: "Distinguish outcome evidence from weight loss.", role: "analysis" },
  { title: "Safety and persistence", direction: "Explain the tradeoff.", role: "analysis" },
  { title: "Patient selection", direction: "Translate evidence into decisions.", role: "application" },
  {
    title: "Discussion, limitations, and future directions",
    direction: "Integrate interpretation, limitations, implications, future questions, and answer directly.",
    role: "discussion",
  },
] as const;

console.log("=== 1. Canonical outline structure ===");
const validOutline = writerOutlineSchema.safeParse({ sections: validSections });
check("accepts 7-section outline with one final discussion", validOutline.success);

const mechanismOutline = writerOutlineSchema.safeParse({
  sections: [
    { title: "Problem framing", direction: "Bound the mechanistic question.", role: "introduction" },
    {
      title: "Necessary pathway concepts",
      direction: "Define only the causal steps needed later.",
      role: "foundation",
    },
    {
      title: "Perturbation evidence",
      direction: "Assess direct evidence for the proposed causal chain.",
      role: "analysis",
    },
    { title: "Competing models", direction: "Adjudicate alternative mechanisms.", role: "analysis" },
    {
      title: "Model-system boundaries",
      direction: "Explain where cell and animal findings do and do not generalize.",
      role: "analysis",
    },
    { title: "Discussion", direction: "Synthesize the mechanism and discriminating experiments.", role: "discussion" },
  ],
});
check("accepts a 6-section basic-mechanism outline without application", mechanismOutline.success);

const methodsOutline = writerOutlineSchema.safeParse({
  sections: [
    { title: "Problem framing", direction: "Define the method-selection problem.", role: "introduction" },
    { title: "Assumptions", direction: "Identify assumptions that determine validity.", role: "analysis" },
    {
      title: "Benchmark failure modes",
      direction: "Test whether benchmarks measure the claimed capability.",
      role: "analysis",
    },
    {
      title: "External validity",
      direction: "Compare independent validation and boundary conditions.",
      role: "analysis",
    },
    { title: "Discussion", direction: "State when the method should and should not be used.", role: "discussion" },
  ],
});
check("accepts a focused 5-section methods review without foundation or application", methodsOutline.success);

const sparseOutline = writerOutlineSchema.safeParse({
  sections: [
    { title: "Problem framing", direction: "Bound the narrow question.", role: "introduction" },
    { title: "What is established", direction: "Assess the first distinct evidence claim.", role: "analysis" },
    { title: "What remains uncertain", direction: "Assess the second distinct evidence claim.", role: "analysis" },
    { title: "Discussion", direction: "Synthesize the two claims without adding filler.", role: "discussion" },
  ],
});
check("accepts a 4-section evidence-sparse review with two distinct body arguments", sparseOutline.success);

const preclinicalOutline = writerOutlineSchema.safeParse({
  sections: [
    { title: "Development question", direction: "Define the preclinical decision boundary.", role: "introduction" },
    { title: "Target engagement", direction: "Assess whether perturbation is on target.", role: "analysis" },
    {
      title: "Model robustness",
      direction: "Compare efficacy across relevant experimental systems.",
      role: "analysis",
    },
    { title: "PK/PD and therapeutic window", direction: "Connect exposure, response, and toxicity.", role: "analysis" },
    {
      title: "Discriminating next experiments",
      direction: "Prioritize experiments needed before human translation.",
      role: "application",
    },
    { title: "Discussion", direction: "Calibrate readiness without claiming clinical efficacy.", role: "discussion" },
  ],
});
check("accepts application as optional experimental implications in a preclinical review", preclinicalOutline.success);

const tooShortOutline = writerOutlineSchema.safeParse({
  sections: [
    { title: "Introduction", direction: "Frame.", role: "introduction" },
    { title: "Analysis", direction: "Only one body claim.", role: "analysis" },
    { title: "Discussion", direction: "Synthesize.", role: "discussion" },
  ],
});
check("rejects fewer than 4 sections", !tooShortOutline.success);

const tooLongOutline = writerOutlineSchema.safeParse({
  sections: [
    { title: "Introduction", direction: "Frame.", role: "introduction" },
    ...Array.from({ length: 11 }, (_, index) => ({
      title: `Analysis ${index + 1}`,
      direction: `Distinct claim ${index + 1}.`,
      role: "analysis" as const,
    })),
    { title: "Discussion", direction: "Synthesize.", role: "discussion" },
  ],
});
check("rejects more than 12 sections", !tooLongOutline.success);

const oldDualTerminal = writerOutlineSchema.safeParse({
  sections: [
    ...validSections.slice(0, -1),
    { title: "Discussion", direction: "Synthesize.", role: "discussion" },
    { title: "Conclusion", direction: "Close.", role: "conclusion" },
  ],
});
check("rejects legacy Discussion + Conclusion outline", !oldDualTerminal.success);

const earlyDiscussion = writerOutlineSchema.safeParse({
  sections: [
    validSections[0],
    validSections[1],
    { title: "Premature synthesis", direction: "Too early.", role: "discussion" },
    ...validSections.slice(2),
  ],
});
check("rejects discussion before the terminal position", !earlyDiscussion.success);

const noIntroduction = writerOutlineSchema.safeParse({
  sections: [{ ...validSections[0], role: "analysis" }, ...validSections.slice(1)],
});
check("rejects outline without an introductory first role", !noIntroduction.success);

let outlineJsonSchemaWorks = true;
try {
  writerOutlineSchema.toJSONSchema();
} catch {
  outlineJsonSchemaWorks = false;
}
check("outline schema remains JSON-schema exportable", outlineJsonSchemaWorks);
check(
  "section markdown accepts one matching H2 and lower-level subheadings",
  sectionHasSingleExpectedH2(
    "## 7. Discussion, limitations, and future directions\n\nBody.\n\n### Remaining uncertainty\n\nMore body.",
    "Discussion, limitations, and future directions",
  ),
);
check(
  "section title identity ignores decorative quote and Unicode dash variants",
  sectionHasSingleExpectedH2(
    "## Mechanism should not be reduced to “GLP-1 plus GIP” — uncertainty remains\n\nBody.",
    "Mechanism should not be reduced to 'GLP-1 plus GIP' - uncertainty remains",
  ),
);
check(
  "section markdown rejects an appended Conclusion H2",
  !sectionHasSingleExpectedH2(
    "## Discussion, limitations, and future directions\n\nBody.\n\n## Conclusion\n\nReplay.",
    "Discussion, limitations, and future directions",
  ),
);
check(
  "section markdown rejects CommonMark ATX heading variants",
  !sectionHasSingleExpectedH2(
    "## Discussion, limitations, and future directions\n\nBody.\n\n  ## Conclusion\n\nReplay.",
    "Discussion, limitations, and future directions",
  ) &&
    !sectionHasSingleExpectedH2(
      "## Discussion, limitations, and future directions\n\nBody.\n\n##\tConclusion\n\nReplay.",
      "Discussion, limitations, and future directions",
    ),
);
check(
  "section markdown rejects an appended Setext H2",
  !sectionHasSingleExpectedH2(
    "## Discussion, limitations, and future directions\n\nBody.\n\nConclusion\n----------\n\nReplay.",
    "Discussion, limitations, and future directions",
  ),
);
check(
  "section markdown ignores heading-like text inside code",
  sectionHasSingleExpectedH2(
    "## Discussion, limitations, and future directions\n\nBody.\n\n```markdown\n## Conclusion\n```\n\n    ## indented code\n\nMore body.",
    "Discussion, limitations, and future directions",
  ),
);
check(
  "section markdown rejects a mismatched or missing H2",
  !sectionHasSingleExpectedH2("## Different title\n\nBody.", "Expected title") &&
    !sectionHasSingleExpectedH2("Body without a heading.", "Expected title"),
);
const compressedCitationRegistry = new ShortTagRegistry();
compressedCitationRegistry.tagFor("ctx-known");
let compressedCitationRejected = false;
try {
  remapShortCitationsStrict("A claim with grouped short tags [E1,E2].", compressedCitationRegistry, new Map(), "test");
} catch {
  compressedCitationRejected = true;
}
check("strict citation remap rejects grouped [E1,E2] residue", compressedCitationRejected);
check(
  "hard-check helper finds bracketed section-name pseudo-citations",
  findBracketedSectionCrossReferences([
    {
      title: "Introduction: Scope and framing",
      text: "## 1. Introduction: Scope and framing\n\nSupported framing.",
      role: "introduction",
    },
    {
      title: "Safety interpretation",
      text: "## 2. Safety interpretation\n\nA factual claim is attributed to [Introduction].",
      role: "analysis",
    },
    {
      title: "Discussion",
      text: "## 3. Discussion\n\nSee the registry [NCT03574597], not a section pseudo-citation.",
      role: "discussion",
    },
  ]).length === 1,
);
check(
  "section completion prompt fences prose and requires the exact heading",
  SECTION_PROSE_PROMPT.includes("SECTION_PROSE_START") &&
    SECTION_PROSE_PROMPT.includes("exact ## heading") &&
    buildWriterSectionPrompt(false).includes("SECTION_PROSE_START"),
);
const fencedSectionBody =
  "A sufficiently long evidence-backed paragraph ".repeat(8) + "supports the bounded claim [E1].";
check(
  "section prose accepts END directly followed by handoff and strips handoff",
  validateWriterSectionProse(
    `SECTION_PROSE_START\n## Expected title\n\n${fencedSectionBody}\nSECTION_PROSE_ENDHANDOFF_START\nnotes\nHANDOFF_END`,
    "Expected title",
  ).text?.startsWith("## Expected title\n\n") === true,
);
check(
  "section prose deterministically supplies a missing H2 only inside explicit fences",
  validateWriterSectionProse(
    `SECTION_PROSE_START\n${fencedSectionBody}\nSECTION_PROSE_END`,
    "Expected title",
  ).text?.startsWith("## Expected title\n\n") === true &&
    validateWriterSectionProse(`${fencedSectionBody}\nSECTION_PROSE_END`, "Expected title").text == null,
);
check(
  "section prose rejects missing citations with a precise reason",
  validateWriterSectionProse(
    `SECTION_PROSE_START\n## Expected title\n\n${"Complete uncited prose. ".repeat(15)}\nSECTION_PROSE_END`,
    "Expected title",
  ).issue === "contains no cite-ready [E#] evidence tag",
);
check(
  "section prose rejects wrong or additional H2 headings",
  validateWriterSectionProse(
    `SECTION_PROSE_START\n## Wrong title\n\n${fencedSectionBody}\nSECTION_PROSE_END`,
    "Expected title",
  ).text == null &&
    validateWriterSectionProse(
      `SECTION_PROSE_START\n## Expected title\n\n${fencedSectionBody}\n\n## Extra\nMore.\nSECTION_PROSE_END`,
      "Expected title",
    ).text == null,
);

const revisionBody =
  "A complete evidence-backed revision paragraph ".repeat(8) + "corrects the material claim with support [E1].";
check(
  "required revision rejects meta discussion and NO_REVISIONS",
  validateRevisionProse(
    `I analyzed the findings.\n\n## 1. Expected title\n\n${revisionBody}`,
    ["1. Expected title"],
    true,
  ).text == null && validateRevisionProse("NO_REVISIONS", ["1. Expected title"], true).text == null,
);
check(
  "optional revision accepts only exact NO_REVISIONS sentinel",
  validateRevisionProse("NO_REVISIONS", ["1. Expected title"], false).noRevisions === true &&
    validateRevisionProse("No revisions are needed.", ["1. Expected title"], false).text == null,
);
check(
  "revision accepts a complete exact-title atomic section",
  validateRevisionProse(`## 1. Expected title\n\n${revisionBody}\nREVISION_SECTION_END`, ["1. Expected title"], true)
    .completedSections === 1,
);
check(
  "revision rejects wrong titles, missing markers, and duplicate sections",
  validateRevisionProse(`## Wrong title\n\n${revisionBody}\nREVISION_SECTION_END`, ["1. Expected title"], true).text ==
    null &&
    validateRevisionProse(`## 1. Expected title\n\n${revisionBody}`, ["1. Expected title"], true).text == null &&
    validateRevisionProse(
      `## 1. Expected title\n\n${revisionBody}\nREVISION_SECTION_END\n\n## 1. Expected title\n\n${revisionBody}\nREVISION_SECTION_END`,
      ["1. Expected title"],
      true,
    ).text == null,
);
check(
  "revision strips only bounded DeepSeek DSML transport residue before an exact heading",
  stripKnownRevisionTransportResidue(
    `</｜｜DSML｜｜tool_calls>I'll output the section directly.\n## 1. Expected title\n\n${revisionBody}\nREVISION_SECTION_END`,
    ["1. Expected title"],
  ).startsWith("## 1. Expected title") &&
    stripKnownRevisionTransportResidue(
      `I'll output the section directly.\n## 1. Expected title\n\n${revisionBody}\nREVISION_SECTION_END`,
      ["1. Expected title"],
    ).startsWith("I'll output"),
);
const fiveRevisionSections = Array.from(
  { length: 5 },
  (_, index) => `## ${index + 1}. Title ${index + 1}\n\n${revisionBody}\nREVISION_SECTION_END`,
).join("\n\n");
check(
  "revision bounds one pass to four complete sections",
  validateRevisionProse(
    fiveRevisionSections,
    Array.from({ length: 5 }, (_, index) => `${index + 1}. Title ${index + 1}`),
    true,
  ).text == null,
);

console.log("\n=== 2. Legacy mandatory disclosure compatibility ===");
const legacyClaim = unverifiedClaimSchema.safeParse({
  claim: "Primary publication is unavailable",
  verificationQuery: "10.1000/example",
  blocking: true,
  target: { entity: "publication", doi: "10.1000/example" },
  materiality: "main_conclusion",
  mandatorySections: ["abstract", "discussion", "conclusion"],
});
check("legacy evaluator claim still parses", legacyClaim.success);
const canonicalMandatory = legacyClaim.success
  ? canonicalizeMandatoryDisclosureSections(legacyClaim.data.mandatorySections)
  : [];
check(
  "legacy conclusion disclosure canonicalizes to one discussion",
  canonicalMandatory.join("|") === "abstract|discussion",
  canonicalMandatory.join("|"),
);
const historicalMandatory = canonicalizeHistoricalMandatoryDisclosureSections([
  "abstract",
  "methods",
  "results",
  "discussion",
  "conclusion",
]);
check(
  "historical free-text preserves old locations while deduplicating the terminal alias",
  historicalMandatory.join("|") === "abstract|methods|results|discussion",
  historicalMandatory.join("|"),
);
check(
  "structured recovery drops obsolete non-canonical locations",
  canonicalizeMandatoryDisclosureSections(["abstract", "methods", "results", "discussion", "conclusion"]).join("|") ===
    "abstract|discussion",
);

const sectionOnlyWithMandatory = unverifiedClaimSchema.safeParse({
  claim: "Local evidence gap",
  blocking: false,
  materiality: "section_only",
  mandatorySections: ["discussion"],
});
check("section-only claim cannot request terminal disclosure", !sectionOnlyWithMandatory.success);

let claimJsonSchemaWorks = true;
try {
  unverifiedClaimSchema.toJSONSchema();
} catch {
  claimJsonSchemaWorks = false;
}
check("unverified-claim schema remains JSON-schema exportable", claimJsonSchemaWorks);

console.log("\n=== 3. Prompt contracts ===");
const outlinePrompt = buildOutlineUserPrompt(
  "Compare two obesity treatments without requesting a trial landscape.",
  "Evidence is sufficient.",
  ["Researchers used papers and registry snapshots."],
  "Corpus: 50 papers.",
);
check(
  "outline role contract removes conclusion",
  outlinePrompt.includes("introduction|foundation|analysis|application|discussion") &&
    !outlinePrompt.includes("introduction|foundation|analysis|application|discussion|conclusion"),
);
check(
  "outline uses evidence-dependent 4-9 target",
  outlinePrompt.includes("Usually 4-9 sections total") &&
    outlinePrompt.includes("Use 4-5 for a narrow or evidence-sparse review") &&
    outlinePrompt.includes("6-9 for a broad, evidence-rich review") &&
    outlinePrompt.includes("Never split one claim merely to increase the count"),
);
check(
  "foundation and implications are optional rather than template slots",
  outlinePrompt.includes("**Foundations** (OPTIONAL, 0-1 section)") &&
    outlinePrompt.includes("**Implications / Frontiers** (OPTIONAL, 0-1 section") &&
    !outlinePrompt.includes("**Foundations** (1 section") &&
    !outlinePrompt.includes("**Applications / Frontiers** (1 section"),
);
check(
  "outline examples are explicitly non-exhaustive and agent-decided",
  outlinePrompt.includes("examples, not an exhaustive taxonomy") &&
    outlinePrompt.includes("Decide the structure yourself from the evidence") &&
    outlinePrompt.includes("include, but are not limited to") &&
    outlinePrompt.includes("not a taxonomy of research domains, question types, study designs, or source types"),
);
check(
  "application role does not force clinical translation",
  outlinePrompt.includes("Never create a clinical-application section for a non-clinical question") &&
    outlinePrompt.includes("Omit it when the evidence does not support a distinct implications argument"),
);
check(
  "sparse evidence can be analyzed without padding to a paper quota",
  outlinePrompt.includes("2-4 pivotal sources may support a section") &&
    !outlinePrompt.includes("Deep Analysis sections should each have ≥5 papers"),
);
check(
  "outline treats registries and databases as cross-section sources",
  outlinePrompt.includes("A registry, regulator or database is normally a source used across sections"),
);
check(
  "outline keeps the subject, not the verification method, as the thesis",
  outlinePrompt.includes("**The subject is the thesis**") &&
    outlinePrompt.includes("If the question states a target length"),
);
check(
  "outline limits standalone trial landscape to explicit semantic exceptions",
  outlinePrompt.includes("user explicitly asks about trial landscape/status") &&
    outlinePrompt.includes("pending/unpublished trials"),
);
check(
  "outline requires one terminal synthesis and direct answer",
  outlinePrompt.includes("only report-level synthesis and close") &&
    outlinePrompt.includes("final paragraph to answer the user's question directly"),
);

check(
  "evaluator handoff cannot promote an NCT inventory by default",
  EVALUATOR_SUMMARY_PROMPT.includes(
    "Do not turn a source inventory or NCT crosswalk into a writing section by default",
  ) && EVALUATOR_SUMMARY_PROMPT.includes("cannot fit in one focused paragraph"),
);

const writerPrompt = buildWriterSectionPrompt(false);
check(
  "writer treats source inventories as evidence pools rather than section checklists",
  writerPrompt.includes("Source inventories are evidence pools, not section checklists") &&
    writerPrompt.includes("rather than by database, paper type, model organism, or tool"),
);
check(
  "writer evidence policy is target-system matched and non-exhaustive",
  writerPrompt.includes("Match mechanistic evidence to the claim's target system") &&
    writerPrompt.includes("Never downgrade a model-matched experiment merely because it is non-human") &&
    writerPrompt.includes("not an exhaustive taxonomy") &&
    writerPrompt.includes("Do not force every question into a clinical evidence hierarchy"),
);
check(
  "comparison tables are evidence-triggered and domain-adaptive",
  writerPrompt.includes("genuinely comparable dimensions") &&
    writerPrompt.includes("Choose columns that match the domain and inference") &&
    !writerPrompt.includes("columns: Study/Year, Key Metric, Result, Method, Limitations"),
);
check(
  "terminal discussion overrides the generic closing transition",
  writerPrompt.includes("For non-terminal sections, the closing move may bridge forward when useful") &&
    writerPrompt.includes("For role=discussion, end by answering the user's question directly") &&
    writerPrompt.includes("do not add a forward transition"),
);
check(
  "anchor ownership permits only minimum fields for a distinct inference",
  writerPrompt.includes("If the same complete tuple already appears for the same argumentative job") &&
    writerPrompt.includes("may retain only the minimum numeric field it needs") &&
    writerPrompt.includes("Each return adds a layer") &&
    !writerPrompt.includes("redundant even if the surrounding argument differs"),
);

const domainWriterPrompt = buildWriterSectionPrompt(true);
check(
  "registry, label and FAERS rules reach the writer only when the run uses those sources",
  !writerPrompt.includes("FAERS gives spontaneous-report counts") &&
    !writerPrompt.includes("Active, not recruiting") &&
    domainWriterPrompt.includes("FAERS gives spontaneous-report counts") &&
    domainWriterPrompt.includes("Active, not recruiting"),
);
check(
  "the core evidence policy is shared by domain and non-domain runs",
  writerPrompt.includes("The original study owns its numbers") &&
    domainWriterPrompt.includes("The original study owns its numbers"),
);
check(
  "domain-source detection: a named source or a held record switches the domain rules on",
  !domainSourcesInPlay("How does nucleoside modification change mRNA innate sensing?", new Map()) &&
    domainSourcesInPlay("Summarize FAERS reports for drug X.", new Map()),
);

check(
  "writer style targets human reviews: no process narration, numbers serve the argument, varied endings",
  writerPrompt.includes("Write about the subject, not about how the report was made") &&
    writerPrompt.includes("Numbers serve the argument") &&
    writerPrompt.includes("Vary the endings") &&
    writerPrompt.includes("Full-width punctuation follows the same rules"),
);
check(
  "terms are defined inside the sentence, consistent with the parenthesis rule",
  !writerPrompt.includes("add a brief parenthetical explanation") &&
    writerPrompt.includes("is explained inside the sentence with a relative clause") &&
    writerPrompt.includes("A term the argument rests on gets its own sentences before it is used"),
);
check(
  "the revision agent writes under the same style rules as the writer",
  buildRevisionPrompt(false).includes("## Academic Writing Style") &&
    buildRevisionPrompt(false).includes("**Em-dashes (—)**") &&
    buildRevisionPrompt(false).includes("Chinese AI-telltale words"),
);
check(
  "writer prompt prose uses no em dashes outside its BAD examples",
  writerPrompt
    .split("\n")
    .filter(
      (line) => line.includes("—") && !line.includes("BAD") && !line.includes("Em-dashes") && !line.includes("——"),
    ).length === 0,
);

const availabilityPrompt = buildAvailabilityUserPrompt(
  "Q",
  "数据与证据可用性",
  "- EMA [ema]: 1 search",
  "(None.)",
  "",
  "## 1. Intro\n\nBody [E1].",
);
check(
  "disclosures live in one availability section built from the code ledger and writer notes",
  writerPrompt.includes("separate data-availability section") &&
    SECTION_HANDOFF_PROMPT.includes("UNAVAILABLE:") &&
    availabilityPrompt.includes("The first line is exactly: ## 数据与证据可用性") &&
    availabilityPrompt.includes("exactly as the source activity record shows them") &&
    buildReviewerPrompt(false).includes("separate data-availability section"),
);
check(
  "an unnumbered availability heading passes the assembly heading check",
  sectionHasSingleExpectedH2("## 数据与证据可用性\n\n检索截至 2026-10-20。", "数据与证据可用性") &&
    sectionHasSingleExpectedH2(
      "## Data and evidence availability\n\nSearched to 2026.",
      "Data and evidence availability",
    ),
);

check(
  "a within-source discrepancy is checked against row, column and condition before it is explained away",
  writerPrompt.includes("first check which row, column, condition or entity each value belongs to") &&
    buildReviewerPrompt(false).includes("check that its row and column labels name the same entity"),
);

check(
  "every prompt the pipeline sends models no semicolons or em dashes outside its rule definitions and BAD examples",
  [
    writerPrompt,
    buildRevisionPrompt(true),
    buildReviewerPrompt(true),
    SECTION_PROSE_PROMPT,
    buildCoordinatorPrompt(),
    buildResearchAgentPrompt(20, true),
    buildEvaluatorPrompt(true),
    OUTLINE_SYSTEM_PROMPT,
    buildOutlineUserPrompt("Q", "assessment", ["summary"], "corpus: 10 papers"),
    ABSTRACT_SYSTEM_PROMPT,
    buildAbstractUserPrompt("Q", "## 1. Intro\n\nBody [E1]."),
    availabilityPrompt,
    DEFAULT_SUMMARY_PROMPT,
    EVALUATOR_SUMMARY_PROMPT,
    buildRoleTaskInstructions("introduction").join("\n"),
    buildRoleTaskInstructions("foundation").join("\n"),
    buildRoleTaskInstructions("analysis").join("\n"),
    buildRoleTaskInstructions("application").join("\n"),
    buildRoleTaskInstructions("discussion", [{ materiality: "main_conclusion" }]).join("\n"),
    buildRoleTaskInstructions("discussion", [{ materiality: "section_only" }]).join("\n"),
  ].every((prompt) =>
    prompt
      .split("\n")
      .filter((line) => !/BAD|Em-dashes|Semicolons|semicolons \(;\)|em-dashes \(—\)|——|；/u.test(line))
      .every((line) => !line.includes("; ") && !line.includes("—")),
  ),
);
check(
  "coordinator scouting and evaluator summary do not force a clinical-only baseline or table frame",
  buildCoordinatorPrompt().includes("deployed or human empirical evidence") &&
    !buildCoordinatorPrompt().includes("distinguishing human clinical data from preclinical exploration") &&
    EVALUATOR_SUMMARY_PROMPT.includes("architectures, lineages, benchmarks, or trials") &&
    EVALUATOR_SUMMARY_PROMPT.includes("landscape, study, or method comparison table"),
);
check(
  "introduction funnel covers both contested debates and design constraints without spoiling body results, and reviewer sentence rhythm aligns with writer rules",
  outlinePrompt.includes("contested, constrained, or unmapped") &&
    outlinePrompt.includes("- (Introduction)") &&
    !buildReviewerPrompt(false).includes("followed by short declarative (8-15 words)") &&
    buildReviewerPrompt(false).includes("vary naturally with reasoning complexity"),
);
check(
  "the abstract prompt carries the punctuation and binary-epigram rules, because the final abstract is written after the review",
  buildAbstractUserPrompt("Q", "body").includes("no semicolons and no em-dashes") &&
    buildAbstractUserPrompt("Q", "body").includes("never open on a binary epigram"),
);
check(
  "the epigram count covers the abstract from the first instance and a heading that carries one",
  formatAntithesisCounts([{ title: "Abstract", text: "核心矛盾不是提高浓度，而是压住血硼。" }]).includes(
    "Abstract: 1 binary epigram",
  ) &&
    formatAntithesisCounts([
      {
        title: "4. 第二代小分子：三种失败模式，而非一条待翻译管线",
        text: "## 4. 第二代小分子：三种失败模式，而非一条待翻译管线\n\n正文。",
      },
    ]).includes("including its heading") &&
    formatAntithesisCounts([{ title: "1. Intro", text: "## 1. Intro\n\n该段只有一处不是A而是B的对比。" }]) === "" &&
    formatAntithesisCounts([
      {
        title: "2. Foundation",
        text: "## 2. Foundation\n\n正文只有一处不是A而是B的对比。\n\n> **专栏 1. 常用口径辨析**\n>\n> 专栏内部不是甲而是乙的说明不计入正文配额 [E1]。",
      },
    ]) === "",
);
check(
  "RDD narrative funnel, numeric restraint, box pedagogy, and discussion outlook contracts",
  outlinePrompt.includes("Never pre-fill specific experimental decimals") &&
    outlinePrompt.includes("name anchor systems/studies without raw result numbers") &&
    outlinePrompt.includes("even if background searches returned 60+ papers in the library") &&
    writerPrompt.includes("never replay table cell decimals or percentages in surrounding sentences") &&
    writerPrompt.includes("four high-leverage roles") &&
    writerPrompt.includes("plain descriptive noun-phrase title") &&
    writerPrompt.includes("200 to 380 Chinese characters") &&
    buildRoleTaskInstructions("introduction").join("\n").includes("open Paragraph 1 at the ground level") &&
    buildRoleTaskInstructions("introduction")
      .join("\n")
      .includes("leaving exact decimals, plus-minus bounds, and confidence intervals to the body sections") &&
    buildRoleTaskInstructions("foundation")
      .join("\n")
      .includes("rather than turning Foundations into a dense metrology or metric-calibration catalogue") &&
    buildRoleTaskInstructions("analysis")
      .join("\n")
      .includes("Keep measurement, metric, or assay caveats subordinate to the substantive mechanism") &&
    outlinePrompt.includes("Reorganize the Evaluator's audit into an easy-to-deep pedagogical progression") &&
    outlinePrompt.includes("Keep measurement, evaluation metrics, and assay calibration subordinate to the subject") &&
    outlinePrompt.includes("Merge split foundational-constraint and metric/measurement sub-questions") &&
    buildRoleTaskInstructions("application")
      .join("\n")
      .includes("Leave open research bottlenecks and future directions for the terminal Discussion") &&
    buildRoleTaskInstructions("discussion", [{ materiality: "section_only" }])
      .join("\n")
      .includes("do not dump section-only local source caveats") &&
    buildRoleTaskInstructions("discussion", [{ materiality: "main_conclusion" }])
      .join("\n")
      .includes("main-conclusion unresolved evidence gaps") &&
    !hasMainConclusionSourceGap([{ materiality: "section_only" }]) &&
    hasMainConclusionSourceGap([{ materiality: "main_conclusion" }]) &&
    buildReviewerPrompt(false).includes("Conditional future outlook in the terminal Discussion") &&
    buildReviewerPrompt(false).includes("Progressive easy-to-deep onboarding") &&
    buildReviewerPrompt(false).includes("Introduction number leaks, and table-to-prose number replay") &&
    buildReviewerPrompt(false).includes("never flag duplicate local"),
);
const coordinatorPrompt = buildCoordinatorPrompt();
check(
  "coordinator scales decomposition to question scope",
  coordinatorPrompt.includes("3-8 focused sub-questions") &&
    coordinatorPrompt.includes("Use 3-4 for a narrow or evidence-sparse question") &&
    coordinatorPrompt.includes("Do not invent extra sub-questions") &&
    coordinatorPrompt.includes("Sub-question 1 MUST include ground-level onboarding context") &&
    coordinatorPrompt.includes("ground-level problem context, real-world impact"),
);

const researchPrompt = buildResearchAgentPrompt(20, false);
check(
  "researcher scales evidence targets without padding sparse fields",
  researchPrompt.includes("For a narrow or emerging theme, 3-5 pivotal sources") &&
    researchPrompt.includes("instead of padding the corpus with weakly related papers") &&
    researchPrompt.includes("Examples include, but are not limited to") &&
    researchPrompt.includes("FOUNDATIONAL WORK & ONBOARDING CONTEXT") &&
    researchPrompt.includes("Authoritative reviews may be cited directly for ground-level problem context") &&
    DEFAULT_SUMMARY_PROMPT.includes("ground-level onboarding context") &&
    buildEvaluatorPrompt(false).includes("Pedagogical onboarding coverage") &&
    buildEvaluatorPrompt(false).includes(
      "rather than stuffing multi-parameter raw decimal or plus-minus strings into the claim text",
    ),
);
check(
  "researcher treats explicitly named domain sources as core work",
  researchPrompt.includes("EXPLICIT SOURCE REQUESTS ARE CORE WORK") &&
    researchPrompt.includes("does not replace the requested current authoritative snapshot"),
);

const explicitDomainRequest = detectRequestedDomainEvidence(
  "Integrate current FDA labeling, ClinicalTrials.gov status, and FAERS safety signals.",
);
check(
  "explicit domain-source detection covers CT.gov, FDA labeling, and FAERS",
  explicitDomainRequest.clinicalTrials && explicitDomainRequest.fdaLabel && explicitDomainRequest.faers,
);
const inferredClinicalQuestion = detectRequestedDomainEvidence(
  "Compare the efficacy and safety of two treatments in randomized trials.",
);
check(
  "domain-source detection does not infer unrequested databases",
  !inferredClinicalQuestion.clinicalTrials && !inferredClinicalQuestion.fdaLabel && !inferredClinicalQuestion.faers,
);

const abstractPrompt = buildAbstractUserPrompt("Explain a qualitative mechanism.", "Body summary.");
check(
  "abstract requests numbers only when the evidence supports them",
  abstractPrompt.includes("only when the literature provides a meaningful, comparable measurement") &&
    abstractPrompt.includes("Never manufacture a number") &&
    abstractPrompt.includes("Grounding and central thesis (1-2 sentences)") &&
    !abstractPrompt.includes("Include specific numbers"),
);

const reviewerPrompt = buildReviewerPrompt(true);
check(
  "reviewer submits structured issues per dimension, with redundancy owner and outline conflict",
  reviewerPrompt.includes("Do not call manage_todo(plan)") &&
    reviewerPrompt.includes("outlineLevelConflict") &&
    reviewerPrompt.includes("give the owner section") &&
    !reviewerPrompt.includes("SCORES: D1=X") &&
    !REVIEWER_SUMMARY_PROMPT.includes("machine-parsed"),
);
check(
  "reviewer treats FAERS query scope as an estimand invariant",
  reviewerPrompt.includes("same canonical FAERS query unit") &&
    reviewerPrompt.includes("different estimands") &&
    reviewerPrompt.includes("Flag a scope mismatch instead of a numerical error"),
);
check(
  "reviewer enforces explicit source coverage and regulatory freshness",
  reviewerPrompt.includes("Explicit source coverage") &&
    reviewerPrompt.includes("Regulatory freshness") &&
    reviewerPrompt.includes("Product-label scope"),
);

const revisionPrompt = buildRevisionPrompt(true);
const revisionProsePrompt = buildRevisionProsePrompt();
check(
  "revision narrows affected sections without whole-report rewrite",
  revisionPrompt.includes("reframe/narrow only the affected sections") &&
    revisionPrompt.includes("delete the replay") &&
    revisionPrompt.includes("do not attempt a whole-report rewrite or invent a new heading") &&
    revisionProsePrompt.includes("reframe or narrow only the affected sections") &&
    revisionProsePrompt.includes("exact original ## heading") &&
    revisionProsePrompt.includes("Delete repeated evidence maps"),
);
check(
  "revision rejects FAERS corrections based on a different query scope",
  revisionPrompt.includes("same canonical FAERS query unit") &&
    revisionPrompt.includes("different estimand, not contrary evidence"),
);

console.log("\n=== Reviewer issues and revision dispositions (07-27 Phase 4) ===");
const reviewItems = [
  {
    id: "D1",
    description: "D1",
    status: "done" as const,
    stepsSpent: 1,
    output: {
      score: 1,
      issues: [
        {
          obligation: "required",
          impact: "major",
          section: "2. Mechanism",
          problem: "Replays §4 tuple",
          suggestedAction: "Delete the replay",
          owner: "4. Efficacy",
        },
      ],
    },
  },
  {
    id: "D4",
    description: "D4",
    status: "done" as const,
    stepsSpent: 1,
    output: {
      score: 0,
      issues: [
        {
          obligation: "required",
          impact: "critical",
          maxEditScope: "sentence",
          validationMode: "validate_before_edit",
          section: "Abstract",
          problem: "Abstract says EMA was not queried",
          suggestedAction: "Write: EMA returned no citable record",
        },
      ],
    },
  },
  {
    id: "D5",
    description: "D5",
    status: "done" as const,
    stepsSpent: 1,
    output: {
      score: 1,
      issues: [
        {
          obligation: "advisory",
          impact: "minor",
          section: "3. Oral",
          problem: "Transition could be smoother",
          suggestedAction: "Rephrase",
        },
      ],
    },
  },
];
const collected = collectReviewIssues(reviewItems);
check(
  "issues are numbered in dimension order, defaults fill scope and validation mode, missing dimensions are reported",
  collected.issues.map((issue) => issue.id).join(",") === "R1,R2,R3" &&
    collected.issues[0]?.maxEditScope === "paragraph" &&
    collected.issues[0]?.validationMode === "validate_before_edit" &&
    collected.scores.D4 === 0 &&
    collected.missingDimensions.join(",") === "D2,D3",
);
const queue = revisionIssues(collected.issues);
check(
  "only required body issues reach the revision; abstract and advisory issues do not",
  queue.length === 1 && queue[0]?.id === "R1",
);
const abstractWithBody = collectReviewIssues([
  {
    id: "D3",
    description: "D3",
    status: "done" as const,
    stepsSpent: 1,
    output: {
      score: 0,
      issues: [
        {
          obligation: "required",
          impact: "critical",
          maxEditScope: "multi_section",
          section: "Abstract",
          affectedSections: ["1. Intro", "9. Discussion", "数据与证据可用性"],
          problem: "Abstract and §1 contradict §2",
          suggestedAction: "Reconcile",
        },
      ],
    },
  },
]).issues;
check(
  "an abstract issue that names body sections reaches the revision and is deferred until those sections change",
  revisionIssues(abstractWithBody).length === 1 &&
    issueBodySections(abstractWithBody[0]!).join(",") === "1. Intro,9. Discussion" &&
    deferredIssues(
      abstractWithBody,
      [{ issueId: "R1", status: "accepted", rationale: "yes", requiresEdit: true, targetSections: [] }],
      ["9. Discussion"],
    ).length === 0 &&
    deferredIssues(
      abstractWithBody,
      [{ issueId: "R1", status: "accepted", rationale: "yes", requiresEdit: true, targetSections: [] }],
      ["3. Other"],
    ).length === 1,
);
const recorded = readDispositions({
  dispositions: [{ issueId: "R1", status: "rejected", rationale: "The tuple is not repeated", requiresEdit: false }],
});
check(
  "dispositions are the revision's own record: read, not enforced; a rejection need not edit",
  recorded.length === 1 &&
    recorded[0]?.requiresEdit === false &&
    issuesWithoutDisposition(queue, []).join(",") === "R1" &&
    issuesWithoutDisposition(queue, recorded).length === 0,
);
check(
  "an accepted issue whose section the first pass did not return goes to a second pass; a rejected one does not",
  deferredIssues(
    queue,
    [{ issueId: "R1", status: "accepted", rationale: "x", requiresEdit: true, targetSections: ["2. Mechanism"] }],
    ["4. Efficacy"],
  ).length === 1 &&
    deferredIssues(
      queue,
      [{ issueId: "R1", status: "accepted", rationale: "x", requiresEdit: true, targetSections: [] }],
      ["2. Mechanism"],
    ).length === 0 &&
    deferredIssues(queue, recorded, []).length === 0,
);
check(
  "banned punctuation is found per section with the offending sentences, skipping tables and Chinese-only rules in English",
  formatPunctuationCounts([
    { title: "1. 引言", text: '## 1. 引言\n\n甲；乙。他说"好"。\n| 列；表 | 值 |' },
    { title: "2. Method", text: '## 2. Method\n\nA — B; and "C".' },
    { title: "3. 干净", text: "## 3. 干净\n\n没有问题。" },
  ]) ===
    [
      "- 1. 引言: 1 semicolon, 2 straight double quote in Chinese prose",
      "  > 甲；乙。",
      '  > 他说"好"。',
      "- 2. Method: 1 semicolon, 1 em dash",
      '  > A — B; and "C".',
    ].join("\n"),
);
check(
  "straight quotes in Chinese prose become paired quotes; odd counts, tables and links stay as they are",
  pairStraightQuotes('他说"好"，又说"再见"。') === "他说“好”，又说“再见”。" &&
    pairStraightQuotes('只有一个"引号。') === '只有一个"引号。' &&
    pairStraightQuotes('| "列" | 值 |') === '| "列" | 值 |' &&
    pairStraightQuotes('见[链接](http://x "t")') === '见[链接](http://x "t")',
);
const chunkOf = (paperId: string, objectId: string): RetrieveResult => ({
  objectId,
  paperId,
  chunkIndex: 0,
  content: objectId,
  score: 1,
  paperTitle: paperId,
  authors: [],
  journal: "",
  year: 2020,
  doi: null,
  impactFactor: null,
  quartile: null,
  chunkType: "text",
  pageNumber: null,
  fullTextAvailable: true,
  fulltextSource: null,
});
const spread = limitChunksPerPaper(
  [
    chunkOf("A", "a1"),
    chunkOf("A", "a2"),
    chunkOf("B", "b1"),
    chunkOf("A", "a3"),
    chunkOf("C", "c1"),
    chunkOf("D", "d1"),
  ],
  1,
  3,
);
check(
  "a per-paper policy keeps fused order, one chunk per paper, and stops at the page size",
  spread.map((r) => r.objectId).join(",") === "a1,b1,c1",
);
const referenced = (title: string, doi: string | null): NormalizedPaper => ({
  title,
  doi,
  authors: ["A Author", "B Author"],
  year: 2015,
  journal: null,
  abstract: null,
  citationCount: null,
  sources: [],
  isRetracted: false,
});
const coCitation = new CandidateCache();
coCitation.recordReferences("paper-1", [referenced("Shared foundation", "10.1/A"), referenced("Only here", null)]);
coCitation.recordReferences("paper-2", [referenced("Shared foundation", "10.1/a"), referenced("Another", "10.1/B")]);
coCitation.recordReferences("paper-2", [referenced("Shared foundation", "10.1/A")]);
check(
  "reference co-citation counts distinct ingested papers per referenced DOI, case-insensitively",
  coCitation.referenceSourceCount(referenced("Shared foundation", "10.1/A")) === 2 &&
    coCitation.referenceSourceCount(referenced("Only here", null)) === 1 &&
    coCitation.referenceSourceCount(referenced("Never seen", "10.1/Z")) === 0,
);
const uncited = formatUncitedEvidence([
  {
    title: "One",
    evidenceCoverage: {
      shown: [
        { paperId: "p1", title: "A" },
        { paperId: "p2", title: "B" },
      ],
      citedPaperIds: ["p1"],
    },
  },
  { title: "Two", evidenceCoverage: { shown: [{ paperId: "p3", title: "C" }], citedPaperIds: ["p3"] } },
  { title: "Restored" },
]);
check(
  "uncited-evidence summary lists only sections with shown-but-uncited papers",
  uncited === "- One: 2 papers shown, 1 cited. Shown but not cited:\n  - p2: B",
  uncited,
);
const shownSet = new Set<string>();
const firstPage = formatEvidenceBlocks([chunkOf("A", "a1"), chunkOf("B", "b1")], undefined, shownSet);
const secondPage = formatEvidenceBlocks([chunkOf("A", "a1"), chunkOf("C", "c1")], undefined, shownSet);
check(
  "a chunk already shown to the agent is referenced in one line instead of resent in full",
  firstPage.includes("\na1\n") &&
    !secondPage.includes("\na1\n") &&
    secondPage.includes("shown above, full text unchanged") &&
    secondPage.includes("\nc1\n") &&
    shownSet.size === 3,
);
const figureSection = [
  "## 2. 代际",
  "",
  "分类法成立。",
  "",
  "```mermaid",
  "timeline",
  "  title 硼载体代际",
  "  1950s : 硼酸",
  "  2020 : borofalan 获批",
  "```",
  "",
  "图 1. 三代硼载体进入人体的时间 [E3][E7]。",
].join("\n");
const figures = extractFigures(figureSection);
check(
  "a mermaid fence followed by a captioned paragraph is one figure with its keyword and caption",
  figures.length === 1 &&
    figures[0]?.keyword === "timeline" &&
    figures[0]?.caption?.startsWith("图 1.") === true &&
    figureRuleIssue(figures) == null &&
    countFigures([figureSection, "plain", figureSection]) === 2,
);
check(
  "figure rules: whitelist, caption with citation, no tag-like ids in code, one per section",
  figureRuleIssue(extractFigures(figureSection.replace("timeline", "sequenceDiagram")))?.includes("not allowed") ===
    true &&
    figureRuleIssue(
      extractFigures(figureSection.replace("图 1. 三代硼载体进入人体的时间 [E3][E7]。", "正文。")),
    )?.includes("no caption") === true &&
    figureRuleIssue(extractFigures(figureSection.replace(" [E3][E7]", "")))?.includes("no [E#] citation") === true &&
    figureRuleIssue(extractFigures(figureSection.replace("1950s : 硼酸", "1950s : 硼酸 E1")))?.includes(
      "shaped like one",
    ) === true &&
    figureRuleIssue(extractFigures(`${figureSection}\n\n${figureSection.replace("## 2. 代际", "")}`))?.includes(
      "at most 1",
    ) === true,
);
const mindmapSection = [
  "```mermaid",
  "mindmap",
  "  root((硼载体))",
  "    扩散型",
  "      硼酸",
  "    主动转运",
  "      BPA",
  "    工程化平台[靶向与纳米]",
  "```",
  "",
  "图 2. 硼载体的三条路线 [E4]。",
].join("\n");
check(
  "mindmap is rejected in favour of landscape tables, while graph alias is accepted",
  figureRuleIssue(extractFigures(mindmapSection))?.includes("not allowed") === true &&
    figureRuleIssue(
      extractFigures(
        figureSection.replace(
          "timeline\n  title 硼载体代际\n  1950s : 硼酸\n  2020 : borofalan 获批",
          "graph LR\n  A[硼酸] --> B[BPA]",
        ),
      ),
    ) == null,
);
const plannedOutline = writerOutlineSchema.safeParse({
  sections: validSections.map((section, index) =>
    index === 1 ? { ...section, figure: { type: "timeline", shows: "三代硼载体进入人体的时间" } } : section,
  ),
});
const overPlanned = writerOutlineSchema.safeParse({
  sections: validSections.map((section) => ({ ...section, figure: { type: "flowchart", shows: "x" } })),
});
const outlineWithTable = writerOutlineSchema.safeParse({
  sections: validSections.map((section, index) =>
    index === 1 ? { ...section, table: "Comparison of 3 generations of boron carriers" } : section,
  ),
});
check(
  "outline accepts planned tables up to report limit and validates table property",
  outlineWithTable.success === true &&
    outlineWithTable.data?.sections[1]?.table === "Comparison of 3 generations of boron carriers",
);

const historicalCheckpointWithMindmap = drCheckpointSchema.safeParse({
  stage: "writing",
  libraryId: "lib-test",
  round: 1,
  tasks: [{ subQuestion: "Q1", searchQueries: ["q"] }],
  evaluationDimensions: [{ subQuestion: "Q1", searchQueries: ["q"] }],
  statuses: [],
  unresolvedClaims: [],
  domainEvidence: [],
  sourceActivity: [],
  paperSearches: [],
  ledger: [],
  evaluation: {
    sufficient: true,
    coverage: {},
    gaps: [],
    conflicts: [],
    overallAssessment: "ok",
  },
  outline: {
    sections: validSections.map((section, index) =>
      index === 1 ? { ...section, figure: { type: "mindmap", shows: "legacy taxonomy" } } : section,
    ),
  },
  sections: [],
  paperEvidence: [],
});
check(
  "drCheckpointSchema backward-compatible parsing drops legacy mindmap without throwing",
  historicalCheckpointWithMindmap.success === true &&
    historicalCheckpointWithMindmap.data?.stage === "writing" &&
    historicalCheckpointWithMindmap.data.outline.sections[1]?.figure === undefined,
);

const sampleMarkdownTable = [
  "| Platform | Target | Stage |",
  "|:---|:---|:---|",
  "| LNP-mRNA | Liver | Clinical |",
].join("\n");
check(
  "hasMarkdownTable detects valid GFM table structure and ignores code blocks",
  hasMarkdownTable(sampleMarkdownTable) === true &&
    hasMarkdownTable("```\n| a | b |\n|---|---|\n| 1 | 2 |\n```") === false,
);

check(
  "inlineTableNumberIssue catches literal table mentions in prose while allowing captions and relative references",
  inlineTableNumberIssue("如表 1 所示，该平台具有优势") != null &&
    inlineTableNumberIssue("如表 N 所示，该平台具有优势") != null &&
    inlineTableNumberIssue("As shown in Table 2, efficacy varies") != null &&
    inlineTableNumberIssue("As shown in Table N, efficacy varies") != null &&
    inlineTableNumberIssue("Table notes explain the cohort") == null &&
    inlineTableNumberIssue("**表 1. 简要说明**\n**表 N. 另一说明**\n如下表所示，各代际差异明显") == null,
);

const reportWithTables = [
  "**表. 第一张表**",
  sampleMarkdownTable,
  "",
  "**表 N. 第二张表**",
  sampleMarkdownTable,
  "",
  "**Table N: Third Table**",
  sampleMarkdownTable,
].join("\n");
check(
  "renumberTableCaptions renumbers unnumbered and literal-N table captions in sequence across the report",
  renumberTableCaptions(reportWithTables).includes("**表 1. 第一张表**") &&
    renumberTableCaptions(reportWithTables).includes("**表 2. 第二张表**") &&
    renumberTableCaptions(reportWithTables).includes("**Table 3. Third Table**"),
);

const sectionWithQuotedCode = {
  title: "Section 1",
  text: '## 1. 标题\n\n正常中文句子不含英文双引号。\n\n```mermaid\nflowchart LR\n  A["Node with quotes"] --> B["Another node"]\n```\n',
};
check(
  "formatPunctuationCounts strips code blocks before counting straight quotes",
  formatPunctuationCounts([sectionWithQuotedCode]) === "",
);

const sectionWithAntithesis = {
  title: "Section 1",
  text: "## 1. 标题\n\n这门技术不是基于物理穿透，而是依赖化学亲和力。当前瓶颈不在递送效率，而在内体逃逸。因此变的是配体设计，不是母核结构。\n",
};
check(
  "formatAntithesisCounts catches sections with >=2 repetitive binary formulas",
  formatAntithesisCounts([sectionWithAntithesis]).includes('3 binary epigrams ("not X, but Y" / "不是…而是…")'),
);

const pasted40Times = "自噬在肿瘤微环境中到底扮演什么角色？".repeat(40);
check(
  "collapseRepeatedPaste collapses 40x repeated input down to single instance",
  collapseRepeatedPaste(pasted40Times) === "自噬在肿瘤微环境中到底扮演什么角色？",
);
const quadrantSection = [
  "## 2. 代际",
  "",
  "```mermaid",
  "quadrantChart",
  "  x-axis 复杂度低 --> 复杂度高",
  "  y-axis 成熟度低 --> 成熟度高",
  "  BPA: [0.30, 0.88]",
  "  硼酸: [0.10, 0.30]",
  "```",
  "",
  "图 1. 载体分布 [E3]。",
].join("\n");
check(
  "quadrant points keep off the frame and carry short labels",
  figureRuleIssue(extractFigures(quadrantSection)) == null &&
    figureRuleIssue(extractFigures(quadrantSection.replace("[0.10, 0.30]", "[0.05, 0.30]")))?.includes(
      "closer than",
    ) === true &&
    figureRuleIssue(extractFigures(quadrantSection.replace("[0.30, 0.88]", "[0.30, 0.95]")))?.includes(
      "closer than",
    ) === true &&
    figureRuleIssue(extractFigures(quadrantSection.replace("硼酸:", "硼酸与简单硼酸盐以及其他:")))?.includes(
      "longer than 10",
    ) === true,
);
check(
  "the outline plans at most three figures, each with a type and what it shows",
  plannedOutline.success &&
    plannedOutline.data.sections[1]?.figure?.type === "timeline" &&
    plannedFigureNumber(plannedOutline.data.sections, plannedOutline.data.sections[1]!) === 1 &&
    plannedFigureNumber(plannedOutline.data.sections, plannedOutline.data.sections[0]!) == null &&
    !overPlanned.success,
);
check(
  "a revision that drops a section's figure is caught",
  figuresDroppedByRevision([{ title: "代际", text: figureSection }], "## 2. 代际\n\n只剩散文。").join() === "代际" &&
    figuresDroppedByRevision([{ title: "2. 代际", text: figureSection }], figureSection).length === 0 &&
    figuresDroppedByRevision(
      [{ title: "代际", text: figureSection }],
      "## 2. 代际\n\n只剩散文。",
      sectionsWithFigureIssues([
        { section: "2. 代际", problem: "图 1 与正文重复", suggestedAction: "删去该图" },
        { section: "3. 其他", problem: "数字不一致", suggestedAction: "核对" },
      ]),
    ).length === 0 &&
    sectionsWithFigureIssues([{ section: "3. 其他", problem: "数字不一致", suggestedAction: "核对" }]).size === 0,
);
const tableSection = `## 2. 代际\n\n**表 1. 载体对比**\n${sampleMarkdownTable}`;
const secondTableSection = `## 4. 方案\n\n**表 2. 方案对比**\n${sampleMarkdownTable}`;
check(
  "a revision checks dropped tables per returned section and ignores omitted sections",
  tablesDroppedByRevision(
    [
      { title: "2. 代际", text: tableSection },
      { title: "7. 讨论", text: "## 7. 讨论\n\n综合分析。" },
    ],
    "## 7. 讨论\n\n修订后的综合分析。",
  ).length === 0 &&
    tablesDroppedByRevision(
      [
        { title: "2. 代际", text: tableSection },
        { title: "4. 方案", text: secondTableSection },
      ],
      `## 2. 代际\n\n误删表格只剩正文。\n\n${secondTableSection}`,
    ).join() === "代际" &&
    tablesDroppedByRevision(
      [{ title: "2. 代际", text: tableSection }],
      "## 2. 代际\n\n按审稿意见删除冗余表格。",
      sectionsWithTableIssues([{ section: "2. 代际", problem: "表 1 与正文重复", suggestedAction: "删去该表" }]),
    ).length === 0 &&
    sectionsWithTableIssues([{ section: "3. 其他", problem: "数字不一致", suggestedAction: "核对" }]).size === 0,
);
const sampleBoxSection = [
  "## 3. 剂量学边界",
  "",
  "正文只引用见本节专栏，不写字面编号 [E2]。",
  "",
  "> **专栏 4. 生物加权剂量（Gy-Eq）口径**",
  ">",
  "> BNCT 生物有效剂量依赖固定 CBE 假设 [E3]：",
  "> - 仅在已知载体微观分布下可外推 [E5]",
  "> - 跨载体不可直接按 Gy-Eq 等同比较",
].join("\n");
const outlineWithBox = writerOutlineSchema.safeParse({
  sections: validSections.map((section, index) =>
    index === 2 ? { ...section, box: "Gy-Eq dosimetry boundary primer" } : section,
  ),
});
const outlineWithIntroBox = writerOutlineSchema.safeParse({
  sections: validSections.map((section, index) => (index === 0 ? { ...section, box: "Intro box" } : section)),
});
const outlineWithThreeBoxes = writerOutlineSchema.safeParse({
  sections: validSections.map((section, index) =>
    index >= 1 && index <= 3 ? { ...section, box: `Box ${index}` } : section,
  ),
});
check(
  "callout boxes: outline bounds (0-2, never on Introduction), rules, inline number guard, revision guard, and assembly renumbering",
  outlineWithBox.success === true &&
    plannedBoxNumber(outlineWithBox.data.sections, outlineWithBox.data.sections[2]!) === 1 &&
    !outlineWithIntroBox.success &&
    !outlineWithThreeBoxes.success &&
    extractBoxes(sampleBoxSection).length === 1 &&
    boxRuleIssue(extractBoxes(sampleBoxSection)) == null &&
    boxRuleIssue(extractBoxes(`> **专栏 1. 常用口径辨析**\n>\n> ${"完整解释句子说明背景与定义".repeat(28)} [E1]。`)) ==
      null &&
    boxRuleIssue(
      extractBoxes(`> **专栏 1. 常用口径辨析**\n>\n> ${"完整解释句子说明背景与定义".repeat(42)} [E1]。`),
    )?.includes("ceiling 500") === true &&
    boxRuleIssue(extractBoxes(sampleBoxSection.replace(" [E3]", "").replace(" [E5]", "")))?.includes("no [E#]") ===
      true &&
    boxRuleIssue(extractBoxes(`${sampleBoxSection}\n> ### 子标题`))?.includes("# heading") === true &&
    inlineBoxNumberIssue(sampleBoxSection) == null &&
    inlineBoxNumberIssue("如专栏 1 所示，口径不同。") != null &&
    inlineBoxNumberIssue("如专栏 N 所示，口径不同。") != null &&
    inlineBoxNumberIssue("As summarized in Box 2, criteria differ.") != null &&
    inlineBoxNumberIssue("As summarized in Box N, criteria differ.") != null &&
    inlineBoxNumberIssue("Box plots show median uptake.") == null &&
    boxesDroppedByRevision(
      [
        { title: "3. 剂量学边界", text: sampleBoxSection },
        { title: "7. 讨论", text: "## 7. 讨论\n\n综合分析。" },
      ],
      "## 7. 讨论\n\n修订后的综合分析。",
    ).length === 0 &&
    boxesDroppedByRevision(
      [{ title: "3. 剂量学边界", text: sampleBoxSection }],
      "## 3. 剂量学边界\n\n误删专栏。",
    ).join() === "剂量学边界" &&
    boxesDroppedByRevision(
      [{ title: "3. 剂量学边界", text: sampleBoxSection }],
      "## 3. 剂量学边界\n\n按审稿意见合并回正文。",
      sectionsWithBoxIssues([{ section: "3. 剂量学边界", problem: "专栏与正文重复", suggestedAction: "删去专栏" }]),
    ).length === 0 &&
    renumberBoxTitles(
      `${sampleBoxSection}\n\n> **Box N: Second Box**\n> - Item A [12]\n> - Item B [13]\n> Closing takeaway [12].`,
    ).includes("> **专栏 1. 生物加权剂量（Gy-Eq）口径**") &&
    renumberBoxTitles(
      `${sampleBoxSection}\n\n> **Box N: Second Box**\n> - Item A [12]\n> - Item B [13]\n> Closing takeaway [12].`,
    ).includes("> **Box 2. Second Box**\n>\n> - Item A [12]\n> - Item B [13]\n>\n> Closing takeaway [12]."),
);
const crowdedTimeline = [
  "```mermaid",
  "timeline",
  "  title 化学与临床: 双轴对照",
  "  1951 : 早期试验",
  "  1968 : BSH 临床",
  "  1987 : BPA 临床",
  "  2010 : 金属催化",
  "  2020 : 日本获批",
  "  2024 : 瘤内缩合",
  "  2026 : 单臂 II 期",
  "```",
  "",
  "图 N. 节点过多 [E3]。",
].join("\n");
const stackedTimeline = [
  "```mermaid",
  "timeline",
  "  title 化学与临床: 双轴对照",
  "  1968 : BSH 临床",
  "  1987 : BPA 临床",
  "  2010s : 金属催化",
  "  2020 : 日本获批",
  "  2024 : 瘤内缩合 : 试验终止",
  "  2026 : 光自由基偶联 : 单臂 II 期",
  "```",
  "",
  "图 N. 六列并行事件 [E3]。",
].join("\n");
check(
  "assembly numbers figure captions (including literal N) in order of appearance and timeline caps horizontal columns at 6",
  renumberFigureCaptions(
    `${figureSection.replace("图 1.", "图 N.")}\n\n${figureSection.replace("图 1.", "Figure N:")}\n\n图 9 并非图注。`,
  ) === `${figureSection}\n\n${figureSection.replace("图 1.", "Figure 2:")}\n\n图 9 并非图注。` &&
    renumberFigureCaptions("无图的正文。") === "无图的正文。" &&
    figureRuleIssue(extractFigures(crowdedTimeline))?.includes("at most 6") === true &&
    figureRuleIssue(extractFigures(stackedTimeline)) == null,
);
check(
  "writer, prose step and reviewer prompts carry the figure rules",
  WRITING_STYLE.includes("Figures carry structure") &&
    SECTION_PROSE_PROMPT.includes("caption and cites the figure's sources") &&
    buildReviewerPrompt(false).includes("Figures: a Mermaid figure earns its place"),
);
const endingSections = [
  ["六", "血硼窗口决定照射时点。"],
  ["七", "影像只能给出排序。"],
  ["八", "失败多半出在试验设计。"],
].map(([n, lead], index) => ({
  title: `${index + 6}. 节${n}`,
  text: `## ${index + 6}. 节${n}\n\n第一段。\n\n${lead}可操作的推论是把口径统一 [1]。`,
}));
check(
  "an opening shared by the endings of three sections is reported to the reviewer, two are not",
  formatRepeatedEndings(endingSections) === '- "可操作的…" closes 3 sections: 6. 节六, 7. 节七, 8. 节八' &&
    formatRepeatedEndings(endingSections.slice(0, 2)) === "",
);
const availabilityIssue = collectReviewIssues([
  {
    id: "D4",
    description: "D4",
    status: "done" as const,
    stepsSpent: 1,
    output: {
      score: 1,
      issues: [
        {
          obligation: "required",
          impact: "major",
          section: "数据与证据可用性",
          problem: "Says CTIS was searched; the ledger shows no query",
          suggestedAction: "Write: CTIS not queried",
        },
      ],
    },
  },
]).issues;
check(
  "abstract and availability problems go to their regeneration without the reviewer's wording",
  formatRegeneratedSectionIssues(collected.issues, "abstract") === "- Abstract says EMA was not queried" &&
    formatRegeneratedSectionIssues(availabilityIssue, "availability") ===
      "- Says CTIS was searched; the ledger shows no query" &&
    revisionIssues(availabilityIssue).length === 0,
);

console.log("\n=== batch_execute call shapes ===");
// 2026-10-24 writer replay: revision sent {tool, source, id} without an arguments object, twice.
const flattenedBatch = parseLlmArgs(
  batchExecuteParamsSchema,
  nestFlattenedBatchArguments({
    calls: [
      { tool: "get_database_record", source: "ctis", id: "2025-524626-18-00" },
      { tool: "search_library", arguments: { query: "semaglutide" } },
    ],
  }),
);
check(
  "a flattened batch call is nested under arguments; a well-formed call is unchanged",
  flattenedBatch.calls[0]?.arguments["source"] === "ctis" &&
    flattenedBatch.calls[0]?.arguments["tool"] === undefined &&
    flattenedBatch.calls[1]?.arguments["query"] === "semaglutide",
);

console.log("\n=== LLM tool argument types follow the target schema ===");
// 2026-10-19 semaglutide DR: get_database_record({source:"pubchem", id:"56843331"}) failed with
// "expected string, received number" because the sanitizer coerced every digit-only string.
const toolArgs = (raw: string): unknown => sanitizeLlmArgs(JSON.parse(raw));
const pubchemRead = parseLlmArgs(databaseReadSchema, toolArgs('{"source":"pubchem","id":"56843331"}'));
check("digit-only database ID stays a string", pubchemRead.id === "56843331");
const numericIdRead = parseLlmArgs(databaseReadSchema, toolArgs('{"source":"pubchem","id":56843331}'));
check("numeric database ID sent as a JSON number becomes the schema string", numericIdRead.id === "56843331");
const stringTopK = parseLlmArgs(searchLibraryParamsSchema, toolArgs('{"query":"semaglutide","topK":"10"}'));
check("numeric string becomes a number only for a number field", stringTopK.topK === 10);
const yearQuery = parseLlmArgs(searchOnlineParamsSchema, toolArgs('{"queries":["semaglutide","2024"]}'));
check("year-like search query stays a string", yearQuery.queries[1] === "2024");
const evaluatorOutput = parseLlmArgs(evaluatorTodoOutputSchema, { covered: "true", paperCount: "3" });
check(
  "evaluator todo output repairs string boolean and count",
  evaluatorOutput.covered && evaluatorOutput.paperCount === 3,
);
check(
  "coordinator todo output keeps digit-only search queries",
  coordinatorTodoOutputSchema.safeParse(toolArgs('{"subQuestion":"Trials","searchQueries":["2024"]}')).success,
);
let unrepairableError = "";
try {
  parseLlmArgs(searchLibraryParamsSchema, { query: "semaglutide", topK: "ten" });
} catch (err) {
  unrepairableError = err instanceof Error ? err.message : String(err);
}
check("unrepairable scalar keeps the original schema error", unrepairableError.includes("expected number"));

console.log("\n=== Requested sources and code-recorded source activity ===");
// 2026-10-19 semaglutide DR: the question named CTIS, EUCTR, Drugs@FDA, EMA and the EU register.
// None became an obligation; Drugs@FDA was never queried, yet the report claimed it was covered.
const semaglutideQuestion =
  "使用ClinicalTrials.gov，并实际查询新接入的CTIS、旧EUCTR、Drugs@FDA、EMA和欧盟上市登记，必要时使用FDA说明书、FAERS、PubChem、UniProt。";
const semaglutideRequest = detectRequestedDomainEvidence(semaglutideQuestion);
check(
  "explicitly named databases become requested sources, Chinese phrasing included",
  ["ctis", "euctr", "drugsfda", "ema", "eu_union", "pubchem", "uniprot"].every((source) =>
    semaglutideRequest.databases.some((requested) => requested === source),
  ) &&
    semaglutideRequest.fdaLabel &&
    semaglutideRequest.clinicalTrials &&
    semaglutideRequest.faers,
  semaglutideRequest.databases.join(", "),
);
check(
  "unnamed or ambiguous database acronyms are not requests",
  detectRequestedDomainEvidence("How does HPA axis dysregulation change GEO-related stress responses?").databases
    .length === 0 &&
    detectRequestedDomainEvidence("Compare the efficacy and safety of two treatments in randomized trials.").databases
      .length === 0,
);

const activityLog = new SourceActivityLog();
await activityLog.run(
  "ema",
  "search",
  async () => ["hit"],
  (hits) => hits.length === 0,
);
await activityLog.run(
  "ctis",
  "search",
  async () => [],
  (hits) => hits.length === 0,
);
await activityLog
  .run(
    "pubchem",
    "read",
    () => Promise.reject(new Error("expected string")),
    () => false,
  )
  .catch(() => undefined);
const abort = new Error("cancelled");
abort.name = "AbortError";
await activityLog
  .run(
    "uniprot",
    "read",
    () => Promise.reject(abort),
    () => false,
  )
  .catch(() => undefined);
const activityEntries = activityLog.list();
check(
  "activity log counts empty and failed requests, never cancellations",
  activityEntries.find((entry) => entry.source === "ctis")?.emptySearches === 1 &&
    activityEntries.find((entry) => entry.source === "pubchem")?.failedReads === 1 &&
    activityEntries.find((entry) => entry.source === "uniprot")?.reads === 0,
);

const emaSnapshot = databaseRecordSchema.parse({
  source: "ema",
  id: "EMEA/H/C/004174",
  title: "Ozempic",
  url: "https://www.ema.europa.eu/en/medicines/human/EPAR/ozempic",
  sourceUrl: "https://www.ema.europa.eu/en/medicines/human/EPAR/ozempic",
  accessedAt: "2026-10-19T18:01:58Z",
  version: null,
  taxonId: null,
  coverage: "EPAR product page",
  sections: [{ id: "status", title: "Status", text: "Authorised" }],
  raw: {},
});
const emaRecord: DrEvidenceItem = {
  kind: "database_record",
  canonicalId: canonicalDatabaseId(emaSnapshot),
  snapshot: emaSnapshot,
  accessDate: "2026-10-19",
  url: emaSnapshot.url,
};
// A resumed run restores the frozen domain records and the ledger from its stage checkpoint.
const checkpointLog = new SourceActivityLog();
checkpointLog.restore(activityEntries, [{ provider: "pubmed", searches: 3, emptySearches: 0, failedSearches: 1 }]);
const checkpoint = drCheckpointSchema.parse(
  JSON.parse(
    JSON.stringify({
      stage: "research_done",
      libraryId: "lib-test",
      round: 0,
      tasks: [{ subQuestion: "Q1", searchQueries: ["q"] }],
      evaluationDimensions: [{ subQuestion: "Q1", searchQueries: ["q"] }],
      statuses: [{ subQuestion: "Q1", papersIngested: 3, summary: "s" }],
      unresolvedClaims: [],
      domainEvidence: [emaRecord],
      sourceActivity: checkpointLog.list(),
      paperSearches: checkpointLog.listPaperSearches(),
    }),
  ),
);
const baseCheckpoint = {
  libraryId: "lib-test",
  round: 0,
  tasks: [
    { subQuestion: "Q1", searchQueries: ["q"] },
    { subQuestion: "Q2", searchQueries: ["q2"] },
  ],
  evaluationDimensions: [{ subQuestion: "Q1", searchQueries: ["q"] }],
  statuses: [],
  unresolvedClaims: [],
  domainEvidence: [],
  sourceActivity: [],
  paperSearches: [],
};
const inProgress = drCheckpointSchema.parse({
  ...baseCheckpoint,
  stage: "research_in_progress",
  coordinatorHandoff: "",
  roundStatuses: [{ taskIndex: 1, status: { subQuestion: "Q2", papersIngested: 2, summary: "s" } }],
});
const writing = drCheckpointSchema.parse({
  ...baseCheckpoint,
  stage: "writing",
  evaluation: { sufficient: true, coverage: {}, gaps: [], conflicts: [], overallAssessment: "ok" },
  outline: validOutline.success ? validOutline.data : { sections: [] },
  sections: [{ title: "1. Intro", text: "## 1. Intro\n\nBody [ctx-aaaaaaaaaaaa].", role: "introduction" }],
  paperEvidence: [chunkOf("A", "ctx-aaaaaaaaaaaa")],
});
check(
  "mid-round and writing checkpoints carry the partial round and the drafted sections with their cited chunks",
  inProgress.stage === "research_in_progress" &&
    inProgress.roundStatuses[0]?.taskIndex === 1 &&
    writing.stage === "writing" &&
    writing.sections.length === 1 &&
    writing.paperEvidence[0]?.objectId === "ctx-aaaaaaaaaaaa",
);
const resumedStore = new DomainEvidenceStore();
const restoredCounts = resumedStore.restoreReportReferences(checkpoint.domainEvidence);
resumedStore.activity.restore(checkpoint.sourceActivity, checkpoint.paperSearches);
check(
  "a stage checkpoint survives JSON persistence and restores records and the ledger",
  restoredCounts.databaseRecords === 1 &&
    resumedStore.get(emaRecord.canonicalId) != null &&
    resumedStore.activity.list().length === activityEntries.length &&
    resumedStore.activity.listPaperSearches()[0]?.failedSearches === 1,
);

const ledger = formatSourceActivity(
  semaglutideQuestion,
  activityEntries,
  new Map([[emaRecord.canonicalId, emaRecord]]),
  `EMA lists Ozempic as authorised [${emaRecord.canonicalId}].`,
);
check(
  "ledger states which requested source was never queried and which records are cited",
  /Drugs@FDA \[drugsfda\]: explicitly requested, not queried in this run/u.test(ledger) &&
    /European Medicines Agency \[ema\]: explicitly requested, 1 search \(0 empty, 0 failed\).*1 cited/u.test(ledger) &&
    /CTIS\) \[ctis\]: explicitly requested, 1 search \(1 empty, 0 failed\)/u.test(ledger) &&
    !ledger.includes("; ") &&
    !ledger.includes("—"),
  ledger.split("\n").slice(0, 3).join(" | "),
);
check(
  "final abstract receives the ledger as authority over pre-revision review",
  buildAbstractUserPrompt("Q", "Body.", "(None.)", "Reviewer: EMA not obtained.", ledger).includes(
    "It supersedes reviewer findings",
  ),
);

check(
  "literature-only run gets no source-activity section",
  formatSourceActivity("Explain a qualitative mechanism.", [], new Map(), "").length === 0,
);

const rejectedLog = new SourceActivityLog();
try {
  await rejectedLog.run(
    "pmda",
    "search",
    async () => {
      throw new BadRequestError("PMDA requires an official product page URL");
    },
    () => false,
  );
} catch {
  // expected
}
check(
  "a request the provider rejects before contacting the source is not recorded as a failed search",
  rejectedLog.list().find((entry) => entry.source === "pmda")?.searches === 0 &&
    rejectedLog.list().find((entry) => entry.source === "pmda")?.failedSearches === 0,
);
const paperLog = new SourceActivityLog();
paperLog.recordPaperSearch("pubmed", { results: 12 });
paperLog.recordPaperSearch("pubmed", { results: 0 });
paperLog.recordPaperSearch("semantic_scholar", { error: "HTTP 403 Forbidden" });
const paperLedger = formatSourceActivity(
  "Explain a qualitative mechanism.",
  [],
  new Map(),
  "",
  paperLog.listPaperSearches(),
);
check(
  "literature providers are recorded per live search, with failures and their last error",
  paperLedger.includes("PubMed [literature search]: 2 searches (1 empty, 0 failed)") &&
    paperLedger.includes(
      "Semantic Scholar [literature search]: 1 search (0 empty, 1 failed), last error: HTTP 403 Forbidden",
    ) &&
    !paperLedger.includes("; ") &&
    paperLog.list().length === 0,
);

const trialStore = new DomainEvidenceStore({ searchTrials: async () => [] });
await trialStore.searchTrials({ intervention: "semaglutide" });
await trialStore.searchTrials({ intervention: "semaglutide" });
const trialActivity = trialStore.activity.list().find((entry) => entry.source === "clinicaltrials_gov");
check(
  "store records one live trial search; the run-cache hit is not counted again",
  trialActivity?.searches === 1 && trialActivity.emptySearches === 1,
);

console.log("\n=== Native parallel tool calls ===");
// 2026-10-19 semaglutide DR: one researcher response held nine search_online calls; the loop ran
// them one after another for about 9 minutes although batch_execute already ran such calls together.
const toolCall = (name: string, id: string): ToolCall => ({ id, name, arguments: "{}" });
const scheduled = scheduleToolCalls(
  [
    toolCall("manage_todo", "t1"),
    toolCall("search_online", "s1"),
    toolCall("search_online", "s2"),
    toolCall("ingest_papers", "i1"),
    toolCall("search_library", "l1"),
    toolCall("read_paper", "r1"),
  ],
  [],
);
check(
  "read-only calls group together; state-changing calls stay ordered barriers",
  JSON.stringify(scheduled.map((group) => group.map((call) => call.id))) ===
    JSON.stringify([["t1"], ["s1", "s2"], ["i1"], ["l1", "r1"]]),
);
check(
  "a terminal tool never joins a concurrent group",
  scheduleToolCalls([toolCall("search_library", "a"), toolCall("search_library", "b")], ["search_library"]).length ===
    2,
);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const delays: Record<string, number> = { a: 120, b: 20, c: 60 };
const groupStart = Date.now();
const groupResults = await runToolCallGroup(
  ["a", "b", "c"].map((id) => toolCall("search_online", id)),
  async (call) => {
    await sleep(delays[call.id] ?? 0);
    return call.id.toUpperCase();
  },
);
const groupElapsed = Date.now() - groupStart;
check(
  "a read-only group runs concurrently and returns outcomes in call order",
  groupElapsed < 190 && groupResults.map((entry) => entry.outcome).join("") === "ABC",
  `${groupElapsed}ms`,
);
check(
  "each call keeps its own duration",
  (groupResults[1]?.durationMs ?? 999) < 80 && (groupResults[0]?.durationMs ?? 0) >= 100,
);
let slowCallFinished = false;
let groupError = "";
try {
  await runToolCallGroup([toolCall("search_online", "x"), toolCall("search_online", "y")], async (call) => {
    if (call.id === "x") {
      const cancelled = new Error("cancelled");
      cancelled.name = "AbortError";
      throw cancelled;
    }
    await sleep(40);
    slowCallFinished = true;
    return call.id;
  });
} catch (err) {
  groupError = err instanceof Error ? err.name : String(err);
}
check("a cancellation is rethrown after the whole group settles", groupError === "AbortError" && slowCallFinished);

console.log("\n=== Discourse sentenceFunctions tool wiring (S4 DR + Follow-up) ===");
const toolsWithDiscourse = resolveTools(WRITER_TOOLS, true);
const toolsWithoutDiscourse = resolveTools(WRITER_TOOLS, false);
const searchPropsWith = (
  toolsWithDiscourse.find((tool) => tool.name === "search_library")?.parameters as {
    properties?: Record<string, unknown>;
  }
)?.properties;
const searchPropsWithout = (
  toolsWithoutDiscourse.find((tool) => tool.name === "search_library")?.parameters as {
    properties?: Record<string, unknown>;
  }
)?.properties;
check(
  "resolveTools exposes sentenceFunctions on search_library only when a discourse model is installed",
  searchPropsWith != null &&
    "sentenceFunctions" in searchPropsWith &&
    searchPropsWithout != null &&
    !("sentenceFunctions" in searchPropsWithout),
);
check(
  "searchLibraryParamsSchema accepts only E3-passing sentenceFunctions (LIMITATION, GAP) and rejects FUTURE, RESULT, or empty lists",
  searchLibraryParamsSchema.safeParse({ query: "caveats", sentenceFunctions: ["LIMITATION", "GAP"] }).success &&
    !searchLibraryParamsSchema.safeParse({ query: "caveats", sentenceFunctions: ["FUTURE"] }).success &&
    !searchLibraryParamsSchema.safeParse({ query: "caveats", sentenceFunctions: ["RESULT"] }).success &&
    !searchLibraryParamsSchema.safeParse({ query: "caveats", sentenceFunctions: [] }).success,
);
const labelledChunk: RetrieveResult = {
  objectId: "ctx-lim001",
  paperId: "work-lim001",
  chunkIndex: 12,
  content: "Our study lacks theoretical guarantees for compression loss.",
  score: 0.88,
  paperTitle: "KVzip",
  authors: ["Kim"],
  journal: "arXiv",
  year: 2025,
  doi: null,
  pmid: null,
  impactFactor: null,
  quartile: null,
  chunkType: "text",
  pageNumber: 9,
  sentenceFunctions: ["LIMITATION"],
  fullTextAvailable: true,
  fulltextSource: "pdf_ocr",
};
const shownDiscourse = new Set<string>();
const firstBlock = formatEvidenceBlocks([labelledChunk], undefined, shownDiscourse);
const repeatBlock = formatEvidenceBlocks([labelledChunk], undefined, shownDiscourse);
check(
  "formatEvidenceBlocks attributes sentenceFunctions to the local classifier on both first and repeated views",
  firstBlock.includes("Sentence functions labelled by the local classifier: LIMITATION") &&
    repeatBlock.includes("shown above, full text unchanged | classifier sentence functions: LIMITATION"),
);

console.log(`\n${failed === 0 ? "✅" : "❌"} ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
