import { DatabaseRecordView, readRecordSections } from "@/components/DatabaseRecordView";
import { SourceInspector, type SourceView } from "@/components/SourceInspector";
import type { ReportReferenceDetail } from "./report-references";
import { FdaLabelCards, FdaSafetyCards, readFdaLabelReferences, readFdaSafetyReferences } from "./reference-cards";
import { TrialFacts, readTrialFacts } from "./trial-details";

/** A report reference, as the source panel shows it. */
function sourceFromReference(reference: ReportReferenceDetail): SourceView {
  const isPaper = reference.kind === "paper";
  const quartile = reference.quartile?.match(/^Q([1-4])$/u)?.[1];
  return {
    id: `ref-${reference.refNum}`,
    number: reference.refNum,
    byline: isPaper
      ? {
          authors: reference.authors,
          year: reference.year,
          journal: reference.journal,
          quality: quartile != null ? Number(quartile) : null,
        }
      : null,
    label: isPaper ? null : reference.label,
    objectType: reference.chunkType,
    extractionIssue: null,
    pageNum: reference.pageNumber,
    accessDate: reference.accessDate,
    fulltextSource: reference.fulltextSource,
    doi: reference.doi,
    pmid: reference.pmid,
    pdfUrl: reference.pdfUrl,
    url: reference.url,
    section: reference.section,
    passage: reference.content,
    media: [],
  };
}

/** Drawer body for a report reference: the shared source view, plus a record's own facts. */
export function ReferenceInspector({ reference }: { reference: ReportReferenceDetail }) {
  const fdaLabels = reference.kind === "fda_label" ? readFdaLabelReferences([reference.raw]) : [];
  const fdaSafety = reference.kind === "fda_safety" ? readFdaSafetyReferences([reference.raw]) : [];
  const recordSections = reference.kind === "database_record" ? readRecordSections(reference.snapshot.sections) : [];
  return (
    <SourceInspector source={sourceFromReference(reference)}>
      {reference.kind === "clinical_trial" && (
        <div className="rounded-lg border border-line bg-surface p-4">
          <TrialFacts facts={readTrialFacts(reference.snapshot)} full />
        </div>
      )}
      {recordSections.length > 0 && (
        <div className="rounded-lg border border-line bg-surface p-4">
          <DatabaseRecordView sections={recordSections} />
        </div>
      )}
      {fdaLabels.length > 0 && <FdaLabelCards labels={fdaLabels} withHeading={false} />}
      {fdaSafety.length > 0 && <FdaSafetyCards snapshots={fdaSafety} withHeading={false} />}
    </SourceInspector>
  );
}
