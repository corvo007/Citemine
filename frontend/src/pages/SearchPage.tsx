import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Check, Copy, Database, FlaskConical, Globe2, Layers3, Loader2, RefreshCw, Search, Square } from "lucide-react";
import { api } from "@/lib/api/client";
import { isDemoMode } from "@/lib/demo";
import { reconnectQuery, streamQuery } from "@/lib/sse/stream";
import { formatProgressDetail, useQueryStore, type EvidenceEvent } from "@/stores/queryStore";
import { useLibraryStore } from "@/stores/libraryStore";
import { LibraryPicker } from "@/components/LibraryPicker";
import { defaultTargetLibrary, writePreferredLibraryId } from "@/lib/libraries";
import type { QueryRequest } from "@/types/api";
import { FOCUS_SEARCH_EVENT } from "@/Layout";
import { Markdown } from "@/components/Markdown";
import { Badge, Button, Kbd, Segmented, cn } from "@/components/ui";
import { buildAnswerExport } from "@/features/search/export";
import { stripLeadingTitle } from "@/lib/outline";
import {
  EvidenceCard,
  EvidenceEmpty,
  EvidenceInspector,
  EvidenceSkeleton,
  IdleState,
  Stepper,
  type QuickSearchMode,
} from "./search/components";
import { asRecord, isAbortLike, readError, runDemoSearch } from "./search/demo";

type DrawerSetter = (drawer: { open: boolean; title: string; content: ReactNode }) => void;
type EvidenceFilter = "all" | "fulltext" | "structured";

const DEFAULT_QUESTION = "BTK inhibitors in CLL treatment outcomes";

