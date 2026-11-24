import type { HomeCopy, ReportCopy } from "./Copy/Types";
import { DownloadButton } from "./DownloadButton";
import { Band, Phrases, SectionTitle } from "./Text";

function Report({ report }: { report: ReportCopy }) {
  return (
    <article className="rounded-xl border border-cm-line-strong bg-fd-card p-6 shadow-window md:p-10">
      <p className="text-sm text-fd-muted-foreground">
        {report.field} · {report.date}
      </p>
      <h3 className="mt-2 max-w-[820px] font-display text-[1.5rem] leading-[1.35] font-semibold md:text-[1.75rem]">
        <Phrases parts={report.title} />
      </h3>

      <dl className="mt-8 grid grid-cols-2 gap-x-6 gap-y-6 border-y border-fd-border py-6 md:grid-cols-4">
        {report.stats.map((stat) => (
          <div key={stat.label} className="flex flex-col-reverse">
            <dt className="mt-1 text-[13px] text-fd-muted-foreground">{stat.label}</dt>
            <dd className="font-display text-[1.625rem] leading-tight font-semibold tabular-nums">{stat.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-5 max-w-[760px] text-sm leading-[1.8] text-fd-muted-foreground">{report.composition}</p>

      <p className="mt-10 text-[15px] font-semibold">{report.point}</p>
      <blockquote className="mt-4 border-l-2 border-fd-primary pl-5 md:pl-6">
        <p className="max-w-[760px] font-serif text-[15.5px] leading-[1.9]">
          {report.excerptLead != null && <strong className="font-semibold">{report.excerptLead} </strong>}
          {report.excerpt}
        </p>
      </blockquote>
      {report.limit != null && (
        <p className="mt-8 max-w-[760px] text-sm leading-[1.8] text-fd-muted-foreground">{report.limit}</p>
      )}
    </article>
  );
}

/** Two reports the app produced, with the passages that show how it handles conflicting evidence. */
export function Reports({ copy, downloadLabel }: { copy: HomeCopy["reports"]; downloadLabel: string }) {
  return (
    <Band id="reports" labelledBy="reports-title" className="border-y border-fd-border bg-fd-muted/50">
      <SectionTitle id="reports-title" parts={copy.title} />
      <p className="mt-5 max-w-[680px] text-base leading-[1.8] text-fd-muted-foreground">{copy.intro}</p>
      <div className="mt-12 grid gap-8">
        {copy.items.map((report) => (
          <Report key={report.date} report={report} />
        ))}
      </div>
      <div className="mt-10 flex flex-wrap items-center gap-x-8 gap-y-5">
        <DownloadButton label={downloadLabel} />
        <p className="max-w-[560px] text-sm leading-[1.8] text-fd-muted-foreground">{copy.cost}</p>
      </div>
    </Band>
  );
}
