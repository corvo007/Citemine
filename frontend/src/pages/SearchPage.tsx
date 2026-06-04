import { useState, useRef, useEffect, useCallback } from "react";
import { useOutletContext } from "react-router-dom";
import { Search, FileText, Copy, ExternalLink, Sparkles } from "lucide-react";
import { MOCK_EVIDENCE, MOCK_ANSWER_PARTS, type Evidence } from "../mock/data";

type Phase = "idle" | "planning" | "online_search" | "retrieval" | "reranking" | "evidence" | "answering" | "done";
type SearchMode = "local" | "online";

const STEPS_LOCAL = [
  { key: "planning", label: "分析中", icon: "🧠" },
  { key: "retrieval", label: "检索中", icon: "🔍" },
  { key: "reranking", label: "排序中", icon: "📊" },
  { key: "answering", label: "生成中", icon: "✍" },
] as const;

const STEPS_ONLINE = [
  { key: "planning", label: "分析中", icon: "🧠" },
  { key: "online_search", label: "在线搜索", icon: "🌐" },
  { key: "reranking", label: "排序中", icon: "📊" },
  { key: "answering", label: "生成中", icon: "✍" },
] as const;

function phaseIndex(phase: Phase, mode: SearchMode): number {
  if (mode === "local") {
    const map: Record<string, number> = { planning: 0, retrieval: 1, reranking: 2, evidence: 3, answering: 3, done: 4 };
    return map[phase] ?? -1;
  }
  const map: Record<string, number> = { planning: 0, online_search: 1, retrieval: 1, reranking: 2, evidence: 3, answering: 3, done: 4 };
  return map[phase] ?? -1;
}

const PLANNING_DETAILS = [
  "正在分析问题意图...",
  'keyphrases: "BTK inhibitor", "CLL treatment", "ibrutinib"',
  'rewrites: "What are the clinical outcomes of BTK inhibitors in chronic lymphocytic leukemia?"',
  'nativeRewrites: "BTK抑制剂在慢性淋巴细胞白血病中的治疗结果"',
  'coreEntities: ["ibrutinib", "acalabrutinib", "zanubrutinib", "CLL"]',
];

const ONLINE_SEARCH_DETAILS = [
  "PubMed: 搜索 BTK inhibitor CLL...",
  "PubMed: 找到 142 篇结果",
  "Semantic Scholar: 搜索 BTK inhibitor clinical outcomes...",
  "S2: 找到 89 篇结果",
  "CrossRef: 搜索 ibrutinib chronic lymphocytic leukemia...",
  "OpenAlex: 找到 67 篇结果",
  "去重: 298 → 187 篇唯一论文",
  "下载全文: Smith et al. 2024 — Nature Reviews Drug Discovery ✓",
  "下载全文: Wang & Kim 2023 — Blood ✓",
  "下载全文: Chen et al. 2024 — European Heart Journal ✓",
  "下载全文: Patel et al. 2025 — Lancet Oncology ✓",
  "下载全文: Byrd et al. 2023 — NEJM ✓",
  "下载全文: Woyach & Furman 2024 — JCO ✓",
  "下载全文: Mato et al. 2025 — The Lancet ✓",
  "OCR + 入库完成: 7/7 论文全文已索引",
  "Re-retrieval: 搜索扩展后的本地库...",
];

const RETRIEVAL_DETAILS = [
  "FTS 搜索: 5 组 keyphrase × AND/OR...",
  "ANN 向量搜索: 4 组 rewrite...",
  "Entity FTS: ibrutinib, acalabrutinib, zanubrutinib, CLL",
  "RRF 融合: 4 路结果 → 合并排序",
  "填充 chunk 内容...",
];

