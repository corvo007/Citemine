import { parseHTML } from "linkedom";
import { z } from "zod";
import { htmlToText } from "@/Lib/Html/HtmlParser";

export const tableCellSchema = z.object({
  text: z.string(),
  rowSpan: z.number().optional(),
  colSpan: z.number().optional(),
  /** Zero-based position supplied by a named CALS column or a detected PDF cell. */
  column: z.number().optional(),
});
export type TableCell = z.infer<typeof tableCellSchema>;

/** Expand only source-declared spans, then preserve the full header hierarchy in each column. */
export function tableRowsToMarkdown(rows: readonly (readonly TableCell[])[], headerCount = 0): string {
  if (rows.length === 0) return "";
  const grid: string[][] = [];
  for (const [rowIndex, cells] of rows.entries()) {
    const line = (grid[rowIndex] ??= []);
    // A body row whose only text is one cell across several columns is a heading inside the table
    // ("Ratios of boron between tissues"): written once in its first column, not copied into each.
    const texts = cells.filter((cell) => cell.text.trim().length > 0);
    const only = texts.length === 1 ? texts[0] : undefined;
    const rowHeading =
      only != null &&
      rowIndex >= headerCount &&
      positiveSpan(only.rowSpan, rows.length - rowIndex) === 1 &&
      !line.some((value) => value.length > 0)
        ? only
        : undefined;
    let column = 0;
    for (const cell of cells) {
      const width = positiveSpan(cell.colSpan, 256);
      const height = positiveSpan(cell.rowSpan, rows.length - rowIndex);
      if (cell.column != null) {
        // A conflicting explicit position is malformed source structure; do not overwrite earlier cells.
        if (!Number.isInteger(cell.column) || cell.column < column || cell.column > 255) return "";
        column = cell.column;
      }
      while (Array.from({ length: width }, (_, i) => line[column + i]).some((v) => v !== undefined)) {
        if (cell.column != null) return "";
        column++;
      }
      if (column + width > 256) return "";
      const value = cell.text.replace(/\s+/g, " ").trim().replace(/\|/g, "\\|");
      for (let y = rowIndex; y < rowIndex + height; y++) {
        const target = (grid[y] ??= []);
        for (let x = column; x < column + width; x++) {
          if (target[x] !== undefined) return "";
          target[x] = cell === rowHeading && x > column ? "" : value;
        }
      }
      column += width;
    }
  }
  const width = Math.max(...grid.map((r) => r.length));
  if (width === 0) return "";
  const header = Array.from({ length: width }, (_, column) => {
    const parts = grid
      .slice(0, headerCount)
      .map((r) => r[column] ?? "")
      .filter(Boolean);
    return [...new Set(parts)].join(" / ") || `Column ${column + 1}`;
  });
  const format = (row: string[]) => `| ${Array.from({ length: width }, (_, i) => row[i] ?? "").join(" | ")} |`;
  return [
    format(header),
    format(Array.from({ length: width }, () => "---")),
    ...grid.slice(headerCount).map(format),
  ].join("\n");
}

/** HTML rowspan=0 and positive row spans stop at the end of their row group. */
export function htmlTableToMarkdown(html: string): string {
  const { document } = parseHTML(/<table\b/i.test(html) ? html : `<table>${html}</table>`);
  const table = document.querySelector("table");
  if (table == null) return htmlToText(html);
  const rows = [...table.querySelectorAll("tr")].filter((r) => r.closest("table") === table);
  let headerCount = 0;
  const cells = rows.map((row, rowIndex) => {
    const children = [...row.children].filter((c) => c.tagName === "TD" || c.tagName === "TH");
    const isHeader =
      row.closest("thead") != null ||
      (headerCount === rowIndex &&
        children.length > 0 &&
        children.every((c) => c.tagName === "TH" && c.getAttribute("scope") !== "row"));
    if (isHeader && headerCount === rowIndex) headerCount++;
    let groupEnd = rowIndex + 1;
    while (groupEnd < rows.length && rows[groupEnd]?.parentElement === row.parentElement) groupEnd++;
    return children.map((cell): TableCell => {
      const clone = cell.cloneNode(true) as Element;
      for (const node of [...clone.querySelectorAll("sup, sub")].reverse()) {
        node.replaceWith(`${node.tagName === "SUP" ? "^" : "_"}(${node.textContent ?? ""})`);
      }
      for (const node of clone.querySelectorAll("br")) node.replaceWith(" ");
      for (const node of [...clone.querySelectorAll("p, div, li, dt, dd, tr, td, th")].reverse()) {
        node.prepend(" ");
        node.append(" ");
      }
      return {
        text: clone.textContent ?? "",
        colSpan: positiveSpan(Number(cell.getAttribute("colspan") ?? 1), 256),
        rowSpan:
          cell.getAttribute("rowspan") === "0"
            ? groupEnd - rowIndex
            : positiveSpan(Number(cell.getAttribute("rowspan") ?? 1), groupEnd - rowIndex),
      };
    });
  });
  return tableRowsToMarkdown(cells, headerCount) || htmlToText(html);
}

function positiveSpan(value: number | undefined, max: number): number {
  return value != null && Number.isInteger(value) && value > 0 ? Math.min(value, max) : 1;
}
