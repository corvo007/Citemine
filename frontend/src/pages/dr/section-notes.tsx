import { useTranslation } from "react-i18next";
import { NotebookPen } from "lucide-react";
import { Markdown, type NoteSources } from "@/components/Markdown";
import { Badge, type BadgeTone } from "@/components/ui";
import type { IssueOutcome, SectionNotes } from "./section-notes-model";

const OUTCOME: Record<IssueOutcome["kind"], { tone: BadgeTone; label: string }> = {
  revised: { tone: "ok", label: "drNotes.outcomeRevised" },
  accepted: { tone: "ok", label: "drNotes.outcomeAccepted" },
  deferred: { tone: "warn", label: "drNotes.outcomeDeferred" },
  rejected: { tone: "neutral", label: "drNotes.outcomeRejected" },
  unresolved: { tone: "warn", label: "drNotes.outcomeUnresolved" },
  unaddressed: { tone: "warn", label: "drNotes.outcomeUnaddressed" },
  advisory: { tone: "outline", label: "drNotes.outcomeAdvisory" },
};

const IMPACT: Record<string, string> = {
  critical: "drNotes.impactCritical",
  major: "drNotes.impactMajor",
  minor: "drNotes.impactMinor",
};

/** Beside a section's heading: opens what the section set out to do, its handoff and its review. */
export function SectionNotesButton({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onOpen}
      title={t("drNotes.sectionNotesHint")}
      className="not-prose ml-3 inline-flex select-none items-center gap-1 rounded-md px-2 py-1 align-middle font-sans text-xs font-medium text-muted transition-colors hover:bg-surface-2 hover:text-ink"
    >
      <NotebookPen size={12} />
      {t("drNotes.sectionNotes")}
    </button>
  );
}

/** `sources` turns the passages the notes name into chips that open them. */
export function SectionNotesView({ notes, sources }: { notes: SectionNotes; sources: NoteSources }) {
  const { t } = useTranslation();
  const hasReview = notes.review.length > 0 || notes.unrecordedRequired > 0;
  return (
    <div className="space-y-6 text-sm">
      {notes.direction != null && (
        <section>
          <Heading>{t("drNotes.direction")}</Heading>
          <p className="leading-relaxed text-ink-2">{notes.direction}</p>
        </section>
      )}
      {notes.handoff != null && (
        <section>
          <Heading>{t("drNotes.handoff")}</Heading>
          <p className="mb-2 text-xs text-faint">{t("drNotes.handoffHint")}</p>
          <Markdown content={notes.handoff} sources={sources} />
        </section>
      )}
      {hasReview && (
        <section>
          <Heading>{t("drNotes.review")}</Heading>
          <ol className="space-y-3">
            {notes.review.map((issue) => {
              const outcome = OUTCOME[issue.outcome.kind];
              const impact = IMPACT[issue.impact];
              const rationale = "rationale" in issue.outcome ? issue.outcome.rationale : "";
              return (
                <li key={issue.id} className="rounded-md border border-line bg-paper p-3">
                  <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                    <Badge tone={outcome.tone}>{t(outcome.label)}</Badge>
                    {impact != null && <Badge tone="outline">{t(impact)}</Badge>}
                  </div>
                  {issue.paragraphAnchor != null && (
                    <p className="mb-1 text-xs text-faint">
                      {t("drNotes.paragraph", { anchor: issue.paragraphAnchor })}
                    </p>
                  )}
                  <Markdown content={issue.problem} sources={sources} />
                  {rationale.length > 0 && (
                    <div className="mt-2 border-l-2 border-line pl-2">
                      <Markdown content={rationale} sources={sources} className="prose-note" />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          {notes.unrecordedRequired > 0 && (
            <p className="mt-2 text-xs text-faint">{t("drNotes.unrecorded", { count: notes.unrecordedRequired })}</p>
          )}
        </section>
      )}
    </div>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">{children}</h3>;
}
