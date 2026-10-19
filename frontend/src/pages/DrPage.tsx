import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Clock,
  DollarSign,
  ExternalLink,
  FlaskConical,
  Loader2,
  Send,
  Square,
  Users,
} from "lucide-react";
import { Markdown } from "@/components/Markdown";
import { DatabaseEvidenceCards } from "@/components/DatabaseEvidenceCards";
import { api } from "@/lib/api/client";
import { isDemoMode } from "@/lib/demo";
import { reconnectQuery, streamQuery } from "@/lib/sse/stream";
import { MOCK_DR_EVENTS } from "@/mock/data";
import { useDrStore, type DrTimelineEvent } from "@/stores/drStore";
import type { QueryRequest } from "@/types/api";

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
  const [question, setQuestion] = useState(DEFAULT_DR_QUESTION);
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

function Checkpoint({
  interaction,
  onRespond,
}: {
  interaction: NonNullable<ReturnType<typeof useDrStore.getState>["pendingInteraction"]>;
  onRespond: (option: string, freeText?: string) => void;
}) {
  const { t } = useTranslation();
  const [freeText, setFreeText] = useState("");
  return (
    <div className="sticky top-0 z-10 mb-3 rounded-md border-2 border-amber-300 bg-amber-50 p-4 shadow-sm">
      <div className="mb-2 flex items-center gap-2">
        <AlertCircle size={16} className="text-amber-600" />
        <span className="text-sm font-semibold text-amber-900">{interaction.header ?? t("dr.decisionPoint")}</span>
      </div>
      <p className="text-sm leading-relaxed text-slate-700">{interaction.question}</p>
      <textarea
        value={freeText}
        onChange={(event) => setFreeText(event.target.value)}
        placeholder={t("dr.freeTextPlaceholder")}
        rows={2}
        className="mt-3 w-full resize-y rounded-md border border-amber-200 bg-white px-2 py-1.5 text-xs outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
      />
      <div className="mt-3 flex flex-wrap gap-2">
        {interaction.options.map((option, index) => (
          <button
            key={index}
            type="button"
            onClick={() => onRespond(option.label, freeText.trim().length > 0 ? freeText.trim() : undefined)}
            title={option.description}
            className={`flex flex-col items-start rounded-md px-3 py-1.5 text-left text-xs font-medium ${
              index === 0
                ? "bg-amber-600 text-white hover:bg-amber-700"
                : "border border-amber-300 text-amber-700 hover:bg-amber-100"
            }`}
          >
            <span>{option.label}</span>
            {option.description != null && (
              <span className={`mt-0.5 text-[10px] font-normal ${index === 0 ? "text-amber-100" : "text-amber-600"}`}>
                {option.description}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

function TimelineEvent({ event, expanded, toggle }: { event: DrTimelineEvent; expanded: boolean; toggle: () => void }) {
  const { t } = useTranslation();
  const summary = summarizeEvent(event);
  return (
    <div className="flex gap-3 border-l border-slate-200 py-2 pl-4">
      <div className="w-10 shrink-0 text-right font-mono text-[10px] text-slate-400">#{event.seq}</div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${eventPill(summary.kind)}`}>
            {summary.kind}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm text-slate-800">{summary.title}</span>
        </div>
        {summary.detail != null && (
          <button
            type="button"
            onClick={toggle}
            className="mt-1 flex items-center gap-0.5 text-[10px] text-slate-400 hover:text-slate-600"
          >
            {expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            {t("dr.details")}
          </button>
        )}
        {expanded && summary.detail != null && (
          <pre className="mt-1 max-h-64 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-2 text-[11px] leading-relaxed text-slate-600">
            {summary.detail}
          </pre>
        )}
      </div>
    </div>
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

interface ClinicalTrialReferenceView {
  refNum: number;
  nctId: string;
  title: string;
  phase: string | null;
  status: string | null;
  hasResults: boolean;
  accessDate: string;
  url: string;
  primaryOutcomes: string[];
}

function ClinicalTrialCards({ trials }: { trials: ClinicalTrialReferenceView[] }) {
  const { t } = useTranslation();
  return (
    <section className="mt-8 border-t border-slate-200 pt-5">
      <h2 className="mb-3 text-sm font-semibold text-slate-800">{t("dr.clinicalEvidence")}</h2>
      <div className="space-y-3">
        {trials.map((trial) => (
          <article key={trial.nctId} className="rounded-lg border border-violet-200 bg-violet-50/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-violet-700">
                  <span>[{trial.refNum}]</span>
                  <span>{trial.nctId}</span>
                </div>
                <h3 className="mt-1 text-sm font-medium leading-snug text-slate-900">{trial.title}</h3>
              </div>
              <a
                href={trial.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-violet-200 bg-white px-2 py-1 text-xs font-medium text-violet-700 hover:bg-violet-100"
              >
                {t("dr.openTrial")} <ExternalLink size={11} />
              </a>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-slate-600">
              <span className="rounded bg-white px-2 py-0.5">{trial.phase ?? t("dr.phaseUnknown")}</span>
              <span className="rounded bg-white px-2 py-0.5">{trial.status ?? t("dr.statusUnknown")}</span>
              <span
                className={`rounded px-2 py-0.5 ${trial.hasResults ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}
              >
                {trial.hasResults ? t("dr.trialResultsPosted") : t("dr.trialNoResults")}
              </span>
              <span className="rounded bg-white px-2 py-0.5">{t("dr.accessed", { date: trial.accessDate })}</span>
            </div>
            {trial.primaryOutcomes.length > 0 && (
              <div className="mt-3 text-xs text-slate-700">
                <span className="font-medium">{t("dr.primaryOutcomes")}:</span> {trial.primaryOutcomes.join("; ")}
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

function readClinicalTrialReferences(value: unknown): ClinicalTrialReferenceView[] {
  if (!Array.isArray(value)) return [];
  const trials: ClinicalTrialReferenceView[] = [];
  for (const item of value) {
    const ref = asRecord(item);
    if (ref.kind !== "clinical_trial" || typeof ref.nctId !== "string" || typeof ref.url !== "string") continue;
    const snapshot = asRecord(ref.snapshot);
    const primaryOutcomes = Array.isArray(snapshot.primaryOutcomes)
      ? snapshot.primaryOutcomes
          .map((outcome) => asRecord(outcome).measure)
          .filter((measure): measure is string => typeof measure === "string" && measure.length > 0)
          .slice(0, 3)
      : [];
    trials.push({
      refNum: typeof ref.refNum === "number" ? ref.refNum : 0,
      nctId: ref.nctId,
      title: typeof ref.title === "string" ? ref.title : ref.nctId,
      phase: typeof ref.phase === "string" ? ref.phase : null,
      status: typeof ref.status === "string" ? ref.status : null,
      hasResults: ref.hasResults === true,
      accessDate: typeof ref.accessDate === "string" ? ref.accessDate : "",
      url: ref.url,
      primaryOutcomes,
    });
  }
  return trials.sort((a, b) => a.refNum - b.refNum);
}

interface FdaLabelReferenceView {
  refNum: number;
  setId: string;
  brandNames: string[];
  genericNames: string[];
  applicationNumbers: string[];
  productTypes: string[];
  effectiveTime: string | null;
  version: string | null;
  accessDate: string;
  url: string;
  hasBoxedWarning: boolean;
}

function FdaLabelCards({ labels }: { labels: FdaLabelReferenceView[] }) {
  const { t } = useTranslation();
  return (
    <section className="mt-8 border-t border-slate-200 pt-5">
      <h2 className="mb-3 text-sm font-semibold text-slate-800">{t("dr.fdaLabelEvidence")}</h2>
      <div className="space-y-3">
        {labels.map((label) => {
          const displayName = label.brandNames.join(" / ") || label.genericNames.join(" / ") || label.setId;
          return (
            <article key={label.setId} className="rounded-lg border border-sky-200 bg-sky-50/60 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-sky-700">
                    <span>[{label.refNum}]</span>
                    <span>{t("dr.fdaStructuredLabel")}</span>
                  </div>
                  <h3 className="mt-1 text-sm font-medium leading-snug text-slate-900">{displayName}</h3>
                  {label.genericNames.length > 0 && (
                    <p className="mt-1 text-xs text-slate-600">
                      <span className="font-medium">{t("dr.genericName")}:</span> {label.genericNames.join(" / ")}
                    </p>
                  )}
                </div>
                <a
                  href={label.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-sky-200 bg-white px-2 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100"
                >
                  {t("dr.openDailyMed")} <ExternalLink size={11} />
                </a>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                <span className="rounded bg-white px-2 py-0.5">SPL set {label.setId}</span>
                {label.applicationNumbers.length > 0 && (
                  <span className="rounded bg-white px-2 py-0.5">
                    {t("dr.applicationNumber")}: {label.applicationNumbers.join(", ")}
                  </span>
                )}
                {label.productTypes.length > 0 && (
                  <span className="rounded bg-white px-2 py-0.5">
                    {t("dr.productType")}: {label.productTypes.join(", ")}
                  </span>
                )}
                {label.effectiveTime != null && (
                  <span className="rounded bg-white px-2 py-0.5">
                    {t("dr.effectiveDate")}: {formatFdaDate(label.effectiveTime)}
                  </span>
                )}
                {label.version != null && (
                  <span className="rounded bg-white px-2 py-0.5">
                    {t("dr.labelVersion")}: {label.version}
                  </span>
                )}
                <span className="rounded bg-white px-2 py-0.5">{t("dr.accessed", { date: label.accessDate })}</span>
              </div>
              <div
                className={`mt-3 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ${
                  label.hasBoxedWarning ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-600"
                }`}
              >
                <AlertCircle size={13} />
                {label.hasBoxedWarning ? t("dr.boxedWarningPresent") : t("dr.boxedWarningAbsent")}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function readFdaLabelReferences(value: unknown): FdaLabelReferenceView[] {
  if (!Array.isArray(value)) return [];
  const labels: FdaLabelReferenceView[] = [];
  for (const item of value) {
    const ref = asRecord(item);
    if (ref.kind !== "fda_label" || typeof ref.setId !== "string" || typeof ref.url !== "string") continue;
    const snapshot = asRecord(ref.snapshot);
    const sections = asRecord(snapshot.sections);
    labels.push({
      refNum: typeof ref.refNum === "number" ? ref.refNum : 0,
      setId: ref.setId,
      brandNames: readStringArray(ref.brandNames),
      genericNames: readStringArray(ref.genericNames),
      applicationNumbers: readStringArray(ref.applicationNumbers),
      productTypes:
        readStringArray(ref.productTypes).length > 0
          ? readStringArray(ref.productTypes)
          : readStringArray(snapshot.productTypes),
      effectiveTime: typeof ref.effectiveTime === "string" ? ref.effectiveTime : null,
      version: typeof ref.version === "string" ? ref.version : null,
      accessDate: typeof ref.accessDate === "string" ? ref.accessDate : "",
      url: ref.url,
      hasBoxedWarning: readStringArray(sections.boxed_warning).length > 0,
    });
  }
  return labels.sort((a, b) => a.refNum - b.refNum);
}

interface FdaSafetyReferenceView {
  refNum: number;
  drugName: string;
  queryScope: string;
  searchField: string;
  searchTerms: string[];
  startDate: string | null;
  endDate: string | null;
  totalReportCount: number;
  seriousReportCount: number;
  deathReportCount: number;
  topReactions: Array<{ term: string; reportCount: number }>;
  datasetLastUpdated: string | null;
  accessDate: string;
  url: string;
}

function FdaSafetyCards({ snapshots }: { snapshots: FdaSafetyReferenceView[] }) {
  const { t } = useTranslation();
  return (
    <section className="mt-8 border-t border-slate-200 pt-5">
      <h2 className="mb-3 text-sm font-semibold text-slate-800">{t("dr.fdaSafetyEvidence")}</h2>
      <div className="space-y-3">
        {snapshots.map((snapshot) => (
          <article
            key={`${snapshot.refNum}:${snapshot.url}`}
            className="rounded-lg border border-amber-300 bg-amber-50/70 p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-amber-800">
                  <span>[{snapshot.refNum}]</span>
                  <span>openFDA FAERS</span>
                </div>
                <h3 className="mt-1 text-sm font-medium leading-snug text-slate-900">{snapshot.drugName}</h3>
                <p className="mt-1 text-xs text-slate-600">
                  {t("dr.queryScope")}: {snapshot.queryScope} · {snapshot.searchField}=[
                  {snapshot.searchTerms.join(" OR ")}]
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {t("dr.reportingDateRange")}: {formatFaersDateRange(snapshot.startDate, snapshot.endDate, t)}
                </p>
              </div>
              <a
                href={snapshot.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100"
              >
                {t("dr.openReproducibleQuery")} <ExternalLink size={11} />
              </a>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <FaersCount label={t("dr.totalReports")} value={snapshot.totalReportCount} />
              <FaersCount label={t("dr.seriousReports")} value={snapshot.seriousReportCount} />
              <FaersCount label={t("dr.deathReports")} value={snapshot.deathReportCount} />
            </div>
            {snapshot.topReactions.length > 0 && (
              <div className="mt-3 text-xs text-slate-700">
                <div className="font-medium">{t("dr.topReportedReactions")}</div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {snapshot.topReactions.map((reaction) => (
                    <span key={reaction.term} className="rounded bg-white px-2 py-1">
                      {reaction.term}: {reaction.reportCount.toLocaleString()}
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-slate-600">
              <span className="rounded bg-white px-2 py-0.5">
                {t("dr.datasetUpdated")}: {snapshot.datasetLastUpdated ?? t("dr.notAvailable")}
              </span>
              <span className="rounded bg-white px-2 py-0.5">{t("dr.accessed", { date: snapshot.accessDate })}</span>
            </div>
            <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-100 px-3 py-2 text-xs font-medium leading-relaxed text-amber-950">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <span>{t("dr.faersInterpretationWarning")}</span>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function FaersCount({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border border-amber-200 bg-white px-3 py-2">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="mt-0.5 font-mono text-base font-semibold text-slate-900">{value.toLocaleString()}</div>
    </div>
  );
}

function readFdaSafetyReferences(value: unknown): FdaSafetyReferenceView[] {
  if (!Array.isArray(value)) return [];
  const snapshots: FdaSafetyReferenceView[] = [];
  for (const item of value) {
    const ref = asRecord(item);
    if (ref.kind !== "fda_safety" || typeof ref.url !== "string") continue;
    const snapshot = asRecord(ref.snapshot);
    const identity = asRecord(snapshot.identity);
    const query = asRecord(snapshot.query);
    const totalReportCount = readFiniteNumber(ref.totalReportCount ?? snapshot.totalReportCount);
    const seriousReportCount = readFiniteNumber(ref.seriousReportCount ?? snapshot.seriousReportCount);
    const deathReportCount = readFiniteNumber(ref.deathReportCount ?? snapshot.deathReportCount);
    if (totalReportCount == null || seriousReportCount == null || deathReportCount == null) continue;
    const topReactions = Array.isArray(snapshot.topReactions)
      ? snapshot.topReactions
          .map((item) => {
            const reaction = asRecord(item);
            const reportCount = readFiniteNumber(reaction.reportCount);
            return typeof reaction.term === "string" && reportCount != null
              ? { term: reaction.term, reportCount }
              : null;
          })
          .filter((item): item is { term: string; reportCount: number } => item != null)
          .slice(0, 10)
      : [];
    const drugName =
      typeof ref.drugName === "string"
        ? ref.drugName
        : typeof identity.openFdaSearchTerm === "string"
          ? identity.openFdaSearchTerm
          : "openFDA FAERS";
    snapshots.push({
      refNum: typeof ref.refNum === "number" ? ref.refNum : 0,
      drugName,
      queryScope: typeof identity.queryScope === "string" ? identity.queryScope : "n/a",
      searchField: typeof query.searchField === "string" ? query.searchField : "n/a",
      searchTerms:
        readStringArray(query.searchTerms).length > 0
          ? readStringArray(query.searchTerms)
          : typeof query.searchTerm === "string"
            ? [query.searchTerm]
            : [drugName],
      startDate: typeof query.startDate === "string" ? query.startDate : null,
      endDate: typeof query.endDate === "string" ? query.endDate : null,
      totalReportCount,
      seriousReportCount,
      deathReportCount,
      topReactions,
      datasetLastUpdated:
        typeof ref.datasetLastUpdated === "string"
          ? ref.datasetLastUpdated
          : typeof snapshot.datasetLastUpdated === "string"
            ? snapshot.datasetLastUpdated
            : null,
      accessDate: typeof ref.accessDate === "string" ? ref.accessDate : "",
      url: ref.url,
    });
  }
  return snapshots.sort((a, b) => a.refNum - b.refNum);
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
}

function readFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function formatFdaDate(value: string): string {
  return /^\d{8}$/u.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : value;
}

function formatFaersDateRange(startDate: string | null, endDate: string | null, t: (key: string) => string): string {
  if (startDate == null && endDate == null) return t("dr.allAvailableDates");
  return `${startDate ?? t("dr.earliestAvailable")} — ${endDate ?? t("dr.latestAvailable")}`;
}

function summarizeEvent(event: DrTimelineEvent): { kind: string; title: string; detail: string | null } {
  const data = event.data;
  switch (event.type) {
    case "dr_progress":
      return { kind: "progress", title: String(data.phase ?? "progress"), detail: stringifyCompact(data) };
    case "dr_agent_status":
      return {
        kind: "agent",
        title: [data.agentId, data.status, data.tool].filter(Boolean).join(" · "),
        detail: stringifyCompact(data),
      };
    case "dr_agent_tool":
      return { kind: "tool", title: String(data.tool ?? data.name ?? "tool call"), detail: stringifyCompact(data) };
    case "dr_agent_thinking":
      return {
        kind: "thinking",
        title: readText(data).slice(0, 120) || "thinking",
        detail: readText(data) || stringifyCompact(data),
      };
    case "dr_agent_text":
      return {
        kind: "text",
        title: readText(data).slice(0, 120) || "agent text",
        detail: readText(data) || stringifyCompact(data),
      };
    case "dr_ask_user":
      return {
        kind: "ask",
        title: String(data.question ?? data.header ?? "User checkpoint"),
        detail: stringifyCompact(data),
      };
    case "dr_writing_section":
      return {
        kind: "write",
        title: `${data.title ?? "section"} · ${data.status ?? ""}`,
        detail: stringifyCompact(data),
      };
    case "dr_writing_facts":
      return { kind: "facts", title: "Writing facts assembled", detail: stringifyCompact(data) };
    case "dr_evidence_audit":
      return { kind: "audit", title: "Evidence audit", detail: stringifyCompact(data) };
    case "answer_delta":
      return { kind: "report", title: "Report text updated", detail: readText(data).slice(0, 1000) };
    default:
      return {
        kind: event.type.replace(/^dr_/, ""),
        title: String(data.title ?? data.phase ?? event.type),
        detail: stringifyCompact(data),
      };
  }
}

function eventPill(kind: string): string {
  if (kind === "agent") return "bg-violet-100 text-violet-700";
  if (kind === "tool") return "bg-blue-100 text-blue-700";
  if (kind === "write" || kind === "report") return "bg-emerald-100 text-emerald-700";
  if (kind === "ask") return "bg-amber-100 text-amber-700";
  if (kind === "audit") return "bg-teal-100 text-teal-700";
  return "bg-slate-100 text-slate-600";
}

function runDemoDr(
  question: string,
  handleEvent: (event: { type: string; data: unknown }) => void,
  timers: Array<ReturnType<typeof setTimeout>>,
) {
  const queryId = `demo-dr-${Date.now()}`;
  let seq = 1;
  const schedule = (ms: number, type: string, data: Record<string, unknown>) =>
    timers.push(setTimeout(() => handleEvent({ type, data: { ...data, seq: seq++, queryId } }), ms));
  schedule(50, "dr_progress", { phase: "researching", question });
  for (const [index, event] of MOCK_DR_EVENTS.slice(0, 14).entries()) {
    schedule(400 + index * 420, "dr_agent_status", {
      agentId: event.agent ?? `agent-${(index % 3) + 1}`,
      status: event.type,
      tool: event.type.includes("tool") ? "search_library" : undefined,
      subQuestion: event.title,
      stats: { steps: index + 1 },
    });
  }
  schedule(6500, "dr_ask_user", {
    interactionId: "demo-ask-1",
    header: "Scope checkpoint",
    question: "Continue with focused clinical evidence or broaden to mechanisms?",
    options: [{ label: "Focused clinical evidence" }, { label: "Broaden mechanisms" }],
    isCheckpoint: true,
  });
  schedule(7800, "dr_writing_section", { title: "Clinical evidence", status: "writing" });
  schedule(8300, "answer_delta", {
    text: `# ${question}\n\nThe current literature points to rapid progress across delivery chemistry, tissue targeting, and safety optimization. Demo mode uses local fixture events only.\n\n## Evidence Synthesis\n\nFocused delivery systems increasingly combine payload protection with cell-specific uptake, but translational evidence remains uneven across indications.`,
  });
  schedule(8600, "dr_progress", {
    phase: "stats",
    stats: {
      agentsCompleted: 3,
      toolCalls: 18,
      totalInputTokens: 120000,
      totalOutputTokens: 9000,
      estimatedCost: 0.42,
      totalDurationMs: 8_600,
    },
  });
  schedule(8900, "done", {});
}

function asRecord(data: unknown): Record<string, unknown> {
  return data != null && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

function stringifyCompact(data: unknown): string {
  if (typeof data === "string") return data;
  return JSON.stringify(data, null, 2);
}

function readText(data: Record<string, unknown>): string {
  return typeof data.text === "string" ? data.text : "";
}

function readNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function formatMs(ms: number): string {
  const total = Math.round(ms / 1000);
  const min = Math.floor(total / 60);
  const sec = total % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

function formatCost(value: number): string {
  return `$${value.toFixed(2)}`;
}

function isAbortLike(err: unknown): boolean {
  return (err instanceof DOMException || err instanceof Error) && err.name === "AbortError";
}

function readError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
