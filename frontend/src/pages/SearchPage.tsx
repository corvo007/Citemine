import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FlaskConical, Loader2, RefreshCw } from "lucide-react";
import { api } from "@/lib/api/client";
import { isDemoMode } from "@/lib/demo";
import { reconnectQuery, regenerateQuery, streamQuery } from "@/lib/sse/stream";
import { useRunRecovery } from "@/lib/sse/useRunRecovery";
import { progressDetailMessage, statusDetailMessage } from "@/lib/progress";
import { useQueryStore, type EvidenceEvent } from "@/stores/queryStore";
import { useLibraryStore } from "@/stores/libraryStore";
import { defaultTargetLibrary, libraryLabel } from "@/lib/libraries";
import type { QueryRequest } from "@/types/api";
import { FOCUS_SEARCH_EVENT } from "@/Layout";
import { Markdown } from "@/components/Markdown";
import { Badge, Button } from "@/components/ui";
import { ErrorNotice } from "@/components/ErrorNotice";
import { buildCitedDocument, citedPapers, titleFromQuestion } from "@/features/export/document";
import { copyExportDocument } from "@/features/export/clipboard";
import { CopyButton } from "@/features/export/CopyButton";
import { stripLeadingTitle } from "@/lib/outline";
import { SourceInspector, sourceFromEvidence } from "@/components/SourceInspector";
import { IdleState, modeLabelKey, type QuickSearchMode } from "./search/components";
import { RunStatusPanel, formatElapsed } from "./search/run-status";
import { SearchRunHeader } from "./search/run-header";
import { buildSearchExport } from "./search/export";
import { CitationExportMenu } from "@/features/export/CitationExportMenu";
import { SearchComposer } from "./search/composer";
import { EvidencePanel, type EvidenceFilter } from "./search/evidence-panel";
import { FollowUpThread, RegenerateButton } from "./followup/FollowUpThread";
import { FollowUpComposer, QuoteSelectionButton, useSelectionQuote } from "./followup/composer";
import { useFollowUps } from "./followup/useFollowUps";
import { isAbortLike, readError } from "@/lib/errors";
import { messageText, type UiMessage } from "@/lib/i18n/message";
import { asRecord } from "@/lib/records";
import { runDemoSearch } from "./search/demo";

type DrawerSetter = (drawer: { open: boolean; title: string; content: ReactNode }) => void;

const DEFAULT_QUESTION = "BTK inhibitors in CLL treatment outcomes";

