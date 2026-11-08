import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ArrowRight } from "lucide-react";
import { Badge, cn } from "./Ui";

export interface CitationPreviewData {
  refNum: number | string;
  name: string;
  title: string;
  journal?: string | null;
  year?: number | null;
  quartile?: string | null;
  snippet?: string | null;
  actionLabel?: string;
}

const CARD_GAP_PX = 8;
const EDGE_MARGIN_PX = 12;

/** A chip that opens its source; the DR report steps through these in reading order. */
export const OPENABLE_CITATION = "button[data-citation]";

/** The chip whose source the panel shows (`aria-current`), filled the way a primary button is. */
const CURRENT_CHIP = "aria-[current=true]:border-accent aria-[current=true]:bg-accent aria-[current=true]:text-paper";

export function CitationChip({
  label,
  ariaLabel,
  className,
  preview,
  onOpen,
  onHighlight,
}: {
  label: string;
  ariaLabel: string;
  className?: string;
  preview?: CitationPreviewData | null;
  onOpen?: () => void;
  onHighlight?: (highlight: boolean) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const showTimer = useRef<number | null>(null);
  const hideTimer = useRef<number | null>(null);

  // The card is portaled to <body> and positioned in viewport coordinates, so no table row,
  // panel or overflow clip of the chip's ancestors can cut it off or draw over it.
  const [pos, setPos] = useState<{ placement: "top" | "bottom"; style: CSSProperties }>({
    placement: "top",
    style: { left: 0, top: 0 },
  });

  const clearTimers = () => {
    if (showTimer.current != null) {
      window.clearTimeout(showTimer.current);
      showTimer.current = null;
    }
    if (hideTimer.current != null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  };

  /** Place the card above or below the chip, kept inside the chip's column (or the viewport). */
  const updatePosition = useCallback(() => {
    if (containerRef.current == null || tooltipRef.current == null) return;
    const trigger = containerRef.current;
    const tooltip = tooltipRef.current;

    const triggerRect = trigger.getBoundingClientRect();
    const tooltipRect = tooltip.getBoundingClientRect();
    const tooltipWidth = tooltipRect.width > 0 ? tooltipRect.width : 320;
    const tooltipHeight = tooltipRect.height > 0 ? tooltipRect.height : 190;

    const col = trigger.closest("article, main, [data-find-surface]");
    const colRect = col?.getBoundingClientRect();
    const boundaryLeft = Math.max(EDGE_MARGIN_PX, colRect ? colRect.left + EDGE_MARGIN_PX : EDGE_MARGIN_PX);
    const boundaryRight = Math.min(
      window.innerWidth - EDGE_MARGIN_PX,
      colRect ? colRect.right - EDGE_MARGIN_PX : window.innerWidth - EDGE_MARGIN_PX,
    );
    const availableWidth = boundaryRight - boundaryLeft;
    const effectiveWidth = Math.min(tooltipWidth, Math.max(200, availableWidth));

    const triggerCenterX = triggerRect.left + triggerRect.width / 2;
    const idealLeft = triggerCenterX - effectiveWidth / 2;
    const left = Math.max(boundaryLeft, Math.min(idealLeft, boundaryRight - effectiveWidth));

    const spaceAbove = triggerRect.top;
    const spaceBelow = window.innerHeight - triggerRect.bottom;
    const fitsAbove = spaceAbove >= tooltipHeight + CARD_GAP_PX + EDGE_MARGIN_PX;
    const placement: "top" | "bottom" = fitsAbove || spaceAbove > spaceBelow ? "top" : "bottom";
    const top =
      placement === "top"
        ? Math.max(EDGE_MARGIN_PX, triggerRect.top - CARD_GAP_PX - tooltipHeight)
        : triggerRect.bottom + CARD_GAP_PX;

    setPos({
      placement,
      style: {
        left: `${Math.round(left)}px`,
        top: `${Math.round(top)}px`,
        maxWidth: availableWidth > 0 ? `${Math.floor(availableWidth)}px` : undefined,
      },
    });
  }, []);

  useLayoutEffect(() => {
    if (open) {
      updatePosition();
    }
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => updatePosition();
    window.addEventListener("resize", onResize, { passive: true });
    return () => window.removeEventListener("resize", onResize);
  }, [open, updatePosition]);

  const handleMouseEnter = () => {
    onHighlight?.(true);
    if (preview == null) return;
    clearTimers();
    showTimer.current = window.setTimeout(() => setOpen(true), 150);
  };

  const handleMouseLeave = () => {
    onHighlight?.(false);
    clearTimers();
    hideTimer.current = window.setTimeout(() => setOpen(false), 200);
  };

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    const isTouch = (event.nativeEvent as PointerEvent)?.pointerType === "touch";
    if (isTouch && preview != null) {
      if (!open) {
        setOpen(true);
        return;
      }
    }
    setOpen(false);
    onOpen?.();
  };

  // The card's action is a click on the chip itself, so the page sees which chip opened the source.
  const handleAction = () => {
    setOpen(false);
    buttonRef.current?.click();
  };

  // Close the card on a click outside the chip and the card, or on any scroll.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      const inChip = containerRef.current?.contains(target) ?? false;
      const inCard = tooltipRef.current?.contains(target) ?? false;
      if (inChip || inCard) return;
      setOpen(false);
    };
    const onScroll = () => setOpen(false);

    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [open]);

  useEffect(() => () => clearTimers(), []);

  const card =
    open && preview != null
      ? createPortal(
          <div
            ref={tooltipRef}
            role="tooltip"
            onMouseEnter={clearTimers}
            onMouseLeave={handleMouseLeave}
            style={pos.style}
            className={cn(
              "fixed z-50 w-72 rounded-xl border border-line bg-surface p-3 text-left text-ink shadow-float font-sans sm:w-80",
              pos.placement === "top" ? "animate-rise" : "animate-fade-in",
            )}
          >
            <div className="flex items-center justify-between gap-2 border-b border-line-subtle pb-1.5 text-xs">
              <span className="truncate font-semibold text-accent-ink">
                [{preview.refNum}] {preview.name}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                {preview.quartile != null && (
                  <Badge tone="accent" className="px-1 py-0 text-[10px]">
                    {preview.quartile}
                  </Badge>
                )}
                {preview.year != null && (
                  <span className="font-mono text-[11px] text-muted">{preview.year}</span>
                )}
              </div>
            </div>

            <div className="mt-1.5 line-clamp-2 text-xs font-medium leading-snug text-ink">
              {preview.title}
            </div>

            {preview.journal != null && (
              <div className="mt-1 truncate text-[11px] italic text-muted">{preview.journal}</div>
            )}

            {preview.snippet != null && preview.snippet.trim().length > 0 && (
              <div className="mt-2 line-clamp-3 rounded-md bg-surface-2/80 px-2 py-1.5 text-[11px] leading-relaxed text-ink-2">
                "{preview.snippet}"
              </div>
            )}

            {onOpen != null && (
              <button
                type="button"
                onClick={handleAction}
                className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline"
              >
                <span>{preview.actionLabel ?? t("search.inspect")}</span>
                <ArrowRight size={12} />
              </button>
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <span
      ref={containerRef}
      className="relative inline-block"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <button
        ref={buttonRef}
        type="button"
        onClick={handleClick}
        className={cn(className, CURRENT_CHIP)}
        aria-label={ariaLabel}
        data-citation={onOpen != null ? "" : undefined}
      >
        <span className="sr-only">[</span>
        {label}
        <span className="sr-only">]</span>
      </button>
      {card}
    </span>
  );
}
