import { parseHTML } from "linkedom";
import { htmlToText } from "@/Lib/HtmlParser";

/** Expand merged cells before flattening headers, keeping each value under its full column hierarchy. */
export function htmlTableToMarkdown(html: string): string {
  const { document } = parseHTML(/<table\b/i.test(html) ? html : `<table>${html}</table>`);
  const table = document.querySelector("table");
  if (table == null) return htmlToText(html);
  const rows = [...table.querySelectorAll("tr")].filter((r) => r.closest("table") === table);
  if (rows.length === 0) return htmlToText(html);
  const grid: string[][] = [];
  let headerCount = 0;
  for (const [rowIndex, row] of rows.entries()) {
    const cells = [...row.children].filter((c) => c.tagName === "TD" || c.tagName === "TH");
    const isHeader =
      row.closest("thead") != null ||
      (headerCount === rowIndex &&
        cells.length > 0 &&
        cells.every((c) => c.tagName === "TH" && c.getAttribute("scope") !== "row"));
    if (isHeader) headerCount = rowIndex + 1;
    const line = (grid[rowIndex] ??= []);
    let column = 0;
    for (const cell of cells) {
      while (line[column] !== undefined) column++;
      const width = span(cell, "colspan", 256);
      const height = span(cell, "rowspan", rows.length - rowIndex);
      const value = (cell.textContent ?? "").replace(/\s+/g, " ").trim().replace(/\|/g, "\\|");
      for (let y = rowIndex; y < rowIndex + height; y++) {
        const target = (grid[y] ??= []);
        for (let x = column; x < column + width; x++) target[x] = value;
      }
      column += width;
    }
  }
  const width = Math.max(...grid.map((r) => r.length));
  if (width === 0) return htmlToText(html);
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

function span(cell: Element, name: string, max: number): number {
  const value = Number(cell.getAttribute(name) ?? 1);
  return Number.isInteger(value) && value > 0 ? Math.min(value, max) : 1;
}
