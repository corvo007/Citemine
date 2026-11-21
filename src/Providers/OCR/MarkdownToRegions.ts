/**
 * Convert provider Markdown output to ContentRegion[].
 * Shared by all online OCR providers (MinerU, PaddleOCR, GlmOcr) that return Markdown.
 *
 * The Markdown is already paragraph-merged, dehyphenated, and in reading order
 * by the upstream provider. We just split into regions by section headings and
 * extract tables/images; oversized regions are split later by ObjectProjection.
 */

import { ZERO_BBOX, type ContentRegion } from "@/Types/Retrieval";
import { htmlToText, querySelectorAttr, readableInlineText } from "@/Lib/Html/HtmlParser";
import { basename } from "node:path";
import { parseHTML } from "linkedom";
import { isPublisherNavigationLabel } from "@/Lib/Evidence/ChunkFilter";
import { cleanEvidenceText } from "@/Lib/Evidence/TextCleaning";
import { log } from "@/Lib/Logger";

/** Table number: arabic with an optional letter prefix or suffix ("S2", "3b"), or roman ("II"). */
const TABLE_NUMBER = String.raw`(?:(?:[A-Z]\s*[.-]?)?\d+[A-Za-z]?|[IVXLC]+\b)`;
/** A label paragraph with nothing else in it: "Table 1", "**Table 1.**", "TABLE II", "Table 1 |". */
const BARE_TABLE_LABEL = new RegExp(String.raw`^(?:Table|Tab\.?|表)\s*${TABLE_NUMBER}\s*[.:：|]*$`, "i");
/**
 * A figure label set as a heading: "Figure 3. Boron uptake…", "Fig. 9.", "Extended Data Fig. 2", and
 * AMA style's "Figure. …" for an article's only figure.
 */
const FIGURE_LABEL =
  /^(?:\[?(?:(?:Extended\s+Data|Supplementary|Supplemental)\s+)?(?:Fig(?:ure)?s?\.?|Scheme|Chart|Plate)\s*(?:[A-Z]\s*[.-]?)?\d+[A-Za-z]?(?:[.:：|)\]]|\s|$)|Figure\.\s+\S)/i;

/** Markdown emphasis around a leading label ("**Table 1** Title") or the whole text is not part of it. */
function withoutEmphasis(text: string): string {
  return text
    .trim()
    .replace(/^(\*{1,2})(\S(?:.*?\S)?)\1(?=\s|$)/, "$2")
    .replace(/^\*{1,2}|\*{1,2}$/g, "")
    .trim();
}

/** TeX set between $ or $$ is the formula's own source: its backslashes are not Markdown escapes. */
const MATH_SPAN = /\$\$[\s\S]*?\$\$|\$(?=\S)[^$\n]*?\S\$(?!\d)/g;

/**
 * Text, section names and captions are stored as plain text: drop the escapes Markdown puts before
 * punctuation ("1\. Introduction", "\[BPA\]", "TadA\*"), which also kept numbered headings from
 * matching section rules ("8\. References").
 */
export function dropMarkdownEscapes(text: string): string {
  const unescape = (part: string) => part.replace(/\\([!-/:-@[-`{-~])/g, "$1");
  let plain = "";
  let last = 0;
  for (const math of text.matchAll(MATH_SPAN)) {
    plain += unescape(text.slice(last, math.index)) + math[0];
    last = math.index + math[0].length;
  }
  return plain + unescape(text.slice(last));
}

/** Inline markup left in a caption line (sub/superscripts, emphasis) as readable text, like body text. */
function readableCaption(text: string): string {
  if (!/<[a-z][^>]*>/i.test(text)) return text;
  const { document } = parseHTML(text);
  return [...document.childNodes].map(readableInlineText).join("").replace(/\s+/g, " ").trim();
}

/**
 * A table caption must identify a table, not merely inherit its surrounding section. AMA style (JAMA)
 * labels an article's only table "Table." with no number; some journals label tables "Chart N"
 * (Obesity Pillars). Headings run the figure-label test first, so a "Chart N" heading stays a figure's.
 */
function tableCaption(text: string): string | null {
  const plain = withoutEmphasis(text);
  return new RegExp(
    String.raw`^(?:(?:Table|Tab\.?|表|Chart)\s*${TABLE_NUMBER}(?:[.:：]\s*|\s+|$)(?!shows?\b|presents?\b|lists?\b)|Table\.\s+\S)`,
    "i",
  ).test(plain)
    ? plain
    : null;
}

export function markdownToRegions(md: string, imageMap: Map<string, string>): ContentRegion[] {
  const regions: ContentRegion[] = [];
  const lines = md.replace(/\n{3,}/g, "\n\n").split("\n");

  let currentHeading: string | null = null;
  // The section headings above the current point, by level: "## Results" then "### Cell culture" gives
  // ["Results", "Cell culture"]. A navigation label holds its level without naming a section.
  const headingStack: Array<{ level: number; name: string | null }> = [];
  const sectionPath = (): { sectionPath?: string[] } => {
    const path = headingStack.flatMap((h) => (h.name == null ? [] : [h.name]));
    return path.length > 0 ? { sectionPath: path } : {};
  };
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
    text = dropMarkdownEscapes(text);
    if (text.length > 0) {
      regions.push({
        type: "text",
        pageNum,
        sourcePage: null,
        sourceLinks: cleaned.links,
        content: text,
        caption: currentHeading,
        ...sectionPath(),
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
      // The label and the title as two paragraphs ("Table 1", then its title; OUP, Theranostics).
      const label = currentParagraphs.length >= 3 ? withoutEmphasis(currentParagraphs.at(-3) ?? "") : "";
      const labelIsParagraph = currentParagraphs.length === 3 || currentParagraphs.at(-4)?.trim() === "";
      if (explicit != null) {
        caption = explicit;
        currentParagraphs.pop();
      } else if (BARE_TABLE_LABEL.test(label) && labelIsParagraph) {
        caption = `${label} ${withoutEmphasis(last)}`;
        currentParagraphs.splice(-3);
      }
    }
    return caption == null ? null : dropMarkdownEscapes(readableCaption(caption));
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
        ...sectionPath(),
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
        ...sectionPath(),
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
      const heading = line.replace(/^#{1,6}\s+/, "").trim();
      // A figure label set as a heading is a caption, not a section: keep it as text where it
      // stands, so the paragraphs after the figure stay in their own section.
      if (FIGURE_LABEL.test(withoutEmphasis(heading))) {
        if (pendingTableCaption != null) currentParagraphs.push(pendingTableCaption, "");
        pendingTableCaption = null;
        currentParagraphs.push(heading, "");
        continue;
      }
      if (pendingTableCaption != null) currentParagraphs.push(pendingTableCaption);
      flushText();
      pendingTableCaption = tableCaption(heading);
      if (pendingTableCaption == null) {
        const name = dropMarkdownEscapes(heading);
        currentHeading = isPublisherNavigationLabel(name) ? null : name;
        const level = (/^#+/.exec(line)?.[0] ?? "#").length;
        while ((headingStack.at(-1)?.level ?? 0) >= level) headingStack.pop();
        headingStack.push({ level, name: currentHeading });
      }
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
          ...sectionPath(),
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
        ...sectionPath(),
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

  // Remove standalone publisher interface labels without discarding adjacent prose. Whether other text is
  // evidence is decided at retrieval by the evidence classifier, so nothing else is dropped at ingestion.
  return regions.filter((r) => r.type !== "text" || !isPublisherNavigationLabel(r.content.trim()));
}
