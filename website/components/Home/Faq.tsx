import { Check, ChevronDown, Minus } from "lucide-react";
import type { ReactNode } from "react";
import { references } from "./Copy/Demo";
import type { HomeCopy } from "./Copy/Types";
import { Band, SectionTitle } from "./Text";

function Question({ question, children }: { question: string; children: ReactNode }) {
  return (
    <details className="group border-t border-fd-border">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-[17px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring [&::-webkit-details-marker]:hidden">
        {question}
        <ChevronDown
          aria-hidden
          className="size-5 shrink-0 text-fd-muted-foreground transition-transform duration-200 group-open:rotate-180"
        />
      </summary>
      <div className="max-w-[820px] pb-7 text-[15px] leading-[1.8] text-fd-muted-foreground">{children}</div>
    </details>
  );
}

function Comparison({ copy }: { copy: HomeCopy["faq"]["compare"] }) {
  return (
    <>
      <div className="overflow-x-auto rounded-xl border border-fd-border bg-fd-card">
        <table className="w-full min-w-[640px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-fd-border">
              <th scope="col" className="sticky left-0 z-10 bg-fd-card py-3 pr-4 pl-4 font-medium">
                {copy.feature}
              </th>
              {copy.columns.map((column, index) => (
                <th
                  key={column}
                  scope="col"
                  className={`px-3 py-3 text-center font-medium ${index === 0 ? "bg-cm-accent-soft text-cm-accent-ink" : ""}`}
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {copy.rows.map((row) => (
              <tr key={row.feature} className="border-b border-fd-border last:border-b-0">
                <th scope="row" className="sticky left-0 z-10 bg-fd-card py-3 pr-4 pl-4 font-normal text-fd-foreground">
                  {row.feature}
                </th>
                {row.has.map((has, index) => (
                  <td key={index} className={`px-3 py-3 text-center ${index === 0 ? "bg-cm-accent-soft" : ""}`}>
                    {has ? (
                      <Check aria-label={copy.yes} className="mx-auto size-[18px] text-cm-accent-ink" />
                    ) : (
                      <Minus aria-label={copy.no} className="mx-auto size-[18px] text-fd-muted-foreground/60" />
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-4 text-[13px]">{copy.note}</p>
    </>
  );
}

/** The objections a visitor has before installing; the comparison sits here, open, for those weighing alternatives. */
export function Faq({ copy }: { copy: HomeCopy["faq"] }) {
  return (
    <Band id="faq" labelledBy="faq-title" className="border-t border-fd-border">
      <SectionTitle id="faq-title" parts={copy.title} />
      <div className="mt-10 border-b border-fd-border">
        <details open className="group border-t border-fd-border">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-[17px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring [&::-webkit-details-marker]:hidden">
            {copy.compare.question}
            <ChevronDown
              aria-hidden
              className="size-5 shrink-0 text-fd-muted-foreground transition-transform duration-200 group-open:rotate-180"
            />
          </summary>
          <div className="pb-7 text-fd-muted-foreground">
            <Comparison copy={copy.compare} />
          </div>
        </details>
        {copy.items.map((item) => (
          <Question key={item.question} question={item.question}>
            {item.answer.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
            {item.list != null && (
              <ul className="mt-3 list-disc space-y-2 pl-5">
                {item.list.map((entry) => (
                  <li key={entry}>{entry}</li>
                ))}
              </ul>
            )}
            {item.after != null && <p className="mt-3">{item.after}</p>}
          </Question>
        ))}
      </div>
    </Band>
  );
}

/** The papers the page quotes and cites, numbered as its `[^n]` markers number them. */
export function Sources({ copy }: { copy: HomeCopy["sources"] }) {
  return (
    <Band labelledBy="sources-title" className="border-t border-fd-border py-14 md:py-16">
      <h2 id="sources-title" className="text-sm font-semibold">
        {copy.title.join("")}
      </h2>
      <ol className="mt-4 max-w-[860px] space-y-2 text-[13px] leading-relaxed text-fd-muted-foreground">
        {references.map((reference, index) => (
          <li key={reference.doi} id={`ref-${index + 1}`} lang="en" className="flex gap-2 target:text-fd-foreground">
            <span className="shrink-0 tabular-nums">[{index + 1}]</span>
            <span>
              {reference.text}{" "}
              <a href={`https://doi.org/${reference.doi}`} className="text-fd-primary hover:underline">
                doi:{reference.doi}
              </a>
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-4 max-w-[860px] text-[13px] leading-relaxed text-fd-muted-foreground">{copy.note}</p>
    </Band>
  );
}
