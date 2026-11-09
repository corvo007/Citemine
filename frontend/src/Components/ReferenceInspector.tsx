import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { DatabaseRecordView, readRecordSections } from "@/Components/DatabaseRecordView";
import { SourceInspector, sourceFromEvidence, type SourceView } from "@/Components/SourceInspector";
import type { DrawerState } from "@/Layout";
import { isCitedRecord, type CitedEvidence, type ReportReferenceDetail } from "@/Lib/References";
import { FdaLabelCards, FdaSafetyCards, readFdaLabelReferences, readFdaSafetyReferences } from "./DomainReferenceCards";
import { TrialFacts, readTrialFacts } from "./TrialFacts";

/**
 * The drawer's title for a report reference, in the interface language for an FDA label
 * ("WEGOVY · FDA 说明书"); its stored title (English, as exports cite it) otherwise.
 */
export function referenceDrawerTitle(reference: ReportReferenceDetail, t: TFunction): string {
  if (reference.kind === "fda_label") return t("dr.fdaLabelTitle", { name: reference.label });
  return reference.title.length > 0 ? reference.title : reference.label;
}

/** Open what a citation chip or an evidence card points at beside the page: a passage, or a record a follow-up cited. */
export function useCitedDrawer(setDrawer: (drawer: DrawerState) => void): (item: CitedEvidence) => void {
  const { t } = useTranslation();
  return useCallback(
    (item: CitedEvidence) => {
      if (isCitedRecord(item)) {
        const { reference } = item;
        const title = referenceDrawerTitle(reference, t);
        setDrawer({ open: true, title, content: <ReferenceInspector reference={reference} /> });
        return;
      }
      const title = item.docTitle ?? t("search.untitled");
      setDrawer({ open: true, title, content: <SourceInspector source={sourceFromEvidence(item)} /> });
    },
    [setDrawer, t],
  );
}

/** A report reference, as the source panel shows it. */
function sourceFromReference(reference: ReportReferenceDetail): SourceView {
  const isPaper = reference.kind === "paper";
  return {
    id: `ref-${reference.refNum}`,
    number: reference.refNum,
    byline: isPaper
      ? { authors: reference.authors, year: reference.year, journal: reference.journal, quartile: reference.quartile }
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
    paperId: isPaper ? reference.paperId : null,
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
