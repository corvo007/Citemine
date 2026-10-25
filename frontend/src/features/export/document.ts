import { splitAnswerCitations } from "@/features/search/citations";
import { paperChipLabel } from "@/lib/paperLabel";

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
}

export interface ExportReference extends ExportSource {
  number: number;
}

/** A passage a quick-search answer or a follow-up cites, as the page holds it. */
export interface ExportableEvidence {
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

function sourceFromEvidence(item: ExportableEvidence): ExportSource {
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

/**
 * Quick search: one numbering across the answer and its follow-ups, in order of first citation, so
 * the text reads like a manuscript. Citations whose evidence is unknown are dropped.
 */
export function buildCitedDocument(input: {
  title: string | null;
  meta: string | null;
  parts: ExportPart[];
  evidence: readonly ExportableEvidence[];
}): ExportDocument {
  const byId = new Map(input.evidence.map((item) => [item.contextId, item]));
  const byRank = new Map(input.evidence.map((item) => [item.rank, item]));
  const numberOf = new Map<string, number>();
  const references: ExportReference[] = [];
  const sections = input.parts.map((part) => ({
    heading: part.heading,
    quote: part.quote,
    markdown: splitAnswerCitations(part.text)
      .map((piece) => {
        if (piece.type === "text") return piece.text;
        const item = piece.rank != null ? byRank.get(piece.rank) : byId.get(piece.contextId);
        if (item == null) return "";
        let number = numberOf.get(item.contextId);
        if (number == null) {
          number = references.length + 1;
          numberOf.set(item.contextId, number);
          references.push({ ...sourceFromEvidence(item), number });
        }
        return `[${number}]`;
      })
      .join("")
      .trim(),
  }));
  return { title: input.title, meta: input.meta, sections, referencesPreamble: null, references };
}

const REFERENCES_HEADING = /^#{1,3}\s*(参考文献|References)\s*$/imu;

/**
 * Deep Research: the report keeps its [n] and its own reference list. A follow-up cites those [n]
 * and passages under the number the page shows them with (after the report's last reference), so
 * nothing is renumbered. With the report included, its list moves after the follow-ups and the
 * follow-ups' passages are added to it; a follow-up copied alone lists the report entries it cites.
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
  const followUps = input.parts.map((part) => ({
    heading: part.heading,
    quote: part.quote,
    markdown: splitAnswerCitations(part.text)
      .map((piece) => {
        if (piece.type === "text") {
          if (input.report == null) {
            for (const match of piece.text.matchAll(/\[(\d+)\]/gu)) {
              const number = Number(match[1]);
              const source = input.reportReferences.get(number);
              if (source != null) cited.set(number, { ...source, number });
            }
          }
          return piece.text;
        }
        const item = piece.rank != null ? byRank.get(piece.rank) : byId.get(piece.contextId);
        if (item == null) return "";
        cited.set(item.rank, { ...sourceFromEvidence(item), number: item.rank });
        return `[${item.rank}]`;
      })
      .join("")
      .trim(),
  }));
  const references = [...cited.values()].sort((a, b) => a.number - b.number);
  if (input.report == null) {
    return { title: null, meta: null, sections: followUps, referencesPreamble: null, references };
  }
  const heading = REFERENCES_HEADING.exec(input.report);
  const body = heading == null ? input.report : input.report.slice(0, heading.index);
  const list = heading == null ? null : input.report.slice(heading.index + heading[0].length).trim();
  return {
    title: null,
    meta: null,
    sections: [{ heading: null, quote: null, markdown: body.trim() }, ...followUps],
    referencesPreamble: list != null && list.length > 0 ? list : null,
    references,
  };
}

/** "Molica, S, Rossi, A. (2025). Title. Journal. https://doi.org/…" — authors capped at three. */
export function formatReference(source: ExportSource): string {
  const names = source.authors ?? [];
  const authors = names.slice(0, 3).join(", ");
  const etAl = names.length > 3 ? " et al." : "";
  const link = source.doi != null ? `https://doi.org/${source.doi}` : (source.url ?? null);
  const parts = [
    authors.length > 0 ? `${authors}${etAl}` : paperChipLabel(names, source.year, "Unknown"),
    source.year != null ? `(${source.year})` : null,
    source.title,
    source.journal,
    link,
  ];
  // A part that already ends a sentence ("et al.", a title ending in ".") takes no second period.
  return parts
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .reduce((text, part) => (text === "" ? part : `${text}${/[.?!。？！]$/u.test(text) ? " " : ". "}${part}`), "");
}
