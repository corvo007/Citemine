import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useOutletContext, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Clock, FileText, List } from "lucide-react";
import { Markdown, type CitationContext } from "@/Components/Markdown";
import { DatabaseEvidenceCards } from "@/Components/DatabaseEvidenceCards";
import { MentionedReferencesContext, ReferencePickContext, type ReferencePicking } from "@/Components/ReferenceEntry";
import { SourceCheckNote } from "@/Components/SourceCheckNote";
import { Button, cn } from "@/Components/Ui";
import type { DrawerState } from "@/Layout";
import { useCitationSteps } from "./CitationSteps";
import {
  buildReportDocument,
  citedPapers,
  followUpParts,
  isReferencesHeading,
  titleFromQuestion,
} from "@/Features/Export/Document";
import { CitationExportMenu } from "@/Features/Export/CitationExportMenu";
import { SelectionBar, SelectionToggle, usePaperSelection, type PaperSelection } from "@/Features/Papers/Selection";
import { copyExportDocument } from "@/Features/Export/Clipboard";
import { CopyButton } from "@/Features/Export/CopyButton";
import { WordExportButton } from "@/Features/Export/WordExportButton";
import { RunFeedback } from "@/Features/Feedback/RunFeedback";
import type { FeedbackState } from "@/Features/Feedback/useFeedback";
import { readOutline } from "@/Lib/Outline";
import type { DrTimelineEvent } from "@/Stores/DrStore";
import { FollowUpThread } from "@/Pages/FollowUp/FollowUpThread";
import type { FollowUpTurn } from "@/Pages/FollowUp/Turn";
import { buildReportExport } from "./Export";
import { readReportReferences, type CitedEvidence } from "@/Lib/References";
import { readWritingFacts } from "./WritingFacts";
import { ReferenceInspector, referenceDrawerTitle, useCitedDrawer } from "@/Components/ReferenceInspector";
import { NoteSourcePanel } from "./NoteSourcePanel";
import { noteChips, readNoteSources } from "./NoteSources";
import { normalizedSectionTitle } from "@backend/Lib/Evidence/SectionTitle";
import { buildSectionNotes, type SectionNotes } from "./SectionNotesModel";
import { SectionNotesButton, SectionNotesView } from "./SectionNotes";
import {
  ClinicalTrialCards,
  FdaLabelCards,
  FdaSafetyCards,
  readClinicalTrialReferences,
  readFdaLabelReferences,
  readFdaSafetyReferences,
} from "@/Components/DomainReferenceCards";
import { useFindSurface } from "@/Features/Find/Context";

/**
 * The finished report under its title, with copy and Word export beside the title and the outline
 * beside the report, followed by the follow-up turns asked on it.
 */
