import type { NativeTextLine } from "@citemine/docext";
import type { BBox } from "@/Types/Retrieval";
import { isOutsideMarginalLine } from "./TableBandRepair";

/**
 * All native text of a table whose grid could not be validated, one visual line per row and
 * runs left to right. Nothing is dropped; the separator is not a Markdown table row, so the
 * text is never presented as verified cell structure.
 */
export function tableTextInReadingOrder(lines: NativeTextLine[], pdfBox: BBox): string {
  const rows: NativeTextLine[][] = [];
  const kept = lines
    .filter((line) => line.text.trim().length > 0 && !isOutsideMarginalLine(line, pdfBox))
    .sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
  for (const line of kept) {
    const center = line.y + line.h / 2;
    const row = rows.find((group) => group.some((other) => center >= other.y && center <= other.y + other.h));
    if (row == null) rows.push([line]);
    else row.push(line);
  }
  return rows
    .map((row) =>
      [...row]
        .sort((a, b) => a.x - b.x)
        .map((line) => line.text.trim())
        .join(" | "),
    )
    .join("\n");
}
