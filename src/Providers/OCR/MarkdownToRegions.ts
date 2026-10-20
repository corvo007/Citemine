/**
 * Convert provider Markdown output to ContentRegion[].
 * Shared by all online OCR providers (MinerU, PaddleOCR, GlmOcr) that return Markdown.
 *
 * The Markdown is already paragraph-merged, dehyphenated, and in reading order
 * by the upstream provider. We just split into regions by section headings,
 * extract tables/images, and split oversized regions at paragraph boundaries.
 */

import { ZERO_BBOX, type ContentRegion } from "@/Types/Retrieval";
import { htmlToText, querySelectorAttr } from "@/Lib/HtmlParser";
import { basename } from "node:path";

export function markdownToRegions(md: string, imageMap: Map<string, string>): ContentRegion[] {
  const regions: ContentRegion[] = [];
  const lines = md.replace(/\n{3,}/g, "\n\n").split("\n");

  let currentHeading: string | null = null;
  let currentParagraphs: string[] = [];
  let currentTable: string[] = [];
  let currentHtmlTable: string[] = [];
  let pageNum = 1;

  const flushText = () => {
    let text = currentParagraphs.join("\n\n").trim();
    if (text.length === 0) {
      currentParagraphs = [];
      return;
    }
    // Strip residual HTML tags (e.g. <div style>) from text content, preserving plain text
    if (text.includes("<") && /<[a-z][^>]*>/i.test(text)) {
      text = htmlToText(text);
    }
    if (text.length > 0) {
      regions.push({
        type: "text",
        pageNum,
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

  const flushTable = () => {
    const tableContent = currentTable.join("\n").trim();
    if (tableContent.length > 0) {
      regions.push({
        type: "table",
        pageNum,
        content: tableContent,
        caption: currentHeading,
        imagePath: null,
        bbox: ZERO_BBOX,
        layoutLabel: "Table",
        lines: [],
      });
    }
    currentTable = [];
  };

  const flushHtmlTable = () => {
    const tableContent = currentHtmlTable.join("\n").trim();
    if (tableContent.length > 0) {
      regions.push({
        type: "table",
        pageNum,
        content: tableContent,
        caption: currentHeading,
        imagePath: null,
        bbox: ZERO_BBOX,
        layoutLabel: "Table",
        lines: [],
      });
    }
    currentHtmlTable = [];
  };

  for (const line of lines) {
    // HTML table collection mode
    if (currentHtmlTable.length > 0) {
      currentHtmlTable.push(line);
      if (line.includes("</table>")) flushHtmlTable();
      continue;
    }

    // Heading — start a new section
    if (/^#{1,6}\s/.test(line)) {
      flushTable();
      flushText();
      currentHeading = line.replace(/^#{1,6}\s+/, "").trim();
      continue;
    }

    // Markdown table row
    if (line.startsWith("|") || /^\+[-=+]+\+$/.test(line)) {
      if (currentParagraphs.length > 0) flushText();
      currentTable.push(line);
      continue;
    }

    // End of markdown table
    if (currentTable.length > 0) flushTable();

    // HTML table start
    if (line.includes("<table")) {
      flushText();
      currentHtmlTable.push(line);
      if (line.includes("</table>")) flushHtmlTable();
      continue;
    }

    // HTML image: <img src="..."> or <div><img src="..."></div>
    if (line.includes("<img") && line.includes("src")) {
      flushText();
      const src = querySelectorAttr(line, "img[src]", "src");
      if (src != null) {
        const imagePath = imageMap.get(src) ?? imageMap.get(basename(src)) ?? null;
        const alt = querySelectorAttr(line, "img[alt]", "alt");
        regions.push({
          type: "image",
          pageNum,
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
    const imgMatch = line.match(/^!\[([^\]]*)\]\(([^)]+)\)/);
    if (imgMatch != null) {
      flushText();
      const caption = imgMatch[1] ?? null;
      const imgRef = imgMatch[2] ?? "";
      const imagePath = imageMap.get(imgRef) ?? imageMap.get(basename(imgRef)) ?? null;
      regions.push({
        type: "image",
        pageNum,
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
    currentParagraphs.push(line);
  }

  flushTable();
  flushHtmlTable();
  flushText();

  // Filter OCR-specific boilerplate (publisher notices on first pages)
  return regions.filter((r) => {
    if (r.type !== "text") return true;
    const text = r.content.trim();
    if (r.pageNum <= 1 && text.length < 200 && BOILERPLATE_RE.some((p) => p.test(text))) return false;
    return true;
  });
}

const BOILERPLATE_RE = [
  /^Contents?\s+lists?\s+(available|accessible)/i,
  /^Available\s+online/i,
  /^journal\s+homepage/i,
  /在线查看|查看期刊|查看本期|Check for updates/i,
  /^https?:\/\//,
  /^ISSN\s+\d/,
  /^DOI:\s*10\./i,
  /^Received\s+\d+\s+\w+\s+\d{4}/i,
  /^Accepted\s+\d+\s+\w+\s+\d{4}/i,
  /^Article\s+(history|info)/i,
  /^\*\s*Corresponding\s+author/i,
  /^E-mail\s+address/i,
  /^©\s*\d{4}/,
  /^Elsevier|^Springer|^Wiley|^MDPI|^IEEE/i,
];
