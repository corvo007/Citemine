import { MousePointerClick } from "lucide-react";
import type { HomeCopy } from "./Copy/Types";
import { DownloadButton } from "./DownloadButton";
import { EvidenceDemo } from "./EvidenceDemo";
import { Phrases } from "./Text";

export function Hero({ copy }: { copy: HomeCopy }) {
  return (
    <section className="px-5 pt-14 pb-20 md:px-8 md:pt-20 md:pb-28">
      <div className="mx-auto w-full max-w-[1120px]">
        <h1 className="max-w-[920px] font-display text-[2.25rem] leading-[1.18] font-semibold tracking-[-0.015em] md:text-[3.5rem]">
          <Phrases parts={copy.hero.title} />
        </h1>
        <p className="mt-6 max-w-[680px] text-[17px] leading-[1.75] text-fd-muted-foreground">{copy.hero.deck}</p>

        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
          <DownloadButton label={copy.download.label} />
          <a
            href="#reports"
            className="text-[15px] font-medium underline decoration-cm-line-strong underline-offset-[6px] transition-colors hover:decoration-fd-foreground"
          >
            {copy.hero.secondary}
          </a>
        </div>
        <p className="mt-4 text-[13px] leading-relaxed text-fd-muted-foreground">
          {copy.download.platforms}
          <br />
          {copy.hero.note}
        </p>

        <p className="mt-14 mb-3 flex items-center gap-2 text-sm font-medium text-cm-accent-ink">
          <MousePointerClick aria-hidden className="size-4" />
          {copy.demo.hint}
        </p>
        <EvidenceDemo copy={copy.demo} />
      </div>
    </section>
  );
}
