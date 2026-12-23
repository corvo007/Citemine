import type { ReportSlug } from "@/components/Reports/Types";

export type DemoSourceId = "sattar" | "badve" | "holman";

export type AnswerSegment = string | { claim: string; cite: DemoSourceId };

export type StageTabId = "quick" | "dr" | "notes";

export interface InlineLink {
  label: string;
  href: string;
}

export interface HomeCopy {
  meta: {
    pageTitle: string;
    description: string;
  };
  nav: {
    docs: string;
    download: string;
    switchLang: string;
  };
  download: {
    label: string;
  };
  hero: {
    /** Display serif characters — collected by scripts/subset-display-font.mjs. */
    title: [string, string];
    deck: [string, string];
    docsLink: string;
    metaLine: string;
    tablistLabel: string;
    tabs: {
      id: StageTabId;
      label: string;
      caption: string;
      image: string;
      alt: string;
    }[];
  };
  whyBetter: {
    eyebrow: string;
    title: string;
    points: {
      heading: string;
      detail: string;
    }[];
  };
  proof: {
    eyebrow: string;
    title: string;
    deck: string;
    question: string;
    answer: AnswerSegment[];
    hint: string;
    moreActions: string;
    passageLabel: string;
    pageTemplate: string;
    citeAriaTemplate: string;
  };
  reports: {
    eyebrow: string;
    title: string;
    deck: string;
    readFullLabel: string;
    items: {
      slug: ReportSlug;
      field: string;
      heading: string;
      metrics: string;
      highlight: string;
      image: string;
      alt: string;
    }[];
  };
  closing: {
    integrationsTitle: string;
    integrations: {
      heading: string;
      detail: string;
    }[];
    docsLinkLabel: string;
    faqTitle: string;
    faqs: {
      q: string;
      a: string;
      link?: InlineLink;
      aAfter?: string;
    }[];
    installTitle: string;
    desktopHeading: string;
    desktopPlatforms: string;
    steps: string[];
    cliHeading: string;
    cliHint: string;
    cliCommand: string;
    copyLabel: string;
    copiedLabel: string;
    docsInstallLabel: string;
  };
  footer: {
    license: string;
    docs: string;
    source: string;
    attribution: string;
  };
}
