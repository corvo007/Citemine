import { splitAnswerCitations } from "@/Features/Search/Citations";
import { paperChipLabel } from "@/Lib/PaperLabel";

/** What a copy or an export needs to know about a cited source. */
export interface ExportSource {
  title: string | null;
  authors: string[] | null;
  year: number | null;
  journal: string | null;
  doi: string | null;
  /** A record's link when there is no DOI (a trial, a drug label). */
  url?: string | null;
  /** The library paper behind it, for reference-manager export. */
  paperId?: string | null;
  /** A frozen reference's kind ("paper", "clinical_trial", "fda_label", …), as a report stores it. */
  kind?: string;
  /** A record's name (an NCT id, a drug, a database), which leads its entry in place of authors. */
  label?: string;
  /** When a record was read; a record can change after it. */
  accessDate?: string | null;
}

export interface ExportReference extends ExportSource {
  number: number;
}

/** A passage a quick-search answer or a follow-up cites, as the page holds it. */
export interface ExportablePassage {
  /** Follow-up passages say so; the run's own evidence has no kind. */
  kind?: "passage";
  contextId: string;
  rank: number;
  paperId?: string | null;
  docTitle?: string | null;
  docAuthors?: string[] | null;
  docYear?: number | null;
  docJournal?: string | null;
  docDoi?: string | null;
  externalUrl?: string | null;
}

/** A trial, label, FAERS summary or database record a follow-up cites, as a frozen reference. */
export interface ExportableRecord {
  kind: "record";
  contextId: string;
  rank: number;
  reference: ExportSource;
}

export type ExportableEvidence = ExportablePassage | ExportableRecord;

export interface ExportSection {
  /** A follow-up's question; null for the answer or the report itself. */
  heading: string | null;
  quote: string | null;
  /** Markdown whose citations are already numbered [n]. */
  markdown: string;
}

/** One answer, report or thread, ready to be written as Markdown, HTML or Word. */
export interface ExportDocument {
  title: string | null;
  meta: string | null;
  /** The whole question, quoted under the title unless the title is the question itself. */
  question: string | null;
  sections: ExportSection[];
  /** A report's own reference list, kept as written; generated entries follow it. */
  referencesPreamble: string | null;
  references: ExportReference[];
}

export interface ExportPart {
  heading: string | null;
  quote: string | null;
  text: string;
}

/**
 * The follow-ups an export carries, each under its question: the finished ones, as a cancelled or
 * failed turn's partial answer is not something to hand on.
 */
export function followUpParts(
  turns: readonly { question: string; quote: string | null; answer: string; status: string }[],
  heading: (question: string) => string,
): ExportPart[] {
  return turns
    .filter((turn) => turn.status === "done" && turn.answer.trim().length > 0)
    .map((turn) => ({ heading: heading(turn.question), quote: turn.quote, text: turn.answer }));
}

function sourceFromEvidence(item: ExportableEvidence): ExportSource {
  if (item.kind === "record") return item.reference;
  return {
    title: item.docTitle ?? null,
    authors: item.docAuthors ?? null,
    year: item.docYear ?? null,
    journal: item.docJournal ?? null,
    doi: item.docDoi ?? null,
    url: item.externalUrl ?? null,
    paperId: item.paperId ?? null,
  };
}

/** What makes two cited items one reference: a paper however many of its passages, a record by its id. */
function sourceKey(item: ExportableEvidence): string {
  if (item.kind === "record") return item.contextId;
  return item.paperId ?? item.docDoi ?? item.contextId;
}

const MAX_TITLE = 80;

/**
 * What a run is called when it has no generated title (one from before titles, or naming failed): a
 * question that reads as a title is the title; a long one (a Deep Research brief) gives its first sentence.
 */
export function titleFromQuestion(question: string): string {
  const asked = question.trim();
  if (asked.length <= MAX_TITLE && !asked.includes("\n")) return asked;
  const sentence = /^[^\n]*?[。？！?!]/u.exec(asked)?.[0] ?? asked.split("\n")[0] ?? asked;
  const chars = [...sentence.replace(/[。.]$/u, "")];
  return chars.length > MAX_TITLE ? `${chars.slice(0, MAX_TITLE - 1).join("")}…` : chars.join("");
}

