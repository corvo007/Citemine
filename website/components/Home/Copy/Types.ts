export type DemoSourceId = "schade" | "apprato" | "pike";

/** A stretch of the demo answer: connective text, or a claim with the source it cites. */
export type AnswerPart = string | { claim: string; cite: DemoSourceId };

export interface StepCopy {
  title: string[];
  body: string[];
  windowLabel?: string;
}

export interface ReportCopy {
  field: string;
  date: string;
  shortTitle: string;
  title: string[];
  stats: { value: string; unit?: string; label: string }[];
  composition: string;
  point: string;
  /** The bold run-in heading the excerpt opens with in the report, when it has one. */
  excerptLead?: string;
  excerpt: string;
  limit?: string;
  shot: "deep-research" | "deep-research-materials";
  shotAlt: string;
}

export interface ParsingProofRow {
  figure: string;
  figureSup?: string;
  before?: string;
  label: string;
  body: string;
}

export interface RecordCopy {
  source: string;
  number: string;
  name: string;
  fields: { label: string; value: string }[];
}

/**
 * The landing page's words. Body text may carry `[^n]` markers that cite `references[n - 1]`, and
 * `[label](https://…)` links.
 *
 * A `title` (or `…Title`) is a heading set in the display face, given as the phrases a line may break
 * between: Chinese has no word spaces, so a heading would otherwise break inside a word. The Chinese
 * display font holds only the characters these strings use: after editing one in `Zh.ts`, run `yarn fonts`.
 */
export interface HomeCopy {
  meta: { title: string; description: string };
  nav: {
    workflow: string;
    reports: string;
    tools: string;
    faq: string;
    docs: string;
    download: string;
    switchLang: string;
    menu: string;
    closeMenu: string;
  };
  download: { label: string; platforms: string };
  hero: { title: string[]; deck: string; secondary: string; setupLink: string; note: string };
  demo: {
    hint: string;
    question: string;
    stats: string[];
    answer: AnswerPart[];
    more: string;
    passage: string;
    /** `{page}` is the page number. */
    page: string;
    /** Spoken name of a citation button; `{rank}` and `{name}` are filled in. */
    citeLabel: string;
    provenance: string;
  };
  why: {
    title: string[];
    body: string;
    paper: string;
    abstractLabel: string;
    abstractNote: string;
    passageLabel: string;
    passageNote: string;
    stat: string;
    parsing: {
      eyebrow: string;
      rows: ParsingProofRow[];
      note: string;
    };
  };
  how: {
    title: string[];
    intro: string;
    scrollHint: string;
    ask: StepCopy & { shotAlt: string };
    evidence: StepCopy & { shotAlt: string };
    records: StepCopy & { note: string; items: RecordCopy[] };
    research: StepCopy & { reportAlt: string; timelineAlt: string; reportTab: string; timelineTab: string };
    followUp: StepCopy & { shotAlt: string };
    controls: { title: string[]; body: string };
  };
  reports: { title: string[]; intro: string; scrollHint: string; zoomShot: string; items: ReportCopy[]; cost: string };
  tools: {
    title: string[];
    items: { name: string; body: string }[];
    sourcesTitle: string[];
    listSeparator: string;
    groups: { name: string; sources: string[] }[];
  };
  faq: {
    title: string[];
    compare: {
      question: string;
      feature: string;
      columns: string[];
      rows: { feature: string; has: boolean[] }[];
      yes: string;
      no: string;
      note: string;
    };
    items: { question: string; answer: string[]; list?: string[]; after?: string }[];
  };
  start: {
    title: string[];
    intro: string;
    columns: { os: string; installer: string; requires: string };
    platforms: { os: string; installer: string; requires: string }[];
    steps: StepCopy[];
    blocked: { question: string; intro: string; items: string[] };
    firstLaunch: string;
    other: string;
    otherLink: string;
    otherHref: string;
  };
  sources: { title: string[]; note: string };
  footer: { license: string; docs: string; source: string };
}
