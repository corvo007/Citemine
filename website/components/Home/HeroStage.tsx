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
    <section className="bg-fd-background px-5 pt-14 pb-16 md:px-8 md:pt-20 md:pb-24">
      <div className="mx-auto flex w-full max-w-[1120px] flex-col items-center text-center">
        <h1 className="font-display text-[clamp(2rem,4.6vw,3.4rem)] leading-[1.14] font-semibold tracking-tight text-balance">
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

        <p className="mt-4 text-xs tracking-wide text-fd-muted-foreground">{copy.metaLine}</p>

        <div className="mt-11 w-full">
          <div
            role="tablist"
            aria-label={copy.tablistLabel}
            className="inline-flex flex-wrap items-center justify-center gap-1 rounded-full border border-fd-border bg-fd-muted/70 p-1"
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
            <div className="overflow-hidden rounded-xl border border-cm-line-strong/80 bg-fd-card shadow-window dark:border-white/12">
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
            <p className="mx-auto mt-4 min-h-[3.25rem] max-w-[66ch] text-sm leading-relaxed text-fd-muted-foreground sm:min-h-[2.75rem]">
              {activeTab.caption}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
