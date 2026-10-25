import { buildReportDocument, followUpParts, headedBy, type ExportDocument } from "@/features/export/document";
import { exportFileName, formatDay } from "@/features/export/download";
import type { DrTimelineEvent } from "@/stores/drStore";
import type { EvidenceEvent } from "@/stores/queryStore";
import type { FollowUpTurn } from "@/pages/followup/turn";
import { readReportReferences, readWritingFacts } from "./report-references";

/**
 * What "Export Word" writes for a report: the question as its title, the report, its finished
 * follow-ups, then the report's reference list with the follow-ups' passages added.
 */
export function buildReportExport(input: {
  question: string;
  report: string;
  timeline: readonly DrTimelineEvent[];
  followUps: readonly FollowUpTurn[];
  followUpEvidence: readonly EvidenceEvent[];
  followUpHeading: (question: string) => string;
}): { doc: ExportDocument; fileName: string } {
  const now = new Date();
  const doc = buildReportDocument({
    report: input.report,
    parts: followUpParts(input.followUps, input.followUpHeading),
    reportReferences: readReportReferences(readWritingFacts(input.timeline)?.references),
    evidence: input.followUpEvidence,
  });
  return {
    doc: headedBy(doc, input.question, `CiteMine Deep Research · ${formatDay(now)}`),
    fileName: exportFileName(input.question, "docx", now),
  };
}
