import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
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

export function CitationChip({
  label,
  title,
  ariaLabel,
  className,
  preview,
  onOpen,
  onHighlight,
}: {
  label: string;
  title: string;
  ariaLabel: string;
  className?: string;
  preview?: CitationPreviewData | null;
  onOpen?: () => void;
  onHighlight?: (highlight: boolean) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const showTimer = useRef<number | null>(null);
  const hideTimer = useRef<number | null>(null);

  // Position and placement state with automatic edge/margin avoidance
  const [pos, setPos] = useState<{
    placement: "top" | "bottom";
    style: CSSProperties;
  }>({
    placement: "top",
    style: {
      left: "50%",
      transform: "translateX(-50%)",
      bottom: "100%",
      marginBottom: "8px",
    },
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

  /** Calculate collision-free position within the closest column or viewport */
  const updatePosition = useCallback(() => {
    if (containerRef.current == null || tooltipRef.current == null) return;
    const trigger = containerRef.current;
    const tooltip = tooltipRef.current;

    const triggerRect = trigger.getBoundingClientRect();
    const tooltipRect = tooltip.getBoundingClientRect();
    const tooltipWidth = tooltipRect.width > 0 ? tooltipRect.width : 320;
    const tooltipHeight = tooltipRect.height > 0 ? tooltipRect.height : 190;

    // Constrain horizontally against the closest column or viewport edges
    const col = trigger.closest("article, main, [data-find-surface]");
    const colRect = col?.getBoundingClientRect();

    const boundaryLeft = Math.max(12, colRect ? colRect.left + 12 : 12);
    const boundaryRight = Math.min(
      window.innerWidth - 12,
      colRect ? colRect.right - 12 : window.innerWidth - 12,
    );

    const availableWidth = boundaryRight - boundaryLeft;
    const effectiveWidth = Math.min(tooltipWidth, Math.max(200, availableWidth));

    // Ideal center matches the trigger chip center
    const triggerCenterX = triggerRect.left + triggerRect.width / 2;
    const idealLeft = triggerCenterX - effectiveWidth / 2;

    // Clamp horizontally so it never exceeds boundaries
    const clampedLeft = Math.max(boundaryLeft, Math.min(idealLeft, boundaryRight - effectiveWidth));
    const relativeLeft = clampedLeft - triggerRect.left;

    // Vertical placement: place above if it fits without overflowing top of viewport
    const spaceAbove = triggerRect.top;
    const spaceBelow = window.innerHeight - triggerRect.bottom;
    const fitsAbove = spaceAbove >= tooltipHeight + 16;
    const placement: "top" | "bottom" = fitsAbove || spaceAbove > spaceBelow ? "top" : "bottom";

    setPos({
      placement,
      style: {
        left: `${Math.round(relativeLeft)}px`,
        transform: "none",
        maxWidth: availableWidth > 0 ? `${Math.floor(availableWidth)}px` : undefined,
        ...(placement === "top"
          ? { bottom: "100%", top: "auto", marginBottom: "8px" }
          : { top: "100%", bottom: "auto", marginTop: "8px" }),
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

  const handleAction = () => {
    setOpen(false);
    onOpen?.();
  };

  // Close preview card on outside click or scroll
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current != null && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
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

  return (
    <span
      ref={containerRef}
      className="relative inline-block"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <button
        type="button"
        onClick={handleClick}
        className={className}
        title={title}
        aria-label={ariaLabel}
      >
        <span className="sr-only">[</span>
        {label}
        <span className="sr-only">]</span>
      </button>

      {open && preview != null && (
        <div
          ref={tooltipRef}
          role="tooltip"
          onMouseEnter={clearTimers}
          onMouseLeave={handleMouseLeave}
          style={pos.style}
          className={cn(
            "absolute z-40 w-72 rounded-xl border border-line bg-surface p-3 text-left shadow-float font-sans sm:w-80",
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
            <div className="mt-1 truncate text-[11px] italic text-muted">
              {preview.journal}
            </div>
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
        </div>
      )}
    </span>
  );
}
