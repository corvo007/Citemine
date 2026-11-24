import { ArrowUpRight, ChevronDown } from "lucide-react";
import type { HomeCopy } from "./Copy/Types";
import { DownloadButton } from "./DownloadButton";
import { Band, Phrases, Rich, SectionTitle } from "./Text";

/** The closing call to action: what you need, the three steps, and what counts as working. */
export function GetStarted({ copy, downloadLabel }: { copy: HomeCopy["start"]; downloadLabel: string }) {
  return (
    <Band id="start" labelledBy="start-title" className="border-t border-fd-border bg-fd-card">
      <SectionTitle id="start-title" parts={copy.title} />
      <p className="mt-5 max-w-[720px] text-base leading-[1.8] text-fd-muted-foreground">
        <Rich text={copy.intro} />
      </p>

      <ol className="mt-12 grid gap-x-12 gap-y-10 md:grid-cols-3">
        {copy.steps.map((step, index) => (
          <li key={index} className="border-t-2 border-fd-foreground pt-5">
            <p aria-hidden className="font-display text-[2rem] leading-none font-semibold text-cm-line-strong">
              {index + 1}
            </p>
            <h3 className="mt-3 font-display text-[1.25rem] leading-[1.35] font-semibold">
              <Phrases parts={step.title} />
            </h3>
            {step.body.map((paragraph) => (
              <p key={paragraph} className="mt-3 text-[15px] leading-[1.8] text-fd-muted-foreground">
                {paragraph}
              </p>
            ))}
          </li>
        ))}
      </ol>

      <div className="mt-14 grid gap-x-12 gap-y-10 rounded-2xl border border-cm-line-strong bg-fd-background p-6 md:grid-cols-12 md:p-8">
        <div className="md:col-span-5">
          <DownloadButton label={downloadLabel} />
          <p className="mt-5 text-sm leading-[1.8] text-fd-muted-foreground">{copy.firstLaunch}</p>
          <p className="mt-5 text-sm leading-[1.8] text-fd-muted-foreground">
            {copy.other}{" "}
            <a
              href={copy.otherHref}
              className="inline-flex items-center gap-0.5 font-medium text-fd-primary hover:underline"
            >
              {copy.otherLink}
              <ArrowUpRight aria-hidden className="size-3.5" />
            </a>
          </p>
        </div>

        <div className="md:col-span-7">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-fd-border text-fd-muted-foreground">
                <th scope="col" className="py-2.5 pr-4 font-medium">
                  {copy.columns.os}
                </th>
                <th scope="col" className="py-2.5 pr-4 font-medium">
                  {copy.columns.installer}
                </th>
                <th scope="col" className="py-2.5 font-medium">
                  {copy.columns.requires}
                </th>
              </tr>
            </thead>
            <tbody>
              {copy.platforms.map((platform) => (
                <tr key={platform.os} className="border-b border-fd-border">
                  <th scope="row" className="py-3 pr-4 font-semibold">
                    {platform.os}
                  </th>
                  <td className="py-3 pr-4">{platform.installer}</td>
                  <td className="py-3 text-fd-muted-foreground">{platform.requires}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <details className="group mt-6">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-[15px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring [&::-webkit-details-marker]:hidden">
              <ChevronDown
                aria-hidden
                className="size-4 shrink-0 text-fd-muted-foreground transition-transform duration-200 group-open:rotate-180"
              />
              {copy.blocked.question}
            </summary>
            <div className="mt-3 text-sm leading-[1.8] text-fd-muted-foreground">
              <p>{copy.blocked.intro}</p>
              <ul className="mt-2 list-disc space-y-2 pl-5">
                {copy.blocked.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </details>
        </div>
      </div>
    </Band>
  );
}
