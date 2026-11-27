import type { HomeCopy } from "./Copy/Types";

/** S2: Why CiteMine beats commercial subscriptions — 4 user-visible advantages in a clean 2x2 hairline grid. */
export function WhyBetter({ copy }: { copy: HomeCopy["whyBetter"] }) {
  return (
    <section className="border-t border-fd-border/75 bg-fd-muted/60 px-5 py-20 md:px-8 md:py-24">
      <div className="mx-auto w-full max-w-[1120px]">
        <p className="text-xs font-medium tracking-wider text-fd-primary uppercase">{copy.eyebrow}</p>
        <h2 className="font-display mt-2 text-[clamp(1.65rem,3vw,2.35rem)] leading-snug font-semibold tracking-tight">
          {copy.title}
        </h2>

        <div className="mt-10 grid gap-x-10 gap-y-9 md:grid-cols-2">
          {copy.points.map((point) => (
            <div key={point.heading} className="border-t border-fd-border pt-5">
              <h3 className="text-[16px] font-semibold text-fd-foreground">{point.heading}</h3>
              <p className="mt-2 text-sm leading-relaxed text-fd-muted-foreground">{point.detail}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
