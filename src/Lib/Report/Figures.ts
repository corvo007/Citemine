import { validateMermaidSyntax } from "@/Lib/Report/Mermaid";
import { FIGURE_PLAN_TYPES, MAX_FIGURES_PER_REPORT } from "@/Types/DeepResearch";
import { extractMarkdownH2s } from "@/Lib/Report/MarkdownHeadings";
import { stripSectionNumber } from "@/Lib/Evidence/SectionTitle";
import { canonicalCitationRegex, hasCitationTag } from "@/Lib/Report/CitationRepair";
import { fencedCodeBlocks, stripFencedCode } from "@/Lib/Report/MarkdownCode";

export { MAX_FIGURES_PER_REPORT };

/**
 * Figures in a DR report are Mermaid code blocks followed by a caption paragraph. Code checks the
 * binary rules here, syntax, whitelist, size, caption with citations, and leaves "should this be a
 * figure" to the writer and the reviewer (docs/research/2026-10-25-dr-figures-mermaid-evaluation.md §5).
 */

/** Diagram keywords a section may use: the planned types plus `graph`, the flowchart keyword's alias.
 *  No numeric charts yet: their data points would each need a citation. */
export const FIGURE_TYPES = [...FIGURE_PLAN_TYPES, "graph"] as const;
export const MAX_FIGURES_PER_SECTION = 1;
const MAX_NODES = 12;
const MAX_TIMELINE_PERIODS = 6;
const MAX_LABEL_CHARS = 24;

export interface ReportFigure {
  code: string;
  /** The paragraph right after the code block, or null when the block is followed by anything else. */
  caption: string | null;
  /** First keyword of the diagram, such as "flowchart". */
  keyword: string;
  /** Character offset where the Mermaid fence starts in the source text. */
  start: number;
  /** Character offset right after the fence, or right after its caption line when present. */
  end: number;
}

