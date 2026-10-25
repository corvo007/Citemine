import type { ReportReference } from "@/components/Markdown";
import { paperChipLabel } from "@/lib/paperLabel";
import { asRecord } from "./shared";

function firstString(value: unknown): string | null {
  return Array.isArray(value) && typeof value[0] === "string" && value[0].length > 0 ? value[0] : null;
}

/**
 * The report's numbered reference list, from the frozen `dr_writing_facts` references, keyed by
 * number so a `[n]` in the prose can show its source's name and jump to its entry.
 */
export function readReportReferences(value: unknown): Map<number, ReportReference> {
  const references = new Map<number, ReportReference>();
  if (!Array.isArray(value)) return references;
  for (const item of value) {
    const ref = asRecord(item);
    if (typeof ref.refNum !== "number") continue;
    const fallback = `#${ref.refNum}`;
    let label = fallback;
    let title = "";
    if (ref.kind === "paper") {
      const authors = Array.isArray(ref.authors) ? ref.authors.filter((a): a is string => typeof a === "string") : [];
      label = paperChipLabel(authors, typeof ref.year === "number" && ref.year > 0 ? ref.year : null, fallback);
      title = typeof ref.paperTitle === "string" ? ref.paperTitle : "";
    } else if (ref.kind === "clinical_trial") {
      label = typeof ref.nctId === "string" ? ref.nctId : fallback;
      title = typeof ref.title === "string" ? ref.title : "";
    } else if (ref.kind === "fda_label") {
      label = firstString(ref.brandNames) ?? firstString(ref.genericNames) ?? fallback;
      title = "FDA label";
    } else if (ref.kind === "fda_safety") {
      label = typeof ref.drugName === "string" ? ref.drugName : fallback;
      title = "FDA FAERS";
    } else if (ref.kind === "database_record") {
      const snapshot = asRecord(ref.snapshot);
      label = typeof snapshot.source === "string" ? snapshot.source : fallback;
      title = typeof snapshot.title === "string" ? snapshot.title : "";
    }
    references.set(ref.refNum, { refNum: ref.refNum, label, title });
  }
  return references;
}
