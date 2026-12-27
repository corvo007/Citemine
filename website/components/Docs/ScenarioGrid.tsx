import { ImageZoom } from "fumadocs-ui/components/image-zoom";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

export function ScenarioGrid({ children }: { children: ReactNode }) {
  return <div className="not-prose my-6 grid grid-cols-1 gap-4 md:grid-cols-2">{children}</div>;
}

export function ScenarioCard({
  index,
  title,
  description,
  image,
  alt,
  links,
}: {
  index: string;
  title: string;
  description: string;
  image: string;
  alt: string;
  links: Array<{ label: string; href: string }>;
}) {
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-fd-border bg-fd-card transition-colors hover:border-fd-foreground/20">
      <div className="border-b border-fd-border bg-fd-muted/40">
        <ImageZoom
          src={image}
          alt={alt}
          width={1600}
          height={1000}
          className="m-0 block aspect-16/10 w-full object-cover object-top"
          loading="lazy"
        />
      </div>
      <div className="flex flex-1 flex-col p-4">
        <div className="mb-1.5 flex items-baseline gap-2">
          <span className="font-mono text-[11px] font-semibold text-fd-primary">{index}</span>
          <h3 className="m-0 text-[15px] font-semibold leading-snug text-fd-foreground">{title}</h3>
        </div>
        <p className="m-0 flex-1 text-[13px] leading-relaxed text-fd-muted-foreground">{description}</p>
        {links.length > 0 ? (
          <div className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-fd-border/70 pt-3">
            {links.map((item) => (
              <Link
                key={`${item.href}-${item.label}`}
                href={item.href}
                className="inline-flex items-center gap-1 text-xs font-medium text-fd-primary transition-opacity hover:opacity-80"
              >
                {item.label}
                <ArrowRight aria-hidden className="size-3" />
              </Link>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
