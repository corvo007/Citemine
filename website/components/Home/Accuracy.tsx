import type { HomeCopy } from "./Copy/Types";
import { Band, SectionTitle } from "./Text";

/** Measured results behind "the numbers are read correctly". */
export function Accuracy({ copy }: { copy: HomeCopy["accuracy"] }) {
  return (
    <Band labelledBy="accuracy-title">
      <SectionTitle id="accuracy-title" parts={copy.title} />
      <p className="mt-5 max-w-[680px] text-base leading-[1.8] text-fd-muted-foreground">{copy.intro}</p>

      <dl className="mt-12 border-b border-fd-border">
        {copy.rows.map((row) => (
          <div key={row.label} className="grid gap-x-12 border-t border-fd-border py-8 md:grid-cols-12">
            <dt className="text-base font-semibold md:col-span-7 md:col-start-6 md:row-start-1 md:self-end">
              {row.label}
            </dt>
            <dd className="order-first mb-3 md:order-none md:col-span-5 md:col-start-1 md:row-span-2 md:row-start-1 md:mb-0 md:self-center">
              {row.before != null && (
                <span className="mb-1 block text-base text-fd-muted-foreground line-through decoration-fd-muted-foreground/60">
                  {row.before}
                </span>
              )}
              <span className="font-display text-[2rem] leading-tight font-semibold tabular-nums md:text-[2.5rem]">
                {row.figure}
                {row.figureSup != null && <sup className="text-[0.55em]">{row.figureSup}</sup>}
              </span>
            </dd>
            <dd className="mt-1.5 text-[15px] leading-[1.8] text-fd-muted-foreground md:col-span-7 md:col-start-6 md:row-start-2">
              {row.body}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-6 text-sm leading-relaxed text-fd-muted-foreground">{copy.note}</p>
    </Band>
  );
}
