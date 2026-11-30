"use client";

import { ArrowUpRight, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReportReference } from "./Types";

function formatEffectiveDate(raw: string): string {
  if (/^\d{8}$/.test(raw)) {
    return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  }
  return raw;
}

export function CitationPopover({
  lang,
  reference,
  anchorRect,
  onClose,
  onJumpToReferences,
}: {
  lang: string;
  reference: ReportReference;
  anchorRect: DOMRect;
  onClose: () => void;
  onJumpToReferences: (refNum: number) => void;
}) {
  const isZh = lang === "zh";
  const cardRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; ready: boolean }>({
    top: anchorRect.bottom + 8,
    left: anchorRect.left,
    ready: false,
  });

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (el == null) return;
    const width = Math.min(400, window.innerWidth - 24);
    const height = el.offsetHeight || 260;
    const margin = 12;

    let left = anchorRect.left + anchorRect.width / 2 - width / 2;
    left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));

    const spaceBelow = window.innerHeight - anchorRect.bottom;
    const spaceAbove = anchorRect.top;
    let top = anchorRect.bottom + 8;
    if (spaceBelow < height + 16 && spaceAbove > spaceBelow) {
      top = Math.max(margin, anchorRect.top - height - 8);
    } else {
      top = Math.min(window.innerHeight - height - margin, top);
    }
    setPos({ top, left, ready: true });
  }, [anchorRect, reference.refNum]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element) {
        if (cardRef.current?.contains(target)) return;
        if (target.closest("[data-cite-trigger]")) return;
      }
      onClose();
    };
    const startY = window.scrollY;
    const onScroll = () => {
      if (Math.abs(window.scrollY - startY) > 120) onClose();
    };

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onScroll);
    };
  }, [onClose]);

  return (
    <div
      ref={cardRef}
      role="dialog"
      aria-label={isZh ? `引用 [${reference.refNum}] 来源详情` : `Citation [${reference.refNum}] details`}
      style={{ top: pos.top, left: pos.left, opacity: pos.ready ? 1 : 0 }}
      className="fixed z-50 w-[min(400px,calc(100vw-24px))] rounded-xl border border-cm-line-strong bg-fd-card p-4 shadow-window transition-opacity duration-100 dark:border-white/15"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center rounded bg-fd-primary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-fd-primary-foreground">
            [{reference.refNum}]
          </span>
          {reference.kind === "paper" && (
            <>
              {reference.quartile != null && (
                <span className="rounded bg-cm-accent-soft px-1.5 py-0.5 font-mono text-[11px] font-medium text-cm-accent-ink">
                  {reference.quartile}
                </span>
              )}
              {reference.pageNumber != null && (
                <span className="text-[11px] text-fd-muted-foreground">
                  {isZh ? `第 ${reference.pageNumber} 页` : `Page ${reference.pageNumber}`}
                </span>
              )}
            </>
          )}
          {reference.kind === "clinical_trial" && (
            <>
              <span className="rounded bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                {reference.nctId}
              </span>
              {reference.phase != null && (
                <span className="text-[11px] text-fd-muted-foreground">{reference.phase}</span>
              )}
            </>
          )}
          {reference.kind === "fda_label" && (
            <>
              <span className="rounded bg-amber-500/14 px-1.5 py-0.5 font-mono text-[11px] font-medium text-amber-800 dark:text-amber-300">
                {isZh ? "FDA 官方说明书" : "FDA Label"}
              </span>
              {reference.applicationNumber && (
                <span className="font-mono text-[11px] text-fd-muted-foreground">{reference.applicationNumber}</span>
              )}
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label={isZh ? "关闭引用弹窗" : "Close citation popover"}
          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-fd-muted-foreground transition-colors hover:bg-fd-muted hover:text-fd-foreground"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      </div>

      {reference.kind === "paper" && (
        <div className="mt-2.5">
          <p className="text-sm leading-snug font-semibold text-fd-foreground">{reference.title}</p>
          <p className="mt-1 text-xs leading-relaxed text-fd-muted-foreground">
            {[reference.authors, reference.year != null ? String(reference.year) : "", reference.journal]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {reference.excerpt && (
            <blockquote className="mt-2.5 border-l-2 border-fd-primary/50 pl-3 font-serif text-xs leading-relaxed text-fd-foreground/85">
              “{reference.excerpt}”
            </blockquote>
          )}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-fd-border pt-2.5 text-xs">
            <div className="flex items-center gap-3">
              {reference.doi != null && (
                <a
                  href={`https://doi.org/${reference.doi}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 font-medium text-fd-primary hover:underline"
                >
                  <span>DOI</span>
                  <ArrowUpRight aria-hidden className="size-3" />
                </a>
              )}
              {reference.pmid != null && (
                <a
                  href={`https://pubmed.ncbi.nlm.nih.gov/${reference.pmid}/`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 font-medium text-fd-primary hover:underline"
                >
                  <span>PubMed</span>
                  <ArrowUpRight aria-hidden className="size-3" />
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={() => onJumpToReferences(reference.refNum)}
              className="cursor-pointer text-fd-muted-foreground hover:text-fd-foreground hover:underline"
            >
              {isZh ? "定位至参考文献" : "View in list"}
            </button>
          </div>
        </div>
      )}

      {reference.kind === "clinical_trial" && (
        <div className="mt-2.5">
          <p className="text-sm leading-snug font-semibold text-fd-foreground">{reference.title}</p>
          <p className="mt-1 text-xs text-fd-muted-foreground">
            {[
              reference.status,
              reference.enrollment != null ? `N = ${reference.enrollment}` : "",
              reference.sponsor,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {reference.summary && (
            <p className="mt-2.5 border-l-2 border-emerald-500/50 pl-3 text-xs leading-relaxed text-fd-foreground/85">
              {reference.summary}
            </p>
          )}
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-fd-border pt-2.5 text-xs">
            <a
              href={reference.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-fd-primary hover:underline"
            >
              <span>ClinicalTrials.gov</span>
              <ArrowUpRight aria-hidden className="size-3" />
            </a>
            <button
              type="button"
              onClick={() => onJumpToReferences(reference.refNum)}
              className="cursor-pointer text-fd-muted-foreground hover:text-fd-foreground hover:underline"
            >
              {isZh ? "定位至参考文献" : "View in list"}
            </button>
          </div>
        </div>
      )}

      {reference.kind === "fda_label" && (
        <div className="mt-2.5">
          <p className="text-sm leading-snug font-semibold text-fd-foreground">
            {reference.brandName} ({reference.genericName})
          </p>
          <p className="mt-1 text-xs text-fd-muted-foreground">
            {[reference.manufacturer, formatEffectiveDate(reference.effectiveDate)].filter(Boolean).join(" · ")}
          </p>
          {reference.summary && (
            <p className="mt-2.5 border-l-2 border-amber-500/50 pl-3 text-xs leading-relaxed text-fd-foreground/85">
              {reference.summary}
            </p>
          )}
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-fd-border pt-2.5 text-xs">
            {reference.url && (
              <a
                href={reference.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 font-medium text-fd-primary hover:underline"
              >
                <span>DailyMed / FDA</span>
                <ArrowUpRight aria-hidden className="size-3" />
              </a>
            )}
            <button
              type="button"
              onClick={() => onJumpToReferences(reference.refNum)}
              className="cursor-pointer text-fd-muted-foreground hover:text-fd-foreground hover:underline"
            >
              {isZh ? "定位至参考文献" : "View in list"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
