import type { NoteSources } from "@/Components/Markdown";
import type { SourceView } from "@/Components/SourceInspector";
import { paperChipLabel } from "@/Lib/PaperLabel";
import { asRecord } from "@/Lib/Records";
import { splitContextPrefix } from "../../../../src/Lib/Evidence/ContextPrefix";
import type { ReportReferenceDetail } from "@/Lib/References";

/**
 * A source a DR run's notes name by id: a passage (`ctx-…`), a database record or trial, or a whole
 * paper (its paperId). The notes cite passages the report never cited, so not every one has a number.
 */
export interface NoteSource {
  /** The report's number for the source (for a passage, its paper's); null when the report does not cite it. */
  refNum: number | null;
  /** "Doi 2008", an NCT id: what an unnumbered chip shows. */
  label: string;
  /** The full source title, used by the chip's tooltip and drawer; falls back to the label. */
  title: string;
  /** What the side panel shows: the report's reference entry, or the passage (or paper) itself. */
  view: { kind: "reference"; reference: ReportReferenceDetail } | { kind: "source"; source: SourceView };
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Every source the run's notes can name, by id, from the frozen `dr_writing_facts`: the report's
 * references, and every paper passage the run read (cited or not), each passage also under its paperId.
 */
export function readNoteSources(
  facts: Record<string, unknown> | undefined,
  references: ReadonlyMap<number, ReportReferenceDetail>,
): Map<string, NoteSource> {
  const sources = new Map<string, NoteSource>();
  const referenceOfPaper = new Map<string, ReportReferenceDetail>();
  for (const reference of references.values()) {
    const canonicalId = text(asRecord(reference.raw).canonicalId);
    const title = reference.title.length > 0 ? reference.title : reference.label;
    const cited: NoteSource = {
      refNum: reference.refNum,
      label: reference.label,
      title,
      view: { kind: "reference", reference },
    };
    if (canonicalId != null) sources.set(canonicalId, cited);
    if (reference.kind !== "paper") continue;
    // A passage of a cited paper takes that paper's number, whichever passage the report quoted.
    for (const key of [reference.paperId, reference.doi?.toLowerCase() ?? null]) {
      if (key != null) referenceOfPaper.set(key, reference);
    }
    if (reference.paperId != null) sources.set(reference.paperId, cited);
  }

  for (const item of Array.isArray(facts?.evidenceChunks) ? facts.evidenceChunks : []) {
    const chunk = asRecord(item);
    const id = text(chunk.objectId);
    const paperId = text(chunk.paperId);
    if (id == null || paperId == null) continue;
    const doi = text(chunk.doi);
    const reference =
      referenceOfPaper.get(paperId) ?? (doi != null ? referenceOfPaper.get(doi.toLowerCase()) : undefined);
    const authors = Array.isArray(chunk.authors) ? chunk.authors.filter((a): a is string => typeof a === "string") : [];
    const year = typeof chunk.year === "number" && chunk.year > 0 ? chunk.year : null;
    const journal = text(chunk.journal);
    const paperTitle = text(chunk.paperTitle) ?? "";
    const { section, body } = splitContextPrefix(text(chunk.content) ?? "", paperTitle);
    const label = paperChipLabel(authors, year, journal ?? paperId);
    // The run's evidence keeps a passage's paper and text only; its page and file are on references.
    const source: SourceView = {
      id,
      number: reference?.refNum ?? null,
      byline: { authors, year, journal, quartile: text(chunk.quartile) },
      label: null,
      objectType: null,
      extractionIssue: null,
      pageNum: null,
      accessDate: null,
      fulltextSource: null,
      doi,
      pmid: null,
      pdfUrl: reference?.pdfUrl ?? null,
      url: null,
      section,
      passage: body,
      media: [],
      paperId,
    };
    const title = paperTitle.length > 0 ? paperTitle : label;
    if (!sources.has(id))
      sources.set(id, { refNum: reference?.refNum ?? null, label, title, view: { kind: "source", source } });
    // An uncited paper named by its id opens as the paper, without any one passage.
    if (!sources.has(paperId)) {
      const paper = { ...source, id: paperId, section: null, passage: "" };
      sources.set(paperId, { refNum: null, label, title, view: { kind: "source", source: paper } });
    }
  }
  return sources;
}

/** The chips a note renders from these sources; a click hands the source to `open`. */
export function noteChips(sources: ReadonlyMap<string, NoteSource>, open: (source: NoteSource) => void): NoteSources {
  return {
    resolve: (id) => sources.get(id),
    onOpen: (id) => {
      const source = sources.get(id);
      if (source != null) open(source);
    },
  };
}

const CODE_SPAN = /`([^`\n]+)`/gu;

/**
 * Agents write ids as code (`ctx-…`, `online-…`); a known one is rewritten to the bracketed form the
 * notes' chips are read from. Unknown code spans stay code.
 */
export function bracketKnownIds(markdown: string, sources: ReadonlyMap<string, NoteSource>): string {
  return markdown.replace(CODE_SPAN, (whole, id: string) => (sources.has(id) ? `[${id}]` : whole));
}
