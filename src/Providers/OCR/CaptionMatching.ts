import type { NativeDetection } from "@citemine/docext";

const TABLE_HEAD = /^\s*(?:Table|Tab\.|表)\s*\w/i;
const FIGURE_HEAD = /^\s*(Fig(?:ure)?\.?|Scheme|图)\s*\w/i;

/** The caption label, which decides the targets and which captions share a placement convention. */
type Label = "table" | "figure" | "scheme";
/** `order` is the target's position in detection order. */
type Candidate = { target: NativeDetection; gap: number; order: number };
export type FigureAnchor = { caption: NativeDetection; target: NativeDetection; above: boolean };
type Placed = {
  det: NativeDetection;
  text: string;
  label: Label | null;
  above: Candidate | null;
  below: Candidate | null;
};

/** The label a caption opens with ("Figure 2.", "Scheme 1", "Table 3:"), or null for an unlabelled one. */
function captionLabel(text: string): Label | null {
  if (TABLE_HEAD.test(text)) return "table";
  const word = FIGURE_HEAD.exec(text)?.[1];
  if (word == null) return null;
  return /^scheme$/i.test(word) ? "scheme" : "figure";
}

/** The nearer of two candidates; on a tie, the one detected first. */
function nearer(a: Candidate | null, b: Candidate | null): Candidate | null {
  if (a == null) return b;
  if (b == null) return a;
  return b.gap < a.gap || (b.gap === a.gap && b.order < a.order) ? b : a;
}

/** Nearest target above and below a caption, among those sharing at least 30% of the narrower width. */
function nearestBySide(cap: NativeDetection, targets: readonly NativeDetection[], maxGap: number) {
  let above: Candidate | null = null;
  let below: Candidate | null = null;
  for (const [order, target] of targets.entries()) {
    const hOverlap = Math.min(cap.box[2], target.box[2]) - Math.max(cap.box[0], target.box[0]);
    const minWidth = Math.min(cap.box[2] - cap.box[0], target.box[2] - target.box[0]);
    if (minWidth <= 0 || hOverlap / minWidth < 0.3) continue;
    const gap = Math.max(0, cap.box[1] - target.box[3], target.box[1] - cap.box[3]);
    if (gap >= maxGap) continue;
    const candidate = { target, gap, order };
    if (target.box[1] + target.box[3] < cap.box[1] + cap.box[3]) above = nearer(above, candidate);
    else below = nearer(below, candidate);
  }
  return { above, below };
}

/**
 * Attach each caption to the nearest table or figure on its page; captions that land on the same target are joined.
 *
 * A labelled caption between two targets (Figure 2's caption, with Figure 3 just below it) is a near tie on
 * distance. A journal sets each kind of caption on one side of its object (figure captions below, table and
 * scheme titles above, in most), so the side is read from the page: labelled captions of the same kind that
 * have a target on one side only vote, and the caption between two targets takes the side they agree on. Without
 * votes, or on a tied vote, the nearest target wins. The side is voted per kind rather than per target because a
 * figure the layout model splits into panels is several targets.
 */
export function matchCaptions(
  captions: ReadonlyArray<{ det: NativeDetection; text: string }>,
  tableDets: readonly NativeDetection[],
  imageDets: readonly NativeDetection[],
  maxGap: number,
): {
  captionMap: Map<NativeDetection, string>;
  tableCaptionDets: Set<NativeDetection>;
  /** Each labelled figure or scheme caption, the image it was given, and whether that image is above it. */
  figureAnchors: FigureAnchor[];
  /** Captions that open with a figure, scheme or table label. */
  labelledCaptions: Set<NativeDetection>;
} {
  const placed: Placed[] = captions.map(({ det, text }) => {
    const label = captionLabel(text);
    const targets = label === "table" ? tableDets : label != null ? imageDets : [...tableDets, ...imageDets];
    return { det, text, label, ...nearestBySide(det, targets, maxGap) };
  });
  const votes = new Map<Label, { above: number; below: number }>();
  for (const p of placed) {
    if (p.label == null || (p.above == null) === (p.below == null)) continue;
    const tally = votes.get(p.label) ?? { above: 0, below: 0 };
    if (p.above != null) tally.above++;
    else tally.below++;
    votes.set(p.label, tally);
  }

  const captionMap = new Map<NativeDetection, string>();
  const tableCaptionDets = new Set<NativeDetection>();
  const figureAnchors: FigureAnchor[] = [];
  for (const p of placed) {
    let pick = nearer(p.above, p.below);
    const tally = p.label == null ? undefined : votes.get(p.label);
    if (p.above != null && p.below != null && tally != null && tally.above !== tally.below) {
      pick = tally.above > tally.below ? p.above : p.below;
    }
    if (pick == null) continue;
    const existing = captionMap.get(pick.target);
    captionMap.set(pick.target, existing != null ? `${existing} ${p.text}` : p.text);
    if (tableDets.includes(pick.target)) tableCaptionDets.add(p.det);
    if (p.label === "figure" || p.label === "scheme")
      figureAnchors.push({ caption: p.det, target: pick.target, above: pick === p.above });
  }
  const labelledCaptions = new Set(placed.flatMap((p) => (p.label == null ? [] : [p.det])));
  return { captionMap, tableCaptionDets, figureAnchors, labelledCaptions };
}
