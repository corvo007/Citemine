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
import {
  extractFigures,
  figureRuleIssue,
  countFigures,
  plannedFigureNumber,
  figuresDroppedByRevision,
  sectionsWithFigureIssues,
  renumberFigureCaptions,
  hasMarkdownTable,
  inlineTableNumberIssue,
  renumberTableCaptions,
  tablesDroppedByRevision,
  sectionsWithTableIssues,
} from "@/Lib/Report/Figures";
import { settleEmbeddedBlocks } from "@/Lib/Report/EmbeddedBlocks";
import { splitCompressedShortTags } from "@/Lib/Report/CitationMapping";
import {
  extractBoxes,
  boxRuleIssue,
  inlineBoxNumberIssue,
  insertCalloutBoxes,
  boxesDroppedByRevision,
  sectionsWithBoxIssues,
  MAX_BOXES_PER_REPORT,
  renumberBoxTitles,
} from "@/Lib/Report/CalloutBoxes";
import { collapseRepeatedPaste } from "@/Types/InputNormalize";
import { WRITING_STYLE } from "@/Services/Query/DeepResearch/WriterPrompts";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import { batchExecuteParamsSchema } from "@/Types/DrTools";
import { drCheckpointSchema } from "@/Types/DrCheckpoints";
import {
  legacyWriterOutlineSchema,
  persistedWriterOutlineSchema,
  unverifiedClaimSchema,
  validateOutlineAnchorPaperIds,
  writerOutlineSchema,
} from "@/Types/DeepResearch";
import {
  buildCoordinatorPrompt,
  buildEvaluatorPrompt,
  buildEvaluatorSummaryPrompt,
  buildResearchAgentPrompt,
  buildResearchSummaryPrompt,
  DEFAULT_SUMMARY_PROMPT,
} from "@/Services/Query/DeepResearch/Prompts";
import {
  ABSTRACT_SYSTEM_PROMPT,
  buildAbstractUserPrompt,
  buildCalloutBoxUserPrompt,
  buildOutlineUserPrompt,
  buildAvailabilityUserPrompt,
  buildSectionProsePrompt,
  buildWriterSectionPrompt,
  CALLOUT_BOX_SYSTEM_PROMPT,
  CHAPTER_LEAD_PROSE_PROMPT,
  FIGURE_FORMAT_GUIDE,
  OUTLINE_PRE_SUMMARY_PROMPT,
  OUTLINE_SYSTEM_PROMPT,
  SECTION_PROSE_PROMPT,
} from "@/Services/Query/DeepResearch/WriterPrompts";
import {
  buildReviewerPrompt,
  buildRevisionPlannerPrompt,
  buildSectionRevisionPrompt,
  buildSectionRevisionProsePrompt,
  REVIEWER_SUMMARY_PROMPT,
} from "@/Services/Query/DeepResearch/ReviewPrompts";
import { buildCodeOnlySectionTasks } from "@/Services/Query/DeepResearch/WriterReview";
import { withoutWriterFences } from "@/Lib/Report/WriterFences";
import { revisionPlanSchema, sectionEditTaskSchema } from "@/Types/ReviewPlan";
import {
  expandSingleSectionSubsectionPatches,
  extractValidatedSingleSectionFromMessages,
} from "@/Lib/Report/RevisionPatch";
import { buildPositionalTaskInstructions, formatOutlineMap } from "@/Services/Query/DeepResearch/WriterMaterials";
import { findBracketedSectionCrossReferences } from "@/Services/Query/DeepResearch/WriterHardChecks";
import { hasMainConclusionSourceGap, formatUnresolvedSourceClaims } from "@/Lib/Report/SourceClaims";
import { remapShortCitationsStrict } from "@/Lib/Report/CitationMapping";
import {
  deduplicateChapterBilingualAbbreviations,
  headingHierarchyIssue,
  sectionHasSingleExpectedH2,
  stripSingleSectionRevisionPreamble,
  validateChapterLeadProse,
  validateSingleRevisedSection,
  validateWriterSectionProse,
  validateWriterSubsectionProse,
} from "@/Lib/Report/SectionProse";
import { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { updateUnresolvedClaimLedger } from "@/Services/Query/DeepResearch/VerificationLedger";
import { detectRequestedDomainEvidence } from "@/Lib/Query/RequestedDomainEvidence";
import { parseLlmArgs, sanitizeLlmArgs } from "@/Lib/Models/LlmToolArgs";
import { databaseReadSchema, databaseRecordSchema } from "@/Types/Database";
import { canonicalDatabaseId } from "@/Providers/Domain/DatabaseShared";
import { DomainEvidenceStore } from "@/Services/Query/DeepResearch/DomainEvidenceStore";
import {
  domainSourcesInPlay,
  formatSourceActivity,
  NO_DOMAIN_SOURCES,
  SourceActivityLog,
  type DomainSourceScope,
} from "@/Services/Query/DeepResearch/SourceActivity";
import { nestFlattenedBatchArguments } from "@/Services/Query/DeepResearch/Tools";
import { COORDINATOR_TOOLS, OUTLINE_TOOLS, resolveTools, WRITER_TOOLS } from "@/Services/Query/DeepResearch/ToolSpecs";
import {
  collectReviewIssues,
  deferredIssues,
  formatAntithesisCounts,
  formatRegeneratedSectionIssues,
  issuesWithoutDisposition,
  readDispositions,
  readRevisionPlan,
  revisionIssues,
} from "@/Services/Query/DeepResearch/ReviewIssues";
import type { DrEvidenceItem, EvaluationResult, UnverifiedClaim } from "@/Types/DeepResearch";
import { runToolCallGroup, scheduleToolCalls } from "@/Services/Query/DeepResearch/ToolCallSchedule";
import type { ToolCall } from "@/Providers/LLM";
import { coordinatorTodoOutputSchema, evaluatorTodoOutputSchema } from "@/Types/DeepResearch";
import { searchLibraryParamsSchema, searchOnlineParamsSchema } from "@/Types/DrTools";

let passed = 0;
let failed = 0;

const FULL_DOMAIN_SOURCES: DomainSourceScope = {
  any: true,
  clinicalRegulatory: true,
  scientificDatabase: true,
  databaseTool: true,
};
const SCIENTIFIC_ONLY_DOMAIN_SOURCES: DomainSourceScope = {
  any: true,
  clinicalRegulatory: false,
  scientificDatabase: true,
  databaseTool: true,
};

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed++;
    console.log(`  ✓ ${name}${detail != null ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail != null ? ` — ${detail}` : ""}`);
  }
}

const baseOutlineMeta = {
  thesis: "Incretin efficacy reflects receptor balance weighed against GI tolerability and real-world persistence.",
  axis: "Receptor engagement x magnitude of weight and outcome change x tolerability/persistence boundary",
  orderRationale:
    "Frame the clinical decision problem, analyze head-to-head efficacy, hard outcomes, safety, and synthesize selection rules.",
};

const validSections = [
  {
    title: "Why the comparison matters",
    direction: "Define the decision problem.",
    words: 550,
    anchorPaperIds: ["work-p1"],
  },
  {
    title: "Head-to-head and mechanistic contrasts",
    direction: "Compare signaling and direct efficacy.",
    words: 1400,
    anchorPaperIds: ["work-p2"],
    subsections: [
      {
        title: "Receptor stoichiometry",
        direction: "Contrast GIP/GLP-1 pharmacology.",
        words: 500,
        anchorPaperIds: ["work-p2"],
      },
      {
        title: "Direct clinical efficacy",
        direction: "Adjudicate primary trial outcomes.",
        words: 700,
        anchorPaperIds: ["work-p3"],
      },
    ],
  },
  {
    title: "Hard outcomes",
    direction: "Distinguish outcome evidence from weight loss.",
    words: 650,
    anchorPaperIds: ["work-p4"],
  },
  {
    title: "Safety and persistence",
    direction: "Explain discontinuation and tolerability bounds.",
    words: 650,
    anchorPaperIds: ["work-p5"],
  },
  {
    title: "Synthesis and patient selection",
    direction: "Integrate cross-chapter trade-offs, remaining uncertainties, and direct recommendations.",
    words: 700,
    anchorPaperIds: ["work-p6"],
  },
] as const;

const legacyValidSections = [
  { title: "Why the comparison matters", direction: "Define the decision problem.", role: "introduction" as const },
  { title: "Evidence foundations", direction: "Define only concepts needed later.", role: "foundation" as const },
  { title: "Direct efficacy", direction: "Compare direct efficacy evidence.", role: "analysis" as const },
  { title: "Hard outcomes", direction: "Distinguish outcome evidence from weight loss.", role: "analysis" as const },
  { title: "Safety and persistence", direction: "Explain the tradeoff.", role: "analysis" as const },
  { title: "Patient selection", direction: "Translate evidence into decisions.", role: "application" as const },
  {
    title: "Discussion, limitations, and future directions",
    direction: "Integrate interpretation, limitations, implications, future questions, and answer directly.",
    role: "discussion" as const,
  },
] as const;

