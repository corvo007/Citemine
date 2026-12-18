/**
 * Paragraph splitting and merging — ported from MinerU's para_split.py (Apache 2.0).
 *
 * Operates on ContentRegion[] with bbox + lines data. Groups adjacent text blocks,
 * detects list/index patterns, and merges blocks that belong to the same paragraph.
 * Adjacent blocks merge within one page and column. A paragraph that runs on past the bottom of a
 * column or page, or around a float, joins its continuation only on strong signals
 * (mergeContinuations); the joined region keeps its first part's page and box, where it starts.
 *
 * Key adaptation: MinerU works with block→line→span hierarchy. Our ContentRegion has
 * block→line (with optional font). We use line.text instead of span.content, and
 * line.font.size instead of span-level font analysis.
 */

import type { ContentRegion } from "@/Types/Retrieval";

// ── Constants (from MinerU) ─────────────────────────────────

const LINE_STOP_FLAG = new Set([
  ".",
  "!",
  "?",
  "\u3002",
  "\uff01",
  "\uff1f",
  ")",
  "\uff09",
  '"',
  "\u201D",
  ":",
  "\uff1a",
  ";",
  "\uff1b",
]);
const LIST_END_FLAG = new Set([".", "\u3002", ";", "\uff1b"]);

/** Layout labels that break paragraph groups (titles, equations) */
const GROUP_BREAKING_LABELS = new Set([
  "Title",
  "Section-header", // font-based detection
  "Formula", // DocLayout-YOLO
  "Abstract",
  "Caption",
]);

/** Layout labels that are text content (can be merged) */
const TEXT_LABELS = new Set(["Text", "Footnote", "text", "index", "vertical_text"]);

