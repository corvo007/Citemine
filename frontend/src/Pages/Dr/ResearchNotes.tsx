import { memo, useCallback, useMemo, useRef, useState } from "react";
import { Virtuoso, type ListRange, type ScrollSeekPlaceholderProps, type VirtuosoHandle } from "react-virtuoso";
import type { TFunction } from "i18next";
import { useShallow } from "zustand/react/shallow";
import { useOutletContext } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookOpen, Clock, NotebookPen } from "lucide-react";
import { CollapsedMarkdown } from "@/Components/CollapsedMarkdown";
import type { NoteSources } from "@/Components/Markdown";
import { Badge, Button } from "@/Components/Ui";
import { useFindReveal, useFindSurface, useFindTarget } from "@/Features/Find/Context";
import { markdownPlainText } from "@/Features/Find/Match";
import { scrollRowIntoView } from "@/Features/Find/Virtual";
import type { DrawerState } from "@/Layout";
import type { DrAgentNote, DrTimelineEvent } from "@/Stores/DrStore";
import { NoteSourcePanel } from "./NoteSourcePanel";
import { bracketKnownIds, noteChips, readNoteSources, type NoteSource } from "./NoteSources";
import { readReportReferences } from "@/Lib/References";
import { readWritingFacts } from "./WritingFacts";
import { buildResearchNotes, type ResearchNote } from "./ResearchNotesModel";
import { agentRole, buildTimeline } from "./TimelineModel";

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
  running = false,
  onViewTimeline,
}: {
  timeline: readonly DrTimelineEvent[];
  notes: readonly DrAgentNote[];
  running?: boolean;
  onViewTimeline?: () => void;
}) {
  const { t } = useTranslation();
  const { setDrawer } = useOutletContext<{ setDrawer: (drawer: DrawerState) => void }>();
  // Streaming section prose and reasoning do not change the run-level handoff notes.
  const selectHandoffs = useShallow((items: readonly DrAgentNote[]) =>
    items.filter((note) => note.summary && note.kind === "text" && agentRole(note.agentId).role in ROLE_LABEL),
  );
  const handoffs = selectHandoffs(notes);
  const researchNotes = useMemo(() => buildResearchNotes(buildTimeline(timeline, handoffs)), [timeline, handoffs]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback(
    (key: string) =>
      setExpanded((current) => {
        const next = new Set(current);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    [],
  );
  // The ids the notes name resolve once the writer has frozen the run's facts.
  const facts = readWritingFacts(timeline);
  const sources = useMemo(() => {
    const known = readNoteSources(facts, readReportReferences(facts));
    const open = (source: NoteSource) =>
      setDrawer({ open: true, title: source.title, content: <NoteSourcePanel source={source} /> });
    return { known, chips: noteChips(known, open) };
  }, [facts, setDrawer]);
  const preparedNotes = useMemo(
    () => researchNotes.map((note) => ({ ...note, text: bracketKnownIds(note.text, sources.known) })),
    [researchNotes, sources.known],
  );
  // Page find searches every note, rendered or not, and opens the one holding its current match.
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<VirtuosoHandle>(null);
  useFindSurface(
    {
      id: "dr-notes",
      order: 0,
      root,
      segments: () =>
        preparedNotes.flatMap((note) => [
          { key: `${note.key}/title`, text: noteTitle(note, t), path: [note.key] },
          { key: `${note.key}/text`, text: markdownPlainText(note.text), path: [note.key] },
        ]),
    },
    [preparedNotes, t],
  );
  useFindReveal(
    (target) => preparedNotes.some((note) => note.key === target.path[0]),
    (target) => {
      const index = preparedNotes.findIndex((note) => note.key === target.path[0]);
      setExpanded((current) => new Set(current).add(target.path[0] ?? ""));
      scrollRowIntoView(list, index, target);
    },
  );
  // A fling shows previews, but not over an opened note: it is rendered already, and its preview (a
  // few lines in the note's full height) would blank most of the screen, then cost its whole text again.
  const scrollSeek = useMemo(() => {
    const opened = (range: ListRange) =>
      preparedNotes.slice(range.startIndex, range.endIndex + 1).some((note) => expanded.has(note.key));
    return {
      enter: (velocity: number, range: ListRange) => Math.abs(velocity) * 10 > PREVIEW_FROM_PX_S && !opened(range),
      exit: (velocity: number, range: ListRange) => Math.abs(velocity) * 10 < PREVIEW_UNTIL_PX_S || opened(range),
    };
  }, [expanded, preparedNotes]);
  // Find's jumps would read as fast scrolling and swap the notes it is revealing for previews.
  const finding = useFindTarget() != null;
  if (researchNotes.length === 0) {
    return (
      <div className="px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-4xl rounded-2xl border border-line bg-surface/60 p-10 text-center shadow-card">
          <div className="mx-auto mb-3.5 flex h-12 w-12 items-center justify-center rounded-full bg-surface-2 text-muted">
            {running ? <NotebookPen size={22} className="text-accent animate-pulse" /> : <BookOpen size={22} />}
          </div>
          <h3 className="text-sm font-semibold text-ink">
            {t(running ? "drNotes.notesRunningTitle" : "drNotes.notesEmptyTitle")}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
            {t(running ? "drNotes.notesRunningDesc" : "drNotes.notesEmptyDesc")}
          </p>
          {onViewTimeline != null && (
            <div className="mt-5">
              <Button variant="secondary" size="xs" icon={Clock} onClick={onViewTimeline}>
                {t("dr.viewTimeline", "查看时间线")}
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  }
  return (
    <div ref={root} className="h-full">
      <Virtuoso
        ref={list}
        className="h-full"
        data={preparedNotes}
        context={preparedNotes}
        increaseViewportBy={{ top: 800, bottom: 800 }}
        minOverscanItemCount={1}
        skipAnimationFrameInResizeObserver
        scrollSeekConfiguration={finding ? false : scrollSeek}
        computeItemKey={(_, note) => note.key}
        components={NOTE_COMPONENTS}
        itemContent={(_, { key, ...note }) => (
          <div className="px-4 pb-3 sm:px-6">
            <div className="mx-auto max-w-4xl">
              <NoteCard {...note} noteKey={key} sources={sources.chips} full={expanded.has(key)} onToggle={toggle} />
            </div>
          </div>
        )}
      />
    </div>
  );
}

/**
 * A fling shows previews: a Markdown card costs more to mount than a fast scroll leaves the main
 * thread, and the browser's asynchronous scrolling then shows space nothing was drawn in yet.
 * Virtuoso's velocity is pixels per 100 ms sample; these thresholds are pixels per second.
 */
const PREVIEW_FROM_PX_S = 1500;
const PREVIEW_UNTIL_PX_S = 300;
const NOTE_COMPONENTS = { Header: NotesIntro, ScrollSeekPlaceholder: NoteScrollPreview };

function NotesIntro() {
  const { t } = useTranslation();
  return (
    <div className="px-4 pb-3 pt-5 sm:px-6">
      <p className="mx-auto max-w-4xl text-xs leading-relaxed text-muted">{t("drNotes.intro")}</p>
    </div>
  );
}

/** Keep real content visible while seeking; full Markdown returns as soon as scrolling slows. */
function NoteScrollPreview({
  height,
  index,
  context,
}: ScrollSeekPlaceholderProps & { context?: readonly ResearchNote[] }) {
  const { t } = useTranslation();
  const note = context?.[index];
  return (
    <div style={{ height }} className="px-4 pb-3 sm:px-6">
      {note != null && (
        <article
          className=" sticky top-0 mx-auto max-w-4xl overflow-hidden rounded-lg border border-line bg-surface p-4"
          style={{ maxHeight: "100%" }}
          data-testid="note-scroll-preview"
        >
          <header className="mb-2 flex items-start gap-2">
            <Badge tone="struct" className="shrink-0">
              {t(ROLE_LABEL[note.role])}
            </Badge>
            <h3 className="text-sm font-medium leading-snug text-ink">{noteTitle(note, t)}</h3>
          </header>
          <p className="line-clamp-6 whitespace-pre-wrap text-sm leading-relaxed text-ink-2">{note.text}</p>
        </article>
      )}
    </div>
  );
}

function noteTitle(note: Pick<ResearchNote, "role" | "subQuestion" | "round">, t: TFunction): string {
  return note.role === "researcher"
    ? (note.subQuestion ?? t("drNotes.researcherTitle"))
    : t(
        note.role === "coordinator"
          ? "drNotes.coordinatorTitle"
          : note.role === "evaluator"
            ? "drNotes.evaluatorTitle"
            : "drNotes.reviewerTitle",
        { round: note.round },
      );
}

/** `text` is the note as rendered: its known ids bracketed, so `sources` makes them chips. */
const NoteCard = memo(function NoteCard({
  noteKey,
  role,
  subQuestion,
  round,
  text,
  sources,
  full,
  onToggle,
}: Omit<ResearchNote, "key"> & {
  noteKey: string;
  sources: NoteSources;
  full: boolean;
  onToggle: (key: string) => void;
}) {
  const { t } = useTranslation();
  const toggle = useCallback(() => onToggle(noteKey), [onToggle, noteKey]);
  const title = noteTitle({ role, subQuestion, round }, t);
  return (
    <article className="rounded-lg border border-line bg-surface p-4">
      <header className="mb-2 flex items-start gap-2">
        <Badge tone="struct" className="mt-0.5 shrink-0">
          {t(ROLE_LABEL[role])}
        </Badge>
        <h3
          data-find-key={`${noteKey}/title`}
          className="min-w-0 flex-1 break-words text-sm font-medium leading-snug text-ink"
        >
          {title}
        </h3>
        <span className="shrink-0 pt-0.5 font-mono text-[10px] text-faint">
          {t("drNotes.length", { count: text.length })}
        </span>
      </header>
      <CollapsedMarkdown findKey={`${noteKey}/text`} text={text} sources={sources} full={full} onToggle={toggle} />
    </article>
  );
});
