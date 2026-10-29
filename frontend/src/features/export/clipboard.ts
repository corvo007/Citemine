import { LocalizedError } from "@/lib/i18n/message";
import type { ExportDocument } from "./document";
import { embedFigures } from "./figures";
import { markdownToTree, treeToHtml, toMarkdown, withFigureImages, type ExportLabels } from "./render";

/**
 * Copy one text as Markdown (text/plain) and as rendered HTML (text/html); each destination takes
 * the one it understands: Word, WPS and mail the HTML, Markdown editors the Markdown.
 */
export async function writeRichText(markdown: string | Promise<string>, html: string | Promise<string>): Promise<void> {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write != null) {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": Promise.resolve(markdown).then((text) => new Blob([text], { type: "text/plain" })),
        "text/html": Promise.resolve(html).then((text) => new Blob([text], { type: "text/html" })),
      }),
    ]);
    return;
  }
  const [plain, rich] = await Promise.all([markdown, html]);
  copyByEvent({ "text/plain": plain, "text/html": rich });
}

/** Start the write during the click; Safari also requires this while PNG rendering is pending. */
export async function writePngImage(source: Promise<string>): Promise<void> {
  if (typeof ClipboardItem === "undefined" || navigator.clipboard?.write == null) {
    // Observe a pending render even when this browser has no image clipboard.
    await source;
    throw new LocalizedError({ key: "export.imageCopyUnavailable" });
  }
  const png = source.then(async (src) => (await fetch(src)).blob());
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

/** Copy one line of plain text, such as an evidence card's citation. */
export async function writePlainText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText != null) {
    await navigator.clipboard.writeText(text);
    return;
  }
  copyByEvent({ "text/plain": text });
}

/**
 * Outside a secure context (the app opened on a LAN address over http) there is no async
 * clipboard; a copy event can still carry each type.
 */
function copyByEvent(data: Record<string, string>): void {
  const onCopy = (event: ClipboardEvent) => {
    for (const [type, text] of Object.entries(data)) event.clipboardData?.setData(type, text);
    event.preventDefault();
  };
  document.addEventListener("copy", onCopy, { once: true });
  const copied = document.execCommand("copy");
  document.removeEventListener("copy", onCopy);
  if (!copied) throw new LocalizedError({ key: "export.copyBlocked" });
}

export function copyExportDocument(doc: ExportDocument, labels: ExportLabels): Promise<void> {
  const markdown = toMarkdown(doc, labels);
  const tree = markdownToTree(markdown);
  const rendered = embedFigures(tree, { strict: true });
  return writeRichText(
    rendered.then((figures) =>
      withFigureImages(
        markdown,
        figures.map((figure) => figure.src),
      ),
    ),
    rendered.then(() => treeToHtml(tree)),
  );
}
