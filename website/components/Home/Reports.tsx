"use client";

import { ZoomIn } from "lucide-react";
import { useCallback, useRef } from "react";
import { cn } from "@/lib/cn";
import type { HomeCopy, ReportCopy } from "./Copy/Types";
import { DownloadButton } from "./DownloadButton";
import { Shot } from "./Shot";
import { Phrases, SectionTitle } from "./Text";
import { useStickyScrollTrack } from "./useStickyScrollTrack";

const REPORT_BOUNDARIES = [0.5] as const;
const REPORT_JUMP_TARGETS = [0.18, 0.82] as const;

function ReportSpread({
  report,
  zoomLabel,
  inactiveMedia = false,
  className,
}: {
  report: ReportCopy;
  zoomLabel: string;
  inactiveMedia?: boolean;
  className?: string;
}) {
  return (
    <article
      className={cn(
        "rounded-xl border border-cm-line-strong bg-fd-card p-5 shadow-window md:p-7 lg:grid lg:grid-cols-12 lg:gap-7 xl:p-8 xl:gap-8",
        className,
      )}
    >
      {/* Left Dossier: metadata, title, 2x2 stats, composition, and zoomable real UI thumbnail */}
      <div className="flex flex-col lg:col-span-5">
        <p className="text-xs font-medium text-fd-muted-foreground">
          {report.field} · {report.date}
        </p>
        <h3 className="mt-1.5 font-display text-[1.3rem] leading-[1.32] font-semibold xl:text-[1.45rem]">
          <Phrases parts={report.title} />
        </h3>

        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-y border-fd-border py-3.5">
          {report.stats.map((stat) => (
            <div key={stat.label} className="flex flex-col-reverse">
              <dt className="mt-0.5 text-xs text-fd-muted-foreground">{stat.label}</dt>
              <dd className="leading-tight tabular-nums">
                <span className="font-display text-[1.375rem] font-semibold xl:text-[1.5rem]">{stat.value}</span>
                {stat.unit != null && (
                  <span className="ml-1 font-sans text-xs font-medium text-fd-muted-foreground">{stat.unit}</span>
                )}
              </dd>
            </div>
          ))}
        </dl>

        <p className="mt-3.5 text-[13px] leading-[1.65] text-fd-muted-foreground">{report.composition}</p>

        <div className="pt-4 lg:mt-auto">
          <div
            inert={inactiveMedia}
            className="flex items-center gap-3 rounded-lg border border-fd-border bg-fd-background/70 p-2"
          >
            <Shot
              bare
              name={report.shot}
              alt={report.shotAlt}
              sizes="120px"
              className="w-20 shrink-0 overflow-hidden rounded border border-fd-border"
            />
            <span className="inline-flex items-center gap-1.5 text-xs leading-snug text-fd-muted-foreground">
              <ZoomIn aria-hidden className="size-3.5 shrink-0 opacity-75" />
              <span>{zoomLabel}</span>
            </span>
          </div>
        </div>
      </div>

      {/* Right Verbatim Excerpt: analytical highlight, serif passage, and stated limits */}
      <div className="mt-6 flex flex-col justify-center border-t border-fd-border pt-5 lg:col-span-7 lg:mt-0 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-7 xl:pl-8">
        <p className="text-[14.5px] leading-snug font-semibold">{report.point}</p>
        <blockquote className="mt-3 border-l-2 border-fd-primary pl-4 xl:pl-5">
          <p className="font-serif text-[13.75px] leading-[1.74] xl:text-[14.5px] xl:leading-[1.8]">
            {report.excerptLead != null && <strong className="font-semibold">{report.excerptLead} </strong>}
            {report.excerpt}
          </p>
        </blockquote>
        {report.limit != null && (
          <p className="mt-4 text-[13px] leading-[1.65] text-fd-muted-foreground">{report.limit}</p>
        )}
      </div>
    </article>
  );
}

