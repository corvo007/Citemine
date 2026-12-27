import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { ReportReference } from "./Types";

export type ReportBlock =
  | { type: "heading"; level: 2 | 3; id: string; text: string }
  | { type: "paragraph"; text: string }
  | { type: "callout"; lines: string[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "list"; items: string[] }
  | { type: "diagram"; source: string };

function isTableDivider(line: string): boolean {
  return /^\|?[\s:-]+\|[\s|:-]+\|?$/.test(line.trim());
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

export function parseReportBlocks(markdown: string): ReportBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReportBlock[] = [];
  let headingIdx = 0;
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Mermaid / fenced code block
    if (trimmed.startsWith("```")) {
      const langTag = trimmed.slice(3).trim();
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        buf.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      if (langTag === "mermaid") {
        blocks.push({ type: "diagram", source: buf.join("\n") });
      }
      continue;
    }

    // H3 / H2 heading
    if (trimmed.startsWith("### ")) {
      headingIdx += 1;
      blocks.push({
        type: "heading",
        level: 3,
        id: `sec-${headingIdx}`,
        text: trimmed.slice(4).trim(),
      });
      i += 1;
      continue;
    }
    if (trimmed.startsWith("## ")) {
      headingIdx += 1;
      blocks.push({
        type: "heading",
        level: 2,
        id: `sec-${headingIdx}`,
        text: trimmed.slice(3).trim(),
      });
      i += 1;
      continue;
    }

    // Callout / blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "callout", lines: quoteLines });
      continue;
    }

    // GFM table
    if (trimmed.includes("|") && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && !/^#{2,3}\s+/.test(lines[i].trim())) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // Bullet list
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "list", items });
      continue;
    }

    // Paragraph (join contiguous plain lines)
    const para: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (
        !next ||
        /^#{2,3}\s+/.test(next) ||
        next.startsWith(">") ||
        next.startsWith("```") ||
        /^[-*]\s+/.test(next) ||
        (next.includes("|") && i + 1 < lines.length && isTableDivider(lines[i + 1]))
      ) {
        break;
      }
      para.push(next);
      i += 1;
    }
    blocks.push({ type: "paragraph", text: para.join(" ") });
  }

  return blocks;
}

/** Renders inline bold, italic, code, and clickable [N] citation chips. */
export function renderInlineWithCitations(
  text: string,
  refMap: Map<number, ReportReference>,
  activeRefNum: number | null,
  onSelectCitation: (refNum: number, anchor: HTMLButtonElement) => void,
  keyPrefix: string,
): ReactNode[] {
  const tokenRegex = /(\[\d+\]|\*\*[^*]+\*\*|`[^`]+`|<sub>[^<]+<\/sub>|<sup>[^<]+<\/sup>|\*[^*\s][^*]*\*)/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null = tokenRegex.exec(text);
  let partIdx = 0;

  while (match != null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${partIdx++}`;

    if (token.startsWith("[") && token.endsWith("]")) {
      const num = Number.parseInt(token.slice(1, -1), 10);
      const ref = refMap.get(num);
      if (ref != null) {
        const isActive = activeRefNum === num;
        nodes.push(
          <button
            key={key}
            type="button"
            data-cite-trigger="true"
            aria-expanded={isActive}
            onClick={(event) => onSelectCitation(num, event.currentTarget)}
            className={cn(
              "mx-[1px] inline-flex cursor-pointer items-center justify-center rounded px-1 py-0.5 align-baseline font-mono text-[11px] leading-none font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-fd-ring",
              isActive
                ? "bg-fd-primary text-fd-primary-foreground"
                : "bg-cm-accent-soft text-cm-accent-ink hover:bg-fd-primary/20",
            )}
          >
            [{num}]
          </button>,
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key} className="font-semibold text-fd-foreground">
          {renderInlineWithCitations(token.slice(2, -2), refMap, activeRefNum, onSelectCitation, `${key}-b`)}
        </strong>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code key={key} className="rounded bg-fd-muted px-1 py-0.5 font-mono text-[0.88em] text-fd-foreground">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("<sub>") && token.endsWith("</sub>")) {
      nodes.push(<sub key={key}>{token.slice(5, -6)}</sub>);
    } else if (token.startsWith("<sup>") && token.endsWith("</sup>")) {
      nodes.push(<sup key={key}>{token.slice(5, -6)}</sup>);
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
    match = tokenRegex.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}
