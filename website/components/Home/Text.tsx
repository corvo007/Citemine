import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/cn";

const TOKEN = /\[\^(\d+)\]|\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g;

/** Copy with its `[^n]` reference markers and `[label](https://…)` links rendered. */
export function Rich({ text }: { text: string }) {
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const [, ref, label, href] = match;
    nodes.push(
      ref != null ? (
        <sup key={match.index}>
          <a href={`#ref-${ref}`} className="px-0.5 font-medium text-fd-primary hover:underline">
            {ref}
          </a>
        </sup>
      ) : (
        <a key={match.index} href={href} className="text-fd-primary underline underline-offset-4">
          {label}
        </a>
      ),
    );
    last = match.index + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return <>{nodes}</>;
}

/**
 * A heading's phrases, each kept whole so a line breaks between phrases and never inside one. A phrase
 * with spaces may still wrap inside itself when it is wider than the line.
 */
export function Phrases({ parts }: { parts: string[] }) {
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>
          <span className="inline-block text-balance">{part}</span>
          {/\s$/.test(part) || index === parts.length - 1 ? null : <wbr />}
        </Fragment>
      ))}
    </>
  );
}

export function SectionTitle({ parts, id, className }: { parts: string[]; id?: string; className?: string }) {
  return (
    <h2
      id={id}
      className={cn(
        "font-display text-[1.75rem] leading-[1.25] font-semibold tracking-[-0.01em] md:text-[2.25rem]",
        className,
      )}
    >
      <Phrases parts={parts} />
    </h2>
  );
}

/** A full-width band of the page with the shared side margins. */
export function Band({
  id,
  labelledBy,
  className,
  children,
}: {
  id?: string;
  labelledBy?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={labelledBy} className={cn("px-5 py-20 md:px-8 md:py-28", className)}>
      <div className="mx-auto w-full max-w-[1120px]">{children}</div>
    </section>
  );
}
