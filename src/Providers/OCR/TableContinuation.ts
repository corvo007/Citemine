import { ZERO_BBOX, type ContentRegion } from "@/Types/Retrieval";

function tableRows(markdown: string): string[][] {
  return markdown
    .split("\n")
    .filter((line) => /^\s*\|.*\|\s*$/.test(line))
    .map((line) =>
      line
        .trim()
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map((cell) => cell.trim()),
    );
}
const tableNumber = (caption: string | null) =>
  caption
    ?.match(/\btable\s+(\d+[a-z]?)\b|表\s*(\d+)/i)
    ?.slice(1)
    .find(Boolean)
    ?.toLowerCase();

/** Join only explicitly continued, compatible tables. Similar widths alone are not evidence of identity. */
export function mergeContinuedTables(regions: ContentRegion[]): ContentRegion[] {
  const result: ContentRegion[] = [];
  let previousPage = -1;
  let previousWidth = 0;
  for (const next of regions) {
    const current = result.at(-1);
    const currentRows = current?.type === "table" ? tableRows(current.content) : [];
    const nextRows = next.type === "table" ? tableRows(next.content) : [];
    const header = currentRows[0],
      nextHeader = nextRows[0];
    const validTable = (rows: string[][]) =>
      rows.length >= 3 &&
      rows[1]?.every((v) => /^:?-{3,}:?$/.test(v)) === true &&
      rows.every((r) => r.length === rows[0]?.length);
    const width = previousWidth;
    const nextWidth = next.bbox.x2 - next.bbox.x1;
    const number = tableNumber(current?.caption ?? null),
      nextNumber = tableNumber(next.caption);
    if (
      current?.type === "table" &&
      next.type === "table" &&
      // Each rendered fragment keeps its own physical page, crop and text coordinates.
      current.imagePath == null &&
      next.imagePath == null &&
      next.pageNum === previousPage + 1 &&
      /续|\bcontinued\b|\bcont(?:['’]?d\b|\.)/i.test(next.caption ?? "") &&
      // Footnotes and prose need independent placement; keep such fragments separate.
      [current.content, next.content].every((content) =>
        content.split("\n").every((line) => line.trim().length === 0 || /^\s*\|.*\|\s*$/.test(line)),
      ) &&
      validTable(currentRows) &&
      validTable(nextRows) &&
      JSON.stringify(header) === JSON.stringify(nextHeader) &&
      width > 0 &&
      nextWidth > 0 &&
      Math.abs(width - nextWidth) / Math.min(width, nextWidth) < 0.15 &&
      !(number != null && nextNumber != null && number !== nextNumber)
    ) {
      result[result.length - 1] = {
        ...current,
        sourcePage: null,
        sourceSpan: undefined,
        bbox: { ...ZERO_BBOX },
        sourceLinks: [...(current.sourceLinks ?? []), ...(next.sourceLinks ?? [])],
        content:
          current.content +
          "\n" +
          nextRows
            .slice(2)
            .map((r) => `| ${r.join(" | ")} |`)
            .join("\n"),
        lines: [...current.lines, ...next.lines],
      };
    } else {
      result.push(next);
    }
    previousPage = next.pageNum;
    previousWidth = nextWidth;
  }
  return result;
}
