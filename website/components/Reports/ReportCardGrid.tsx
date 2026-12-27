import { ArrowRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { HomeCopy } from "@/components/Home/Copy/Types";

export function ReportCardGrid({
  lang,
  items,
  readFullLabel,
}: {
  lang: string;
  items: HomeCopy["reports"]["items"];
  readFullLabel: string;
}) {
  return (
    <div className="grid gap-8 md:grid-cols-2">
      {items.map((item) => (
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
            <h3 className="mt-1.5 text-[17px] leading-snug font-semibold text-fd-foreground transition-colors group-hover:text-fd-primary">
              {item.heading}
            </h3>
            <p className="mt-2 font-mono text-xs text-fd-muted-foreground tabular-nums">{item.metrics}</p>
            <p className="mt-3 flex-1 text-sm leading-relaxed text-fd-muted-foreground">{item.highlight}</p>
            <p className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-fd-primary">
              <span>{readFullLabel}</span>
              <ArrowRight aria-hidden className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" />
            </p>
          </div>
        </Link>
      ))}
    </div>
  );
}