export function SearchPage() {
  const { setDrawer } = useOutletContext<{ setDrawer: (d: { open: boolean; title: string; content: string }) => void }>();
  const [question, setQuestion] = useState("BTK inhibitors in CLL treatment outcomes");
  const [phase, setPhase] = useState<Phase>("idle");
  const [searchMode, setSearchMode] = useState<SearchMode>("online");
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [answer, setAnswer] = useState("");
  const [highlightCtx, setHighlightCtx] = useState<string | null>(null);
  const [popoverCtx, setPopoverCtx] = useState<{ ctxId: string; x: number; y: number } | null>(null);
  const [statusLines, setStatusLines] = useState<string[]>([]);
  const answerRef = useRef<HTMLDivElement>(null);
  const evidencePanelRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const cleanup = useCallback(() => {
    timerRef.current.forEach(clearTimeout);
    timerRef.current = [];
  }, []);

  useEffect(() => cleanup, [cleanup]);

  const addStatus = (line: string) => setStatusLines((prev) => [...prev.slice(-6), line]);

  const runSearch = () => {
    cleanup();
    setPhase("planning");
    setEvidence([]);
    setAnswer("");
    setHighlightCtx(null);
    setStatusLines([]);

    const t = (ms: number, fn: () => void) => {
      const id = setTimeout(fn, ms);
      timerRef.current.push(id);
    };

    // Phase 1: Planning (2-3s) — show planner output streaming
    let offset = 0;
    for (const [i, line] of PLANNING_DETAILS.entries()) {
      t(400 + i * 500, () => addStatus(line));
    }
    offset = 400 + PLANNING_DETAILS.length * 500;

    if (searchMode === "online") {
      // Phase 2: Online search (the LONG phase — 30-90s real, compressed to 8s for demo)
      t(offset, () => setPhase("online_search"));
      for (const [i, line] of ONLINE_SEARCH_DETAILS.entries()) {
        t(offset + 300 + i * 500, () => addStatus(line));
      }
      offset += 300 + ONLINE_SEARCH_DETAILS.length * 500;

      // Phase 3: Reranking (1-2s)
      t(offset, () => { setPhase("reranking"); addStatus("Reranking 187 candidates → top 8..."); });
      offset += 1500;
    } else {
      // Local mode: retrieval (2-3s)
      t(offset, () => setPhase("retrieval"));
      for (const [i, line] of RETRIEVAL_DETAILS.entries()) {
        t(offset + 200 + i * 400, () => addStatus(line));
      }
      offset += 200 + RETRIEVAL_DETAILS.length * 400;

      // Reranking (1-2s)
      t(offset, () => { setPhase("reranking"); addStatus("Reranking 42 candidates → top 8..."); });
      offset += 1200;
    }

    // Evidence batch + answering
    t(offset, () => {
      setEvidence(MOCK_EVIDENCE);
      setPhase("answering");
      addStatus(`✓ ${MOCK_EVIDENCE.length} 条证据就绪，开始生成回答...`);
      let partIdx = 0;
      const streamNext = () => {
        if (partIdx < MOCK_ANSWER_PARTS.length) {
          setAnswer((prev) => prev + MOCK_ANSWER_PARTS[partIdx]);
          partIdx++;
          const id = setTimeout(streamNext, 60 + Math.random() * 40);
          timerRef.current.push(id);
        } else {
          setPhase("done");
        }
      };
      streamNext();
    });
  };

  const steps = searchMode === "online" ? STEPS_ONLINE : STEPS_LOCAL;

  const renderAnswer = (text: string) => {
    const parts = text.split(/(\[ctx-\d+\])/g);
    return parts.map((part, i) => {
      const match = part.match(/\[ctx-(\d+)\]/);
      if (match) {
        const num = parseInt(match[1]);
        const ctxId = `ctx-${match[1].padStart(3, "0")}`;
        return (
          <sup
            key={i}
            className="relative mx-0.5 cursor-pointer rounded bg-blue-100 px-1 py-0.5 text-xs font-medium text-blue-700 hover:bg-blue-200 transition-colors"
            onMouseEnter={(e) => {
              setHighlightCtx(ctxId);
              const rect = (e.target as HTMLElement).getBoundingClientRect();
              setPopoverCtx({ ctxId, x: rect.left, y: rect.bottom + 4 });
            }}
            onMouseLeave={() => { setHighlightCtx(null); setPopoverCtx(null); }}
            onClick={() => {
              const ev = evidence.find((e) => e.contextId === ctxId);
              if (ev) {
                // scroll evidence card into view
                const card = evidencePanelRef.current?.querySelector(`[data-ctx="${ctxId}"]`);
                card?.scrollIntoView({ behavior: "smooth", block: "center" });
                setDrawer({
                  open: true,
                  title: `${ev.docTitle} — Page ${ev.pageNum ?? "?"}`,
                  content: `${ev.docAuthors.join(", ")} (${ev.docYear})\n${ev.docJournal}\n\nHighlighted passage:\n"${ev.summary.slice(0, 200)}..."`,
                });
              }
            }}
          >
            {num}
          </sup>
        );
      }
      return part.split("\n").map((line, j) => {
        if (line.startsWith("## ")) return <h2 key={`${i}-${j}`} className="mt-5 mb-2 text-lg font-semibold text-slate-900">{line.slice(3)}</h2>;
        if (line === "") return <br key={`${i}-${j}`} />;
        return <span key={`${i}-${j}`}>{line}</span>;
      });
    });
  };

  const qualityBadge = (q: number) => {
    const map: Record<number, { label: string; cls: string }> = {
      1: { label: "Q1", cls: "bg-emerald-100 text-emerald-700" },
      2: { label: "Q2", cls: "bg-blue-100 text-blue-700" },
      3: { label: "Q3", cls: "bg-amber-100 text-amber-700" },
      4: { label: "Q4", cls: "bg-slate-100 text-slate-600" },
    };
    const b = map[q] ?? map[4];
    return <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${b.cls}`}>{b.label}</span>;
  };

  return (
    <div className="flex h-full">
      {/* Left: Answer area */}
      <div className="flex flex-1 flex-col overflow-y-auto border-r border-slate-100">
        <div className="mx-auto w-full max-w-2xl px-6 py-8">
          {/* Search input */}
          <div className="relative">
            <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && phase === "idle" && runSearch()}
              placeholder="输入研究问题..."
              className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
            <button
              onClick={runSearch}
              disabled={phase !== "idle" && phase !== "done"}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              {phase === "idle" || phase === "done" ? "Search" : "..."}
            </button>
          </div>

          {/* Mode selector */}
          <div className="mt-2 flex gap-2">
            {(["local", "online"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setSearchMode(m)}
                className={`rounded-full px-3 py-0.5 text-xs font-medium transition-colors ${
                  searchMode === m ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {m === "local" ? "Local" : "Online"}
              </button>
            ))}
          </div>

          {/* Stepper + pipeline status */}
          {phase !== "idle" && (
            <div className="mt-6">
              {/* Stepper pills */}
              <div className="flex items-center gap-1">
                {steps.map((s, i) => {
                  const idx = phaseIndex(phase, searchMode);
                  const isDone = idx > i || phase === "done";
                  const isActive = idx === i && phase !== "done";
                  return (
                    <div key={s.key} className="flex items-center gap-1">
                      {i > 0 && <div className={`h-px w-6 ${isDone ? "bg-blue-400" : "bg-slate-200"}`} />}
                      <div className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-all ${
                        isDone ? "bg-blue-100 text-blue-700"
                          : isActive ? "bg-blue-600 text-white animate-pulse-dot"
                            : "bg-slate-100 text-slate-400"
                      }`}>
                        <span>{isDone ? "✓" : s.icon}</span>
                        <span>{s.label}</span>
                        {isActive && statusLines.some((l) => l.includes("FTS") || l.includes("degradation")) && (
                          <span className="ml-0.5 text-amber-300" title="FTS-only 降级模式">⚠</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pipeline detail log */}
              {phase !== "done" && statusLines.length > 0 && (
                <div className="mt-3 rounded-md border border-slate-100 bg-slate-50 px-3 py-2 max-h-32 overflow-y-auto">
                  {statusLines.map((line, i) => (
                    <div
                      key={i}
                      className={`text-xs leading-relaxed font-mono ${
                        i === statusLines.length - 1 ? "text-slate-700" : "text-slate-400"
                      }`}
                    >
                      {line}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Answer area */}
          {(phase === "answering" || phase === "done" || answer.length > 0) && (
            <div ref={answerRef} className="mt-6">
              <div className="prose prose-sm prose-slate max-w-none text-slate-800 leading-relaxed">
                {renderAnswer(answer)}
                {phase === "answering" && <span className="cursor-blink" />}
              </div>
            </div>
          )}

          {/* Done summary */}
          {phase === "done" && (
            <div className="mt-6 flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-500">
              <Sparkles size={14} className="text-blue-500" />
              <span>共 {evidence.length} 篇证据 · 来自 {new Set(evidence.map((e) => e.docTitle)).size} 篇论文 · 用时 6.2s</span>
            </div>
          )}

          {/* Follow-up */}
          {phase === "done" && (
            <div className="mt-3">
              <input
                placeholder="追问..."
                className="w-full rounded-lg border border-slate-200 bg-white py-2 px-3 text-sm text-slate-600 placeholder:text-slate-400 focus:border-blue-400 focus:outline-none"
              />
            </div>
          )}

          {/* Idle state */}
          {phase === "idle" && evidence.length === 0 && (
            <div className="mt-16 text-center">
              <div className="text-5xl mb-4">🔬</div>
              <h2 className="text-lg font-medium text-slate-700">输入研究问题开始检索</h2>
              <p className="mt-1 text-sm text-slate-500">段落级证据 · 可溯源引用 · 跨源检索</p>
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                {["BTK inhibitors in CLL", "PROTAC degraders clinical trials", "mRNA vaccine stability"].map((q) => (
                  <button
                    key={q}
                    onClick={() => { setQuestion(q); }}
                    className="rounded-full border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:bg-slate-50 hover:border-slate-300 transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Citation hover popover */}
      {popoverCtx && (() => {
        const ev = evidence.find((e) => e.contextId === popoverCtx.ctxId);
        if (!ev) return null;
        return (
          <div
            className="fixed z-50 w-72 rounded-lg border border-slate-200 bg-white p-3 shadow-lg"
            style={{ left: popoverCtx.x, top: popoverCtx.y }}
          >
            <div className="text-xs font-medium text-slate-800 line-clamp-1">{ev.docTitle}</div>
            <div className="mt-0.5 text-[10px] text-slate-500">{ev.docAuthors[0]} et al. {ev.docYear} · {ev.docJournal}</div>
            <p className="mt-1.5 text-[11px] text-slate-600 leading-relaxed line-clamp-3">{ev.summary}</p>
          </div>
        );
      })()}

      {/* Right: Evidence panel */}
      <div ref={evidencePanelRef} className="w-[40%] min-w-[320px] max-w-[480px] flex flex-col bg-slate-50/50 overflow-y-auto">
        <div className="sticky top-0 z-10 border-b border-slate-200 bg-white/80 backdrop-blur px-4 py-2.5">
          <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
            Evidence {evidence.length > 0 && `(${evidence.length})`}
          </span>
        </div>

        {/* Skeleton cards when searching */}
        {phase !== "idle" && phase !== "done" && evidence.length === 0 && (
          <div className="flex flex-col gap-2 p-3">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="rounded-lg border border-slate-200 bg-white p-3 animate-pulse">
                <div className="flex items-center gap-2 mb-2">
                  <div className="h-5 w-5 rounded bg-slate-200" />
                  <div className="h-3 flex-1 rounded bg-slate-200" />
                </div>
                <div className="space-y-1.5">
                  <div className="h-2.5 rounded bg-slate-100 w-full" />
                  <div className="h-2.5 rounded bg-slate-100 w-4/5" />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Evidence cards — sorted by score (mixed ranking, fallbacks not forced to bottom) */}
        <div className="flex flex-col gap-2 p-3">
          {[...evidence].sort((a, b) => b.score - a.score).map((ev, idx) => (
            <div
              key={ev.contextId}
              data-ctx={ev.contextId}
              className={`rounded-lg border bg-white p-3 transition-all cursor-pointer hover:shadow-sm ${
                highlightCtx === ev.contextId
                  ? "border-blue-400 ring-2 ring-blue-100 shadow-sm"
                  : "border-slate-200"
              }`}
              onClick={() => setDrawer({
                open: true,
                title: `${ev.docTitle} — Page ${ev.pageNum ?? "?"}`,
                content: `${ev.docAuthors.join(", ")} (${ev.docYear})\n${ev.docJournal}\n\n"${ev.summary}"`,
              })}
            >
              {/* Header */}
              <div className="flex items-center gap-1.5 mb-1.5">
                <span className="flex h-5 w-5 items-center justify-center rounded bg-blue-600 text-[10px] font-bold text-white">
                  {ev.rank}
                </span>
                {qualityBadge(ev.sourceQuality)}
                {!ev.fullTextAvailable && (
                  <span className="rounded border border-slate-300 px-1 py-0.5 text-[10px] font-medium text-slate-500">ABS</span>
                )}
                <span className="ml-auto text-[10px] text-slate-400">
                  rr {ev.rerankScore.toFixed(2)}
                </span>
              </div>

              {/* Title + meta */}
              <div className="text-xs font-medium text-slate-800 leading-tight line-clamp-2">{ev.docTitle}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {ev.docAuthors[0]} et al. {ev.docYear} · {ev.docJournal}
              </div>

              {/* Summary preview */}
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600 line-clamp-3">{ev.summary}</p>

              {/* Actions */}
              <div className="mt-2 flex items-center gap-2">
                {ev.fullTextAvailable ? (
                  <button className="flex items-center gap-1 text-[10px] font-medium text-blue-600 hover:text-blue-800">
                    <FileText size={11} /> 查看原文
                  </button>
                ) : (
                  <button className="flex items-center gap-1 text-[10px] font-medium text-slate-500 hover:text-slate-700">
                    <ExternalLink size={11} /> 在新标签打开
                  </button>
                )}
                <button className="flex items-center gap-1 text-[10px] text-slate-400 hover:text-slate-600">
                  <Copy size={11} /> 复制引用
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Empty state */}
        {phase === "idle" && evidence.length === 0 && (
          <div className="flex flex-1 items-center justify-center p-6">
            <div className="text-center text-sm text-slate-400">
              <FileText size={32} className="mx-auto mb-2 text-slate-300" />
              证据将出现在这里
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
