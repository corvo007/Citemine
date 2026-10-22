import type { BBox } from "@/Types/Retrieval";

/** A layout area and its place in the reading order the layout model predicts for the page. */
export interface ReadingArea {
  box: BBox;
  order: number;
}

/** Share of `region` covered by `area`. */
function coveredShare(region: BBox, area: BBox): number {
  const width = Math.min(region.x2, area.x2) - Math.max(region.x1, area.x1);
  const height = Math.min(region.y2, area.y2) - Math.max(region.y1, area.y1);
  const size = (region.x2 - region.x1) * (region.y2 - region.y1);
  return width > 0 && height > 0 && size > 0 ? (width * height) / size : 0;
}

/**
 * One page's regions in the order the layout model reads its areas, not the order the PDF draws them:
 * publishers draw a right column first or the title last, and the content stream follows them.
 * A region in no area keeps its place right after the region drawn before it; regions within one
 * area keep the order they were drawn in.
 */
export function orderByLayout<T extends { bbox: BBox }>(regions: T[], areas: readonly ReadingArea[]): T[] {
  let previous = -Infinity;
  return regions
    .map((region, index) => {
      let order: number | null = null;
      let best = 0.3;
      for (const area of areas) {
        const share = coveredShare(region.bbox, area.box);
        if (share > best) {
          best = share;
          order = area.order;
        }
      }
      previous = order ?? previous;
      return { region, order: previous, index };
    })
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .map(({ region }) => region);
}
