import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowDown, FlaskConical, Play, Plus, RotateCcw, Square } from "lucide-react";
import { RunHeader } from "@/components/RunHeader";
import { Badge, Button, EmptyState, Kbd, StatTile, cn } from "@/components/ui";
import { api } from "@/lib/api/client";
import { isDemoMode } from "@/lib/demo";
import { reconnectQuery, streamQuery } from "@/lib/sse/stream";
import { useDrStore } from "@/stores/drStore";
import type { QueryRequest } from "@/types/api";
import { runDemoDr } from "./dr/demo";
import { ReportView } from "./dr/report-view";
import { buildReportExport } from "./dr/export";
import { WordExportButton } from "@/features/export/WordExportButton";
import { FollowUpComposer, QuoteSelectionButton, useSelectionQuote } from "./followup/composer";
import { useFollowUps } from "./followup/useFollowUps";
import { isAbortLike, readError } from "@/lib/errors";
import { asRecord } from "@/lib/records";
import { formatCost, formatMs, readNumber } from "./dr/shared";
import { Checkpoint, TimelineEvent } from "./dr/timeline";

const DEFAULT_DR_QUESTION = "What are the recent advances in CRISPR-Cas9 delivery methods for in vivo gene therapy?";

export function DrPage() {
  const { id: routeQueryId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();
  const demo = isDemoMode();
  const {
    timeline,
    agents,
    report,
    stats,
    aggregateStats,
    pendingInteraction,
    done,
    cancelled,
    error,
    reset,
    applyEvent,
    clearPendingInteraction,
    markCancelled,
  } = useDrStore();
  // The quick-search page hands a question over through router state ("open in Deep Research").
  const handedQuestion = readHandedQuestion(location.state);
  const [question, setQuestion] = useState(handedQuestion ?? (demo ? DEFAULT_DR_QUESTION : ""));
  const [tab, setTab] = useState<"timeline" | "report">("timeline");
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [newCount, setNewCount] = useState(0);
  const [userScrolled, setUserScrolled] = useState(false);
  const timelineRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const streamRef = useRef<{ controller: AbortController; queryId: string | null; source: "run" | "reconnect" } | null>(
    null,
  );
  const demoTimers = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  // Research questions are often several sentences; the composer grows with them (up to ~6 lines).
  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (element == null) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 168)}px`;
  }, [question]);

  const isRunning = timeline.length > 0 && !done;
  const succeeded = done && error == null && !cancelled;
  // A run's page shows the run's read-only header; only the blank page has a composer. The route id
  // covers a replay whose events have not arrived yet.
  const hasRun = routeQueryId != null || timeline.length > 0 || done;
  const agentList = useMemo(() => Object.values(agents), [agents]);
  const followUps = useFollowUps(demo ? null : (routeQueryId ?? null));
  const [quote, setQuote] = useState<string | null>(null);
  const followUpInputRef = useRef<HTMLTextAreaElement>(null);
  const reportRef = useRef<HTMLDivElement>(null);
  // A finished report takes follow-ups; text selected in it can be quoted in one.
  const canFollowUp = !demo && routeQueryId != null && done && !isRunning && report.length > 0 && tab === "report";
  const quoteSelection = useSelectionQuote(reportRef, canFollowUp);

  const clearDemoTimers = useCallback(() => {
    for (const timer of demoTimers.current) clearTimeout(timer);
    demoTimers.current = [];
  }, []);

  const stopStream = useCallback(() => {
    streamRef.current?.controller.abort();
    streamRef.current = null;
    clearDemoTimers();
  }, [clearDemoTimers]);

  const resetView = useCallback(() => {
    setTab("timeline");
    setExpanded(new Set());
    setNewCount(0);
    setUserScrolled(false);
    setQuote(null);
  }, []);

  const handleStreamEvent = useCallback(
    (event: { type: string; data: unknown }) => {
      const data = asRecord(event.data);
      if (typeof data.queryId === "string" && streamRef.current != null) {
        streamRef.current.queryId = data.queryId;
        if (streamRef.current.source === "run" && routeQueryId !== data.queryId) {
          navigate(`/dr/${data.queryId}`, { replace: true });
        }
      }
      applyEvent(event);
    },
    [applyEvent, navigate, routeQueryId],
  );

  const applyStreamFailure = useCallback(
    (err: unknown) => {
      if (isAbortLike(err)) return;
      applyEvent({ type: "error", data: { message: readError(err) } });
    },
    [applyEvent],
  );

  // The base route is a fresh draft: /dr/:id → /dr keeps this component instance, so the question
  // of the run just viewed is cleared here rather than by a remount.
  useEffect(() => {
    if (routeQueryId != null) return;
    stopStream();
    reset();
    resetView();
    setQuestion(handedQuestion ?? (demo ? DEFAULT_DR_QUESTION : ""));
  }, [demo, handedQuestion, reset, resetView, routeQueryId, stopStream]);

  useEffect(() => {
    if (demo || routeQueryId == null || streamRef.current?.queryId === routeQueryId) return;
    const controller = new AbortController();
    streamRef.current = { controller, queryId: routeQueryId, source: "reconnect" };
    reset();
    resetView();
    // The SSE replay does not carry the question; show the run's real question instead of the input's last value.
    let cancelled = false;
    void api
      .getQuery(routeQueryId)
      .then((query) => {
        if (!cancelled) setQuestion(query.question);
      })
      .catch(() => undefined);
    void reconnectQuery(routeQueryId, undefined, {
      signal: controller.signal,
      onEvent: handleStreamEvent,
    })
      .catch(applyStreamFailure)
      .finally(() => {
        if (streamRef.current?.controller === controller) streamRef.current = null;
      });
    return () => {
      cancelled = true;
      if (streamRef.current?.controller === controller) {
        controller.abort();
        streamRef.current = null;
      }
    };
  }, [applyStreamFailure, demo, handleStreamEvent, reset, resetView, routeQueryId]);

  useEffect(() => stopStream, [stopStream]);

  // Follow the live stream unless the user scrolled up; then count only events that actually arrived.
  const seenTimelineLength = useRef(0);
  useEffect(() => {
    const arrived = timeline.length - seenTimelineLength.current;
    seenTimelineLength.current = timeline.length;
    if (tab !== "timeline") return;
    if (userScrolled) {
      if (arrived > 0 && !done) setNewCount((current) => current + arrived);
      return;
    }
    timelineRef.current?.scrollTo({ top: timelineRef.current.scrollHeight });
  }, [done, tab, timeline.length, userScrolled]);

  // Once the report exists and the run is over, the report is what the user came for.
  useEffect(() => {
    if (done && report.length > 0) setTab("report");
  }, [done, report.length]);

  const startResearch = useCallback(() => {
    const trimmed = question.trim();
    if (trimmed.length === 0 || isRunning) return;
    stopStream();
    reset();
    resetView();

    if (demo) {
      runDemoDr(trimmed, handleStreamEvent, demoTimers.current);
      return;
    }

    const controller = new AbortController();
    streamRef.current = { controller, queryId: null, source: "run" };
    const body: QueryRequest = { question: trimmed, searchMode: "deep_research", listOnly: false, fresh: false };
    void streamQuery(body, { signal: controller.signal, onEvent: handleStreamEvent })
      .catch(applyStreamFailure)
      .finally(() => {
        if (streamRef.current?.controller === controller) streamRef.current = null;
      });
  }, [applyStreamFailure, demo, handleStreamEvent, isRunning, question, reset, resetView, stopStream]);

  const cancelResearch = useCallback(() => {
    const activeId = routeQueryId ?? streamRef.current?.queryId;
    clearDemoTimers();
    streamRef.current?.controller.abort();
    streamRef.current = null;
    if (activeId != null && !demo) {
      void api.cancelQuery(activeId).catch((err) => applyEvent({ type: "error", data: { message: readError(err) } }));
    }
    markCancelled();
  }, [applyEvent, clearDemoTimers, demo, markCancelled, routeQueryId]);

  // A failed run continues after its last completed stage, then the page follows the resumed stream.
  const resumeResearch = useCallback(() => {
    const activeId = routeQueryId ?? streamRef.current?.queryId;
    if (activeId == null || demo) return;
    stopStream();
    void api
      .resumeDr(activeId)
      .then(() => {
        const controller = new AbortController();
        streamRef.current = { controller, queryId: activeId, source: "reconnect" };
        reset();
        setTab("timeline");
        return reconnectQuery(activeId, undefined, { signal: controller.signal, onEvent: handleStreamEvent }).finally(
          () => {
            if (streamRef.current?.controller === controller) streamRef.current = null;
          },
        );
      })
      .catch(applyStreamFailure);
  }, [applyStreamFailure, demo, handleStreamEvent, reset, routeQueryId, stopStream]);

  const respond = useCallback(
    (option: string, freeText?: string) => {
      if (pendingInteraction == null) return;
      if (demo) {
        clearPendingInteraction();
        return;
      }
      const activeId = routeQueryId ?? streamRef.current?.queryId;
      if (activeId == null) return;
      void api
        .respondToDr(activeId, pendingInteraction.interactionId, { selectedOptions: [option], freeText })
        .then(clearPendingInteraction)
        .catch((err) => applyEvent({ type: "error", data: { message: readError(err) } }));
    },
    [applyEvent, clearPendingInteraction, demo, pendingInteraction, routeQueryId],
  );

  const onTimelineScroll = () => {
    const el = timelineRef.current;
    if (el == null) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setUserScrolled(!atBottom);
    if (atBottom) setNewCount(0);
  };

  const canResume = error != null && !isRunning && !demo && (routeQueryId ?? streamRef.current?.queryId) != null;
  const durationMs = readNumber(stats?.totalDurationMs) || aggregateStats.totalDurationMs;
  const cost = readNumber(stats?.estimatedCost) || aggregateStats.estimatedCost;
  const tokensIn = readNumber(stats?.totalInputTokens) || aggregateStats.totalInputTokens;

  return (
    <div className="flex h-full min-w-0 flex-col bg-surface">
      <div className={cn("border-b border-line px-4 sm:px-6", hasRun ? "py-2" : "py-4")}>
        <div className="mx-auto max-w-4xl">
          {!hasRun ? (
            <div className="rounded-xl border border-line-strong/70 bg-surface shadow-card focus-within:border-accent/60 focus-within:ring-4 focus-within:ring-accent-soft">
              <div className="flex items-start gap-2 px-4 pt-3">
                <FlaskConical size={18} className="mt-0.5 shrink-0 text-faint" />
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      startResearch();
                    }
                  }}
                  placeholder={t("dr.question")}
                  aria-label={t("dr.question")}
                  className="min-h-6 min-w-0 flex-1 resize-none border-0 bg-transparent py-0.5 text-[15px] leading-6 text-ink outline-none placeholder:text-faint"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2 px-3 pb-2.5 pt-2">
                <span className="min-w-0 truncate text-[11px] text-faint">{t("dr.composerHint")}</span>
                <div className="ml-auto flex items-center gap-2">
                  <span className="hidden items-center gap-1 text-[11px] text-faint md:flex">
                    <Kbd>⏎</Kbd> {t("common.start")}
                  </span>
                  <Button variant="primary" icon={Play} onClick={startResearch} disabled={question.trim().length === 0}>
                    {t("common.start")}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <RunHeader
              icon={FlaskConical}
              question={question}
              placeholder={t("dr.question")}
              summary={
                <span className="font-mono">
                  {formatMs(durationMs)} · {formatCost(cost)} · {agentList.length} {t("dr.agents")} ·{" "}
                  {tokensIn.toLocaleString()} {t("dr.tokensIn")}
                </span>
              }
              details={
                <>
                  <StatTile label={t("dr.statDuration")} value={formatMs(durationMs)} className="min-w-24 py-1.5" />
                  <StatTile label={t("dr.statCost")} value={formatCost(cost)} className="min-w-24 py-1.5" />
                  <StatTile label={t("dr.statAgents")} value={agentList.length} className="min-w-20 py-1.5" />
                  <StatTile
                    label={t("dr.statTokensIn")}
                    value={tokensIn.toLocaleString()}
                    className="min-w-28 py-1.5"
                  />
                </>
              }
              actions={
                <>
                  {isRunning && (
                    <Badge tone="accent">
                      <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-accent animate-pulse-dot" />
                      {t("dr.running")}
                    </Badge>
                  )}
                  {succeeded && <Badge tone="ok">{t("dr.done")}</Badge>}
                  {cancelled && error == null && <Badge tone="neutral">{t("dr.cancelled")}</Badge>}
                  {error != null && (
                    <Badge tone="danger" title={error} className="max-w-xs">
                      {error}
                    </Badge>
                  )}
                  {canResume && (
                    <Button variant="soft" icon={RotateCcw} onClick={resumeResearch}>
                      {t("dr.resume")}
                    </Button>
                  )}
                  {!isRunning && report.length > 0 && (
                    <WordExportButton
                      disabled={followUps.running}
                      build={() =>
                        buildReportExport({
                          question,
                          report,
                          timeline,
                          followUps: followUps.turns,
                          followUpEvidence: followUps.evidence,
                          followUpHeading: (asked) => t("export.followUpHeading", { question: asked }),
                        })
                      }
                    />
                  )}
                  {isRunning ? (
                    <Button variant="secondary" icon={Square} onClick={cancelResearch}>
                      {t("common.cancel")}
                    </Button>
                  ) : (
                    <Button variant="soft" icon={Plus} onClick={() => navigate("/dr")}>
                      {t("dr.newResearch")}
                    </Button>
                  )}
                </>
              }
            />
          )}
        </div>
      </div>

      {hasRun ? (
        <>
          <div className="flex border-b border-line px-4 sm:px-6">
            <div className="mx-auto flex w-full max-w-4xl">
              <TabButton active={tab === "timeline"} onClick={() => setTab("timeline")}>
                {t("dr.timeline")}
                <span className="ml-1.5 font-mono text-[10px] text-faint">{timeline.length}</span>
              </TabButton>
              <TabButton active={tab === "report"} onClick={() => setTab("report")}>
                {t("dr.report")}
                {report.length > 0 && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-ok" />}
              </TabButton>
            </div>
          </div>

          {tab === "timeline" ? (
            <div ref={timelineRef} onScroll={onTimelineScroll} className="relative min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto max-w-4xl px-4 py-5 sm:px-6">
                {pendingInteraction != null && <Checkpoint interaction={pendingInteraction} onRespond={respond} />}
                {timeline.map((event) => (
                  <TimelineEvent
                    key={event.seq}
                    event={event}
                    expanded={expanded.has(event.seq)}
                    toggle={() =>
                      setExpanded((current) => {
                        const next = new Set(current);
                        if (next.has(event.seq)) next.delete(event.seq);
                        else next.add(event.seq);
                        return next;
                      })
                    }
                  />
                ))}
              </div>
              {userScrolled && newCount > 0 && (
                <Button
                  variant="primary"
                  icon={ArrowDown}
                  onClick={() => {
                    timelineRef.current?.scrollTo({ top: timelineRef.current.scrollHeight });
                    setUserScrolled(false);
                    setNewCount(0);
                  }}
                  className="absolute bottom-4 right-6 rounded-full shadow-float"
                >
                  {t("dr.newUpdates", { count: newCount })}
                </Button>
              )}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <ReportView
                question={question}
                report={report}
                timeline={timeline}
                scrollRef={reportRef}
                followUps={followUps.turns}
                followUpEvidence={followUps.evidence}
                onRegenerateFollowUp={followUps.regenerate}
                followUpBusy={followUps.running}
              />
              {canFollowUp && (
                <div className="border-t border-line px-4 py-3 sm:px-6">
                  <div className="mx-auto max-w-6xl">
                    <FollowUpComposer
                      className="max-w-[76ch]"
                      textareaRef={followUpInputRef}
                      quote={quote}
                      onClearQuote={() => setQuote(null)}
                      onAsk={followUps.ask}
                      running={followUps.running}
                      onCancel={() => {
                        const turn = followUps.turns.findLast((item) => item.status === "running");
                        if (turn != null) followUps.cancel(turn);
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
          <QuoteSelectionButton
            selection={quoteSelection.selection}
            onQuote={(text) => {
              setQuote(text);
              quoteSelection.clear();
              followUpInputRef.current?.focus();
            }}
          />
        </>
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <EmptyState icon={FlaskConical} title={t("dr.emptyTitle")} description={t("dr.emptyDesc")} />
        </div>
      )}
    </div>
  );
}

function readHandedQuestion(state: unknown): string | null {
  const record = asRecord(state);
  return typeof record.question === "string" && record.question.trim().length > 0 ? record.question : null;
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "-mb-px flex items-center border-b-2 px-3 py-2.5 text-xs font-medium transition-colors",
        active ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}
