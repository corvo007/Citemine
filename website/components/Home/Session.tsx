import type { ReactNode } from "react";
import type { HomeCopy, RecordCopy, StepCopy } from "./Copy/Types";
import { Shot } from "./Shot";
import { Band, Phrases, SectionTitle } from "./Text";

function Step({ number, step, children }: { number: number; step: StepCopy; children: ReactNode }) {
  return (
    <li className="grid gap-x-12 gap-y-6 border-t border-fd-border py-12 md:grid-cols-12 md:py-16">
      <div className="md:col-span-4">
        <p aria-hidden className="font-display text-[2.5rem] leading-none font-semibold text-cm-line-strong">
          {number}
        </p>
        <h3 className="mt-4 font-display text-[1.375rem] leading-[1.35] font-semibold">
          <Phrases parts={step.title} />
        </h3>
        {step.body.map((paragraph) => (
          <p key={paragraph} className="mt-4 text-[15px] leading-[1.8] text-fd-muted-foreground">
            {paragraph}
          </p>
        ))}
      </div>
      <div className="min-w-0 md:col-span-8">{children}</div>
    </li>
  );
}

function RecordCard({ record }: { record: RecordCopy }) {
  return (
    <div className="rounded-xl border border-fd-border bg-fd-card p-5">
      <p className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-sm font-semibold">{record.source}</span>
        <span className="text-sm text-fd-muted-foreground tabular-nums">{record.number}</span>
      </p>
      <p lang="en" className="mt-2 text-sm leading-snug">
        {record.name}
      </p>
      <dl className="mt-4 border-t border-fd-border pt-2.5 text-sm">
        {record.fields.map((field) => (
          <div key={field.label} className="flex items-baseline justify-between gap-4 py-1.5">
            <dt className="text-fd-muted-foreground">{field.label}</dt>
            <dd className="text-right font-medium">{field.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** One research session in order: ask, check the evidence, cross-check records, research a field, follow up. */
export function Session({ copy }: { copy: HomeCopy["how"] }) {
  return (
    <Band labelledBy="how-title">
      <SectionTitle id="how-title" parts={copy.title} />
      <p className="mt-5 max-w-[680px] text-base leading-[1.8] text-fd-muted-foreground">{copy.intro}</p>

      <ol className="mt-12">
        <Step number={1} step={copy.ask}>
          <Shot name="quick-search" alt={copy.ask.shotAlt} />
        </Step>
        <Step number={2} step={copy.evidence}>
          <Shot name="list-only" alt={copy.evidence.shotAlt} />
        </Step>
        <Step number={3} step={copy.records}>
          <div className="grid gap-4 sm:grid-cols-2">
            {copy.records.items.map((record) => (
              <RecordCard key={record.number} record={record} />
            ))}
          </div>
          <p className="mt-4 text-[13px] leading-relaxed text-fd-muted-foreground">{copy.records.note}</p>
        </Step>
        <Step number={4} step={copy.research}>
          <Shot name="deep-research" alt={copy.research.reportAlt} />
          <Shot name="deep-research-timeline" alt={copy.research.timelineAlt} className="mt-5" />
        </Step>
        <Step number={5} step={copy.followUp}>
          <Shot name="mention" alt={copy.followUp.shotAlt} />
        </Step>
      </ol>

      <div className="border-t border-fd-border pt-12 md:grid md:grid-cols-12 md:gap-x-12">
        <h3 className="font-display text-[1.375rem] leading-[1.35] font-semibold md:col-span-4">
          <Phrases parts={copy.controls.title} />
        </h3>
        <p className="mt-4 text-[15px] leading-[1.8] text-fd-muted-foreground md:col-span-8 md:mt-1">
          {copy.controls.body}
        </p>
      </div>
    </Band>
  );
}