export function ReportView({
  question,
  title,
  report,
  timeline,
  scrollRef,
  followUps,
  followUpEvidence,
  onRegenerateFollowUp,
  followUpBusy,
  feedback,
  running = false,
  onViewTimeline,
  followUpBox,
  mentionedPapers = [],
}: {
  question: string;
  /** The run's generated name; without one the report is titled from the question. */
  title: string | null;
  report: string;
  timeline: DrTimelineEvent[];
  /** The scroll container, where text can be selected and quoted in a follow-up. */
  scrollRef: RefObject<HTMLDivElement | null>;
  followUps: FollowUpTurn[];
  /** Passages and records the follow-ups found, numbered after the report's references. */
  followUpEvidence: CitedEvidence[];
  onRegenerateFollowUp: (turn: FollowUpTurn) => void;
  /** A follow-up is running; only one runs at a time. */
  followUpBusy: boolean;
  /** The run's ratings: the report and each follow-up turn can be rated. */
  feedback: FeedbackState;
  running?: boolean;
  onViewTimeline?: () => void;
  /**
   * The follow-up box, floating over the bottom of the report, which ends with room to scroll past it.
   * It gives the bottom to the selection bar while papers are picked, and stays mounted to keep its draft.
   */
  followUpBox?: ReactNode;
  /** The papers the question cites with @: their references are badged. */
  mentionedPapers?: readonly string[];
}) {
  const { t } = useTranslation();
  // Page find searches the report DOM directly (closed callout <details> stay mounted and auto-open on match).
  useFindSurface({ id: "dr-report", order: 0, root: scrollRef });
  const reportTitle = title ?? titleFromQuestion(question);
  // The copy is what the page shows: the title, then the report with its references.
  const copyReport = () => {
    const doc = buildReportDocument({ report, parts: [], reportReferences: referencesByNumber, evidence: [] });
    return copyExportDocument({ ...doc, title: reportTitle }, { references: t("search.references") });
  };
  const facts = readWritingFacts(timeline);
  const evidenceChunks = Array.isArray(facts?.evidenceChunks) ? facts.evidenceChunks.length : 0;
  const clinicalTrials = readClinicalTrialReferences(facts?.references);
  const fdaLabels = readFdaLabelReferences(facts?.references);
  const fdaSafetySnapshots = readFdaSafetyReferences(facts?.references);
  const outline = useMemo(() => readOutline(report).filter((entry) => entry.level <= 2), [report]);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [mobileTocOpen, setMobileTocOpen] = useState(false);
  // The outline sits beside the report while the column has its full width (a source panel docked
  // beside the page can take it); otherwise it folds into the floating button.
  const columnRef = useRef<HTMLDivElement>(null);
  const [outlineFits, setOutlineFits] = useState(false);
  useLayoutEffect(() => {
    const column = columnRef.current;
    if (column == null) return;
    const measure = () =>
      setOutlineFits(column.clientWidth >= Number.parseFloat(getComputedStyle(column).maxWidth) - 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(column);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const container = scrollRef.current;
    if (container == null || outline.length === 0) return;
    const onScroll = () => {
      const containerTop = container.getBoundingClientRect().top;
      let currentId: string | null = null;
      for (const entry of outline) {
        const el = document.getElementById(entry.id);
        if (el == null) continue;
        const top = el.getBoundingClientRect().top - containerTop;
        if (top <= 120) {
          currentId = el.id;
        } else {
          break;
        }
      }
      setActiveHeadingId(currentId ?? outline[0]?.id ?? null);
    };
    onScroll();
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => container.removeEventListener("scroll", onScroll);
  }, [outline, scrollRef]);
  const { setDrawer } = useOutletContext<{ setDrawer: (drawer: DrawerState) => void }>();
  // A citation chip's source opens with steps through the report's other citations.
  const withSteps = useCitationSteps(scrollRef);
  const openCitation = useCallback((drawer: DrawerState) => setDrawer(withSteps(drawer)), [setDrawer, withSteps]);
  const referencesByNumber = useMemo(() => readReportReferences(facts), [facts]);
  // Picking the report's papers (its reference list) to export them or add them to a library; another run drops them.
  const { id: runId } = useParams();
  const selection = usePaperSelection(runId ?? "");
  const boxShown = followUpBox != null && !selection.active;
  const mentionedRefs = useMemo(
    () =>
      new Set(
        [...referencesByNumber.values()].flatMap((ref) =>
          ref.kind === "paper" && ref.paperId != null && mentionedPapers.includes(ref.paperId) ? [ref.refNum] : [],
        ),
      ),
    [referencesByNumber, mentionedPapers],
  );
  const reportPapers = useMemo(
    () => [
      ...new Set(
        [...referencesByNumber.values()].flatMap((ref) =>
          ref.kind === "paper" && ref.paperId != null ? [ref.paperId] : [],
        ),
      ),
    ],
    [referencesByNumber],
  );
  const picking = useMemo<ReferencePicking | null>(
    () =>
      selection.active
        ? {
            paperOf: (refNum) => {
              const ref = referencesByNumber.get(refNum);
              return ref?.kind === "paper" ? ref.paperId : null;
            },
            picked: selection.ids,
            toggle: selection.toggle,
          }
        : null,
    [referencesByNumber, selection.active, selection.ids, selection.toggle],
  );
  // A `[n]` chip and the list entry it points at open the same source beside the report.
  const reportReferences = useMemo(
    () => ({
      byNumber: referencesByNumber,
      onOpen: (refNum: number) => {
        const reference = referencesByNumber.get(refNum);
        if (reference == null) return;
        openCitation({
          open: true,
          title: referenceDrawerTitle(reference, t),
          content: <ReferenceInspector reference={reference} />,
        });
      },
    }),
    [referencesByNumber, openCitation, t],
  );
  // The reference export sits in the report's own heading. It reads the follow-ups when clicked, so
  // the heading control stays the same while they stream: a new one would remount the whole report.
  const exportSources = useRef({ followUps, followUpEvidence, referencesByNumber });
  useEffect(() => {
    exportSources.current = { followUps, followUpEvidence, referencesByNumber };
  }, [followUps, followUpEvidence, referencesByNumber]);
  // The run's timeline is complete once there is a report, so these notes stay the same while follow-ups stream.
  const sectionNotes = useMemo(() => buildSectionNotes(timeline), [timeline]);
  const noteSources = useMemo(() => readNoteSources(facts, referencesByNumber), [facts, referencesByNumber]);
  // A passage the notes name opens in the same drawer, with a way back to the section's notes.
  const openSectionNotes = useMemo(() => {
    const open = (notes: SectionNotes): void => {
      const sources = noteChips(noteSources, (source) =>
        setDrawer({
          open: true,
          title: source.title,
          content: <NoteSourcePanel source={source} onBack={() => open(notes)} />,
        }),
      );
      setDrawer({ open: true, title: notes.title, content: <SectionNotesView notes={notes} sources={sources} /> });
    };
    return open;
  }, [noteSources, setDrawer]);
  const headingAction = useCallback(
    (heading: string) => {
      if (!isReferencesHeading(heading)) {
        const notes = sectionNotes.get(normalizedSectionTitle(heading));
        if (notes == null) return null;
        return <SectionNotesButton onOpen={() => openSectionNotes(notes)} />;
      }
      // The report's papers and the follow-ups' ones; trials, labels and records have no bibliographic
      // record and are counted as skipped, once each.
      const collect = () => {
        const sources = exportSources.current;
        const answers = buildReportDocument({
          report: null,
          parts: followUpParts(sources.followUps, () => ""),
          reportReferences: sources.referencesByNumber,
          evidence: sources.followUpEvidence,
        });
        const report = [...sources.referencesByNumber.values()].map((ref) => ({
          paperId: ref.kind === "paper" ? ref.paperId : null,
        }));
        const added = answers.references.filter((ref) => !sources.referencesByNumber.has(ref.number));
        return citedPapers([...report, ...added]);
      };
      return <ReferencesActions name={reportTitle} collect={collect} />;
    },
    [reportTitle, sectionNotes, openSectionNotes],
  );
  // A follow-up's own passages and records open beside the report the way quick-search evidence does.
  const openCited = useCitedDrawer(openCitation);
  const followUpCitations = useMemo<CitationContext>(
    () => ({
      evidenceById: new Map(followUpEvidence.map((item) => [item.contextId, item])),
      evidenceByRank: new Map(followUpEvidence.map((item) => [item.rank, item])),
      onOpen: openCited,
    }),
    [followUpEvidence, openCited],
  );
  return (
    <>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-6">
        {/* The same column as the run header, tabs and timeline, so the report lines up under them. */}
        <div
          ref={columnRef}
          data-telemetry-section="dr_report"
          className={cn("mx-auto flex max-w-4xl gap-8 pt-6", boxShown ? "pb-28" : "pb-6 max-sm:pb-16")}
        >
          <div className={cn("min-w-0 flex-1", report.length > 0 && outline.length > 1 && "max-w-[76ch]")}>
            {report.length > 0 && (
              <header className="mb-5 flex items-start gap-3 border-b border-line pb-4">
                {/* Above the report's own h2 sections (prose-base, 1.5em). */}
                <h1 className="min-w-0 flex-1 font-serif text-[1.75rem] font-semibold leading-tight tracking-tight text-ink">
                  {reportTitle}
                </h1>
                <div className="flex shrink-0 items-center gap-1 pt-1">
                  <CopyButton surface="report" label={t("dr.copyReport")} write={copyReport} />
                  <WordExportButton
                    surface="report"
                    size="xs"
                    disabled={followUpBusy}
                    build={() =>
                      buildReportExport({
                        question,
                        title,
                        report,
                        timeline,
                        followUps,
                        followUpEvidence,
                        followUpHeading: (asked) => t("export.followUpHeading", { question: asked }),
                      })
                    }
                  />
                  {!running && <RunFeedback feedback={feedback} />}
                </div>
              </header>
            )}
            {evidenceChunks > 0 && (
              <div className="mb-4 inline-flex items-center gap-2 rounded-md border border-ok/30 bg-ok-soft px-3 py-1.5 text-xs text-ok">
                {t("dr.evidenceAudited", { count: evidenceChunks })}
              </div>
            )}
            {/* At the top: the report ends in its reference list, where a note would go unseen. */}
            {report.length > 0 && <SourceCheckNote className="mb-4" />}
            {report.length > 0 ? (
              <>
                <ReportSelectionContext.Provider value={reportPapers.length > 0 ? selection : null}>
                  <ReferencePickContext.Provider value={picking}>
                    <MentionedReferencesContext.Provider value={mentionedRefs}>
                      <Markdown
                        content={report}
                        size="base"
                        references={reportReferences}
                        headingAction={headingAction}
                      />
                    </MentionedReferencesContext.Provider>
                  </ReferencePickContext.Provider>
                </ReportSelectionContext.Provider>
                {clinicalTrials.length > 0 && (
                  <ClinicalTrialCards trials={clinicalTrials} onOpen={reportReferences.onOpen} />
                )}
                {fdaLabels.length > 0 && <FdaLabelCards labels={fdaLabels} onOpen={reportReferences.onOpen} />}
                {fdaSafetySnapshots.length > 0 && (
                  <FdaSafetyCards snapshots={fdaSafetySnapshots} onOpen={reportReferences.onOpen} />
                )}
                <DatabaseEvidenceCards references={facts?.references} onOpen={reportReferences.onOpen} />
                <FollowUpThread
                  turns={followUps}
                  renderAnswer={(turn) => (
                    <Markdown content={turn.answer} citations={followUpCitations} references={reportReferences} />
                  )}
                  copyDocument={(turn) =>
                    buildReportDocument({
                      report: null,
                      parts: [{ heading: null, quote: null, text: turn.answer }],
                      reportReferences: referencesByNumber,
                      evidence: followUpEvidence,
                    })
                  }
                  onRegenerate={onRegenerateFollowUp}
                  busy={followUpBusy}
                  feedback={feedback}
                />
              </>
            ) : (
              <div className="rounded-2xl border border-line bg-surface/60 p-10 text-center shadow-card">
                <div className="mx-auto mb-3.5 flex h-12 w-12 items-center justify-center rounded-full bg-surface-2 text-muted">
                  {running ? <FileText size={22} className="text-accent animate-pulse" /> : <FileText size={22} />}
                </div>
                <h3 className="text-sm font-semibold text-ink">
                  {t(running ? "dr.reportRunningTitle" : "dr.reportEmptyTitle")}
                </h3>
                <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
                  {t(running ? "dr.reportRunningDesc" : "dr.reportEmptyDesc")}
                </p>
                {onViewTimeline != null && (
                  <div className="mt-5">
                    <Button variant="secondary" size="xs" icon={Clock} onClick={onViewTimeline}>
                      {t("dr.viewTimeline", "查看时间线")}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
          {outline.length > 1 && outlineFits && (
            <nav className="sticky top-6 w-48 shrink-0 self-start" aria-label={t("dr.outline")}>
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
                {t("dr.outline")}
              </div>
              <ol className="space-y-0.5 border-l border-line">
                {outline.map((entry) => {
                  const active = entry.id === activeHeadingId;
                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        onClick={() =>
                          document.getElementById(entry.id)?.scrollIntoView({ block: "start", behavior: "smooth" })
                        }
                        className={cn(
                          "-ml-px block w-full truncate border-l-2 py-1 text-left text-xs transition-colors",
                          entry.level === 1 ? "pl-3" : "pl-5",
                          active
                            ? "border-accent font-semibold text-accent-ink"
                            : "border-transparent text-muted hover:border-line-strong hover:text-ink",
                        )}
                        title={entry.text}
                      >
                        {entry.text}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </nav>
          )}
        </div>

        {outline.length > 1 && !outlineFits && (
          // Above the floating follow-up box (or its pill on a phone) or the selection bar, which take the
          // bottom. It stays in the report's own corner, so a source panel docked beside the report never covers it.
          <div className={cn("absolute right-6 z-20", boxShown || selection.active ? "bottom-24" : "bottom-6")}>
            {mobileTocOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setMobileTocOpen(false)} />
                <div className="relative z-20 mb-2 max-h-[60vh] w-64 overflow-y-auto rounded-xl border border-line bg-surface p-3 shadow-float animate-rise">
                  <div className="mb-2 border-b border-line pb-1.5 text-xs font-semibold text-ink">
                    {t("dr.outline")}
                  </div>
                  <ol className="space-y-1">
                    {outline.map((entry) => {
                      const active = entry.id === activeHeadingId;
                      return (
                        <li key={entry.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setMobileTocOpen(false);
                              document.getElementById(entry.id)?.scrollIntoView({ block: "start", behavior: "smooth" });
                            }}
                            className={cn(
                              "block w-full truncate rounded px-2 py-1 text-left text-xs transition-colors",
                              entry.level === 1 ? "font-medium" : "pl-4",
                              active
                                ? "bg-accent-soft font-semibold text-accent-ink"
                                : "text-muted hover:bg-surface-2 hover:text-ink",
                            )}
                          >
                            {entry.text}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </>
            )}
            <button
              type="button"
              onClick={() => setMobileTocOpen((v) => !v)}
              aria-label={t("dr.outline")}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface text-ink shadow-float transition-transform active:scale-95 hover:bg-surface-2"
            >
              <List size={18} />
            </button>
          </div>
        )}
        {/* Pinned to the bottom while picking, over the report's own column, so it stays at hand through the list. */}
        {selection.active && (
          <div className="sticky bottom-0 z-20 -mx-4 border-t border-line bg-surface-2 px-4 sm:-mx-6 sm:px-6">
            <SelectionBar
              selection={selection}
              listed={reportPapers}
              selectAllLabel={t("search.selectListed")}
              listName={reportTitle}
              menuPlacement="up"
              className="mx-auto max-w-4xl"
            />
          </div>
        )}
      </div>
      {/* Beside the scroll container, not in it: selecting text in the draft is not a quote of the report. */}
      {followUpBox != null && <div hidden={!boxShown}>{followUpBox}</div>}
    </>
  );
}

/** The report's selection, for the controls in its references heading; null when there is no paper to pick. */
const ReportSelectionContext = createContext<PaperSelection | null>(null);

/**
 * The references heading's controls: export every cited paper, or pick some. While picking, the bar
 * at the bottom holds the export instead. Read from context so the heading control stays the same
 * function: a new one would remount the whole report.
 */
function ReferencesActions({
  name,
  collect,
}: {
  name: string;
  collect: () => { paperIds: string[]; skipped: number };
}) {
  const selection = useContext(ReportSelectionContext);
  if (selection?.active === true) return null;
  return (
    <span className="ml-3 inline-flex items-center gap-1 align-middle">
      <CitationExportMenu name={name} collect={collect} />
      {selection != null && <SelectionToggle selection={selection} variant="ghost" />}
    </span>
  );
}
