import { validateMermaidSyntax } from "@/Lib/Mermaid";
import { FIGURE_PLAN_TYPES, MAX_FIGURES_PER_REPORT, type OutlineSection } from "@/Types/DeepResearch";
import { extractMarkdownH2s } from "@/Lib/MarkdownHeadings";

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
const MAX_LABEL_CHARS = 24;

export interface ReportFigure {
  code: string;
  /** The paragraph right after the code block, or null when the block is followed by anything else. */
  caption: string | null;
  /** First keyword of the diagram, such as "flowchart". */
  keyword: string;
}

const FENCE = /```mermaid[^\n]*\n([\s\S]*?)\n```[ \t]*(?:\n|$)/gu;
const CAPTION = /^[*_]*(?:图|Figure|Fig\.)\s*\d*[.．:：\s]/u;
const SHORT_TAG = /\[E\d+\]/u;

export function extractFigures(text: string): ReportFigure[] {
  const figures: ReportFigure[] = [];
  for (const match of text.matchAll(FENCE)) {
    const code = match[1] ?? "";
    const after = text.slice(match.index + match[0].length).replace(/^\s*\n/u, "");
    const nextLine = after.split("\n")[0]?.trim() ?? "";
    const caption = CAPTION.test(nextLine) ? nextLine : null;
    const keyword = code.trim().split(/\s+/u)[0] ?? "";
    figures.push({ code, caption, keyword });
  }
  return figures;
}

/** Count figures across texts, for the per-report budget shown to each section writer. */
export function countFigures(texts: string[]): number {
  return texts.reduce((sum, text) => sum + extractFigures(text).length, 0);
}

/** Mindmap lines carry one node each; the shape markers around a label are not part of it. */
function mindmapLabels(code: string): string[] {
  return code
    .split("\n")
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("%%"))
    .map((line) =>
      line
        .replace(/^[A-Za-z_][\w-]*(?=[\[({])/u, "")
        .replace(/^[\[({)]+|[\])}(]+$/gu, "")
        .replace(/^"|"$/gu, "")
        .trim(),
    );
}

function labelsOf(code: string, keyword: string): string[] {
  if (keyword === "flowchart" || keyword === "graph") {
    return [...code.matchAll(/[\[({]+"?([^\]"})]+)"?[\])}]+/gu)].map((m) => m[1]?.trim() ?? "");
  }
  if (keyword === "mindmap") return mindmapLabels(code);
  if (keyword === "timeline") {
    return code
      .split("\n")
      .slice(1)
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
  if (keyword === "timeline") return code.split("\n").filter((line) => line.includes(":")).length;
  return labelsOf(code, keyword).length;
}

/** The first rule a figure breaks, worded for the writer's correction turn, or null. */
export function figureRuleIssue(figures: ReportFigure[], maxFigures = MAX_FIGURES_PER_SECTION): string | null {
  if (figures.length > maxFigures) {
    return `the text has ${figures.length} figures; at most ${maxFigures} here (${MAX_FIGURES_PER_SECTION} per section)`;
  }
  for (const figure of figures) {
    if (!(FIGURE_TYPES as readonly string[]).includes(figure.keyword)) {
      return `figure type "${figure.keyword}" is not allowed; use one of ${FIGURE_TYPES.join(", ")}`;
    }
    // Anything shaped like a short tag inside the code, even a node id "E1", would be read as a
    // citation by the assembly step. The caption is the only place for citations.
    if (SHORT_TAG.test(figure.code) || /\bE\d+\b/u.test(figure.code)) {
      return "a citation tag, or a node id shaped like one (E1, E2…), appears inside the diagram code; cite in the caption and name nodes otherwise";
    }
    if (figure.caption == null) {
      return "the figure has no caption paragraph right after its code block (start it with 图 N. or Figure N.)";
    }
    if (!SHORT_TAG.test(figure.caption)) {
      return "the figure caption carries no [E#] citation; every fact the figure shows needs its source in the caption";
    }
    const nodes = nodeCount(figure.code, figure.keyword);
    if (nodes > MAX_NODES) return `the figure has ${nodes} nodes; at most ${MAX_NODES}, or it belongs in a table`;
    const longLabel = labelsOf(figure.code, figure.keyword).find((label) => label.length > MAX_LABEL_CHARS);
    if (longLabel != null) {
      return `the label "${longLabel}" is longer than ${MAX_LABEL_CHARS} characters; a label names a thing, the caption explains it`;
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

/** The planned figure's ordinal in the report (Figure 1, 2, 3), from the sections that carry one. */
export function plannedFigureNumber(sections: OutlineSection[], section: OutlineSection): number | null {
  if (section.figure == null) return null;
  return sections.slice(0, sections.indexOf(section) + 1).filter((candidate) => candidate.figure != null).length;
}

/**
 * Revised sections that lost a figure their original carried. A revision edits prose; it must not
 * silently remove a planned figure. Titles are matched by their text after the H2 marker.
 */
export function figuresDroppedByRevision(
  originals: Array<{ title: string; text: string }>,
  revisedText: string,
): string[] {
  const headings = extractMarkdownH2s(revisedText);
  const dropped: string[] = [];
  headings.forEach((heading, index) => {
    const title = revisedText
      .slice(heading.start, heading.end)
      .replace(/^##\s*/u, "")
      .trim();
    const body = revisedText.slice(heading.end, headings[index + 1]?.start ?? revisedText.length);
    const original = originals.find((section) => section.title.trim() === title);
    if (original != null && extractFigures(original.text).length > 0 && extractFigures(body).length === 0) {
      dropped.push(title);
    }
  });
  return dropped;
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
