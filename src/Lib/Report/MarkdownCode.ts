/**
 * CommonMark fenced code block and inline code span scanning for DR report processing. Pure.
 *
 * Centralizes code-region detection so typography, citation remapping, validation, and assembly
 * skip literal code (Mermaid diagrams, math fences, inline snippets) consistently.
 */

export interface CodeSpan {
  start: number;
  end: number;
}

export interface FencedCodeBlock {
  start: number;
  end: number;
  contentStart: number;
  contentEnd: number;
  info: string;
  code: string;
}

interface LineSlice {
  text: string;
  start: number;
  end: number;
}

function scanLines(text: string): LineSlice[] {
  const lines: LineSlice[] = [];
  for (const match of text.matchAll(/[^\r\n]*(?:\r\n|\n|\r|$)/gu)) {
    const raw = match[0];
    if (raw.length === 0) break;
    const start = match.index ?? 0;
    lines.push({
      text: raw.replace(/(?:\r\n|\n|\r)$/u, ""),
      start,
      end: start + raw.length,
    });
  }
  return lines;
}

function matchOpeningFence(line: string): { marker: "`" | "~"; length: number; info: string } | null {
  const backtick = /^ {0,3}(`{3,})([^`]*)$/u.exec(line);
  if (backtick?.[1] != null) {
    return { marker: "`", length: backtick[1].length, info: (backtick[2] ?? "").trim() };
  }
  const tilde = /^ {0,3}(~{3,})(.*)$/u.exec(line);
  if (tilde?.[1] != null) {
    return { marker: "~", length: tilde[1].length, info: (tilde[2] ?? "").trim() };
  }
  return null;
}

function isClosingFence(line: string, marker: "`" | "~", minLength: number): boolean {
  let i = 0;
  while (i < 3 && line[i] === " ") i++;
  let count = 0;
  while (line[i] === marker) {
    count++;
    i++;
  }
  if (count < minLength) return false;
  while (i < line.length && (line[i] === " " || line[i] === "\t")) i++;
  return i === line.length;
}

/**
 * Locate CommonMark fenced code blocks (backtick or tilde, 0-3 leading spaces, closing fence at
 * least as long as opening fence; unclosed fences run to end of text).
 */
export function fencedCodeBlocks(markdown: string): FencedCodeBlock[] {
  const lines = scanLines(markdown);
  const blocks: FencedCodeBlock[] = [];
  let open: { marker: "`" | "~"; length: number; start: number; contentStart: number; info: string } | null = null;

  for (const line of lines) {
    if (open != null) {
      if (isClosingFence(line.text, open.marker, open.length)) {
        const rawBody = markdown.slice(open.contentStart, line.start);
        blocks.push({
          start: open.start,
          end: line.end,
          contentStart: open.contentStart,
          contentEnd: line.start,
          info: open.info,
          code: rawBody.replace(/(?:\r\n|\n|\r)$/u, ""),
        });
        open = null;
      }
      continue;
    }

    const opening = matchOpeningFence(line.text);
    if (opening != null) {
      open = {
        marker: opening.marker,
        length: opening.length,
        start: line.start,
        contentStart: line.end,
        info: opening.info,
      };
    }
  }

  if (open != null) {
    const rawBody = markdown.slice(open.contentStart);
    blocks.push({
      start: open.start,
      end: markdown.length,
      contentStart: open.contentStart,
      contentEnd: markdown.length,
      info: open.info,
      code: rawBody.replace(/(?:\r\n|\n|\r)$/u, ""),
    });
  }

  return blocks;
}

/**
 * Locate CommonMark inline code spans (matching backtick runs of equal length, never crossing a
 * blank line). Unmatched backticks are left as prose.
 */
export function inlineCodeSpans(text: string): CodeSpan[] {
  const spans: CodeSpan[] = [];
  let i = 0;

  while (i < text.length) {
    if (text[i] !== "`") {
      i++;
      continue;
    }
    const openStart = i;
    while (i < text.length && text[i] === "`") i++;
    const tickLen = i - openStart;

    let j = i;
    let foundEnd = -1;
    while (j < text.length) {
      if (text[j] === "\n") {
        // Stop at a blank line (paragraph boundary) so an unmatched backtick never swallows later paragraphs.
        let k = j + 1;
        while (k < text.length && (text[k] === " " || text[k] === "\t" || text[k] === "\r")) k++;
        if (k < text.length && text[k] === "\n") break;
        j++;
        continue;
      }
      if (text[j] === "`") {
        const closeStart = j;
        while (j < text.length && text[j] === "`") j++;
        if (j - closeStart === tickLen) {
          foundEnd = j;
          break;
        }
        continue;
      }
      j++;
    }

    if (foundEnd >= 0) {
      spans.push({ start: openStart, end: foundEnd });
      i = foundEnd;
    }
  }

  return spans;
}

/** Apply `transform` only to prose segments outside fenced code blocks; fenced blocks pass through verbatim. */
export function mapOutsideFencedCode(text: string, transform: (prose: string) => string): string {
  const blocks = fencedCodeBlocks(text);
  if (blocks.length === 0) return transform(text);
  const parts: string[] = [];
  let cursor = 0;
  for (const block of blocks) {
    if (block.start > cursor) parts.push(transform(text.slice(cursor, block.start)));
    parts.push(text.slice(block.start, block.end));
    cursor = block.end;
  }
  if (cursor < text.length) parts.push(transform(text.slice(cursor)));
  return parts.join("");
}

/** Remove fenced code blocks, leaving a newline placeholder so adjacent lines never merge. */
export function stripFencedCode(text: string): string {
  const blocks = fencedCodeBlocks(text);
  if (blocks.length === 0) return text;
  const parts: string[] = [];
  let cursor = 0;
  for (const block of blocks) {
    if (block.start > cursor) parts.push(text.slice(cursor, block.start));
    parts.push("\n");
    cursor = block.end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts.join("");
}

/** Remove both fenced code blocks and inline code spans for prose-only inspection. */
export function stripCode(text: string): string {
  const withoutFences = stripFencedCode(text);
  const spans = inlineCodeSpans(withoutFences);
  if (spans.length === 0) return withoutFences;
  const parts: string[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) parts.push(withoutFences.slice(cursor, span.start));
    parts.push(" ");
    cursor = span.end;
  }
  if (cursor < withoutFences.length) parts.push(withoutFences.slice(cursor));
  return parts.join("");
}
