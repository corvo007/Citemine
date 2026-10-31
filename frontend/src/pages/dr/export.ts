import { buildReportDocument, followUpParts, headedBy, type ExportDocument } from "@/features/export/document";
import { exportFileName, formatDay } from "@/features/export/download";
import type { DrTimelineEvent } from "@/stores/drStore";
import type { EvidenceEvent } from "@/stores/queryStore";
import type { FollowUpTurn } from "@/pages/followup/turn";
import { readReportReferences } from "@/lib/references";
import { readWritingFacts } from "./shared";

/**
 * What "Export Word" writes for a report: the run's title over its question, the report, its
 * finished follow-ups, then the report's reference list with the follow-ups' passages added.
 */
export function buildReportExport(input: {
  question: string;
  title: string | null;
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
    reportReferences: readReportReferences(readWritingFacts(input.timeline)),
    evidence: input.followUpEvidence,
  });
  const headed = headedBy(doc, input, `CiteMine Deep Research · ${formatDay(now)}`);
  return { doc: headed, fileName: exportFileName(headed.title ?? input.question, "docx", now) };
}
