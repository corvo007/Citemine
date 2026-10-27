import type { SlideImage } from "yet-another-react-lightbox";

/** Give the lightbox a standalone vector image with real dimensions, including Mermaid's HTML labels. */
export function svgPreview(source: string): SlideImage {
  const document = new DOMParser().parseFromString(source, "image/svg+xml");
  const svg = document.documentElement;
  const [, , width, height] = (svg.getAttribute("viewBox") ?? "")
    .trim()
    .split(/[\s,]+/u)
    .map(Number);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("The figure has no valid SVG viewBox");
  }
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  // Mermaid's responsive max-width otherwise shrinks a standalone SVG inside its own viewport.
  svg.removeAttribute("style");
  return {
    src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`,
    width,
    height,
  };
}
