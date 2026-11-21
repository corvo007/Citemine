import {
  reviewDimensionOutputSchema,
  revisionDispositionsOutputSchema,
  type ReviewIssue,
  type RevisionDisposition,
} from "@/Types/DrTools";
import { type NumberedReviewIssue, type ReviewDimension, type SectionEvidenceCoverage } from "@/Types/DrCheckpoints";
import { parseLlmArgs } from "@/Lib/Models/LlmToolArgs";
import { normalizedSectionTitle } from "@/Lib/Evidence/SectionTitle";
import type { TodoItem } from "./TodoState";

/** Fixed reviewer plan: one structured result per rubric dimension. */
export const REVIEW_DIMENSIONS = [
  { id: "D1", description: "D1 Synthesis quality" },
  { id: "D2", description: "D2 Balance and bias" },
  { id: "D3", description: "D3 Accuracy and hedging" },
  { id: "D4", description: "D4 Citation integrity" },
  { id: "D5", description: "D5 Writing quality" },
] as const satisfies ReadonlyArray<{ id: ReviewDimension; description: string }>;

export interface CollectedReview {
  scores: Record<ReviewDimension, number>;
  issues: NumberedReviewIssue[];
  missingDimensions: ReviewDimension[];
}

export const DISPOSITIONS_ITEM_ID = "dispositions";

export function parseReviewDimensionOutput(output: Record<string, unknown>): Record<string, unknown> {
  return parseLlmArgs(reviewDimensionOutputSchema, output);
}

/** Read the reviewer's per-dimension todo outputs. A dimension never submitted keeps score 1 and no issues. */
export function collectReviewIssues(items: TodoItem[]): CollectedReview {
  const scores: Record<ReviewDimension, number> = { D1: 1, D2: 1, D3: 1, D4: 1, D5: 1 };
  const issues: NumberedReviewIssue[] = [];
  const missingDimensions: ReviewDimension[] = [];
  for (const { id: dimension } of REVIEW_DIMENSIONS) {
    const item = items.find((candidate) => candidate.id === dimension);
    if (item?.status !== "done" || item.output == null) {
      missingDimensions.push(dimension);
      continue;
    }
    const parsed = reviewDimensionOutputSchema.parse(item.output);
    scores[dimension] = parsed.score;
    for (const issue of parsed.issues) issues.push({ ...issue, id: `R${issues.length + 1}`, dimension });
  }
  return { scores, issues, missingDimensions };
}

const AVAILABILITY_HEADINGS = ["数据与证据可用性", "Data and evidence availability"] as const;

/** Heading of the report's data and evidence availability section, in the question's language. */
export function availabilityHeading(question: string): string {
  return /[\u3400-\u9fff]/u.test(question) ? AVAILABILITY_HEADINGS[0] : AVAILABILITY_HEADINGS[1];
}

type RegeneratedSection = "abstract" | "availability";

function regeneratedSectionOf(issue: ReviewIssue): RegeneratedSection | null {
  const section = issue.section.trim();
  if (/^(?:abstract|摘要)$/iu.test(section)) return "abstract";
  if (AVAILABILITY_HEADINGS.some((heading) => section.toLowerCase() === heading.toLowerCase())) return "availability";
  return null;
}

/** Body sections an issue asks to change: its own section, or the body sections it names when it is
 * filed against a regenerated section such as the Abstract. */
export function issueBodySections(issue: ReviewIssue): string[] {
  if (regeneratedSectionOf(issue) == null) return [issue.section];
  return (issue.affectedSections ?? []).filter((title) => regeneratedSectionOf({ ...issue, section: title }) == null);
}

/** Required issues the revision agent must handle: those in body sections, and those filed against the
 * abstract or availability section that name body sections. The regenerated sections hear every issue
 * filed against them separately. */
export function revisionIssues(issues: NumberedReviewIssue[]): NumberedReviewIssue[] {
  return issues.filter((issue) => issue.obligation === "required" && issueBodySections(issue).length > 0);
}

const IMPACT_ORDER = { critical: 0, major: 1, minor: 2 } as const;

export function formatReviewIssues(issues: NumberedReviewIssue[]): string {
  if (issues.length === 0) return "(None.)";
  return [...issues]
    .sort((a, b) => IMPACT_ORDER[a.impact] - IMPACT_ORDER[b.impact])
    .map((issue) => {
      const sections =
        issue.affectedSections != null && issue.affectedSections.length > 0
          ? ` | sections: ${issue.affectedSections.join(", ")}`
          : "";
      const anchor = issue.paragraphAnchor != null ? ` | paragraph: ${issue.paragraphAnchor}` : "";
      const owner = issue.owner != null ? ` | owner: ${issue.owner}` : "";
      const conflict = issue.outlineLevelConflict === true ? " | OUTLINE-LEVEL CONFLICT" : "";
      return [
        `- ${issue.id} [${issue.dimension} | ${issue.obligation} | ${issue.impact} | max scope: ${issue.maxEditScope} | ${issue.validationMode}] ${issue.section}${anchor}${sections}${owner}${conflict}`,
        `  Problem: ${issue.problem}`,
        `  Suggested action: ${issue.suggestedAction}`,
      ].join("\n");
    })
    .join("\n");
}