const CJK_RE = /[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/;

// ── Types ───────────────────────────────────────────────────

interface ParaBlock extends ContentRegion {
  /** Font-space bbox — computed from line boundaries (more precise than detection bbox) */
  bboxFs: { x1: number; y1: number; x2: number; y2: number };
  /** Block classification: text | list | index */
  blockClass: "text" | "list" | "index";
  /** Page size for ratio calculations */
  pageWidth: number;
  /** Whether lines have been merged into another block */
  linesDeleted: boolean;
}

// ── Main entry point ────────────────────────────────────────

/**
 * MinerU-style paragraph splitting: group blocks → classify lists → merge adjacent paragraphs.
 * Replaces the simplified mergeAdjacentTextBlocks.
 */
export function paraSplit(regions: ContentRegion[], defaultPageWidth?: number): ContentRegion[] {
  // Convert to ParaBlocks
  const blocks: ParaBlock[] = regions.map((r) => ({
    ...r,
    lines: [...r.lines],
    bboxFs: computeBboxFs(r),
    blockClass: "text" as const,
    pageWidth: defaultPageWidth ?? 1000,
    linesDeleted: false,
  }));

  // Run merge pipeline on text blocks only
  paraMergePage(blocks);
  mergeContinuations(blocks);

  // Convert back to ContentRegion[], removing deleted blocks
  return blocks
    .filter((b) => !b.linesDeleted)
    .map(
      ({ bboxFs: _bboxFs, blockClass: _blockClass, pageWidth: _pageWidth, linesDeleted: _linesDeleted, ...region }) =>
        region,
    );
}

// ── bbox_fs computation (from line boundaries) ──────────────

function computeBboxFs(r: ContentRegion): ParaBlock["bboxFs"] {
  if (r.lines.length === 0) return { ...r.bbox };
  return {
    x1: Math.min(...r.lines.map((l) => l.bbox.x1)),
    y1: Math.min(...r.lines.map((l) => l.bbox.y1)),
    x2: Math.max(...r.lines.map((l) => l.bbox.x2)),
    y2: Math.max(...r.lines.map((l) => l.bbox.y2)),
  };
}

// ── Block grouping (split by title/equation) ────────────────

/** Group consecutive text blocks; title/equation creates a group boundary. */
function groupBlocksByStructure(blocks: ParaBlock[]): ParaBlock[][] {
  const result: ParaBlock[][] = [];
  let currentGroup: ParaBlock[] = [];

  for (const current of blocks) {
    const previous = currentGroup[currentGroup.length - 1];
    const separates =
      !isTextBlock(current) ||
      (previous != null &&
        (previous.pageNum !== current.pageNum ||
          (previous.layoutLabel === "Footnote") !== (current.layoutLabel === "Footnote")));
    if (separates && currentGroup.length > 0) {
      result.push(currentGroup);
      currentGroup = [];
    }
    if (isTextBlock(current)) currentGroup.push(current);
  }

  if (currentGroup.length > 0) result.push(currentGroup);
  return result;
}

function isTextBlock(b: ParaBlock): boolean {
  return b.type === "text" && (TEXT_LABELS.has(b.layoutLabel) || !GROUP_BREAKING_LABELS.has(b.layoutLabel));
}

// ── List/index detection (MinerU __is_list_or_index_block) ──

function classifyBlock(block: ParaBlock): "text" | "list" | "index" {
  if (block.lines.length < 2) return "text";

  const firstLine = block.lines[0];
  const lastLine = block.lines[block.lines.length - 1];
  if (firstLine == null || lastLine == null) return "text";
  const lineHeight = firstLine.bbox.y2 - firstLine.bbox.y1;
  const blockWidth = block.bboxFs.x2 - block.bboxFs.x1;

  if (lineHeight <= 0 || blockWidth <= 0) return "text";

  let leftCloseNum = 0;
  let rightCloseNum = 0;
  let rightNotCloseNum = 0;
  let leftNotCloseNum = 0;
  let centerCloseNum = 0;
  let externalSidesNotCloseNum = 0;
  const linesText: string[] = [];

  // Detect multiple-paragraph pattern (indented first line, short last line)
  const multipleParagraph =
    firstLine.bbox.x1 - block.bboxFs.x1 > lineHeight / 2 &&
    Math.abs(lastLine.bbox.x1 - block.bboxFs.x1) < lineHeight / 2 &&
    block.bboxFs.x2 - lastLine.bbox.x2 > lineHeight;

  const blockText = block.lines.map((l) => l.text.trim()).join("");
  const isCjk = CJK_RE.test(blockText);

  for (const line of block.lines) {
    linesText.push(line.text.trim());

    const lineMidX = (line.bbox.x1 + line.bbox.x2) / 2;
    const blockMidX = (block.bboxFs.x1 + block.bboxFs.x2) / 2;

    // External sides not close (both left and right have gaps)
    if (line.bbox.x1 - block.bboxFs.x1 > 0.7 * lineHeight && block.bboxFs.x2 - line.bbox.x2 > 0.7 * lineHeight) {
      externalSidesNotCloseNum++;
    }
    // Center aligned
    if (Math.abs(lineMidX - blockMidX) < lineHeight / 2) {
      centerCloseNum++;
    }
    // Left close (aligned with block left edge)
    if (Math.abs(block.bboxFs.x1 - line.bbox.x1) < lineHeight / 2) {
      leftCloseNum++;
    } else if (line.bbox.x1 - block.bboxFs.x1 > lineHeight) {
      leftNotCloseNum++;
    }
    // Right close
    if (Math.abs(block.bboxFs.x2 - line.bbox.x2) < lineHeight) {
      rightCloseNum++;
    } else {
      const closedArea = isCjk
        ? 0.26 * blockWidth
        : blockWidth / block.pageWidth >= 0.5
          ? 0.26 * blockWidth
          : 0.36 * blockWidth;
      if (block.bboxFs.x2 - line.bbox.x2 > closedArea) {
        rightNotCloseNum++;
      }
    }
  }

  // Count numeric and end-flag patterns
  let numStartCount = 0;
  let numEndCount = 0;
  let flagEndCount = 0;
  for (const lt of linesText) {
    const tail = lt.at(-1);
    if (tail != null) {
      if (LIST_END_FLAG.has(tail)) flagEndCount++;
      if (/^\d/.test(lt)) numStartCount++;
      if (/\d$/.test(lt)) numEndCount++;
    }
  }

  const n = block.lines.length;
  const lineNumFlag = numStartCount / n >= 0.8 || numEndCount / n >= 0.8;
  const lineEndFlag = flagEndCount / n >= 0.8;

  // Index detection: mostly aligned on one side + numeric pattern
  if ((leftCloseNum / n >= 0.8 || rightCloseNum / n >= 0.8) && lineNumFlag) {
    return "index";
  }

  // Centered list: all lines centered, most have gaps on both sides
  const blockHeight = block.bboxFs.y2 - block.bboxFs.y1;
  if (
    externalSidesNotCloseNum >= 2 &&
    centerCloseNum === n &&
    externalSidesNotCloseNum / n >= 0.5 &&
    blockHeight / blockWidth > 0.4
  ) {
    return "list";
  }

  // Standard list: left-aligned + (right jagged OR end flags OR indented)
  if (leftCloseNum >= 2 && (rightNotCloseNum >= 2 || lineEndFlag || leftNotCloseNum >= 2) && !multipleParagraph) {
    return "list";
  }

  return "text";
}

/**
 * A "list group" requires all blocks to be actually classified as list/index.
 *
 * MinerU's original used `lines.length <= 3` as proxy for list detection, which works
 * when blocks have multiple lines (a group of only short blocks is unusual = list).
 * But MuPDF outputs each line as a separate block (always 1 line), so the line-count
 * heuristic would classify EVERYTHING as a list group, preventing all text merges.
 */
function isListGroup(group: ParaBlock[]): boolean {
  return group.every((b) => b.blockClass === "list" || b.blockClass === "index");
}

// ── Block merging (MinerU __merge_2_text_blocks) ────────────

/**
 * Try to merge block1 (below) into block2 (above) — MinerU's reverse-order merge.
 * Returns true if merged.
 */
/** Max chars per merged region — prevents entire pages from collapsing into one region */
const MAX_REGION_CHARS = 2000;

/**
 * One above the other in the same column: close vertically, and overlapping horizontally over most of the
 * narrower block. Columns side by side do not overlap. Equal left edges were required before 11-10, which
 * split off every paragraph's indented first line (30–40 pt in) as a sentence fragment of its own.
 */
function spatiallyAdjacent(below: ParaBlock, above: ParaBlock): boolean {
  if (below.pageNum !== above.pageNum) return false;
  const first = below.lines[0];
  const last = above.lines[above.lines.length - 1];
  if (first == null || last == null) return false;
  const height = Math.max(first.bbox.y2 - first.bbox.y1, last.bbox.y2 - last.bbox.y1);
  if (height <= 0) return false;
  const gap = first.bbox.y1 - last.bbox.y2;
  const overlap = Math.min(below.bboxFs.x2, above.bboxFs.x2) - Math.max(below.bboxFs.x1, above.bboxFs.x1);
  const narrower = Math.min(below.bboxFs.x2 - below.bboxFs.x1, above.bboxFs.x2 - above.bboxFs.x1);
  return gap >= -height * 0.2 && gap <= height * 1.6 && narrower > 0 && overlap >= narrower * 0.8;
}

function tryMergeTextBlocks(block1: ParaBlock, block2: ParaBlock): boolean {
  // A paragraph has one layout label: body text never absorbs a footnote or caption.
  if (block1.layoutLabel !== block2.layoutLabel || !spatiallyAdjacent(block1, block2)) return false;

  // Hard limit: don't merge if the receiver is already large enough
  if (block2.content.length >= MAX_REGION_CHARS) return false;

  const firstLine = block1.lines[0];
  if (firstLine == null) return false;
  const lineHeight = firstLine.bbox.y2 - firstLine.bbox.y1;
  if (lineHeight <= 0) return false;

  const block1Width = block1.bbox.x2 - block1.bbox.x1;
  const block2Width = block2.bbox.x2 - block2.bbox.x1;
  const minWidth = Math.min(block1Width, block2Width);

  // Condition 0: block1's first line must be left-aligned with block1's bboxFs
  if (Math.abs(block1.bboxFs.x1 - firstLine.bbox.x1) >= lineHeight / 2) return false;

  const lastLine = block2.lines[block2.lines.length - 1];
  if (lastLine == null) return false;
  const lastText = lastLine.text.trim();
  const firstText = firstLine.text.trim();
  const lastChar = lastText.at(-1);
  const firstChar = firstText[0];
  if (lastChar == null || firstChar == null) return false;

  // Line fill analysis: a strictly full line (gap < 0.3× lineHeight) means the text
  // continues — the line break is just typesetting, not a paragraph boundary.
  const rightGap = Math.abs(block2.bboxFs.x2 - lastLine.bbox.x2);
  const strictlyFull = rightGap < lineHeight * 0.3;
  const reachesMargin = rightGap < lineHeight;

  // Relax conditions 2, 4, 5 when the previous line is strictly full:
  // - A full line ending with "." is a mid-paragraph sentence end (condition 2)
  // - A full line followed by "The..." is a new sentence, not a new paragraph (condition 5)
  // - A full line followed by "2024..." is an embedded number, not a list item (condition 4)
  // Also relax for CJK context and hyphenated continuations.
  const prevEndsCjk = CJK_RE.test(lastChar);
  const prevEndsHyphen = lastChar === "-" || lastChar === "\u2010" || lastChar === "\u2011";
  const relaxDigitUpper = strictlyFull || prevEndsCjk || prevEndsHyphen;

  if (
    // 1. Previous block's last line reaches the right margin
    reachesMargin &&
    // 2. No sentence terminator — skipped for strictly full lines
    (strictlyFull || !LINE_STOP_FLAG.has(lastChar)) &&
    // 3. Width difference within bounds, unless the next block carries on the sentence: a paragraph's
    //    short last line, boxed on its own, starts lowercase after a line with no terminator
    (Math.abs(block1Width - block2Width) < minWidth || (!LINE_STOP_FLAG.has(lastChar) && /\p{Ll}/u.test(firstChar))) &&
    // 4. Next block doesn't start with digit (relaxed when prev line is full / CJK / hyphen)
    (relaxDigitUpper || !/\d/.test(firstChar)) &&
    // 5. Next block doesn't start with uppercase (relaxed when prev line is full / CJK / hyphen)
    (relaxDigitUpper || !/[A-Z]/.test(firstChar))
  ) {
    // Merge: block1's lines go into block2
    block2.lines.push(...block1.lines);
    block2.content = block2.content + " " + block1.content;
    if (block1.sourceLinks != null) block2.sourceLinks = [...(block2.sourceLinks ?? []), ...block1.sourceLinks];
    // Expand block2's bbox
    block2.bbox = {
      x1: Math.min(block2.bbox.x1, block1.bbox.x1),
      y1: Math.min(block2.bbox.y1, block1.bbox.y1),
      x2: Math.max(block2.bbox.x2, block1.bbox.x2),
      y2: Math.max(block2.bbox.y2, block1.bbox.y2),
    };
    block2.bboxFs = computeBboxFs(block2);
    // Mark block1 as deleted
    block1.lines = [];
    block1.linesDeleted = true;
    return true;
  }
  return false;
}

// ── Paragraphs that run on across a column, page or float ──

/** Body text: a paragraph runs on only from body text into body text. */
const BODY_LABELS = new Set(["Text", "text"]);

/** Placed by the typesetter, not where the sentence breaks: a paragraph runs on past them. */
function isFloat(b: ParaBlock): boolean {
  return b.type !== "text" || b.layoutLabel === "Caption" || b.layoutLabel === "Footnote";
}

/**
 * Join a paragraph to its continuation in the next column, on the next page or after a figure or table
 * set into it. In reading order, floats between them are passed over; a heading, formula, abstract,
 * reference or list item ends the paragraph. Only strong signals join (continuesInto): before 10-20 a
 * looser rule merged across columns and pages and joined unrelated blocks.
 */
function mergeContinuations(blocks: ParaBlock[]): void {
  // `head` receives the paragraph; `tail` is its last physical block, whose last line is checked.
  let head: ParaBlock | null = null;
  let tail: ParaBlock | null = null;
  for (const block of blocks) {
    if (block.linesDeleted || isFloat(block)) continue;
    // Not blockClass: a block that opens with a continuation (first line unindented) and holds more
    // paragraphs after it (indented first lines, short last lines) reads as a list to classifyBlock.
    if (block.type !== "text" || !BODY_LABELS.has(block.layoutLabel)) {
      head = tail = null;
      continue;
    }
    if (head != null && tail != null && continuesInto(tail, block)) {
      appendContinuation(head, block);
      tail = block;
      continue;
    }
    head = tail = block;
  }
}

/**
 * `before`'s last line fills the line and stops mid-sentence, and `after` starts its unindented first
 * line with a lowercase letter. Blocks next to each other in one column were already decided above.
 * What the 300-paper evaluation showed joining wrongly, and is ruled out: a narrow side block before it
 * (a DOI line, a keyword list, a figure link) and figure panel letters ("c"). Not ruled out: a box set
 * between a paragraph and its continuation that starts lowercase ("eLife digest …", 2 of ~1,400 joins).
 */
function continuesInto(before: ParaBlock, after: ParaBlock): boolean {
  if (before.lines.length < 2 || after.lines.length === 0 || spatiallyAdjacent(after, before)) return false;
  const lastLine = before.lines[before.lines.length - 1];
  const firstLine = after.lines[0];
  if (lastLine == null || firstLine == null) return false;
  const lastHeight = lastLine.bbox.y2 - lastLine.bbox.y1;
  const firstHeight = firstLine.bbox.y2 - firstLine.bbox.y1;
  if (lastHeight <= 0 || firstHeight <= 0) return false;
  const lastText = lastLine.text.trim();
  const firstText = firstLine.text.trim();
  const lastChar = lastText.at(-1);
  if (lastChar == null || firstText.length === 0) return false;
  const fillsLine = Math.abs(before.bboxFs.x2 - lastLine.bbox.x2) < lastHeight;
  const midSentence = !LINE_STOP_FLAG.has(lastChar);
  const unindented = Math.abs(after.bboxFs.x1 - firstLine.bbox.x1) < firstHeight / 2;
  if (!fillsLine || !midSentence || !unindented || !/^\p{Ll}/u.test(firstText)) return false;
  // A paragraph's part is a full column: not much narrower than what carries it on.
  const beforeWidth = before.bboxFs.x2 - before.bboxFs.x1;
  const afterWidth = after.bboxFs.x2 - after.bboxFs.x1;
  if (beforeWidth < afterWidth * 0.7) return false;
  // A one-line continuation is words, not a figure's panel letter.
  return after.lines.length > 1 || (firstText.match(/\p{L}/gu)?.length ?? 0) >= 3;
}

/**
 * The continuation's lines join the paragraph; across pages the box stays the first page's. `next`
 * keeps its lines (it is dropped from the output by its flag): the paragraph's next part is checked
 * against its last line.
 */
function appendContinuation(head: ParaBlock, next: ParaBlock): void {
  head.lines.push(...next.lines);
  head.content = `${head.content} ${next.content}`;
  if (next.sourceLinks != null) head.sourceLinks = [...(head.sourceLinks ?? []), ...next.sourceLinks];
  if (next.pageNum === head.pageNum) {
    head.bbox = {
      x1: Math.min(head.bbox.x1, next.bbox.x1),
      y1: Math.min(head.bbox.y1, next.bbox.y1),
      x2: Math.max(head.bbox.x2, next.bbox.x2),
      y2: Math.max(head.bbox.y2, next.bbox.y2),
    };
  }
  next.linesDeleted = true;
}

/** Merge contiguous list blocks on the same page/column. */
function mergeListBlocks(block1: ParaBlock, block2: ParaBlock): void {
  if (!spatiallyAdjacent(block1, block2)) return;
  block2.lines.push(...block1.lines);
  block2.content = block2.content + "\n" + block1.content;
  if (block1.sourceLinks != null) block2.sourceLinks = [...(block2.sourceLinks ?? []), ...block1.sourceLinks];
  block2.bbox = computeBboxFs(block2);
  block2.bboxFs = block2.bbox;
  block1.lines = [];
  block1.linesDeleted = true;
}

// ── Main merge orchestration (MinerU __para_merge_page) ─────

function paraMergePage(blocks: ParaBlock[]): void {
  const groups = groupBlocksByStructure(blocks);

  for (const group of groups) {
    if (group.length === 0) continue;

    // Classify each block as text/list/index
    for (const block of group) {
      block.blockClass = classifyBlock(block);
    }

    if (group.length <= 1) continue;

    const listGroup = isListGroup(group);

    // Reverse-order merge (MinerU's approach: merge current into previous)
    for (let i = group.length - 1; i > 0; i--) {
      const current = group[i];
      const prev = group[i - 1];
      if (current == null || prev == null) continue;

      if (current.linesDeleted || prev.linesDeleted) continue;

      if (current.blockClass === "text" && prev.blockClass === "text" && !listGroup) {
        tryMergeTextBlocks(current, prev);
      } else if (
        (current.blockClass === "list" && prev.blockClass === "list") ||
        (current.blockClass === "index" && prev.blockClass === "index")
      ) {
        mergeListBlocks(current, prev);
      }
    }
  }
}
