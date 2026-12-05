"use client";

import { ArrowRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { cn } from "@/lib/cn";
import type { HomeCopy, StageTabId } from "./Copy/Types";
import { DownloadButton } from "./DownloadButton";

/** S1: Quiet editorial hero + single manual 3-tab real screenshot stage (zero autoplay, zero height jump). */
export function HeroStage({
  lang,
  copy,
  downloadLabel,
}: {
  lang: string;
  copy: HomeCopy["hero"];
  downloadLabel: string;
}) {
  const [activeId, setActiveId] = useState<StageTabId>("quick");
  const activeTab = copy.tabs.find((tab) => tab.id === activeId) ?? copy.tabs[0];

  return (
    <section className="relative overflow-hidden bg-fd-background px-5 pt-14 pb-16 md:px-8 md:pt-20 md:pb-24">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[440px] bg-[radial-gradient(ellipse_75%_60%_at_50%_0%,var(--cm-accent-soft)_0%,transparent_72%)] opacity-85"
      />
      <div className="relative mx-auto flex w-full max-w-[1120px] flex-col items-center text-center">
        <p className="inline-flex items-center gap-2 rounded-full border border-fd-border bg-fd-card/85 px-3.5 py-1 text-xs font-medium tracking-wide text-fd-muted-foreground shadow-2xs backdrop-blur-xs">
          <span className="size-1.5 rounded-full bg-fd-primary" aria-hidden />
          <span>{copy.metaLine}</span>
        </p>

        <h1 className="font-display mt-6 text-[clamp(2.1rem,4.8vw,3.55rem)] leading-[1.12] font-semibold tracking-tight text-balance">
          <span className="block">{copy.title[0]}</span>
          <span className="block">{copy.title[1]}</span>
        </h1>

        <p className="mt-5 max-w-[60ch] text-[16px] leading-relaxed text-fd-muted-foreground md:text-[17px]">
          <span className="sm:block">{copy.deck[0]}</span>{" "}
          <span className="sm:block">{copy.deck[1]}</span>
        </p>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-5">
          <DownloadButton label={downloadLabel} />
          <Link
            href={`/${lang}/docs`}
            className="inline-flex items-center gap-1.5 text-[15px] font-medium text-fd-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
          >
            <span>{copy.docsLink}</span>
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        </div>

        <div className="mt-12 w-full">
          <div
            role="tablist"
            aria-label={copy.tablistLabel}
            className="inline-flex flex-wrap items-center justify-center gap-1 rounded-full border border-fd-border bg-fd-muted/75 p-1 shadow-2xs"
          >
            {copy.tabs.map((tab) => {
              const selected = tab.id === activeTab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveId(tab.id)}
                  className={cn(
                    "cursor-pointer rounded-full px-4 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring",
                    selected
                      ? "bg-fd-card text-fd-foreground shadow-xs"
                      : "text-fd-muted-foreground hover:text-fd-foreground",
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div role="tabpanel" className="mt-5">
            <div className="overflow-hidden rounded-2xl border border-cm-line-strong/85 bg-fd-card shadow-window dark:border-white/12">
              <div className="flex items-center justify-between border-b border-fd-border/80 bg-fd-muted/55 px-4 py-2.5 text-xs text-fd-muted-foreground">
                <div className="flex items-center gap-1.5" aria-hidden>
                  <span className="size-2.5 rounded-full bg-cm-line-strong/90" />
                  <span className="size-2.5 rounded-full bg-cm-line-strong/90" />
                  <span className="size-2.5 rounded-full bg-cm-line-strong/90" />
                </div>
                <span className="font-mono text-[11px] tracking-wide text-fd-muted-foreground">
                  CiteMine · {activeTab.label}
                </span>
                <span className="w-10" aria-hidden />
              </div>
              <Image
                src={activeTab.image}
                alt={activeTab.alt}
                width={2000}
                height={1250}
                priority
                sizes="(max-width: 768px) 100vw, 1120px"
                className="block h-auto w-full"
              />
            </div>
            {/* Matched min-height prevents vertical jump when captions wrap across tabs. */}
            <p className="mx-auto mt-4 min-h-[3.25rem] max-w-[68ch] text-sm leading-relaxed text-fd-muted-foreground sm:min-h-[2.75rem]">
              {activeTab.caption}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
