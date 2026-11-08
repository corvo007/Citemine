import { useState, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ErrorBoundary } from "@/Components/ErrorBoundary";
import { IconButton, cn } from "@/Components/Ui";

/** A page this wide or wider (about a 1280px window with the sidebar open) keeps a docked panel beside it. */
export const DOCK_MIN_PAGE_WIDTH = 1000;
/** What the page keeps beside a docked panel: about 30 characters of report text and its gutters. */
export const MIN_PAGE_BESIDE_PANEL = 528;
const MIN_WIDTH = 360;
const DEFAULT_WIDTH = 400;
const KEY_STEP = 16;
const WIDTH_KEY = "citemine.sourcePanelWidth";

/**
 * The side panel a cited source opens in. Docked, it sits beside the page as its own column and the
 * reader drags its left edge to widen it; otherwise it lies over the page.
 */
export function SourcePanel({
  title,
  actions,
  children,
  onClose,
  docked,
  maxWidth,
  panelRef,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
  onClose: () => void;
  docked: boolean;
  /** The widest a docked panel may get, so the page keeps its minimum. */
  maxWidth: number;
  panelRef: Ref<HTMLElement>;
}) {
  const { t } = useTranslation();
  const [saved, setSaved] = useState(readWidth);
  const widest = Math.max(MIN_WIDTH, maxWidth);
  const width = clamp(saved, MIN_WIDTH, widest);
  const resize = (next: number, persist: boolean) => {
    const clamped = clamp(next, MIN_WIDTH, widest);
    setSaved(clamped);
    if (persist) writeWidth(clamped);
  };

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = width;
    let latest = startWidth;
    // The panel's left edge follows the pointer, so dragging left widens it.
    const move = (moved: globalThis.PointerEvent) => {
      latest = startWidth + startX - moved.clientX;
      resize(latest, false);
    };
    const end = () => {
      resize(latest, true);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };

  const onHandleKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const next =
      event.key === "ArrowLeft" ? width + KEY_STEP
      : event.key === "ArrowRight" ? width - KEY_STEP
      : event.key === "Home" ? MIN_WIDTH
      : event.key === "End" ? widest
      : null;
    if (next == null) return;
    event.preventDefault();
    resize(next, true);
  };

  return (
    <section
      ref={panelRef}
      style={docked ? { width } : undefined}
      className={cn(
        "flex min-w-0 flex-col border-l border-line bg-surface",
        docked
          ? "relative shrink-0"
          : "absolute bottom-0 right-0 top-0 z-20 w-full shadow-float animate-rise sm:w-[80%] sm:min-w-[420px] lg:w-[50%] lg:max-w-[760px]",
      )}
    >
      {docked && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("shell.resizeSourcePanel")}
          aria-valuenow={width}
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={widest}
          tabIndex={0}
          onPointerDown={startDrag}
          onKeyDown={onHandleKey}
          // Its own line is the focus mark: the global ring would frame the wide hit area as two lines.
          style={{ outline: "none" }}
          className="group absolute inset-y-0 -left-1.5 z-10 flex w-3 cursor-col-resize touch-none select-none justify-center"
        >
          <span className="h-full w-px bg-transparent transition-colors group-hover:bg-accent group-focus-visible:w-0.5 group-focus-visible:bg-accent group-active:bg-accent" />
        </div>
      )}
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-3">
        {/* Controls go on their own line under the title, which keeps the panel's full width. */}
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-sm font-semibold leading-relaxed text-ink">{title}</h3>
          {actions != null && <div className="-ml-2 mt-1 flex items-center">{actions}</div>}
        </div>
        <IconButton label={t("common.close")} icon={X} onClick={onClose} className="shrink-0" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-5 text-sm text-ink-2">
        <ErrorBoundary resetKey={children}>{children}</ErrorBoundary>
      </div>
    </section>
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function readWidth(): number {
  try {
    const saved = Number(localStorage.getItem(WIDTH_KEY));
    if (Number.isFinite(saved) && saved > 0) return saved;
  } catch {
    /* private window or blocked storage: no remembered width */
  }
  return DEFAULT_WIDTH;
}

function writeWidth(width: number): void {
  try {
    localStorage.setItem(WIDTH_KEY, String(Math.round(width)));
  } catch {
    /* private window or blocked storage: the width just is not remembered */
  }
}
