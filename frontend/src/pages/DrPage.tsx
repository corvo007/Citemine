import { useState, useEffect, useRef } from "react";
import { Clock, DollarSign, Users, Square, ChevronDown, ChevronRight, CheckCircle2, AlertCircle } from "lucide-react";
import { MOCK_DR_EVENTS, type DrEvent } from "../mock/data";

const AGENT_COLORS: Record<string, string> = {
  "agent-r1-1": "bg-emerald-100 text-emerald-700 border-emerald-300",
  "agent-r1-2": "bg-violet-100 text-violet-700 border-violet-300",
  "agent-r1-3": "bg-amber-100 text-amber-700 border-amber-300",
};

export function DrPage() {
  const [visibleCount, setVisibleCount] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [checkpointResolved, setCheckpointResolved] = useState<Set<string>>(new Set());
  const [showReport, setShowReport] = useState(false);
  const timelineRef = useRef<HTMLDivElement>(null);

  const startDemo = () => {
    setVisibleCount(0);
    setElapsed(0);
    setIsPlaying(true);
    setCheckpointResolved(new Set());
    setShowReport(false);
  };

  useEffect(() => {
    if (!isPlaying) return;
    if (visibleCount >= MOCK_DR_EVENTS.length) {
      setIsPlaying(false);
      setShowReport(true);
      return;
    }
    const delay = visibleCount === 0 ? 800 : 1200 + Math.random() * 800;
    const t = setTimeout(() => {
      setVisibleCount((c) => c + 1);
      const ev = MOCK_DR_EVENTS[visibleCount];
      if (ev) {
        const [min, sec] = ev.time.split(":").map(Number);
        setElapsed(min * 60 + sec);
      }
    }, delay);
    return () => clearTimeout(t);
  }, [isPlaying, visibleCount]);

  const [chosenOptions, setChosenOptions] = useState<Map<string, string>>(new Map());
  const [userScrolled, setUserScrolled] = useState(false);
  const [newEventsCount, setNewEventsCount] = useState(0);

  useEffect(() => {
    if (userScrolled) {
      setNewEventsCount((c) => c + 1);
    } else if (timelineRef.current) {
      timelineRef.current.scrollTop = timelineRef.current.scrollHeight;
    }
  }, [visibleCount, userScrolled]);

  const visible = MOCK_DR_EVENTS.slice(0, visibleCount);
  const completedAgents = visible.filter((e) => e.type === "agent_done").length;
  const totalAgents = 3;
  const cost = (completedAgents * 0.065 + (visibleCount > 12 ? 0.14 : 0)).toFixed(2);
  const isDone = visibleCount >= MOCK_DR_EVENTS.length;

  const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

  const resolveCheckpoint = (id: string, option: string) => {
    setCheckpointResolved((prev) => new Set(prev).add(id));
    setChosenOptions((prev) => new Map(prev).set(id, option));
  };

  const handleTimelineScroll = () => {
    if (!timelineRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = timelineRef.current;
    const atBottom = scrollHeight - scrollTop - clientHeight < 50;
    setUserScrolled(!atBottom);
    if (atBottom) setNewEventsCount(0);
  };

  const scrollToBottom = () => {
    if (timelineRef.current) {
      timelineRef.current.scrollTop = timelineRef.current.scrollHeight;
      setUserScrolled(false);
      setNewEventsCount(0);
    }
  };

  return (
    <div className="flex h-full flex-col">
      {/* Top status bar */}
      <div className={`flex items-center gap-4 border-b px-4 py-2 text-sm ${isDone ? "bg-emerald-50 border-emerald-200" : "bg-slate-50 border-slate-200"}`}>
        <div className="flex items-center gap-1.5 text-slate-600">
          <Clock size={14} />
          <span className="font-mono text-xs">{fmtTime(elapsed)}</span>
        </div>
        <div className="flex items-center gap-1.5 text-slate-600">
          <DollarSign size={14} />
          <span className="font-mono text-xs">${cost}</span>
        </div>
        <div className="flex items-center gap-1.5 text-slate-600">
          <Users size={14} />
          <span className="text-xs">{completedAgents}/{totalAgents} agents</span>
        </div>
        {isDone && <span className="ml-2 text-xs font-medium text-emerald-700">✓ 完成</span>}
        {isPlaying && (
          <button
            onClick={() => setIsPlaying(false)}
            className="ml-auto flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 text-xs text-red-600 hover:bg-red-100"
          >
            <Square size={10} /> 取消
          </button>
        )}
      </div>

      {/* Tab bar */}
      <div className="flex border-b border-slate-200 bg-white">
        <button
          onClick={() => setShowReport(false)}
          className={`px-4 py-2 text-xs font-medium border-b-2 transition-colors ${!showReport ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}
        >
          Timeline
        </button>
        <button
          onClick={() => setShowReport(true)}
          className={`px-4 py-2 text-xs font-medium border-b-2 transition-colors ${showReport ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}
        >
          Report {isDone && "✓"}
        </button>
      </div>

      {!showReport ? (
        /* Timeline view */
        <div ref={timelineRef} className="relative flex-1 overflow-y-auto" onScroll={handleTimelineScroll}>
          {/* Idle state */}
          {visibleCount === 0 && !isPlaying && (
            <div className="flex flex-col items-center justify-center h-full gap-4">
              <div className="text-5xl">🔬</div>
              <h2 className="text-lg font-medium text-slate-700">Deep Research</h2>
              <p className="text-sm text-slate-500 max-w-md text-center">
                多 Agent 并行文献综述，30-60 分钟产出带引用的综述报告
              </p>
              <button
                onClick={startDemo}
                className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700 transition-colors"
              >
                演示 DR 流程
              </button>
            </div>
          )}

          {/* Timeline events */}
          <div className="mx-auto max-w-2xl py-4 px-6">
            {visible.map((ev) => (
              <TimelineEvent
                key={ev.id}
                event={ev}
                isResolved={checkpointResolved.has(ev.id)}
                onResolve={(option) => resolveCheckpoint(ev.id, option)}
              />
            ))}
            {isPlaying && visibleCount > 0 && (
              <div className="flex items-center gap-2 py-2 pl-8">
                <div className="h-2 w-2 rounded-full bg-blue-500 animate-pulse-dot" />
                <span className="text-xs text-slate-400">处理中...</span>
              </div>
            )}
          </div>

          {/* "N new updates" scroll-to-bottom button */}
          {userScrolled && newEventsCount > 0 && (
            <button
              onClick={scrollToBottom}
              className="absolute bottom-4 right-6 z-10 flex items-center gap-1.5 rounded-full bg-blue-600 px-3 py-1.5 text-xs font-medium text-white shadow-lg hover:bg-blue-700 transition-colors"
            >
              {newEventsCount} 条新更新 ↓
            </button>
          )}
        </div>
      ) : (
        /* Report view */
        <div className="flex-1 overflow-y-auto">
          <div className="flex">
            {/* TOC sidebar */}
            <nav className="w-48 shrink-0 border-r border-slate-200 p-4 sticky top-0 h-fit">
              <div className="text-xs font-medium text-slate-400 uppercase tracking-wider mb-2">Outline</div>
              {["Introduction", "Mechanism", "Clinical Trials", "Comparative Efficacy", "Safety", "Conclusion"].map((s, i) => (
                <div key={i} className="py-1 text-xs text-slate-600 hover:text-blue-600 cursor-pointer">{i + 1}. {s}</div>
              ))}
              <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-2">
                <div className="text-[10px] font-medium text-emerald-700">证据审计</div>
                <div className="mt-1 text-[10px] text-emerald-600">47/52 cited</div>
                <div className="text-[10px] text-emerald-600">覆盖率 90.4%</div>
                <div className="text-[10px] text-emerald-600">26 篇论文</div>
              </div>
            </nav>

            {/* Report content */}
            <div className="flex-1 p-8 max-w-2xl">
              <h1 className="text-xl font-bold text-slate-900 mb-1">PROTAC Degraders: Current Landscape and Clinical Promise</h1>
              <p className="text-xs text-slate-500 mb-6">基于 26 篇论文 · 生成于 {new Date().toLocaleDateString()}</p>

              <h2 className="text-base font-semibold text-slate-800 mt-6 mb-2">1. Introduction</h2>
              <p className="text-sm text-slate-700 leading-relaxed">
                Proteolysis-targeting chimeras (PROTACs) represent a paradigm shift in drug discovery, moving beyond traditional occupancy-driven pharmacology to event-driven protein degradation
                <sup className="mx-0.5 rounded bg-blue-100 px-1 py-0.5 text-[10px] font-medium text-blue-700">1</sup>.
                Unlike conventional small molecule inhibitors that require sustained target binding, PROTACs function catalytically—a single molecule can induce degradation of multiple target protein copies
                <sup className="mx-0.5 rounded bg-blue-100 px-1 py-0.5 text-[10px] font-medium text-blue-700">2</sup>.
              </p>

              <h2 className="text-base font-semibold text-slate-800 mt-6 mb-2">2. Mechanism of Action</h2>
              <p className="text-sm text-slate-700 leading-relaxed">
                PROTACs are heterobifunctional molecules consisting of a target protein ligand, an E3 ubiquitin ligase recruiter, and a chemical linker. The ternary complex formation between the target protein, PROTAC, and E3 ligase triggers polyubiquitination and subsequent proteasomal degradation
                <sup className="mx-0.5 rounded bg-blue-100 px-1 py-0.5 text-[10px] font-medium text-blue-700">3</sup>.
                The most commonly exploited E3 ligases include CRBN (cereblon) and VHL (von Hippel-Lindau), with recent advances in recruiting novel E3 ligases expanding the toolkit
                <sup className="mx-0.5 rounded bg-blue-100 px-1 py-0.5 text-[10px] font-medium text-blue-700">4</sup>.
              </p>

              <h2 className="text-base font-semibold text-slate-800 mt-6 mb-2">3. Clinical Trials</h2>
              <p className="text-sm text-slate-700 leading-relaxed italic">
                [Section content would stream here in real implementation...]
              </p>

              <div className="mt-8 text-center text-xs text-slate-400">
                — Demo report truncated —
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TimelineEvent({ event: ev, isResolved, onResolve }: { event: DrEvent; isResolved: boolean; onResolve: (option: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [countdown, setCountdown] = useState(60);
  const agentCls = ev.agent ? (AGENT_COLORS[ev.agent] ?? "bg-slate-100 text-slate-700 border-slate-300") : "";

  // 60s countdown for unresolved checkpoints
  useEffect(() => {
    if (!ev.isCheckpoint || isResolved) return;
    if (countdown <= 0) {
      onResolve(ev.checkpointOptions?.[0] ?? "default");
      return;
    }
    const t = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [ev.isCheckpoint, isResolved, countdown, onResolve, ev.checkpointOptions]);

  if (ev.type === "role_handoff") {
    return (
      <div className="flex items-center gap-2 py-2">
        <div className="h-px flex-1 bg-slate-200" />
        <span className="text-[10px] font-medium text-slate-400 uppercase tracking-wider">{ev.title}</span>
        <div className="h-px flex-1 bg-slate-200" />
      </div>
    );
  }

  // Checkpoint: amber card with countdown + options
  if (ev.isCheckpoint && !isResolved) {
    return (
      <div className="my-2 rounded-lg border-2 border-amber-300 bg-amber-50 p-4 sticky top-0 z-10">
        <div className="flex items-center gap-2 mb-2">
          <AlertCircle size={16} className="text-amber-600" />
          <span className="text-sm font-medium text-amber-800">决策点</span>
          <span className="ml-auto flex items-center gap-1.5 text-[10px] text-amber-500">
            <span className="font-mono tabular-nums">{countdown}s</span>
            后默认选「{ev.checkpointOptions?.[0]}」
          </span>
        </div>
        {/* Countdown progress bar */}
        <div className="mb-3 h-1 rounded-full bg-amber-200 overflow-hidden">
          <div className="h-full rounded-full bg-amber-500 transition-all duration-1000 ease-linear" style={{ width: `${(countdown / 60) * 100}%` }} />
        </div>
        <div className="text-sm text-slate-700 mb-3 whitespace-pre-wrap">{ev.detail}</div>
        <div className="flex gap-2">
          {ev.checkpointOptions?.map((opt, i) => (
            <button
              key={i}
              onClick={() => onResolve(opt)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                i === 0
                  ? "bg-amber-600 text-white hover:bg-amber-700"
                  : "border border-amber-300 text-amber-700 hover:bg-amber-100"
              }`}
            >
              {opt}
            </button>
          ))}
        </div>
      </div>
    );
  }

  // Resolved checkpoint: receipt
  if (ev.isCheckpoint && isResolved) {
    return (
      <div className="my-1 flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5">
        <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
        <span className="text-xs text-emerald-700">已选「{ev.checkpointOptions?.[0] ?? "默认"}」</span>
        <span className="ml-auto text-[10px] text-emerald-500">{ev.time}</span>
      </div>
    );
  }

  // Agent events: three-layer visual distinction
  const renderDetail = () => {
    if (!ev.detail) return null;
    if (!expanded) return null;

    // Parse detail for visual layers (tool calls vs thinking vs status)
    const lines = ev.detail.split("\n");
    return (
      <div className="mt-1 space-y-0.5 rounded bg-slate-50 p-2 border border-slate-100">
        {lines.map((line, i) => {
          // Tool call line (contains × or tool names)
          if (line.match(/search_online|ingest_papers|search_library|manage_todo|×/)) {
            return (
              <div key={i} className="flex items-center gap-1">
                <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-mono text-blue-700">tool</span>
                <span className="text-[11px] text-slate-700">{line}</span>
              </div>
            );
          }
          // Cost/stats line
          if (line.match(/\$|confidence|论文入库/)) {
            return (
              <div key={i} className="flex items-center gap-1">
                <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-mono text-emerald-700">stat</span>
                <span className="text-[11px] text-slate-600">{line}</span>
              </div>
            );
          }
          // Section/outline info
          if (line.match(/section|Introduction|Mechanism|Clinical|Safety|Conclusion/i)) {
            return (
              <div key={i} className="flex items-center gap-1">
                <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-mono text-violet-700">outline</span>
                <span className="text-[11px] text-slate-600">{line}</span>
              </div>
            );
          }
          // Default: thinking/reasoning (italic gray)
          return (
            <div key={i} className="text-[11px] italic text-slate-500 pl-1">{line}</div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="flex gap-3 py-1.5">
      <div className="mt-1 text-[10px] text-slate-400 w-10 shrink-0 text-right font-mono">{ev.time}</div>
      <div className="flex flex-col gap-0.5 flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          {ev.agent && (
            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${agentCls}`}>{ev.agent}</span>
          )}
          {ev.type === "done" ? (
            <CheckCircle2 size={14} className="text-emerald-600" />
          ) : ev.type === "audit" ? (
            <CheckCircle2 size={14} className="text-emerald-500" />
          ) : null}
          <span className="text-xs text-slate-700">{ev.title}</span>
        </div>
        {ev.detail && (
          <div>
            <button
              onClick={() => setExpanded(!expanded)}
              className="flex items-center gap-0.5 text-[10px] text-slate-400 hover:text-slate-600"
            >
              {expanded ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
              {expanded ? "收起" : "详情"}
            </button>
            {renderDetail()}
          </div>
        )}
      </div>
    </div>
  );
}
