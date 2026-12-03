export interface MarkdownHeading {
  level: number;
  title: string;
  start: number;
  end: number;
  style: "atx" | "setext";
}

export interface MarkdownH2 {
  title: string;
  start: number;
  end: number;
  style: "atx" | "setext";
}

interface MarkdownLine {
  text: string;
  start: number;
  end: number;
}

function markdownLines(markdown: string): MarkdownLine[] {
  const lines: MarkdownLine[] = [];
  for (const match of markdown.matchAll(/[^\r\n]*(?:\r\n|\n|\r|$)/gu)) {
    const raw = match[0];
    if (raw.length === 0) break;
    const text = raw.replace(/(?:\r\n|\n|\r)$/u, "");
    const start = match.index ?? 0;
    lines.push({ text, start, end: start + raw.length });
  }
  return lines;
}

function atxHeading(line: string): { level: number; title: string } | null {
  const match = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/u.exec(line);
  if (match == null) return null;
  const hashes = match[1] ?? "";
  return {
    level: hashes.length,
    title: (match[2] ?? "").replace(/[ \t]+#+[ \t]*$/u, "").trim(),
  };
}

function setextTitleCandidate(line: string): string | null {
  const title = line.trim();
  if (title.length === 0 || /^ {4}/u.test(line)) return null;
  if (/^ {0,3}#{1,6}(?:[ \t]|$)/u.test(line)) return null;
  if (/^ {0,3}(?:>|(?:[*+-]|\d+[.)])(?:[ \t]|$))/u.test(line)) return null;
  if (/^ {0,3}(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|(?:-[ \t]*){3,})$/u.test(line)) return null;
  return title;
}

/**
 * Scan CommonMark headings (levels 1-6) outside fenced code blocks and 4-space indented code.
 */
export function extractMarkdownHeadings(markdown: string): MarkdownHeading[] {
  const lines = markdownLines(markdown);
  const headings: MarkdownHeading[] = [];
  let fence: { marker: "`" | "~"; length: number } | null = null;

  for (const [index, line] of lines.entries()) {
    if (fence != null) {
      const close = new RegExp(`^ {0,3}${fence.marker === "`" ? "`" : "~"}{${fence.length},}[ \\t]*$`, "u");
      if (close.test(line.text)) fence = null;
      continue;
    }

    const fenceStart = /^ {0,3}(`{3,})(?:[^`]*)$/u.exec(line.text) ?? /^ {0,3}(~{3,}).*$/u.exec(line.text);
    const sequence = fenceStart?.[1];
    if (sequence != null) {
      fence = { marker: sequence.startsWith("`") ? "`" : "~", length: sequence.length };
      continue;
    }

    const atx = atxHeading(line.text);
    if (atx != null) {
      headings.push({ level: atx.level, title: atx.title, start: line.start, end: line.end, style: "atx" });
      continue;
    }

    const isSetextH1 = /^ {0,3}=+[ \t]*$/u.test(line.text);
    const isSetextH2 = /^ {0,3}-+[ \t]*$/u.test(line.text);
    if ((!isSetextH1 && !isSetextH2) || index === 0) continue;
    const previous = lines[index - 1];
    if (previous == null) continue;
    const title = setextTitleCandidate(previous.text);
    if (title == null) continue;
    headings.push({ level: isSetextH1 ? 1 : 2, title, start: previous.start, end: line.end, style: "setext" });
  }

  return headings;
}

/**
 * Scan CommonMark H2 forms relevant to generated reports without treating headings inside fenced
 * code blocks as report structure. Supports ATX H2 (0-3 leading spaces, spaces/tabs, closing hashes)
 * and Setext H2 underlines.
 */
export function extractMarkdownH2s(markdown: string): MarkdownH2[] {
  return extractMarkdownHeadings(markdown)
    .filter((heading) => heading.level === 2)
    .map(({ title, start, end, style }) => ({ title, start, end, style }));
}
