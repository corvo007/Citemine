/** A match this close to a scroller's edge counts as out of view. */
const MARGIN = 48;

function scrolls(element: Element, axis: "x" | "y"): boolean {
  const overflowing =
    axis === "y" ? element.scrollHeight > element.clientHeight : element.scrollWidth > element.clientWidth;
  if (!overflowing) return false;
  if (element === element.ownerDocument.scrollingElement) return true;
  const overflow = getComputedStyle(element)[axis === "y" ? "overflowY" : "overflowX"];
  return overflow === "auto" || overflow === "scroll";
}

/** Move `scroller` along one axis so the span [start, end) of the match sits in its middle, unless it is well inside. */
function centre(scroller: Element, axis: "x" | "y", start: number, end: number): void {
  const page = scroller === scroller.ownerDocument.scrollingElement;
  const box = page ? null : scroller.getBoundingClientRect();
  const origin = axis === "y" ? (box?.top ?? 0) + scroller.clientTop : (box?.left ?? 0) + scroller.clientLeft;
  const size = axis === "y" ? scroller.clientHeight : scroller.clientWidth;
  const margin = Math.min(MARGIN, size / 4);
  if (start >= origin + margin && end <= origin + size - margin) return;
  const delta = (start + end) / 2 - (origin + size / 2);
  if (axis === "y") scroller.scrollTop += delta;
  else scroller.scrollLeft += delta;
}

/**
 * Scroll a match into the middle of every scroller holding it, innermost first, leaving it where it
 * is when already well in view: the match itself, not its paragraph or row, which in a long thinking
 * text or an opened research note is thousands of pixels tall.
 */
export function scrollRangeIntoView(range: Range): void {
  const anchor = range.startContainer.parentElement;
  if (anchor == null) return;
  for (let details = anchor.closest("details"); details != null; details = details.parentElement?.closest("details") ?? null) {
    if (!details.open) details.open = true;
  }
  // Without layout (a hidden element, or no layout engine) only the element can be brought in.
  const measurable = typeof range.getBoundingClientRect === "function";
  const first = measurable ? range.getBoundingClientRect() : null;
  if (first == null || (first.width === 0 && first.height === 0)) {
    anchor.scrollIntoView?.({ block: "center", inline: "nearest" });
    return;
  }
  for (let scroller = anchor.parentElement; scroller != null; scroller = scroller.parentElement) {
    for (const axis of ["y", "x"] as const) {
      if (!scrolls(scroller, axis)) continue;
      // Measured again: scrolling an inner scroller moved the match.
      const rect = range.getBoundingClientRect();
      centre(scroller, axis, axis === "y" ? rect.top : rect.left, axis === "y" ? rect.bottom : rect.right);
    }
  }
}