/**
 * Put a run's name at the head of its document: its generated title, or one taken from the
 * question. The whole question is quoted under it unless the title is the question itself.
 */
export function headedBy(
  doc: ExportDocument,
  run: { question: string; title: string | null },
  meta: string,
): ExportDocument {
  const asked = run.question.trim();
  const title = run.title ?? titleFromQuestion(asked);
  return { ...doc, title, meta, question: title === asked ? null : asked };
}

/**
 * Quick search: one numbering across the answer and its follow-ups, by paper in order of first
 * citation, so the text reads like a manuscript: two passages of one paper are one reference, and
 * "[2][2]" collapses to "[2]". Citations whose evidence is unknown are dropped.
 */
export function buildCitedDocument(input: { parts: ExportPart[]; evidence: readonly ExportableEvidence[] }): ExportDocument {
  const byId = new Map(input.evidence.map((item) => [item.contextId, item]));
  const byRank = new Map(input.evidence.map((item) => [item.rank, item]));
  const numberOf = new Map<string, number>();
  const references: ExportReference[] = [];
  const sections = input.parts.map((part) => {
    let previous: number | null = null;
    const markdown = splitAnswerCitations(part.text)
      .map((piece) => {
        if (piece.type === "text") {
          if (piece.text.trim().length > 0) previous = null;
          return piece.text;
        }
        const item = piece.rank != null ? byRank.get(piece.rank) : byId.get(piece.contextId);
        if (item == null) return "";
        const key = sourceKey(item);
        let number = numberOf.get(key);
        if (number == null) {
          number = references.length + 1;
          numberOf.set(key, number);
          references.push({ ...sourceFromEvidence(item), number });
        }
        if (number === previous) return "";
        previous = number;
        return `[${number}]`;
      })
      .join("")
      .trim();
    return { heading: part.heading, quote: part.quote, markdown };
  });
  return { title: null, meta: null, question: null, sections, referencesPreamble: null, references };
}

const REFERENCES_TITLE = "参考文献|References";
const REFERENCES_HEADING = new RegExp(`^#{1,3}\\s*(${REFERENCES_TITLE})\\s*$`, "imu");

/** The heading a report's reference list sits under. */
export function isReferencesHeading(text: string): boolean {
  return new RegExp(`^(${REFERENCES_TITLE})$`, "iu").test(text.trim());
}

/** Older reports included JCR quartiles after italic journal names in their numbered bibliography. */
export function withoutReferenceQuartiles(report: string): string {
  const heading = REFERENCES_HEADING.exec(report);
  if (heading == null) return report;
  const start = heading.index + heading[0].length;
  return (
    report.slice(0, start) +
    report.slice(start).replace(/^(\[\d+\][^\r\n]*\*)[ \t]+\(Q[1-4]\)(?=,[ \t]+(?:\d{4}\.|n\.d\.))/gmu, "$1")
  );
}

/** The papers among cited sources, once each; the rest (trials, labels, records) are counted as skipped. */
export function citedPapers(sources: readonly { paperId?: string | null }[]): { paperIds: string[]; skipped: number } {
  const paperIds = [...new Set(sources.flatMap((source) => (source.paperId != null ? [source.paperId] : [])))];
  return { paperIds, skipped: sources.filter((source) => source.paperId == null).length };
}

/**
 * Deep Research: the report keeps its [n] and its own reference list. A follow-up cites those [n]
 * and passages under the number the page shows them with (after the report's last reference). A
 * passage from a paper that already has a number takes that number instead, so a paper is listed
 * once. With the report included, its list moves after the follow-ups and the follow-ups' passages
 * are added to it; a follow-up copied alone lists the report entries it cites.
 */
