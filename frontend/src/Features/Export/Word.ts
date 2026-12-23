import type { ExportDocument } from "./Document";
import { saveFile } from "./Download";
import { embedFigures } from "./Figures";
import { markdownToTree, toMarkdown, treeToHtml, type ExportLabels } from "./Render";

// 宋体 with Times New Roman, as Chinese manuscripts are set (user 10-26), named outright: docx's
// theme names no East Asian font. Headings inherit them, in bold.
const FONT = { ascii: "Times New Roman", hAnsi: "Times New Roman", cs: "Times New Roman", eastAsia: "SimSun" };
const INK = "1B1B1A";

const heading = (size: number) => ({
  run: { size, bold: true, color: INK },
  paragraph: { spacing: { before: 240, after: 120 }, keepNext: true },
});

// Spacing goes on body paragraphs only: text in a table cell is not a <p>, so cells stay compact.
const STYLESHEET = "p { margin: 0 0 6pt 0; line-height: 1.3 } li { margin-bottom: 3pt; line-height: 1.3 }";

/**
 * A .docx of an answer or a report: the HTML the copy writes, with each Mermaid figure as a picture,
 * through docx/html. docx is loaded only here, so it stays out of the page's first load.
 */
export async function downloadWord(doc: ExportDocument, labels: ExportLabels, fileName: string): Promise<void> {
  const tree = markdownToTree(toMarkdown(doc, labels));
  await embedFigures(tree);
  const [{ Document, Packer }, { htmlToContent }] = await Promise.all([import("docx"), import("docx/html")]);
  const content = htmlToContent(treeToHtml(tree), {
    stylesheet: STYLESHEET,
    onWarning: (warning) => console.warn(`Word export: ${warning.message}`),
  });
  const document = new Document({
    creator: "CiteMine",
    title: doc.title ?? undefined,
    styles: {
      default: {
        document: { run: { font: FONT, size: 21, color: INK } },
        heading1: heading(32),
        heading2: heading(28),
        heading3: heading(24),
        heading4: heading(22),
      },
    },
    sections: [{ children: [...content] }],
  });
  saveFile(await Packer.toBlob(document), fileName);
}
