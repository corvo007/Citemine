import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import {
  Check,
  Copy,
  Database,
  ExternalLink,
  FileText,
  Globe2,
  Layers3,
  Loader2,
  Search,
  Square,
} from "lucide-react";
import { api } from "@/lib/api/client";
import { isDemoMode } from "@/lib/demo";
import { reconnectQuery, streamQuery } from "@/lib/sse/stream";
import { splitAnswerCitations } from "@/features/search/citations";
import { MOCK_ANSWER_PARTS, MOCK_EVIDENCE } from "@/mock/data";
import { useQueryStore, type EvidenceEvent } from "@/stores/queryStore";
import type { QueryRequest, SearchMode } from "@/types/api";

type DrawerSetter = (drawer: { open: boolean; title: string; content: string }) => void;
type QuickSearchMode = Exclude<SearchMode, "deep_research">;

const MODE_OPTIONS: Array<{ key: QuickSearchMode; label: string; icon: typeof Search }> = [
  { key: "local", label: "Local", icon: Database },
  { key: "hybrid", label: "Hybrid", icon: Layers3 },
  { key: "online", label: "Online", icon: Globe2 },
];

const STEPS: Record<QuickSearchMode, Array<{ key: string; label: string }>> = {
  local: [
    { key: "planning", label: "分析" },
    { key: "retrieval", label: "检索" },
    { key: "reranking", label: "排序" },
    { key: "evidence", label: "证据" },
    { key: "answering", label: "回答" },
  ],
  hybrid: [
    { key: "planning", label: "分析" },
    { key: "online_search", label: "在线" },
    { key: "retrieval", label: "本地" },
    { key: "reranking", label: "排序" },
    { key: "evidence", label: "证据" },
    { key: "answering", label: "回答" },
  ],
  online: [
    { key: "planning", label: "分析" },
    { key: "online_search", label: "在线" },
    { key: "retrieval", label: "入库检索" },
    { key: "reranking", label: "排序" },
    { key: "evidence", label: "证据" },
    { key: "answering", label: "回答" },
  ],
};

const DEFAULT_QUESTION = "BTK inhibitors in CLL treatment outcomes";

