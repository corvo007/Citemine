import { abstractVersusBody } from "./Copy/Demo";
import type { HomeCopy } from "./Copy/Types";
import { Band, Rich, SectionTitle } from "./Text";

/** The page's argument: the same paper's abstract beside the body paragraph, closed by local parsing proofs. */
export function AbstractVersusBody({ copy }: { copy: HomeCopy["why"] }) {
  return (
    <Band id="why" labelledBy="why-title" className="border-y border-fd-border bg-fd-card">
      <SectionTitle id="why-title" parts={copy.title} className="max-w-[760px]" />
      <p className="mt-6 max-w-[680px] text-base leading-[1.8] text-fd-muted-foreground">{copy.body}</p>
      <p className="mt-10 text-sm text-fd-muted-foreground">
        <Rich text={copy.paper} />
      </p>

      <div className="mt-4 grid gap-5 md:grid-cols-2">
        <figure className="flex flex-col rounded-xl border border-fd-border bg-fd-background p-6">
          <figcaption className="text-sm font-semibold">{copy.abstractLabel}</figcaption>
          <p lang="en" className="mt-3 text-sm leading-[1.75] text-fd-muted-foreground">
            {abstractVersusBody.abstract}
          </p>
          <p className="mt-auto pt-5 text-sm font-medium">
            <span className="block border-t border-fd-border pt-4">{copy.abstractNote}</span>
          </p>
        </figure>

        <figure className="flex flex-col rounded-xl border border-fd-primary/45 bg-fd-background p-6">
          <figcaption className="text-sm font-semibold text-cm-accent-ink">{copy.passageLabel}</figcaption>
          <p lang="en" className="mt-3 text-[13px] font-semibold">
            {abstractVersusBody.section}
          </p>
          <p lang="en" className="mt-1.5 text-sm leading-[1.75]">
            {abstractVersusBody.body.map((part, index) =>
              typeof part === "string" ? (
                part
              ) : (
                <mark
                  key={index}
                  className="rounded-[3px] bg-cm-accent-soft box-decoration-clone px-0.5 font-medium text-cm-accent-ink"
                >
                  {part.data}
                </mark>
              ),
            )}
          </p>
          <p className="mt-auto pt-5 text-sm font-medium">
            <span className="block border-t border-fd-border pt-4">{copy.passageNote}</span>
          </p>
        </figure>
      </div>

      <p className="mt-8 max-w-[760px] text-sm leading-[1.8] text-fd-muted-foreground">
        <Rich text={copy.stat} />
      </p>

      <div className="mt-14 border-t border-fd-border pt-12">
        <p className="text-sm font-semibold tracking-tight text-fd-foreground">{copy.parsing.eyebrow}</p>
        <dl className="mt-8 grid gap-x-10 gap-y-10 md:grid-cols-3">
          {copy.parsing.rows.map((row) => (
            <div key={row.label} className="flex flex-col border-t border-fd-border pt-5">
              <dd className="flex min-h-[4.25rem] flex-col justify-end">
                {row.before != null && (
                  <span className="mb-1 block text-sm text-fd-muted-foreground line-through decoration-fd-muted-foreground/60 tabular-nums">
                    {row.before}
                  </span>
                )}
                <span className="font-display text-[2rem] leading-tight font-semibold tabular-nums md:text-[2.25rem]">
                  {row.figure}
                  {row.figureSup != null && <sup className="text-[0.55em]">{row.figureSup}</sup>}
                </span>
              </dd>
              <dt className="mt-3 text-[15px] font-semibold leading-snug">{row.label}</dt>
              <dd className="mt-2 text-sm leading-[1.75] text-fd-muted-foreground">{row.body}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-8 max-w-[760px] text-[13px] leading-relaxed text-fd-muted-foreground">{copy.parsing.note}</p>
      </div>
    </Band>
  );
}
