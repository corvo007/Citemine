import { memo, useEffect, useState, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { StatTile } from "@/Components/Ui";
import type { FeedbackState } from "@/Features/Feedback/useFeedback";
import type { CitedEvidence } from "@/Lib/References";
import { runElapsedMs, useDrStore } from "@/Stores/DrStore";
import type { FollowUpTurn } from "@/Pages/FollowUp/Turn";
import { ReportView } from "./ReportView";
import { ResearchNotesView } from "./ResearchNotes";
import { formatCost, formatMs } from "./RunFormat";
import { countAgentRuns } from "./TimelineModel";

function useLiveDrStats(isRunning: boolean, lostWhileRunning: boolean) {
  const { clock, estimatedCost, totalInputTokens, agentRuns } = useDrStore(
    useShallow((s) => ({
      clock: s.clock,
      estimatedCost: s.aggregateStats.estimatedCost,
      totalInputTokens: s.aggregateStats.totalInputTokens,
      agentRuns: countAgentRuns(s.timeline, s.notes),
    })),
  );
  // A running run's time keeps counting between its events; isolated here so DrPage does not re-render every second.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);
  const durationMs = runElapsedMs(clock, isRunning || lostWhileRunning ? now : undefined);
  return { durationMs, cost: estimatedCost, tokensIn: totalInputTokens, agentRuns };
}

/** One-line run summary in the DR header; subscribes only to clock, stats, and agent count. */
export const DrRunSummary = memo(function DrRunSummary({
  isRunning,
  lostWhileRunning,
}: {
  isRunning: boolean;
  lostWhileRunning: boolean;
}) {
  const { t } = useTranslation();
  const { durationMs, cost, tokensIn, agentRuns } = useLiveDrStats(isRunning, lostWhileRunning);
  return (
    <span className="font-mono">
      {formatMs(durationMs)} · {formatCost(cost)} · {agentRuns} {t("dr.agents")} · {tokensIn.toLocaleString()}{" "}
      {t("dr.tokensIn")}
    </span>
  );
});

/** Expanded stat tiles in the DR header; shares the isolated clock subscription. */
export const DrRunDetails = memo(function DrRunDetails({
  isRunning,
  lostWhileRunning,
}: {
  isRunning: boolean;
  lostWhileRunning: boolean;
}) {
  const { t } = useTranslation();
  const { durationMs, cost, tokensIn, agentRuns } = useLiveDrStats(isRunning, lostWhileRunning);
  return (
    <>
      <StatTile label={t("dr.statDuration")} value={formatMs(durationMs)} className="min-w-24 py-1.5" />
      <StatTile label={t("dr.statCost")} value={formatCost(cost)} className="min-w-24 py-1.5" />
      <StatTile label={t("dr.statAgents")} value={agentRuns} className="min-w-20 py-1.5" />
      <StatTile label={t("dr.statTokensIn")} value={tokensIn.toLocaleString()} className="min-w-28 py-1.5" />
    </>
  );
});

/** Store-connected research notes tab so `DrPage` does not subscribe to `notes` or `timeline` arrays. */
export const DrResearchNotesSection = memo(function DrResearchNotesSection({
  running,
  onViewTimeline,
}: {
  running: boolean;
  onViewTimeline: () => void;
}) {
  const { timeline, notes } = useDrStore(useShallow((s) => ({ timeline: s.timeline, notes: s.notes })));
  return <ResearchNotesView timeline={timeline} notes={notes} running={running} onViewTimeline={onViewTimeline} />;
});

/** Store-connected report tab so streaming `answer_delta` into `report` does not re-render `DrPage`. */
export const DrReportSection = memo(function DrReportSection({
  question,
  title,
  scrollRef,
  followUps,
  followUpEvidence,
  onRegenerateFollowUp,
  feedback,
  followUpBusy,
  running,
  onViewTimeline,
  mentionedPapers,
  followUpBox,
}: {
  question: string;
  title: string | null;
  scrollRef: RefObject<HTMLDivElement | null>;
  followUps: FollowUpTurn[];
  followUpEvidence: CitedEvidence[];
  onRegenerateFollowUp: (turn: FollowUpTurn) => void;
  feedback: FeedbackState;
  followUpBusy: boolean;
  running: boolean;
  onViewTimeline: () => void;
  mentionedPapers: string[];
  followUpBox: ReactNode;
}) {
  const { report, timeline } = useDrStore(useShallow((s) => ({ report: s.report, timeline: s.timeline })));
  return (
    <ReportView
      question={question}
      title={title}
      report={report}
      timeline={timeline}
      scrollRef={scrollRef}
      followUps={followUps}
      followUpEvidence={followUpEvidence}
      onRegenerateFollowUp={onRegenerateFollowUp}
      feedback={feedback}
      followUpBusy={followUpBusy}
      running={running}
      onViewTimeline={onViewTimeline}
      mentionedPapers={mentionedPapers}
      followUpBox={followUpBox}
    />
  );
});
