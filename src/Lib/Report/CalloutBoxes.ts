import { extractMarkdownH2s } from "@/Lib/Report/MarkdownHeadings";
import { stripSectionNumber } from "@/Lib/Evidence/SectionTitle";
import {
  canonicalCitationRegex,
  hasCitationTag,
  hasShortCitationTag,
  SHORT_TAG_BRACKET_SOURCE,
} from "@/Lib/Report/CitationRepair";
import { stripFencedCode } from "@/Lib/Report/MarkdownCode";

export const MAX_BOXES_PER_REPORT = 3;
export const MAX_BOXES_PER_SECTION = 1;
const MAX_BOX_CJK_CHARS = 500;
const MAX_BOX_WORDS = 320;

export interface CalloutBox {
  raw: string;
  prefix: "专栏" | "Box";
  number: string;
  title: string;
  body: string;
}

const CJK_CHAR = /[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/gu;

/** Matches `> **专栏 1. 标题**`, `> **专栏 N. 标题**`, `> **Box 1: Title**`, `> **专栏：标题**`, or `> **Box 1.** Title`. */
const BOX_HEADER_LINE =
  /^\s*>\s*\*\*(专栏|Box)\s*((?:\d+|[Nn#])?)\s*(?:[.．:：]\s*(.+?)\*\*|[.．:：]\s*\*\*\s*(.+?)|\*\*\s*[.．:：]\s*(.+?))\s*$/u;

function parseBoxHeader(line: string): { prefix: "专栏" | "Box"; number: string; title: string } | null {
  const match = BOX_HEADER_LINE.exec(line);
  if (match == null) return null;
  const prefix = match[1] === "Box" ? "Box" : "专栏";
  const number = match[2] ?? "";
  const title = (match[3] ?? match[4] ?? match[5] ?? "").trim();
  return title.length > 0 ? { prefix, number, title } : null;
}

/** Extract callout boxes (`> **专栏 N. ...**` / `> **Box N. ...**`) outside fenced code blocks. */
export function extractBoxes(text: string): CalloutBox[] {
  const clean = stripFencedCode(text);
  const lines = clean.split("\n");
  const boxes: CalloutBox[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!/^\s*>/u.test(lines[i] ?? "")) {
      i++;
      continue;
    }
    const start = i;
    while (i < lines.length && /^\s*>/u.test(lines[i] ?? "")) i++;
    const blockLines = lines.slice(start, i);
    const header = parseBoxHeader(blockLines[0] ?? "");
    if (header == null) continue;
    const body = blockLines
      .slice(1)
      .map((line) => line.replace(/^\s*>\s?/u, ""))
      .join("\n")
      .trim();
    boxes.push({
      raw: blockLines.join("\n"),
      prefix: header.prefix,
      number: header.number,
      title: header.title,
      body,
    });
  }
  return boxes;
}

export function countBoxes(texts: string[]): number {
  return texts.reduce((sum, text) => sum + extractBoxes(text).length, 0);
}

function comparableTitle(title: string): string {
  return stripSectionNumber(title.trim().replace(/^#+\s*/u, ""))
    .normalize("NFKC")
    .trim();
}

/** First binary invariant a callout box breaks, worded without semicolons or em-dashes for correction turns. */
export function boxRuleIssue(
  boxes: CalloutBox[],
  maxBoxes = MAX_BOXES_PER_SECTION,
  options?: { allowCanonicalCitations?: boolean },
): string | null {
  if (boxes.length > maxBoxes) {
    return `the text has ${boxes.length} callout boxes, at most ${maxBoxes} allowed here (${MAX_BOXES_PER_SECTION} per section)`;
  }
  const allowCanonical = options?.allowCanonicalCitations === true;
  for (const box of boxes) {
    if (box.body.length < 20) {
      return `the callout box "${box.title}" has no substantive body after its header line`;
    }
    if (/^\s*#{1,6}\s+/mu.test(box.body)) {
      return `the callout box "${box.title}" contains a Markdown # heading. Keep only concise prose, bold labels, or 3-5 bullet items inside the box`;
    }
    const hasCitation = allowCanonical ? hasCitationTag(box.body) : hasShortCitationTag(box.body);
    if (!hasCitation) {
      return `the callout box "${box.title}" carries no [E#] citation. Cite the sources of factual definitions, boundaries, or criteria inside the box`;
    }
    let stripped = box.body.replace(new RegExp(SHORT_TAG_BRACKET_SOURCE, "gu"), " ");
    if (allowCanonical) stripped = stripped.replace(canonicalCitationRegex(), " ");
    const cjkCount = stripped.match(CJK_CHAR)?.length ?? 0;
    const wordCount = stripped
      .replace(CJK_CHAR, " ")
      .split(/\s+/u)
      .filter((w) => w.length > 0).length;
    if (cjkCount > MAX_BOX_CJK_CHARS) {
      return `the callout box "${box.title}" is ${cjkCount} Chinese characters long (ceiling ${MAX_BOX_CJK_CHARS}). Keep a box within 200 to 380 Chinese characters and leave detailed analysis in section prose`;
    }
    if (cjkCount === 0 && wordCount > MAX_BOX_WORDS) {
      return `the callout box "${box.title}" is ${wordCount} words long (ceiling ${MAX_BOX_WORDS}). Keep a box within 130 to 240 words and leave detailed analysis in section prose`;
    }
  }
  return null;
}

/**
 * Rejects literal box numbers ("专栏 1", "Box 2") in section prose outside box headers and tables,
 * because boxes are renumbered across the report at assembly.
 */
export function inlineBoxNumberIssue(text: string): string | null {
  const clean = stripFencedCode(text);
  for (const line of clean.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) continue;
    if (parseBoxHeader(trimmed) != null) continue;
    const match = /(?:专栏\s*(?:\d+|[Nn](?![A-Za-z]))|\bBox\s+(?:\d+|[Nn])\b)/u.exec(trimmed);
    if (match != null) {
      return `the text mentions "${match[0]}" by its literal number. Refer to a callout box without a literal number (for example '见本节专栏' or 'in the accompanying box'), because boxes are renumbered at assembly`;
    }
  }
  return null;
}

/**
 * Revised sections that lost a callout box their original carried, except where the reviewer asked
 * for that. Only sections returned in `revisedText` are checked, because unchanged sections are omitted.
 */
export function boxesDroppedByRevision(
  originals: ReadonlyArray<{ title: string; text: string }>,
  revisedText: string,
  removalRequested: ReadonlySet<string> = new Set(),
): string[] {
  const headings = extractMarkdownH2s(revisedText);
  const dropped: string[] = [];
  headings.forEach((heading, index) => {
    const title = comparableTitle(revisedText.slice(heading.start, heading.end));
    const body = revisedText.slice(heading.end, headings[index + 1]?.start ?? revisedText.length);
    const original = originals.find((section) => comparableTitle(section.title) === title);
    if (original == null || removalRequested.has(title)) return;
    if (extractBoxes(original.text).length > 0 && extractBoxes(body).length === 0) dropped.push(title);
  });
  return dropped;
}

/** Sections whose required review issues mention a callout box, allowing revision to drop or fold it. */
export function sectionsWithBoxIssues(
  issues: ReadonlyArray<{ section: string; affectedSections?: string[]; problem: string; suggestedAction: string }>,
): Set<string> {
  const titles = new Set<string>();
  for (const issue of issues) {
    if (!/专栏|\bbox(?:es)?\b|信息框|callout/iu.test(`${issue.problem} ${issue.suggestedAction}`)) continue;
    for (const title of [issue.section, ...(issue.affectedSections ?? [])]) titles.add(comparableTitle(title));
  }
  return titles;
}

/** Callout box sources per section, shown to the independent reviewer. */
export function formatBoxSources(sections: ReadonlyArray<{ title: string; text: string }>): string {
  const lines: string[] = [];
  for (const section of sections) {
    for (const box of extractBoxes(section.text)) {
      lines.push(`- ${section.title}: ${box.prefix} "${box.title}"`);
      lines.push(...box.raw.split("\n").map((line) => `  ${line}`));
    }
  }
  return lines.join("\n");
}

const QUOTE_BLANK_LINE = /^\s*>\s*$/u;
const QUOTE_LIST_ITEM = /^\s*>\s*(?:[-*+]|\d+[.)])\s+/u;
const QUOTE_INDENTED_LINE = /^\s*>\s{2,}\S/u;

function normalizeCalloutBlockLines(
  blockLines: readonly string[],
  header: { prefix: "专栏" | "Box"; title: string },
  ordinal: number,
): string[] {
  const out = [`> **${header.prefix} ${ordinal}. ${header.title}**`];
  if (blockLines.length > 1 && !QUOTE_BLANK_LINE.test(blockLines[1] ?? "")) {
    out.push(">");
  }
  let inList = false;
  for (let k = 1; k < blockLines.length; k++) {
    const raw = blockLines[k] ?? "";
    if (QUOTE_BLANK_LINE.test(raw)) {
      inList = false;
      out.push(">");
    } else if (QUOTE_LIST_ITEM.test(raw)) {
      inList = true;
      out.push(raw);
    } else if (QUOTE_INDENTED_LINE.test(raw)) {
      out.push(raw);
    } else {
      // Prevent CommonMark lazy list continuation from merging a closing takeaway sentence into the last bullet.
      if (inList) {
        out.push(">");
        inList = false;
      }
      out.push(raw);
    }
  }
  return out;
}

/**
 * Renumber callout box header lines across the assembled report as `> **专栏 1. 标题**` / `> **Box 1. Title**`,
 * and ensure blank `>` separators after the header and after bullet lists so CommonMark keeps paragraphs separate.
 */
export function renumberBoxTitles(text: string): string {
  const parts = text.split(/(```[\s\S]*?```)/gu);
  let ordinal = 0;
  for (let p = 0; p < parts.length; p++) {
    if (p % 2 === 1) continue;
    const part = parts[p];
    if (part == null) continue;
    const lines = part.split("\n");
    const out: string[] = [];
    let i = 0;
    while (i < lines.length) {
      if (!/^\s*>/u.test(lines[i] ?? "")) {
        out.push(lines[i] ?? "");
        i++;
        continue;
      }
      const start = i;
      while (i < lines.length && /^\s*>/u.test(lines[i] ?? "")) i++;
      const blockLines = lines.slice(start, i);
      const header = parseBoxHeader(blockLines[0] ?? "");
      if (header == null) {
        out.push(...blockLines);
      } else {
        ordinal += 1;
        out.push(...normalizeCalloutBlockLines(blockLines, header, ordinal));
      }
    }
    parts[p] = out.join("\n");
  }
  return parts.join("");
}

export interface PlannedCalloutBox {
  sectionTitle: string;
  afterParagraphAnchor: string;
  boxMarkdown: string;
}

function normalizeAnchorText(text: string): string {
  return text
    .replace(/\[(?:E\d+|(?:ctx|meta|fda|db)-[A-Za-z0-9-]+|nct-NCT\d{8})\]/gu, "")
    .replace(/[“”]/gu, '"')
    .replace(/[‘’]/gu, "'")
    .normalize("NFKC")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
}

function splitMarkdownBlocks(text: string): string[] {
  const blocks: string[] = [];
  const lines = text.split("\n");
  let current: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/u.test(line)) {
      inFence = !inFence;
      current.push(line);
      continue;
    }
    if (!inFence && line.trim().length === 0) {
      if (current.length > 0) {
        blocks.push(current.join("\n"));
        current = [];
      }
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) blocks.push(current.join("\n"));
  return blocks;
}

function isSpliceableProseParagraph(block: string): boolean {
  const trimmed = block.trim();
  if (trimmed.length === 0) return false;
  if (trimmed.startsWith("#") || trimmed.startsWith("|") || trimmed.startsWith(">") || trimmed.startsWith("```")) {
    return false;
  }
  return true;
}

/**
 * Splice validated post-body callout boxes after their matched paragraph anchors.
 * Enforces: never in sections[0], at most MAX_BOXES_PER_SECTION per section, and at most MAX_BOXES_PER_REPORT total.
 */
export function insertCalloutBoxes<T extends { title: string; text: string }>(
  sections: readonly T[],
  plannedBoxes: readonly PlannedCalloutBox[],
  options?: { allowCanonicalCitations?: boolean },
): { sections: T[]; insertedCount: number; skippedReasons: string[] } {
  const updated = sections.map((section) => ({ ...section }));
  const skippedReasons: string[] = [];
  let totalBoxes = countBoxes(updated.map((s) => s.text));
  let insertedCount = 0;

  for (const candidate of plannedBoxes) {
    if (totalBoxes >= MAX_BOXES_PER_REPORT) {
      skippedReasons.push(`report ceiling (${MAX_BOXES_PER_REPORT}) reached before "${candidate.sectionTitle}"`);
      break;
    }
    const targetTitle = comparableTitle(candidate.sectionTitle);
    const sectionIndex = updated.findIndex((s) => comparableTitle(s.title) === targetTitle);
    if (sectionIndex < 0) {
      skippedReasons.push(`section "${candidate.sectionTitle}" not found`);
      continue;
    }
    if (sectionIndex === 0) {
      skippedReasons.push(`opening section "${candidate.sectionTitle}" cannot carry a callout box`);
      continue;
    }
    const targetSection = updated[sectionIndex];
    if (targetSection == null) continue;
    if (extractBoxes(targetSection.text).length >= MAX_BOXES_PER_SECTION) {
      skippedReasons.push(`section "${targetSection.title}" already carries a callout box`);
      continue;
    }
    const cleanBox = candidate.boxMarkdown.trim();
    const extracted = extractBoxes(cleanBox);
    if (extracted.length !== 1) {
      skippedReasons.push(`candidate for "${targetSection.title}" did not parse as a single callout box`);
      continue;
    }
    const ruleError = boxRuleIssue(extracted, MAX_BOXES_PER_SECTION, options) ?? inlineBoxNumberIssue(cleanBox);
    if (ruleError != null) {
      skippedReasons.push(`candidate for "${targetSection.title}" violated box rule: ${ruleError}`);
      continue;
    }
    const anchor = normalizeAnchorText(candidate.afterParagraphAnchor);
    if (anchor.length < 4) {
      skippedReasons.push(`anchor too short for "${targetSection.title}"`);
      continue;
    }
    const blocks = splitMarkdownBlocks(targetSection.text);
    const matchIndex = blocks.findIndex((block) => {
      if (!isSpliceableProseParagraph(block)) return false;
      const norm = normalizeAnchorText(block);
      return norm.startsWith(anchor) || (anchor.length >= 12 && norm.includes(anchor));
    });
    if (matchIndex < 0) {
      skippedReasons.push(
        `anchor "${candidate.afterParagraphAnchor.slice(0, 40)}" not found in "${targetSection.title}"`,
      );
      continue;
    }
    blocks.splice(matchIndex + 1, 0, cleanBox);
    targetSection.text = blocks.join("\n\n");
    totalBoxes++;
    insertedCount++;
  }

  return { sections: updated, insertedCount, skippedReasons };
}
