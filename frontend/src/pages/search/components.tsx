import { Check, Copy, ExternalLink, FileText, Image as ImageIcon, Loader2, Table as TableIcon } from "lucide-react";
import { apiUrl } from "@/lib/api/base";
import { Markdown } from "@/components/Markdown";
import type { EvidenceEvent } from "@/stores/queryStore";
import type { SearchMode } from "@/types/api";
import { formatScore } from "./demo";

/** A short type chip for non-text evidence (extracted tables / figures). */
function ObjectTypeBadge({ objectType }: { objectType: string | undefined }) {
  if (objectType === "table") {
    return (
      <span className="flex items-center gap-0.5 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-700">
        <TableIcon size={10} /> Table
      </span>
    );
  }
  if (objectType === "chart" || objectType === "diagram" || objectType === "image") {
    return (
      <span className="flex items-center gap-0.5 rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-medium text-violet-700">
        <ImageIcon size={10} /> Figure
      </span>
    );
  }
  return null;
}

export type QuickSearchMode = Exclude<SearchMode, "deep_research">;

export const STEPS: Record<QuickSearchMode, Array<{ key: string; label: string }>> = {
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

export function Stepper({ mode, statusStep, done }: { mode: QuickSearchMode; statusStep: string; done: boolean }) {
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

export function EvidenceCard({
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
        <ObjectTypeBadge objectType={item.objectType} />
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

export function QualityBadge({ value }: { value: number | null | undefined }) {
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

export function EvidenceSkeleton() {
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

/**
 * Extracted table chunks store the whole markdown table inline on one line
 * ("caption: | h | h | | --- | --- | | a | b |") which remark-gfm won't parse. Split the
 * caption off and put each row on its own line so it renders as a real table. No-op for
 * text that has no table separator.
 */
function normalizeInlineTable(text: string): string {
  if (!/\|\s*:?-{3,}/.test(text)) return text;
  const firstPipe = text.indexOf("|");
  if (firstPipe < 0) return text;
  const caption = text.slice(0, firstPipe).trim();
  const table = text.slice(firstPipe).replace(/\|\s*\|/g, "|\n|");
  return caption.length > 0 ? `${caption}\n\n${table}` : table;
}

/** Rich evidence drawer body: metadata + markdown-rendered source (tables render as tables) + media. */
export function EvidenceInspector({ item }: { item: EvidenceEvent }) {
  const images = item.media.filter((media) => media.url != null && media.mediaType !== "table");
  const tables = item.media.filter((media) => media.tableMarkdown != null && media.tableMarkdown.length > 0);
  const body = item.sourceText != null && item.sourceText.length > 0 ? item.sourceText : item.summary;
  return (
    <div className="space-y-4">
      <div className="space-y-0.5">
        <div className="text-xs text-slate-600">
          {item.docAuthors?.join(", ") ?? "Unknown authors"}
          {item.docYear != null ? ` (${item.docYear})` : ""}
        </div>
        <div className="text-xs text-slate-500">{item.docJournal ?? "Journal unknown"}</div>
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <ObjectTypeBadge objectType={item.objectType} />
          {item.pageNum != null && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">Page {item.pageNum}</span>
          )}
          {item.fulltextSource != null && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">{item.fulltextSource}</span>
          )}
          {item.docDoi != null && (
            <a
              href={`https://doi.org/${item.docDoi}`}
              target="_blank"
              rel="noreferrer"
              className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-600 hover:bg-blue-100"
            >
              DOI
            </a>
          )}
          {item.externalUrl != null && (
            <a
              href={item.externalUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-slate-200"
            >
              <ExternalLink size={10} /> Open
            </a>
          )}
        </div>
      </div>

      <div className="rounded-md border border-slate-200 bg-white p-3">
        <Markdown content={normalizeInlineTable(body)} />
      </div>

      {tables.map((media, index) => (
        <div key={`table-${index}`} className="rounded-md border border-teal-200 bg-teal-50/40 p-3">
          {media.description != null && <div className="mb-1 text-[11px] font-medium text-teal-700">{media.description}</div>}
          <Markdown content={normalizeInlineTable(media.tableMarkdown ?? "")} />
        </div>
      ))}

      {images.map((media, index) => (
        <figure key={`img-${index}`} className="rounded-md border border-slate-200 bg-slate-50 p-2">
          <img src={apiUrl(media.url ?? "")} alt={media.description ?? "figure"} className="mx-auto max-h-[60vh] max-w-full rounded" />
          {media.description != null && (
            <figcaption className="mt-1 text-center text-[11px] text-slate-500">{media.description}</figcaption>
          )}
        </figure>
      ))}
    </div>
  );
}

export function IdleState({ setQuestion }: { setQuestion: (question: string) => void }) {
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