const FENCE = /```mermaid[^\n]*\n([\s\S]*?)\n```[ \t]*(?:\n|$)/gu;
const CAPTION = /^[*_]*(?:图|Figure|Fig\.)(?:\s*(?:\d+|[Nn#])(?=[*_]*[.．:：\s]|$)|\s*(?=[*_]*[.．:：]))/u;
const SHORT_TAG = /[［\[]E\d+[］\]]/u;
/**
 * A node id that is a short tag: "E1" standing outside any quoted label, at a line start or after an
 * edge ("A --> E1", "E1 & E2"), followed by a node shape, an edge, "&" or the line end.
 */
const NODE_ID_SHAPED_LIKE_TAG = /(?:^\s*|[>|&-]\s*)E\d+\s*(?=[[({>]|--|==|-\.|&|$)/mu;

export function extractFigures(text: string): ReportFigure[] {
  const figures: ReportFigure[] = [];
  for (const block of fencedCodeBlocks(text)) {
    const lang = block.info.split(/\s+/u)[0]?.toLowerCase() ?? "";
    if (lang !== "mermaid") continue;
    const afterFence = text.slice(block.end);
    const leadingBlanks = /^\s*\n/u.exec(afterFence)?.[0] ?? "";
    const lineStart = block.end + leadingBlanks.length;
    const newline = text.indexOf("\n", lineStart);
    const rawLine = text.slice(lineStart, newline < 0 ? text.length : newline);
    const trimmedLine = rawLine.trim();
    const hasCaption = CAPTION.test(trimmedLine);
    const caption = hasCaption ? trimmedLine : null;
    const end = hasCaption ? (newline < 0 ? text.length : newline + 1) : block.end;
    const keyword = block.code.trim().split(/\s+/u)[0] ?? "";
    figures.push({ code: block.code, caption, keyword, start: block.start, end });
  }
  return figures;
}

/** Count figures across texts, for the per-report budget shown to each section writer. */
export function countFigures(texts: string[]): number {
  return texts.reduce((sum, text) => sum + extractFigures(text).length, 0);
}

function timelinePeriodLines(code: string): string[] {
  return code
    .split("\n")
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^(?:title|section)\b/iu.test(line) && line.includes(":"));
}

function labelsOf(code: string, keyword: string): string[] {
  if (keyword === "flowchart" || keyword === "graph") {
    return [...code.matchAll(/[\[({]+"?([^\]"})]+)"?[\])}]+/gu)].map((m) => m[1]?.trim() ?? "");
  }
  if (keyword === "timeline") {
    return timelinePeriodLines(code)
      .flatMap((line) => line.split(":").slice(1))
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
  }
  return [...code.matchAll(/^\s*([^:\n]+):\s*\[/gmu)].map((m) => m[1]?.trim() ?? "");
}

function nodeCount(code: string, keyword: string): number {
  if (keyword === "flowchart" || keyword === "graph") {
    const ids = new Set(
      [...code.matchAll(/(?:^|[\s>|-])([A-Za-z_][\w-]*)\s*(?=[\[({]|\s*-->|\s*---|\s*==>|$)/gmu)].map(
        (m) => m[1] ?? "",
      ),
    );
    ids.delete("flowchart");
    ids.delete("graph");
    return ids.size;
  }
  return labelsOf(code, keyword).length;
}

const QUADRANT_POINT = /^\s*([^:\n]+):\s*\[\s*([\d.]+)\s*,\s*([\d.]+)\s*\]/gmu;
const QUADRANT_MARGIN = 0.1;
const QUADRANT_LABEL_CHARS = 10;

/**
 * A quadrant point's label is centred under the point with no box, so a point near the frame pushes
 * its label over the axis labels (seen in the BNCT replay at x = 0.10 and 0.95). Points keep a margin
 * from the frame and their labels stay short; the caption explains.
 */
function quadrantPointIssue(code: string): string | null {
  const seenBaseLabels = new Map<string, string>();
  // Mermaid draws a point's label exactly as written, quotation marks included, so they count
  // against the width. Naming every over-long label at once, and the quotes where they are what
  // pushed a label over, is what lets one correction turn fix the figure: shortening the names
  // alone left "“comPASS队列”" at 11 characters twice in the 12-07 replay.
  const tooLong = [...code.matchAll(QUADRANT_POINT)]
    .map((match) => match[1]?.trim() ?? "")
    .filter((label) => label.length > QUADRANT_LABEL_CHARS);
  if (tooLong.length > 0) {
    const quoted = tooLong.filter((label) => /^["'“”„«].*["'“”„»]$/u.test(label));
    return (
      `${tooLong.map((label) => `the quadrant point "${label}" (${label.length} characters)`).join(", ")} ` +
      `${tooLong.length > 1 ? "are" : "is"} longer than ${QUADRANT_LABEL_CHARS} characters. A point label sits under ` +
      `the point without a box, so name the point in a word or two and explain in the caption.` +
      (quoted.length > 0
        ? ` Mermaid prints the quotation marks around ${quoted.join(", ")}, which count toward the limit: drop them.`
        : "")
    );
  }
  for (const match of code.matchAll(QUADRANT_POINT)) {
    const label = match[1]?.trim() ?? "";
    const x = Number(match[2]);
    const y = Number(match[3]);
    if (x < QUADRANT_MARGIN || x > 1 - QUADRANT_MARGIN || y < QUADRANT_MARGIN || y > 1 - QUADRANT_MARGIN) {
      return `the quadrant point "${label}" at [${match[2]}, ${match[3]}] sits closer than ${QUADRANT_MARGIN} to the frame, where its label overlaps the axis. Keep both coordinates between ${QUADRANT_MARGIN} and ${1 - QUADRANT_MARGIN}`;
    }
    const base = label
      .normalize("NFKC")
      .replace(/[\s\d()（）-]+$/u, "")
      .toLowerCase();
    if (base.length >= 2) {
      const prior = seenBaseLabels.get(base);
      if (prior != null && prior !== label) {
        return `quadrant point "${label}" clones existing label "${prior}". Do not duplicate points by appending numbers or symbols, and place each distinct entity once`;
      }
      seenBaseLabels.set(base, label);
    }
  }
  return null;
}

/** The first rule a figure breaks, worded for the writer's correction turn, or null. */
export function figureRuleIssue(figures: ReportFigure[], maxFigures = MAX_FIGURES_PER_SECTION): string | null {
  if (figures.length > maxFigures) {
    return `the text has ${figures.length} figures, at most ${maxFigures} here (${MAX_FIGURES_PER_SECTION} per section)`;
  }
  for (const figure of figures) {
    if (!(FIGURE_TYPES as readonly string[]).includes(figure.keyword)) {
      return `figure type "${figure.keyword}" is not allowed, use one of ${FIGURE_TYPES.join(", ")}`;
    }
    // A short tag in the code would be read as a citation, and so would a node whose id is one ("E1" or
    // E1["…"]). Words in a label stay legal: "E3 ligase" is the field's own term (12-05: a revision
    // looped between this rule and the label length limit until the run failed).
    if (
      SHORT_TAG.test(figure.code) ||
      canonicalCitationRegex().test(figure.code) ||
      NODE_ID_SHAPED_LIKE_TAG.test(figure.code)
    ) {
      return "a citation tag, or a node id shaped like one (E1, E2…), appears inside the diagram code. Cite in the caption and name nodes otherwise";
    }
    if (figure.caption == null) {
      return "the figure has no caption paragraph right after its code block (start it with 图 N. or Figure N.)";
    }
    if (!hasCitationTag(figure.caption)) {
      return "the figure caption carries no [E#] citation. Every fact the figure shows needs its source in the caption";
    }
    const nodes = nodeCount(figure.code, figure.keyword);
    if (nodes > MAX_NODES)
      return `the figure has ${nodes} nodes, at most ${MAX_NODES} (otherwise it belongs in a table)`;
    if (figure.keyword === "timeline") {
      // A line that opens with ":" continues the period above it with another event.
      const periods = timelinePeriodLines(figure.code).filter((line) => !line.startsWith(":")).length;
      if (periods > MAX_TIMELINE_PERIODS) {
        return `the timeline has ${periods} time-period columns, at most ${MAX_TIMELINE_PERIODS} fit legibly across a page (stack coeval events on one period line with "period : event 1 : event 2", or select the ${MAX_TIMELINE_PERIODS} decisive milestones)`;
      }
    }
    const longLabel = labelsOf(figure.code, figure.keyword).find((label) => label.length > MAX_LABEL_CHARS);
    if (longLabel != null) {
      return `the label "${longLabel}" is longer than ${MAX_LABEL_CHARS} characters. A label names a thing, and the caption explains it`;
    }
    if (figure.keyword === "quadrantChart") {
      const pointIssue = quadrantPointIssue(figure.code);
      if (pointIssue != null) return pointIssue;
    }
  }
  return null;
}

/** Rules first, then Mermaid's parser. Returns the first problem found, or null when every figure is valid. */
export async function validateFigures(text: string, maxFigures = MAX_FIGURES_PER_SECTION): Promise<string | null> {
  const figures = extractFigures(text);
  const ruleIssue = figureRuleIssue(figures, maxFigures);
  if (ruleIssue != null) return ruleIssue;
  for (const figure of figures) {
    const syntax = await validateMermaidSyntax(figure.code);
    if (!syntax.ok) return `the Mermaid diagram does not parse (${syntax.error})`;
  }
  return null;
}

/** The planned figure's ordinal in the report (Figure 1, 2, 3), across top-level sections and subsections. */
export function plannedFigureNumber<T extends { figure?: unknown; subsections?: ReadonlyArray<{ figure?: unknown }> }>(
  sections: readonly T[],
  section: T,
): number | null {
  if (section.figure == null) return null;
  const targetIdx = sections.indexOf(section);
  if (targetIdx < 0) return null;
  let ordinal = 0;
  for (let i = 0; i <= targetIdx; i++) {
    const candidate = sections[i];
    if (candidate == null) continue;
    if (candidate.subsections != null && candidate.subsections.length > 0) {
      for (const sub of candidate.subsections) if (sub.figure != null) ordinal++;
    } else if (candidate.figure != null) {
      ordinal++;
    }
  }
  return ordinal;
}

/** Section titles compared without their assembly number, so "4. 微分布" and "微分布" are one section. */
export function comparableFigureTitle(title: string): string {
  return stripSectionNumber(title.trim().replace(/^#+\s*/u, ""))
    .normalize("NFKC")
    .trim();
}

/**
 * Revised sections that lost a figure their original carried, except where the reviewer asked for
 * that: a revision edits prose and must not silently remove a figure, but removing one the reviewer
 * judged redundant is the fix. `removalRequested` holds the comparable titles of such sections.
 */
export function figuresDroppedByRevision(
  originals: Array<{ title: string; text: string }>,
  revisedText: string,
  removalRequested: Set<string> = new Set(),
): string[] {
  const headings = extractMarkdownH2s(revisedText);
  const dropped: string[] = [];
  headings.forEach((heading, index) => {
    const title = comparableFigureTitle(revisedText.slice(heading.start, heading.end));
    const body = revisedText.slice(heading.end, headings[index + 1]?.start ?? revisedText.length);
    const original = originals.find((section) => comparableFigureTitle(section.title) === title);
    if (original == null || removalRequested.has(title)) return;
    if (extractFigures(original.text).length > 0 && extractFigures(body).length === 0) dropped.push(title);
  });
  return dropped;
}

/** Sections whose required review issues speak about a figure; a revision may drop their figure. */
export function sectionsWithFigureIssues(
  issues: Array<{ section: string; affectedSections?: string[]; problem: string; suggestedAction: string }>,
): Set<string> {
  const titles = new Set<string>();
  for (const issue of issues) {
    if (!/图|figure|diagram|mermaid/iu.test(`${issue.problem} ${issue.suggestedAction}`)) continue;
    for (const title of [issue.section, ...(issue.affectedSections ?? [])]) titles.add(comparableFigureTitle(title));
  }
  return titles;
}

const CAPTION_NUMBER = /^(\s*[*_]*)(图|Figure|Fig\.)(?:\s*(?:\d+|[Nn#])(?=[*_]*[.．:：\s]|$)|\s*(?=[*_]*[.．:：]))/u;

/**
 * Number figure captions 1, 2, 3 in order of appearance. Sections are written and revised one at a
 * time, so a removed or added figure would otherwise leave gaps; the prose refers to figures by what
 * they show, never by number, for the same reason.
 */
export function renumberFigureCaptions(text: string): string {
  let ordinal = 0;
  let cursor = 0;
  let out = "";
  for (const match of text.matchAll(FENCE)) {
    const fenceEnd = match.index + match[0].length;
    const blank = /^\s*\n/u.exec(text.slice(fenceEnd))?.[0] ?? "";
    const lineStart = fenceEnd + blank.length;
    const newline = text.indexOf("\n", lineStart);
    const line = text.slice(lineStart, newline < 0 ? text.length : newline);
    if (!CAPTION.test(line.trim())) continue;
    ordinal += 1;
    out += text.slice(cursor, lineStart) + line.replace(CAPTION_NUMBER, `$1$2 ${ordinal}`);
    cursor = lineStart + line.length;
  }
  return out + text.slice(cursor);
}

/** Figure sources and captions per section, for the reviewer's figure checks. */
export function formatFigureSources(sections: Array<{ title: string; text: string }>): string {
  const lines: string[] = [];
  for (const section of sections) {
    for (const figure of extractFigures(section.text)) {
      lines.push(`- ${section.title}: ${figure.keyword}, ${nodeCount(figure.code, figure.keyword)} nodes`);
      lines.push(`  caption: ${figure.caption ?? "(none)"}`);
      lines.push("  ```", ...figure.code.split("\n").map((line) => `  ${line}`), "  ```");
    }
  }
  return lines.join("\n");
}

export function hasMarkdownTable(text: string): boolean {
  const clean = stripFencedCode(text);
  const tableRegex = /^[ \t]*\|[^\n]+\|\s*\n[ \t]*\|[\s:|-]+\|\s*\n(?:[ \t]*\|[^\n]+\|\s*(?:\n|$))+/mu;
  return tableRegex.test(clean);
}

/**
 * Checks if prose sentences contain literal table references like "表 1", "表 2", "Table 1".
 * Tables are renumbered across the entire report at assembly, so prose must refer to them
 * relatively (e.g. "下表" or "the table below") or by the dimensions compared.
 */
export function inlineTableNumberIssue(text: string): string | null {
  const clean = stripFencedCode(text);
  const lines = clean.split("\n");
  const captionOrTableRegex =
    /^\s*(?:[*_]{2})?(?:表|Table)\s*(?:(?:\d+|[Nn#])(?=[*_]*[.．:：\s]|$)|(?=[*_]*[.．:：]))/iu;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) continue;
    if (captionOrTableRegex.test(trimmed)) continue;
    // Match literal table references like "表 1", "表 N", "Table 1", "Table N" while avoiding "Table of"
    // and the words 发表 / 代表 before a count ("发表 12 篇", "代表 3 种").
    const match = /(?:(?<![发代])表\s*(?:\d+|[Nn](?![A-Za-z]))|\bTable\s+(?:\d+|[Nn]\b))/u.exec(trimmed);
    if (match != null) {
      return `the text mentions "${match[0]}" by its literal number. Refer to a table without a literal number (for example '下表' or 'the table below'), because tables are renumbered at assembly`;
    }
  }
  return null;
}

/**
 * Revised sections that lost a Markdown table their original carried, except where the reviewer asked
 * for that. Only sections returned in `revisedText` are checked, because unchanged sections are omitted.
 */
export function tablesDroppedByRevision(
  originals: Array<{ title: string; text: string }>,
  revisedText: string,
  removalRequested: Set<string> = new Set(),
): string[] {
  const headings = extractMarkdownH2s(revisedText);
  const dropped: string[] = [];
  headings.forEach((heading, index) => {
    const title = comparableFigureTitle(revisedText.slice(heading.start, heading.end));
    const body = revisedText.slice(heading.end, headings[index + 1]?.start ?? revisedText.length);
    const original = originals.find((section) => comparableFigureTitle(section.title) === title);
    if (original == null || removalRequested.has(title)) return;
    if (hasMarkdownTable(original.text) && !hasMarkdownTable(body)) dropped.push(title);
  });
  return dropped;
}

/**
 * Sections whose required review issues speak about a table; a revision may drop or adjust their table.
 */
export function sectionsWithTableIssues(
  issues: Array<{ section: string; affectedSections?: string[]; problem: string; suggestedAction: string }>,
): Set<string> {
  const titles = new Set<string>();
  for (const issue of issues) {
    if (!/表|table/iu.test(`${issue.problem} ${issue.suggestedAction}`)) continue;
    for (const title of [issue.section, ...(issue.affectedSections ?? [])]) titles.add(comparableFigureTitle(title));
  }
  return titles;
}

const GFM_TABLE_ROW = /^[ \t]*\|[^\n]+\|[ \t]*$/u;
const GFM_TABLE_SEP = /^[ \t]*\|[\s:|-]+\|[ \t]*$/u;

/**
 * Checks that every standard GFM Markdown table has a standalone caption line matching
 * TABLE_CAPTION_REGEX immediately above it (**表 1. 标题** or **Table 1. Title**),
 * so renumberTableCaptions numbers every table consistently at final assembly.
 */
export function missingTableCaptionIssue(text: string): string | null {
  const lines = stripFencedCode(text).split("\n");
  for (let i = 0; i + 2 < lines.length; i++) {
    const header = lines[i] ?? "";
    const sep = lines[i + 1] ?? "";
    const firstRow = lines[i + 2] ?? "";
    if (!GFM_TABLE_ROW.test(header) || !GFM_TABLE_SEP.test(sep) || !GFM_TABLE_ROW.test(firstRow)) continue;
    let prevIdx = i - 1;
    while (prevIdx >= 0 && (lines[prevIdx]?.trim() ?? "").length === 0) prevIdx--;
    const prev = prevIdx >= 0 ? (lines[prevIdx] ?? "") : "";
    if (!TABLE_CAPTION_REGEX.test(prev)) {
      return "every Markdown table must have a standalone bold caption line immediately above it (**表 1. <标题>** or **Table 1. <Title>**); add the caption line directly above the table";
    }
    // Advance past the rest of this table's rows.
    let end = i + 2;
    while (end < lines.length && GFM_TABLE_ROW.test(lines[end] ?? "")) end++;
    i = end - 1;
  }
  return null;
}

const TABLE_CAPTION_REGEX =
  /^\s*(?:[*_]{2})?(表|Table)\s*(?:\d+|[Nn#])?\s*(?:[*_]{2})?\s*[.．:：]\s*(?:[*_]{2})?\s*(.+?)(?:[*_]{2})?\s*$/u;

/**
 * Renumbers Markdown table captions across the report as **表 1. 标题** / **Table 1. Title**,
 * including unnumbered captions and literal `N` / `#` placeholders copied from prompt examples.
 */
export function renumberTableCaptions(text: string): string {
  const parts = text.split(/(```[\s\S]*?```)/gu);
  let ordinal = 0;
  for (let p = 0; p < parts.length; p++) {
    if (p % 2 === 1) continue;
    const part = parts[p];
    if (part == null) continue;
    const lines = part.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line == null) continue;
      const match = TABLE_CAPTION_REGEX.exec(line);
      if (match != null) {
        ordinal += 1;
        const prefix = match[1] === "Table" ? "Table" : "表";
        const title = (match[2] ?? "").trim();
        lines[i] = `**${prefix} ${ordinal}. ${title}**`;
      }
    }
    parts[p] = lines.join("\n");
  }
  return parts.join("");
}
