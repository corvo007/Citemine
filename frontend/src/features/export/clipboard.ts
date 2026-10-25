import type { ExportDocument } from "./document";
import { markdownToHtml, toMarkdown, type ExportLabels } from "./render";

/**
 * Copy one text as Markdown (text/plain) and as rendered HTML (text/html); each destination takes
 * the one it understands: Word, WPS and mail the HTML, Markdown editors the Markdown.
 */
export async function writeRichText(markdown: string, html: string): Promise<void> {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write != null) {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": new Blob([markdown], { type: "text/plain" }),
        "text/html": new Blob([html], { type: "text/html" }),
      }),
    ]);
    return;
  }
  // Outside a secure context (the app opened on a LAN address over http) there is no async
  // clipboard; a copy event can still carry both types.
  const onCopy = (event: ClipboardEvent) => {
    event.clipboardData?.setData("text/plain", markdown);
    event.clipboardData?.setData("text/html", html);
    event.preventDefault();
  };
  document.addEventListener("copy", onCopy, { once: true });
  const copied = document.execCommand("copy");
  document.removeEventListener("copy", onCopy);
  if (!copied) throw new Error("Copy failed");
}

export function copyExportDocument(doc: ExportDocument, labels: ExportLabels): Promise<void> {
  const markdown = toMarkdown(doc, labels);
  return writeRichText(markdown, markdownToHtml(markdown));
}
