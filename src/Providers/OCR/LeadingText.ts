import { loadDocext } from "@/Lib/Docext";
import { resolveModelDir } from "@/Providers/OCR/LocalExtractor";
import { resolve } from "node:path";

/**
 * Plain text of the first pages straight from the PDF text layer, running heads and footers
 * included. Layout extraction drops those margins on purpose, but that is where publishers print
 * the article DOI, so identity recovery reads them here. MuPDF only; no layout or table models run.
 */
export async function extractLeadingText(pdfPath: string, pageCount = 2): Promise<string> {
  const docext = await loadDocext();
  await docext.init({ modelDir: resolveModelDir(), forceCpu: process.env["CITEMINE_FORCE_CPU"] === "1" });
  const absPath = resolve(pdfPath).replace(/\\/g, "/");
  const pages = Math.min(pageCount, docext.getPageCount(absPath));
  const lines: string[] = [];
  for (let page = 0; page < pages; page++) {
    for (const line of docext.extractPage(absPath, page, 1).textLines) lines.push(line.text);
  }
  return lines.join("\n");
}
