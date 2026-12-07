/**
 * Pure helpers for targeted DR revision passes:
 * - Computing per-pass section cap from the model's real output token budget
 * - Splicing subsection-level (`###`) revision patches back into their parent `##` chapters
 *   so multi-subsection chapters do not overflow output token limits during revision.
 */

import { extractMarkdownHeadings, type MarkdownHeading } from "@/Lib/Report/MarkdownHeadings";
import { normalizedSectionTitle } from "@/Lib/Evidence/SectionTitle";
import { REVISION_SECTION_END } from "@/Lib/Report/WriterFences";
import {
  MAX_REVISION_SECTIONS,
  sectionProseIsComplete,
  stripKnownRevisionTransportResidue,
  validateRevisionProse,
  type HeadingHierarchyOptions,
  type RevisionProseValidation,
  type WrittenSection,
} from "@/Lib/Report/SectionProse";

const DEFAULT_OUTPUT_TOKENS = 16_384;
const CHARS_PER_TOKEN = 1.4;

/**
 * Cap how many sections one revision pass may rewrite at once based on the model's actual output
 * token budget and thinking mode, preventing truncation before REVISION_SECTION_END.
 */
export function computeRevisionSectionCap(
  sections: readonly WrittenSection[],
  opts: {
    configuredMaxTokens?: number;
    modelMaxOutputTokens?: number | null;
    /** Where this model's replies have actually been cut off, which outranks both numbers above. */
    observedMaxOutputTokens?: number | null;
    thinkingDisabled?: boolean;
  } = {},
): number {
  const hasMultiSubsectionChapters = sections.some((section) => /^### /mu.test(section.text));
  const declaredBudget = opts.configuredMaxTokens ?? opts.modelMaxOutputTokens ?? DEFAULT_OUTPUT_TOKENS;
  const tokenBudget =
    opts.observedMaxOutputTokens != null ? Math.min(declaredBudget, opts.observedMaxOutputTokens) : declaredBudget;
  // Thinking models need ~40% headroom for reasoning tokens; non-thinking runs only need ~15% for markers/variance.
  const proseBudgetShare = opts.thinkingDisabled === true ? 0.85 : 0.6;
  const safeProseChars = Math.max(4_000, Math.floor(tokenBudget * proseBudgetShare * CHARS_PER_TOKEN));
  const avgSectionChars =
    sections.length > 0 ? sections.reduce((sum, s) => sum + s.text.length, 0) / sections.length : 2_000;
  // A chapter the budget cannot hold is revised alone; asking for two of them only buys a reply cut
  // off before its first REVISION_SECTION_END, which costs the whole generation.
  const estimatedFit = Math.max(1, Math.floor(safeProseChars / Math.max(avgSectionChars, 1_500)));
  const capped = hasMultiSubsectionChapters && tokenBudget <= 20_000 ? Math.min(3, estimatedFit) : estimatedFit;
  return Math.min(MAX_REVISION_SECTIONS, capped);
}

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

interface RawPatchBlock {
  parentNorm: string | null;
  lead: string;
  subsections: ParsedH3Block[];
  rawWithoutMarker: string;
}

function parseTerminatedBlocks(content: string): { blocks: string[]; hadTrailingNonHeading: boolean } | null {
  const trimmed = content.trim();
  if (trimmed === "NO_REVISIONS" || trimmed.length === 0) return null;
  const markerRegex = new RegExp(`^${REVISION_SECTION_END}[ \\t]*\\r?$`, "gmu");
  const markers = [...trimmed.matchAll(markerRegex)];
  if (markers.length === 0) return null;

  const blocks: string[] = [];
  let cursor = 0;
  for (const marker of markers) {
    const markerStart = marker.index ?? 0;
    const block = trimmed.slice(cursor, markerStart).trim();
    if (block.length > 0) blocks.push(block);
    cursor = markerStart + marker[0].length;
  }
  const trailing = trimmed.slice(cursor).trim();
  // If trailing text opens a new heading (truncated section), do NOT splice — let validator catch truncation.
  if (trailing.length > 0 && /^#{2,3}\s/mu.test(trailing)) return null;
  return { blocks, hadTrailingNonHeading: trailing.length > 0 };
}

function topLevelHeadings(block: string): MarkdownHeading[] {
  return extractMarkdownHeadings(block).filter((h) => h.level === 2 || h.level === 3);
}

/**
 * Expand any subsection-level (`###`) revision patches back into complete `##` chapters using the
 * revision-tagged original chapters. Full-chapter outputs pass through unchanged (aside from safe
 * grouping if the model emitted two `###` patches for the same chapter).
 *
 * Returns `{ text, error }`. When `error` is non-null, the patch itself is malformed (e.g. unknown or
 * ambiguous `###` heading) and should trigger the normal correction turn.
 */
export function expandRevisionSubsectionPatches(
  content: string,
  taggedOriginalSections: readonly WrittenSection[],
): { text: string; error: string | null } {
  const parsed = parseTerminatedBlocks(content);
  if (parsed == null) return { text: content, error: null };

  const origChapters = new Map<string, SplitChapter>();
  const subToParents = new Map<string, string[]>();
  for (const section of taggedOriginalSections) {
    const split = splitChapterByH3(section.text);
    if (split == null) continue;
    origChapters.set(split.normTitle, split);
    for (const sub of split.subsections) {
      const owners = subToParents.get(sub.norm) ?? [];
      owners.push(split.normTitle);
      subToParents.set(sub.norm, owners);
    }
  }

  // Fast path: check whether ANY block is a partial/standalone subsection patch or splits one chapter across blocks.
  let needsSplicing = false;
  const seenH2 = new Set<string>();
  const patchBlocks: RawPatchBlock[] = [];

  for (const block of parsed.blocks) {
    const headings = topLevelHeadings(block);
    const first = headings[0];
    if (first == null) return { text: content, error: null };
    if (block.slice(0, first.start).trim().length > 0) return { text: content, error: null };

    if (first.level === 3) {
      // Standalone ### subsection(s) without a parent ## heading.
      if (headings.some((h) => h.level === 2)) return { text: content, error: null };
      const h3s = headings;
      const subs: ParsedH3Block[] = h3s.map((h3, idx) => ({
        title: h3.title,
        norm: normalizedSectionTitle(h3.title),
        text: block.slice(h3.start, h3s[idx + 1]?.start ?? block.length).trim(),
      }));
      let resolvedParent: string | null = null;
      for (const sub of subs) {
        const owners = subToParents.get(sub.norm) ?? [];
        if (owners.length === 0) {
          return {
            text: content,
            error: `revised subsection "### ${sub.title}" does not match any existing subsection heading`,
          };
        }
        if (owners.length > 1) {
          return {
            text: content,
            error: `revised subsection "### ${sub.title}" matches multiple chapters; include its parent ## heading above it`,
          };
        }
        const owner = owners[0] ?? null;
        if (resolvedParent != null && resolvedParent !== owner) {
          return {
            text: content,
            error: `revised subsections from different chapters were merged in one block; end each chapter with ${REVISION_SECTION_END}`,
          };
        }
        resolvedParent = owner;
      }
      needsSplicing = true;
      patchBlocks.push({ parentNorm: resolvedParent, lead: "", subsections: subs, rawWithoutMarker: block });
      continue;
    }

    // Block starts with ## heading.
    const h2s = headings.filter((h) => h.level === 2);
    if (h2s.length !== 1) return { text: content, error: null };
    const split = splitChapterByH3(block);
    if (split == null) return { text: content, error: null };
    const orig = origChapters.get(split.normTitle);
    if (orig == null) return { text: content, error: null };

    if (seenH2.has(split.normTitle)) needsSplicing = true;
    seenH2.add(split.normTitle);

    const isPartialSubPatch =
      orig.subsections.length > 0 && split.subsections.length > 0 && split.subsections.length < orig.subsections.length;
    if (isPartialSubPatch) {
      const validSubs = new Set(orig.subsections.map((s) => s.norm));
      for (const sub of split.subsections) {
        if (!validSubs.has(sub.norm)) {
          return {
            text: content,
            error: `revised subsection "### ${sub.title}" does not match any subsection in "${orig.title}"`,
          };
        }
      }
      needsSplicing = true;
    }
    patchBlocks.push({
      parentNorm: split.normTitle,
      lead: split.lead,
      subsections: split.subsections,
      rawWithoutMarker: block,
    });
  }

  if (!needsSplicing) return { text: content, error: null };

  // Merge patches per parent chapter in order of first appearance.
  const order: string[] = [];
  const grouped = new Map<string, RawPatchBlock[]>();
  for (const pb of patchBlocks) {
    if (pb.parentNorm == null) return { text: content, error: null };
    if (!grouped.has(pb.parentNorm)) {
      order.push(pb.parentNorm);
      grouped.set(pb.parentNorm, []);
    }
    grouped.get(pb.parentNorm)?.push(pb);
  }

  const rebuiltSections: string[] = [];
  for (const parentNorm of order) {
    const orig = origChapters.get(parentNorm);
    const patches = grouped.get(parentNorm);
    if (orig == null || patches == null || patches.length === 0) return { text: content, error: null };

    if (orig.subsections.length === 0) {
      // Flat chapter — keep the model's full chapter as written.
      rebuiltSections.push(`${patches[patches.length - 1]?.rawWithoutMarker ?? ""}\n${REVISION_SECTION_END}`);
      continue;
    }

    let mergedLead = orig.lead;
    const replacedSubs = new Map<string, string>();
    for (const patch of patches) {
      if (patch.lead.length > 0) mergedLead = patch.lead;
      for (const sub of patch.subsections) {
        if (!orig.subsections.some((o) => o.norm === sub.norm)) {
          return {
            text: content,
            error: `revised subsection "### ${sub.title}" does not match any subsection in "${orig.title}"`,
          };
        }
        if (!sectionProseIsComplete(sub.text, 80)) {
          return {
            text: content,
            error: `revised subsection "### ${sub.title}" is too short or does not end with a complete sentence`,
          };
        }
        replacedSubs.set(sub.norm, sub.text);
      }
    }

    const parts = [
      orig.h2Line,
      ...(mergedLead.length > 0 ? [mergedLead] : []),
      ...orig.subsections.map((sub) => replacedSubs.get(sub.norm) ?? sub.text),
    ];
    rebuiltSections.push(`${parts.join("\n\n")}\n${REVISION_SECTION_END}`);
  }

  return { text: rebuiltSections.join("\n\n"), error: null };
}

/** Scan newest-first and accept only an assistant message that satisfies the complete contract. */
export function extractValidatedRevisionFromMessages(
  messages: Array<{ role: string; content: unknown; toolCalls?: unknown }>,
  taggedOriginalSections: readonly WrittenSection[],
  expectedTitles: string[],
  requireChanges: boolean,
  hierarchyByTitle?: ReadonlyMap<string, HeadingHierarchyOptions>,
  maxRevisionSections = MAX_REVISION_SECTIONS,
): RevisionProseValidation {
  let lastIssue = "revision produced no prose response";
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== "assistant" || typeof message.content !== "string" || message.toolCalls != null) continue;
    const stripped = stripKnownRevisionTransportResidue(message.content, expectedTitles);
    const expanded = expandRevisionSubsectionPatches(stripped, taggedOriginalSections);
    if (expanded.error != null) {
      if (lastIssue === "revision produced no prose response") lastIssue = expanded.error;
      continue;
    }
    const validation = validateRevisionProse(
      expanded.text,
      expectedTitles,
      requireChanges,
      hierarchyByTitle,
      maxRevisionSections,
    );
    if (validation.issue == null) return validation;
    if (lastIssue === "revision produced no prose response") lastIssue = validation.issue;
  }
  return { text: null, issue: lastIssue, completedSections: 0, noRevisions: false };
}
