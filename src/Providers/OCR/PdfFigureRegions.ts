import type { NativeDetection } from "@citemine/docext";
import type { DocextModule } from "@/Lib/Native/Docext";
import { CAPTION_LABELS } from "./BlockLabels";
import type { FigureAnchor } from "./CaptionMatching";

type EmbeddedImage = ReturnType<DocextModule["extractImages"]>[number];
type Box = NativeDetection["box"];
/** The panels of one figure; `target` is the one its caption was matched to. */
type PanelGroup = { target: NativeDetection; panels: NativeDetection[] };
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

/** The distinct captions the panels carry, in panel order, joined. */
function joinedCaption(panels: readonly NativeDetection[], captions: Map<NativeDetection, string>): string | null {
  const caption = [
    ...new Set(
      panels.flatMap((d) => {
        const text = captions.get(d);
        return text == null ? [] : [text];
      }),
    ),
  ].join(" ");
  return caption.length > 0 ? caption : null;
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
 * Panels of one figure, gathered from its caption. The layout model splits a figure drawn as vector graphics into
 * panels, and only the panel nearest the caption is given it. In the model's reading order a figure's panels run up
 * to a caption below them (or on from a title above them), with nothing between but unlabelled captions such as
 * panel letters. The run from the caption towards its image, kept to panels on that side of the caption and under
 * its width, is the figure; a run that does not reach the caption's own image is not used.
 */
export function panelGroups(
  anchors: readonly FigureAnchor[],
  pageDetections: readonly NativeDetection[],
  imageDets: readonly NativeDetection[],
  labelledCaptions: ReadonlySet<NativeDetection>,
): PanelGroup[] {
  const ordered = pageDetections.flatMap((d) => (d.readOrder == null ? [] : [{ d, order: d.readOrder }]));
  ordered.sort((a, b) => a.order - b.order);
  const images = new Set(imageDets);
  const taken = new Set<NativeDetection>();
  const groups: PanelGroup[] = [];
  for (const { caption, target, above } of anchors) {
    const start = ordered.findIndex((o) => o.d === caption);
    if (start < 0) continue;
    const step = above ? -1 : 1;
    const captionMid = (caption.box[1] + caption.box[3]) / 2;
    const run: NativeDetection[] = [];
    for (let i = start + step; i >= 0 && i < ordered.length; i += step) {
      const d = ordered[i]?.d;
      if (d == null) break;
      if (CAPTION_LABELS.has(d.label) && !labelledCaptions.has(d)) continue;
      const mid = (d.box[1] + d.box[3]) / 2;
      const width = d.box[2] - d.box[0];
      const shared = Math.min(d.box[2], caption.box[2]) - Math.max(d.box[0], caption.box[0]);
      const onSide = above ? mid < captionMid : mid > captionMid;
      if (!images.has(d) || taken.has(d) || !onSide || width <= 0 || shared / width < 0.3) break;
      run.push(d);
    }
    if (run.length < 2 || !run.includes(target)) continue;
    run.forEach((d) => taken.add(d));
    groups.push({ target, panels: [target, ...run.filter((d) => d !== target)] });
  }
  return groups;
}

/**
 * An embedded composite figure provides a reliable group boundary for PPV3 panels.
 * Render that entire placement once, preserving vector overlays and its caption.
 * Panels left over that `panelGroups` gathered under one caption render as one figure too.
 */
export function completeFigureRegions(
  detections: NativeDetection[],
  embedded: EmbeddedImage[],
  captions: Map<NativeDetection, string>,
  zoom: number,
  groups: readonly PanelGroup[],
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
    regions.push({
      box: union([imageBox, panelBox]),
      label: panels.length === 1 ? (panels[0]?.label ?? "image") : "image",
      caption: joinedCaption(panels, captions),
    });
  }
  for (const { panels } of groups) {
    if (panels.some((d) => claimed.has(d))) continue;
    panels.forEach((d) => claimed.add(d));
    regions.push({ box: union(panels.map((d) => d.box)), label: "image", caption: joinedCaption(panels, captions) });
  }
  for (const det of detections) {
    if (!claimed.has(det)) regions.push({ box: det.box, label: det.label, caption: captions.get(det) ?? null });
  }
  return regions;
}
