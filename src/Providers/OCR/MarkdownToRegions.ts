/**
 * Convert provider Markdown output to ContentRegion[].
 * Shared by all online OCR providers (MinerU, PaddleOCR, GlmOcr) that return Markdown.
 *
 * The Markdown is already paragraph-merged, dehyphenated, and in reading order
 * by the upstream provider. We just split into regions by section headings and
 * extract tables/images; oversized regions are split later by ObjectProjection.
 */

import { ZERO_BBOX, type ContentRegion } from "@/Types/Retrieval";
import { htmlToText, querySelectorAttr, readableInlineText } from "@/Lib/HtmlParser";
import { basename } from "node:path";
import { parseHTML } from "linkedom";
import { isPublisherNavigationLabel } from "@/Lib/ChunkFilter";
import { cleanEvidenceText } from "@/Lib/TextCleaning";
import { log } from "@/Lib/Logger";

/** A table caption must identify a table, not merely inherit its surrounding section. */
function tableCaption(text: string): string | null {
  const plain = text.replace(/^\*{1,2}|\*{1,2}$/g, "").trim();
  return /^(?:Table|Tab\.?|表)\s*(?:[A-Z]\s*[.-]?)?\d+[A-Za-z]?(?:[.:：]\s*|\s+|$)(?!shows?\b|presents?\b|lists?\b)/i.test(
    plain,
  )
    ? plain
    : null;
}

