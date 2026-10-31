import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Virtuoso, type ScrollSeekPlaceholderProps, type VirtuosoHandle } from "react-virtuoso";
import type { TFunction } from "i18next";
import { useShallow } from "zustand/react/shallow";
import { useOutletContext } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Markdown, type NoteSources } from "@/components/Markdown";
import { Badge, cn } from "@/components/ui";
import { useFindReveal, useFindSurface } from "@/features/find/context";
import { markdownPlainText } from "@/features/find/match";
import { scrollRowIntoView } from "@/features/find/virtual";
import type { DrawerState } from "@/Layout";
import type { DrAgentNote, DrTimelineEvent } from "@/stores/drStore";
import { NoteSourcePanel } from "./note-source-panel";
import { bracketKnownIds, noteChips, readNoteSources, type NoteSource } from "./note-sources";
import { readReportReferences } from "@/lib/references";
import { readWritingFacts } from "./shared";
import { buildResearchNotes, type ResearchNote } from "./research-notes-model";
import { agentRole, buildTimeline } from "./timeline-model";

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
      scrollRowIntoView(list, index);
    },
  );
  if (researchNotes.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line-strong bg-paper p-10 text-center text-sm text-muted">
        {t(finished ? "drNotes.emptyFinished" : "drNotes.emptyRunning")}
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
        increaseViewportBy={360}
        minOverscanItemCount={1}
        skipAnimationFrameInResizeObserver
        scrollSeekConfiguration={NOTE_SCROLL_SEEK}
        computeItemKey={(_, note) => note.key}
        components={NOTE_COMPONENTS}
        itemContent={(_, { key, ...note }) => (
          <div className="mx-auto max-w-4xl px-4 pb-3 sm:px-6">
            <NoteCard {...note} noteKey={key} sources={sources.chips} full={expanded.has(key)} onToggle={toggle} />
          </div>
        )}
      />
    </div>
  );
}

const NOTE_SCROLL_SEEK = {
  enter: (velocity: number) => Math.abs(velocity) > 1200,
  exit: (velocity: number) => Math.abs(velocity) < 120,
};
const NOTE_COMPONENTS = { Header: NotesIntro, ScrollSeekPlaceholder: NoteScrollPreview };

function NotesIntro() {
  const { t } = useTranslation();
  return (
    <p className="mx-auto max-w-4xl px-4 pb-3 pt-5 text-xs leading-relaxed text-muted sm:px-6">{t("drNotes.intro")}</p>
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
    <div style={{ height }} className="mx-auto max-w-4xl px-4 pb-3 sm:px-6">
      {note != null && (
        <article
          className="sticky top-0 overflow-hidden rounded-lg border border-line bg-surface p-4"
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

/** A long note shows its opening until opened; whether it overflows depends on its laid-out height. */
function CollapsedMarkdown({
  findKey,
  text,
  sources,
  full,
  onToggle,
}: {
  findKey: string;
  text: string;
  sources: NoteSources;
  full: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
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
        data-find-key={findKey}
        className={cn(
          !full && "max-h-48 overflow-hidden",
          !full && clipped && "[mask-image:linear-gradient(to_bottom,black_70%,transparent)]",
        )}
      >
        <Markdown content={text} sources={sources} className="prose-note" />
      </div>
      {(clipped || full) && (
        <button type="button" onClick={onToggle} className="mt-1 text-xs text-accent hover:underline">
          {t(full ? "drTimeline.showLess" : "drTimeline.showMore")}
        </button>
      )}
    </div>
  );
}
