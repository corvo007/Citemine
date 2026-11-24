import type { HomeCopy } from "./Copy/Types";
import { Band, Phrases, SectionTitle } from "./Text";

/** What it connects to, and the sources it searches. */
export function Tools({ copy }: { copy: HomeCopy["tools"] }) {
  return (
    <Band id="tools" labelledBy="tools-title" className="border-t border-fd-border bg-fd-card">
      <SectionTitle id="tools-title" parts={copy.title} />
      <div className="mt-12 grid gap-x-12 gap-y-10 md:grid-cols-3">
        {copy.items.map((item) => (
          <div key={item.name} className="border-t-2 border-fd-foreground pt-5">
            <h3 className="text-[17px] font-semibold">{item.name}</h3>
            <p className="mt-3 text-[15px] leading-[1.8] text-fd-muted-foreground">{item.body}</p>
          </div>
        ))}
      </div>

      <h3 className="mt-20 font-display text-[1.375rem] leading-[1.35] font-semibold">
        <Phrases parts={copy.sourcesTitle} />
      </h3>
      <dl className="mt-6 border-b border-fd-border">
        {copy.groups.map((group) => (
          <div key={group.name} className="grid gap-x-12 gap-y-1 border-t border-fd-border py-4 md:grid-cols-12">
            <dt className="text-[15px] font-semibold md:col-span-3">{group.name}</dt>
            <dd className="text-[15px] leading-[1.8] text-fd-muted-foreground md:col-span-9">
              {group.sources.join(copy.listSeparator)}
            </dd>
          </div>
        ))}
      </dl>
    </Band>
  );
}
