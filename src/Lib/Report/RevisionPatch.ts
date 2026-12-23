/**
 * Pure helpers for single-chapter DR revision workers: splicing subsection-level (`###`) patches
 * back into their parent `##` chapter, so a heavy chapter can be revised by returning only the
 * subsections that changed, and extracting the validated revised chapter from a worker's messages.
 */

import { extractMarkdownHeadings, type MarkdownHeading } from "@/Lib/Report/MarkdownHeadings";
import { normalizedSectionTitle } from "@/Lib/Evidence/SectionTitle";
import {
  sectionProseIsComplete,
  stripSingleSectionRevisionPreamble,
  validateSingleRevisedSection,
  type HeadingHierarchyOptions,
  type WriterSectionProseValidation,
  type WrittenSection,
} from "@/Lib/Report/SectionProse";

interface ParsedH3Block {
  title: string;
  norm: string;
  text: string;
}

interface SplitChapter {
  h2Line: string;
  title: string;
  normTitle: string;
  lead: string;
  subsections: ParsedH3Block[];
}

function splitChapterByH3(text: string): SplitChapter | null {
  const headings = extractMarkdownHeadings(text);
  const h2 = headings.find((h) => h.level === 2);
  if (h2 == null) return null;
  const h2Line = text.slice(h2.start, h2.end).replace(/(?:\r\n|\n|\r)$/u, "");
  const h3s = headings.filter((h) => h.level === 3 && h.start >= h2.end);
  const firstH3Start = h3s[0]?.start ?? text.length;
  const lead = text.slice(h2.end, firstH3Start).trim();
  const subsections: ParsedH3Block[] = h3s.map((h3, idx) => {
    const end = h3s[idx + 1]?.start ?? text.length;
    return {
      title: h3.title,
      norm: normalizedSectionTitle(h3.title),
      text: text.slice(h3.start, end).trim(),
    };
  });
  return {
    h2Line,
    title: h2.title,
    normTitle: normalizedSectionTitle(h2.title),
    lead,
    subsections,
  };
}

function topLevelHeadings(block: string): MarkdownHeading[] {
  return extractMarkdownHeadings(block).filter((h) => h.level === 2 || h.level === 3);
}

/**
 * Single-chapter adaptation of subsection patch splicing.
 *
 * Accepts either:
 * - A complete revised `##` chapter (passes through unchanged when all subsections and lead are present),
 * - A partial `##` chapter containing only the changed `###` subsection(s) (with optional revised lead), or
 * - Standalone `###` subsection patch(es) for a multi-subsection chapter without repeating the `##` heading.
 *
 * Rejects foreign or multiple `##` headings and unknown or duplicate `###` headings. Splices valid
 * partial `###` patches cleanly back into `taggedOriginalSection`, preserving untouched subsections
 * and chapter lead verbatim.
 */
