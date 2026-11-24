"use client";

import { ArrowUpRight, Search } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { demoSources } from "./Copy/Demo";
import type { HomeCopy } from "./Copy/Types";

/**
 * One sentence of a real answer beside the passages it cites. Choosing a citation shows its passage,
 * the way the app's evidence pane does.
 */
export function EvidenceDemo({ copy }: { copy: HomeCopy["demo"] }) {
  const [activeId, setActiveId] = useState(demoSources[0]?.id);
  const active = demoSources.find((source) => source.id === activeId) ?? demoSources[0];
  if (active == null) return null;

  return (
    <div className="overflow-hidden rounded-xl border border-cm-line-strong bg-fd-card shadow-window">
      <div className="flex items-start gap-3 border-b border-fd-border px-5 py-4 md:px-6">
        <Search aria-hidden className="mt-1 size-4 shrink-0 text-fd-muted-foreground" />
        <p className="min-w-0 text-[15px] leading-relaxed font-medium">{copy.question}</p>
      </div>

      <div className="grid md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="p-5 md:p-7">
          <p className="mb-4 flex flex-wrap gap-x-3 gap-y-1 text-xs text-fd-muted-foreground">
            {copy.stats.map((stat) => (
              <span key={stat}>{stat}</span>
            ))}
          </p>
          <p className="text-[15px] leading-[1.95]">
            {copy.answer.map((part, index) => {
              if (typeof part === "string") return part;
              const source = demoSources.find((item) => item.id === part.cite);
              if (source == null) return part.claim;
              const selected = source.id === active.id;
              return (
                <span key={index}>
                  <span
                    className={cn(
                      "box-decoration-clone rounded-[3px] transition-colors duration-200",
                      selected && "bg-cm-accent-soft",
                    )}
                  >
                    {part.claim}
                  </span>
                  <button
                    type="button"
                    aria-pressed={selected}
                    aria-controls="demo-source"
                    aria-label={copy.citeLabel.replace("{rank}", String(source.rank)).replace("{name}", source.short)}
                    onClick={() => setActiveId(source.id)}
                    className={cn(
                      "relative mx-1 inline-flex h-[22px] min-w-[26px] items-center justify-center rounded-[5px] border px-1.5 align-[1px] text-xs font-semibold tabular-nums",
                      "transition-colors duration-150 before:absolute before:-inset-2.5 before:content-['']",
                      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring",
                      selected
                        ? "border-fd-primary bg-fd-primary text-fd-primary-foreground"
                        : "border-fd-primary/40 bg-cm-accent-soft text-cm-accent-ink hover:border-fd-primary",
                    )}
                  >
                    {source.rank}
                  </button>
                </span>
              );
            })}
          </p>
          <p className="mt-4 text-[13px] leading-relaxed text-fd-muted-foreground">{copy.more}</p>
        </div>

        <div
          id="demo-source"
          aria-live="polite"
          className="border-t border-fd-border bg-fd-muted/45 p-5 md:border-t-0 md:border-l md:p-7"
        >
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 inline-flex h-[22px] min-w-[26px] shrink-0 items-center justify-center rounded-[5px] bg-fd-foreground px-1.5 text-xs font-semibold text-fd-background tabular-nums">
              {active.rank}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold">{active.short}</p>
              <p className="text-[13px] text-fd-muted-foreground">{active.journal}</p>
            </div>
          </div>
          <p lang="en" className="mt-3 text-sm leading-snug font-medium">
            {active.title}
          </p>

          <p className="mt-5 text-xs font-medium text-fd-muted-foreground">
            {copy.passage}
            {active.page != null && <span> · {copy.page.replace("{page}", String(active.page))}</span>}
          </p>
          <div key={active.id} className="cm-passage-enter mt-2 rounded-lg border border-fd-border bg-fd-card p-4">
            {active.section != null && (
              <p lang="en" className="mb-2 text-[13px] font-semibold">
                {active.section}
              </p>
            )}
            <p lang="en" className="text-[13.5px] leading-[1.7]">
              {active.passage}
            </p>
          </div>
          <a
            href={`https://doi.org/${active.doi}`}
            className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-fd-primary hover:underline"
          >
            DOI {active.doi}
            <ArrowUpRight aria-hidden className="size-3.5" />
          </a>
        </div>
      </div>

      <p className="border-t border-fd-border px-5 py-3 text-xs leading-relaxed text-fd-muted-foreground md:px-6">
        {copy.provenance}
      </p>
    </div>
  );
}
