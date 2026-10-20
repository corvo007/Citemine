import type { BBox, ContentRegion, TextLine } from "@/Types/Retrieval";
import { z } from "zod";

export const pageDimensionsSchema = z.object({ width: z.number().positive(), height: z.number().positive() });
export type PageDimensions = z.infer<typeof pageDimensionsSchema>;

const lineKey = (line: TextLine): string =>
  `${line.bbox.x1}:${line.bbox.y1}:${line.bbox.x2}:${line.bbox.y2}:${line.text}`;

export function boundsOfLines(lines: TextLine[]): BBox {
  return {
    x1: Math.min(...lines.map((line) => line.bbox.x1)),
    y1: Math.min(...lines.map((line) => line.bbox.y1)),
    x2: Math.max(...lines.map((line) => line.bbox.x2)),
    y2: Math.max(...lines.map((line) => line.bbox.y2)),
  };
}

/**
 * Identify a typesetter's line-number gutter, never numbers embedded in prose.
 * Require at least five aligned, ascending labels outside the text column, with
 * matching prose baselines. The labels must form a 1- or 5-step sequence.
 */
export function findMarginLineNumbers(lines: TextLine[], pageWidth: number, protectedBoxes: BBox[] = []): Set<string> {
  const removed = new Set<string>();
  const protectedLine = (line: TextLine): boolean =>
    protectedBoxes.some((box) => {
      const cx = (line.bbox.x1 + line.bbox.x2) / 2;
      const cy = (line.bbox.y1 + line.bbox.y2) / 2;
      return cx >= box.x1 && cx <= box.x2 && cy >= box.y1 && cy <= box.y2;
    });
  const prose = lines.filter((line) => line.text.trim().length >= 25 && /\p{L}/u.test(line.text));
  for (const side of ["left", "right"] as const) {
    const candidates = lines.filter((line) => {
      if (protectedLine(line)) return false;
      const b = line.bbox;
      const h = b.y2 - b.y1;
      const outer = side === "left" ? b.x2 < pageWidth * 0.2 : b.x1 > pageWidth * 0.8;
      if (!outer || h <= 0 || b.x2 - b.x1 > h * 4 || !/^\d{1,5}$/.test(line.text.trim())) return false;
      return prose.some((p) => {
        const pb = p.bbox;
        const gap = side === "left" ? pb.x1 - b.x2 : b.x1 - pb.x2;
        const baselineGap = Math.abs((pb.y1 + pb.y2 - b.y1 - b.y2) / 2);
        return gap >= h * 0.35 && gap <= h * 6 && baselineGap < h * 0.65;
      });
    });
    const groups: TextLine[][] = [];
    for (const line of candidates) {
      const edge = side === "left" ? line.bbox.x2 : line.bbox.x1;
      const group = groups.find((g) => {
        const first = g[0];
        return first != null && Math.abs(edge - (side === "left" ? first.bbox.x2 : first.bbox.x1)) <= 3;
      });
      if (group == null) groups.push([line]);
      else group.push(line);
    }
    for (const group of groups) {
      if (group.length < 5) continue;
      group.sort((a, b) => a.bbox.y1 - b.bbox.y1);
      const differences = group.slice(1).map((line, i) => Number(line.text) - Number(group[i]?.text));
      const step = [1, 5].find((n) => differences.filter((d) => d === n).length >= differences.length * 0.7);
      if (step == null || differences.some((d) => d <= 0 || d > step * 4)) continue;
      const first = group[0];
      const last = group[group.length - 1];
      if (first == null || last == null) continue;
      const anchor = side === "left" ? first.bbox.x2 : first.bbox.x1;
      // Include labels on blank or very short body lines inside the established
      // run. They share the validated gutter and sequence range, even though
      // they did not provide enough prose to establish it themselves.
      for (const line of lines) {
        const edge = side === "left" ? line.bbox.x2 : line.bbox.x1;
        if (
          !protectedLine(line) &&
          /^\d{1,5}$/.test(line.text.trim()) &&
          Math.abs(edge - anchor) <= 3 &&
          line.bbox.y1 >= first.bbox.y1 &&
          line.bbox.y1 <= last.bbox.y1 &&
          Number(line.text) >= Number(first.text) &&
          Number(line.text) <= Number(last.text)
        ) {
          removed.add(lineKey(line));
        }
      }
    }
  }
  return removed;
}

export function isMarginLineNumber(line: TextLine, excluded: Set<string>): boolean {
  return excluded.has(lineKey(line));
}

/** Retain metadata while updating every representation after line removal. */
export function withTextLines<T extends ContentRegion>(region: T, lines: TextLine[]): T {
  return {
    ...region,
    lines,
    content: lines.map((line) => line.text).join("\n"),
    bbox: lines.length > 0 ? boundsOfLines(lines) : region.bbox,
    sourceSpan: undefined,
  };
}
