import type { ReportReference } from "@/Components/Markdown";
import { paperChipLabel } from "@/Lib/PaperLabel";
import { asRecord } from "@/Lib/Records";
import type { EvidenceEvent } from "@/Stores/QueryStore";
import { splitContextPrefix } from "../../../src/Lib/Evidence/ContextPrefix";
import { DATABASE_SOURCE_NAMES, databaseSourceSchema } from "../../../src/Types/Database";

/** One frozen reference of a report or a follow-up record, with what the side panel shows for it. */
export interface ReportReferenceDetail extends ReportReference {
  kind: string;
  authors: string[];
  year: number | null;
  journal: string | null;
  quartile: string | null;
  doi: string | null;
  pmid: string | null;
  paperId: string | null;
  pageNumber: number | null;
  /** "text", "table", "figure_caption" or "abstract"; null on references frozen before 2026-10-26. */
  chunkType: string | null;
  fulltextSource: string | null;
  pdfUrl: string | null;
  /** The section the cited passage sits under. */
  section: string | null;
  /** The cited passage for a paper, without its stored "Title > Section: " header; empty for records. */
  content: string;
  /** Live record for trials, labels and database entries. */
  url: string | null;
  accessDate: string | null;
  /** The frozen record for trials, labels and database entries; {} for papers. */
  snapshot: Record<string, unknown>;
  /** The reference as the event carried it, for the readers the report cards already use. */
  raw: unknown;
}

function firstString(value: unknown): string | null {
  return Array.isArray(value) && typeof value[0] === "string" && value[0].length > 0 ? value[0] : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** The run's paper passages in full, by chunk id (a paper reference's `canonicalId`). */
function readEvidencePassages(value: unknown): Map<string, { content: string; paperTitle: string | null }> {
  const passages = new Map<string, { content: string; paperTitle: string | null }>();
  if (!Array.isArray(value)) return passages;
  for (const item of value) {
    const chunk = asRecord(item);
    const content = text(chunk.content);
    if (typeof chunk.objectId === "string" && content != null)
      passages.set(chunk.objectId, { content, paperTitle: text(chunk.paperTitle) });
  }
  return passages;
}

/**
 * The report's numbered reference list, from the frozen `dr_writing_facts` references, keyed by
 * number so a `[n]` in the prose and an entry in the list both open the same source.
 */
export function readReportReferences(facts: Record<string, unknown> | undefined): Map<number, ReportReferenceDetail> {
  const references = new Map<number, ReportReferenceDetail>();
  const value = facts?.references;
  if (!Array.isArray(value)) return references;
  // A reference keeps only the first 500 characters of its passage; the run's evidence keeps it whole.
  const passages = readEvidencePassages(facts?.evidenceChunks);
  for (const item of value) {
    const detail = readReportReference(item, passages);
    if (detail != null) references.set(detail.refNum, detail);
  }
  return references;
}

/** A database record a follow-up cited, under its number in the thread. */
export interface CitedRecord {
  kind: "record";
  contextId: string;
  rank: number;
  reference: ReportReferenceDetail;
}

/** What a page's citation chips resolve to: a passage, or a record a follow-up cited. */
export type CitedEvidence = EvidenceEvent | CitedRecord;

export function isCitedRecord(item: CitedEvidence): item is CitedRecord {
  return item.kind === "record";
}

/** A follow-up's record as the page shows it, read like a report reference; null when it cannot be read. */
export function citedRecord(record: { contextId: string; rank: number; reference: unknown }): CitedRecord | null {
  const reference = readReportReference(record.reference, new Map());
  return reference == null ? null : { kind: "record", contextId: record.contextId, rank: record.rank, reference };
}

/** One frozen reference (a report's, or a record a follow-up cited); null without a number and kind. */
function readReportReference(
  item: unknown,
  passages: ReadonlyMap<string, { content: string; paperTitle: string | null }>,
): ReportReferenceDetail | null {
  const ref = asRecord(item);
  if (typeof ref.refNum !== "number" || typeof ref.kind !== "string") return null;
  const fallback = `#${ref.refNum}`;
  const snapshot = asRecord(ref.snapshot);
  const authors = Array.isArray(ref.authors) ? ref.authors.filter((a): a is string => typeof a === "string") : [];
  const year = typeof ref.year === "number" && ref.year > 0 ? ref.year : null;
  const passage = typeof ref.canonicalId === "string" ? passages.get(ref.canonicalId) : undefined;
  // Readers see the passage itself, as quick-search evidence shows it; the section is its own field.
  const { section, body } = splitContextPrefix(
    passage?.content ?? text(ref.content) ?? "",
    passage?.paperTitle ?? text(ref.paperTitle),
  );
  const detail: ReportReferenceDetail = {
    refNum: ref.refNum,
    kind: ref.kind,
    label: fallback,
    title: text(ref.paperTitle) ?? text(ref.title) ?? text(snapshot.title) ?? "",
    authors,
    year,
    journal: text(ref.journal),
    quartile: text(ref.quartile),
    doi: text(ref.doi),
    pmid: text(ref.pmid),
    paperId: text(ref.paperId),
    pageNumber: typeof ref.pageNumber === "number" ? ref.pageNumber : null,
    chunkType: text(ref.chunkType),
    fulltextSource: text(ref.fulltextSource),
    pdfUrl: text(ref.pdfUrl),
    section,
    content: body,
    url: text(ref.url),
    accessDate: text(ref.accessDate),
    snapshot,
    raw: item,
  };
  // A paper without author metadata is named by its journal rather than a bare number.
  if (ref.kind === "paper") detail.label = paperChipLabel(authors, year, detail.journal ?? fallback);
  else if (ref.kind === "clinical_trial") detail.label = text(ref.nctId) ?? fallback;
  else if (ref.kind === "fda_label") {
    detail.label = firstString(ref.brandNames) ?? firstString(ref.genericNames) ?? fallback;
    detail.title = `${detail.label} · FDA label`;
  } else if (ref.kind === "fda_safety") {
    detail.label = text(ref.drugName) ?? fallback;
    detail.title = `${detail.label} · openFDA FAERS`;
  } else if (ref.kind === "database_record") {
    const source = databaseSourceSchema.safeParse(snapshot.source);
    detail.label = source.success ? DATABASE_SOURCE_NAMES[source.data] : (text(snapshot.source) ?? fallback);
  }
  return detail;
}
