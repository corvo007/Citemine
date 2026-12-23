import { buildCitedDocument, followUpParts, headedBy, type ExportDocument } from "@/Features/Export/Document";
import { exportFileName, formatDay } from "@/Features/Export/Download";
import type { CitedEvidence } from "@/Lib/References";
import type { FollowUpTurn } from "@/Pages/FollowUp/Turn";

const clip = (text: string, length: number): string =>
  [...text].length > length ? `${[...text].slice(0, length - 1).join("")}…` : text;

/**
 * What a quick search exports: the answer and its finished follow-ups with one reference list for
 * both, headed by the run's title. Word writes all of it; the reference menu takes its papers.
 */
export function buildSearchExport(input: {
  question: string;
  title: string | null;
  modeLabel: string;
  scopeLabel: string;
  answer: string;
  followUps: readonly FollowUpTurn[];
  evidence: readonly CitedEvidence[];
  followUpHeading: (question: string) => string;
}): { doc: ExportDocument; fileName: string } {
  const now = new Date();
  const doc = buildCitedDocument({
    parts: [
      { heading: null, quote: null, text: input.answer },
      ...followUpParts(input.followUps, input.followUpHeading),
    ],
    evidence: input.evidence,
  });
  // A scope is a library name, which can be a whole research brief.
  const meta = `CiteMine · ${formatDay(now)} · ${input.modeLabel} · ${clip(input.scopeLabel, 30)}`;
  const headed = headedBy(doc, input, meta);
  return { doc: headed, fileName: exportFileName(headed.title ?? input.question, "docx", now) };
}