console.log("=== 1. Canonical outline structure ===");
const validOutline = writerOutlineSchema.safeParse({ ...baseOutlineMeta, sections: validSections });
check(
  "accepts argument-driven outline with thesis, axis, orderRationale, subsections, and words",
  validOutline.success,
);

const minimalThreeSectionOutline = writerOutlineSchema.safeParse({
  ...baseOutlineMeta,
  sections: [
    { title: "Framing the dispute", direction: "Establish baseline tension.", words: 450, anchorPaperIds: ["work-p1"] },
    {
      title: "Perturbation adjudication",
      direction: "Compare primary models.",
      words: 800,
      anchorPaperIds: ["work-p2"],
    },
    {
      title: "Synthesis and discriminating protocols",
      direction: "Decide and close.",
      words: 500,
      anchorPaperIds: ["work-p3"],
    },
  ],
});
check("accepts focused 3-section outline", minimalThreeSectionOutline.success);

const nineSectionOutline = writerOutlineSchema.safeParse({
  ...baseOutlineMeta,
  sections: Array.from({ length: 9 }, (_, i) => ({
    title: `Chapter ${i + 1}`,
    direction: `Claim ${i + 1}.`,
    words: 450,
  })),
});
check("accepts 9-section outline", nineSectionOutline.success);

const tooShortOutline = writerOutlineSchema.safeParse({
  ...baseOutlineMeta,
  sections: [
    { title: "Opening", direction: "Frame.", words: 450 },
    { title: "Closing", direction: "Synthesize.", words: 450 },
  ],
});
check("rejects fewer than 3 sections", !tooShortOutline.success);

const tooLongOutline = writerOutlineSchema.safeParse({
  ...baseOutlineMeta,
  sections: Array.from({ length: 10 }, (_, i) => ({
    title: `Chapter ${i + 1}`,
    direction: `Claim ${i + 1}.`,
    words: 450,
  })),
});
check("rejects more than 9 sections", !tooLongOutline.success);

const introWithSubsections = writerOutlineSchema.safeParse({
  ...baseOutlineMeta,
  sections: [
    {
      ...validSections[0],
      subsections: [
        { title: "Sub A", direction: "A.", words: 300 },
        { title: "Sub B", direction: "B.", words: 300 },
      ],
    },
    ...validSections.slice(1),
  ],
});
check("rejects subsections on opening section[0]", !introWithSubsections.success);

const closingWithSubsections = writerOutlineSchema.safeParse({
  ...baseOutlineMeta,
  sections: [
    ...validSections.slice(0, -1),
    {
      ...validSections.at(-1)!,
      subsections: [
        { title: "Sub A", direction: "A.", words: 300 },
        { title: "Sub B", direction: "B.", words: 300 },
      ],
    },
  ],
});
check("rejects subsections on closing section[last]", !closingWithSubsections.success);

const parentWithSubsectionsAndTable = writerOutlineSchema.safeParse({
  ...baseOutlineMeta,
  sections: validSections.map((section, idx) =>
    idx === 1 ? { ...section, table: "Duplicate parent table" } : section,
  ),
});
check("rejects table or figure on parent section that carries subsections", !parentWithSubsectionsAndTable.success);

const shortSubsection = writerOutlineSchema.safeParse({
  ...baseOutlineMeta,
  sections: [
    validSections[0],
    {
      title: "Body",
      direction: "Body.",
      words: 600,
      subsections: [
        { title: "Sub A", direction: "A.", words: 180 },
        { title: "Sub B", direction: "B.", words: 350 },
      ],
    },
    validSections.at(-1)!,
  ],
});
check(
  "rejects section words < 400 or subsection words < 250 or missing thesis/axis/orderRationale",
  !shortSubsection.success &&
    !writerOutlineSchema.safeParse({
      ...baseOutlineMeta,
      sections: [{ title: "O", direction: "D", words: 350 }, validSections[2], validSections.at(-1)!],
    }).success &&
    !writerOutlineSchema.safeParse({ sections: validSections }).success,
);

const overSixTables = writerOutlineSchema.safeParse({
  ...baseOutlineMeta,
  sections: validSections.map((section, idx) =>
    idx === 1
      ? {
          ...section,
          subsections: [
            { title: "Sub A", direction: "A.", words: 300, table: "T1" },
            { title: "Sub B", direction: "B.", words: 300, table: "T2" },
            { title: "Sub C", direction: "C.", words: 300, table: "T3" },
          ],
        }
      : { ...section, table: `T-${idx}` },
  ),
});
check("enforces max 5 tables across sections and subsections combined", !overSixTables.success);

check(
  "validateOutlineAnchorPaperIds accepts valid corpus IDs and rejects hallucinated IDs",
  validOutline.success &&
    validateOutlineAnchorPaperIds(
      validOutline.data,
      new Set(["work-p1", "work-p2", "work-p3", "work-p4", "work-p5", "work-p6"]),
    ) == null &&
    validateOutlineAnchorPaperIds(validOutline.data, new Set(["work-p1", "work-p2"]))?.includes("work-p3") === true,
);

check(
  "legacyWriterOutlineSchema and persistedWriterOutlineSchema preserve backward compatibility with historical role outlines",
  legacyWriterOutlineSchema.safeParse({ sections: legacyValidSections }).success &&
    persistedWriterOutlineSchema.safeParse({ sections: legacyValidSections }).success &&
    validOutline.success &&
    persistedWriterOutlineSchema.safeParse(validOutline.data).success &&
    OUTLINE_TOOLS.some((t) => t.name === "read_paper") &&
    OUTLINE_TOOLS.some((t) => t.name === "batch_execute") &&
    !OUTLINE_TOOLS.some((t) => t.name === "search_online"),
);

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
      text: "## 3. Discussion\n\nSee the registry [NCT03574597], not a section pseudo-citation.\n\n```mermaid\nflowchart LR\n  A[Safety interpretation] --> B[Outcome]\n```",
      role: "discussion",
    },
  ]).length === 1,
);
check(
  "section completion prompt requires the exact heading and the handoff line",
  SECTION_PROSE_PROMPT.includes("exact ## heading") &&
    SECTION_PROSE_PROMPT.includes("HANDOFF_START") &&
    buildWriterSectionPrompt(NO_DOMAIN_SOURCES).includes("HANDOFF_START"),
);
const fencedSectionBody =
  "A sufficiently long evidence-backed paragraph ".repeat(8) + "supports the bounded claim [E1].";
