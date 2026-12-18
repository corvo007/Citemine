/** Checks on the prose a DR writer, abstract or revision pass returns: heading shape, completeness, residue. Pure. */

import type { WriterDraftSection } from "@/Types/DrCheckpoints";
import { withoutWriterFences } from "@/Lib/Report/WriterFences";
import { extractMarkdownH2s, extractMarkdownHeadings } from "@/Lib/Report/MarkdownHeadings";
import {
  CANONICAL_CITATION_ID_SOURCE,
  hasShortCitationTag,
  SHORT_TAG_BRACKET_SOURCE,
} from "@/Lib/Report/CitationRepair";
import { normalizedSectionTitle, stripSectionNumber } from "@/Lib/Evidence/SectionTitle";
import { hasUnavailableProtocolLine, stripHandoffFromText } from "@/Lib/Report/WriterHandoff";

export type WrittenSection = WriterDraftSection;

function canonicalAtxH2Title(text: string, start: number, end: number): string | null {
  const line = text.slice(start, end).replace(/(?:\r\n|\n|\r)$/u, "");
  return /^## ([^\r\n]+)$/u.exec(line)?.[1]?.trim() ?? null;
}

export function sectionHasSingleExpectedH2(text: string, expectedTitle: string): boolean {
  const headings = extractMarkdownH2s(text);
  const first = headings[0];
  const canonicalTitle =
    headings.length === 1 && first != null ? canonicalAtxH2Title(text, first.start, first.end) : null;
  return (
    headings.length === 1 &&
    first?.style === "atx" &&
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
    if (/^\|[\s:|-]+\|$/u.test(lines[i]?.trim() ?? "")) {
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
  const trailingCitationPattern = new RegExp(
    `(?:(?:${SHORT_TAG_BRACKET_SOURCE}|[［\\[]${CANONICAL_CITATION_ID_SOURCE}[］\\]])\\s*)+$`,
    "u",
  );
  const withoutTrailingCitations = body.replace(trailingCitationPattern, "").trim();
  return /[.!?。！？]["'’”*_)\]]*$/u.test(withoutTrailingCitations);
}

export function normalizeSectionHeading(text: string, index: number, title: string): string {
  const heading = `## ${Math.max(index, 0) + 1}. ${stripSectionNumber(title)}`;
  const trimmed = text.trim();
  return /^## .+$/mu.test(trimmed) ? trimmed.replace(/^## .+$/mu, () => heading) : `${heading}\n\n${trimmed}`;
}

export function normalizeSubsectionHeading(text: string, title: string): string {
  const heading = `### ${stripSectionNumber(title)}`;
  const trimmed = text.trim();
  return /^### .+$/mu.test(trimmed) ? trimmed.replace(/^### .+$/mu, () => heading) : `${heading}\n\n${trimmed}`;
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

export interface WriterSectionProseValidation {
  text: string | null;
  issue: string | null;
}

/** The prose the writer returned: its reply up to the handoff note. Whether it was cut off is the
 *  endpoint's stop reason, and the heading below decides where the section itself starts, so there
 *  is nothing here for a terminal fence to prove. */
function proseBody(content: string): string {
  return stripHandoffFromText(content).trim();
}

export function validateWriterSectionProse(
  content: string,
  expectedTitle: string,
  options?: { forbidH3?: boolean; expectedSubsections?: readonly string[] },
): WriterSectionProseValidation {
  const completed = proseBody(content);

  const headings = extractMarkdownH2s(completed);
  if (headings.length > 1) {
    return { text: null, issue: `contains ${headings.length} H2 headings; exactly one is required` };
  }

  let sectionText: string;
  const firstH2 = headings[0];
  if (firstH2 == null) {
    sectionText = `## ${expectedTitle}\n\n${completed}`;
  } else {
    if (!sectionHasSingleExpectedH2(completed, expectedTitle)) {
      return { text: null, issue: `H2 heading does not exactly match "${expectedTitle}"` };
    }
    sectionText = completed.slice(firstH2.start).trim();
  }

  const hierarchyIssue = headingHierarchyIssue(sectionText, options);
  if (hierarchyIssue != null) return { text: null, issue: hierarchyIssue };

  if (!hasShortCitationTag(sectionText)) {
    return { text: null, issue: "contains no cite-ready [E#] evidence tag" };
  }
  if (!sectionProseIsComplete(sectionText)) {
    return { text: null, issue: "body is too short or does not end with a complete sentence" };
  }
  return { text: sectionText, issue: null };
}

export function validateWriterSubsectionProse(content: string, expectedSubTitle: string): WriterSectionProseValidation {
  const completed = proseBody(content);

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
  const h3 = h3s[0];
  if (h3 == null) {
    subsectionText = `### ${stripSectionNumber(expectedSubTitle)}\n\n${completed}`;
  } else {
    if (h3.style !== "atx" || normalizedSectionTitle(h3.title) !== normalizedSectionTitle(expectedSubTitle)) {
      return { text: null, issue: `### heading "${h3.title}" does not match "${expectedSubTitle}"` };
    }
    subsectionText = normalizeSubsectionHeading(completed.slice(h3.start).trim(), expectedSubTitle);
  }

  if (!hasShortCitationTag(subsectionText)) {
    return { text: null, issue: "contains no cite-ready [E#] evidence tag" };
  }
  if (!sectionProseIsComplete(subsectionText, 200)) {
    return { text: null, issue: "subsection body is too short or does not end with a complete sentence" };
  }
  return { text: subsectionText, issue: null };
}

export function validateChapterLeadProse(content: string, expectedTitle: string): WriterSectionProseValidation {
  const completed = proseBody(content);

  const h2s = extractMarkdownH2s(completed);
  if (h2s.length > 1) {
    return { text: null, issue: `chapter lead contains ${h2s.length} H2 headings; exactly one is required` };
  }

  let leadText: string;
  const firstH2 = h2s[0];
  if (firstH2 == null) {
    leadText = `## ${expectedTitle}\n\n${completed}`;
  } else {
    if (!sectionHasSingleExpectedH2(completed, expectedTitle)) {
      return { text: null, issue: `H2 heading does not exactly match "${expectedTitle}"` };
    }
    leadText = completed.slice(firstH2.start).trim();
  }

  const hierarchyIssue = headingHierarchyIssue(leadText, { forbidH3: true });
  if (hierarchyIssue != null) return { text: null, issue: hierarchyIssue };

  if (!hasShortCitationTag(leadText)) {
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

export function stripInternalCandidateIds(text: string): string {
  return text
    .replace(/\s*\(\s*(?:online|work|cand)-[A-Za-z0-9_-]+\s*\)/gu, "")
    .replace(/\b(?:online|work|cand)-[A-Za-z0-9_-]+\b/gu, "");
}
/**
 * Strip any leading DSML transport residue, conversational preamble, or stray legacy fence lines
 * before the first ATX `## ` heading matching `expectedTitle` (via `normalizedSectionTitle`), or
 * (when `expectedSubsections` is provided and no `## ` heading is present) before the first ATX
 * `### ` heading matching one of `expectedSubsections`.
 */
export function stripSingleSectionRevisionPreamble(
  content: string,
  expectedTitle: string,
  expectedSubsections?: readonly string[],
): string {
  const cleaned = withoutWriterFences(content)
    .replace(/^[ \t]+$/gmu, "")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  const targetNorm = normalizedSectionTitle(expectedTitle);
  const headings = extractMarkdownHeadings(cleaned);
  const matchingH2 = headings.find((heading) => {
    if (heading.level !== 2 || heading.style !== "atx") return false;
    const title = canonicalAtxH2Title(cleaned, heading.start, heading.end);
    return title != null && normalizedSectionTitle(title) === targetNorm;
  });
  if (matchingH2 != null) {
    return stripHandoffFromText(cleaned.slice(matchingH2.start)).trim();
  }
  const hasAnyH2 = headings.some((heading) => heading.level === 2);
  if (!hasAnyH2 && expectedSubsections != null && expectedSubsections.length > 0) {
    const subNorms = new Set(expectedSubsections.map(normalizedSectionTitle));
    const matchingH3 = headings.find(
      (heading) =>
        heading.level === 3 && heading.style === "atx" && subNorms.has(normalizedSectionTitle(heading.title)),
    );
    if (matchingH3 != null) {
      return stripHandoffFromText(cleaned.slice(matchingH3.start)).trim();
    }
  }
  return stripHandoffFromText(cleaned).trim();
}

/**
 * Validate a single revised chapter after preamble stripping and optional subsection patch splicing.
 * Enforces one exact `## ` heading matching `expectedTitle`, valid heading hierarchy, at least one
 * `[E#]` citation tag, and complete prose ending.
 */
export function validateSingleRevisedSection(
  content: string,
  expectedTitle: string,
  hierarchy?: HeadingHierarchyOptions,
): WriterSectionProseValidation {
  const trimmed = content.trim();
  if (trimmed.length === 0) {
    return { text: null, issue: `section "${expectedTitle}" is empty` };
  }
  const headings = extractMarkdownH2s(trimmed);
  const firstH2 = headings[0];
  if (firstH2 == null) {
    return { text: null, issue: `contains no "## ${expectedTitle}" heading` };
  }
  if (headings.length > 1) {
    return {
      text: null,
      issue: `contains ${headings.length} H2 headings; return only "## ${expectedTitle}"`,
    };
  }
  if (trimmed.slice(0, firstH2.start).trim().length > 0) {
    return { text: null, issue: `contains unexpected text before "## ${expectedTitle}"` };
  }
  if (!sectionHasSingleExpectedH2(trimmed, expectedTitle)) {
    const actual = canonicalAtxH2Title(trimmed, firstH2.start, firstH2.end);
    return {
      text: null,
      issue: `H2 heading ${actual == null ? "is not canonical" : `"${actual}" does not match "${expectedTitle}"`}`,
    };
  }
  const hierarchyIssue = headingHierarchyIssue(trimmed, hierarchy);
  if (hierarchyIssue != null) {
    return { text: null, issue: `section "${expectedTitle}" ${hierarchyIssue}` };
  }
  if (hasUnavailableProtocolLine(trimmed)) {
    return {
      text: null,
      issue: `section "${expectedTitle}" contains a raw UNAVAILABLE: protocol line in prose; fold any unresolved caveat inline as scientific prose`,
    };
  }
  if (!hasShortCitationTag(trimmed)) {
    return { text: null, issue: `section "${expectedTitle}" contains no cite-ready [E#] evidence tag` };
  }
  if (!sectionProseIsComplete(trimmed)) {
    return { text: null, issue: `section "${expectedTitle}" is too short or does not end with a complete sentence` };
  }
  return { text: trimmed, issue: null };
}

export function revisionHeadingTitles(sections: WrittenSection[]): string[] {
  return sections.map((section) => {
    const headings = extractMarkdownH2s(section.text);
    const first = headings[0];
    if (headings.length !== 1 || first == null) return section.title;
    return canonicalAtxH2Title(section.text, first.start, first.end) ?? section.title;
  });
}
