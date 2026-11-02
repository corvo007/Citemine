import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FlaskConical, Play, RefreshCw } from "lucide-react";
import { ErrorNotice } from "@/Components/ErrorNotice";
import { SettingsLink } from "@/Components/SettingsLink";
import { RunHeader } from "@/Components/RunHeader";
import { Button, EmptyState, Kbd, StatTile, cn } from "@/Components/Ui";
import { ApiError, api } from "@/Lib/Api/Client";
import { isDemoMode } from "@/Lib/Demo";
import { runRefusalSection } from "@/Lib/RunRefusal";
import { isImeKey } from "@/Lib/Platform";
import { reconnectQuery, streamQuery } from "@/Lib/Sse/Stream";
import { useRunRecovery } from "@/Lib/Sse/useRunRecovery";
import { useRunStream } from "@/Lib/Sse/useRunStream";
import type { SseEnvelope } from "@/Lib/Sse/Events";
import { runElapsedMs, useDrStore } from "@/Stores/DrStore";
import type { QueryRequest } from "@/Lib/Api/Types";
import { runDemoDr } from "./Dr/Demo";
import { ReportView } from "./Dr/ReportView";
import { ResearchNotesView } from "./Dr/ResearchNotes";
import { RunActions, RunEndNotice, runPhase } from "./Dr/RunControls";
import { FollowUpComposer, QuoteSelectionButton, useSelectionQuote } from "./FollowUp/Composer";
import { useFollowUps } from "./FollowUp/useFollowUps";
import { isAbortLike, readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import { asRecord } from "@/Lib/Records";
import { formatCost, formatMs } from "./Dr/Shared";
import { Checkpoint, RunTimeline } from "./Dr/Timeline";
import { buildTimeline } from "./Dr/TimelineModel";

const DEFAULT_DR_QUESTION = "What are the recent advances in CRISPR-Cas9 delivery methods for in vivo gene therapy?";

export function DrPage() {
  const { id: routeQueryId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();
  const demo = isDemoMode();
  const {
    title,
    timeline,
    notes,
    unattributedNotes,
    report,
    aggregateStats,
    clock,
    lastSeq,
    pendingInteraction,
    done,
    cancelled,
    stopReason,
    error,
    resumable,
    connectionError,
    connectionRetryable,
    reset,
    applyEvent,
    applyReplay,
    clearPendingInteraction,
    markCancelled,
    failConnection,
  } = useDrStore();
  // The quick-search page hands a question over through router state ("open in Deep Research").
  const handedQuestion = readHandedQuestion(location.state);
  const [question, setQuestion] = useState(handedQuestion ?? (demo ? DEFAULT_DR_QUESTION : ""));
  const [tab, setTab] = useState<"timeline" | "notes" | "report">("timeline");
  const [userScrolled, setUserScrolled] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  // A checkpoint answer, a cancel or a resume that the backend refused; the run stays as it was.
  const [actionError, setActionError] = useState<UiMessage | null>(null);
  // The user stopped the run and the page waits for the backend's word on how it ended.
  const [stopping, setStopping] = useState(false);
  const timelineRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const demoTimers = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  // Research questions are often several sentences; the composer grows with them (up to ~6 lines).
  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (element == null) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 168)}px`;
  }, [question]);

  const isRunning = timeline.length > 0 && !done;
  const succeeded = done && error == null && connectionError == null && !cancelled;
  const refusalSection = runRefusalSection(connectionError);
  const actionRefusalSection = runRefusalSection(actionError);
  // A running run's time keeps counting between its events.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);
  // A run's page shows the run's read-only header; only the blank page has a composer. The route id
  // covers a replay whose events have not arrived yet.
  const hasRun = routeQueryId != null || timeline.length > 0 || done;
  const blocks = useMemo(() => buildTimeline(timeline, notes), [timeline, notes]);
  // Agent runs, as the timeline shows them: an agent that runs twice (a second revision) is two cards.
  const agentRuns = useMemo(() => blocks.filter((block) => block.kind === "agent").length, [blocks]);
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

  // The stream failed, not the run: the page stops following it and offers to load it again.
  const applyStreamFailure = useCallback(
    (err: unknown) => {
      if (isAbortLike(err)) return;
      setLoadingHistory(false);
      failConnection(readError(err), err instanceof ApiError && err.unreachable);
    },
    [failConnection],
  );
  const cancelRun = useCallback((queryId: string) => api.cancelQuery(queryId), []);
  const {
    open: openStream,
    owns: ownsStream,
    stop,
    follow,
    identify,
    cancel,
  } = useRunStream(applyStreamFailure, cancelRun);

  const stopStream = useCallback(() => {
    stop();
    clearDemoTimers();
  }, [clearDemoTimers, stop]);

  const resetView = useCallback(() => {
    setTab("timeline");
    setUserScrolled(false);
    setQuote(null);
    setActionError(null);
    setStopping(false);
    setLoadingHistory(false);
  }, []);

  const handleReplay = useCallback(
    (events: readonly SseEnvelope[], controller?: AbortController) => {
      if (controller != null && !ownsStream(controller)) return;
      applyReplay(events);
      setLoadingHistory(false);
      // A finished timeline opens for reading; a running one jumps straight to its current state.
      setUserScrolled(events.at(-1)?.type === "done");
    },
    [applyReplay, ownsStream],
  );

  const handleStreamEvent = useCallback(
    (event: { type: string; data: unknown }, controller?: AbortController) => {
      if (controller != null) {
        const eventQueryId = asRecord(event.data).queryId;
        if (typeof eventQueryId !== "string") {
          if (!ownsStream(controller)) return;
        } else {
          if (!identify(controller, eventQueryId)) return;
          if (openStream.current?.source === "run" && routeQueryId !== eventQueryId) {
            navigate(`/dr/${eventQueryId}`, { replace: true });
          }
        }
      }
      if (event.type === "done" || event.type === "error") setLoadingHistory(false);
      applyEvent(event);
    },
    [applyEvent, identify, navigate, openStream, ownsStream, routeQueryId],
  );

  // Following the run again (its stream was lost) asks only for the events after the page's last one,
  // applies them in one update and keeps the view: the open tab, the scroll position and a checkpoint
  // answer being typed.
  const recoverRun = useCallback(() => {
    if (routeQueryId == null) return;
    const id = routeQueryId;
    const afterSeq = lastSeq;
    follow("reconnect", id, (controller) =>
      reconnectQuery(id, afterSeq, {
        signal: controller.signal,
        onEvent: (event) => handleStreamEvent(event, controller),
        onReplay: (events) => {
          if (!ownsStream(controller)) return;
          applyReplay(events, afterSeq);
          setLoadingHistory(false);
        },
      }),
    );
  }, [applyReplay, follow, handleStreamEvent, lastSeq, ownsStream, routeQueryId]);
  useRunRecovery(
    !demo && routeQueryId != null && (!done || connectionError != null),
    connectionError,
    connectionRetryable,
    recoverRun,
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
    if (demo || routeQueryId == null || openStream.current?.queryId === routeQueryId) return;
    clearDemoTimers();
    reset();
    resetView();
    setLoadingHistory(true);
    // The SSE replay does not carry the question; show the run's real question, never the last run's
    // (the header shows its placeholder until it loads).
    setQuestion("");
    let cancelled = false;
    void api
      .getQuery(routeQueryId)
      .then((query) => {
        if (!cancelled) setQuestion(query.question);
      })
      .catch(() => undefined);
    const controller = follow("reconnect", routeQueryId, (stream) =>
      reconnectQuery(routeQueryId, undefined, {
        signal: stream.signal,
        onEvent: (event) => handleStreamEvent(event, stream),
        onReplay: (events) => handleReplay(events, stream),
      }),
    );
    return () => {
      cancelled = true;
      if (ownsStream(controller)) stop();
    };
  }, [
    clearDemoTimers,
    demo,
    follow,
    handleReplay,
    handleStreamEvent,
    openStream,
    ownsStream,
    reset,
    resetView,
    routeQueryId,
    stop,
  ]);

  useEffect(() => stopStream, [stopStream]);

  // Follow the live stream unless the user scrolled up to read; a finished run is for reading and stays put.
  useEffect(() => {
    if (tab !== "timeline" || userScrolled || !isRunning) return;
    timelineRef.current?.scrollTo({ top: timelineRef.current.scrollHeight });
  }, [isRunning, tab, timeline.length, userScrolled]);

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

    const body: QueryRequest = { question: trimmed, searchMode: "deep_research", listOnly: false, fresh: false };
    follow("run", null, (controller) =>
      streamQuery(body, { signal: controller.signal, onEvent: (event) => handleStreamEvent(event, controller) }),
    );
  }, [demo, follow, handleStreamEvent, isRunning, question, reset, resetView, stopStream]);

  // A stopped run is read back once the backend has it: why it ended and whether it can resume. A run
  // cancelled before its id arrived is cancelled once it does, even if the page has moved on.
  const cancelResearch = useCallback(() => {
    clearDemoTimers();
    if (demo || routeQueryId == null) {
      if (!demo) cancel(null)?.catch((err: unknown) => setActionError(readError(err)));
      markCancelled();
      return;
    }
    setStopping(true);
    void cancel(routeQueryId)?.then(recoverRun, (err: unknown) => {
      setActionError(readError(err));
      recoverRun();
    });
  }, [cancel, clearDemoTimers, demo, markCancelled, recoverRun, routeQueryId]);

  // A failed or cancelled run continues after its last completed stage, then the page follows the
  // resumed stream. A refusal (the run changed since the page read it) leaves the page as it was.
  const resumeResearch = useCallback(() => {
    const activeId = routeQueryId ?? openStream.current?.queryId;
    if (activeId == null || demo) return;
    setActionError(null);
    setStopping(false);
    follow("reconnect", activeId, (controller) =>
      api.resumeDr(activeId).then(
        () => {
          if (!ownsStream(controller)) return;
          reset();
          setTab("timeline");
          setLoadingHistory(true);
          return reconnectQuery(activeId, undefined, {
            signal: controller.signal,
            onEvent: (event) => handleStreamEvent(event, controller),
            onReplay: (events) => handleReplay(events, controller),
          });
        },
        (err: unknown) => {
          if (ownsStream(controller)) setActionError(readError(err));
        },
      ),
    );
  }, [demo, follow, handleReplay, handleStreamEvent, openStream, ownsStream, reset, routeQueryId]);

  const respond = useCallback(
    (option: string, freeText?: string) => {
      if (pendingInteraction == null) return;
      if (demo) {
        clearPendingInteraction();
        return;
      }
      const activeId = routeQueryId ?? openStream.current?.queryId;
      if (activeId == null) return;
      void api
        .respondToDr(activeId, pendingInteraction.interactionId, { selectedOptions: [option], freeText })
        .then(() => {
          setActionError(null);
          clearPendingInteraction();
        })
        .catch((err) => setActionError(readError(err)));
    },
    [clearPendingInteraction, demo, openStream, pendingInteraction, routeQueryId],
  );

  // Leaving the bottom stops following whoever scrolled; only the user's own scroll back resumes it,
  // not a list or page find placing something near the bottom.
  const userScrollAt = useRef(-Infinity);
  const noteUserScroll = () => {
    userScrollAt.current = performance.now();
  };
  const onTimelineScroll = () => {
    const el = timelineRef.current;
    if (el == null) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight >= 80) setUserScrolled(true);
    else if (performance.now() - userScrollAt.current < 1000) setUserScrolled(false);
  };

  const phase = runPhase({ done, cancelled, stopReason, error }, { running: isRunning, stopping, succeeded });
  const ended = phase === "failed" || phase === "cancelled" || phase === "interrupted";
  const canResume = !demo && (routeQueryId ?? openStream.current?.queryId) != null;
  // A run whose stream was lost keeps the time it had reached (the clock's last tick) until the page
  // has it back, rather than dropping to its last event.
  const lostWhileRunning = connectionRetryable && !cancelled && error == null;
  const durationMs = runElapsedMs(clock, isRunning || lostWhileRunning ? now : undefined);
  const { estimatedCost: cost, totalInputTokens: tokensIn } = aggregateStats;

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
                    if (event.key === "Enter" && !event.shiftKey && !isImeKey(event.nativeEvent)) {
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
              title={title}
              placeholder={t("dr.question")}
              summary={
                <span className="font-mono">
                  {formatMs(durationMs)} · {formatCost(cost)} · {agentRuns} {t("dr.agents")} ·{" "}
                  {tokensIn.toLocaleString()} {t("dr.tokensIn")}
                </span>
              }
              details={
                <>
                  <StatTile label={t("dr.statDuration")} value={formatMs(durationMs)} className="min-w-24 py-1.5" />
                  <StatTile label={t("dr.statCost")} value={formatCost(cost)} className="min-w-24 py-1.5" />
                  <StatTile label={t("dr.statAgents")} value={agentRuns} className="min-w-20 py-1.5" />
                  <StatTile
                    label={t("dr.statTokensIn")}
                    value={tokensIn.toLocaleString()}
                    className="min-w-28 py-1.5"
                  />
                </>
              }
              actions={
                <RunActions
                  key={routeQueryId ?? ""}
                  phase={phase}
                  onStop={cancelResearch}
                  onNewResearch={() => navigate("/dr")}
                />
              }
            />
          )}
        </div>
      </div>

      {hasRun ? (
        <>
          <div data-find-anchor className="flex border-b border-line px-4 sm:px-6">
            <div className="mx-auto flex w-full max-w-4xl">
              <TabButton active={tab === "timeline"} onClick={() => setTab("timeline")}>
                {t("dr.timeline")}
                <span className="ml-1.5 font-mono text-[10px] text-faint">{timeline.length}</span>
              </TabButton>
              <TabButton active={tab === "notes"} onClick={() => setTab("notes")}>
                {t("dr.researchNotes")}
              </TabButton>
              <TabButton active={tab === "report"} onClick={() => setTab("report")}>
                {t("dr.report")}
                {report.length > 0 && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-ok" />}
              </TabButton>
            </div>
          </div>

          {(ended || connectionError != null || actionError != null) && (
            <div className="px-4 pt-4 sm:px-6">
              <div className="mx-auto max-w-4xl space-y-2">
                {ended && (
                  <RunEndNotice
                    error={error}
                    stopReason={stopReason}
                    resumable={resumable}
                    onResume={canResume ? resumeResearch : null}
                  />
                )}
                {connectionError != null && refusalSection != null ? (
                  // Refused before it started: settings it needs are missing, which only Settings can fix.
                  <ErrorNotice title={t("settings.runRefusedTitle")} message={connectionError}>
                    <SettingsLink section={refusalSection} />
                  </ErrorNotice>
                ) : connectionError != null && (
                  <ErrorNotice title={t("errors.runStateTitle")} message={connectionError}>
                    {/* A run that never started has nothing to load again; it is started again instead. */}
                    {routeQueryId != null ? (
                      <Button variant="soft" icon={RefreshCw} onClick={recoverRun}>
                        {t("errors.reconnect")}
                      </Button>
                    ) : (
                      <Button variant="soft" icon={RefreshCw} onClick={startResearch}>
                        {t("common.retry")}
                      </Button>
                    )}
                  </ErrorNotice>
                )}
                {actionError != null && (
                  <ErrorNotice title={t("errors.actionFailed")} message={actionError}>
                    {actionRefusalSection != null && <SettingsLink section={actionRefusalSection} />}
                  </ErrorNotice>
                )}
              </div>
            </div>
          )}

          {tab === "timeline" ? (
            // The agent cards' step lists scroll this box themselves and place their rows where they
            // said: no scroll anchoring (Chromium), which would move it again for the room a list adds
            // above the view, past the list (find's first match in a closed card, #12).
            <div
              ref={timelineRef}
              onScroll={onTimelineScroll}
              onWheel={noteUserScroll}
              onTouchMove={noteUserScroll}
              onPointerDown={noteUserScroll}
              onKeyDown={noteUserScroll}
              className="min-h-0 flex-1 overflow-y-auto px-4 [overflow-anchor:none] sm:px-6"
            >
              <div className="mx-auto max-w-4xl py-5">
                {loadingHistory && (
                  <p role="status" className="py-6 text-center text-sm text-muted">
                    {t("common.loading")}
                  </p>
                )}
                {pendingInteraction != null && <Checkpoint interaction={pendingInteraction} onRespond={respond} />}
                <RunTimeline blocks={blocks} unattributedNotes={unattributedNotes} finished={done} />
              </div>
            </div>
          ) : tab === "notes" ? (
            <div className="min-h-0 flex-1">
              <ResearchNotesView timeline={timeline} notes={notes} finished={done} />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <ReportView
                question={question}
                title={title}
                report={report}
                timeline={timeline}
                scrollRef={reportRef}
                followUps={followUps.turns}
                followUpEvidence={followUps.evidence}
                onRegenerateFollowUp={followUps.regenerate}
                followUpBusy={followUps.running}
              />
              {canFollowUp && (
                // On a phone, while the composer is only its floating pill, the bar folds to nothing.
                <div className="border-t border-line px-4 py-3 sm:px-6 max-sm:has-[[data-follow-up-pill]]:border-0 max-sm:has-[[data-follow-up-pill]]:py-0">
                  <div className="mx-auto max-w-4xl">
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