export function SearchPage() {
  const { id: routeQueryId } = useParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { setDrawer } = useOutletContext<{ setDrawer: DrawerSetter }>();
  const demo = isDemoMode();
  const { queryId, statusStep, statusDetail, evidence, answer, done, cancelled, error, reset, applyEvent } =
    useQueryStore();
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
  const [statusLines, setStatusLines] = useState<string[]>([]);
  const [highlightCtx, setHighlightCtx] = useState<string | null>(null);
  const [focusCtx, setFocusCtx] = useState<string | null>(null);
  const [filter, setFilter] = useState<EvidenceFilter>("all");
  const [copied, setCopied] = useState(false);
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

  const evidenceById = useMemo(() => new Map(evidence.map((item) => [item.contextId, item])), [evidence]);
  const evidenceByRank = useMemo(() => new Map(evidence.map((item) => [item.rank, item])), [evidence]);
  const answerBody = useMemo(() => stripLeadingTitle(answer), [answer]);
  const sortedEvidence = useMemo(() => [...evidence].sort((a, b) => a.rank - b.rank), [evidence]);
  const visibleEvidence = useMemo(
    () => sortedEvidence.filter((item) => matchesFilter(item, filter)),
    [filter, sortedEvidence],
  );
  const paperCount = useMemo(
    () => new Set(sortedEvidence.map((item) => item.paperId ?? item.docTitle ?? item.contextId)).size,
    [sortedEvidence],
  );
  const isRunning = statusStep !== "idle" && !done;

  const clearDemoTimers = useCallback(() => {
    for (const timer of demoTimers.current) clearTimeout(timer);
    demoTimers.current = [];
  }, []);

  const stopStream = useCallback(() => {
    streamRef.current?.controller.abort();
    streamRef.current = null;
    clearDemoTimers();
  }, [clearDemoTimers]);

  const pushStatus = useCallback((detail: string) => {
    if (detail.trim().length === 0) return;
    setStatusLines((current) => [...current.slice(-9), detail]);
  }, []);

  const resetView = useCallback(() => {
    setStatusLines([]);
    setHighlightCtx(null);
    setFocusCtx(null);
    setFilter("all");
    setCopied(false);
  }, []);

  const handleStreamEvent = useCallback(
    (event: { type: string; data: unknown }) => {
      if (event.type === "progress") {
        pushStatus(formatProgressDetail(asRecord(event.data)));
      }
      if (event.type === "status") {
        const data = asRecord(event.data);
        if (typeof data.detail === "string") pushStatus(data.detail);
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
    [applyEvent, navigate, pushStatus, routeQueryId],
  );

  const applyStreamFailure = useCallback(
    (err: unknown) => {
      if (isAbortLike(err)) return;
      applyEvent({ type: "error", data: { message: readError(err) } });
    },
    [applyEvent],
  );

  useEffect(() => {
    if (routeQueryId != null) return;
    stopStream();
    reset();
    resetView();
    startedAtRef.current = null;
    setElapsedMs(null);
  }, [reset, resetView, routeQueryId, stopStream]);

  useEffect(() => {
    if (demo || routeQueryId == null || streamRef.current?.queryId === routeQueryId) return;
    const controller = new AbortController();
    streamRef.current = { controller, queryId: routeQueryId, source: "reconnect" };
    reset();
    resetView();
    // A replayed run was not timed in this tab; the persisted duration (seconds) stands in for it.
    startedAtRef.current = null;
    setElapsedMs(null);
    // Restore the query's real question and search mode so the input and Stepper match the run
    // (the SSE replay carries neither).
    let cancelled = false;
    void api
      .getQuery(routeQueryId)
      .then((query) => {
        if (cancelled) return;
        setQuestion(query.question);
        if (query.searchMode === "local" || query.searchMode === "hybrid" || query.searchMode === "online") {
          setSearchMode(query.searchMode);
        }
        if (typeof query.duration === "number" && Number.isFinite(query.duration)) setElapsedMs(query.duration * 1000);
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

  // ⌘K from anywhere in the shell lands in the composer.
  useEffect(() => {
    // Select the previous question so typing replaces it, the way an address bar behaves.
    const focus = () => {
      textareaRef.current?.focus();
      textareaRef.current?.select();
    };
    window.addEventListener(FOCUS_SEARCH_EVENT, focus);
    return () => window.removeEventListener(FOCUS_SEARCH_EVENT, focus);
  }, []);

  // The composer grows with the question (up to ~6 lines) instead of scrolling inside one line.
  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (element == null) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 168)}px`;
  }, [question]);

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
      onEvent: handleStreamEvent,
    })
      .catch(applyStreamFailure)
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
    question,
    reset,
    resetView,
    scopeLibraryId,
    searchMode,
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
        void api.cancelQuery(activeQueryId).catch((err) => {
          applyEvent({ type: "error", data: { message: readError(err) } });
        });
      }
    }
    applyEvent({
      type: "status",
      data: { queryId: activeQueryId ?? undefined, step: "cancelled", detail: t("search.cancelledByUser") },
    });
    pushStatus(t("search.cancelledByUser"));
  }, [applyEvent, clearDemoTimers, demo, pushStatus, queryId, t]);

  // A citation chip points at the card in the evidence panel; Inspect on the card opens the drawer.
  const focusEvidence = useCallback((item: EvidenceEvent) => {
    setFilter("all");
    setFocusCtx(item.contextId);
    window.setTimeout(() => {
      document.getElementById(`evidence-${item.contextId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, 0);
  }, []);

  const openEvidence = useCallback(
    (item: EvidenceEvent) => {
      setDrawer({
        open: true,
        title: `${item.docTitle ?? t("search.untitled")}${item.pageNum != null ? ` — ${t("search.pageLabel", { page: item.pageNum })}` : ""}`,
        content: <EvidenceInspector item={item} />,
      });
    },
    [setDrawer, t],
  );

  const citationContext = useMemo(
    () => ({ evidenceById, evidenceByRank, onHighlight: setHighlightCtx, onOpen: focusEvidence }),
    [evidenceById, evidenceByRank, focusEvidence],
  );

  const copyAnswer = useCallback(() => {
    const text = buildAnswerExport(answer, sortedEvidence, t("search.references"));
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  }, [answer, sortedEvidence, t]);

  const modeOptions = useMemo(
    () => [
      { value: "local" as const, label: t("search.modeLocal"), icon: Database, title: t("search.modeLocalDesc") },
      { value: "hybrid" as const, label: t("search.modeHybrid"), icon: Layers3, title: t("search.modeHybridDesc") },
      { value: "online" as const, label: t("search.modeOnline"), icon: Globe2, title: t("search.modeOnlineDesc") },
    ],
    [t],
  );
  const modeHint =
    searchMode === "local"
      ? t("search.modeLocalDesc")
      : searchMode === "hybrid"
        ? t("search.modeHybridDesc")
        : t("search.modeOnlineDesc");
  const hasRun = statusStep !== "idle";

  return (
    <div
      data-testid="search-workspace"
      className="grid h-full min-w-0 grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(320px,1fr)] bg-surface md:grid-cols-[minmax(0,1fr)_clamp(300px,36%,30rem)] md:grid-rows-1 lg:grid-cols-[minmax(0,1fr)_clamp(320px,34%,34rem)] lg:grid-rows-1"
    >
      <section className="flex min-h-0 min-w-0 flex-col">
        <div
          data-testid="search-answer-column"
          className="flex min-h-0 w-full flex-1 flex-col px-4 py-5 sm:px-6 sm:py-6 2xl:px-10"
        >
          <div
            className={cn(
              "rounded-xl border bg-surface shadow-card transition-[border-color,box-shadow] focus-within:border-accent/60 focus-within:ring-4 focus-within:ring-accent-soft",
              isRunning ? "border-line" : "border-line-strong/70",
            )}
          >
            <div className="flex items-start gap-2 px-4 pt-3">
              <Search size={18} className="mt-0.5 shrink-0 text-faint" />
              <textarea
                ref={textareaRef}
                rows={1}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                onKeyDown={(event) => {
                  // Enter submits; Shift+Enter adds a line; never submit while an IME is composing.
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    runSearch();
                  }
                }}
                placeholder={t("search.placeholder")}
                aria-label={t("search.question")}
                className="min-w-0 flex-1 resize-none border-0 bg-transparent py-0.5 text-[15px] leading-6 text-ink outline-none placeholder:text-faint"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 px-3 pb-2.5 pt-2">
              <Segmented value={searchMode} options={modeOptions} onChange={setSearchMode} disabled={isRunning} />
              {!demo && (
                <LibraryPicker
                  libraries={libraries}
                  value={scopeLibraryId}
                  onChange={setScopeLibraryId}
                  allowAll
                  disabled={isRunning}
                  ariaLabel={t("search.scope")}
                />
              )}
              {!demo && needsIngestTarget && libraries.length > 0 && (
                <label className="flex min-w-0 items-center gap-1 text-[11px] text-faint">
                  <span className="shrink-0">{t("search.ingestTo")}</span>
                  <LibraryPicker
                    libraries={libraries}
                    value={ingestLibraryId}
                    onChange={(id) => {
                      if (id != null) {
                        setIngestLibraryId(id);
                        writePreferredLibraryId(id);
                      }
                    }}
                    disabled={isRunning}
                    ariaLabel={t("search.ingestTo")}
                  />
                </label>
              )}
              <span className="hidden min-w-0 truncate text-[11px] text-faint lg:inline">{modeHint}</span>
              <div className="ml-auto flex items-center gap-2">
                <span className="hidden items-center gap-1 text-[11px] text-faint md:flex">
                  <Kbd>⏎</Kbd> {t("common.search")}
                </span>
                {isRunning ? (
                  <Button variant="secondary" icon={Square} onClick={cancelSearch}>
                    {t("common.cancel")}
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    icon={Search}
                    onClick={runSearch}
                    disabled={question.trim().length === 0 || (needsIngestTarget && ingestTarget == null && !demo)}
                  >
                    {t("common.search")}
                  </Button>
                )}
              </div>
            </div>
          </div>

          {hasRun && (
            <div className="mt-4 rounded-lg border border-line bg-paper px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <Stepper
                  mode={searchMode}
                  statusStep={statusStep}
                  done={done}
                  interrupted={cancelled || error != null}
                />
                {elapsedMs != null && startedAtRef.current != null && (
                  <span className="ml-auto font-mono text-[11px] tabular-nums text-muted">
                    {formatElapsed(elapsedMs)}
                  </span>
                )}
              </div>
              {(statusDetail.length > 0 || statusLines.length > 0) && (
                <details className="mt-2" open={!done}>
                  <summary className="cursor-pointer select-none text-[11px] text-muted hover:text-ink">
                    {t("search.runLog")} · {statusLines.length > 0 ? statusLines.length : 1}
                  </summary>
                  <div className="mt-1.5 max-h-32 overflow-y-auto rounded-md border border-line bg-surface px-3 py-2 font-mono text-[11px] leading-5">
                    {(statusLines.length > 0 ? statusLines : [statusDetail]).map((line, index, lines) => (
                      <div
                        key={`${line}-${index}`}
                        className={index === lines.length - 1 ? "text-ink-2" : "text-faint"}
                      >
                        {line}
                      </div>
                    ))}
                  </div>
                </details>
              )}
              {error != null && (
                <div className="mt-2 rounded-md border border-danger/20 bg-danger-soft px-3 py-2 text-xs text-danger">
                  {error}
                </div>
              )}
            </div>
          )}

          {/* The answer scrolls on its own so the evidence panel beside it stays put. */}
          <article className="min-h-0 flex-1 overflow-y-auto py-6">
            {answer.length > 0 ? (
              <div className="max-w-[72ch]">
                <header className="mb-5 border-b border-line pb-4">
                  <h1 className="whitespace-pre-line font-serif text-xl font-semibold leading-snug tracking-tight text-ink">
                    {question}
                  </h1>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                    <Badge tone="neutral">{t(`search.mode${capitalize(searchMode)}`)}</Badge>
                    <span>{t("search.evidenceSummary", { chunks: sortedEvidence.length, papers: paperCount })}</span>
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
                  <footer className="mt-6 flex flex-wrap items-center gap-2 border-t border-line pt-4">
                    <Button icon={copied ? Check : Copy} onClick={copyAnswer}>
                      {copied ? t("search.copied") : t("search.copyAnswer")}
                    </Button>
                    <Button icon={RefreshCw} onClick={runSearch}>
                      {t("search.rerun")}
                    </Button>
                    <Button icon={FlaskConical} onClick={() => navigate("/dr", { state: { question } })}>
                      {t("search.toDeepResearch")}
                    </Button>
                  </footer>
                )}
              </div>
            ) : statusStep === "idle" ? (
              <IdleState setQuestion={setQuestion} />
            ) : done ? (
              // Terminal with no answer (cancelled / errored / empty result): no spinner. For a
              // cancel, prefer the reason carried in statusDetail ("Server restarted") over the generic label.
              <div className="max-w-[72ch] rounded-lg border border-line bg-paper px-4 py-3 text-sm text-ink-2">
                <p>{cancelled ? statusDetail || t("search.cancelledByUser") : (error ?? t("search.noAnswer"))}</p>
                {!cancelled && error == null && <p className="mt-1 text-xs text-muted">{t("search.noAnswerHint")}</p>}
                <Button icon={RefreshCw} onClick={runSearch} className="mt-3">
                  {t("search.rerun")}
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-sm text-muted">
                <Loader2 size={16} className="animate-spin" />
                {statusDetail || t("search.waitingForStream")}
              </div>
            )}
          </article>
        </div>
      </section>

      <aside
        data-testid="search-evidence-panel"
        className="flex min-h-0 min-w-0 flex-col border-t border-line bg-paper md:border-l md:border-t-0"
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t("search.evidence")}</span>
          <span className="font-mono text-[11px] text-faint">{sortedEvidence.length}</span>
          {sortedEvidence.length > 0 && (
            <Segmented
              size="xs"
              className="ml-auto"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: t("search.filterAll") },
                { value: "fulltext", label: t("search.filterFullText") },
                { value: "structured", label: t("search.filterStructured") },
              ]}
            />
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {isRunning && sortedEvidence.length === 0 && <EvidenceSkeleton />}
          {visibleEvidence.map((item) => (
            <EvidenceCard
              key={item.contextId}
              item={item}
              highlighted={highlightCtx === item.contextId || focusCtx === item.contextId}
              onOpen={() => openEvidence(item)}
            />
          ))}
          {sortedEvidence.length > 0 && visibleEvidence.length === 0 && (
            <div className="px-2 py-6 text-center text-xs text-faint">{t("search.filterEmpty")}</div>
          )}
          {!isRunning && sortedEvidence.length === 0 && <EvidenceEmpty />}
        </div>
      </aside>
    </div>
  );
}

function matchesFilter(item: EvidenceEvent, filter: EvidenceFilter): boolean {
  if (filter === "fulltext") return item.fullTextAvailable;
  if (filter === "structured")
    return item.objectType != null && item.objectType !== "chunk" && item.objectType !== "text";
  return true;
}

function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