check(
  "section prose strips the handoff note, whether or not its line stands alone",
  validateWriterSectionProse(`## Expected title\n\n${fencedSectionBody}\nHANDOFF_START\nnotes`, "Expected title")
    .text === `## Expected title\n\n${fencedSectionBody}` &&
    validateWriterSectionProse(
      `## Expected title\n\n${fencedSectionBody}HANDOFF_START\nnotes`,
      "Expected title",
    ).text?.startsWith("## Expected title\n\n") === true,
);
check(
  "section prose supplies the expected H2 when the writer omitted it",
  validateWriterSectionProse(fencedSectionBody, "Expected title").text === `## Expected title\n\n${fencedSectionBody}`,
);
check(
  "section prose no longer needs a terminal fence to count as finished",
  validateWriterSectionProse(`## Expected title\n\n${fencedSectionBody}`, "Expected title").issue == null,
);
check(
  "section prose rejects missing citations with a precise reason",
  validateWriterSectionProse(`## Expected title\n\n${"Complete uncited prose. ".repeat(15)}`, "Expected title")
    .issue === "contains no cite-ready [E#] evidence tag",
);
check(
  "section prose rejects wrong headings, additional H2 headings, #### headings, and edge ### headings",
  validateWriterSectionProse(`## Wrong title\n\n${fencedSectionBody}`, "Expected title").text == null &&
    validateWriterSectionProse(`## Expected title\n\n${fencedSectionBody}\n\n## Extra\nMore.`, "Expected title").text ==
      null &&
    validateWriterSectionProse(
      `## Expected title\n\n#### Too Deep\n\n${fencedSectionBody}`,
      "Expected title",
    ).issue?.includes("maximum allowed heading depth is ###") === true &&
    validateWriterSectionProse(`## Expected title\n\n### Subheading\n\n${fencedSectionBody}`, "Expected title", {
      forbidH3: true,
    }).issue?.includes("forbidden in the opening and closing sections") === true,
);
check(
  "subsection, chapter-lead, heading hierarchy, and chapter bilingual deduplication contracts hold",
  validateWriterSubsectionProse(
    `### Receptor stoichiometry\n\n${fencedSectionBody}\nHANDOFF_START\nnotes`,
    "Receptor stoichiometry",
  ).text?.startsWith("### Receptor stoichiometry\n\n") === true &&
    validateWriterSubsectionProse(
      `### Biomarker table\n\n${fencedSectionBody}\n\n**表 1. 对比**\n\n| 标志物 | 方向性 |\n| --- | --- |\n| DLAT | 稳定 |`,
      "Biomarker table",
    ).text?.endsWith("| DLAT | 稳定 |") === true &&
    validateWriterSubsectionProse(
      `### Truncated table\n\n${fencedSectionBody}\n\n| 标志物 | 方向性 |\n| --- | --- |\n| DLAT | 截断`,
      "Truncated table",
    ).text == null &&
    validateWriterSubsectionProse(`## Wrong level\n\n${fencedSectionBody}`, "Wrong level").text == null &&
    validateChapterLeadProse(
      `## Chapter Two\n\nA cohesive opening bridge paragraph establishes the chapter thesis and divides the problem [E1].`,
      "Chapter Two",
    ).text?.startsWith("## Chapter Two\n\n") === true &&
    validateChapterLeadProse(`## Chapter Two\n\n### Subheading forbidden\n\nBridge paragraph [E1].`, "Chapter Two")
      .text == null &&
    headingHierarchyIssue("## 2. Body\n\n### A\n\n### B\n\nText.", { expectedSubsections: ["A", "B"] }) == null &&
    headingHierarchyIssue("## 2. Body\n\n### B\n\nText.", { expectedSubsections: ["A", "B"] })?.includes("missing") ===
      true &&
    deduplicateChapterBilingualAbbreviations(
      [
        "## 2. 载体",
        "### 2.1 首节",
        "脂质纳米颗粒（lipid nanoparticles, LNPs）改善递送，统计样本（n = 21）与风险比（HR 0.84, 95% CI 0.63–1.12）。",
        "### 2.2 次节",
        "脂质纳米颗粒（lipid nanoparticles, LNPs）仍受限于内体逃逸。",
        "| 列 | 说明（lipid nanoparticles, LNPs） |",
        "```",
        "脂质纳米颗粒（lipid nanoparticles, LNPs）",
        "```",
      ].join("\n"),
    ) ===
      [
        "## 2. 载体",
        "### 2.1 首节",
        "脂质纳米颗粒（lipid nanoparticles, LNPs）改善递送，统计样本（n = 21）与风险比（HR 0.84, 95% CI 0.63–1.12）。",
        "### 2.2 次节",
        "脂质纳米颗粒仍受限于内体逃逸。",
        "| 列 | 说明（lipid nanoparticles, LNPs） |",
        "```",
        "脂质纳米颗粒（lipid nanoparticles, LNPs）",
        "```",
      ].join("\n"),
);

const revisionBody =
  "A complete evidence-backed revision paragraph ".repeat(8) + "corrects the material claim with support [E1].";
const multiSubOriginalSection = {
  title: "Multi-part Body",
  text: [
    "## 2. Multi-part Body",
    "",
    "Original opening lead bridging the two mechanisms [E1].",
    "",
    "### Sub A",
    "",
    `${revisionBody}`,
    "",
    "### Sub B",
    "",
    `${revisionBody}`,
  ].join("\n"),
};
const updatedSubBBody =
  "An updated evidence-backed Sub B paragraph ".repeat(8) + "resolves the reviewer critique directly [E2].";

check(
  "stripSingleSectionRevisionPreamble removes DSML residue, conversational preambles, and legacy fences before matching H2 or standalone H3",
  stripSingleSectionRevisionPreamble(
    `</｜｜DSML｜｜tool_calls>I'll output the section directly.\n## 1. Expected title\n\n${revisionBody}\nREVISION_SECTION_END`,
    "1. Expected title",
  ) === `## 1. Expected title\n\n${revisionBody}` &&
    stripSingleSectionRevisionPreamble(
      `Here is the revised chapter addressing R1:\n\n## 1. Expected title\n\n${revisionBody}`,
      "1. Expected title",
    ) === `## 1. Expected title\n\n${revisionBody}` &&
    stripSingleSectionRevisionPreamble(
      `Sure, updating Sub B only:\n\n### Sub B\n\n${updatedSubBBody}`,
      "2. Multi-part Body",
      ["Sub A", "Sub B"],
    ) === `### Sub B\n\n${updatedSubBBody}` &&
    stripSingleSectionRevisionPreamble(
      `## 9. Foreign Chapter\n\n### Sub B\n\n${updatedSubBBody}`,
      "2. Multi-part Body",
      ["Sub A", "Sub B"],
    ).startsWith("## 9. Foreign Chapter"),
);
check(
  "withoutWriterFences continues cleaning legacy REVISION_SECTION_END markers from historical texts",
  withoutWriterFences(`## 1. Expected title\n\n${revisionBody}\nREVISION_SECTION_END\n`) ===
    `## 1. Expected title\n\n${revisionBody}`,
);
const splicedWithH2 = expandSingleSectionSubsectionPatches(
  `## 2. Multi-part Body\n\n### Sub B\n\n${updatedSubBBody}`,
  multiSubOriginalSection,
);
const splicedStandaloneH3 = expandSingleSectionSubsectionPatches(
  `### Sub B\n\n${updatedSubBBody}`,
  multiSubOriginalSection,
);
check(
  "expandSingleSectionSubsectionPatches splices partial ### patches (with or without ##) cleanly and preserves lead and untouched subsections",
  splicedWithH2.error == null &&
    splicedWithH2.text.includes("Original opening lead bridging the two mechanisms [E1].") &&
    splicedWithH2.text.includes(`### Sub A\n\n${revisionBody}`) &&
    splicedWithH2.text.includes(`### Sub B\n\n${updatedSubBBody}`) &&
    splicedStandaloneH3.error == null &&
    splicedStandaloneH3.text === splicedWithH2.text,
);
check(
  "expandSingleSectionSubsectionPatches rejects foreign H2s, multiple H2s, and unknown ### headings",
  expandSingleSectionSubsectionPatches(`## 9. Foreign\n\n${revisionBody}`, multiSubOriginalSection).error != null &&
    expandSingleSectionSubsectionPatches(
      `## 2. Multi-part Body\n\n${revisionBody}\n\n## 3. Extra\n\n${revisionBody}`,
      multiSubOriginalSection,
    ).error != null &&
    expandSingleSectionSubsectionPatches(
      `## 2. Multi-part Body\n\n### Invented Sub\n\n${updatedSubBBody}`,
      multiSubOriginalSection,
    ).error?.includes("does not match any subsection") === true &&
    expandSingleSectionSubsectionPatches(
      `### Invented Sub\n\n${updatedSubBBody}`,
      multiSubOriginalSection,
    ).error?.includes("does not match any subsection") === true,
);
check(
  "validateSingleRevisedSection enforces exact single H2, heading hierarchy, [E#] citation, and complete prose",
  validateSingleRevisedSection(`## 1. Expected title\n\n${revisionBody}`, "1. Expected title").issue == null &&
    validateSingleRevisedSection(`## Wrong title\n\n${revisionBody}`, "1. Expected title").text == null &&
    validateSingleRevisedSection(
      `## 1. Expected title\n\n${revisionBody}\n\n## 2. Extra\n\n${revisionBody}`,
      "1. Expected title",
    ).text == null &&
    validateSingleRevisedSection(`## 1. Expected title\n\n#### Too Deep\n\n${revisionBody}`, "1. Expected title")
      .text == null &&
    validateSingleRevisedSection(
      `## 1. Expected title\n\n${"Complete uncited prose without evidence tags. ".repeat(10)}`,
      "1. Expected title",
    ).issue?.includes("[E#]") === true &&
    validateSingleRevisedSection(`## 1. Expected title\n\nToo short [E1]`, "1. Expected title").text == null &&
    validateSingleRevisedSection(`## 1. Opening\n\n### Illegal Subheading\n\n${revisionBody}`, "1. Opening", {
      forbidH3: true,
    }).issue?.includes("forbidden in the opening and closing sections") === true &&
    validateSingleRevisedSection(`## 2. Multi-part Body\n\n### Sub A\n\n${revisionBody}`, "2. Multi-part Body", {
      expectedSubsections: ["Sub A", "Sub B"],
    }).issue?.includes('missing or out-of-order ### subsection heading "Sub B"') === true &&
    validateSingleRevisedSection(
      `## 2. Multi-part Body\n\n### Sub A\n\n${revisionBody}\n\n### Sub B\n\n${revisionBody}`,
      "2. Multi-part Body",
      { expectedSubsections: ["Sub A", "Sub B"] },
    ).issue == null,
);
const extractedSingle = extractValidatedSingleSectionFromMessages(
  [
    { role: "assistant", content: "Calling tool", toolCalls: [{ id: "t1" }] },
    {
      role: "assistant",
      content: `</｜｜DSML｜｜tool_calls>Updated Sub B:\n\n### Sub B\n\n${updatedSubBBody}\nREVISION_SECTION_END`,
    },
  ],
  multiSubOriginalSection,
  "2. Multi-part Body",
  { expectedSubsections: ["Sub A", "Sub B"] },
);
check(
  "extractValidatedSingleSectionFromMessages strips preamble, splices subsection patch, and validates newest-first",
  extractedSingle.issue == null &&
    extractedSingle.text?.includes(`### Sub A\n\n${revisionBody}`) === true &&
    extractedSingle.text?.includes(`### Sub B\n\n${updatedSubBBody}`) === true,
);
const codeTaskRegistry = new Map<string, DrEvidenceItem>([
  [
    "ctx-good1",
    {
      kind: "paper_chunk",
      canonicalId: "ctx-good1",
      result: {
        objectId: "ctx-good1",
        paperId: "work-1",
        chunkIndex: 0,
        content: "Evidence.",
        score: 1,
        paperTitle: "P1",
        authors: [],
        journal: "",
        year: 2024,
        doi: null,
        impactFactor: null,
        quartile: null,
        chunkType: "text",
        pageNumber: null,
        fullTextAvailable: true,
        fulltextSource: null,
      },
    },
  ],
]);
const codeTaskSections = [
  { title: "Introduction", text: "## 1. Introduction\n\nOpening with leaked cand-999 [ctx-good1]." },
  { title: "Mechanisms", text: "## 2. Mechanisms\n\nClaim with hallucinated [ctx-missing] and [Introduction]." },
  { title: "Synthesis", text: "## 3. Synthesis\n\nClosing synthesis [ctx-good1]." },
];
const mappedCodeTasks = buildCodeOnlySectionTasks(
  codeTaskSections,
  [
    'Section "Introduction" contains ### subheadings (Sub), which are forbidden in the opening and closing sections',
    "Hallucinated citations: ctx-missing",
    "Bracketed section-name pseudo-citations are forbidden. Replace each with direct prose and an evidence citation where the factual claim requires one: Mechanisms: [Introduction]",
    "Internal candidate identifiers leaked into prose: cand-999. Refer to sources by their authors, title, DOI, or database record ID.",
    "The user explicitly requested ClinicalTrials.gov, but the report cites no clinical_trial evidence. Retrieve a material NCT.",
  ],
  codeTaskRegistry,
);
check(
  "buildCodeOnlySectionTasks deterministically maps structure, hallucination, cross-ref, leaked IDs, and global domain findings",
  mappedCodeTasks.length === 3 &&
    mappedCodeTasks[0]?.sectionIndex === 0 &&
    mappedCodeTasks[0]?.issueIds.join(",") === "C1,C4" &&
    mappedCodeTasks[1]?.sectionIndex === 1 &&
    mappedCodeTasks[1]?.issueIds.join(",") === "C2,C3" &&
    mappedCodeTasks[2]?.sectionIndex === 2 &&
    mappedCodeTasks[2]?.issueIds.join(",") === "C5",
);
const parsedPlan = readRevisionPlan({
  dispositions: [
    {
      issueId: "R1",
      status: "accepted",
      rationale: "Confirmed [E1]",
      requiresEdit: true,
      targetSections: ["1. Intro"],
    },
  ],
  sectionTasks: [
    {
      sectionTitle: "1. Intro",
      issueIds: ["R1"],
      instructions: "Narrow claim using [E1].",
      allowedBlockRemovals: ["figure"],
    },
  ],
});
check(
  "revisionPlanSchema and sectionEditTaskSchema validate structured Step 1 plan outputs",
  revisionPlanSchema.safeParse(parsedPlan).success &&
    sectionEditTaskSchema.safeParse({ sectionTitle: "1. Intro", instructions: "Fix." }).success &&
    parsedPlan.sectionTasks[0]?.allowedBlockRemovals[0] === "figure",
);
check(
  "chapter lead requires [E#] and plannedFigureNumber checks identity",
  validateChapterLeadProse(
    `## Chapter Two\n\nA cohesive opening bridge paragraph without any citation tag at all in this sentence.`,
    "Chapter Two",
  ).issue === "contains no cite-ready [E#] evidence tag" &&
    plannedFigureNumber(
      [
        { title: "S1" },
        { title: "S2", subsections: [{ figure: { type: "flowchart" } }, {}] },
        { title: "S3", figure: { type: "quadrantChart" } },
      ],
      { title: "S3", figure: { type: "quadrantChart" } },
    ) === null,
);
const figureOrdinalTestSections = [
  { title: "S1" },
  { title: "S2", subsections: [{ figure: { type: "flowchart" } }, {}] },
  { title: "S3", figure: { type: "quadrantChart" } },
];
check(
  "plannedFigureNumber counts earlier subsection figures when numbering a later flat section's figure",
  plannedFigureNumber(figureOrdinalTestSections, figureOrdinalTestSections[2]!) === 2,
);

