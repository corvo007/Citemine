import { ArrowRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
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

        <div className="mt-10 grid gap-8 md:grid-cols-2">
          {copy.items.map((item) => (
            <Link
              key={item.slug}
              href={`/${lang}/reports/${item.slug}`}
              className="group flex flex-col overflow-hidden rounded-xl border border-fd-border bg-fd-card transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-cm-line-strong hover:shadow-window focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
            >
              <div className="border-b border-fd-border">
                <Image
                  src={item.image}
                  alt={item.alt}
                  width={2000}
                  height={1250}
                  sizes="(max-width: 768px) 100vw, 540px"
                  className="block h-auto w-full"
                />
              </div>
              <div className="flex flex-1 flex-col p-6">
                <p className="text-xs font-medium text-fd-primary">{item.field}</p>
                <h3 className="mt-1.5 text-[17px] leading-snug font-semibold text-fd-foreground group-hover:text-fd-primary transition-colors">
                  {item.heading}
                </h3>
                <p className="mt-2 font-mono text-xs text-fd-muted-foreground tabular-nums">{item.metrics}</p>
                <p className="mt-3 flex-1 text-sm leading-relaxed text-fd-muted-foreground">{item.highlight}</p>
                <p className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-fd-primary">
                  <span>{copy.readFullLabel}</span>
                  <ArrowRight aria-hidden className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                </p>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
