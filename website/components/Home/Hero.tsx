import { MousePointerClick } from "lucide-react";
import type { CSSProperties } from "react";
import type { HomeCopy } from "./Copy/Types";
import { DownloadButton } from "./DownloadButton";
import { EvidenceDemo } from "./EvidenceDemo";
import { Phrases } from "./Text";

function enterDelay(ms: number): CSSProperties {
  return { "--cm-delay": `${ms}ms` } as CSSProperties;
}

export function Hero({ copy }: { copy: HomeCopy }) {
  return (
    <section className="px-5 pt-24 pb-20 md:px-8 md:pt-32 md:pb-28">
      <div className="mx-auto w-full max-w-[1120px]">
        <h1
          style={enterDelay(60)}
          className="cm-hero-enter max-w-[920px] font-display text-[2.25rem] leading-[1.16] font-semibold tracking-[-0.015em] md:text-[3.5rem]"
        >
          <Phrases parts={copy.hero.title} />
        </h1>
        <p
          style={enterDelay(160)}
          className="cm-hero-enter mt-6 max-w-[680px] text-[17px] leading-[1.75] text-fd-muted-foreground"
        >
          {copy.hero.deck}
        </p>

        <div style={enterDelay(250)} className="cm-hero-enter mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
          <DownloadButton label={copy.download.label} />
          <a
            href="#reports"
            className="text-[15px] font-medium text-fd-foreground underline decoration-cm-line-strong underline-offset-[6px] transition-colors hover:decoration-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
          >
            {copy.hero.secondary}
          </a>
        </div>
        <p
          style={enterDelay(290)}
          className="cm-hero-enter mt-4 text-[13px] leading-relaxed text-fd-muted-foreground"
        >
          {copy.download.platforms} ·{" "}
          <a
            href="#start"
            className="underline decoration-fd-border underline-offset-4 transition-colors hover:text-fd-foreground hover:decoration-fd-foreground"
          >
            {copy.hero.setupLink}
          </a>
          <br />
          {copy.hero.note}
        </p>

        <div style={enterDelay(360)} className="cm-hero-enter">
          <p className="mt-14 mb-3 flex items-center gap-2 text-sm font-medium text-cm-accent-ink">
            <MousePointerClick aria-hidden className="size-4" />
            {copy.demo.hint}
          </p>
          <EvidenceDemo copy={copy.demo} />
        </div>
      </div>
    </section>
  );
}
