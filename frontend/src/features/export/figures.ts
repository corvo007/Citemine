import type { Element, ElementContent, Root } from "hast";
import { loadMermaid } from "@/lib/mermaid";

interface RenderedFigure {
  src: string;
  /** CSS pixels; the PNG has twice as many. */
  width: number;
  height: number;
}

const SCALE = 2;
const FONT_FAMILY = '-apple-system, "PingFang SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif';

function isMermaidBlock(element: Element): boolean {
  if (element.tagName !== "pre") return false;
  const code = element.children.find((child): child is Element => child.type === "element" && child.tagName === "code");
  const classes = code?.properties.className;
  return Array.isArray(classes) && classes.includes("language-mermaid");
}

/** The `pre > code.language-mermaid` blocks of a tree, in document order. */
function mermaidBlocks(node: Root | Element): Element[] {
  return node.children.flatMap((child) => {
    if (child.type !== "element") return [];
    return isMermaidBlock(child) ? [child] : mermaidBlocks(child);
  });
}

function textOf(nodes: readonly ElementContent[]): string {
  return nodes.map((node) => (node.type === "text" ? node.value : node.type === "element" ? textOf(node.children) : "")).join("");
}

/** Draw Mermaid's SVG onto a white canvas as a PNG, which every word processor shows (docx needs one beside an SVG anyway). */
async function svgToPng(svg: string): Promise<RenderedFigure> {
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = parsed.documentElement;
  if (root.nodeName !== "svg" || parsed.querySelector("parsererror") != null) throw new Error("Mermaid returned no SVG");
  const box = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/u).map(Number);
  const width = Math.ceil(box[2] ?? 0);
  const height = Math.ceil(box[3] ?? 0);
  if (!(width > 0 && height > 0)) throw new Error("Figure has no size");
  // Mermaid sizes the SVG to its container (width 100%); an image needs its own size.
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width * SCALE;
  canvas.height = height * SCALE;
  const context = canvas.getContext("2d");
  if (context == null) throw new Error("Canvas unavailable");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { src: canvas.toDataURL("image/png"), width, height };
}

/**
 * A report figure drawn again for a document: the neutral print theme whatever the page's theme,
 * and labels as SVG text (HTML labels sit in a foreignObject, which would taint the canvas).
 */
async function renderFigure(code: string, index: number): Promise<RenderedFigure> {
  const mermaid = await loadMermaid();
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "neutral",
    fontFamily: FONT_FAMILY,
    htmlLabels: false,
    quadrantChart: { chartWidth: 700, chartHeight: 500 },
    flowchart: { curve: "basis" },
  });
  const { svg } = await mermaid.render(`export-figure-${index}`, code.trim());
  return svgToPng(svg);
}

/**
 * Turn each Mermaid block into a picture, one at a time (Mermaid's configuration is global). A
 * figure that fails stays as its source, as it does on the page.
 */
export async function embedFigures(tree: Root): Promise<void> {
  for (const [index, block] of mermaidBlocks(tree).entries()) {
    try {
      const figure = await renderFigure(textOf(block.children), index);
      block.tagName = "figure";
      block.properties = {};
      block.children = [
        {
          type: "element",
          tagName: "img",
          properties: { src: figure.src, width: figure.width, height: figure.height, alt: `Figure ${index + 1}` },
          children: [],
        },
      ];
    } catch (err) {
      console.warn("Word export: a figure could not be drawn and stays as its source", err);
    }
  }
}