/**
 * The revision agent's own record of how it handled each issue. Whether a disposition is right, or
 * complete, is for the agent and the reviewer to judge; code only reads it.
 */
export function readDispositions(output: Record<string, unknown>): RevisionDisposition[] {
  return parseLlmArgs(revisionDispositionsOutputSchema, output).dispositions;
}

export function issuesWithoutDisposition(
  required: NumberedReviewIssue[],
  dispositions: RevisionDisposition[],
): string[] {
  const covered = new Set(dispositions.map((d) => d.issueId));
  return required.filter((issue) => !covered.has(issue.id)).map((issue) => issue.id);
}

/**
 * What a regenerated section hears from review: only the problems found in its draft, without the
 * reviewer's suggested wording, which earlier abstracts copied even after the body had changed.
 */
export function formatRegeneratedSectionIssues(issues: NumberedReviewIssue[], section: RegeneratedSection): string {
  return issues
    .filter((issue) => issue.obligation === "required" && regeneratedSectionOf(issue) === section)
    .map((issue) => `- ${issue.problem}`)
    .join("\n");
}

/**
 * Accepted issues that still need an edit after a revision pass: the agent accepted them, but the
 * four-section budget left their sections unreturned.
 */
export function deferredIssues(
  required: NumberedReviewIssue[],
  dispositions: RevisionDisposition[],
  changedTitles: string[],
): NumberedReviewIssue[] {
  const changed = new Set(changedTitles.map(normalizedSectionTitle));
  return required.filter((issue) => {
    const disposition = dispositions.find((d) => d.issueId === issue.id);
    if (disposition?.status !== "accepted" || !disposition.requiresEdit) return false;
    const targets = disposition.targetSections.length > 0 ? disposition.targetSections : issueBodySections(issue);
    return !targets.some((title) => changed.has(normalizedSectionTitle(title)));
  });
}

const BANNED_MARKS: Array<{ label: string; pattern: RegExp }> = [
  { label: "semicolon", pattern: /[;；]/gu },
  { label: "em dash", pattern: /—/gu },
  { label: "straight double quote in Chinese prose", pattern: /"/gu },
];

const EXAMPLES_PER_SECTION = 3;

/**
 * Punctuation the writing rules ban, found by code per section with up to three of the offending
 * sentences, for the reviewer to file and the revision to fix. Tables are skipped.
 */
export function formatPunctuationCounts(sections: Array<{ title: string; text: string }>): string {
  const lines: string[] = [];
  for (const section of sections) {
    const prose = section.text
      .replace(/```[\s\S]*?```/gu, "")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("|") && !line.trimStart().startsWith("#"))
      .join("\n");
    const marks = BANNED_MARKS.filter((mark) => /[\u3400-\u9fff]/u.test(prose) || !mark.label.includes("Chinese"));
    const counts = marks
      .map((mark) => ({ label: mark.label, count: prose.match(mark.pattern)?.length ?? 0 }))
      .filter((mark) => mark.count > 0);
    if (counts.length === 0) continue;
    const examples = prose
      .split(/(?<=[。！？.!?])\s*/u)
      .filter((sentence) => marks.some((mark) => new RegExp(mark.pattern.source, "u").test(sentence)))
      .slice(0, EXAMPLES_PER_SECTION)
      .map((sentence) => `  > ${sentence.trim().slice(0, 160)}`);
    lines.push(`- ${section.title}: ${counts.map((c) => `${c.count} ${c.label}`).join(", ")}`, ...examples);
  }
  return lines.join("\n");
}

const ANTITHESIS_PATTERNS = [
  /(?:不是|并非)[^。！？\n]{1,40}(?:而是|才是)/u,
  /不在[^。！？\n]{1,40}而在/u,
  /变的是[^。！？\n]{1,30}不是/u,
  /改变了[^。！？\n]{1,30}(?:却|而)?(?:没有|未)改变/u,
  /\bnot\s+[^.!?\n,;]{2,50},\s*but\s+/iu,
  /\blies\s+in\s+[^.!?\n]{2,40}\s+rather\s+than\b/iu,
];

/**
 * A heading is a label, so any contrast in it reads as a slogan. In prose the bare "而非" and ", not"
 * forms are often a precise correction, so they count only in headings.
 */
const HEADING_ANTITHESIS_PATTERNS = [...ANTITHESIS_PATTERNS, /[，,、][^，。、\n]{0,24}而非/u, /,\s*not\s+/iu];

/**
 * The Abstract and the section headings are the report's most read lines, so one epigram there is
 * already the voice a reader meets first. Elsewhere a single contrast may be the right correction.
 */
const ABSTRACT_TITLES = new Set(["abstract", "摘要"]);

