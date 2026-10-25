import type { ReportReference } from "@/components/Markdown";
import { paperChipLabel } from "@/lib/paperLabel";
import { asRecord } from "@/lib/records";
import type { DrTimelineEvent } from "@/stores/drStore";

/** One frozen reference of the report, with what the side panel shows for it. */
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
  /** The cited passage for a paper; empty for records. */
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

/** The frozen facts the writer worked from: the run's last `dr_writing_facts` event. */
export function readWritingFacts(timeline: readonly DrTimelineEvent[]): Record<string, unknown> | undefined {
  return timeline.findLast((event) => event.type === "dr_writing_facts")?.data;
}

/**
 * The report's numbered reference list, from the frozen `dr_writing_facts` references, keyed by
 * number so a `[n]` in the prose and an entry in the list both open the same source.
 */
export function readReportReferences(value: unknown): Map<number, ReportReferenceDetail> {
  const references = new Map<number, ReportReferenceDetail>();
  if (!Array.isArray(value)) return references;
  for (const item of value) {
    const ref = asRecord(item);
    if (typeof ref.refNum !== "number" || typeof ref.kind !== "string") continue;
    const fallback = `#${ref.refNum}`;
    const snapshot = asRecord(ref.snapshot);
    const authors = Array.isArray(ref.authors) ? ref.authors.filter((a): a is string => typeof a === "string") : [];
    const year = typeof ref.year === "number" && ref.year > 0 ? ref.year : null;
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
      content: text(ref.content) ?? "",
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
    } else if (ref.kind === "database_record") detail.label = text(snapshot.source) ?? fallback;
    references.set(ref.refNum, detail);
  }
  return references;
}
