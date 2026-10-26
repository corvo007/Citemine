import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Markdown } from "@/components/Markdown";
import { Badge, cn } from "@/components/ui";
import type { DrAgentNote, DrTimelineEvent } from "@/stores/drStore";
import { buildResearchNotes, type ResearchNote } from "./research-notes-model";
import { buildTimeline } from "./timeline-model";

const ROLE_LABEL: Record<ResearchNote["role"], string> = {
  coordinator: "drTimeline.roleCoordinator",
  researcher: "drTimeline.roleResearcher",
  evaluator: "drTimeline.roleEvaluator",
  reviewer: "drTimeline.roleReviewer",
};

/** The run's notes on the field, one per agent handoff, each readable in full. */
export function ResearchNotesView({
  timeline,
  notes,
  finished,
}: {
  timeline: readonly DrTimelineEvent[];
  notes: readonly DrAgentNote[];
  finished: boolean;
}) {
  const { t } = useTranslation();
  const researchNotes = useMemo(() => buildResearchNotes(buildTimeline(timeline, notes)), [timeline, notes]);
  if (researchNotes.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line-strong bg-paper p-10 text-center text-sm text-muted">
        {t(finished ? "drNotes.emptyFinished" : "drNotes.emptyRunning")}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-xs leading-relaxed text-muted">{t("drNotes.intro")}</p>
      {researchNotes.map((note) => (
        <NoteCard key={note.key} note={note} />
      ))}
    </div>
  );
}

function NoteCard({ note }: { note: ResearchNote }) {
  const { t } = useTranslation();
  const title =
    note.role === "researcher"
      ? (note.subQuestion ?? t("drNotes.researcherTitle"))
      : t(
          note.role === "coordinator"
            ? "drNotes.coordinatorTitle"
            : note.role === "evaluator"
              ? "drNotes.evaluatorTitle"
              : "drNotes.reviewerTitle",
          { round: note.round },
        );
  return (
    <article className="rounded-lg border border-line bg-surface p-4">
      <header className="mb-2 flex items-start gap-2">
        <Badge tone="struct" className="mt-0.5 shrink-0">
          {t(ROLE_LABEL[note.role])}
        </Badge>
        <h3 className="min-w-0 flex-1 break-words text-sm font-medium leading-snug text-ink">{title}</h3>
        <span className="shrink-0 pt-0.5 font-mono text-[10px] text-faint">
          {t("drNotes.length", { count: note.text.length })}
        </span>
      </header>
      <CollapsedMarkdown text={note.text} />
    </article>
  );
}

/** A long note shows its opening until opened; whether it overflows depends on its laid-out height. */
function CollapsedMarkdown({ text }: { text: string }) {
  const { t } = useTranslation();
  const [full, setFull] = useState(false);
  const [clipped, setClipped] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el == null || full) return;
    const measure = () => setClipped(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, full]);
  return (
    <div>
      <div
        ref={ref}
        className={cn(
          !full && "max-h-48 overflow-hidden",
          !full && clipped && "[mask-image:linear-gradient(to_bottom,black_70%,transparent)]",
        )}
      >
        <Markdown content={text} className="prose-note" />
      </div>
      {(clipped || full) && (
        <button
          type="button"
          onClick={() => setFull((value) => !value)}
          className="mt-1 text-xs text-accent hover:underline"
        >
          {t(full ? "drTimeline.showLess" : "drTimeline.showMore")}
        </button>
      )}
    </div>
  );
}
