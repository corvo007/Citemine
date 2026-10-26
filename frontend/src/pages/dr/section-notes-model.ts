import { asRecord } from "@/lib/records";
import type { DrTimelineEvent } from "@/stores/drStore";

/** How the revision ended a reviewer's finding. Advisory findings never reach the revision. */
export type IssueOutcome =
  | { kind: "advisory" }
  | { kind: "revised" | "accepted" | "deferred" | "rejected" | "unresolved"; rationale: string }
  | { kind: "unaddressed" };

export interface SectionReviewNote {
  id: string;
  problem: string;
  impact: string;
  paragraphAnchor: string | null;
  outcome: IssueOutcome;
}

/** Why a section of the report reads as it does: what it set out to do, its handoff, its review. */
export interface SectionNotes {
  title: string;
  direction: string | null;
  handoff: string | null;
  review: SectionReviewNote[];
  /** Required findings left out because the run recorded no revision outcomes (runs before 2026-10-27). */
  unrecordedRequired: number;
}

const IMPACT_ORDER: Record<string, number> = { critical: 0, major: 1, minor: 2 };

/** A heading as the outline, the reviewer and the report each write it: numbering and case aside. */
export function comparableTitle(title: string): string {
  return title
    .trim()
    .replace(/^\d+(?:\.\d+)*[.)]?\s*/u, "")
    .toLowerCase();
}

/** The body sections' notes, keyed by comparable title, from the run's writing and review events. */
export function buildSectionNotes(timeline: readonly DrTimelineEvent[]): Map<string, SectionNotes> {
  const outline = timeline.findLast((event) => event.type === "dr_writing_outline");
  const sections = Array.isArray(outline?.data.sections) ? outline.data.sections.map(asRecord) : [];
  const handoffs = new Map<number, string>();
  for (const event of timeline) {
    const data = event.data;
    if (event.type !== "dr_writing_section" || data.status !== "done" || data.final === true) continue;
    if (typeof data.sectionIndex === "number" && typeof data.handoff === "string" && data.handoff.trim().length > 0) {
      handoffs.set(data.sectionIndex, data.handoff.trim());
    }
  }
  const review = readReview(timeline);

  const notes = new Map<string, SectionNotes>();
  sections.forEach((section, index) => {
    const title = typeof section.title === "string" ? section.title : "";
    if (title.length === 0) return;
    const key = comparableTitle(title);
    const issues = review.issues.filter((issue) => issue.sectionKey === key);
    const shown = issues.flatMap((issue) => {
      const outcome = issueOutcome(issue, review.revision);
      return outcome == null ? [] : [{ ...issue.note, outcome }];
    });
    shown.sort(
      (a, b) => outcomeRank(a.outcome) - outcomeRank(b.outcome) || impactRank(a.impact) - impactRank(b.impact),
    );
    notes.set(key, {
      title,
      direction: typeof section.direction === "string" && section.direction.length > 0 ? section.direction : null,
      handoff: handoffs.get(index) ?? null,
      review: shown,
      unrecordedRequired: issues.length - shown.length,
    });
  });
  return notes;
}

interface ReviewIssue {
  sectionKey: string;
  required: boolean;
  note: Omit<SectionReviewNote, "outcome">;
}

interface RevisionRecord {
  dispositions: Map<string, { status: string; rationale: string; requiresEdit: boolean }>;
  deferred: Set<string>;
}

function readReview(timeline: readonly DrTimelineEvent[]): { issues: ReviewIssue[]; revision: RevisionRecord | null } {
  const feedback = timeline.findLast((event) => event.type === "dr_review_feedback");
  const issues = (Array.isArray(feedback?.data.issues) ? feedback.data.issues : []).flatMap((item): ReviewIssue[] => {
    const issue = asRecord(item);
    if (typeof issue.id !== "string" || typeof issue.section !== "string" || typeof issue.problem !== "string") {
      return [];
    }
    return [
      {
        sectionKey: comparableTitle(issue.section),
        required: issue.obligation === "required",
        note: {
          id: issue.id,
          problem: issue.problem,
          impact: typeof issue.impact === "string" ? issue.impact : "minor",
          paragraphAnchor: typeof issue.paragraphAnchor === "string" ? issue.paragraphAnchor : null,
        },
      },
    ];
  });
  // Revisions recorded before 2026-10-27 kept no outcomes: their required findings are not shown.
  const done = timeline.findLast((event) => event.type === "dr_revision_done");
  if (done == null || !Array.isArray(done.data.dispositions)) return { issues, revision: null };
  const dispositions = new Map<string, { status: string; rationale: string; requiresEdit: boolean }>();
  for (const item of done.data.dispositions) {
    const disposition = asRecord(item);
    if (typeof disposition.issueId !== "string" || typeof disposition.status !== "string") continue;
    dispositions.set(disposition.issueId, {
      status: disposition.status,
      rationale: typeof disposition.rationale === "string" ? disposition.rationale : "",
      requiresEdit: disposition.requiresEdit === true,
    });
  }
  const deferredIds = Array.isArray(done.data.deferredIssueIds) ? done.data.deferredIssueIds : [];
  const deferred = new Set(deferredIds.filter((id): id is string => typeof id === "string"));
  return { issues, revision: { dispositions, deferred } };
}

/** null: a required finding whose outcome the run did not record, which is left out. */
function issueOutcome(issue: ReviewIssue, revision: RevisionRecord | null): IssueOutcome | null {
  if (!issue.required) return { kind: "advisory" };
  if (revision == null) return null;
  const disposition = revision.dispositions.get(issue.note.id);
  if (disposition == null) return { kind: "unaddressed" };
  const { rationale } = disposition;
  if (disposition.status === "rejected") return { kind: "rejected", rationale };
  if (disposition.status === "unresolved") return { kind: "unresolved", rationale };
  if (revision.deferred.has(issue.note.id)) return { kind: "deferred", rationale };
  return { kind: disposition.requiresEdit ? "revised" : "accepted", rationale };
}

/** Required findings before the reviewer's suggestions, then by impact. */
function outcomeRank(outcome: IssueOutcome): number {
  return outcome.kind === "advisory" ? 1 : 0;
}

function impactRank(impact: string): number {
  return IMPACT_ORDER[impact] ?? 3;
}
