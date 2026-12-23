import { Accordion, Accordions } from "fumadocs-ui/components/accordion";
import { ImageZoom } from "fumadocs-ui/components/image-zoom";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import defaultMdxComponents from "fumadocs-ui/mdx";
import { ArrowRight } from "lucide-react";
import type { MDXComponents } from "mdx/types";
import Link from "next/link";
import { PlatformDownload } from "@/components/Docs/PlatformDownload";
import { ScenarioCard, ScenarioGrid } from "@/components/Docs/ScenarioGrid";

function Screenshot({
  src,
  alt,
  caption,
  href,
  linkLabel,
}: {
  src: string;
  alt: string;
  caption?: string;
  href?: string;
  linkLabel?: string;
}) {
  return (
    <figure className="not-prose my-6">
      <div className="overflow-hidden rounded-xl border border-fd-border bg-fd-card shadow-sm">
        <ImageZoom
          src={src}
          alt={alt}
          width={1600}
          height={1000}
          className="block h-auto w-full"
          loading="lazy"
        />
      </div>
      {caption || (href && linkLabel) ? (
        <figcaption className="mt-2.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center text-xs text-fd-muted-foreground">
          {caption ? <span>{caption}</span> : null}
          {href && linkLabel ? (
            <Link
              href={href}
              className="inline-flex items-center gap-1 font-medium text-fd-primary transition-opacity hover:opacity-80"
            >
              {linkLabel}
              <ArrowRight aria-hidden className="size-3" />
            </Link>
          ) : null}
        </figcaption>
      ) : null}
    </figure>
  );
}

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    Accordion,
    Accordions,
    PlatformDownload,
    ScenarioCard,
    ScenarioGrid,
    Screenshot,
    Step,
    Steps,
    Tab,
    Tabs,
    ...components,
  } satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
