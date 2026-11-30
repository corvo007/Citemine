import type { NativeDetection } from "@citemine/docext";
import type { DocextModule } from "@/Lib/Native/Docext";

type EmbeddedImage = ReturnType<DocextModule["extractImages"]>[number];
type Box = NativeDetection["box"];
const area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
function union(boxes: Box[]): Box {
  return [
    Math.min(...boxes.map((b) => b[0])),
    Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])),
    Math.max(...boxes.map((b) => b[3])),
  ];
}

/**
 * An embedded image covering the page, margins included, is the page itself: a scan under its OCR text, or a
 * background set under born-digital text. Figures sit inside the margins: across the embedded images of 41 sampled
 * papers the largest figure covered 63% of its page, and none fell between 70% and 95%, while page images covered
 * 95% or more. `pageWidth` and `pageHeight` are in PDF points, as image boxes are.
 */
export function coversPage(image: EmbeddedImage, pageWidth: number, pageHeight: number): boolean {
  const b = image.bbox;
  const inter =
    Math.max(0, Math.min(b.x2, pageWidth) - Math.max(b.x1, 0)) *
    Math.max(0, Math.min(b.y2, pageHeight) - Math.max(b.y1, 0));
  return inter >= 0.9 * pageWidth * pageHeight;
}

/**
 * An embedded composite figure provides a reliable group boundary for PPV3 panels.
 * Render that entire placement once, preserving vector overlays and its caption.
 */
export function completeFigureRegions(
  detections: NativeDetection[],
  embedded: EmbeddedImage[],
  captions: Map<NativeDetection, string>,
  zoom: number,
) {
  const claimed = new Set<NativeDetection>();
  const regions: Array<{ box: Box; label: string; caption: string | null }> = [];
  const ordered = [...embedded].sort(
    (a, b) => (b.bbox.x2 - b.bbox.x1) * (b.bbox.y2 - b.bbox.y1) - (a.bbox.x2 - a.bbox.x1) * (a.bbox.y2 - a.bbox.y1),
  );
  for (const image of ordered) {
    const b = image.bbox;
    const imageBox: Box = [b.x1 * zoom, b.y1 * zoom, b.x2 * zoom, b.y2 * zoom];
    if (area(imageBox) <= 0) continue;
    const panels = detections.filter((d) => !claimed.has(d) && overlap(d.box, imageBox) / area(d.box) > 0.85);
    if (panels.length === 0) continue;
    const panelBox = union(panels.map((d) => d.box));
    // A full-page raster beneath a small plotted region is not a figure boundary.
    if (overlap(panelBox, imageBox) / area(imageBox) < 0.55) continue;
    panels.forEach((d) => claimed.add(d));
    const caption = [
      ...new Set(
        panels.flatMap((d) => {
          const text = captions.get(d);
          return text == null ? [] : [text];
        }),
      ),
    ].join(" ");
    regions.push({
      box: union([imageBox, panelBox]),
      label: panels.length === 1 ? (panels[0]?.label ?? "image") : "image",
      caption: caption.length > 0 ? caption : null,
    });
  }
  for (const det of detections) {
    if (!claimed.has(det)) regions.push({ box: det.box, label: det.label, caption: captions.get(det) ?? null });
  }
  return regions;
}
