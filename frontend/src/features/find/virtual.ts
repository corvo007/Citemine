import type { RefObject } from "react";
import type { VirtuosoHandle } from "react-virtuoso";

/** Scroll a virtual list's row in once the list exists: a reveal may be what mounts it. */
export function scrollRowIntoView(list: RefObject<VirtuosoHandle | null>, index: number): void {
  let tries = 0;
  const attempt = () => {
    if (list.current != null) list.current.scrollToIndex({ index, align: "center", behavior: "auto" });
    else if (++tries < 30) requestAnimationFrame(attempt);
  };
  requestAnimationFrame(attempt);
}
