import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import { useOutletContext } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Markdown, type CitationContext } from "@/components/Markdown";
import { DatabaseEvidenceCards } from "@/components/DatabaseEvidenceCards";
import { cn } from "@/components/ui";
import type { DrawerState } from "@/Layout";
import {
  buildReportDocument,
  citedPapers,
  followUpParts,
  isReferencesHeading,
  titleFromQuestion,
  withoutReferenceQuartiles,
} from "@/features/export/document";
import { CitationExportMenu } from "@/features/export/CitationExportMenu";
import { copyExportDocument } from "@/features/export/clipboard";
import { CopyButton } from "@/features/export/CopyButton";
import { WordExportButton } from "@/features/export/WordExportButton";
import { readOutline } from "@/lib/outline";
import type { DrTimelineEvent } from "@/stores/drStore";
import type { EvidenceEvent } from "@/stores/queryStore";
import { FollowUpThread } from "@/pages/followup/FollowUpThread";
import type { FollowUpTurn } from "@/pages/followup/turn";
import { SourceInspector, sourceFromEvidence } from "@/components/SourceInspector";
import { buildReportExport } from "./export";
import { readReportReferences } from "@/lib/references";
import { readWritingFacts } from "./shared";
import { ReferenceInspector } from "@/components/ReferenceInspector";
import { NoteSourcePanel } from "./note-source-panel";
import { noteChips, readNoteSources } from "./note-sources";
import { normalizedSectionTitle } from "../../../../src/Lib/SectionTitle";
import { buildSectionNotes, type SectionNotes } from "./section-notes-model";
import { SectionNotesButton, SectionNotesView } from "./section-notes";
import {
  ClinicalTrialCards,
  FdaLabelCards,
  FdaSafetyCards,
  readClinicalTrialReferences,
  readFdaLabelReferences,
  readFdaSafetyReferences,
} from "@/components/DomainReferenceCards";
import { useFindSurface } from "@/features/find/context";

/**
 * The finished report under its title, with copy and Word export beside the title and the outline
 * beside the report, followed by the follow-up turns asked on it.
 */
export function ReportView({
  question,
  title,
  report: rawReport,
  timeline,
  scrollRef,
  followUps,
  followUpEvidence,
  onRegenerateFollowUp,
  followUpBusy,
}: {
  question: string;
  /** The run's generated name; without one the report is titled from the question. */
  title: string | null;
  report: string;
  timeline: DrTimelineEvent[];
  /** The scroll container, where text can be selected and quoted in a follow-up. */
  scrollRef: RefObject<HTMLDivElement | null>;
  followUps: FollowUpTurn[];
  /** Passages the follow-ups found, numbered after the report's references. */
  followUpEvidence: EvidenceEvent[];
  onRegenerateFollowUp: (turn: FollowUpTurn) => void;
  /** A follow-up is running; only one runs at a time. */
  followUpBusy: boolean;
}) {
  const { t } = useTranslation();
  // Page find searches the report as rendered: nothing in it is virtualized or folded.
  useFindSurface({ id: "dr-report", order: 0, root: scrollRef });
  const report = useMemo(() => withoutReferenceQuartiles(rawReport), [rawReport]);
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
  const { setDrawer } = useOutletContext<{ setDrawer: (drawer: DrawerState) => void }>();
  const referencesByNumber = useMemo(() => readReportReferences(facts), [facts]);
  // A `[n]` chip and the list entry it points at open the same source beside the report.
  const reportReferences = useMemo(
    () => ({
      byNumber: referencesByNumber,
      onOpen: (refNum: number) => {
        const reference = referencesByNumber.get(refNum);
        if (reference == null) return;
        setDrawer({
          open: true,
          title: reference.title.length > 0 ? reference.title : reference.label,
          content: <ReferenceInspector reference={reference} />,
        });
      },
    }),
    [referencesByNumber, setDrawer],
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
      // The report's papers and the follow-ups' ones; trials, labels and records have no bibliographic record.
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
        return citedPapers([...report, ...answers.references]);
      };
      return <CitationExportMenu name={reportTitle} collect={collect} className="ml-3 align-middle" />;
    },
    [reportTitle, sectionNotes, openSectionNotes],
  );
  // A follow-up's own passages open beside the report the way quick-search evidence does.
  const followUpCitations = useMemo<CitationContext>(
    () => ({
      evidenceById: new Map(followUpEvidence.map((item) => [item.contextId, item])),
      evidenceByRank: new Map(followUpEvidence.map((item) => [item.rank, item])),
      onOpen: (item) =>
        setDrawer({
          open: true,
          title: item.docTitle ?? t("search.untitled"),
          content: <SourceInspector source={sourceFromEvidence(item)} />,
        }),
    }),
    [followUpEvidence, setDrawer, t],
  );
  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-6">
      {/* The same column as the run header, tabs and timeline, so the report lines up under them. */}
      <div className="mx-auto flex max-w-4xl gap-8 py-6">
        <div className="min-w-0 max-w-[76ch] flex-1">
          {report.length > 0 && (
            <header className="mb-5 flex items-start gap-3 border-b border-line pb-4">
              {/* Above the report's own h2 sections (prose-base, 1.5em). */}
              <h1 className="min-w-0 flex-1 font-serif text-[1.75rem] font-semibold leading-tight tracking-tight text-ink">
                {reportTitle}
              </h1>
              <div className="flex shrink-0 items-center gap-1 pt-1">
                <CopyButton label={t("dr.copyReport")} write={copyReport} />
                <WordExportButton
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
              </div>
            </header>
          )}
          {evidenceChunks > 0 && (
            <div className="mb-4 inline-flex items-center gap-2 rounded-md border border-ok/30 bg-ok-soft px-3 py-1.5 text-xs text-ok">
              {t("dr.evidenceAudited", { count: evidenceChunks })}
            </div>
          )}
          {report.length > 0 ? (
            <>
              <Markdown content={report} size="base" references={reportReferences} headingAction={headingAction} />
              {clinicalTrials.length > 0 && (
                <ClinicalTrialCards trials={clinicalTrials} onOpen={reportReferences.onOpen} />
              )}
              {fdaLabels.length > 0 && <FdaLabelCards labels={fdaLabels} />}
              {fdaSafetySnapshots.length > 0 && <FdaSafetyCards snapshots={fdaSafetySnapshots} />}
              <DatabaseEvidenceCards references={facts?.references} />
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
              />
            </>
          ) : (
            <div className="rounded-lg border border-dashed border-line-strong bg-paper p-10 text-center text-sm text-muted">
              {t("dr.reportPlaceholder")}
            </div>
          )}
        </div>
        {outline.length > 1 && (
          <nav className="sticky top-6 hidden w-48 shrink-0 self-start xl:block" aria-label={t("dr.outline")}>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">{t("dr.outline")}</div>
            <ol className="space-y-0.5 border-l border-line">
              {outline.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    onClick={() =>
                      document.getElementById(entry.id)?.scrollIntoView({ block: "start", behavior: "smooth" })
                    }
                    className={cn(
                      "-ml-px block w-full truncate border-l-2 border-transparent py-1 text-left text-xs text-muted hover:border-line-strong hover:text-ink",
                      entry.level === 1 ? "pl-3 font-medium text-ink-2" : "pl-5",
                    )}
                    title={entry.text}
                  >
                    {entry.text}
                  </button>
                </li>
              ))}
            </ol>
          </nav>
        )}
      </div>
    </div>
  );
}