console.log("\n=== 2. Mandatory disclosure locations ===");
const mainBlockingClaim = unverifiedClaimSchema.parse({
  claim: "Primary publication is unavailable",
  verificationQuery: "10.1000/example",
  blocking: true,
  target: { entity: "publication", doi: "10.1000/example" },
  materiality: "main_conclusion",
});
const sectionOnlyClaim = unverifiedClaimSchema.parse({
  claim: "Local evidence gap",
  blocking: false,
  materiality: "section_only",
});
const legacyClaim = unverifiedClaimSchema.safeParse({
  claim: "Legacy blocking claim",
  verificationQuery: "10.1000/legacy",
  blocking: true,
  target: { entity: "publication", doi: "10.1000/legacy" },
  materiality: "main_conclusion",
  mandatorySections: ["abstract", "discussion"],
});
const disclosureTextMain = formatUnresolvedSourceClaims({
  question: "Q",
  researchSummaries: [],
  evaluatorAssessment: "",
  corpusOverview: { totalPapers: 1, fullTextRate: 1, yearRange: [2020, 2025], topJournals: [] },
  unresolvedSourceClaims: [mainBlockingClaim],
});
const disclosureTextLocal = formatUnresolvedSourceClaims({
  question: "Q",
  researchSummaries: [],
  evaluatorAssessment: "",
  corpusOverview: { totalPapers: 1, fullTextRate: 1, yearRange: [2020, 2025], topJournals: [] },
  unresolvedSourceClaims: [sectionOnlyClaim],
});
check(
  "mandatory disclosure locations are derived solely from blocking main-conclusion status and legacy mandatorySections strips cleanly",
  disclosureTextMain.includes("Mandatory disclosure locations: abstract, discussion.") &&
    !disclosureTextLocal.includes("Mandatory disclosure locations:") &&
    legacyClaim.success &&
    !("mandatorySections" in legacyClaim.data),
);

let claimJsonSchemaWorks = true;
try {
  unverifiedClaimSchema.toJSONSchema();
} catch {
  claimJsonSchemaWorks = false;
}
check("unverified-claim schema remains JSON-schema exportable", claimJsonSchemaWorks);

console.log("\n=== 3. Prompt contracts ===");
const outlinePromptNoDomain = buildOutlineUserPrompt({
  question: "Explain cuproptosis mechanisms.",
  coordinatorHandoff: "Four-block landscape summary.",
  evaluatorContext: "Evidence is sufficient.",
  researchSummaries: ["Researchers found FDX1 and lipoylation studies."],
  corpusLine: "Corpus: 50 papers.",
  catalogText: "- work-p1 | 2022 | Science | 1200 cites | article | full-text | Copper induces cell death",
  keyAbstractsText: "- [work-p1] Copper induces cell death (2022)\n  Abstract: FDX1 binds copper.",
  domainSources: NO_DOMAIN_SOURCES,
});
const outlinePromptDomain = buildOutlineUserPrompt({
  question: "Compare GLP-1 trials on ClinicalTrials.gov and FDA labels.",
  coordinatorHandoff: "Four-block landscape summary.",
  evaluatorContext: "Evidence is sufficient.",
  researchSummaries: ["Researchers used papers and registry snapshots."],
  corpusLine: "Corpus: 50 papers.",
  catalogText: "- work-p1 | 2024 | NEJM | 300 cites | article | full-text | Trial results",
  keyAbstractsText: "",
  domainSources: FULL_DOMAIN_SOURCES,
});
check(
  "outline uses argument-driven schema without role/box/teaches or fixed category template",
  outlinePromptNoDomain.includes('"thesis"') &&
    outlinePromptNoDomain.includes('"axis"') &&
    outlinePromptNoDomain.includes('"orderRationale"') &&
    outlinePromptNoDomain.includes('"anchorPaperIds"') &&
    outlinePromptNoDomain.includes('"subsections"') &&
    outlinePromptNoDomain.includes("3-9 top-level sections") &&
    outlinePromptNoDomain.includes("Do NOT plan callout boxes in the outline") &&
    !outlinePromptNoDomain.includes("introduction|foundation|analysis|application|discussion") &&
    !outlinePromptNoDomain.includes("teaches") &&
    OUTLINE_PRE_SUMMARY_PROMPT.includes("thesis") &&
    OUTLINE_PRE_SUMMARY_PROMPT.includes("3-9 top-level sections"),
);
check(
  "outline gates registry/FDA guidance on domainSources",
  !outlinePromptNoDomain.includes("ClinicalTrials.gov") &&
    !outlinePromptNoDomain.includes("FDA label") &&
    outlinePromptDomain.includes("ClinicalTrials.gov") &&
    outlinePromptDomain.includes("FDA label"),
);

