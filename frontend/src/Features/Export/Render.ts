import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import type { Element, Root, RootContent } from "hast";
import type { Nodes } from "mdast";
import { captionParagraphs, hastText as elementText } from "@/Lib/Captions";
import { formatReference, type ExportDocument } from "./Document";

export interface ExportLabels {
  references: string;
}

const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();
/** Metadata read as Markdown otherwise: "Radiation Oncology*Biology*Physics" would turn italic. */
const escapeMarkdown = (text: string): string => text.replace(/[\\`*_[\]<>]/gu, "\\$&");

const quoteBlock = (text: string): string =>
  text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");

/** Push every ATX heading outside code fences down `levels` (capped at h6), so a section nests under its own heading. */
function demoteHeadings(markdown: string, levels: number): string {
  let fenced = false;
  return markdown
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/u.test(line)) fenced = !fenced;
      if (fenced) return line;
      const heading = /^(#{1,6})(\s)/u.exec(line);
      if (heading?.[1] == null) return line;
      return `${"#".repeat(Math.min(6, heading[1].length + levels))}${line.slice(heading[1].length)}`;
    })
    .join("\n");
}

/**
 * A report's own list puts one entry per line, which Markdown joins into a single paragraph; each
 * entry becomes its own, and a bare "DOI: 10.…" a doi.org link like the generated entries.
 */
function reportReferenceParagraphs(list: string): string[] {
  return list
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => line.replace(/\bDOI:\s*(10\.\S+)/giu, "https://doi.org/$1"));
}

/**
 * Markdown for the clipboard's text/plain and the source of the HTML. References are "[n] entry"
 * paragraphs rather than an ordered list: a list renumbers from its first item, and a report's
 * follow-up passages carry numbers such as 92 and 106.
 */
export function toMarkdown(doc: ExportDocument, labels: ExportLabels): string {
  const blocks: string[] = [];
  if (doc.title != null) blocks.push(`# ${oneLine(doc.title)}`);
  if (doc.meta != null) blocks.push(`*${oneLine(doc.meta)}*`);
  if (doc.question != null) blocks.push(quoteBlock(doc.question));
  for (const section of doc.sections) {
    if (section.heading != null) blocks.push(`## ${oneLine(section.heading)}`);
    if (section.quote != null) blocks.push(quoteBlock(section.quote));
    const body = section.heading != null ? demoteHeadings(section.markdown, 1) : section.markdown;
    if (body.trim().length > 0) blocks.push(body.trim());
  }
  if (doc.referencesPreamble != null || doc.references.length > 0) {
    blocks.push(`## ${labels.references}`);
    if (doc.referencesPreamble != null) blocks.push(...reportReferenceParagraphs(doc.referencesPreamble));
    for (const reference of doc.references) {
      blocks.push(`[${reference.number}] ${formatReference(reference, escapeMarkdown)}`);
    }
  }
  return blocks.join("\n\n");
}

const CELL_STYLE = "border:1px solid #999;padding:4px 8px;vertical-align:top";
const BOX_STYLE =
  "border:1px solid #cbc7bc;border-left:3px solid #0d7a73;background-color:#f6f5f1;padding:8pt 12pt;margin:8pt 0";
const BOX_HEADER_LABEL = /^\s*(?:专栏|Box)\s*(?:\d+|[Nn#])?\s*[.．:：]/u;

/** Word and WPS draw a pasted table without borders unless the HTML asks for them. */
function borderTables(node: Root | RootContent): void {
  if (node.type !== "root" && node.type !== "element") return;
  if (node.type === "element") styleTableElement(node);
  for (const child of node.children) borderTables(child);
}

function styleTableElement(element: Element): void {
  if (element.tagName === "table") {
    element.properties.border = "1";
    element.properties.style = "border-collapse:collapse";
  } else if (element.tagName === "th" || element.tagName === "td") {
    element.properties.style = CELL_STYLE;
  } else if (element.tagName === "blockquote") {
    const firstP = element.children.find((child): child is Element => child.type === "element");
    const firstInline = firstP?.children.find((child): child is Element => child.type === "element");
    if (
      firstP?.tagName === "p" &&
      firstInline?.tagName === "strong" &&
      BOX_HEADER_LABEL.test(elementText(firstP.children))
    ) {
      element.properties.style = BOX_STYLE;
    }
  }
}

/** A caption is set a size below the body (10.5 pt in Word), as a paper sets it. */
function smallCaptions(tree: Root): void {
  for (const caption of captionParagraphs(tree)) caption.properties.style = "font-size:9pt";
}

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype)
  .use(() => borderTables)
  .use(() => smallCaptions)
  .use(rehypeStringify);

/** The HTML tree of the Markdown, for a caller that changes it before it is written (Word swaps figures in). */
export function markdownToTree(markdown: string): Root {
  return processor.runSync(processor.parse(markdown));
}

export function treeToHtml(tree: Root): string {
  return processor.stringify(tree);
}

/** Semantic HTML (no classes, no page chrome) rendered from the same Markdown, for clipboard text/html and Word. */
export function markdownToHtml(markdown: string): string {
  return treeToHtml(markdownToTree(markdown));
}

/**
 * Keep Markdown formatting in plain-text destinations, with the same PNGs as the HTML copy: one
 * source per Mermaid block in document order, null for a figure that stays as its code.
 */
export function withFigureImages(markdown: string, sources: ReadonlyArray<string | null>): string {
  const replacements: { start: number; end: number; image: string }[] = [];
  let blocks = 0;
  const visit = (node: Nodes): void => {
    if (node.type === "code" && node.lang === "mermaid") {
      const index = blocks++;
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start == null || end == null || index >= sources.length) throw new Error("Missing rendered figure");
      const src = sources[index];
      if (src != null) replacements.push({ start, end, image: `![Figure ${index + 1}](${src})` });
    }
    if ("children" in node) node.children.forEach(visit);
  };
  visit(processor.parse(markdown));
  for (const { start, end, image } of replacements.reverse()) {
    markdown = markdown.slice(0, start) + image + markdown.slice(end);
  }
  return markdown;
}
