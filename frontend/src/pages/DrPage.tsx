import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BarChart3, Clock, DollarSign, FlaskConical, Loader2, Send, Square, Users } from "lucide-react";
import { Markdown } from "@/components/Markdown";
import { DatabaseEvidenceCards } from "@/components/DatabaseEvidenceCards";
import { api } from "@/lib/api/client";
import { isDemoMode } from "@/lib/demo";
import { reconnectQuery, streamQuery } from "@/lib/sse/stream";
import { useDrStore, type DrTimelineEvent } from "@/stores/drStore";
import type { QueryRequest } from "@/types/api";
import { runDemoDr } from "./dr/demo";
import {
  ClinicalTrialCards,
  FdaLabelCards,
  FdaSafetyCards,
  readClinicalTrialReferences,
  readFdaLabelReferences,
  readFdaSafetyReferences,
} from "./dr/reference-cards";
import { asRecord, formatCost, formatMs, isAbortLike, readError, readNumber } from "./dr/shared";
import { Checkpoint, TimelineEvent } from "./dr/timeline";

const DEFAULT_DR_QUESTION = "What are the recent advances in CRISPR-Cas9 delivery methods for in vivo gene therapy?";

export function DrPage() {
  const { id: routeQueryId } = useParams();
  const navigate = useNavigate();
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
  const [question, setQuestion] = useState(demo ? DEFAULT_DR_QUESTION : "");
  const [tab, setTab] = useState<"timeline" | "report">("timeline");
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [newCount, setNewCount] = useState(0);
  const [userScrolled, setUserScrolled] = useState(false);
  const timelineRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<{ controller: AbortController; queryId: string | null; source: "run" | "reconnect" } | null>(
    null,
  );
  const demoTimers = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  const isRunning = timeline.length > 0 && !done;
  const succeeded = done && error == null && !cancelled;
  const barTone = succeeded
    ? "border-emerald-200 bg-emerald-50"
    : error != null
      ? "border-red-200 bg-red-50"
      : cancelled
        ? "border-slate-200 bg-slate-100"
        : "border-slate-200 bg-slate-50";
  const agentList = useMemo(() => Object.values(agents), [agents]);

  const clearDemoTimers = useCallback(() => {
    for (const timer of demoTimers.current) clearTimeout(timer);
    demoTimers.current = [];
  }, []);

  const stopStream = useCallback(() => {
    streamRef.current?.controller.abort();
    streamRef.current = null;
    clearDemoTimers();
  }, [clearDemoTimers]);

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

  useEffect(() => {
    if (routeQueryId != null) return;
    stopStream();
    reset();
    setTab("timeline");
    setExpanded(new Set());
    setNewCount(0);
    setUserScrolled(false);
  }, [reset, routeQueryId, stopStream]);

  useEffect(() => {
    if (demo || routeQueryId == null || streamRef.current?.queryId === routeQueryId) return;
    const controller = new AbortController();
    streamRef.current = { controller, queryId: routeQueryId, source: "reconnect" };
    reset();
    setTab("timeline");
    setExpanded(new Set());
    setNewCount(0);
    setUserScrolled(false);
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
  }, [applyStreamFailure, demo, handleStreamEvent, reset, routeQueryId]);

  useEffect(() => stopStream, [stopStream]);

  useEffect(() => {
    if (tab !== "timeline") return;
    if (userScrolled) {
      setNewCount((current) => current + 1);
      return;
    }
    timelineRef.current?.scrollTo({ top: timelineRef.current.scrollHeight });
  }, [tab, timeline.length, userScrolled]);

  const startResearch = useCallback(() => {
    const trimmed = question.trim();
    if (trimmed.length === 0 || isRunning) return;
    stopStream();
    reset();
    setTab("timeline");
    setExpanded(new Set());
    setNewCount(0);
    setUserScrolled(false);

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
  }, [applyStreamFailure, demo, handleStreamEvent, isRunning, question, reset, stopStream]);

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

  return (
    <div className="flex h-full min-w-0 flex-col bg-white">
      <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2 text-sm ${barTone}`}>
        <Metric icon={Clock} label={formatMs(readNumber(stats?.totalDurationMs) || aggregateStats.totalDurationMs)} />
        <Metric
          icon={DollarSign}
          label={formatCost(readNumber(stats?.estimatedCost) || aggregateStats.estimatedCost)}
        />
        <Metric icon={Users} label={`${agentList.length} ${t("dr.agents")}`} />
        <Metric
          icon={BarChart3}
          label={`${(readNumber(stats?.totalInputTokens) || aggregateStats.totalInputTokens).toLocaleString()} ${t("dr.tokensIn")}`}
        />
        {succeeded && <span className="text-xs font-medium text-emerald-700">{t("dr.done")}</span>}
        {cancelled && error == null && <span className="text-xs font-medium text-slate-600">{t("dr.cancelled")}</span>}
        {error != null && <span className="min-w-0 truncate text-xs font-medium text-red-700">{error}</span>}
        {error != null && !isRunning && !demo && (routeQueryId ?? streamRef.current?.queryId) != null && (
          <button
            type="button"
            onClick={resumeResearch}
            className="flex items-center gap-1.5 rounded-md border border-violet-200 bg-violet-50 px-2 py-1 text-xs font-medium text-violet-700 hover:bg-violet-100"
          >
            {t("dr.resume")}
          </button>
        )}
        {isRunning && (
          <button
            type="button"
            onClick={cancelResearch}
            className="ml-auto flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-100"
          >
            <Square size={11} />
            {t("common.cancel")}
          </button>
        )}
      </div>

      <div className="border-b border-slate-200 bg-white px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <FlaskConical size={18} className="shrink-0 text-violet-600" />
          <input
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") startResearch();
            }}
            placeholder={t("dr.question")}
            className="min-w-0 flex-1 rounded-md border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100"
          />
          <button
            type="button"
            onClick={startResearch}
            disabled={isRunning}
            className="flex items-center gap-1.5 rounded-md bg-violet-600 px-3 py-2 text-sm font-medium text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isRunning ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            {t("common.start")}
          </button>
        </div>
      </div>

      <div className="flex border-b border-slate-200 bg-white">
        <TabButton active={tab === "timeline"} onClick={() => setTab("timeline")}>
          {t("dr.timeline")}
        </TabButton>
        <TabButton active={tab === "report"} onClick={() => setTab("report")}>
          {t("dr.report")} {report.length > 0 && "✓"}
        </TabButton>
      </div>

      {tab === "timeline" ? (
        <div ref={timelineRef} onScroll={onTimelineScroll} className="relative min-h-0 flex-1 overflow-y-auto">
          {timeline.length === 0 ? (
            <div className="flex h-full items-center justify-center px-6 text-center">
              <div>
                <FlaskConical size={36} className="mx-auto mb-3 text-violet-300" />
                <h1 className="text-lg font-medium text-slate-700">{t("dr.emptyTitle")}</h1>
                <p className="mt-1 text-sm text-slate-500">{t("dr.emptyDesc")}</p>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl px-6 py-4">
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
          )}
          {userScrolled && newCount > 0 && (
            <button
              type="button"
              onClick={() => {
                timelineRef.current?.scrollTo({ top: timelineRef.current.scrollHeight });
                setUserScrolled(false);
                setNewCount(0);
              }}
              className="absolute bottom-4 right-6 rounded-full bg-blue-600 px-3 py-1.5 text-xs font-medium text-white shadow-lg hover:bg-blue-700"
            >
              {t("dr.newUpdates", { count: newCount })}
            </button>
          )}
        </div>
      ) : (
        <ReportView report={report} timeline={timeline} />
      )}
    </div>
  );
}

function Metric({ icon: Icon, label }: { icon: typeof Clock; label: string }) {
  return (
    <div className="flex items-center gap-1.5 text-slate-600">
      <Icon size={14} />
      <span className="font-mono text-xs">{label}</span>
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`border-b-2 px-4 py-2 text-xs font-medium ${active ? "border-violet-600 text-violet-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}
    >
      {children}
    </button>
  );
}

function ReportView({ report, timeline }: { report: string; timeline: DrTimelineEvent[] }) {
  const { t } = useTranslation();
  const facts = [...timeline].reverse().find((event) => event.type === "dr_writing_facts")?.data;
  const evidenceChunks = Array.isArray(facts?.evidenceChunks) ? facts.evidenceChunks.length : 0;
  const clinicalTrials = readClinicalTrialReferences(facts?.references);
  const fdaLabels = readFdaLabelReferences(facts?.references);
  const fdaSafetySnapshots = readFdaSafetyReferences(facts?.references);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl px-8 py-7">
        {evidenceChunks > 0 && (
          <div className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
            {t("dr.evidenceAudited", { count: evidenceChunks })}
          </div>
        )}
        {report.length > 0 ? (
          <>
            <Markdown content={report} className="text-slate-800" />
            {clinicalTrials.length > 0 && <ClinicalTrialCards trials={clinicalTrials} />}
            {fdaLabels.length > 0 && <FdaLabelCards labels={fdaLabels} />}
            {fdaSafetySnapshots.length > 0 && <FdaSafetyCards snapshots={fdaSafetySnapshots} />}
            <DatabaseEvidenceCards references={facts?.references} />
          </>
        ) : (
          <div className="rounded-md border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-sm text-slate-400">
            {t("dr.reportPlaceholder")}
          </div>
        )}
      </div>
    </div>
  );
}