export function buildReportDocument(input: {
  report: string | null;
  parts: ExportPart[];
  reportReferences: ReadonlyMap<number, ExportSource>;
  evidence: readonly ExportableEvidence[];
}): ExportDocument {
  const byId = new Map(input.evidence.map((item) => [item.contextId, item]));
  const byRank = new Map(input.evidence.map((item) => [item.rank, item]));
  const cited = new Map<number, ExportReference>();
  const citeReportEntry = (number: number) => {
    const source = input.reportReferences.get(number);
    if (input.report == null && source != null) cited.set(number, { ...source, number });
  };
  const numberOfPaper = new Map<string, number>();
  for (const [number, source] of [...input.reportReferences].sort(([a], [b]) => a - b)) {
    const key = source.paperId ?? source.doi;
    if (key != null && !numberOfPaper.has(key)) numberOfPaper.set(key, number);
  }
  const followUps = input.parts.map((part) => {
    let previous: number | null = null;
    const markdown = splitAnswerCitations(part.text)
      .map((piece) => {
        if (piece.type === "text") {
          for (const match of piece.text.matchAll(/\[(\d+)\]/gu)) citeReportEntry(Number(match[1]));
          if (piece.text.trim().length > 0) previous = null;
          return piece.text;
        }
        const item = piece.rank != null ? byRank.get(piece.rank) : byId.get(piece.contextId);
        if (item == null) return "";
        const key = sourceKey(item);
        let number = numberOfPaper.get(key);
        if (number == null) {
          number = item.rank;
          numberOfPaper.set(key, number);
        }
        if (input.reportReferences.has(number)) citeReportEntry(number);
        else cited.set(number, { ...sourceFromEvidence(item), number });
        if (number === previous) return "";
        previous = number;
        return `[${number}]`;
      })
      .join("")
      .trim();
    return { heading: part.heading, quote: part.quote, markdown };
  });
  const references = [...cited.values()].sort((a, b) => a.number - b.number);
  if (input.report == null) {
    return { title: null, meta: null, question: null, sections: followUps, referencesPreamble: null, references };
  }
  const report = withoutReferenceQuartiles(input.report);
  const heading = REFERENCES_HEADING.exec(report);
  const body = heading == null ? report : report.slice(0, heading.index);
  const list = heading == null ? null : report.slice(heading.index + heading[0].length).trim();
  return {
    title: null,
    meta: null,
    question: null,
    sections: [{ heading: null, quote: null, markdown: body.trim() }, ...followUps],
    referencesPreamble: list != null && list.length > 0 ? list : null,
    references,
  };
}

/**
 * "Molica, S, Rossi, A. (2025). Title. Journal. https://doi.org/…" — authors capped at three. A record
 * has no authors: "NCT05822830. Title. Accessed 2026-10-31. https://…", its name leading unless the
 * title already starts with it.
 */
export function formatReference(source: ExportSource, escape: (text: string) => string = (text) => text): string {
  const names = source.authors ?? [];
  const authors = names.slice(0, 3).join(", ");
  const etAl = names.length > 3 ? " et al." : "";
  const link = source.doi != null ? `https://doi.org/${source.doi}` : (source.url ?? null);
  const recordName = source.kind != null && source.kind !== "paper" ? source.label : undefined;
  const lead =
    authors.length > 0
      ? `${authors}${etAl}`
      : recordName == null
        ? paperChipLabel(names, source.year, "Unknown")
        : source.title?.startsWith(recordName) === true
          ? null
          : recordName;
  const parts = [
    lead != null ? escape(lead) : null,
    source.year != null ? `(${source.year})` : null,
    source.title != null ? escape(source.title) : null,
    source.journal != null ? escape(source.journal) : null,
    source.accessDate != null ? `Accessed ${source.accessDate}` : null,
    link,
  ];
  // A part that already ends a sentence ("et al.", a title ending in ".") takes no second period.
  return parts
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .reduce((text, part) => (text === "" ? part : `${text}${/[.?!。？！]$/u.test(text) ? " " : ". "}${part}`), "");
}