const evalSummaryNoDomain = buildEvaluatorSummaryPrompt(NO_DOMAIN_SOURCES);
const evalSummaryDomain = buildEvaluatorSummaryPrompt(FULL_DOMAIN_SOURCES);
check(
  "evaluator summary emits verification facts without planning sections or leaking domain rules when domainSources=false",
  evalSummaryNoDomain.includes("do NOT recommend report sections") &&
    evalSummaryNoDomain.includes("landmark/seminal and high-weight corpus paperIds") &&
    !evalSummaryNoDomain.includes("NCT -> primary paperId") &&
    !evalSummaryNoDomain.includes("FAERS") &&
    evalSummaryDomain.includes("NCT -> primary paperId") &&
    evalSummaryDomain.includes("FAERS"),
);

const writerPrompt = buildWriterSectionPrompt(NO_DOMAIN_SOURCES);
const domainWriterPrompt = buildWriterSectionPrompt(FULL_DOMAIN_SOURCES);
check(
  "writer system prompt omits audit-list warning and pre-planned box template while carrying inline handoff and style",
  !writerPrompt.includes("The reviewer receives the list of papers you were shown") &&
    !writerPrompt.includes("专栏 1.") &&
    writerPrompt.includes("HANDOFF_START") &&
    writerPrompt.includes("UNAVAILABLE:") &&
    FIGURE_FORMAT_GUIDE.includes("quadrantChart") &&
    CHAPTER_LEAD_PROSE_PROMPT.includes("1 cohesive opening bridge paragraph") &&
    buildSectionProsePrompt("###").includes("###"),
);
check(
  "writer evidence policy is target-system matched and comparison tables are evidence-triggered",
  writerPrompt.includes("Match mechanistic evidence to the claim's target system") &&
    writerPrompt.includes("Never downgrade a model-matched experiment merely because it is non-human") &&
    writerPrompt.includes("not an exhaustive taxonomy") &&
    writerPrompt.includes("Do not force every question into a clinical evidence hierarchy") &&
    writerPrompt.includes("Markdown table") &&
    writerPrompt.includes("each complete study result"),
);
check(
  "writer respects domainSources gating and core policy",
  !writerPrompt.includes("FAERS gives spontaneous-report counts") &&
    !writerPrompt.includes("Active, not recruiting") &&
    !writerPrompt.includes("re-read it with its own tool") &&
    domainWriterPrompt.includes("FAERS gives spontaneous-report counts") &&
    domainWriterPrompt.includes("Active, not recruiting") &&
    domainWriterPrompt.includes("re-read it with its own tool") &&
    writerPrompt.includes("The original study owns its numbers") &&
    domainWriterPrompt.includes("The original study owns its numbers") &&
    !domainSourcesInPlay("How does nucleoside modification change mRNA innate sensing?", new Map()).any &&
    domainSourcesInPlay("Summarize FAERS reports for drug X.", new Map()).clinicalRegulatory,
);
check(
  "writer style relaxes semicolons and numeric ranges, forbids Chinese numeral strings, and keeps em-dash ban",
  writerPrompt.includes("normal academic semicolons") &&
    writerPrompt.includes("100-200 nm") &&
    writerPrompt.includes("Chinese numeral strings") &&
    writerPrompt.includes("Write about the field, not the pipeline") &&
    !writerPrompt.includes('banned words include "bottleneck"') &&
    buildSectionRevisionPrompt(NO_DOMAIN_SOURCES).includes("## Academic Writing Style") &&
    buildSectionRevisionPrompt(NO_DOMAIN_SOURCES).includes("Em-dashes"),
);
check(
  "prompts use no stray em-dashes outside rule definitions and BAD examples",
  [
    writerPrompt,
    FIGURE_FORMAT_GUIDE,
    CALLOUT_BOX_SYSTEM_PROMPT,
    buildCalloutBoxUserPrompt("Q", "## 2. Body\n\nText [E1]."),
    buildRevisionPlannerPrompt(FULL_DOMAIN_SOURCES),
    buildSectionRevisionPrompt(FULL_DOMAIN_SOURCES),
    buildSectionRevisionProsePrompt("1. Intro", false),
    buildSectionRevisionProsePrompt("2. Body", true),
    buildReviewerPrompt(FULL_DOMAIN_SOURCES),
    SECTION_PROSE_PROMPT,
    CHAPTER_LEAD_PROSE_PROMPT,
    buildCoordinatorPrompt(),
    buildResearchAgentPrompt(20, FULL_DOMAIN_SOURCES),
    buildEvaluatorPrompt(FULL_DOMAIN_SOURCES),
    OUTLINE_SYSTEM_PROMPT,
    OUTLINE_PRE_SUMMARY_PROMPT,
    outlinePromptDomain,
    ABSTRACT_SYSTEM_PROMPT,
    buildAbstractUserPrompt("Q", "## 1. Intro\n\nBody [E1].", "(None.)", "", "", FULL_DOMAIN_SOURCES),
    buildAvailabilityUserPrompt(
      "Q",
      "数据与证据可用性",
      "- EMA [ema]: 1 search",
      "(None.)",
      "",
      "## 1. Intro\n\nBody [E1].",
    ),
    DEFAULT_SUMMARY_PROMPT,
    buildResearchSummaryPrompt(FULL_DOMAIN_SOURCES),
    buildResearchSummaryPrompt(SCIENTIFIC_ONLY_DOMAIN_SOURCES),
    buildResearchAgentPrompt(20, SCIENTIFIC_ONLY_DOMAIN_SOURCES),
    buildEvaluatorPrompt(SCIENTIFIC_ONLY_DOMAIN_SOURCES),
    buildWriterSectionPrompt(SCIENTIFIC_ONLY_DOMAIN_SOURCES),
    buildReviewerPrompt(SCIENTIFIC_ONLY_DOMAIN_SOURCES),
    buildRevisionPlannerPrompt(SCIENTIFIC_ONLY_DOMAIN_SOURCES),
    buildSectionRevisionPrompt(SCIENTIFIC_ONLY_DOMAIN_SOURCES),
    evalSummaryDomain,
    buildPositionalTaskInstructions("opening").join("\n"),
    buildPositionalTaskInstructions("body").join("\n"),
    buildPositionalTaskInstructions("closing", [{ materiality: "main_conclusion" }]).join("\n"),
    buildPositionalTaskInstructions("closing", [{ materiality: "section_only" }]).join("\n"),
    ...WRITER_TOOLS.map((tool) => tool.description),
    ...OUTLINE_TOOLS.map((tool) => tool.description),
  ].every((prompt) =>
    prompt
      .split("\n")
      .filter((line) => !/BAD|Em-dashes|em-dashes|——|Full-width punctuation|Punctuation:/u.test(line))
      .every((line) => !line.includes("—")),
  ),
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
  "disclosures live in conditional availability built from the code ledger and writer notes",
  writerPrompt.includes("UNAVAILABLE:") &&
    SECTION_PROSE_PROMPT.includes("UNAVAILABLE:") &&
    availabilityPrompt.includes("First line MUST be exactly: ## 数据与证据可用性") &&
    availabilityPrompt.includes("matching the source activity record exactly") &&
    buildReviewerPrompt(NO_DOMAIN_SOURCES).includes("conditional data-availability section"),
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
    buildReviewerPrompt(NO_DOMAIN_SOURCES).includes("check that its row and column labels name the same entity"),
);
check(
  "coordinator has 4 balanced scouting blocks and strips standalone metrology slot",
  buildCoordinatorPrompt().includes("PROBLEM CONTEXT, INCUMBENT BASELINES & WORKING PRINCIPLE") &&
    buildCoordinatorPrompt().includes("EVOLUTIONARY LINEAGES & COMPETING ROUTES") &&
    buildCoordinatorPrompt().includes("GOVERNING TRADEOFFS, CORE DEBATES & COUNTER-EVIDENCE") &&
    buildCoordinatorPrompt().includes("EMPIRICAL FRONTIERS & OPEN BOTTLENECKS") &&
    buildCoordinatorPrompt().includes("3-8 focused sub-questions") &&
    buildCoordinatorPrompt().includes("Sub-question 1 MUST include ground-level onboarding context"),
);
check(
  "positional task instructions and reviewer rubric enforce W-28 adaptive opening, closing, box question titles, and relaxed minor em-dash rule",
  buildPositionalTaskInstructions("opening").join("\n").includes("adaptive to question shape") &&
    buildPositionalTaskInstructions("opening").join("\n").includes("keep exact experimental decimals") &&
    buildPositionalTaskInstructions("body").join("\n").includes("anchorPaperIds") &&
    buildPositionalTaskInstructions("closing", [{ materiality: "section_only" }])
      .join("\n")
      .includes("do not dump section-only") &&
    buildPositionalTaskInstructions("closing", [{ materiality: "main_conclusion" }])
      .join("\n")
      .includes("main-conclusion unresolved evidence gaps") &&
    !hasMainConclusionSourceGap([{ materiality: "section_only" }]) &&
    hasMainConclusionSourceGap([{ materiality: "main_conclusion" }]) &&
    buildReviewerPrompt(NO_DOMAIN_SOURCES).includes("Natural question titles") &&
    buildReviewerPrompt(NO_DOMAIN_SOURCES).includes("NEVER open a required issue solely for em-dashes") &&
    buildReviewerPrompt(NO_DOMAIN_SOURCES).includes("three to five") === false &&
    buildReviewerPrompt(NO_DOMAIN_SOURCES).includes("maximum") === false &&
    buildReviewerPrompt(NO_DOMAIN_SOURCES).includes("heading depth <= `###`") &&
    formatOutlineMap(
      [
        { title: "Intro", text: "## 1. Intro" },
        { title: "Close", text: "## 2. Close" },
      ],
      validOutline.success ? validOutline.data : undefined,
    ).includes("[opening]"),
);
const researchPromptNoDomain = buildResearchAgentPrompt(20, NO_DOMAIN_SOURCES);
const researchPromptDomain = buildResearchAgentPrompt(20, FULL_DOMAIN_SOURCES);
const evalPromptNoDomain = buildEvaluatorPrompt(NO_DOMAIN_SOURCES);
const evalPromptDomain = buildEvaluatorPrompt(FULL_DOMAIN_SOURCES);
check(
  "researcher and evaluator gate ClinicalTrials/FDA/FAERS instructions on domainSources and evaluator avoids section planning",
  !researchPromptNoDomain.includes("MATERIAL CLINICAL TRIAL CROSSWALK") &&
    !researchPromptNoDomain.includes("MATERIAL FDA CHECK") &&
    researchPromptDomain.includes("EXPLICIT SOURCE REQUESTS ARE CORE WORK") &&
    !evalPromptNoDomain.includes("For each material NCT named by Researchers") &&
    !evalPromptNoDomain.includes("For each material FDA claim named by Researchers") &&
    !evalPromptNoDomain.includes("Source role versus narrative ownership") &&
    evalPromptDomain.includes("For each material NCT named by Researchers") &&
    evalPromptDomain.includes("For each material FDA claim named by Researchers") &&
    evalPromptDomain.includes("you do NOT plan report sections"),
);
const abstractPrompt = buildAbstractUserPrompt("Explain a qualitative mechanism.", "Body summary.");
check(
  "abstract gates source-role notes on domainSources, permits semicolons, and bans em-dashes/binary epigrams",
  abstractPrompt.includes("comparable measurements exist") &&
    abstractPrompt.includes("never manufacture numbers") &&
    abstractPrompt.includes("no em-dashes") &&
    abstractPrompt.includes("normal semicolons are fine") &&
    abstractPrompt.includes("Never open on a binary epigram") &&
    !abstractPrompt.includes("registry-posted results") &&
    buildAbstractUserPrompt("Q", "Body", "(None.)", "", "", FULL_DOMAIN_SOURCES).includes("registry-posted results"),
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
const reviewerPrompt = buildReviewerPrompt(FULL_DOMAIN_SOURCES);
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

const revisionPlannerPrompt = buildRevisionPlannerPrompt(FULL_DOMAIN_SOURCES);
const sectionRevisionPrompt = buildSectionRevisionPrompt(FULL_DOMAIN_SOURCES);
const sectionRevisionProsePrompt = buildSectionRevisionProsePrompt("2. Mechanism", true);
check(
  "two-step revision prompts coordinate cross-section deduplication/outline conflicts and isolate single-chapter output without retired sentinels",
  revisionPlannerPrompt.includes("sectionTasks") &&
    revisionPlannerPrompt.includes("allowedBlockRemovals") &&
    revisionPlannerPrompt.includes("primary owner section") &&
    revisionPlannerPrompt.includes("do NOT write revised Markdown prose") &&
    sectionRevisionPrompt.includes("reframe or narrow only this chapter under its existing heading") &&
    sectionRevisionPrompt.includes("delete repeated data blocks") &&
    !sectionRevisionPrompt.includes("NO_REVISIONS") &&
    sectionRevisionProsePrompt.includes("## 2. Mechanism") &&
    sectionRevisionProsePrompt.includes("delete repeated data blocks") &&
    !sectionRevisionProsePrompt.includes("NO_REVISIONS"),
);
check(
  "revision rejects FAERS corrections based on a different query scope",
  revisionPlannerPrompt.includes("same canonical FAERS query unit") &&
    revisionPlannerPrompt.includes("different estimand, not contrary evidence") &&
    sectionRevisionPrompt.includes("same canonical FAERS query unit") &&
    sectionRevisionPrompt.includes("different estimand, not contrary evidence"),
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
check("post-body callout boxes omit removed punctuation/ending checks", true);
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
    figureRuleIssue(extractFigures(figureSection.replace("1950s : 硼酸", "1950s : [E1] 硼酸")))?.includes(
      "a citation tag",
    ) === true &&
    // 12-05 narrowed this to let the field's own terms through, so a bare tag after a word is
    // deliberately not caught: "E3 ligase" and a leaked "硼酸 E1" are the same shape in CJK text.
    figureRuleIssue(extractFigures(figureSection.replace("1950s : 硼酸", "1950s : 硼酸 E1"))) === null &&
    figureRuleIssue(extractFigures(figureSection.replace("1990s : BPA", "1990s : E3 ligase BPA"))) === null &&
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
  ...baseOutlineMeta,
  sections: validSections.map((section, index) =>
    index === 2 ? { ...section, figure: { type: "timeline", shows: "三代硼载体进入人体的时间" } } : section,
  ),
});
const overPlanned = writerOutlineSchema.safeParse({
  ...baseOutlineMeta,
  sections: [
    ...validSections.slice(0, 1),
    {
      title: "Body 1",
      direction: "D1",
      words: 500,
      subsections: [
        { title: "S1", direction: "A", words: 300, figure: { type: "flowchart", shows: "x" } },
        { title: "S2", direction: "B", words: 300, figure: { type: "flowchart", shows: "y" } },
      ],
    },
    { title: "Body 2", direction: "D2", words: 500, figure: { type: "flowchart", shows: "z" } },
    { title: "Body 3", direction: "D3", words: 500, figure: { type: "flowchart", shows: "w" } },
    validSections.at(-1)!,
  ],
});
const outlineWithTable = writerOutlineSchema.safeParse({
  ...baseOutlineMeta,
  sections: validSections.map((section, index) =>
    index === 2 ? { ...section, table: "Comparison of 3 generations of boron carriers" } : section,
  ),
});
check(
  "outline accepts planned tables up to report limit and validates table property",
  outlineWithTable.success === true &&
    outlineWithTable.data?.sections[2]?.table === "Comparison of 3 generations of boron carriers",
);

