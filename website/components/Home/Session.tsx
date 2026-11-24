"use client";

import { useCallback, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import type { HomeCopy, RecordCopy, StepCopy } from "./Copy/Types";
import { Shot } from "./Shot";
import { Phrases, SectionTitle } from "./Text";
import { useStickyScrollTrack } from "./useStickyScrollTrack";

/**
 * 6 desktop scenes across 5 research steps:
 *   0 -> Step 01 (Quick Search)
 *   1 -> Step 02 (Evidence Only)
 *   2 -> Step 03 (Trial Registry & Regulatory Records)
 *   3 -> Step 04a (Deep Research Report)
 *   4 -> Step 04b (Deep Research Timeline)
 *   5 -> Step 05 (Follow-up & @ Cite)
 */
const SCENE_BOUNDARIES = [0.17, 0.34, 0.51, 0.68, 0.84] as const;
const SCENE_TO_STEP = [0, 1, 2, 3, 3, 4] as const;
const STEP_JUMP_TARGETS = [
  { scene: 0, progress: 0.06 },
  { scene: 1, progress: 0.24 },
  { scene: 2, progress: 0.42 },
  { scene: 3, progress: 0.58 },
  { scene: 5, progress: 0.93 },
] as const;
const STEP_SPANS: readonly [number, number][] = [
  [0, 0.17],
  [0.17, 0.34],
  [0.34, 0.51],
  [0.51, 0.84],
  [0.84, 1],
];

function formatStepNumber(index: number) {
  return String(index + 1).padStart(2, "0");
}

function RecordCard({ record, compact = false }: { record: RecordCopy; compact?: boolean }) {
  return (
    <div className={cn("rounded-xl border border-fd-border bg-fd-card", compact ? "p-4" : "p-5")}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-sm font-semibold">{record.source}</span>
        <span className="text-xs text-fd-muted-foreground tabular-nums">{record.number}</span>
      </p>
      <p lang="en" className="mt-2 text-[13.5px] leading-snug">
        {record.name}
      </p>
      <dl className="mt-3.5 border-t border-fd-border pt-2 text-[13px]">
        {record.fields.map((field) => (
          <div key={field.label} className="flex items-baseline justify-between gap-4 py-1">
            <dt className="text-fd-muted-foreground">{field.label}</dt>
            <dd className="text-right font-medium">{field.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function StaticStep({ number, step, children }: { number: number; step: StepCopy; children: React.ReactNode }) {
  return (
    <li className="grid gap-x-10 gap-y-6 border-t border-fd-border py-10 md:grid-cols-12 md:py-14">
      <div className="md:col-span-5">
        <p aria-hidden className="font-display text-sm font-semibold tracking-wider text-fd-primary tabular-nums">
          {String(number).padStart(2, "0")}
        </p>
        <h3 className="mt-2.5 font-display text-[1.375rem] leading-[1.35] font-semibold">
          <Phrases parts={step.title} />
        </h3>
        {step.body.map((paragraph) => (
          <p key={paragraph} className="mt-3.5 text-[15px] leading-[1.8] text-fd-muted-foreground">
            {paragraph}
          </p>
        ))}
      </div>
      <div className="min-w-0 md:col-span-7">{children}</div>
    </li>
  );
}

/** One research session in order: sticky scroll-driven showcase on desktop, clean stacked steps on mobile/short screens. */
export function Session({ copy }: { copy: HomeCopy["how"] }) {
  const [mobileResearchTab, setMobileResearchTab] = useState<"report" | "timeline">("report");
  const railFillRefs = useRef<(HTMLSpanElement | null)[]>([]);

  const updateRailFills = useCallback((p: number) => {
    for (let i = 0; i < STEP_SPANS.length; i += 1) {
      const el = railFillRefs.current[i];
      if (el == null) continue;
      const [start, end] = STEP_SPANS[i];
      const fill = Math.max(0, Math.min(1, (p - start) / (end - start)));
      el.style.transform = `scaleY(${fill})`;
    }
  }, []);

  const { trackRef, stickyRef, activeIndex: activeScene, jumpTo } = useStickyScrollTrack({
    boundaries: SCENE_BOUNDARIES,
    onProgress: updateRailFills,
  });

  const activeStep = SCENE_TO_STEP[activeScene] ?? 0;
  const steps: { key: string; step: StepCopy; label: string }[] = [
    { key: "ask", step: copy.ask, label: copy.ask.windowLabel ?? copy.ask.title.join("") },
    { key: "evidence", step: copy.evidence, label: copy.evidence.windowLabel ?? copy.evidence.title.join("") },
    { key: "records", step: copy.records, label: copy.records.windowLabel ?? copy.records.title.join("") },
    { key: "research", step: copy.research, label: copy.research.windowLabel ?? copy.research.title.join("") },
    { key: "followUp", step: copy.followUp, label: copy.followUp.windowLabel ?? copy.followUp.title.join("") },
  ];

  return (
    <section id="workflow" aria-labelledby="how-title" className="px-5 py-20 md:px-8 md:py-24">
      <div className="mx-auto w-full max-w-[1120px]">
        <SectionTitle id="how-title" parts={copy.title} />
        <p className="mt-5 max-w-[680px] text-base leading-[1.8] text-fd-muted-foreground">{copy.intro}</p>
      </div>

      {/* Desktop sticky scroll-driven showcase (lg+ and viewport height > 640px) */}
      <div className="mx-auto mt-10 hidden w-full max-w-[1120px] lg:block [@media(max-height:640px)]:hidden">
        <div ref={trackRef} className="relative h-[460vh]">
          <div ref={stickyRef} className="sticky top-[4.5rem] flex h-[calc(100svh-4.5rem)] max-h-[820px] items-center py-5">
            <div className="grid w-full grid-cols-[minmax(0,4.35fr)_minmax(0,7.65fr)] items-center gap-10">
              {/* Left narrative column: clickable vertical progress rail + discrete stacked copy */}
              <div className="relative pl-8">
                <div
                  role="group"
                  aria-label={copy.title.join("")}
                  className="absolute top-1/2 left-0 flex -translate-y-1/2 flex-col gap-2"
                >
                  {steps.map((item, idx) => {
                    const isActive = idx === activeStep;
                    const target = STEP_JUMP_TARGETS[idx];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        aria-current={isActive ? "step" : undefined}
                        aria-label={`${formatStepNumber(idx)} ${item.step.title.join("")}`}
                        onClick={() => jumpTo(target.scene, target.progress)}
                        className="group -mx-2 flex cursor-pointer items-center px-2 py-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
                      >
                        <span className="relative block h-9 w-[3px] overflow-hidden rounded-full bg-cm-line-strong/60 transition-colors group-hover:bg-cm-line-strong">
                          <span
                            ref={(el) => {
                              railFillRefs.current[idx] = el;
                            }}
                            style={{ transform: idx === 0 ? "scaleY(0.2)" : "scaleY(0)" }}
                            className="absolute inset-0 origin-top rounded-full bg-fd-primary will-change-transform"
                          />
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="grid [grid-template-areas:'copy']">
                  {steps.map((item, idx) => {
                    const isActive = idx === activeStep;
                    const isPast = idx < activeStep;
                    return (
                      <div
                        key={item.key}
                        className={cn(
                          "[grid-area:copy] self-center transition-[opacity,transform] motion-reduce:transition-none",
                          isActive
                            ? "translate-y-0 opacity-100 delay-75 duration-300 ease-out"
                            : isPast
                              ? "pointer-events-none -translate-y-2 opacity-0 duration-150 ease-in motion-reduce:translate-y-0"
                              : "pointer-events-none translate-y-2 opacity-0 duration-150 ease-in motion-reduce:translate-y-0",
                        )}
                      >
                        <p className="flex items-baseline gap-1.5 font-display text-sm font-semibold tracking-wider tabular-nums">
                          <span className="text-fd-primary">{formatStepNumber(idx)}</span>
                          <span className="text-fd-muted-foreground/60">/ 05</span>
                        </p>
                        <h3 className="mt-3 font-display text-[1.5rem] leading-[1.3] font-semibold">
                          <Phrases parts={item.step.title} />
                        </h3>
                        {item.step.body.map((paragraph) => (
                          <p key={paragraph} className="mt-3.5 text-[15px] leading-[1.78] text-fd-muted-foreground">
                            {paragraph}
                          </p>
                        ))}
                      </div>
                    );
                  })}
                </div>

                <p className="mt-7 text-xs text-fd-muted-foreground/80">{copy.scrollHint}</p>
              </div>

              {/* Right visual stage: steady 16:10 surface crossfading 6 scenes cleanly */}
              <div className="overflow-hidden rounded-xl border border-cm-line-strong bg-fd-card shadow-window">
                <div className="flex h-10 items-center justify-between gap-4 border-b border-fd-border bg-fd-muted/45 px-4">
                  <span className="truncate text-xs font-medium text-fd-muted-foreground">
                    {steps[activeStep]?.label}
                  </span>

                  {activeStep === 3 ? (
                    <div className="flex shrink-0 items-center gap-1 rounded-full border border-fd-border bg-fd-background p-0.5">
                      <button
                        type="button"
                        aria-pressed={activeScene === 3}
                        onClick={() => jumpTo(3, 0.58)}
                        className={cn(
                          "cursor-pointer rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring",
                          activeScene === 3
                            ? "bg-fd-primary text-fd-primary-foreground"
                            : "text-fd-muted-foreground hover:text-fd-foreground",
                        )}
                      >
                        {copy.research.reportTab}
                      </button>
                      <button
                        type="button"
                        aria-pressed={activeScene === 4}
                        onClick={() => jumpTo(4, 0.76)}
                        className={cn(
                          "cursor-pointer rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring",
                          activeScene === 4
                            ? "bg-fd-primary text-fd-primary-foreground"
                            : "text-fd-muted-foreground hover:text-fd-foreground",
                        )}
                      >
                        {copy.research.timelineTab}
                      </button>
                    </div>
                  ) : (
                    <span className="font-display text-xs font-medium text-fd-muted-foreground/70 tabular-nums">
                      {formatStepNumber(activeStep)} / 05
                    </span>
                  )}
                </div>

                <div className="relative aspect-[16/10] w-full overflow-hidden bg-fd-card">
                  {/* Scene 0: Quick Search */}
                  <div
                    inert={activeScene !== 0}
                    aria-hidden={activeScene !== 0}
                    className={cn(
                      "absolute inset-0 transition-[opacity,transform] duration-350 ease-out motion-reduce:transition-none",
                      activeScene === 0
                        ? "z-10 translate-y-0 opacity-100"
                        : "pointer-events-none z-0 translate-y-2 opacity-0 select-none motion-reduce:translate-y-0",
                    )}
                  >
                    <Shot bare name="quick-search" alt={copy.ask.shotAlt} />
                  </div>

                  {/* Scene 1: Evidence Only */}
                  <div
                    inert={activeScene !== 1}
                    aria-hidden={activeScene !== 1}
                    className={cn(
                      "absolute inset-0 transition-[opacity,transform] duration-350 ease-out motion-reduce:transition-none",
                      activeScene === 1
                        ? "z-10 translate-y-0 opacity-100"
                        : "pointer-events-none z-0 translate-y-2 opacity-0 select-none motion-reduce:translate-y-0",
                    )}
                  >
                    <Shot bare name="list-only" alt={copy.evidence.shotAlt} />
                  </div>

                  {/* Scene 2: Structured Registry & Regulatory Records (honest neutral paper surface) */}
                  <div
                    inert={activeScene !== 2}
                    aria-hidden={activeScene !== 2}
                    className={cn(
                      "absolute inset-0 flex flex-col justify-center bg-fd-background p-6 transition-[opacity,transform] duration-350 ease-out motion-reduce:transition-none xl:p-8",
                      activeScene === 2
                        ? "z-10 translate-y-0 opacity-100"
                        : "pointer-events-none z-0 translate-y-2 opacity-0 select-none motion-reduce:translate-y-0",
                    )}
                  >
                    <div className="grid grid-cols-2 gap-4">
                      {copy.records.items.map((record) => (
                        <RecordCard key={record.number} record={record} compact />
                      ))}
                    </div>
                    <p className="mt-4 text-xs leading-relaxed text-fd-muted-foreground">{copy.records.note}</p>
                  </div>

                  {/* Scene 3: Deep Research Report */}
                  <div
                    inert={activeScene !== 3}
                    aria-hidden={activeScene !== 3}
                    className={cn(
                      "absolute inset-0 transition-[opacity,transform] duration-350 ease-out motion-reduce:transition-none",
                      activeScene === 3
                        ? "z-10 translate-y-0 opacity-100"
                        : "pointer-events-none z-0 translate-y-2 opacity-0 select-none motion-reduce:translate-y-0",
                    )}
                  >
                    <Shot bare name="deep-research" alt={copy.research.reportAlt} />
                  </div>

                  {/* Scene 4: Deep Research Timeline */}
                  <div
                    inert={activeScene !== 4}
                    aria-hidden={activeScene !== 4}
                    className={cn(
                      "absolute inset-0 transition-[opacity,transform] duration-350 ease-out motion-reduce:transition-none",
                      activeScene === 4
                        ? "z-10 translate-y-0 opacity-100"
                        : "pointer-events-none z-0 translate-y-2 opacity-0 select-none motion-reduce:translate-y-0",
                    )}
                  >
                    <Shot bare name="deep-research-timeline" alt={copy.research.timelineAlt} />
                  </div>

                  {/* Scene 5: Follow-up & @ Cite */}
                  <div
                    inert={activeScene !== 5}
                    aria-hidden={activeScene !== 5}
                    className={cn(
                      "absolute inset-0 transition-[opacity,transform] duration-350 ease-out motion-reduce:transition-none",
                      activeScene === 5
                        ? "z-10 translate-y-0 opacity-100"
                        : "pointer-events-none z-0 translate-y-2 opacity-0 select-none motion-reduce:translate-y-0",
                    )}
                  >
                    <Shot bare name="mention" alt={copy.followUp.shotAlt} />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Static vertical fallback for mobile, narrow tablets (< lg), and short viewports (<= 640px height) */}
      <div className="mx-auto mt-10 w-full max-w-[1120px] lg:hidden [@media(max-height:640px)]:block">
        <ol>
          <StaticStep number={1} step={copy.ask}>
            <Shot name="quick-search" alt={copy.ask.shotAlt} />
          </StaticStep>
          <StaticStep number={2} step={copy.evidence}>
            <Shot name="list-only" alt={copy.evidence.shotAlt} />
          </StaticStep>
          <StaticStep number={3} step={copy.records}>
            <div className="grid gap-4 sm:grid-cols-2">
              {copy.records.items.map((record) => (
                <RecordCard key={record.number} record={record} />
              ))}
            </div>
            <p className="mt-4 text-[13px] leading-relaxed text-fd-muted-foreground">{copy.records.note}</p>
          </StaticStep>
          <StaticStep number={4} step={copy.research}>
            <div className="mb-3 inline-flex items-center gap-1 rounded-full border border-fd-border bg-fd-card p-1">
              <button
                type="button"
                aria-pressed={mobileResearchTab === "report"}
                onClick={() => setMobileResearchTab("report")}
                className={cn(
                  "cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-colors",
                  mobileResearchTab === "report"
                    ? "bg-fd-primary text-fd-primary-foreground"
                    : "text-fd-muted-foreground hover:text-fd-foreground",
                )}
              >
                {copy.research.reportTab}
              </button>
              <button
                type="button"
                aria-pressed={mobileResearchTab === "timeline"}
                onClick={() => setMobileResearchTab("timeline")}
                className={cn(
                  "cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-colors",
                  mobileResearchTab === "timeline"
                    ? "bg-fd-primary text-fd-primary-foreground"
                    : "text-fd-muted-foreground hover:text-fd-foreground",
                )}
              >
                {copy.research.timelineTab}
              </button>
            </div>
            {mobileResearchTab === "report" ? (
              <Shot name="deep-research" alt={copy.research.reportAlt} />
            ) : (
              <Shot name="deep-research-timeline" alt={copy.research.timelineAlt} />
            )}
          </StaticStep>
          <StaticStep number={5} step={copy.followUp}>
            <Shot name="mention" alt={copy.followUp.shotAlt} />
          </StaticStep>
        </ol>
      </div>

      {/* Normal-flow closing coda */}
      <div className="mx-auto mt-10 w-full max-w-[1120px] border-t border-fd-border pt-12 md:grid md:grid-cols-12 md:gap-x-12">
        <h3 className="font-display text-[1.375rem] leading-[1.35] font-semibold md:col-span-4">
          <Phrases parts={copy.controls.title} />
        </h3>
        <p className="mt-4 text-[15px] leading-[1.8] text-fd-muted-foreground md:col-span-8 md:mt-1">
          {copy.controls.body}
        </p>
      </div>
    </section>
  );
}
