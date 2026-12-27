import { inlineCodeSpans, mapOutsideFencedCode } from "@/Lib/Report/MarkdownCode";

function pairLineQuotesOutsideInlineCode(line: string): string {
  if (line.trimStart().startsWith("|") || line.includes("](")) return line;
  const codeSpans = inlineCodeSpans(line);
  const quotePositions: number[] = [];
  let spanIdx = 0;
  for (let i = 0; i < line.length; i++) {
    while (spanIdx < codeSpans.length && (codeSpans[spanIdx]?.end ?? 0) <= i) spanIdx++;
    const active = codeSpans[spanIdx];
    if (active != null && i >= active.start && i < active.end) {
      i = active.end - 1;
      continue;
    }
    if (line[i] === '"') quotePositions.push(i);
  }
  if (quotePositions.length === 0 || quotePositions.length % 2 !== 0) return line;
  const parts: string[] = [];
  let cursor = 0;
  let open = true;
  for (const pos of quotePositions) {
    parts.push(line.slice(cursor, pos), open ? "“" : "”");
    open = !open;
    cursor = pos + 1;
  }
  parts.push(line.slice(cursor));
  return parts.join("");
}

/**
 * Turn straight double quotes in Chinese prose into paired “” quotes. Purely typographic: fenced
 * code blocks, inline code spans, table rows, and Markdown links are left untouched, and a prose
 * line is changed only when its straight quotes outside inline code pair up.
 */
export function pairStraightQuotes(text: string): string {
  return mapOutsideFencedCode(text, (prose) => prose.split("\n").map(pairLineQuotesOutsideInlineCode).join("\n"));
}
