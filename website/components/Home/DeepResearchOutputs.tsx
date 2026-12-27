import { ReportCardGrid } from "@/components/Reports/ReportCardGrid";
import type { HomeCopy } from "./Copy/Types";

/** S4: Two clickable real Deep Research artifact cards — clicking opens the full unedited review with citation tooltips. */
export function DeepResearchOutputs({ lang, copy }: { lang: string; copy: HomeCopy["reports"] }) {
  return (
    <section className="border-t border-fd-border/75 bg-fd-muted/60 px-5 py-20 md:px-8 md:py-24">
      <div className="mx-auto w-full max-w-[1120px]">
        <div className="max-w-[66ch]">
          <p className="text-xs font-medium tracking-wider text-fd-primary uppercase">{copy.eyebrow}</p>
          <h2 className="font-display mt-2 text-[clamp(1.65rem,3vw,2.35rem)] leading-snug font-semibold tracking-tight">
            {copy.title}
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-fd-muted-foreground">{copy.deck}</p>
        </div>

        <div className="mt-10">
          <ReportCardGrid lang={lang} items={copy.items} readFullLabel={copy.readFullLabel} />
        </div>
      </div>
    </section>
  );
}