/**
 * Counts repetitive binary antithesis / epigram formulas per section, headings included.
 * At most 1 per body section is acceptable; the Abstract and every heading are flagged from the first.
 */
export function formatAntithesisCounts(sections: Array<{ title: string; text: string }>): string {
  const lines: string[] = [];
  for (const section of sections) {
    const prose = section.text
      .replace(/```[\s\S]*?```/gu, "")
      .split("\n")
      .filter((line) => {
        const trimmed = line.trimStart();
        return !trimmed.startsWith("|") && !trimmed.startsWith(">");
      })
      .join("\n");
    const headings = prose
      .split("\n")
      .filter((line) => line.trimStart().startsWith("#"))
      .filter((line) => HEADING_ANTITHESIS_PATTERNS.some((p) => p.test(line)))
      .map((line) => line.trim());
    const sentences = prose
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("#"))
      .join("\n")
      .split(/(?<=[。！？.!?])\s*/u);
    const matchedSentences: string[] = [];
    for (const sentence of sentences) {
      if (ANTITHESIS_PATTERNS.some((p) => p.test(sentence))) {
        matchedSentences.push(sentence.trim());
      }
    }
    const matched = [...headings, ...matchedSentences];
    const threshold = headings.length > 0 || ABSTRACT_TITLES.has(section.title.trim().toLowerCase()) ? 1 : 2;
    if (matched.length >= threshold) {
      lines.push(
        `- ${section.title}: ${matched.length} binary epigram${matched.length === 1 ? "" : "s"} ("not X, but Y" / "不是…而是…")${headings.length > 0 ? ", including its heading" : ""}`,
        ...matched.slice(0, EXAMPLES_PER_SECTION).map((s) => `  > ${s.slice(0, 160)}`),
      );
    }
  }
  return lines.join("\n");
}

const UNCITED_TITLES_PER_SECTION = 8;

/**
 * Per section, the papers whose chunks the writer saw in search results but never cited, for the
 * reviewer's single-source check. Code counts; whether a listed paper belongs in a claim is the
 * reviewer's call.
 */
export function formatUncitedEvidence(
  sections: Array<{ title: string; evidenceCoverage?: SectionEvidenceCoverage }>,
): string {
  const lines: string[] = [];
  for (const section of sections) {
    const coverage = section.evidenceCoverage;
    if (coverage == null) continue;
    const cited = new Set(coverage.citedPaperIds);
    const uncited = coverage.shown.filter((paper) => !cited.has(paper.paperId));
    if (uncited.length === 0) continue;
    lines.push(
      `- ${section.title}: ${coverage.shown.length} papers shown, ${coverage.shown.length - uncited.length} cited. Shown but not cited:`,
      ...uncited.slice(0, UNCITED_TITLES_PER_SECTION).map((paper) => `  - ${paper.paperId}: ${paper.title}`),
    );
    if (uncited.length > UNCITED_TITLES_PER_SECTION) {
      lines.push(`  - and ${uncited.length - UNCITED_TITLES_PER_SECTION} more`);
    }
  }
  return lines.join("\n");
}

/** Sections sharing an ending opening before the reviewer is told about it. */
const REPEATED_ENDING_MIN_SECTIONS = 3;

function sentenceOpening(sentence: string): string | null {
  const cleaned = sentence.replace(/^[\s\p{P}]+/u, "");
  const chinese = cleaned.match(/^[\u3400-\u9fff]{4}/u)?.[0];
  if (chinese != null) return chinese;
  const words = cleaned
    .toLowerCase()
    .match(/[a-z]+/gu)
    ?.slice(0, 3);
  return words != null && words.length === 3 ? words.join(" ") : null;
}

/**
 * Openings that the last sentences of three or more sections share, such as "可操作的", found by
 * code from the final two sentences of each section. Whether it is a formula is the reviewer's call.
 */
export function formatRepeatedEndings(sections: Array<{ title: string; text: string }>): string {
  const byOpening = new Map<string, Set<string>>();
  for (const section of sections) {
    const paragraphs = section.text
      .split(/\n\s*\n/u)
      .map((paragraph) => paragraph.trim())
      .filter(
        (paragraph) =>
          paragraph.length > 0 &&
          !paragraph.startsWith("#") &&
          !paragraph.startsWith("|") &&
          !paragraph.startsWith(">"),
      );
    const sentences = (paragraphs.at(-1) ?? "")
      .split(/(?<=[。！？.!?])\s*/u)
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence.length > 0)
      .slice(-2);
    for (const sentence of sentences) {
      const opening = sentenceOpening(sentence);
      if (opening != null) byOpening.set(opening, (byOpening.get(opening) ?? new Set()).add(section.title));
    }
  }
  return [...byOpening]
    .filter(([, titles]) => titles.size >= REPEATED_ENDING_MIN_SECTIONS)
    .map(([opening, titles]) => `- "${opening}…" closes ${titles.size} sections: ${[...titles].join(", ")}`)
    .join("\n");
}