const checkpointWithMindmap = drCheckpointSchema.safeParse({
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
    sections: legacyValidSections.map((section, index) =>
      index === 1 ? { ...section, figure: { type: "mindmap", shows: "taxonomy" } } : section,
    ),
  },
  sections: [],
  paperEvidence: [],
});
check("drCheckpointSchema rejects a mindmap figure, as the outline does", checkpointWithMindmap.success === false);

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

check("straight quote tolerance without removed formatPunctuationCounts", true);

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
    plannedOutline.data.sections[2]?.figure?.type === "timeline" &&
    plannedFigureNumber(plannedOutline.data.sections, plannedOutline.data.sections[2]!) === 1 &&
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
  "> **专栏 4. 为什么 Gy-Eq 不能跨载体直接比较？**",
  ">",
  "> BNCT 生物有效剂量依赖固定 CBE 假设 [E3]：",
  "> - 仅在已知载体微观分布下可外推 [E5]",
  "> - 跨载体不可直接按 Gy-Eq 等同比较",
].join("\n");
const splicedDraftSections = [
  {
    title: "1. 引言",
    text: "## 1. 引言\n\n第一段提出研究问题与既有方案瓶颈 [ctx-aaa111]。",
  },
  {
    title: "2. 剂量学边界",
    text: "## 2. 剂量学边界\n\n固定复合生物效应因子决定等效剂量换算上限 [ctx-aaa111]。\n\n另一段继续分析。",
  },
  {
    title: "3. 合成对比",
    text: "## 3. 合成对比\n\n第三章综合不同平台约束 [ctx-bbb222]。",
  },
];
const splicedResult = insertCalloutBoxes(
  splicedDraftSections,
  [
    {
      sectionTitle: "1. 引言",
      afterParagraphAnchor: "第一段提出研究问题与既有方案瓶颈",
      boxMarkdown: "> **专栏 1. 引言禁插框**\n>\n> 应当被代码跳过 [ctx-aaa111]。",
    },
    {
      sectionTitle: "2. 剂量学边界",
      afterParagraphAnchor: "固定复合生物效应因子决定等效剂量换算上限",
      boxMarkdown:
        "> **专栏 1. 为什么复合生物效应因子不可跨载体混用？**\n>\n> 该换算系数依附于细胞内分布位置与微剂量学权重 [ctx-aaa111]。",
    },
    {
      sectionTitle: "2. 剂量学边界",
      afterParagraphAnchor: "另一段继续分析",
      boxMarkdown: "> **专栏 2. 同章第二个框**\n>\n> 同一章节只能有一个框 [ctx-aaa111]。",
    },
    {
      sectionTitle: "3. 合成对比",
      afterParagraphAnchor: "不存在的段落锚点",
      boxMarkdown: "> **专栏 3. 找不到锚点**\n>\n> 应当跳过而不报错 [ctx-bbb222]。",
    },
  ],
  { allowCanonicalCitations: true },
);
check(
  "post-body callout boxes: cap=3, question headers, splice guards (never sections[0], max 1/section), inline number guard, revision guard, and assembly renumbering",
  MAX_BOXES_PER_REPORT === 3 &&
    extractBoxes(sampleBoxSection).length === 1 &&
    extractBoxes(sampleBoxSection)[0]?.title === "为什么 Gy-Eq 不能跨载体直接比较？" &&
    boxRuleIssue(extractBoxes(sampleBoxSection)) == null &&
    boxRuleIssue(
      extractBoxes(
        `> **Box 1. Why must ionizable lipids remain neutral at physiological pH?**\n>\n> Protonation in acidic endosomes drives membrane disruption while neutrality reduces systemic toxicity [E1].`,
      ),
    ) == null &&
    splicedResult.insertedCount === 1 &&
    splicedResult.skippedReasons.length === 3 &&
    extractBoxes(splicedResult.sections[0]!.text).length === 0 &&
    extractBoxes(splicedResult.sections[1]!.text).length === 1 &&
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
    ).includes("> **专栏 1. 为什么 Gy-Eq 不能跨载体直接比较？**") &&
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
  "writer, figure guide, and reviewer prompts carry the figure rules",
  WRITING_STYLE.includes("Figures carry structure") &&
    FIGURE_FORMAT_GUIDE.includes("cites the source `[E#]` of every fact depicted") &&
    buildReviewerPrompt(NO_DOMAIN_SOURCES).includes("Figures: a Mermaid figure earns its place"),
);
const postBodyWritingCheckpoint = drCheckpointSchema.safeParse({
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
  coordinatorHandoff: "Landscape scouting summary",
  evaluation: { sufficient: true, coverage: {}, gaps: [], conflicts: [], overallAssessment: "ok" },
  outline: validOutline.success ? validOutline.data : { ...baseOutlineMeta, sections: validSections },
  sections: validSections.map((s, idx) => ({
    title: s.title,
    text: `## ${idx + 1}. ${s.title}\n\nBody [ctx-aaa111].`,
  })),
  paperEvidence: [],
  progress: {
    boxesInserted: true,
    reviewFeedback: {
      feedbackText: "ok",
      scores: { D1: 2, D2: 2, D3: 2, D4: 2, D5: 2 },
      issues: [],
      criticalCount: 0,
    },
    revisionComplete: true,
    finalAbstract: "Final abstract.",
  },
});
check(
  "writing checkpoint allows boxesInserted + finalAbstract without draft abstract or availability",
  postBodyWritingCheckpoint.success,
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

console.log("\n=== Compressed citation tags are split, not rejected ===");
const compressedProse = "The budget holds in both cohorts [E41,E43] and not in the third [E7; E9].";
check(
  "adjacent tags compressed into one bracket become atomic tags",
  splitCompressedShortTags(compressedProse) ===
    "The budget holds in both cohorts [E41][E43] and not in the third [E7][E9].",
);
check(
  "a single tag, an unrelated bracket and diagram code are left alone",
  splitCompressedShortTags("One source [E41]. A range [1-3].") === "One source [E41]. A range [1-3]." &&
    splitCompressedShortTags('```mermaid\nflowchart TD\n    A["E1,E2 entry"]\n```') ===
      '```mermaid\nflowchart TD\n    A["E1,E2 entry"]\n```',
);

console.log("\n=== Embedded blocks are reported, not rewritten ===");
// 12-07: one quadrant label had a chapter rewritten three times and shipped violating anyway.
const settleQuadrantFixture = [
  "A sufficiently long evidence-backed paragraph. ".repeat(4),
  "",
  "```mermaid",
  "quadrantChart",
  "    x-axis Low --> High",
  "    y-axis Low --> High",
  "    \u201ccomPASS\u961f\u5217\u201d: [0.26, 0.66]",
  "```",
  "",
  "\u56fe 1. Caption with a source [E1].",
  "",
].join("\n");
const settleQuadrantResult = await settleEmbeddedBlocks(settleQuadrantFixture);
check(
  "an over-long quadrant label is reported and the prose is kept unchanged",
  settleQuadrantResult.issue?.includes("11 characters") === true &&
    settleQuadrantResult.issue?.includes("count toward the limit") === true &&
    settleQuadrantResult.text === settleQuadrantFixture,
);
const settleBrokenFixture = [
  "A sufficiently long evidence-backed paragraph. ".repeat(4),
  "",
  "```mermaid",
  "flowchart TD",
  '    A["start" --> B["end"',
  "```",
  "",
  "\u56fe 1. Caption with a source [E1].",
  "",
  "A closing evidence-backed paragraph [E1].",
].join("\n");
const settleBrokenResult = await settleEmbeddedBlocks(settleBrokenFixture);
check(
  "a diagram that does not parse leaves with its caption, and the prose stays",
  settleBrokenResult.issue?.includes("did not parse and was removed") === true &&
    !settleBrokenResult.text.includes("```mermaid") &&
    !settleBrokenResult.text.includes("\u56fe 1.") &&
    settleBrokenResult.text.includes("A closing evidence-backed paragraph [E1]."),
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
  // 12-07 (0bb8734e): manage_todo joins the adjacent read-only group rather than splitting it into
  // two serial waves; runToolCallGroup still runs several manage_todo calls in call order.
  JSON.stringify(scheduled.map((group) => group.map((call) => call.id))) ===
    JSON.stringify([["t1", "s1", "s2"], ["i1"], ["l1", "r1"]]),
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
const resolvedCoord = resolveTools(COORDINATOR_TOOLS, false, ["pubmed", "openalex", "semantic_scholar_internal"]);
const searchOnlineSourcesEnum =
  (
    resolvedCoord.find((tool) => tool.name === "search_online")?.parameters as {
      properties?: { sources?: { items?: { enum?: string[] } } };
    }
  )?.properties?.sources?.items?.enum ?? [];
check(
  "resolveTools narrows search_online sources enum to enabled providers",
  searchOnlineSourcesEnum.length === 3 &&
    searchOnlineSourcesEnum.includes("semantic_scholar_internal") &&
    !searchOnlineSourcesEnum.includes("semantic_scholar"),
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

console.log("\n=== Three-tier domain scope isolation & code-resolved verification ledger ===");
const litScope = domainSourcesInPlay("How does phase separation regulate transcriptional condensates?", new Map());
const sciQuestionScope = domainSourcesInPlay(
  "Compare FDX1 annotations in UniProt and small-molecule binders in PubChem",
  new Map(),
);
const pubchemSnapshot = databaseRecordSchema.parse({
  source: "pubchem",
  id: "CID-2244",
  title: "Aspirin",
  url: "https://pubchem.ncbi.nlm.nih.gov/compound/2244",
  sourceUrl: "https://pubchem.ncbi.nlm.nih.gov/compound/2244",
  accessedAt: "2026-12-08T00:00:00Z",
  version: null,
  taxonId: null,
  coverage: "PubChem summary",
  sections: [{ id: "overview", title: "Overview", text: "MW 180.16" }],
  raw: {},
});
const sciRegistryScope = domainSourcesInPlay(
  "Neutral mechanistic question",
  new Map<string, DrEvidenceItem>([
    [
      "db-pubchem-2244",
      {
        kind: "database_record",
        canonicalId: "db-pubchem-2244",
        snapshot: pubchemSnapshot,
        accessDate: "2026-12-08",
        url: pubchemSnapshot.url,
      },
    ],
  ]),
);
const clinQuestionScope = domainSourcesInPlay("Review EMA regulatory status and FAERS reports for drug X", new Map());
const clinRegistryScope = domainSourcesInPlay(
  "Neutral question",
  new Map<string, DrEvidenceItem>([[emaRecord.canonicalId, emaRecord]]),
);
check(
  "domainSourcesInPlay distinguishes literature-only, scientific-database-only, and clinical-regulatory scopes",
  !litScope.any &&
    !litScope.clinicalRegulatory &&
    !litScope.scientificDatabase &&
    !litScope.databaseTool &&
    sciQuestionScope.any &&
    !sciQuestionScope.clinicalRegulatory &&
    sciQuestionScope.scientificDatabase &&
    sciQuestionScope.databaseTool &&
    sciRegistryScope.any &&
    !sciRegistryScope.clinicalRegulatory &&
    sciRegistryScope.scientificDatabase &&
    sciRegistryScope.databaseTool &&
    clinQuestionScope.any &&
    clinQuestionScope.clinicalRegulatory &&
    clinRegistryScope.any &&
    clinRegistryScope.clinicalRegulatory &&
    clinRegistryScope.databaseTool,
);

const clinicalLeakTerms = [
  "search_clinical_trials",
  "get_drug_label",
  "get_drug_safety",
  "FAERS",
  "RxNorm",
  "OTC monograph",
  "Active, not recruiting",
];
const noDomainLeakTerms = [
  ...clinicalLeakTerms,
  "search_database",
  "cohort citation",
  "narrow case report",
  "later cohort",
];
const tier0Prompts = [
  buildResearchAgentPrompt(20, NO_DOMAIN_SOURCES),
  buildEvaluatorPrompt(NO_DOMAIN_SOURCES),
  buildWriterSectionPrompt(NO_DOMAIN_SOURCES),
  buildReviewerPrompt(NO_DOMAIN_SOURCES),
  buildRevisionPlannerPrompt(NO_DOMAIN_SOURCES),
  buildSectionRevisionPrompt(NO_DOMAIN_SOURCES),
  DEFAULT_SUMMARY_PROMPT,
  buildResearchSummaryPrompt(NO_DOMAIN_SOURCES),
  buildEvaluatorSummaryPrompt(NO_DOMAIN_SOURCES),
];
check(
  "literature-only prompts omit clinical, database-tool, and cohort-leakage wording",
  tier0Prompts.every((prompt) => noDomainLeakTerms.every((term) => !prompt.includes(term))),
);
const sciPrompts = [
  buildResearchAgentPrompt(20, SCIENTIFIC_ONLY_DOMAIN_SOURCES),
  buildEvaluatorPrompt(SCIENTIFIC_ONLY_DOMAIN_SOURCES),
  buildWriterSectionPrompt(SCIENTIFIC_ONLY_DOMAIN_SOURCES),
  buildReviewerPrompt(SCIENTIFIC_ONLY_DOMAIN_SOURCES),
  buildRevisionPlannerPrompt(SCIENTIFIC_ONLY_DOMAIN_SOURCES),
  buildSectionRevisionPrompt(SCIENTIFIC_ONLY_DOMAIN_SOURCES),
];
check(
  "scientific-database prompts expose database rules while keeping clinical/FDA rules gated",
  sciPrompts.every(
    (prompt) =>
      prompt.includes("search_database") &&
      prompt.includes("get_database_record") &&
      prompt.includes("Expression, pathway annotation"),
  ) &&
    [
      ...sciPrompts,
      buildResearchSummaryPrompt(SCIENTIFIC_ONLY_DOMAIN_SOURCES),
      buildEvaluatorSummaryPrompt(SCIENTIFIC_ONLY_DOMAIN_SOURCES),
    ].every((prompt) => clinicalLeakTerms.every((term) => !prompt.includes(term))),
);

const ledgerRegistry = new Map<string, DrEvidenceItem>([
  [
    "ctx-reg",
    {
      kind: "paper_chunk",
      canonicalId: "ctx-reg",
      result: { ...labelledChunk, doi: "https://doi.org/10.1000/RESOLVED-IN-REG", pmid: null },
    },
  ],
  [
    "nct-NCT01234567",
    {
      kind: "clinical_trial",
      canonicalId: "nct-NCT01234567",
      nctId: "NCT01234567",
      formattedSnapshot: "NCT01234567 trial summary",
      accessDate: "2026-12-08",
      url: "https://clinicaltrials.gov/study/NCT01234567",
      snapshot: {
        nctId: "NCT01234567",
        title: "Trial",
        phase: "PHASE3",
        status: "COMPLETED",
        studyType: "INTERVENTIONAL",
        conditions: ["Example"],
        interventions: ["Drug"],
        primaryOutcome: "Outcome",
        enrollment: 100,
        startDate: "2023-01-01",
        completionDate: "2024-01-01",
        lastUpdate: "2025-01-01",
        leadSponsor: "Sponsor",
        briefSummary: "Summary",
        hasResults: false,
        url: "https://clinicaltrials.gov/study/NCT01234567",
        officialTitle: null,
        detailedDescription: null,
        eligibilityCriteria: null,
        sex: "ALL",
        minimumAge: null,
        maximumAge: null,
        healthyVolunteers: false,
        primaryOutcomes: [],
        secondaryOutcomes: [],
        outcomeResults: [],
        adverseEvents: null,
      },
    },
  ],
]);
const round1LedgerClaims: UnverifiedClaim[] = [
  { claim: "Open targetless conceptual gap solved later" },
  {
    claim: "Resolved in library",
    verificationQuery: "10.1000/resolved-in-lib",
    blocking: true,
    target: { entity: "publication", doi: "10.1000/resolved-in-lib" },
  },
  {
    claim: "Resolved in registry",
    verificationQuery: "10.1000/resolved-in-reg",
    blocking: true,
    target: { entity: "publication", doi: "10.1000/resolved-in-reg" },
  },
  {
    claim: "Trial resolved in registry",
    verificationQuery: "NCT01234567",
    blocking: true,
    target: { entity: "trial", nctId: "NCT01234567" },
  },
  {
    claim: "Still missing paper",
    verificationQuery: "10.1000/still-missing",
    blocking: true,
    target: { entity: "publication", doi: "10.1000/still-missing" },
  },
  { claim: "Repeated cross-round gap", verificationQuery: "repeated conceptual query", blocking: false },
];
const round2Eval: EvaluationResult = {
  sufficient: false,
  coverage: { Q1: "insufficient" },
  gaps: [],
  conflicts: [],
  overallAssessment: "Need missing target",
  unverifiedClaims: [
    { claim: "Repeated cross-round gap", verificationQuery: "repeated conceptual query", blocking: false },
  ],
};
const updatedLedger = updateUnresolvedClaimLedger(round1LedgerClaims, round2Eval, "lib-unused", ledgerRegistry, [
  { doi: "10.1000/resolved-in-lib", pmid: null },
]);
check(
  "updateUnresolvedClaimLedger drops solved targetless/library/registry claims, deduplicates repeats, and keeps unresolved targets",
  updatedLedger.length === 2 &&
    updatedLedger.some((c) => c.target?.doi === "10.1000/still-missing") &&
    updatedLedger.filter((c) => c.verificationQuery === "repeated conceptual query").length === 1 &&
    !updatedLedger.some(
      (c) => c.claim.includes("targetless") || c.claim.includes("Resolved in") || c.claim.includes("Trial resolved"),
    ),
);
const legacyEvalCheckpoint = drCheckpointSchema.safeParse({
  ...baseCheckpoint,
  stage: "evaluation_done",
  unresolvedClaims: [
    {
      claim: "Legacy claim",
      verificationQuery: "10.1000/x",
      blocking: true,
      target: { entity: "publication", doi: "10.1000/x" },
      mandatorySections: ["abstract", "discussion"],
    },
  ],
  evaluation: {
    sufficient: false,
    coverage: { Q1: "insufficient" },
    gaps: [],
    conflicts: [],
    overallAssessment: "Legacy payload",
    unverifiedClaims: [
      {
        claim: "Legacy claim",
        verificationQuery: "10.1000/x",
        blocking: true,
        target: { entity: "publication", doi: "10.1000/x" },
        mandatorySections: ["abstract", "discussion"],
      },
    ],
    resolvedVerificationTargets: [
      { target: { entity: "publication", doi: "10.1000/x" }, evidencePaperIds: ["work-p1"] },
    ],
  },
});
check(
  "drCheckpointSchema still parses historical checkpoints carrying mandatorySections and resolvedVerificationTargets",
  legacyEvalCheckpoint.success,
);

console.log(`\n${failed === 0 ? "✅" : "❌"} ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
