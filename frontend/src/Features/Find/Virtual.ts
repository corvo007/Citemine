import type { RefObject } from "react";
import type { VirtuosoHandle } from "react-virtuoso";
import type { FindTarget } from "./Context";

/**
 * Bring a virtual list's row onto the screen for page find, once the list exists (a reveal may be
 * what mounts it). A row already on screen stays put; find then centres the match itself, not the
 * row, which can be thousands of pixels tall. The list repeats its own scroll while it measures the
 * rows it brought in, which would undo find's, so the target is held until the list is done.
 */
export function scrollRowIntoView(list: RefObject<VirtuosoHandle | null>, index: number, target: FindTarget): void {
  const release = target.hold();
  let tries = 0;
  const attempt = () => {
    const handle = list.current;
    if (handle == null) {
      if (++tries < 30) requestAnimationFrame(attempt);
      else release();
      return;
    }
    handle.scrollIntoView({
      index,
      behavior: "auto",
      calculateViewLocation: ({ itemTop, itemBottom, viewportTop, viewportBottom }) => {
        if (itemBottom > viewportTop && itemTop < viewportBottom) return null;
        // A tall row (an opened note) comes in at its top; find takes it from there to the match.
        return { index, align: itemBottom - itemTop < viewportBottom - viewportTop ? "center" : "start" };
      },
      done: release,
    });
  };
  requestAnimationFrame(attempt);
}
