"use client";

import { ArrowRight, Check, ChevronDown, Copy } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { HomeCopy } from "./Copy/Types";
import { DownloadButton } from "./DownloadButton";

/** S5: Workflow integrations + 3 zero-duplication FAQs + dual-track install (Desktop + CLI/MCP). */
export function ClosingSection({
  lang,
  copy,
  downloadLabel,
}: {
  lang: string;
  copy: HomeCopy["closing"];
  downloadLabel: string;
}) {
  const [copied, setCopied] = useState(false);

  const onCopy = () => {
    void navigator.clipboard.writeText(copy.cliCommand).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <section className="border-t border-fd-border/75 bg-fd-background px-5 py-20 md:px-8 md:py-24">
      <div className="mx-auto w-full max-w-[1120px]">
        {/* 3 real integrations users actually configure */}
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            <h2 className="font-display text-[clamp(1.6rem,3vw,2.2rem)] font-semibold tracking-tight">
              {copy.integrationsTitle}
            </h2>
            <Link
              href={`/${lang}/docs`}
              className="inline-flex items-center gap-1 text-sm font-medium text-fd-primary hover:underline"
            >
              <span>{copy.docsLinkLabel}</span>
              <ArrowRight aria-hidden className="size-3.5" />
            </Link>
          </div>

          <div className="mt-8 grid gap-8 md:grid-cols-3">
            {copy.integrations.map((item) => (
              <div key={item.heading} className="border-t border-fd-border pt-4">
                <h3 className="text-[15px] font-semibold text-fd-foreground">{item.heading}</h3>
                <p className="mt-2 text-sm leading-relaxed text-fd-muted-foreground">{item.detail}</p>
              </div>
            ))}
          </div>
        </div>

        {/* 3 practical FAQs */}
        <div className="mt-16 grid gap-8 border-t border-fd-border pt-14 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <h2 className="font-display text-2xl font-semibold tracking-tight">{copy.faqTitle}</h2>
          </div>

          <div className="divide-y divide-fd-border border-y border-fd-border lg:col-span-8">
            {copy.faqs.map((item) => (
              <details key={item.q} className="group py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-medium text-fd-foreground [&::-webkit-details-marker]:hidden">
                  <span>{item.q}</span>
                  <ChevronDown
                    aria-hidden
                    className="size-4 shrink-0 text-fd-muted-foreground transition-transform duration-200 group-open:rotate-180"
                  />
                </summary>
                <p className="mt-2.5 max-w-[66ch] text-sm leading-relaxed text-fd-muted-foreground">
                  {item.a}
                  {item.link != null && (
                    <a
                      href={item.link.href}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-fd-primary underline-offset-4 hover:underline"
                    >
                      {item.link.label}
                    </a>
                  )}
                  {item.aAfter ?? ""}
                </p>
              </details>
            ))}
          </div>
        </div>

        {/* Dual-track install */}
        <div id="start" className="mt-16 border-t border-fd-border pt-14">
          <h2 className="font-display text-[clamp(1.6rem,3vw,2.2rem)] font-semibold tracking-tight">
            {copy.installTitle}
          </h2>

          <div className="mt-8 grid gap-6 lg:grid-cols-12">
            <div className="flex flex-col justify-between rounded-xl border border-fd-border bg-fd-card p-6 md:p-7 lg:col-span-7">
              <div>
                <h3 className="text-base font-semibold text-fd-foreground">{copy.desktopHeading}</h3>
                <p className="mt-2 text-sm leading-relaxed text-fd-muted-foreground">{copy.desktopPlatforms}</p>
                <ol className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-fd-muted-foreground">
                  {copy.steps.map((step, idx) => (
                    <li key={step} className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-fd-primary">0{idx + 1}</span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </div>
              <div className="mt-6 flex flex-wrap items-center gap-5">
                <DownloadButton label={downloadLabel} />
                <Link
                  href={`/${lang}/docs/getting-started`}
                  className="inline-flex items-center gap-1 text-sm font-medium text-fd-muted-foreground hover:text-fd-foreground"
                >
                  <span>{copy.docsInstallLabel}</span>
                  <ArrowRight aria-hidden className="size-3.5" />
                </Link>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-fd-border bg-fd-muted/45 p-6 md:p-7 lg:col-span-5">
              <div>
                <h3 className="text-base font-semibold text-fd-foreground">{copy.cliHeading}</h3>
                <p className="mt-2 text-sm leading-relaxed text-fd-muted-foreground">{copy.cliHint}</p>
              </div>

              <div className="mt-6 flex items-center justify-between gap-3 rounded-lg border border-fd-border bg-fd-card px-3.5 py-2.5 font-mono text-xs text-fd-foreground">
                <code className="overflow-x-auto whitespace-nowrap">{copy.cliCommand}</code>
                <button
                  type="button"
                  onClick={onCopy}
                  aria-label={copied ? copy.copiedLabel : copy.copyLabel}
                  className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-fd-muted-foreground transition-colors hover:bg-fd-muted hover:text-fd-foreground"
                >
                  {copied ? <Check aria-hidden className="size-3.5 text-fd-primary" /> : <Copy aria-hidden className="size-3.5" />}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