export function expandSingleSectionSubsectionPatches(
  content: string,
  taggedOriginalSection: WrittenSection,
): { text: string; error: string | null } {
  const orig = splitChapterByH3(taggedOriginalSection.text);
  if (orig == null) return { text: content, error: null };

  const trimmed = content.trim();
  if (trimmed.length === 0) return { text: content, error: null };

  const headings = topLevelHeadings(trimmed);
  const first = headings[0];
  if (first == null) return { text: content, error: null };
  if (trimmed.slice(0, first.start).trim().length > 0) return { text: content, error: null };

  const h2s = headings.filter((h) => h.level === 2);
  if (h2s.length > 1) {
    return {
      text: content,
      error: `contains ${h2s.length} H2 headings; return only "${orig.title}"`,
    };
  }

  const validSubNorms = new Set(orig.subsections.map((s) => s.norm));

  if (h2s.length === 1) {
    const h2 = h2s[0];
    if (h2 == null || normalizedSectionTitle(h2.title) !== orig.normTitle) {
      return {
        text: content,
        error: `H2 heading "${h2?.title ?? ""}" does not match target section "${orig.title}"`,
      };
    }
    if (first.level === 3) {
      return {
        text: content,
        error: `contains a ### subsection heading before "## ${orig.title}"`,
      };
    }
    if (orig.subsections.length === 0) {
      return { text: trimmed, error: null };
    }

    const split = splitChapterByH3(trimmed);
    if (split == null || split.subsections.length === 0) {
      // Dropped all subsections — let validateSingleRevisedSection report missing expectedSubsections.
      return { text: trimmed, error: null };
    }

    const replacedSubs = new Map<string, string>();
    for (const sub of split.subsections) {
      if (!validSubNorms.has(sub.norm)) {
        return {
          text: content,
          error: `revised subsection "### ${sub.title}" does not match any subsection in "${orig.title}"`,
        };
      }
      if (replacedSubs.has(sub.norm)) {
        return {
          text: content,
          error: `revised subsection "### ${sub.title}" appears more than once`,
        };
      }
      replacedSubs.set(sub.norm, sub.text);
    }

    const isPartialSubPatch = split.subsections.length < orig.subsections.length;
    const omittedLead = split.lead.length === 0 && orig.lead.length > 0;
    if (!isPartialSubPatch && !omittedLead) {
      return { text: trimmed, error: null };
    }

    for (const sub of split.subsections) {
      if (!sectionProseIsComplete(sub.text, 80)) {
        return {
          text: content,
          error: `revised subsection "### ${sub.title}" is too short or does not end with a complete sentence`,
        };
      }
    }

    const mergedLead = split.lead.length > 0 ? split.lead : orig.lead;
    const parts = [
      orig.h2Line,
      ...(mergedLead.length > 0 ? [mergedLead] : []),
      ...orig.subsections.map((sub) => replacedSubs.get(sub.norm) ?? sub.text),
    ];
    return { text: parts.join("\n\n"), error: null };
  }

  // Standalone ### subsection patch(es) with no ## heading.
  if (orig.subsections.length === 0) {
    return {
      text: content,
      error: `section "${orig.title}" has no ### subsections; return the full section starting with "## ${orig.title}"`,
    };
  }

  const h3s = headings.filter((h) => h.level === 3);
  const replacedSubs = new Map<string, string>();
  for (let idx = 0; idx < h3s.length; idx++) {
    const h3 = h3s[idx];
    if (h3 == null) continue;
    const end = h3s[idx + 1]?.start ?? trimmed.length;
    const subText = trimmed.slice(h3.start, end).trim();
    const norm = normalizedSectionTitle(h3.title);
    if (!validSubNorms.has(norm)) {
      return {
        text: content,
        error: `revised subsection "### ${h3.title}" does not match any subsection in "${orig.title}"`,
      };
    }
    if (replacedSubs.has(norm)) {
      return {
        text: content,
        error: `revised subsection "### ${h3.title}" appears more than once`,
      };
    }
    if (!sectionProseIsComplete(subText, 80)) {
      return {
        text: content,
        error: `revised subsection "### ${h3.title}" is too short or does not end with a complete sentence`,
      };
    }
    replacedSubs.set(norm, subText);
  }

  const parts = [
    orig.h2Line,
    ...(orig.lead.length > 0 ? [orig.lead] : []),
    ...orig.subsections.map((sub) => replacedSubs.get(sub.norm) ?? sub.text),
  ];
  return { text: parts.join("\n\n"), error: null };
}

function validateSingleSectionCandidate(
  content: string,
  taggedOriginalSection: WrittenSection,
  expectedTitle: string,
  hierarchy?: HeadingHierarchyOptions,
): WriterSectionProseValidation {
  const stripped = stripSingleSectionRevisionPreamble(content, expectedTitle, hierarchy?.expectedSubsections);
  const expanded = expandSingleSectionSubsectionPatches(stripped, taggedOriginalSection);
  if (expanded.error != null) return { text: null, issue: expanded.error };
  return validateSingleRevisedSection(expanded.text, expectedTitle, hierarchy);
}

/** Validate the stitched `proseText` when provided (never falling back to raw continuation fragments in `messages`);
 *  otherwise scan assistant non-tool messages newest-first and accept the first message satisfying the contract. */
export function extractValidatedSingleSectionFromMessages(
  messages: Array<{ role: string; content: unknown; toolCalls?: unknown }>,
  taggedOriginalSection: WrittenSection,
  expectedTitle: string,
  hierarchy?: HeadingHierarchyOptions,
  proseText?: string,
): WriterSectionProseValidation {
  if (proseText != null) {
    return validateSingleSectionCandidate(proseText, taggedOriginalSection, expectedTitle, hierarchy);
  }
  let lastIssue = `section "${expectedTitle}" revision produced no prose response`;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== "assistant" || typeof message.content !== "string" || message.toolCalls != null) continue;
    const validation = validateSingleSectionCandidate(message.content, taggedOriginalSection, expectedTitle, hierarchy);
    if (validation.issue == null) return validation;
    if (lastIssue.endsWith("produced no prose response")) lastIssue = validation.issue;
  }
  return { text: null, issue: lastIssue };
}
