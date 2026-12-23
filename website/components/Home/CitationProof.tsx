"use client";

import { ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { demoSources } from "./Copy/Demo";
import type { DemoSourceId, HomeCopy } from "./Copy/Types";

/** S3: The page's ONE surgical micro-interaction — click [5]/[16]/[11] to verify exact verbatim passages. */
export function CitationProof({ copy }: { copy: HomeCopy["proof"] }) {
  const [selectedCite, setSelectedCite] = useState<DemoSourceId>("sattar");

  const activeSource = demoSources.find((src) => src.id === selectedCite) ?? demoSources[0];
  const locationLabel =
    activeSource.page != null
      ? copy.pageTemplate.replace("{page}", String(activeSource.page))
      : activeSource.section ?? "";

  return (
    <section className="border-t border-fd-border/75 bg-fd-background px-5 py-20 md:px-8 md:py-24">
      <div className="mx-auto w-full max-w-[1120px]">
        <div className="max-w-[62ch]">
          <p className="text-xs font-medium tracking-wider text-fd-primary uppercase">{copy.eyebrow}</p>
          <h2 className="font-display mt-2 text-[clamp(1.65rem,3vw,2.35rem)] leading-snug font-semibold tracking-tight">
            {copy.title}
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-fd-muted-foreground">{copy.deck}</p>
        </div>

        <div className="mt-10 grid items-start gap-8 lg:grid-cols-12 lg:gap-10">
          {/* Left: real cited sentence with clickable [5] / [16] / [11] superscripts */}
          <div className="lg:col-span-6">
            <p className="text-xs font-medium text-fd-muted-foreground">{copy.question}</p>
            <p className="mt-3.5 text-[16px] leading-[1.85] text-fd-foreground md:text-[17px]">
              {copy.answer.map((segment, index) => {
                if (typeof segment === "string") {
                  return <span key={index}>{segment}</span>;
                }
                const source = demoSources.find((src) => src.id === segment.cite);
                if (source == null) return <span key={index}>{segment.claim}</span>;
                const active = selectedCite === segment.cite;
                const ariaLabel = copy.citeAriaTemplate
                  .replace("{rank}", String(source.rank))
                  .replace("{name}", source.short);

                return (
                  <span key={segment.cite}>
                    <span
                      className={cn(
                        "rounded-[3px] px-0.5 transition-colors duration-150",
                        active && "bg-cm-accent-soft text-fd-foreground",
                      )}
                    >
                      {segment.claim}
                    </span>
                    <button
                      type="button"
                      aria-pressed={active}
                      aria-label={ariaLabel}
                      onClick={() => setSelectedCite(segment.cite)}
                      className={cn(
                        "mx-0.5 inline-flex cursor-pointer items-center justify-center rounded px-1.5 py-0.5 align-baseline font-mono text-[11px] leading-none font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring",
                        active
                          ? "bg-fd-primary text-fd-primary-foreground"
                          : "bg-cm-accent-soft text-cm-accent-ink hover:bg-fd-primary/15",
                      )}
                    >
                      [{source.rank}]
                    </button>
                  </span>
                );
              })}
            </p>
            <p className="mt-4 text-xs text-fd-muted-foreground">{copy.hint}</p>
            <p className="mt-6 border-t border-fd-border pt-5 text-sm leading-relaxed text-fd-muted-foreground">
              {copy.moreActions}
            </p>
          </div>

          {/* Right: verbatim source passage card with fixed min-height for zero layout jump */}
          <div className="lg:col-span-6">
            <article className="flex min-h-[25.5rem] flex-col justify-between rounded-xl border border-cm-line-strong/80 bg-fd-card p-6 shadow-xs md:p-7 dark:border-white/12">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-fd-border pb-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center rounded bg-fd-primary px-2 py-0.5 font-mono text-xs font-semibold text-fd-primary-foreground">
                      [{activeSource.rank}]
                    </span>
                    <span className="text-sm font-semibold text-fd-foreground">{activeSource.short}</span>
                    <span className="inline-flex items-center rounded border border-fd-border bg-fd-muted/70 px-1.5 py-0.5 font-mono text-[11px] font-medium text-fd-foreground">
                      {activeSource.quartile}
                    </span>
                    <span className="text-xs text-fd-muted-foreground">{activeSource.journal}</span>
                  </div>
                  <span className="text-xs text-fd-muted-foreground">
                    {copy.passageLabel} · {locationLabel}
                  </span>
                </div>

                <h3 className="mt-4 text-sm leading-snug font-medium text-fd-foreground">{activeSource.title}</h3>

                <blockquote className="mt-4 border-l-2 border-fd-primary/60 pl-4 font-serif text-[15px] leading-relaxed text-fd-foreground/90">
                  “{activeSource.passage}”
                </blockquote>
              </div>

              <div className="mt-6 flex items-center justify-between gap-3 border-t border-fd-border pt-4 text-xs text-fd-muted-foreground">
                <span className="font-mono">DOI: {activeSource.doi}</span>
                <a
                  href={`https://doi.org/${activeSource.doi}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 font-medium text-fd-primary hover:underline"
                >
                  <span>doi.org</span>
                  <ArrowUpRight aria-hidden className="size-3.5" />
                </a>
              </div>
            </article>
          </div>
        </div>
      </div>
    </section>
  );
}
