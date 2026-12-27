import type { Element, Root } from "hast";
import { hastText, isMermaidBlock } from "@/Lib/Captions";
import { renderMermaid } from "@/Lib/Mermaid";
import { svgPreview } from "@/Lib/FigurePreview";
import { imageToPng, type PngImage } from "@/Lib/ImagePng";

const SCALE = 2;
let figureId = 0;
const FONT_FAMILY = '-apple-system, "PingFang SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif';

/** The `pre > code.language-mermaid` blocks of a tree, in document order. */
function mermaidBlocks(node: Root | Element): Element[] {
  return node.children.flatMap((child) => {
    if (child.type !== "element") return [];
    return isMermaidBlock(child) ? [child] : mermaidBlocks(child);
  });
}

/**
 * A report figure drawn again for a document: the neutral print theme whatever the page's theme,
 * and labels as SVG text (HTML labels sit in a foreignObject, which would taint the canvas).
 */
export async function renderFigure(code: string): Promise<PngImage> {
  const { svg } = await renderMermaid(`export-figure-${figureId++}`, code, {
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    theme: "neutral",
    fontFamily: FONT_FAMILY,
    htmlLabels: false,
    quadrantChart: { chartWidth: 700, chartHeight: 500 },
    flowchart: { curve: "basis" },
  });
  return imageToPng(svgPreview(svg).src, SCALE);
}

/**
 * Turn each Mermaid block into a picture, one at a time (Mermaid's configuration is global). One
 * entry per block, in document order; a figure that fails is null and stays as its source, so one
 * broken diagram never stops the rest of the document.
 */
export async function embedFigures(tree: Root): Promise<Array<PngImage | null>> {
  const figures: Array<PngImage | null> = [];
  for (const [index, block] of mermaidBlocks(tree).entries()) {
    try {
      const figure = await renderFigure(hastText(block.children));
      figures.push(figure);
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
      figures.push(null);
      console.warn("Export: a figure could not be drawn and stays as its source", err);
    }
  }
  return figures;
}
