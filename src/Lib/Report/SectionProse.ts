/* eslint-disable @typescript-eslint/no-non-null-assertion */
/** Checks on the prose a DR writer, abstract or revision pass returns: heading shape, completeness, residue. Pure. */

import type { WriterDraftSection } from "@/Types/DrCheckpoints";
import { HANDOFF_START, REVISION_SECTION_END, SECTION_PROSE_END, SECTION_PROSE_START } from "@/Lib/Report/WriterFences";
import { extractMarkdownH2s, extractMarkdownHeadings } from "@/Lib/Report/MarkdownHeadings";
import { CANONICAL_CITATION_ID_SOURCE, canonicalCitationRegex } from "@/Lib/Report/CitationRepair";
import { normalizedSectionTitle, stripSectionNumber } from "@/Lib/Evidence/SectionTitle";
import { stripHandoffFromText } from "@/Lib/Report/WriterHandoff";

export type WrittenSection = WriterDraftSection;

function canonicalAtxH2Title(text: string, start: number, end: number): string | null {
  const line = text.slice(start, end).replace(/(?:\r\n|\n|\r)$/u, "");
  return /^## ([^\r\n]+)$/u.exec(line)?.[1]?.trim() ?? null;
}

export function sectionHasSingleExpectedH2(text: string, expectedTitle: string): boolean {
  const headings = extractMarkdownH2s(text);
  const canonicalTitle = headings.length === 1 ? canonicalAtxH2Title(text, headings[0]!.start, headings[0]!.end) : null;
  return (
    headings.length === 1 &&
    headings[0]?.style === "atx" &&
    canonicalTitle != null &&
    normalizedSectionTitle(canonicalTitle) === normalizedSectionTitle(expectedTitle)
  );
}

function endsWithCompleteMarkdownTable(text: string): boolean {
  const lines = text.trimEnd().split("\n");
  const lastLine = lines.at(-1)?.trim() ?? "";
  if (!/^\|.+\|$/u.test(lastLine)) return false;
  let i = lines.length - 1;
  let dataRows = 0;
  while (i >= 0 && /^\|.+\|$/u.test(lines[i]?.trim() ?? "")) {
    if (/^\|[\s:|-]+\|$/u.test(lines[i]!.trim())) {
      return dataRows >= 1 && i >= 1 && /^\|.+\|$/u.test(lines[i - 1]?.trim() ?? "");
    }
    dataRows++;
    i--;
  }
  return false;
}

