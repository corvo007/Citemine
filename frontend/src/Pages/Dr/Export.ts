import { buildReportDocument, followUpParts, headedBy, type ExportDocument } from "@/Features/Export/Document";
import { exportFileName, formatDay } from "@/Features/Export/Download";
import type { DrTimelineEvent } from "@/Stores/DrStore";
import type { CitedEvidence } from "@/Lib/References";
import type { FollowUpTurn } from "@/Pages/FollowUp/Turn";
import { readReportReferences } from "@/Lib/References";
import { readWritingFacts } from "./WritingFacts";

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
  followUpEvidence: readonly CitedEvidence[];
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
