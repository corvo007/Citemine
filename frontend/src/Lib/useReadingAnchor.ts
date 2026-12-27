import { useEffect, type RefObject } from "react";

/** Long enough for a reflow's later steps (a re-render, then layout) to land on the same anchor. */
const SETTLE_MS = 300;

/** Where the anchor is now, or null once it has left the page. */
type Locate = () => DOMRect | null;

/**
 * Keeps the reader's place in a scrolling column when the column or its content changes size: a
 * source panel docking beside it, being dragged wider or closing, or the window resizing. The place
 * is what the reader just clicked (the citation that opened the panel) until they scroll, then the
 * line at the top of the view. Safari has no scroll anchoring and Chromium's picks its own anchor,
 * so a citation would otherwise reflow out of sight; measuring after the browser's own adjustment
 * keeps the two from adding up.
 */
export function useReadingAnchor(ref: RefObject<HTMLElement | null>, enabled: boolean): void {
  useEffect(() => {
    const scroller = ref.current;
    if (!enabled || scroller == null) return;
    let anchor: { locate: Locate; top: number } | null = null;
    let pinned = false;
    let frame = 0;
    // A reflow comes in steps (the box narrows, then the outline folds away and the text reflows
    // again), and the scrolls this hook and the browser make in between are not the reader's: until
    // it settles they keep the same anchor. The reader's own wheel, touch, keys or pointer end it.
    let settlingUntil = 0;
    const topIn = (box: DOMRect) => box.top - scroller.getBoundingClientRect().top;
    const remember = (locate: Locate | null) => {
      const box = locate?.();
      anchor = locate == null || box == null ? null : { locate, top: topIn(box) };
    };
    const onScroll = () => {
      if (performance.now() < settlingUntil) return;
      pinned = false;
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!pinned) remember(lineInView(scroller));
      });
    };
    const onReaderInput = () => {
      settlingUntil = 0;
    };
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const control = event.target.closest("button, a, [role='button']");
      remember(
        control != null
          ? locateElement(control)
          : (characterAt(scroller, event.clientX, event.clientY) ?? locateElement(event.target)),
      );
      pinned = true;
    };
    // A change of width starts a reflow, whoever then corrects the scroll (Chromium's own anchoring
    // may get there first). Content only growing taller (a follow-up streaming in) does not, so a
    // reader scrolling meanwhile is not held back.
    const widths = new WeakMap<Element, number>();
    const observer = new ResizeObserver((entries) => {
      const reflowing = entries.some((entry) => {
        const before = widths.get(entry.target);
        widths.set(entry.target, entry.contentRect.width);
        return before != null && before !== entry.contentRect.width;
      });
      if (reflowing) settlingUntil = performance.now() + SETTLE_MS;
      const box = anchor?.locate();
      if (anchor == null || box == null) {
        remember(lineInView(scroller));
        return;
      }
      const shift = topIn(box) - anchor.top;
      if (Math.abs(shift) < 1) return;
      scroller.scrollTop += shift;
      settlingUntil = performance.now() + SETTLE_MS;
    });
    remember(lineInView(scroller));
    scroller.addEventListener("scroll", onScroll, { passive: true });
    scroller.addEventListener("click", onClick, true);
    scroller.addEventListener("wheel", onReaderInput, { passive: true });
    scroller.addEventListener("touchmove", onReaderInput, { passive: true });
    scroller.addEventListener("pointerdown", onReaderInput);
    scroller.addEventListener("keydown", onReaderInput);
    // The column's content reflows again after the box settles (an outline folding away once the
    // column turns out too narrow for it), so the content is watched as well as the box.
    observer.observe(scroller);
    for (const child of scroller.children) observer.observe(child);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("click", onClick, true);
      scroller.removeEventListener("wheel", onReaderInput);
      scroller.removeEventListener("touchmove", onReaderInput);
      scroller.removeEventListener("pointerdown", onReaderInput);
      scroller.removeEventListener("keydown", onReaderInput);
    };
  }, [ref, enabled]);
}

function locateElement(element: Element): Locate {
  return () => (element.isConnected ? element.getBoundingClientRect() : null);
}

/**
 * The character under a point, so the anchor is the line being read rather than its whole
 * paragraph, which grows and shrinks around that line as the column changes width.
 */
function characterAt(scroller: HTMLElement, x: number, y: number): Locate | null {
  const caret = caretAt(x, y);
  if (caret == null || caret.node.nodeType !== Node.TEXT_NODE || !scroller.contains(caret.node)) return null;
  const { node } = caret;
  const length = node.textContent?.length ?? 0;
  if (length === 0) return null;
  const offset = Math.min(caret.offset, length - 1);
  const range = document.createRange();
  range.setStart(node, offset);
  range.setEnd(node, offset + 1);
  return () => (node.isConnected ? range.getBoundingClientRect() : null);
}

/** The standard call where the browser has it (Firefox has only this one), WebKit's older one otherwise. */
function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  // The DOM types declare both as always present, but a browser may have only one (Firefox lacks the second).
  if (typeof document.caretPositionFromPoint === "function") {
    const position = document.caretPositionFromPoint(x, y);
    return position == null ? null : { node: position.offsetNode, offset: position.offset };
  }
  const range = document.caretRangeFromPoint(x, y);
  return range == null ? null : { node: range.startContainer, offset: range.startOffset };
}

/**
 * The line near the top of the column, a third of the way in so a centred column or an outline on
 * the right does not miss it. Where no text is under the point (a figure, a gap), a small element
 * stands in; a wrapper taller than half the view would not move with the line, so it is skipped.
 */
function lineInView(scroller: HTMLElement): Locate | null {
  const box = scroller.getBoundingClientRect();
  const x = box.left + box.width / 3;
  for (const offset of [8, 32, 64, 128]) {
    const y = box.top + offset;
    const character = characterAt(scroller, x, y);
    if (character != null) return character;
    const element = document.elementFromPoint(x, y);
    if (
      element != null &&
      element !== scroller &&
      scroller.contains(element) &&
      element.getBoundingClientRect().height < box.height / 2
    ) {
      return locateElement(element);
    }
  }
  return null;
}
