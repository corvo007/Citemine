import { useLayoutEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { AtSign, FileText, Loader2, X } from "lucide-react";
import { cn } from "@/Components/Ui";
import { messageText } from "@/Lib/I18n/Message";
import { MAX_MENTIONS, type PickedPaper } from "./Mentions";
import type { PaperMentionsState } from "./usePaperMentions";

/** Below the box when this much room is left under it, else above it. */
const ROOM_BELOW_PX = 300;

interface Placement {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
}

/** Where the panel floats: the width of the box, under it or over it, inside the visible viewport. */
function usePlacement(anchorRef: RefObject<HTMLElement | null>, open: boolean): Placement | null {
  const [placement, setPlacement] = useState<Placement | null>(null);
  useLayoutEffect(() => {
    if (!open) {
      setPlacement(null);
      return;
    }
    const place = () => {
      const anchor = anchorRef.current;
      if (anchor == null) return;
      const rect = anchor.getBoundingClientRect();
      // The phone keyboard shrinks the visual viewport, not the layout one.
      const viewHeight = window.visualViewport?.height ?? window.innerHeight;
      const below = viewHeight - rect.bottom;
      setPlacement(
        below >= ROOM_BELOW_PX || below >= rect.top
          ? { left: rect.left, width: rect.width, top: rect.bottom + 6 }
          : { left: rect.left, width: rect.width, bottom: window.innerHeight - rect.top + 6 },
      );
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    window.visualViewport?.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.visualViewport?.removeEventListener("resize", place);
    };
  }, [anchorRef, open]);
  return placement;
}

/** The library's papers to cite, floating at the box while an @ is being typed. */
export function MentionPanel({
  state,
  anchorRef,
}: {
  state: PaperMentionsState["panel"];
  anchorRef: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const placement = usePlacement(anchorRef, state.open);
  if (!state.open || placement == null) return null;
  const { results, loading, error, active, full } = state;
  return createPortal(
    <div
      style={{ left: placement.left, width: placement.width, top: placement.top, bottom: placement.bottom }}
      className="fixed z-50 overflow-hidden rounded-xl border border-line bg-surface font-sans text-ink shadow-float"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5 text-[11px] text-faint">
        <span className="inline-flex items-center gap-1 font-medium text-muted">
          <AtSign size={12} className="text-accent" />
          {t("mentions.title")}
        </span>
        <span className="max-sm:hidden">{t("mentions.keys")}</span>
      </div>
      {full && <p className="px-3 py-2 text-xs text-warn">{t("mentions.full", { count: MAX_MENTIONS })}</p>}
      <ul id={state.listId} role="listbox" aria-label={t("mentions.title")} className="max-h-72 overflow-y-auto p-1">
        {results.map((paper, index) => {
          const firstAuthor = paper.authors[0];
          const byline = [
            firstAuthor != null ? `${firstAuthor}${paper.authors.length > 1 ? " et al." : ""}` : null,
            paper.year > 0 ? String(paper.year) : null,
            paper.journal.length > 0 ? paper.journal : null,
          ]
            .filter((part) => part != null)
            .join(" · ");
          return (
            <li
              key={paper.paperId}
              id={`${state.listId}-${index}`}
              role="option"
              aria-selected={index === active}
              // Keeps focus (and the caret) in the box while the option is pressed.
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => state.setActive(index)}
              onClick={() => state.pick(paper)}
              className={cn(
                "flex cursor-pointer items-start gap-2 rounded-lg px-2.5 py-2",
                index === active ? "bg-surface-2" : "hover:bg-surface-2",
              )}
            >
              <FileText size={14} className="mt-0.5 shrink-0 text-faint" />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 text-[13px] leading-5 text-ink">{paper.title}</span>
                <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-muted">
                  <span className="truncate">{byline}</span>
                  {!paper.fullTextAvailable && (
                    <span className="shrink-0 rounded border border-line px-1 text-[10px] text-faint">
                      {t("mentions.abstractOnly")}
                    </span>
                  )}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      {results.length === 0 && (
        <p className="flex items-center gap-1.5 px-3 pb-3 text-xs text-muted">
          {loading ? (
            <>
              <Loader2 size={12} className="animate-spin" />
              {t("mentions.searching")}
            </>
          ) : error != null ? (
            <span className="text-danger">{t("mentions.failed", { message: messageText(error) })}</span>
          ) : (
            t("mentions.empty")
          )}
        </p>
      )}
    </div>,
    document.body,
  );
}

/** The papers the question cites, above its text: each names its paper in full and can be taken out. */
export function MentionChips({
  cited,
  onRemove,
  className,
}: {
  cited: readonly PickedPaper[];
  onRemove: (paperId: string) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  if (cited.length === 0) return null;
  return (
    <div className={cn("flex flex-wrap gap-1.5", className)}>
      {cited.map((item) => (
        <span
          key={item.paperId}
          title={item.title}
          className="inline-flex max-w-full items-center gap-1 rounded-md border border-line bg-surface-2 py-0.5 pl-1.5 pr-0.5 text-[11px] text-ink-2"
        >
          <span className="shrink-0 font-medium text-accent-ink">@{item.label}</span>
          <span className="min-w-0 max-w-[16rem] truncate text-muted">{item.title}</span>
          <button
            type="button"
            onClick={() => onRemove(item.paperId)}
            aria-label={t("mentions.remove", { label: item.label })}
            className="shrink-0 rounded p-0.5 text-faint hover:bg-surface hover:text-ink"
          >
            <X size={11} />
          </button>
        </span>
      ))}
    </div>
  );
}
