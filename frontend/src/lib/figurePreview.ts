import type { SlideImage } from "yet-another-react-lightbox";

/** The SVG's size: its viewBox, else its own width and height; null when it states neither. */
function svgSize(svg: Element): { width: number; height: number } | null {
  const [, , boxWidth, boxHeight] = (svg.getAttribute("viewBox") ?? "")
    .trim()
    .split(/[\s,]+/u)
    .map(Number);
  const candidates = [
    [boxWidth, boxHeight],
    [parseFloat(svg.getAttribute("width") ?? ""), parseFloat(svg.getAttribute("height") ?? "")],
  ];
  const found = candidates.find(
    ([width, height]) => Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0,
  );
  return found == null ? null : { width: found[0], height: found[1] };
}

/**
 * Give the lightbox a standalone vector image with real dimensions, including Mermaid's HTML labels.
 * An SVG that states no size opens at whatever size the browser gives it.
 */
export function svgPreview(source: string): SlideImage {
  const document = new DOMParser().parseFromString(source, "image/svg+xml");
  const svg = document.documentElement;
  const size = svgSize(svg);
  if (size != null) {
    svg.setAttribute("width", String(size.width));
    svg.setAttribute("height", String(size.height));
  }
  // Mermaid's responsive max-width otherwise shrinks a standalone SVG inside its own viewport.
  svg.removeAttribute("style");
  return {
    src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`,
    ...size,
  };
}
