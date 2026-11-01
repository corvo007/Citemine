import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { IconButton } from "@/Components/Ui";
import { isDesktopApp, isImeKey } from "@/Lib/Platform";

const GAP = 8;
const EDGE = 12;

/**
 * Where the box sits in the content area: just under the page's header (`data-find-anchor`), at
 * its right edge, so the header's own buttons stay usable; the top right corner on a page without one.
 */
function useBelowHeader(bar: RefObject<HTMLDivElement | null>, layoutKey: unknown) {
  const [place, setPlace] = useState({ top: EDGE, right: EDGE });
  useLayoutEffect(() => {
    const container = bar.current?.offsetParent;
    if (!(container instanceof HTMLElement)) return;
    const anchor = container.querySelector("[data-find-anchor]");
    const update = () => {
      if (anchor == null) {
        setPlace({ top: EDGE, right: EDGE });
        return;
      }
      const box = container.getBoundingClientRect();
      const header = anchor.getBoundingClientRect();
      setPlace({ top: header.bottom - box.top + GAP, right: box.right - header.right + EDGE });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(container);
    if (anchor != null) observer.observe(anchor);
    return () => observer.disconnect();
  }, [bar, layoutKey]);
  return place;
}

/** The page-find box: the query, where the current match is among all of them, and its controls. */
export function FindBar({
  inputRef,
  query,
  onQueryChange,
  current,
  total,
  searching,
  onStep,
  onClose,
  layoutKey,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (query: string) => void;
  current: number;
  total: number;
  searching: boolean;
  onStep: (delta: number) => void;
  onClose: () => void;
  /** Changes when the page may have swapped its header (another route, another tab). */
  layoutKey: unknown;
}) {
  const { t } = useTranslation();
  const bar = useRef<HTMLDivElement>(null);
  const place = useBelowHeader(bar, layoutKey);
  return (
    // Escape closes from anywhere in the bar: the field, or a button reached with Tab. A click on the
    // bar leaves focus in the field, as the browsers' own find bars do (Safari would not focus the
    // clicked button but the page, where Escape and Enter no longer reach the bar).
    <div
      ref={bar}
      role="search"
      data-find-skip
      style={place}
      onMouseDown={(event) => {
        if (event.target !== inputRef.current) event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || isImeKey(event.nativeEvent)) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      className="absolute z-30 flex items-center gap-1 rounded-lg border border-line bg-surface py-1 pl-2.5 pr-1 shadow-float animate-rise"
    >
      <Search size={14} className="shrink-0 text-faint" aria-hidden="true" />
      <input
        ref={inputRef}
        autoFocus
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !isImeKey(event.nativeEvent)) {
            event.preventDefault();
            onStep(event.shiftKey ? -1 : 1);
          }
        }}
        placeholder={t("find.placeholder")}
        aria-label={t("find.label")}
        // The desktop app has no browser find to hand ⌘F over to.
        title={t(isDesktopApp() ? "find.hint" : "find.nativeHint")}
        className="w-44 min-w-0 border-0 bg-transparent py-1 text-sm text-ink outline-none placeholder:text-faint sm:w-56"
      />
      <span className="min-w-12 shrink-0 text-right font-mono text-[11px] text-faint" aria-live="polite">
        {searching ? (total === 0 ? t("find.none") : t("find.count", { current, total })) : ""}
      </span>
      <IconButton label={t("find.previous")} icon={ChevronUp} disabled={total === 0} onClick={() => onStep(-1)} />
      <IconButton label={t("find.next")} icon={ChevronDown} disabled={total === 0} onClick={() => onStep(1)} />
      <IconButton label={t("common.close")} icon={X} onClick={onClose} />
    </div>
  );
}
