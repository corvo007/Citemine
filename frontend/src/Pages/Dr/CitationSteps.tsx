import { useCallback, useEffect, useRef, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { OPENABLE_CITATION } from "@/Components/CitationChip";
import { IconButton } from "@/Components/Ui";
import type { DrawerState } from "@/Layout";

/** Room the floating follow-up box takes at the bottom of the report, which a revealed chip stays above. */
const BOTTOM_CLEARANCE = 128;
const TOP_CLEARANCE = 24;

/**
 * Checking a paragraph's citations one after another: a source opened from a chip in the report
 * gets steps to the citations before and after it, in reading order, and its chip stays marked
 * while the panel shows it. A source opened any other way (the reference list, a trial card, the
 * section notes) gets no steps.
 */
export function useCitationSteps(scrollRef: RefObject<HTMLElement | null>): (drawer: DrawerState) => DrawerState {
  // The chip a click is on, seen before the chip's own handler opens the panel.
  const clicked = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const scroller = scrollRef.current;
    if (scroller == null) return;
    const onClick = (event: MouseEvent) => {
      clicked.current = event.target instanceof Element ? event.target.closest<HTMLElement>(OPENABLE_CITATION) : null;
      // Only the panel this click opens belongs to it.
      window.setTimeout(() => {
        clicked.current = null;
      }, 0);
    };
    scroller.addEventListener("click", onClick, true);
    return () => scroller.removeEventListener("click", onClick, true);
  }, [scrollRef]);
  return useCallback(
    (drawer: DrawerState) => {
      const chip = clicked.current;
      const scroller = scrollRef.current;
      clicked.current = null;
      if (chip == null || scroller == null) return drawer;
      return { ...drawer, actions: <CitationSteps chip={chip} scroller={scroller} /> };
    },
    [scrollRef],
  );
}

function CitationSteps({ chip, scroller }: { chip: HTMLElement; scroller: HTMLElement }) {
  const { t } = useTranslation();
  const chips = [...scroller.querySelectorAll<HTMLElement>(OPENABLE_CITATION)];
  const index = chips.indexOf(chip);

  useEffect(() => {
    chip.setAttribute("aria-current", "true");
    return () => chip.removeAttribute("aria-current");
  }, [chip]);

  // A step clicks the neighbouring chip, so it opens its source exactly as the reader's click would.
  const step = useCallback(
    (by: number) => {
      const all = [...scroller.querySelectorAll<HTMLElement>(OPENABLE_CITATION)];
      const target = all[all.indexOf(chip) + by];
      if (target == null || all.indexOf(chip) < 0) return;
      reveal(scroller, target);
      target.click();
    },
    [chip, scroller],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      // Typing, a modified arrow, or a control that used the key itself (the panel's resize handle).
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (isEditable(event.target)) return;
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  if (index < 0) return null;
  return (
    <div className="flex shrink-0 items-center">
      <IconButton
        label={t("source.previousCitation")}
        icon={ChevronLeft}
        onClick={() => step(-1)}
        disabled={index === 0}
      />
      <span
        title={t("source.citationPosition", { index: index + 1, total: chips.length })}
        className="min-w-[4.5rem] text-center font-mono text-[11px] tabular-nums text-muted"
      >
        {index + 1} / {chips.length}
      </span>
      <IconButton
        label={t("source.nextCitation")}
        icon={ChevronRight}
        onClick={() => step(1)}
        disabled={index === chips.length - 1}
      />
    </div>
  );
}

/** Scrolls a chip into the readable part of the report, to its middle, unless it is already there. */
function reveal(scroller: HTMLElement, chip: HTMLElement): void {
  for (let details = chip.closest("details"); details != null; details = details.parentElement?.closest("details") ?? null) {
    if (!details.open) details.open = true;
  }
  const view = scroller.getBoundingClientRect();
  const box = chip.getBoundingClientRect();
  if (box.top >= view.top + TOP_CLEARANCE && box.bottom <= view.bottom - BOTTOM_CLEARANCE) return;
  scroller.scrollTop += box.top - (view.top + view.height / 2);
}

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
  );
}
