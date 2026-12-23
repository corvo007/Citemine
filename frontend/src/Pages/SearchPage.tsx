import { BackendRestart } from "@/Features/Backend/BackendRestart";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { FlaskConical, Loader2, RefreshCw, Search } from "lucide-react";
import { ApiError, api } from "@/Lib/Api/Client";
import { reconnectQuery, regenerateQuery, streamQuery } from "@/Lib/Sse/Stream";
import { useRunRecovery } from "@/Lib/Sse/useRunRecovery";
import { useRunStream } from "@/Lib/Sse/useRunStream";
import { useFindSurface } from "@/Features/Find/Context";
import { progressDetailMessage, statusDetailMessage } from "@/Lib/Progress";
import { useQueryStore, type EvidenceEvent } from "@/Stores/QueryStore";
import { useLibraryStore } from "@/Stores/LibraryStore";
import { libraryLabel, validTargetLibrary } from "@/Lib/Libraries";
import type { QueryRequest } from "@/Lib/Api/Types";
import { FOCUS_SEARCH_EVENT } from "@/Layout";
import { Button, ToolbarDivider } from "@/Components/Ui";
import { ErrorNotice } from "@/Components/ErrorNotice";
import { SettingsLink } from "@/Components/SettingsLink";
import { runRefusalSection } from "@/Lib/RunRefusal";
import { buildCitedDocument, citedPapers, titleFromQuestion } from "@/Features/Export/Document";
import { stripLeadingTitle } from "@/Lib/Outline";
import { useCitedDrawer } from "@/Components/ReferenceInspector";
import {
  PREFERENCE_LABEL_KEYS,
  SAMPLE_QUESTION_KEYS,
  modeLabelKey,
  type QuickSearchMode,
} from "./Search/ComposerOptions";
import { IdleState } from "@/Components/IdleState";
import { LocalModelsProgress } from "@/Features/LocalModels/LocalModelsProgress";
import { RunEndNotice, RunStatusPanel, formatElapsed } from "./Search/RunStatus";
import { SearchRunHeader } from "./Search/RunHeader";
import { buildSearchExport } from "./Search/Export";
import { CitationExportMenu } from "@/Features/Export/CitationExportMenu";
import { SearchComposer, readListOnlyPreference, readLiteraturePreference } from "./Search/Composer";
import { ConnectedAnswerView } from "./Search/AnswerView";
import { EvidencePanel, type EvidenceFilter } from "./Search/EvidencePanel";
import { useExplainPassages } from "./Search/useExplainPassages";
import { FollowUpComposer, QuoteSelectionButton, useSelectionQuote } from "./FollowUp/Composer";
import { useFollowUps } from "./FollowUp/useFollowUps";
import { useFeedback } from "@/Features/Feedback/useFeedback";
import { isAbortLike, readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { asRecord } from "@/Lib/Records";
import { isCitedRecord } from "@/Lib/References";
import { usePaperMentions } from "@/Features/Mentions/usePaperMentions";

type DrawerSetter = (drawer: { open: boolean; title: string; content: ReactNode }) => void;

export function SearchPage() {
  const { id: routeQueryId } = useParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { setDrawer } = useOutletContext<{ setDrawer: DrawerSetter }>();
  const {
    queryId,
    title,
    statusStep,
    statusDetail: statusMessage,
    evidence,
    hasAnswer,
    hasAnswerBody,
    done,
    cancelled,
    error,
    concepts,
    aspects,
    rationaleNotice,
    connectionError,
    connectionRetryable,
  } = useQueryStore(
    useShallow((s) => ({
      queryId: s.queryId,
      title: s.title,
      statusStep: s.statusStep,
      statusDetail: s.statusDetail,
      evidence: s.evidence,
      hasAnswer: s.answer.length > 0,
      hasAnswerBody: stripLeadingTitle(s.answer).trim().length > 0,
      done: s.done,
      cancelled: s.cancelled,
      error: s.error,
      concepts: s.concepts,
      aspects: s.aspects,
      rationaleNotice: s.rationaleNotice,
      connectionError: s.connectionError,
      connectionRetryable: s.connectionRetryable,
    })),
  );
  const { reset, applyEvent, applyReplay, failConnection } = useQueryStore(
    useShallow((s) => ({
      reset: s.reset,
      applyEvent: s.applyEvent,
      applyReplay: s.applyReplay,
      failConnection: s.failConnection,
    })),
  );
  const statusDetail = messageText(statusMessage);
  const libraries = useLibraryStore((state) => state.libraries);
  const loadLibraries = useLibraryStore((state) => state.load);
  // Scope is chosen per search: every library by default, or one. Online papers need a home.
  const [scopeLibraryId, setScopeLibraryId] = useState<string | null>(null);
  const [ingestLibraryId, setIngestLibraryId] = useState<string | null>(null);
  useEffect(() => {
    if (libraries.length === 0) void loadLibraries();
  }, [libraries.length, loadLibraries]);
  useEffect(() => {
    const valid = validTargetLibrary(libraries, ingestLibraryId);
    if (valid !== ingestLibraryId) setIngestLibraryId(valid);
  }, [ingestLibraryId, libraries]);
  const [question, setQuestion] = useState("");
  const [searchMode, setSearchMode] = useState<QuickSearchMode>("hybrid");
  // A run's own mode once it exists (restored with it); a new search's from the composer.
  const [listOnly, setListOnly] = useState(readListOnlyPreference);
  const [preference, setPreference] = useState(readLiteraturePreference);
  const needsIngestTarget = searchMode !== "local" && scopeLibraryId == null;
  const ingestTarget = scopeLibraryId ?? ingestLibraryId;
  const [statusLines, setStatusLines] = useState<UiMessage[]>([]);
  const [highlightCtx, setHighlightCtx] = useState<string | null>(null);
  const [focusCtx, setFocusCtx] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ contextId: string } | null>(null);
  const [filter, setFilter] = useState<EvidenceFilter>("all");
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const startedAtRef = useRef<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mention = usePaperMentions(textareaRef, question, setQuestion);

  const followUps = useFollowUps(routeQueryId ?? null);
  const feedback = useFeedback(routeQueryId ?? null);
  const [quote, setQuote] = useState<string | null>(null);
  const followUpInputRef = useRef<HTMLTextAreaElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  // Follow-ups cite the run's evidence and the passages they found, numbered after it.
  const pageEvidence = useMemo(() => [...evidence, ...followUps.evidence], [evidence, followUps.evidence]);
  const evidenceById = useMemo(() => new Map(pageEvidence.map((item) => [item.contextId, item])), [pageEvidence]);
  const evidenceByRank = useMemo(() => new Map(pageEvidence.map((item) => [item.rank, item])), [pageEvidence]);
  const sortedEvidence = useMemo(() => [...pageEvidence].sort((a, b) => a.rank - b.rank), [pageEvidence]);
  const lastRunRank = useMemo(() => Math.max(0, ...evidence.map((item) => item.rank)), [evidence]);
  const passagesExplain = useExplainPassages(queryId ?? routeQueryId ?? null, sortedEvidence, lastRunRank, applyEvent);
  const paperCount = useMemo(
    () => new Set(evidence.map((item) => item.paperId ?? item.docTitle ?? item.contextId)).size,
    [evidence],
  );
  const isRunning = statusStep !== "idle" && !done;
  // A finished run with an answer, or a list-only one with evidence, takes follow-ups; text selected
  // in the answer or a turn can be quoted in one.
  const canFollowUp = routeQueryId != null && done && !isRunning && (hasAnswer || (listOnly && evidence.length > 0));
  // A finished run that found nothing; its stored answer is the API's English notice, worded here.
  const noEvidence = done && !cancelled && error == null && connectionError == null && evidence.length === 0;
  const refusalSection = runRefusalSection(connectionError);
  const quoteSelection = useSelectionQuote(articleRef, canFollowUp);
  // Refused before it started: settings it needs are missing. Keep the composer editable so the user
  // does not lose their typed question and options when fixing settings.
  const isPreflightRefused =
    routeQueryId == null && evidence.length === 0 && !hasAnswer && connectionError != null && refusalSection != null;
  // A run's page shows the run's read-only header; only the blank page has a composer. `done` covers a
  // run that failed before its first status, and the route id a replay whose events have not arrived.
  const hasRun = !isPreflightRefused && (routeQueryId != null || statusStep !== "idle" || done);
  // Page find takes ⌘F over on a run's page; the blank new-search page leaves it to the browser.
  useFindSurface(hasRun ? { id: "search-answer", order: 0, root: articleRef } : null);

  const applyStreamFailure = useCallback(
    (err: unknown) => {
      if (isAbortLike(err)) return;
      failConnection(readError(err), err instanceof ApiError && err.unreachable);
    },
    [failConnection],
  );
  const cancelRun = useCallback((id: string) => api.cancelQuery(id), []);
  const {
    open: openStream,
    owns: ownsStream,
    stop,
    follow,
    identify,
    cancel,
  } = useRunStream(applyStreamFailure, cancelRun);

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
      const data = asRecord(event.data);
      if (controller != null) {
        if (event.type !== "status" || typeof data.queryId !== "string") {
          if (!ownsStream(controller)) return;
        } else {
          if (!identify(controller, data.queryId)) return;
          if (openStream.current?.source === "run" && routeQueryId !== data.queryId) {
            navigate(`/search/${data.queryId}`, { replace: true });
          }
        }
      }
      if (event.type === "progress") pushStatus(progressDetailMessage(data));
      if (event.type === "status") pushStatus(statusDetailMessage(data) ?? "");
      applyEvent(event);
    },
    [applyEvent, identify, navigate, openStream, ownsStream, pushStatus, routeQueryId],
  );

  // Following the run again (its stream was lost) replaces its state in one update and keeps the
  // view: the run log, the filter, the highlighted card and the elapsed time.
  const recoverRun = useCallback(() => {
    if (routeQueryId == null) return;
    const id = routeQueryId;
    follow("reconnect", id, (controller) =>
      reconnectQuery(id, undefined, {
        signal: controller.signal,
        onEvent: (event) => handleStreamEvent(event, controller),
        onReplay: (events) => {
          if (ownsStream(controller)) applyReplay(events);
        },
      }),
    );
  }, [applyReplay, follow, handleStreamEvent, ownsStream, routeQueryId]);
  useRunRecovery(
    routeQueryId != null && (!done || connectionError != null),
    connectionError,
    connectionRetryable,
    recoverRun,
  );

  // The base route is a fresh draft: /search/:id → /search keeps this component instance, so the
  // question of the run just viewed is cleared here rather than by a remount.
  useEffect(() => {
    if (routeQueryId != null) return;
    stop();
    reset();
    resetView();
    setQuestion("");
    mention.reset();
    // A replay restored its own scope and mode; a new draft searches every library again.
    setScopeLibraryId(null);
    setListOnly(readListOnlyPreference());
    setPreference(readLiteraturePreference());
    startedAtRef.current = null;
    setElapsedMs(null);
  }, [mention.reset, reset, resetView, routeQueryId, stop]);

  useEffect(() => {
    if (routeQueryId == null || openStream.current?.queryId === routeQueryId) return;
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
        setListOnly(query.listOnly);
        setPreference(query.preference);
        if (typeof query.duration === "number" && Number.isFinite(query.duration)) setElapsedMs(query.duration * 1000);
      })
      .catch(() => undefined);
    // Following another run replaces the open stream; a creating POST cancelled before its id
    // arrived keeps running until then (useRunStream).
    const controller = follow("reconnect", routeQueryId, (stream) =>
      reconnectQuery(routeQueryId, undefined, {
        signal: stream.signal,
        onEvent: (event) => handleStreamEvent(event, stream),
      }),
    );
    return () => {
      cancelled = true;
      if (ownsStream(controller)) stop();
    };
  }, [follow, handleStreamEvent, openStream, ownsStream, reset, resetView, routeQueryId, stop]);

  useEffect(() => stop, [stop]);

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
    stop();
    reset();
    resetView();
    startedAtRef.current = Date.now();
    setElapsedMs(0);

    const body: QueryRequest = {
      question: trimmed,
      searchMode,
      listOnly,
      preference,
      mentions: mention.mentions,
      fresh: false,
      libraryId: scopeLibraryId,
      ingestLibraryId: needsIngestTarget && ingestLibraryId != null ? ingestLibraryId : undefined,
    };
    follow("run", null, (controller) =>
      streamQuery(body, { signal: controller.signal, onEvent: (event) => handleStreamEvent(event, controller) }),
    );
  }, [
    follow,
    handleStreamEvent,
    ingestLibraryId,
    isRunning,
    listOnly,
    preference,
    mention.mentions,
    needsIngestTarget,
    question,
    reset,
    resetView,
    scopeLibraryId,
    searchMode,
    stop,
  ]);

  // Regenerate runs this search again in place (same id and URL); the follow-ups asked on the old
  // answer go with it.
  const regenerateAnswer = useCallback(() => {
    if (routeQueryId == null) {
      runSearch();
      return;
    }
    if (isRunning) return;
    const id = routeQueryId;
    stop();
    reset();
    resetView();
    followUps.clear();
    feedback.cleared();
    startedAtRef.current = Date.now();
    setElapsedMs(0);
    follow("run", id, (controller) =>
      regenerateQuery(id, { signal: controller.signal, onEvent: (event) => handleStreamEvent(event, controller) }),
    );
  }, [
    feedback.cleared,
    follow,
    followUps.clear,
    handleStreamEvent,
    isRunning,
    reset,
    resetView,
    routeQueryId,
    runSearch,
    stop,
  ]);

  // A run cancelled before its id arrived is cancelled once it does, even if the page has moved on.
  const cancelSearch = useCallback(() => {
    const activeQueryId = queryId ?? openStream.current?.queryId ?? null;
    cancel(activeQueryId)?.catch((err: unknown) => failConnection(readError(err), false));
    applyEvent({
      type: "status",
      data: { queryId: activeQueryId ?? undefined, step: "cancelled", cancelledByUser: true },
    });
    pushStatus({ key: "search.cancelledByUser" });
  }, [applyEvent, cancel, failConnection, openStream, pushStatus, queryId]);

  // A citation chip points at the card in the evidence panel; Inspect on the card opens the drawer.
  const focusEvidence = useCallback((item: { contextId: string }) => {
    setFilter("all");
    setFocusCtx(item.contextId);
    setFocusRequest({ contextId: item.contextId });
  }, []);

  const openEvidence = useCitedDrawer(setDrawer);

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
  const buildExport = useCallback(
    () =>
      buildSearchExport({
        question,
        title,
        modeLabel,
        scopeLabel,
        answer: stripLeadingTitle(useQueryStore.getState().answer),
        followUps: followUps.turns,
        evidence: sortedEvidence,
        followUpHeading: (asked) => t("export.followUpHeading", { question: asked }),
      }),
    [followUps.turns, modeLabel, question, scopeLabel, sortedEvidence, t, title],
  );

  // A list-only run's evidence is its main content, so it moves out of the column beside the answer;
  // once followed up, its thread takes the answer's place and the evidence goes back beside it.
  const listLayout = hasRun && listOnly && followUps.turns.length === 0;
  const listThread = hasRun && listOnly && followUps.turns.length > 0;
  const evidenceMain = listLayout && evidence.length > 0;
  const statusError =
    !done || (hasAnswer && !noEvidence) || evidenceMain
      ? (error ?? (hasAnswer || evidenceMain ? connectionError : null))
      : null;
  const pickPapers = useMemo(
    () => (done && evidence.length > 0 ? { list: queryId ?? "", name: runName } : null),
    [done, evidence.length, queryId, runName],
  );
  const isEvidenceHighlighted = useCallback(
    (contextId: string) => highlightCtx === contextId || focusCtx === contextId,
    [focusCtx, highlightCtx],
  );
  const evidenceActions = useMemo(
    () =>
      done && evidenceMain ? (
        <>
          <CitationExportMenu
            name={runName}
            variant="secondary"
            compact
            collect={() => citedPapers(sortedEvidence.filter((item): item is EvidenceEvent => !isCitedRecord(item)))}
          />
          <ToolbarDivider />
          <Button size="xs" icon={RefreshCw} compact onClick={regenerateAnswer}>
            {t("search.rerun")}
          </Button>
          <Button size="xs" icon={FlaskConical} compact onClick={() => navigate("/dr", { state: { question } })}>
            {t("search.toDeepResearch")}
          </Button>
        </>
      ) : done && !noEvidence && (hasAnswerBody || listThread) ? (
        // Beside an answer the evidence column is narrow: the menu shows its icon, named on hover.
        <CitationExportMenu name={runName} variant="icon" collect={() => citedPapers(buildExport().doc.references)} />
      ) : null,
    [
      buildExport,
      done,
      evidenceMain,
      hasAnswerBody,
      listThread,
      navigate,
      noEvidence,
      question,
      regenerateAnswer,
      runName,
      sortedEvidence,
      t,
    ],
  );
  const openDeepResearch = useCallback((asked: string) => navigate("/dr", { state: { question: asked } }), [navigate]);
  // The follow-up box floats over the bottom of what it follows up (the answer or the evidence list).
  const followUpComposer = (
    <FollowUpComposer
      floating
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
  );
  const evidencePanel = (
    <EvidencePanel
      main={evidenceMain}
      floatingBoxBelow={evidenceMain && canFollowUp}
      showQuotes={listOnly}
      concepts={concepts}
      aspects={aspects}
      rationaleNotice={rationaleNotice}
      pickPapers={pickPapers}
      focusRequest={focusRequest}
      evidence={sortedEvidence}
      followUpFromRank={lastRunRank}
      filter={filter}
      onFilterChange={setFilter}
      running={isRunning}
      onExpandUnread={passagesExplain.triggerUnread}
      explainingUnread={passagesExplain.explainingUnread}
      onExplainMissing={passagesExplain.triggerMissing}
      explainingMissing={passagesExplain.explainingMissing}
      highlighted={isEvidenceHighlighted}
      onOpen={openEvidence}
      actions={evidenceActions}
    />
  );

  return (
    <div
      data-testid="search-workspace"
      className={
        listLayout
          ? "flex h-full min-w-0 flex-col bg-surface"
          : "grid h-full min-w-0 grid-cols-1 grid-rows-[minmax(0,1fr)_auto] bg-surface md:grid-cols-[minmax(0,1fr)_clamp(300px,36%,30rem)] md:grid-rows-1 lg:grid-cols-[minmax(0,1fr)_clamp(320px,34%,34rem)] lg:grid-rows-1"
      }
    >
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        {hasRun && (
          <div data-find-anchor className="flex min-h-12 items-center border-b border-line px-4 py-2 sm:px-6 2xl:px-10">
            <SearchRunHeader
              question={question}
              title={title}
              modeLabel={modeLabel}
              scopeLabel={scopeLabel}
              preferenceLabel={preference === "balanced" ? null : t(PREFERENCE_LABEL_KEYS[preference])}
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
              exportDisabled={!done || noEvidence || !hasAnswerBody || followUps.running}
            />
          </div>
        )}
        <div
          data-testid="search-answer-column"
          className="relative flex min-h-0 w-full flex-1 flex-col px-4 py-5 sm:px-6 sm:py-6 2xl:px-10"
        >
          {!hasRun && (
            <>
              <SearchComposer
                textareaRef={textareaRef}
                question={question}
                onQuestionChange={setQuestion}
                onSubmit={runSearch}
                canSubmit={question.trim().length > 0 && (!needsIngestTarget || ingestTarget != null)}
                searchMode={searchMode}
                onSearchModeChange={setSearchMode}
                libraries={libraries}
                scopeLibraryId={scopeLibraryId}
                onScopeChange={setScopeLibraryId}
                ingestLibraryId={ingestLibraryId}
                onIngestChange={setIngestLibraryId}
                needsIngestTarget={needsIngestTarget}
                listOnly={listOnly}
                onListOnlyChange={setListOnly}
                preference={preference}
                onPreferenceChange={setPreference}
                mention={mention}
              />
              {isPreflightRefused && (
                <div className="mx-auto mt-4 w-full max-w-3xl">
                  <ErrorNotice title={t("settings.runRefusedTitle")} where="search_refused" message={connectionError}>
                    <SettingsLink section={refusalSection} />
                  </ErrorNotice>
                </div>
              )}
            </>
          )}

          {hasRun && (
            <RunStatusPanel
              className={evidenceMain ? "w-full" : "mx-auto w-full max-w-3xl"}
              mode={searchMode}
              statusStep={statusStep}
              done={done}
              interrupted={cancelled || error != null || connectionError != null}
              elapsed={elapsedMs != null && startedAtRef.current != null ? formatElapsed(elapsedMs) : null}
              statusDetail={statusDetail}
              statusLines={statusLines}
              error={statusError}
              listOnly={listOnly}
            />
          )}

          {evidenceMain && (
            // The follow-up box floats over the bottom of the list, which keeps the whole height.
            <div className="relative flex min-h-0 flex-1 flex-col pt-5">
              {evidencePanel}
              {canFollowUp && (
                <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 px-4">
                  <div className="pointer-events-auto mx-auto w-full max-w-3xl">{followUpComposer}</div>
                </div>
              )}
            </div>
          )}
          {/* The answer scrolls on its own so the evidence panel beside it stays put; a list-only run has none. */}
          <article
            ref={articleRef}
            className={
              evidenceMain
                ? "hidden"
                : canFollowUp
                  ? "min-h-0 flex-1 overflow-y-auto pb-28 pt-6"
                  : "min-h-0 flex-1 overflow-y-auto py-6 max-sm:pb-16"
            }
          >
            <div className="mx-auto w-full max-w-3xl">
              {evidenceMain ? null : (hasAnswer || listThread) && !noEvidence ? (
                <ConnectedAnswerView
                  question={question}
                  runName={runName}
                  modeLabel={modeLabel}
                  evidenceCount={evidence.length}
                  paperCount={paperCount}
                  elapsed={elapsedMs != null ? formatElapsed(elapsedMs) : null}
                  cancelled={cancelled}
                  interrupted={statusStep === "interrupted"}
                  citations={citationContext}
                  streaming={isRunning && statusStep === "answering"}
                  finished={done && !isRunning}
                  runKey={queryId ?? ""}
                  answerDocument={answerDocument}
                  followUps={followUps}
                  feedback={feedback}
                  onRegenerate={regenerateAnswer}
                  onDeepResearch={openDeepResearch}
                  listOnly={listThread}
                />
              ) : !hasRun ? (
                isPreflightRefused ? null : (
                  <>
                    <IdleState
                      icon={Search}
                      title={t("search.idleTitle")}
                      subtitle={t("search.idleSubtitle")}
                      samples={SAMPLE_QUESTION_KEYS.map((key) => t(key))}
                      setQuestion={setQuestion}
                      shortcutHint={t("search.shortcutHint")}
                    />
                    <LocalModelsProgress className="mx-auto mt-4 max-w-md" />
                  </>
                )
              ) : connectionError != null && refusalSection != null ? (
                // Refused before it started: settings it needs are missing, which only Settings can fix.
                <ErrorNotice title={t("settings.runRefusedTitle")} where="search_refused" message={connectionError}>
                  <SettingsLink section={refusalSection} />
                </ErrorNotice>
              ) : connectionError != null ? (
                <ErrorNotice title={t("errors.runStateTitle")} where="search_stream" message={connectionError}>
                  <BackendRestart message={connectionError} />
                  <Button icon={RefreshCw} onClick={routeQueryId != null ? recoverRun : runSearch}>
                    {routeQueryId != null ? t("errors.reconnect") : t("common.retry")}
                  </Button>
                </ErrorNotice>
              ) : done ? (
                <RunEndNotice
                  cancelled={cancelled}
                  statusDetail={statusDetail}
                  error={error}
                  noEvidence={noEvidence}
                  mode={searchMode}
                  onRegenerate={regenerateAnswer}
                />
              ) : (
                <div className="flex items-center gap-2 text-sm text-muted">
                  <Loader2 size={16} className="animate-spin" />
                  {statusDetail || t("search.waitingForStream")}
                </div>
              )}
            </div>
          </article>
          {canFollowUp && !evidenceMain && (
            <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 px-4 sm:bottom-6 sm:px-6 2xl:px-10">
              <div className="pointer-events-auto mx-auto w-full max-w-3xl">{followUpComposer}</div>
            </div>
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

      {!listLayout && evidencePanel}
    </div>
  );
}