export function sectionProseIsComplete(text: string, minBodyChars = 200): boolean {
  const body = text.replace(/^#{2,3} .+$/mu, "").trim();
  if (body.length < minBodyChars) return false;
  if (endsWithCompleteMarkdownTable(body)) return true;
  const trailingCitationPattern = new RegExp(`(?:\\[(?:E\\d+|${CANONICAL_CITATION_ID_SOURCE})\\]\\s*)+$`, "u");
  const withoutTrailingCitations = body.replace(trailingCitationPattern, "").trim();
  return /[.!?。！？]["'’”*_)\]]*$/u.test(withoutTrailingCitations);
}

export function normalizeSectionHeading(text: string, index: number, title: string): string {
  const heading = `## ${Math.max(index, 0) + 1}. ${stripSectionNumber(title)}`;
  const trimmed = text.trim();
  return /^## .+$/mu.test(trimmed) ? trimmed.replace(/^## .+$/mu, heading) : `${heading}\n\n${trimmed}`;
}

export function normalizeSubsectionHeading(text: string, title: string): string {
  const heading = `### ${stripSectionNumber(title)}`;
  const trimmed = text.trim();
  return /^### .+$/mu.test(trimmed) ? trimmed.replace(/^### .+$/mu, heading) : `${heading}\n\n${trimmed}`;
}

export interface HeadingHierarchyOptions {
  forbidH3?: boolean;
  expectedSubsections?: readonly string[];
}

export function headingHierarchyIssue(text: string, options?: HeadingHierarchyOptions): string | null {
  const headings = extractMarkdownHeadings(text);
  const tooDeep = headings.find((heading) => heading.level >= 4);
  if (tooDeep != null) {
    return `contains level-${tooDeep.level} heading "#### ${tooDeep.title}"; maximum allowed heading depth is ###`;
  }
  const h3s = headings.filter((heading) => heading.level === 3);
  if (options?.forbidH3 === true && h3s.length > 0) {
    return `contains ### subheadings (${h3s.map((h) => h.title).join(", ")}), which are forbidden in the opening and closing sections`;
  }
  const expected = options?.expectedSubsections;
  if (expected != null && expected.length > 0) {
    const actualNorms = h3s.map((h) => normalizedSectionTitle(h.title));
    let cursor = 0;
    for (const expectedTitle of expected) {
      const target = normalizedSectionTitle(expectedTitle);
      const found = actualNorms.indexOf(target, cursor);
      if (found < 0) {
        return `missing or out-of-order ### subsection heading "${expectedTitle}"`;
      }
      cursor = found + 1;
    }
  }
  return null;
}

const STANDALONE_SOURCE_LIMITATION_PATTERN =
  /^\s*(?:#{1,6}\s+(?:source limitation|evidence limitations?|unresolved source limitations?|来源局限|证据来源局限)|\*{1,2}(?:source limitation|evidence limitations?|unresolved source limitations?|来源局限|证据来源局限)|(?:source limitation|evidence limitations?|unresolved source limitations?|来源局限|证据来源局限)\s*[:：])/imu;

export function findStandaloneSourceLimitationIssues(abstract: string, sections: WrittenSection[]): string[] {
  const issues: string[] = [];
  if (STANDALONE_SOURCE_LIMITATION_PATTERN.test(abstract)) issues.push("abstract: standalone source-limitation block");
  for (const section of sections) {
    if (STANDALONE_SOURCE_LIMITATION_PATTERN.test(section.text)) {
      issues.push(`${section.title}: standalone source-limitation block`);
    }
  }
  return issues;
}

export interface WriterSectionProseValidation {
  text: string | null;
  issue: string | null;
}

function extractFencedProseBody(content: string): { completed: string; hadStartFence: boolean } | { issue: string } {
  const proseOnly = stripHandoffFromText(content);
  const completion = new RegExp(`(?:^|[\\r\\n])${SECTION_PROSE_END}(?=$|[\\r\\n]|${HANDOFF_START})`, "u").exec(
    proseOnly,
  );
  if (completion == null) return { issue: `missing ${SECTION_PROSE_END} completion fence` };

  let completed = proseOnly.slice(0, completion.index).trim();
  const start = new RegExp(`^${SECTION_PROSE_START}\\s*$`, "mu").exec(completed);
  if (start != null) completed = completed.slice(start.index + start[0].length).trim();
  return { completed, hadStartFence: start != null };
}

export function validateWriterSectionProse(
  content: string,
  expectedTitle: string,
  options?: { forbidH3?: boolean; expectedSubsections?: readonly string[] },
): WriterSectionProseValidation {
  const extracted = extractFencedProseBody(content);
  if ("issue" in extracted) return { text: null, issue: extracted.issue };
  const { completed, hadStartFence } = extracted;

  const headings = extractMarkdownH2s(completed);
  if (headings.length > 1) {
    return { text: null, issue: `contains ${headings.length} H2 headings; exactly one is required` };
  }

  let sectionText: string;
  if (headings.length === 0) {
    if (!hadStartFence) {
      return { text: null, issue: `missing the exact H2 heading and ${SECTION_PROSE_START} fence` };
    }
    sectionText = `## ${expectedTitle}\n\n${completed}`;
  } else {
    if (!sectionHasSingleExpectedH2(completed, expectedTitle)) {
      return { text: null, issue: `H2 heading does not exactly match "${expectedTitle}"` };
    }
    sectionText = completed.slice(headings[0]!.start).trim();
  }

  const hierarchyIssue = headingHierarchyIssue(sectionText, options);
  if (hierarchyIssue != null) return { text: null, issue: hierarchyIssue };

  if (!/\[E\d+\]/u.test(sectionText)) {
    return { text: null, issue: "contains no cite-ready [E#] evidence tag" };
  }
  if (!sectionProseIsComplete(sectionText)) {
    return { text: null, issue: "body is too short or does not end with a complete sentence" };
  }
  return { text: sectionText, issue: null };
}

export function validateWriterSubsectionProse(content: string, expectedSubTitle: string): WriterSectionProseValidation {
  const extracted = extractFencedProseBody(content);
  if ("issue" in extracted) return { text: null, issue: extracted.issue };
  const { completed, hadStartFence } = extracted;

  const headings = extractMarkdownHeadings(completed);
  const topHeading = headings.find((h) => h.level <= 2);
  if (topHeading != null) {
    return {
      text: null,
      issue: `subsection contains a level-${topHeading.level} heading "${topHeading.title}"; use only a single ### heading`,
    };
  }
  const tooDeep = headings.find((h) => h.level >= 4);
  if (tooDeep != null) {
    return {
      text: null,
      issue: `subsection contains level-${tooDeep.level} heading "#### ${tooDeep.title}"; maximum heading depth is ###`,
    };
  }

  const h3s = headings.filter((h) => h.level === 3);
  if (h3s.length > 1) {
    return { text: null, issue: `subsection contains ${h3s.length} ### headings; exactly one is required` };
  }

  let subsectionText: string;
  if (h3s.length === 0) {
    if (!hadStartFence) {
      return { text: null, issue: `missing the exact ### heading and ${SECTION_PROSE_START} fence` };
    }
    subsectionText = `### ${stripSectionNumber(expectedSubTitle)}\n\n${completed}`;
  } else {
    const h3 = h3s[0]!;
    if (h3.style !== "atx" || normalizedSectionTitle(h3.title) !== normalizedSectionTitle(expectedSubTitle)) {
      return { text: null, issue: `### heading "${h3.title}" does not match "${expectedSubTitle}"` };
    }
    subsectionText = normalizeSubsectionHeading(completed.slice(h3.start).trim(), expectedSubTitle);
  }

  if (!/\[E\d+\]/u.test(subsectionText)) {
    return { text: null, issue: "contains no cite-ready [E#] evidence tag" };
  }
  if (!sectionProseIsComplete(subsectionText, 200)) {
    return { text: null, issue: "subsection body is too short or does not end with a complete sentence" };
  }
  return { text: subsectionText, issue: null };
}

export function validateChapterLeadProse(content: string, expectedTitle: string): WriterSectionProseValidation {
  const extracted = extractFencedProseBody(content);
  if ("issue" in extracted) return { text: null, issue: extracted.issue };
  const { completed, hadStartFence } = extracted;

  const h2s = extractMarkdownH2s(completed);
  if (h2s.length > 1) {
    return { text: null, issue: `chapter lead contains ${h2s.length} H2 headings; exactly one is required` };
  }

  let leadText: string;
  if (h2s.length === 0) {
    if (!hadStartFence) {
      return { text: null, issue: `missing the exact H2 heading and ${SECTION_PROSE_START} fence` };
    }
    leadText = `## ${expectedTitle}\n\n${completed}`;
  } else {
    if (!sectionHasSingleExpectedH2(completed, expectedTitle)) {
      return { text: null, issue: `H2 heading does not exactly match "${expectedTitle}"` };
    }
    leadText = completed.slice(h2s[0]!.start).trim();
  }

  const hierarchyIssue = headingHierarchyIssue(leadText, { forbidH3: true });
  if (hierarchyIssue != null) return { text: null, issue: hierarchyIssue };

  if (!/\[E\d+\]/u.test(leadText)) {
    return { text: null, issue: "contains no cite-ready [E#] evidence tag" };
  }
  if (!sectionProseIsComplete(leadText, 80)) {
    return { text: null, issue: "chapter lead is too short or does not end with a complete sentence" };
  }
  return { text: leadText, issue: null };
}

function isBilingualTermExpansion(inner: string): boolean {
  const trimmed = inner.trim();
  if (trimmed.length < 4 || /[\u3400-\u9fff=<>±%/:]/u.test(trimmed)) return false;
  if (
    /^(?:e\.g\.|i\.e\.|see|vs\.?|versus|fig\.?|table|ref\.?|et\s+al\.?|n\s*=|p\s*[<>=])/iu.test(trimmed) ||
    /\b(?:CI|HR|OR|RR|SD|SE|IQR|AUC)\b/u.test(trimmed) ||
    /(?:^|\s)\d+(?:\.\d+)?(?:\s|$)/u.test(trimmed)
  ) {
    return false;
  }
  if (/^[A-Za-z][A-Za-z0-9\s\-–'’]{2,}[,;]\s*[A-Za-z0-9\-–]{2,20}$/u.test(trimmed)) return true;
  const words = trimmed.match(/[A-Za-z]{2,}/gu) ?? [];
  return words.length >= 2 && /^[A-Za-z\s\-–'’]+$/u.test(trimmed);
}

/**
 * Remove duplicate identical CJK-preceded parenthetical English full-name expansions
 * (e.g. `（lipid nanoparticles, LNPs）`) on their 2nd+ occurrence within the same chapter,
 * leaving headings, tables, code fences, and numeric/statistical parentheses untouched.
 */
export function deduplicateChapterBilingualAbbreviations(chapterText: string): string {
  const seen = new Set<string>();
  const parts = chapterText.split(/(```[\s\S]*?```)/gu);
  const pattern =
    /([\u4e00-\u9fff\u3400-\u4dbf\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af])[ \t]*([（(])([^（）()\n]{4,120})([）)])/gu;

  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      return part
        .split("\n")
        .map((line) => {
          const trimmed = line.trimStart();
          if (trimmed.startsWith("#") || trimmed.startsWith("|")) return line;
          return line.replace(pattern, (whole, cjk: string, _open: string, inner: string) => {
            if (!isBilingualTermExpansion(inner)) return whole;
            const key = inner.trim().replace(/\s+/gu, " ").toLowerCase();
            if (!seen.has(key)) {
              seen.add(key);
              return whole;
            }
            return cjk;
          });
        })
        .join("\n");
    })
    .join("");
}

// ── Abstract checks ───────────────────────────────────────

export function abstractProseIsComplete(text: string): boolean {
  const prose = text.trim();
  if (prose.length < 200 || !/[.!?。！？]["'’”\)\]]*$/u.test(prose)) return false;
  if (/[\u3400-\u9fff]/u.test(prose)) return prose.length <= 2200;
  const words = prose.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu)?.length ?? 0;
  return words >= 120 && words <= 450;
}

const ABSTRACT_QUANTITATIVE_CLAIM_PATTERN =
  /(?:[+\-−–]?\d+(?:\.\d+)?\s*(?:%|percentage points?|events? per (?:hour|100|1,?000))|\b\d+\s+(?:of|\/)\s*\d+\b|\b\d{1,3}(?:,\d{3})+\b|\b(?:HR|OR|RR)\s*[=:]?\s*\d|\b(?:hazard|odds|risk) ratio\b|\b(?:least-squares )?mean difference\b|\bconfidence interval\b)/iu;

export function findUncitedAbstractQuantitativeClaims(text: string): string[] {
  return text
    .split(/(?<=[.!?。！？])(?:\s+|(?=[\p{L}"“‘]))/u)
    .map((sentence) => sentence.trim())
    .filter(
      (sentence) => ABSTRACT_QUANTITATIVE_CLAIM_PATTERN.test(sentence) && !canonicalCitationRegex().test(sentence),
    )
    .map((sentence) => sentence.slice(0, 220));
}

export function stripInternalCandidateIds(text: string): string {
  return text
    .replace(/\s*\(\s*(?:online|work|cand)-[A-Za-z0-9_-]+\s*\)/gu, "")
    .replace(/\b(?:online|work|cand)-[A-Za-z0-9_-]+\b/gu, "");
}
export const MAX_REVISION_SECTIONS = 6;

export interface RevisionProseValidation {
  text: string | null;
  issue: string | null;
  completedSections: number;
  noRevisions: boolean;
}

/**
 * Validate the revision agent's atomic output before it leaves the evidence-bearing context.
 * Relevance is semantic, but the output envelope is binary: no preamble, only exact existing H2s,
 * and every returned section must be complete and explicitly terminated.
 */
export function validateRevisionProse(
  content: string,
  expectedTitles: string[],
  requireChanges: boolean,
  hierarchyByTitle?: ReadonlyMap<string, HeadingHierarchyOptions>,
  maxRevisionSections = MAX_REVISION_SECTIONS,
): RevisionProseValidation {
  const trimmed = content.trim();
  if (trimmed === "NO_REVISIONS") {
    return requireChanges
      ? {
          text: null,
          issue: "NO_REVISIONS is invalid because blocking, CRITICAL, or MAJOR changes are required",
          completedSections: 0,
          noRevisions: true,
        }
      : { text: trimmed, issue: null, completedSections: 0, noRevisions: true };
  }

  const headings = extractMarkdownH2s(trimmed);
  if (headings.length === 0) {
    return {
      text: null,
      issue: `contains no complete revised section and is not exactly NO_REVISIONS`,
      completedSections: 0,
      noRevisions: false,
    };
  }
  if (trimmed.slice(0, headings[0]!.start).trim().length > 0) {
    return {
      text: null,
      issue: "contains a preamble before the first revised section",
      completedSections: 0,
      noRevisions: false,
    };
  }
  const maxSections = Math.min(expectedTitles.length, Math.max(1, maxRevisionSections));
  if (headings.length > maxSections) {
    return {
      text: null,
      issue: `contains ${headings.length} revised sections; the bounded pass allows at most ${maxSections}`,
      completedSections: 0,
      noRevisions: false,
    };
  }

  const expected = new Set(expectedTitles);
  const seen = new Set<string>();
  let cleanEnd = trimmed.length;
  for (let index = 0; index < headings.length; index++) {
    const heading = headings[index]!;
    const title = canonicalAtxH2Title(trimmed, heading.start, heading.end);
    if (heading.style !== "atx" || title == null || !expected.has(title)) {
      return {
        text: null,
        issue: `H2 heading ${title == null ? "is not canonical" : `does not exactly match an original title: "${title}"`}`,
        completedSections: index,
        noRevisions: false,
      };
    }
    if (seen.has(title)) {
      return {
        text: null,
        issue: `returns the original section "${title}" more than once`,
        completedSections: index,
        noRevisions: false,
      };
    }
    seen.add(title);

    const end = index + 1 < headings.length ? headings[index + 1]!.start : trimmed.length;
    const segment = trimmed.slice(heading.start, end).trim();
    const markers = [...segment.matchAll(new RegExp(`^${REVISION_SECTION_END}[ \\t]*\\r?$`, "gmu"))];
    if (markers.length !== 1) {
      return {
        text: null,
        issue: `section "${title}" contains ${markers.length} ${REVISION_SECTION_END} markers; exactly one is required`,
        completedSections: index,
        noRevisions: false,
      };
    }
    const marker = markers[0]!;
    const markerEnd = (marker.index ?? 0) + marker[0].length;
    const trailing = segment.slice(markerEnd).trim();
    if (trailing.length > 0) {
      // Allow a benign closing note after the final REVISION_SECTION_END (stripped below) so we do
      // not discard a complete multi-section revision over a trailing summary sentence.
      const isBenignFinalNote = index === headings.length - 1 && !/^#{2,3}\s/mu.test(trailing);
      if (!isBenignFinalNote) {
        return {
          text: null,
          issue: `section "${title}" contains text after ${REVISION_SECTION_END}`,
          completedSections: index,
          noRevisions: false,
        };
      }
      cleanEnd = heading.start + markerEnd;
    }
    const sectionText = segment.slice(0, marker.index).trim();
    const hierarchyIssue = headingHierarchyIssue(sectionText, hierarchyByTitle?.get(title));
    if (hierarchyIssue != null) {
      return {
        text: null,
        issue: `section "${title}" ${hierarchyIssue}`,
        completedSections: index,
        noRevisions: false,
      };
    }
    if (!/\[E\d+\]/u.test(sectionText)) {
      return {
        text: null,
        issue: `section "${title}" contains no cite-ready [E#] evidence tag`,
        completedSections: index,
        noRevisions: false,
      };
    }
    if (!sectionProseIsComplete(sectionText)) {
      return {
        text: null,
        issue: `section "${title}" is too short or does not end with a complete sentence`,
        completedSections: index,
        noRevisions: false,
      };
    }
  }

  return {
    text: trimmed.slice(0, cleanEnd).trim(),
    issue: null,
    completedSections: headings.length,
    noRevisions: false,
  };
}

export function revisionHeadingTitles(sections: WrittenSection[]): string[] {
  return sections.map((section) => {
    const headings = extractMarkdownH2s(section.text);
    if (headings.length !== 1) return section.title;
    return canonicalAtxH2Title(section.text, headings[0]!.start, headings[0]!.end) ?? section.title;
  });
}

export function stripKnownRevisionTransportResidue(content: string, expectedTitles: string[]): string {
  const headings = extractMarkdownH2s(content);
  const firstExactHeading = headings.find((heading) => {
    const title = canonicalAtxH2Title(content, heading.start, heading.end);
    return title != null && expectedTitles.includes(title);
  });
  if (firstExactHeading == null) return content;
  const prefix = content.slice(0, firstExactHeading.start).trim();
  // DeepSeek can serialize the closing DSML transport token into the next no-tools turn.
  // Strip only that known bounded residue before an exact original heading. Arbitrary prose
  // preambles remain invalid.
  return prefix.startsWith("</｜｜DSML｜｜tool_calls>") && prefix.length <= 500
    ? content.slice(firstExactHeading.start)
    : content;
}
