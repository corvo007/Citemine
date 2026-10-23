import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Database, FileText, Globe2, Layers3, Loader2, Search, Square } from "lucide-react";
import { api } from "@/lib/api/client";
import { isDemoMode } from "@/lib/demo";
import { reconnectQuery, streamQuery } from "@/lib/sse/stream";
import { formatProgressDetail, useQueryStore, type EvidenceEvent } from "@/stores/queryStore";
import type { QueryRequest } from "@/types/api";
import {
  EvidenceCard,
  EvidenceInspector,
  EvidenceSkeleton,
  IdleState,
  Stepper,
  type QuickSearchMode,
} from "./search/components";
import { Markdown } from "@/components/Markdown";
import { asRecord, isAbortLike, readError, runDemoSearch } from "./search/demo";

type DrawerSetter = (drawer: { open: boolean; title: string; content: ReactNode }) => void;

const MODE_OPTIONS: Array<{ key: QuickSearchMode; label: string; icon: typeof Search }> = [
  { key: "local", label: "Local", icon: Database },
  { key: "hybrid", label: "Hybrid", icon: Layers3 },
  { key: "online", label: "Online", icon: Globe2 },
];

const DEFAULT_QUESTION = "BTK inhibitors in CLL treatment outcomes";

export function SearchPage() {
  const { id: routeQueryId } = useParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { setDrawer } = useOutletContext<{ setDrawer: DrawerSetter }>();
  const demo = isDemoMode();
  const { queryId, statusStep, statusDetail, evidence, answer, done, cancelled, error, reset, applyEvent } =
    useQueryStore();
  const [question, setQuestion] = useState(demo ? DEFAULT_QUESTION : "");
  const [searchMode, setSearchMode] = useState<QuickSearchMode>("hybrid");
  const [statusLines, setStatusLines] = useState<string[]>([]);
  const [highlightCtx, setHighlightCtx] = useState<string | null>(null);
  const [focusCtx, setFocusCtx] = useState<string | null>(null);
  const streamRef = useRef<{ controller: AbortController; queryId: string | null; source: "run" | "reconnect" } | null>(
    null,
  );
  const demoTimers = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  // Set when the user clicks Cancel before the server queryId is known; the cancel is
  // deferred until the first status event delivers the queryId so the backend task is stopped.
  const pendingCancelRef = useRef(false);

  const evidenceById = useMemo(() => new Map(evidence.map((item) => [item.contextId, item])), [evidence]);
  const sortedEvidence = useMemo(() => [...evidence].sort((a, b) => a.rank - b.rank), [evidence]);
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
    setStatusLines([]);
    setHighlightCtx(null);
    setFocusCtx(null);
  }, [reset, routeQueryId, stopStream]);

  useEffect(() => {
    if (demo || routeQueryId == null || streamRef.current?.queryId === routeQueryId) return;
    const controller = new AbortController();
    streamRef.current = { controller, queryId: routeQueryId, source: "reconnect" };
    reset();
    setStatusLines([]);
    setHighlightCtx(null);
    setFocusCtx(null);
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
  }, [applyStreamFailure, demo, handleStreamEvent, reset, routeQueryId]);

  useEffect(() => stopStream, [stopStream]);

  const runSearch = useCallback(() => {
    const trimmed = question.trim();
    if (trimmed.length === 0 || isRunning) return;
    stopStream();
    reset();
    setStatusLines([]);
    setHighlightCtx(null);
    setFocusCtx(null);

    if (demo) {
      runDemoSearch(trimmed, searchMode, handleStreamEvent, demoTimers.current);
      return;
    }

    const controller = new AbortController();
    streamRef.current = { controller, queryId: null, source: "run" };
    const body: QueryRequest = { question: trimmed, searchMode, listOnly: false, fresh: false };
    void streamQuery(body, {
      signal: controller.signal,
      onEvent: handleStreamEvent,
    })
      .catch(applyStreamFailure)
      .finally(() => {
        if (streamRef.current?.controller === controller) streamRef.current = null;
      });
  }, [applyStreamFailure, demo, handleStreamEvent, isRunning, question, reset, searchMode, stopStream]);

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
    setFocusCtx(item.contextId);
    document.getElementById(`evidence-${item.contextId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);

  const openEvidence = useCallback(
    (item: EvidenceEvent) => {
      setDrawer({
        open: true,
        title: `${item.docTitle ?? t("search.untitled")}${item.pageNum != null ? ` — ${t("search.page")} ${item.pageNum}` : ""}`,
        content: <EvidenceInspector item={item} />,
      });
    },
    [setDrawer, t],
  );

  return (
    <div
      data-testid="search-workspace"
      className="grid h-full min-w-0 grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(320px,1fr)] bg-white md:grid-cols-[minmax(0,1fr)_clamp(300px,36%,30rem)] md:grid-rows-1 lg:grid-cols-[minmax(0,1fr)_clamp(320px,34%,34rem)] lg:grid-rows-1"
    >
      <section className="flex min-h-0 min-w-0 flex-col">
        <div
          data-testid="search-answer-column"
          className="flex min-h-0 w-full flex-1 flex-col px-4 py-5 sm:px-6 sm:py-7 2xl:px-8"
        >
          <div className="rounded-md border border-slate-200 bg-white p-3 shadow-sm">
            <div className="flex items-center gap-2">
              <Search size={18} className="shrink-0 text-slate-400" />
              <input
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") runSearch();
                }}
                placeholder={t("search.placeholder")}
                className="min-w-0 flex-1 border-0 bg-transparent text-sm text-slate-950 outline-none placeholder:text-slate-400"
              />
              {isRunning ? (
                <button
                  type="button"
                  onClick={cancelSearch}
                  className="flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
                >
                  <Square size={13} />
                  {t("common.cancel")}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={runSearch}
                  className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700"
                >
                  <Search size={13} />
                  {t("common.search")}
                </button>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {MODE_OPTIONS.map((mode) => (
                <button
                  key={mode.key}
                  type="button"
                  onClick={() => setSearchMode(mode.key)}
                  disabled={isRunning}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium ${
                    searchMode === mode.key
                      ? "bg-blue-50 text-blue-700 ring-1 ring-blue-200"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  } disabled:cursor-not-allowed disabled:opacity-60`}
                >
                  <mode.icon size={13} />
                  {mode.label}
                </button>
              ))}
            </div>
          </div>

          {statusStep !== "idle" && (
            <div className="mt-5 rounded-md border border-slate-200 bg-slate-50 p-3">
              <Stepper mode={searchMode} statusStep={statusStep} done={done} interrupted={cancelled || error != null} />
              {(statusDetail.length > 0 || statusLines.length > 0) && (
                <details className="mt-3" open={!done}>
                  <summary className="cursor-pointer select-none text-xs text-slate-500">
                    {t("search.runLog")} ({statusLines.length > 0 ? statusLines.length : 1})
                  </summary>
                  <div className="mt-2 max-h-32 overflow-y-auto rounded-md border border-slate-200 bg-white px-3 py-2">
                    {(statusLines.length > 0 ? statusLines : [statusDetail]).map((line, index) => (
                      <div
                        key={`${line}-${index}`}
                        className={
                          index === statusLines.length - 1 ? "text-xs text-slate-700" : "text-xs text-slate-400"
                        }
                      >
                        {line}
                      </div>
                    ))}
                  </div>
                </details>
              )}
              {error != null && (
                <div className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </div>
              )}
            </div>
          )}

          <article className="min-h-0 flex-1 py-6">
            {answer.length > 0 ? (
              <div className="text-slate-800">
                <Markdown
                  content={answer}
                  citations={{ evidenceById, onHighlight: setHighlightCtx, onOpen: focusEvidence }}
                />
                {isRunning && statusStep === "answering" && <span className="cursor-blink" />}
              </div>
            ) : statusStep === "idle" ? (
              <IdleState setQuestion={setQuestion} />
            ) : done ? (
              // Terminal with no answer (cancelled / errored / empty result): no spinner. For a
              // cancel, prefer the reason carried in statusDetail ("Server restarted") over the generic label.
              <div className="text-sm text-slate-500">
                {cancelled
                  ? statusDetail || t("search.cancelledByUser")
                  : (error ?? (statusDetail || t("search.noAnswer")))}
              </div>
            ) : (
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <Loader2 size={16} className="animate-spin" />
                {statusDetail || t("search.waitingForStream")}
              </div>
            )}
          </article>
        </div>
      </section>

      <aside
        data-testid="search-evidence-panel"
        className="flex min-h-0 min-w-0 flex-col border-t border-slate-200 bg-slate-50 lg:border-l lg:border-t-0"
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t("search.evidence")}</div>
          <div className="text-xs text-slate-400">{sortedEvidence.length}</div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {isRunning && sortedEvidence.length === 0 && <EvidenceSkeleton />}
          {sortedEvidence.map((item) => (
            <EvidenceCard
              key={item.contextId}
              item={item}
              highlighted={highlightCtx === item.contextId || focusCtx === item.contextId}
              onOpen={() => openEvidence(item)}
            />
          ))}
          {!isRunning && sortedEvidence.length === 0 && (
            <div className="flex h-full items-center justify-center text-center text-sm text-slate-400">
              <div>
                <FileText size={30} className="mx-auto mb-2 text-slate-300" />
                {t("search.evidencePlaceholder")}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
