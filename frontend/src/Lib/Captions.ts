import type { Element, ElementContent, Root, RootContent } from "hast";

/** A ```mermaid fence in HTML: `pre > code.language-mermaid`. */
export function isMermaidBlock(element: Element): boolean {
  if (element.tagName !== "pre") return false;
  const code = element.children.find((child): child is Element => child.type === "element" && child.tagName === "code");
  const classes = code?.properties.className;
  return Array.isArray(classes) && classes.includes("language-mermaid");
}

export function hastText(nodes: readonly ElementContent[]): string {
  return nodes
    .map((node) => (node.type === "text" ? node.value : node.type === "element" ? hastText(node.children) : ""))
    .join("");
}

const TABLE_LABEL = /^\s*(?:表|Table)\s*(?:\d+|[Nn#](?=[.．:：\s]|$))/u;
const FIGURE_LABEL = /^\s*(?:图|Figure|Fig\.)\s*(?:\d+|[Nn#](?=[.．:：\s]|$))/u;

/**
 * The caption paragraphs of a report's tables and figures: a paragraph opening with "表 N" /
 * "Table N" beside a table, or "图 N" / "Figure N" beside a Mermaid block. The writer puts a table's
 * caption above or below it and a figure's below, so a table looks above first and a figure below
 * first; each takes one, so prose after a captioned table that names it ("表 3 的选行…") stays prose.
 */
export function captionParagraphs(tree: Root): Element[] {
  const captions: Element[] = [];
  const visit = (parent: Root | Element) => {
    const children: readonly RootContent[] = parent.children;
    const blocks = children.filter((child): child is Element => child.type === "element");
    blocks.forEach((block, index) => {
      const isTable = block.tagName === "table";
      if (!isTable && !isMermaidBlock(block)) return;
      const label = isTable ? TABLE_LABEL : FIGURE_LABEL;
      const [first, second] = isTable ? [blocks[index - 1], blocks[index + 1]] : [blocks[index + 1], blocks[index - 1]];
      const caption = [first, second].find(
        (candidate) =>
          candidate?.tagName === "p" && !captions.includes(candidate) && label.test(hastText(candidate.children)),
      );
      if (caption != null) captions.push(caption);
    });
    for (const block of blocks) visit(block);
  };
  visit(tree);
  return captions;
}