export function SearchPage() {
  const { id: routeQueryId } = useParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { setDrawer } = useOutletContext<{ setDrawer: DrawerSetter }>();
  const demo = isDemoMode();
  const { queryId, title, statusStep, statusDetail: statusMessage, evidence, answer, done, cancelled, error, reset, applyEvent } =
    useQueryStore();
  const statusDetail = messageText(statusMessage);
  const { connectionError, failConnection } = useQueryStore();
  const libraries = useLibraryStore((state) => state.libraries);
  const loadLibraries = useLibraryStore((state) => state.load);
  // Scope is chosen per search: every library by default, or one. Online papers need a home.
  const [scopeLibraryId, setScopeLibraryId] = useState<string | null>(null);
  const [ingestLibraryId, setIngestLibraryId] = useState<string | null>(null);
  useEffect(() => {
    if (!demo && libraries.length === 0) void loadLibraries();
  }, [demo, libraries.length, loadLibraries]);
  useEffect(() => {
    if (ingestLibraryId == null && libraries.length > 0) setIngestLibraryId(defaultTargetLibrary(libraries));
  }, [ingestLibraryId, libraries]);
  const [question, setQuestion] = useState(demo ? DEFAULT_QUESTION : "");
  const [searchMode, setSearchMode] = useState<QuickSearchMode>("hybrid");
  const needsIngestTarget = searchMode !== "local" && scopeLibraryId == null;
  const ingestTarget = scopeLibraryId ?? ingestLibraryId;
  const [statusLines, setStatusLines] = useState<UiMessage[]>([]);
  const [highlightCtx, setHighlightCtx] = useState<string | null>(null);
  const [focusCtx, setFocusCtx] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ contextId: string } | null>(null);
  const [filter, setFilter] = useState<EvidenceFilter>("all");
  // Bumped by "Reconnect" to load the run again after its stream failed.
  const [reconnects, setReconnects] = useState(0);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const startedAtRef = useRef<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const streamRef = useRef<{ controller: AbortController; queryId: string | null; source: "run" | "reconnect" } | null>(
    null,
  );
  const demoTimers = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  // Set when the user clicks Cancel before the server queryId is known; the cancel is
  // deferred until the first status event delivers the queryId so the backend task is stopped.
  const pendingCancelRef = useRef(false);

  const followUps = useFollowUps(demo ? null : (routeQueryId ?? null));
  const [quote, setQuote] = useState<string | null>(null);
  const followUpInputRef = useRef<HTMLTextAreaElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  // Follow-ups cite the run's evidence and the passages they found, numbered after it.
  const pageEvidence = useMemo(() => [...evidence, ...followUps.evidence], [evidence, followUps.evidence]);
  const evidenceById = useMemo(() => new Map(pageEvidence.map((item) => [item.contextId, item])), [pageEvidence]);
  const evidenceByRank = useMemo(() => new Map(pageEvidence.map((item) => [item.rank, item])), [pageEvidence]);
  const answerBody = useMemo(() => stripLeadingTitle(answer), [answer]);
  const sortedEvidence = useMemo(() => [...pageEvidence].sort((a, b) => a.rank - b.rank), [pageEvidence]);
  const lastRunRank = useMemo(() => Math.max(0, ...evidence.map((item) => item.rank)), [evidence]);
  const paperCount = useMemo(
    () => new Set(evidence.map((item) => item.paperId ?? item.docTitle ?? item.contextId)).size,
    [evidence],
  );
  const isRunning = statusStep !== "idle" && !done;
  // A run's page shows the run's read-only header; only the blank page has a composer. `done` covers a
  // run that failed before its first status, and the route id a replay whose events have not arrived.
  const hasRun = routeQueryId != null || statusStep !== "idle" || done;
  // A finished run with an answer takes follow-ups; text selected in it can be quoted in one.
  const canFollowUp = !demo && routeQueryId != null && done && !isRunning && answer.length > 0;
  const quoteSelection = useSelectionQuote(articleRef, canFollowUp);

  const clearDemoTimers = useCallback(() => {
    for (const timer of demoTimers.current) clearTimeout(timer);
    demoTimers.current = [];
  }, []);

  const stopStream = useCallback(() => {
    streamRef.current?.controller.abort();
    streamRef.current = null;
    pendingCancelRef.current = false;
    clearDemoTimers();
  }, [clearDemoTimers]);

  const ownsStream = useCallback(
    (controller: AbortController) => streamRef.current?.controller === controller && !controller.signal.aborted,
    [],
  );

  const reconnectRun = useCallback(() => {
    stopStream();
    setReconnects((count) => count + 1);
  }, [stopStream]);
  useRunRecovery(!demo && routeQueryId != null && (!done || connectionError != null), connectionError, reconnectRun);

  const pushStatus = useCallback((detail: UiMessage) => {
    if (typeof detail === "string" && detail.trim().length === 0) return;
    setStatusLines((current) => [...current.slice(-9), detail]);
  }, []);

  const resetView = useCallback(() => {
    setStatusLines([]);
    setHighlightCtx(null);
    setFocusCtx(null);
    setFocusRequest(null);
    setFilter("all");
    setQuote(null);
  }, []);

  const handleStreamEvent = useCallback(
    (event: { type: string; data: unknown }, controller?: AbortController) => {
      if (controller != null && !ownsStream(controller)) return;
      if (event.type === "progress") {
        pushStatus(progressDetailMessage(asRecord(event.data)));
      }
      if (event.type === "status") {
        const data = asRecord(event.data);
        pushStatus(statusDetailMessage(data) ?? "");
        if (typeof data.queryId === "string" && streamRef.current != null) {
          streamRef.current.queryId = data.queryId;
          if (pendingCancelRef.current) {
            pendingCancelRef.current = false;
            void api.cancelQuery(data.queryId).catch(() => undefined);
            streamRef.current.controller.abort();
            streamRef.current = null;
            return;
          }
          if (streamRef.current.source === "run" && routeQueryId !== data.queryId) {
            navigate(`/search/${data.queryId}`, { replace: true });
          }
        }
      }
      applyEvent(event);
    },
    [applyEvent, navigate, ownsStream, pushStatus, routeQueryId],
  );

  const applyStreamFailure = useCallback(
    (err: unknown) => {
      if (isAbortLike(err)) return;
      failConnection(readError(err));
    },
    [failConnection],
  );

  // The base route is a fresh draft: /search/:id → /search keeps this component instance, so the
  // question of the run just viewed is cleared here rather than by a remount.
  useEffect(() => {
    if (routeQueryId != null) return;
    stopStream();
    reset();
    resetView();
    setQuestion(demo ? DEFAULT_QUESTION : "");
    // A replay restored its own scope; a new draft searches every library again.
    setScopeLibraryId(null);
    startedAtRef.current = null;
    setElapsedMs(null);
  }, [demo, reset, resetView, routeQueryId, stopStream]);

  useEffect(() => {
    if (demo || routeQueryId == null || streamRef.current?.queryId === routeQueryId) return;
    // A creating POST is not owned by this effect's cleanup; detach it before viewing another run.
    stopStream();
    const controller = new AbortController();
    streamRef.current = { controller, queryId: routeQueryId, source: "reconnect" };
    reset();
    resetView();
    // A replayed run was not timed in this tab; the persisted duration (seconds) stands in for it.
    startedAtRef.current = null;
    setElapsedMs(null);
    // Restore the query's real question, mode and scope so the header, Stepper and a rerun match the
    // run (the SSE replay carries none of them); never the last run's question while it loads.
    setQuestion("");
    let cancelled = false;
    void api
      .getQuery(routeQueryId)
      .then((query) => {
        if (cancelled) return;
        setQuestion(query.question);
        if (query.searchMode === "local" || query.searchMode === "hybrid" || query.searchMode === "online") {
          setSearchMode(query.searchMode);
        }
        // Scope 'all' stores the ingest target in libraryId (a local search has none).
        if (query.libraryScope === "library") setScopeLibraryId(query.libraryId);
        else {
          setScopeLibraryId(null);
          if (query.searchMode !== "local") setIngestLibraryId(query.libraryId);
        }
        if (typeof query.duration === "number" && Number.isFinite(query.duration)) setElapsedMs(query.duration * 1000);
      })
      .catch(() => undefined);
    void reconnectQuery(routeQueryId, undefined, {
      signal: controller.signal,
      onEvent: (event) => handleStreamEvent(event, controller),
    })
      .catch((err: unknown) => {
        if (ownsStream(controller)) applyStreamFailure(err);
      })
      .finally(() => {
        if (streamRef.current?.controller === controller) streamRef.current = null;
      });
    return () => {
      cancelled = true;
      controller.abort();
      if (streamRef.current?.controller === controller) {
        streamRef.current = null;
      }
    };
  }, [applyStreamFailure, demo, handleStreamEvent, ownsStream, reconnects, reset, resetView, routeQueryId, stopStream]);

  useEffect(() => stopStream, [stopStream]);

  // ⌘K from anywhere in the shell lands in the composer. From a run's page the shell first returns to
  // the blank route, so the composer can mount after the event; the focus then waits for it.
  const focusPendingRef = useRef(false);
  useEffect(() => {
    const focus = () => {
      const element = textareaRef.current;
      if (element == null) {
        focusPendingRef.current = true;
        return;
      }
      // Select the draft so typing replaces it, the way an address bar behaves.
      element.focus();
      element.select();
    };
    window.addEventListener(FOCUS_SEARCH_EVENT, focus);
    return () => window.removeEventListener(FOCUS_SEARCH_EVENT, focus);
  }, []);
  useEffect(() => {
    if (hasRun || !focusPendingRef.current) return;
    focusPendingRef.current = false;
    textareaRef.current?.focus();
  }, [hasRun]);

  // Elapsed time for runs started in this tab; a replayed run has no reliable start, so none is shown.
  useEffect(() => {
    if (startedAtRef.current == null || !isRunning) return;
    const tick = () => setElapsedMs(Date.now() - (startedAtRef.current ?? Date.now()));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const runSearch = useCallback(() => {
    const trimmed = question.trim();
    if (trimmed.length === 0 || isRunning) return;
    stopStream();
    reset();
    resetView();
    startedAtRef.current = Date.now();
    setElapsedMs(0);

    if (demo) {
      runDemoSearch(trimmed, searchMode, handleStreamEvent, demoTimers.current);
      return;
    }

    const controller = new AbortController();
    streamRef.current = { controller, queryId: null, source: "run" };
    const body: QueryRequest = {
      question: trimmed,
      searchMode,
      listOnly: false,
      fresh: false,
      libraryId: scopeLibraryId,
      ingestLibraryId: needsIngestTarget && ingestLibraryId != null ? ingestLibraryId : undefined,
    };
    void streamQuery(body, {
      signal: controller.signal,
      onEvent: (event) => handleStreamEvent(event, controller),
    })
      .catch((err: unknown) => {
        if (ownsStream(controller)) applyStreamFailure(err);
      })
      .finally(() => {
        if (streamRef.current?.controller === controller) streamRef.current = null;
      });
  }, [
    applyStreamFailure,
    demo,
    handleStreamEvent,
    ingestLibraryId,
    isRunning,
    needsIngestTarget,
    ownsStream,
    question,
    reset,
    resetView,
    scopeLibraryId,
    searchMode,
    stopStream,
  ]);

  // Regenerate runs this search again in place (same id and URL); the follow-ups asked on the old
  // answer go with it. The demo has no backend run to regenerate, so it searches again.
  const regenerateAnswer = useCallback(() => {
    if (demo || routeQueryId == null) {
      runSearch();
      return;
    }
    if (isRunning) return;
    const id = routeQueryId;
    stopStream();
    reset();
    resetView();
    followUps.clear();
    startedAtRef.current = Date.now();
    setElapsedMs(0);
    const controller = new AbortController();
    streamRef.current = { controller, queryId: id, source: "run" };
    void regenerateQuery(id, { signal: controller.signal, onEvent: (event) => handleStreamEvent(event, controller) })
      .catch((err: unknown) => {
        if (ownsStream(controller)) applyStreamFailure(err);
      })
      .finally(() => {
        if (streamRef.current?.controller === controller) streamRef.current = null;
      });
  }, [
    applyStreamFailure,
    demo,
    followUps.clear,
    handleStreamEvent,
    isRunning,
    ownsStream,
    reset,
    resetView,
    routeQueryId,
    runSearch,
    stopStream,
  ]);

  const cancelSearch = useCallback(() => {
    const activeQueryId = queryId ?? streamRef.current?.queryId;
    clearDemoTimers();
    if (activeQueryId == null && !demo && streamRef.current != null) {
      // queryId not assigned yet — keep the stream open so the first status event delivers it,
      // then cancel the backend task (see handleStreamEvent).
      pendingCancelRef.current = true;
    } else {
      streamRef.current?.controller.abort();
      streamRef.current = null;
      if (activeQueryId != null && !demo) {
        void api.cancelQuery(activeQueryId).catch((err) => failConnection(readError(err)));
      }
    }
    applyEvent({
      type: "status",
      data: { queryId: activeQueryId ?? undefined, step: "cancelled", cancelledByUser: true },
    });
    pushStatus({ key: "search.cancelledByUser" });
  }, [applyEvent, clearDemoTimers, demo, failConnection, pushStatus, queryId]);

  // A citation chip points at the card in the evidence panel; Inspect on the card opens the drawer.
  const focusEvidence = useCallback((item: EvidenceEvent) => {
    setFilter("all");
    setFocusCtx(item.contextId);
    setFocusRequest({ contextId: item.contextId });
  }, []);

  const openEvidence = useCallback(
    (item: EvidenceEvent) => {
      setDrawer({
        open: true,
        title: item.docTitle ?? t("search.untitled"),
        content: <SourceInspector source={sourceFromEvidence(item)} />,
      });
    },
    [setDrawer, t],
  );

  const citationContext = useMemo(
    () => ({ evidenceById, evidenceByRank, onHighlight: setHighlightCtx, onOpen: focusEvidence }),
    [evidenceById, evidenceByRank, focusEvidence],
  );

  // One answer with its own numbered references; the same shape a follow-up turn copies.
  const answerDocument = useCallback(
    (text: string) => buildCitedDocument({ parts: [{ heading: null, quote: null, text }], evidence: sortedEvidence }),
    [sortedEvidence],
  );
  const modeLabel = t(modeLabelKey(searchMode));
  const scopeLabel = libraryLabel(libraries, scopeLibraryId, t("shell.allLibraries"));
  const runName = title ?? titleFromQuestion(question);
  const buildExport = () =>
    buildSearchExport({
      question,
      title,
      modeLabel,
      scopeLabel,
      answer: answerBody,
      followUps: followUps.turns,
      evidence: sortedEvidence,
      followUpHeading: (asked) => t("export.followUpHeading", { question: asked }),
    });

  return (
    <div
      data-testid="search-workspace"
      className="grid h-full min-w-0 grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(320px,1fr)] bg-surface md:grid-cols-[minmax(0,1fr)_clamp(300px,36%,30rem)] md:grid-rows-1 lg:grid-cols-[minmax(0,1fr)_clamp(320px,34%,34rem)] lg:grid-rows-1"
    >
      <section className="flex min-h-0 min-w-0 flex-col">
        {hasRun && (
          <div className="border-b border-line px-4 py-2 sm:px-6 2xl:px-10">
            <SearchRunHeader
              question={question}
              title={title}
              modeLabel={modeLabel}
              scopeLabel={scopeLabel}
              ingestLabel={
                needsIngestTarget && ingestLibraryId != null
                  ? libraryLabel(libraries, ingestLibraryId, ingestLibraryId)
                  : null
              }
              elapsed={elapsedMs != null ? formatElapsed(elapsedMs) : null}
              running={isRunning}
              onCancel={cancelSearch}
              onNewSearch={() => navigate("/search")}
              buildExport={buildExport}
              exportDisabled={!done || answerBody.trim().length === 0 || followUps.running}
            />
          </div>
        )}
        <div
          data-testid="search-answer-column"
          className="flex min-h-0 w-full flex-1 flex-col px-4 py-5 sm:px-6 sm:py-6 2xl:px-10"
        >
          {!hasRun && (
            <SearchComposer
              textareaRef={textareaRef}
              question={question}
              onQuestionChange={setQuestion}
              onSubmit={runSearch}
              canSubmit={question.trim().length > 0 && (!needsIngestTarget || ingestTarget != null || demo)}
              searchMode={searchMode}
              onSearchModeChange={setSearchMode}
              libraries={libraries}
              scopeLibraryId={scopeLibraryId}
              onScopeChange={setScopeLibraryId}
              ingestLibraryId={ingestLibraryId}
              onIngestChange={setIngestLibraryId}
              needsIngestTarget={needsIngestTarget}
              demo={demo}
            />
          )}

          {hasRun && (
            <RunStatusPanel
              mode={searchMode}
              statusStep={statusStep}
              done={done}
              interrupted={cancelled || error != null || connectionError != null}
              elapsed={elapsedMs != null && startedAtRef.current != null ? formatElapsed(elapsedMs) : null}
              statusDetail={statusDetail}
              statusLines={statusLines}
              error={error ?? (answer.length > 0 ? connectionError : null)}
            />
          )}

          {/* The answer scrolls on its own so the evidence panel beside it stays put. */}
          <article ref={articleRef} className="min-h-0 flex-1 overflow-y-auto py-6">
            {answer.length > 0 ? (
              <div className="max-w-[72ch]">
                <header className="mb-5 border-b border-line pb-4">
                  <h1 className="whitespace-pre-line font-serif text-xl font-semibold leading-snug tracking-tight text-ink">
                    {question}
                  </h1>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                    <Badge tone="neutral">{modeLabel}</Badge>
                    <span>{t("search.evidenceSummary", { chunks: evidence.length, papers: paperCount })}</span>
                    {done && !isRunning && elapsedMs != null && <span>· {formatElapsed(elapsedMs)}</span>}
                  </div>
                </header>
                {cancelled && (
                  <div className="mb-4 rounded-md border border-warn/30 bg-warn-soft px-3 py-2 text-xs text-warn">
                    {t("search.cancelledPartial")}
                  </div>
                )}
                <Markdown content={answerBody} citations={citationContext} />
                {isRunning && statusStep === "answering" && <span className="cursor-blink" />}
                {done && !isRunning && (
                  <div className="mt-3 flex flex-wrap items-center gap-1">
                    {/* Keyed by run, so another run's answer does not show this one's copy result. */}
                    <CopyButton
                      key={queryId ?? ""}
                      label={t("search.copyAnswer")}
                      write={() =>
                        copyExportDocument(answerDocument(answerBody), { references: t("search.references") })
                      }
                    />
                    <RegenerateButton
                      dropsTurns={followUps.turns.length}
                      onRegenerate={regenerateAnswer}
                      disabled={followUps.running}
                    />
                    <Button
                      size="xs"
                      variant="ghost"
                      icon={FlaskConical}
                      onClick={() => navigate("/dr", { state: { question } })}
                    >
                      {t("search.toDeepResearch")}
                    </Button>
                  </div>
                )}
                <FollowUpThread
                  turns={followUps.turns}
                  renderAnswer={(turn) => <Markdown content={turn.answer} citations={citationContext} />}
                  copyDocument={(turn) => answerDocument(turn.answer)}
                  onRegenerate={followUps.regenerate}
                  busy={followUps.running}
                  onDeepResearch={(turn) =>
                    navigate("/dr", {
                      state: { question: `${turn.question}\n\n${t("followUp.drContext", { question })}` },
                    })
                  }
                />
                {followUps.loadError != null && (
                  <p className="mt-4 text-xs text-danger">
                    {t("followUp.loadFailed", { message: messageText(followUps.loadError) })}
                  </p>
                )}
              </div>
            ) : !hasRun ? (
              <IdleState setQuestion={setQuestion} />
            ) : connectionError != null ? (
              <ErrorNotice className="max-w-[72ch]" title={t("errors.runStateTitle")} message={connectionError}>
                <Button icon={RefreshCw} onClick={routeQueryId != null ? reconnectRun : runSearch}>
                  {routeQueryId != null ? t("errors.reconnect") : t("common.retry")}
                </Button>
              </ErrorNotice>
            ) : done ? (
              // Terminal with no answer (cancelled / errored / empty result): no spinner. For a
              // cancel, prefer the reason carried in statusDetail ("Server restarted") over the generic label.
              <div className="max-w-[72ch] rounded-lg border border-line bg-paper px-4 py-3 text-sm text-ink-2">
                <p>{cancelled ? statusDetail || t("search.cancelledByUser") : messageText(error ?? { key: "search.noAnswer" })}</p>
                {!cancelled && error == null && <p className="mt-1 text-xs text-muted">{t("search.noAnswerHint")}</p>}
                <Button icon={RefreshCw} onClick={regenerateAnswer} className="mt-3">
                  {t("followUp.regenerate")}
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-sm text-muted">
                <Loader2 size={16} className="animate-spin" />
                {statusDetail || t("search.waitingForStream")}
              </div>
            )}
          </article>
          {canFollowUp && (
            <FollowUpComposer
              className="max-w-[72ch] shrink-0"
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
          )}
        </div>
      </section>
      <QuoteSelectionButton
        selection={quoteSelection.selection}
        onQuote={(text) => {
          setQuote(text);
          quoteSelection.clear();
          followUpInputRef.current?.focus();
        }}
      />

      <EvidencePanel
        focusRequest={focusRequest}
        evidence={sortedEvidence}
        followUpFromRank={lastRunRank}
        filter={filter}
        onFilterChange={setFilter}
        running={isRunning}
        highlighted={(contextId) => highlightCtx === contextId || focusCtx === contextId}
        onOpen={openEvidence}
        actions={
          done && answerBody.length > 0 ? (
            <CitationExportMenu name={runName} collect={() => citedPapers(buildExport().doc.references)} />
          ) : null
        }
      />
    </div>
  );
}
