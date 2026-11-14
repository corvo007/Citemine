import type { Literal, Node, Parent } from "unist";

/** A stretch of the markdown source to mark, by UTF-16 offsets into the source string. */
export interface TextHighlight {
  start: number;
  end: number;
  className: string;
  title?: string;
}

/** Inline nodes without children that a mark can wrap whole (remark-math's inline formula, inline code). */
const WHOLE_INLINE = new Set(["inlineCode", "inlineMath"]);

const isParent = (node: Node): node is Parent => "children" in node && Array.isArray(node.children);
const isText = (node: Node): node is Literal & { value: string } =>
  node.type === "text" && "value" in node && typeof node.value === "string";

function mark(highlight: TextHighlight, children: Node[]): Parent {
  return {
    type: "textHighlight",
    // remark-rehype turns a node it does not know into the element named here.
    data: { hName: "mark", hProperties: { className: highlight.className, title: highlight.title } },
    children,
  };
}

const textNode = (value: string): Literal => ({ type: "text", value });

/**
 * A remark plugin that wraps the given stretches of the source in <mark>. It works on the parsed tree, so
 * the text still renders as markdown (emphasis, formulas, links); a stretch that crosses such a node marks
 * the text on both sides of the boundary. Text whose source spelling differs from its rendered text (an
 * escape, a character reference) is marked only when a stretch covers the whole of it.
 */
export function remarkTextHighlights(highlights: readonly TextHighlight[]) {
  const ordered = [...highlights].filter((h) => h.end > h.start).sort((a, b) => a.start - b.start);
  const covering = (start: number, end: number): TextHighlight | undefined =>
    ordered.find((h) => h.start <= start && h.end >= end);

  function split(node: Literal & { value: string }, start: number): Node[] {
    const end = start + node.value.length;
    const out: Node[] = [];
    let cursor = start;
    for (const highlight of ordered) {
      if (highlight.end <= cursor || highlight.start >= end) continue;
      const from = Math.max(highlight.start, cursor);
      const to = Math.min(highlight.end, end);
      if (from > cursor) out.push(textNode(node.value.slice(cursor - start, from - start)));
      out.push(mark(highlight, [textNode(node.value.slice(from - start, to - start))]));
      cursor = to;
    }
    if (cursor === start) return [node];
    if (cursor < end) out.push(textNode(node.value.slice(cursor - start)));
    return out;
  }

  function visit(parent: Parent): void {
    parent.children = parent.children.flatMap((child): Node[] => {
      const start = child.position?.start.offset;
      const end = child.position?.end.offset;
      if (isText(child) && start != null && end != null) {
        if (child.value.length === end - start) return split(child, start);
        const whole = covering(start, end);
        return whole == null ? [child] : [mark(whole, [child])];
      }
      if (WHOLE_INLINE.has(child.type) && start != null && end != null) {
        const whole = covering(start, end);
        return whole == null ? [child] : [mark(whole, [child])];
      }
      if (isParent(child)) visit(child);
      return [child];
    });
  }

  return () => (tree: Node) => {
    if (ordered.length > 0 && isParent(tree)) visit(tree);
  };
}