export function markdownToRegions(md: string, imageMap: Map<string, string>): ContentRegion[] {
  const regions: ContentRegion[] = [];
  const lines = md.replace(/\n{3,}/g, "\n\n").split("\n");

  let currentHeading: string | null = null;
  let pendingTableCaption: string | null = null;
  let currentParagraphs: string[] = [];
  let currentTable: string[] = [];
  let currentHtmlTable: string[] = [];
  const pageNum = 1;

  const flushText = () => {
    let text = currentParagraphs.join("\n").trim();
    if (text.length === 0) {
      currentParagraphs = [];
      return;
    }
    const cleaned = cleanEvidenceText(text);
    text = cleaned.text;
    // Preserve inline image alt text and link labels before removing residual markup.
    if (text.includes("<") && /<[a-z][^>]*>/i.test(text)) {
      const { document } = parseHTML(text);
      text = [...document.childNodes].map(readableInlineText).join("").replace(/\s+/g, " ").trim();
    }
    if (text.length > 0) {
      regions.push({
        type: "text",
        pageNum,
        sourcePage: null,
        sourceLinks: cleaned.links,
        content: text,
        caption: currentHeading,
        imagePath: null,
        bbox: ZERO_BBOX,
        layoutLabel: "Text",
        lines: [],
      });
    }
    currentParagraphs = [];
  };

  const takeTableCaption = () => {
    let caption = pendingTableCaption;
    pendingTableCaption = null;
    while (currentParagraphs.at(-1)?.trim() === "") currentParagraphs.pop();
    const last = currentParagraphs.at(-1);
    if (last != null && (currentParagraphs.length === 1 || currentParagraphs.at(-2)?.trim() === "")) {
      const explicit = tableCaption(last);
      if (explicit != null) {
        caption = explicit;
        currentParagraphs.pop();
      }
    }
    return caption;
  };
  let activeTableCaption: string | null = null;

  const flushTable = () => {
    const tableContent = currentTable.join("\n").trim();
    if (tableContent.length > 0) {
      regions.push({
        type: "table",
        pageNum,
        sourcePage: null,
        content: tableContent,
        caption: activeTableCaption,
        sectionHeading: currentHeading,
        imagePath: null,
        bbox: ZERO_BBOX,
        layoutLabel: "Table",
        lines: [],
      });
    }
    currentTable = [];
    activeTableCaption = null;
  };

  const flushHtmlTable = () => {
    const tableContent = currentHtmlTable.join("\n").trim();
    if (tableContent.length > 0) {
      const { document } = parseHTML(tableContent);
      const ownCaption = document.querySelector("table > caption")?.textContent?.trim();
      regions.push({
        type: "table",
        pageNum,
        sourcePage: null,
        content: tableContent,
        caption: ownCaption != null && ownCaption.length > 0 ? ownCaption : activeTableCaption,
        sectionHeading: currentHeading,
        imagePath: null,
        bbox: ZERO_BBOX,
        layoutLabel: "Table",
        lines: [],
      });
    }
    currentHtmlTable = [];
    activeTableCaption = null;
  };

  // A <table> that never closes (truncated provider output) must not swallow the rest of the
  // document as one table; past this many lines the collected text goes back to prose.
  const MAX_HTML_TABLE_LINES = 400;
  const abandonHtmlTable = () => {
    log.warn(
      { module: "MarkdownToRegions" },
      `HTML table without </table> exceeded ${MAX_HTML_TABLE_LINES} lines; treating it as text`,
    );
    const text = htmlToText(currentHtmlTable.join("\n")).trim();
    if (text.length > 0) currentParagraphs.push(text);
    currentHtmlTable = [];
    activeTableCaption = null;
  };

  for (const line of lines) {
    // HTML table collection mode
    if (currentHtmlTable.length > 0) {
      currentHtmlTable.push(line);
      if (line.includes("</table>")) flushHtmlTable();
      else if (currentHtmlTable.length > MAX_HTML_TABLE_LINES) abandonHtmlTable();
      continue;
    }

    // Heading — start a new section
    if (/^#{1,6}\s/.test(line)) {
      flushTable();
      if (pendingTableCaption != null) currentParagraphs.push(pendingTableCaption);
      flushText();
      const heading = line.replace(/^#{1,6}\s+/, "").trim();
      pendingTableCaption = tableCaption(heading);
      if (pendingTableCaption == null) currentHeading = isPublisherNavigationLabel(heading) ? null : heading;
      continue;
    }

    // Markdown table row
    if (line.trimStart().startsWith("|") || /^\+[-=+]+\+$/.test(line)) {
      if (currentTable.length === 0) {
        activeTableCaption = takeTableCaption();
        flushText();
      }
      currentTable.push(line);
      continue;
    }

    // End of markdown table
    if (currentTable.length > 0) flushTable();

    // HTML table start
    if (line.includes("<table")) {
      activeTableCaption = takeTableCaption();
      flushText();
      currentHtmlTable.push(line);
      if (line.includes("</table>")) flushHtmlTable();
      continue;
    }

    // HTML image: <img src="..."> or <div><img src="..."></div>
    if (line.includes("<img") && line.includes("src") && htmlToText(line).trim().length === 0) {
      flushText();
      const src = querySelectorAttr(line, "img[src]", "src");
      if (src != null) {
        const imagePath = imageMap.get(src) ?? imageMap.get(basename(src)) ?? null;
        const alt = querySelectorAttr(line, "img[alt]", "alt");
        regions.push({
          type: "image",
          pageNum,
          sourcePage: null,
          sectionHeading: currentHeading,
          content: alt ?? "",
          caption: alt,
          sourceLinks: [{ url: src, label: alt ?? "", kind: "image" }],
          imagePath,
          bbox: ZERO_BBOX,
          layoutLabel: "Picture",
          lines: [],
        });
        continue;
      }
    }

    // Markdown image: ![caption](path)
    const imgMatch = line.match(/^!\[([^\]]*)\]\(([^)]+)\)\s*$/);
    if (imgMatch != null) {
      flushText();
      const caption = imgMatch[1] ?? null;
      const imgRef = imgMatch[2] ?? "";
      const imagePath = imageMap.get(imgRef) ?? imageMap.get(basename(imgRef)) ?? null;
      regions.push({
        type: "image",
        pageNum,
        sourcePage: null,
        sectionHeading: currentHeading,
        content: caption ?? "",
        caption,
        sourceLinks: [{ url: imgRef, label: caption ?? "", kind: "image" }],
        imagePath,
        bbox: ZERO_BBOX,
        layoutLabel: "Picture",
        lines: [],
      });
      continue;
    }

    // Empty line — paragraph separator
    if (line.trim().length === 0) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      if (currentParagraphs.length > 0 && currentParagraphs[currentParagraphs.length - 1]!.trim().length > 0) {
        currentParagraphs.push("");
      }
      continue;
    }

    // Regular text line
    if (pendingTableCaption != null) {
      currentParagraphs.push(pendingTableCaption, "");
      pendingTableCaption = null;
    }
    currentParagraphs.push(line);
  }

  flushTable();
  flushHtmlTable();
  if (pendingTableCaption != null) currentParagraphs.push(pendingTableCaption);
  flushText();

  // Remove standalone publisher labels without discarding adjacent prose.
  return regions.filter((r) => {
    if (r.type !== "text") return true;
    const text = r.content.trim();
    if (isPublisherNavigationLabel(text)) return false;
    if (!text.includes("\n") && text.length < 200 && BOILERPLATE_RE.some((p) => p.test(text))) return false;
    return true;
  });
}

const BOILERPLATE_RE = [
  /^Contents?\s+lists?\s+(available|accessible)/i,
  /^Available\s+online\s+\d+\s+\w+\s+\d{4}$/i,
  /^journal\s+homepage/i,
  /^(?:在线查看|查看期刊|查看本期|Check for updates)$/i,
  /^ISSN\s+\d/,
  /^Received\s+\d+\s+\w+\s+\d{4}/i,
  /^Accepted\s+\d+\s+\w+\s+\d{4}/i,
  /^Article\s+(history|info)/i,
  /^\*\s*Corresponding\s+author/i,
  /^E-mail\s+address/i,
  /^©\s*\d{4}/,
];