/** Two unaltered reports: sticky scroll-driven switcher on desktop, clean stacked spreads on mobile/short viewports. */
export function Reports({ copy, downloadLabel }: { copy: HomeCopy["reports"]; downloadLabel: string }) {
  const progressBarRef = useRef<HTMLSpanElement>(null);

  const updateProgressBar = useCallback((p: number) => {
    if (progressBarRef.current != null) {
      progressBarRef.current.style.transform = `scaleX(${Math.max(0.06, p)})`;
    }
  }, []);

  const { trackRef, stickyRef, activeIndex, jumpTo } = useStickyScrollTrack({
    boundaries: REPORT_BOUNDARIES,
    onProgress: updateProgressBar,
  });

  return (
    <section
      id="reports"
      aria-labelledby="reports-title"
      className="border-y border-fd-border bg-fd-muted/50 px-5 py-20 md:px-8 md:py-24"
    >
      <div className="mx-auto w-full max-w-[1120px]">
        <SectionTitle id="reports-title" parts={copy.title} />
        <p className="mt-5 max-w-[680px] text-base leading-[1.8] text-fd-muted-foreground">{copy.intro}</p>
      </div>

      {/* Desktop sticky scroll switcher (lg+ and viewport height > 660px) */}
      <div className="mx-auto mt-10 hidden w-full max-w-[1120px] lg:block [@media(max-height:660px)]:hidden">
        <div ref={trackRef} className="relative h-[195vh]">
          <div ref={stickyRef} className="sticky top-[4.5rem] flex h-[calc(100svh-4.5rem)] max-h-[820px] items-center py-3">
            <div className="w-full">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div
                  role="group"
                  aria-label={copy.title.join("")}
                  className="inline-flex items-center gap-1 rounded-full border border-fd-border bg-fd-card p-1"
                >
                  {copy.items.map((report, idx) => {
                    const active = idx === activeIndex;
                    return (
                      <button
                        key={report.date}
                        type="button"
                        aria-pressed={active}
                        onClick={() => jumpTo(idx, REPORT_JUMP_TARGETS[idx] ?? 0.5)}
                        className={cn(
                          "inline-flex cursor-pointer items-center gap-2 rounded-full px-3.5 py-1.5 text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring",
                          active
                            ? "bg-fd-primary font-semibold text-fd-primary-foreground"
                            : "font-medium text-fd-muted-foreground hover:text-fd-foreground",
                        )}
                      >
                        <span className="font-display tabular-nums opacity-80">0{idx + 1}</span>
                        <span>
                          {report.field} · {report.shortTitle}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-3 text-xs text-fd-muted-foreground">
                  <span>{copy.scrollHint}</span>
                  <span className="relative block h-[3px] w-20 overflow-hidden rounded-full bg-cm-line-strong/60">
                    <span
                      ref={progressBarRef}
                      style={{ transform: "scaleX(0.06)" }}
                      className="absolute inset-0 origin-left rounded-full bg-fd-primary will-change-transform"
                    />
                  </span>
                </div>
              </div>

              <div className="grid [grid-template-areas:'report']">
                {copy.items.map((report, idx) => {
                  const active = idx === activeIndex;
                  const isPast = idx < activeIndex;
                  return (
                    <div
                      key={report.date}
                      className={cn(
                        "[grid-area:report] transition-[opacity,transform] motion-reduce:transition-none",
                        active
                          ? "z-10 translate-y-0 opacity-100 delay-75 duration-300 ease-out"
                          : isPast
                            ? "pointer-events-none z-0 -translate-y-2 opacity-0 duration-150 ease-in motion-reduce:translate-y-0"
                            : "pointer-events-none z-0 translate-y-2 opacity-0 duration-150 ease-in motion-reduce:translate-y-0",
                      )}
                    >
                      <ReportSpread report={report} zoomLabel={copy.zoomShot} inactiveMedia={!active} />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Static fallback for mobile, narrow tablets (< lg), and short viewports (<= 660px height) */}
      <div className="mx-auto mt-10 grid w-full max-w-[1120px] gap-8 lg:hidden [@media(max-height:660px)]:grid">
        {copy.items.map((report) => (
          <ReportSpread key={report.date} report={report} zoomLabel={copy.zoomShot} />
        ))}
      </div>

      <div className="mx-auto mt-10 flex w-full max-w-[1120px] flex-wrap items-center gap-x-8 gap-y-5">
        <DownloadButton label={downloadLabel} />
        <p className="max-w-[560px] text-sm leading-[1.8] text-fd-muted-foreground">{copy.cost}</p>
      </div>
    </section>
  );
}