export function SearchPage() {
  const { id: routeQueryId } = useParams();
  const navigate = useNavigate();
  const { setDrawer } = useOutletContext<{ setDrawer: DrawerSetter }>();
  const demo = isDemoMode();
  const {
    queryId,
    statusStep,
    statusDetail,
    evidence,
    answer,
    done,
    error,
    reset,
    applyEvent,
  } = useQueryStore();
  const [question, setQuestion] = useState(DEFAULT_QUESTION);
  const [searchMode, setSearchMode] = useState<QuickSearchMode>("hybrid");
  const [statusLines, setStatusLines] = useState<string[]>([]);
  const [highlightCtx, setHighlightCtx] = useState<string | null>(null);
  const streamRef = useRef<{ controller: AbortController; queryId: string | null; source: "run" | "reconnect" } | null>(
    null,
  );
  const demoTimers = useRef<Array<ReturnType<typeof setTimeout>>>([]);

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
      if (event.type === "status") {
        const data = asRecord(event.data);
        if (typeof data.detail === "string") pushStatus(data.detail);
        if (typeof data.queryId === "string" && streamRef.current != null) {
          streamRef.current.queryId = data.queryId;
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
  }, [reset, routeQueryId, stopStream]);

  useEffect(() => {
    if (demo || routeQueryId == null || streamRef.current?.queryId === routeQueryId) return;
    const controller = new AbortController();
    streamRef.current = { controller, queryId: routeQueryId, source: "reconnect" };
    reset();
    setStatusLines([]);
    setHighlightCtx(null);
    void reconnectQuery(routeQueryId, undefined, {
      signal: controller.signal,
      onEvent: handleStreamEvent,
    })
      .catch(applyStreamFailure)
      .finally(() => {
        if (streamRef.current?.controller === controller) streamRef.current = null;
      });
    return () => {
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
    streamRef.current?.controller.abort();
    streamRef.current = null;
    if (activeQueryId != null && !demo) {
      void api.cancelQuery(activeQueryId).catch((err) => {
        applyEvent({ type: "error", data: { message: readError(err) } });
      });
    }
    applyEvent({
      type: "status",
      data: { queryId: activeQueryId ?? undefined, step: "cancelled", detail: "Cancelled by user" },
    });
    pushStatus("Cancelled by user");
  }, [applyEvent, clearDemoTimers, demo, pushStatus, queryId]);

  const openEvidence = useCallback(
    (item: EvidenceEvent) => {
      setDrawer({
        open: true,
        title: `${item.docTitle ?? "Untitled"}${item.pageNum != null ? ` — Page ${item.pageNum}` : ""}`,
        content: buildEvidenceInspector(item),
      });
    },
    [setDrawer],
  );

  return (
    <div
      data-testid="search-workspace"
      className="grid h-full min-w-0 grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(320px,1fr)] bg-white lg:grid-cols-[minmax(0,1fr)_clamp(320px,34%,34rem)] lg:grid-rows-1"
    >
      <section className="flex min-h-0 min-w-0 flex-col">
        <div data-testid="search-answer-column" className="flex min-h-0 w-full flex-1 flex-col px-4 py-5 sm:px-6 sm:py-7 2xl:px-8">
          <div className="rounded-md border border-slate-200 bg-white p-3 shadow-sm">
            <div className="flex items-center gap-2">
              <Search size={18} className="shrink-0 text-slate-400" />
              <input
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") runSearch();
                }}
                placeholder="输入研究问题..."
                className="min-w-0 flex-1 border-0 bg-transparent text-sm text-slate-950 outline-none placeholder:text-slate-400"
              />
              {isRunning ? (
                <button
                  type="button"
                  onClick={cancelSearch}
                  className="flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
                >
                  <Square size={13} />
                  Cancel
                </button>
              ) : (
                <button
                  type="button"
                  onClick={runSearch}
                  className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700"
                >
                  <Search size={13} />
                  Search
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
              <Stepper mode={searchMode} statusStep={statusStep} done={done} />
              {(statusDetail.length > 0 || statusLines.length > 0) && (
                <div className="mt-3 max-h-32 overflow-y-auto rounded-md border border-slate-200 bg-white px-3 py-2">
                  {(statusLines.length > 0 ? statusLines : [statusDetail]).map((line, index) => (
                    <div key={`${line}-${index}`} className={index === statusLines.length - 1 ? "text-xs text-slate-700" : "text-xs text-slate-400"}>
                      {line}
                    </div>
                  ))}
                </div>
              )}
              {error != null && <div className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
            </div>
          )}

          <article className="min-h-0 flex-1 py-6">
            {answer.length > 0 ? (
              <div className="prose prose-sm max-w-none text-slate-800">
                {renderAnswer(answer, evidenceById, setHighlightCtx, openEvidence)}
                {isRunning && statusStep === "answering" && <span className="cursor-blink" />}
              </div>
            ) : statusStep === "idle" ? (
              <IdleState setQuestion={setQuestion} />
            ) : (
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <Loader2 size={16} className="animate-spin" />
                {statusDetail || "Waiting for stream..."}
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
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Evidence</div>
          <div className="text-xs text-slate-400">{sortedEvidence.length}</div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {isRunning && sortedEvidence.length === 0 && <EvidenceSkeleton />}
          {sortedEvidence.map((item) => (
            <EvidenceCard
              key={item.contextId}
              item={item}
              highlighted={highlightCtx === item.contextId}
              onOpen={() => openEvidence(item)}
            />
          ))}
          {!isRunning && sortedEvidence.length === 0 && (
            <div className="flex h-full items-center justify-center text-center text-sm text-slate-400">
              <div>
                <FileText size={30} className="mx-auto mb-2 text-slate-300" />
                证据将出现在这里
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

function Stepper({ mode, statusStep, done }: { mode: QuickSearchMode; statusStep: string; done: boolean }) {
  const currentIndex = STEPS[mode].findIndex((step) => step.key === statusStep);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      {STEPS[mode].map((step, index) => {
        const active = !done && index === currentIndex;
        const complete = done || (currentIndex >= 0 && index < currentIndex);
        return (
          <div
            key={step.key}
            className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
              complete
                ? "bg-emerald-50 text-emerald-700"
                : active
                  ? "bg-blue-600 text-white"
                  : "bg-white text-slate-400 ring-1 ring-slate-200"
            }`}
          >
            {complete ? <Check size={12} /> : active ? <Loader2 size={12} className="animate-spin" /> : null}
            {step.label}
          </div>
        );
      })}
      {statusStep === "degradation" && <span className="rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-700">降级</span>}
      {statusStep === "cancelled" && <span className="rounded-md bg-slate-100 px-2 py-1 text-xs text-slate-500">已取消</span>}
    </div>
  );
}

function EvidenceCard({
  item,
  highlighted,
  onOpen,
}: {
  item: EvidenceEvent;
  highlighted: boolean;
  onOpen: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter") onOpen();
      }}
      className={`mb-2 rounded-md border bg-white p-3 text-left transition ${
        highlighted ? "border-blue-400 shadow-sm ring-2 ring-blue-100" : "border-slate-200 hover:border-slate-300 hover:shadow-sm"
      }`}
    >
      <div className="mb-1.5 flex items-center gap-1.5">
        <span className="flex h-5 min-w-5 items-center justify-center rounded bg-blue-600 px-1 text-[10px] font-bold text-white">
          {item.rank}
        </span>
        <QualityBadge value={item.sourceQuality} />
        {!item.fullTextAvailable && <span className="rounded border border-slate-300 px-1 py-0.5 text-[10px] font-medium text-slate-500">ABS</span>}
        <span className="ml-auto text-[10px] text-slate-400">{formatScore(item.rerankScore ?? item.score)}</span>
      </div>
      <div className="line-clamp-2 text-xs font-medium leading-tight text-slate-800">{item.docTitle ?? "Untitled"}</div>
      <div className="mt-1 truncate text-[11px] text-slate-500">
        {(item.docAuthors?.[0] ?? "Unknown")} {item.docYear != null ? `(${item.docYear})` : ""} · {item.docJournal ?? "Journal unknown"}
      </div>
      <p className="mt-2 line-clamp-3 text-[11px] leading-relaxed text-slate-600">{item.summary}</p>
      <div className="mt-2 flex items-center gap-2">
        <button type="button" onClick={(event) => { event.stopPropagation(); onOpen(); }} className="flex items-center gap-1 text-[10px] font-medium text-blue-600 hover:text-blue-800">
          <FileText size={11} /> Inspect
        </button>
        {item.externalUrl != null && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              window.open(item.externalUrl ?? undefined, "_blank", "noopener,noreferrer");
            }}
            className="flex items-center gap-1 text-[10px] text-slate-500 hover:text-slate-700"
          >
            <ExternalLink size={11} /> Open
          </button>
        )}
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            void navigator.clipboard.writeText(`[${item.contextId}] ${item.docTitle ?? ""}`);
          }}
          className="flex items-center gap-1 text-[10px] text-slate-400 hover:text-slate-600"
        >
          <Copy size={11} /> Copy
        </button>
      </div>
    </div>
  );
}

function QualityBadge({ value }: { value: number | null | undefined }) {
  if (value == null) return <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">Q?</span>;
  const style =
    value <= 1
      ? "bg-emerald-100 text-emerald-700"
      : value === 2
        ? "bg-blue-100 text-blue-700"
        : value === 3
          ? "bg-amber-100 text-amber-700"
          : "bg-slate-100 text-slate-600";
  return <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${style}`}>Q{value}</span>;
}

function EvidenceSkeleton() {
  return (
    <div className="space-y-2">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="rounded-md border border-slate-200 bg-white p-3">
          <div className="mb-3 flex items-center gap-2">
            <div className="h-5 w-5 animate-pulse rounded bg-slate-200" />
            <div className="h-3 flex-1 animate-pulse rounded bg-slate-200" />
          </div>
          <div className="space-y-1.5">
            <div className="h-2.5 animate-pulse rounded bg-slate-100" />
            <div className="h-2.5 w-4/5 animate-pulse rounded bg-slate-100" />
          </div>
        </div>
      ))}
    </div>
  );
}

function IdleState({ setQuestion }: { setQuestion: (question: string) => void }) {
  return (
    <div className="mt-16 text-center">
      <h1 className="text-lg font-medium text-slate-700">输入研究问题开始检索</h1>
      <p className="mt-1 text-sm text-slate-500">段落级证据 · 可溯源引用 · 跨源检索</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {["BTK inhibitors in CLL", "PROTAC degraders clinical trials", "mRNA vaccine stability"].map((sample) => (
          <button
            key={sample}
            type="button"
            onClick={() => setQuestion(sample)}
            className="rounded-md border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:border-slate-300 hover:bg-slate-50"
          >
            {sample}
          </button>
        ))}
      </div>
    </div>
  );
}

function renderAnswer(
  answer: string,
  evidenceById: Map<string, EvidenceEvent>,
  setHighlightCtx: (contextId: string | null) => void,
  openEvidence: (item: EvidenceEvent) => void,
) {
  return answer.split("\n").map((line, index) => {
    if (line.trim().length === 0) return <div key={`blank-${index}`} className="h-3" />;
    const content = renderInline(line, evidenceById, setHighlightCtx, openEvidence);
    if (line.startsWith("## ")) return <h2 key={index} className="mt-5 text-lg font-semibold text-slate-900">{renderInline(line.slice(3), evidenceById, setHighlightCtx, openEvidence)}</h2>;
    return <p key={index} className="my-2 leading-relaxed">{content}</p>;
  });
}

function renderInline(
  text: string,
  evidenceById: Map<string, EvidenceEvent>,
  setHighlightCtx: (contextId: string | null) => void,
  openEvidence: (item: EvidenceEvent) => void,
) {
  return splitAnswerCitations(text).map((part, index) => {
    if (part.type === "text") return <span key={index}>{part.text}</span>;
    const item = evidenceById.get(part.contextId);
    return (
      <button
        key={`${part.contextId}-${index}`}
        type="button"
        onMouseEnter={() => setHighlightCtx(part.contextId)}
        onMouseLeave={() => setHighlightCtx(null)}
        onClick={() => {
          if (item != null) openEvidence(item);
        }}
        className={`mx-0.5 rounded px-1 py-0.5 align-super text-[10px] font-semibold ${
          item == null ? "bg-red-50 text-red-600" : "bg-blue-100 text-blue-700 hover:bg-blue-200"
        }`}
        title={part.label}
      >
        {item?.rank ?? part.label}
      </button>
    );
  });
}

function runDemoSearch(
  question: string,
  mode: QuickSearchMode,
  handleEvent: (event: { type: string; data: unknown }) => void,
  timers: Array<ReturnType<typeof setTimeout>>,
) {
  const schedule = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
  const queryId = `demo-${Date.now()}`;
  const status = (step: string, detail: string, ms: number) =>
    schedule(ms, () => handleEvent({ type: "status", data: { queryId, step, detail } }));
  status("init", `Demo query: ${question}`, 20);
  status("planning", "Analyzing question", 250);
  status(mode === "local" ? "retrieval" : "online_search", mode === "local" ? "Searching local library" : "Searching online databases", 700);
  status("reranking", "Reranking candidates", 1200);
  schedule(1600, () => {
    for (const item of MOCK_EVIDENCE) {
      handleEvent({ type: "evidence", data: toDemoEvidence(item) });
    }
    handleEvent({ type: "status", data: { queryId, step: "answering", detail: "Generating answer" } });
  });
  let offset = 1800;
  for (const part of MOCK_ANSWER_PARTS) {
    schedule(offset, () => handleEvent({ type: "answer_delta", data: { text: part } }));
    offset += 35;
  }
  schedule(offset + 60, () => handleEvent({ type: "answer", data: { text: MOCK_ANSWER_PARTS.join("") } }));
  schedule(offset + 90, () => handleEvent({ type: "done", data: {} }));
}

function toDemoEvidence(item: (typeof MOCK_EVIDENCE)[number]): EvidenceEvent {
  return {
    contextId: item.contextId,
    rank: item.rank,
    paperId: null,
    summary: item.summary,
    score: item.score,
    rrfScore: item.score,
    rerankScore: item.rerankScore,
    strategy: "demo",
    sourceText: item.summary,
    objectType: item.objectType,
    pageNum: item.pageNum,
    docTitle: item.docTitle,
    docAuthors: item.docAuthors,
    docYear: item.docYear,
    docJournal: item.docJournal,
    docDoi: null,
    sourceQuality: item.sourceQuality,
    citationCount: item.citationCount,
    fullTextAvailable: item.fullTextAvailable,
    pdfUrl: item.fullTextAvailable ? `/api/papers/demo-${item.rank}/pdf` : null,
    fulltextSource: item.fullTextAvailable ? "demo_pdf" : "abstract_only",
    externalUrl: null,
    media: [],
  };
}

function buildEvidenceInspector(item: EvidenceEvent): string {
  const lines = [
    item.docTitle ?? "Untitled",
    `${item.docAuthors?.join(", ") ?? "Unknown authors"}${item.docYear != null ? ` (${item.docYear})` : ""}`,
    item.docJournal ?? "Journal unknown",
    item.docDoi != null ? `DOI: ${item.docDoi}` : null,
    item.pdfUrl != null ? `PDF: ${item.pdfUrl}` : null,
    item.externalUrl != null ? `External: ${item.externalUrl}` : null,
    item.fulltextSource != null ? `Fulltext source: ${item.fulltextSource}` : null,
    "",
    item.sourceText ?? item.summary,
  ];
  return lines.filter((line): line is string => line != null).join("\n");
}

function asRecord(data: unknown): Record<string, unknown> {
  return data != null && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

function isAbortLike(err: unknown): boolean {
  return (err instanceof DOMException || err instanceof Error) && err.name === "AbortError";
}

function readError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function formatScore(score: number | null | undefined): string {
  return score == null ? "n/a" : score.toFixed(2);
}
