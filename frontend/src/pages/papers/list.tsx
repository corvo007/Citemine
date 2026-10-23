import { useState, type ChangeEvent, type DragEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { FileText, Loader2, Upload, X } from "lucide-react";
import type { PaperUploadState } from "@/features/papers/upload";
import type { PaperMetadata, PaperStatsResponse } from "@/types/api";
import { Badge } from "./shared";

export function UploadPanel({
  state,
  fileInputRef,
  onFiles,
  onCancel,
}: {
  state: PaperUploadState;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onFiles: (files: File[]) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [dragging, setDragging] = useState(false);
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    onFiles(Array.from(event.dataTransfer.files));
  };
  const onSelect = (event: ChangeEvent<HTMLInputElement>) => {
    onFiles(Array.from(event.target.files ?? []));
    event.target.value = "";
  };

  return (
    <div className="p-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="hidden"
        onChange={onSelect}
      />
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`rounded-md border border-dashed p-3 ${dragging ? "border-blue-400 bg-blue-50" : "border-slate-300 bg-white"}`}
      >
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700"
        >
          <Upload size={15} />
          {t("papers.selectPdf")}
        </button>
        {state.detail != null && !state.cancelled && (
          <div className="mt-2 truncate text-xs text-slate-500">{state.detail}</div>
        )}
        {state.result != null && state.done && !state.failed && !state.cancelled && (
          <div className="mt-2 text-xs text-emerald-700">
            {t("papers.imported", { ingested: state.result.ingested, total: state.result.total })}
          </div>
        )}
        {state.cancelled && <div className="mt-2 text-xs text-slate-500">{t("papers.uploadCancelled")}</div>}
        {state.failed && (
          <div className="mt-2 text-xs text-red-600">{state.error ?? t("papers.uploadUnknownError")}</div>
        )}
        {state.running && (
          <button
            type="button"
            onClick={onCancel}
            className="mt-2 flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700"
          >
            <X size={12} />
            {t("papers.cancel")}
          </button>
        )}
        {state.progress.length > 0 && (
          <div className="mt-3 max-h-24 space-y-1 overflow-auto">
            {state.progress.slice(-4).map((item, index) => (
              <div key={`${item.workId ?? "progress"}-${index}`} className="truncate text-[11px] text-slate-500">
                {item.paperTitle != null ? `${item.paperTitle} — ${item.message}` : item.message}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function StatsStrip({ stats }: { stats: PaperStatsResponse | null }) {
  const overview = stats?.overview;
  return (
    <div className="mt-3 grid grid-cols-3 gap-2">
      <MiniMetric label="Total" value={overview?.totalPapers ?? 0} />
      <MiniMetric label="Full" value={overview?.fullText ?? 0} />
      <MiniMetric label="Abs" value={overview?.abstractOnly ?? 0} />
    </div>
  );
}

function MiniMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border border-slate-200 bg-white px-2 py-1.5">
      <div className="text-[10px] uppercase text-slate-400">{label}</div>
      <div className="font-mono text-sm text-slate-700">{value.toLocaleString()}</div>
    </div>
  );
}

export function PaperRow({ paper, selected, onOpen }: { paper: PaperMetadata; selected: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`flex w-full min-w-0 gap-3 border-b border-slate-100 px-5 py-3 text-left hover:bg-slate-50 ${
        selected ? "bg-blue-50" : "bg-white"
      }`}
    >
      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500">
        <FileText size={17} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-slate-800">{paper.title}</div>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
          <span className="max-w-52 truncate">
            {paper.authors.slice(0, 3).join(", ") || t("papers.unknownAuthors")}
          </span>
          <span>{paper.year || t("papers.noDate")}</span>
          <span className="max-w-44 truncate">{paper.journal || t("papers.unknownJournal")}</span>
          {paper.quartile != null && <Badge>{paper.quartile}</Badge>}
          {paper.impactFactor != null && <Badge>IF {paper.impactFactor.toFixed(1)}</Badge>}
          {paper.fullTextAvailable ? (
            <Badge tone="green">{t("papers.fullTextTrue")}</Badge>
          ) : (
            <Badge tone="slate">{t("papers.fullTextFalse")}</Badge>
          )}
        </div>
      </div>
      <div className="hidden w-16 shrink-0 text-right font-mono text-xs text-slate-400 lg:block">
        {paper.citationCount ?? "-"}
      </div>
    </button>
  );
}

export function ListFooter({ loading, hasMore }: { loading: boolean; hasMore: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex h-12 items-center justify-center text-xs text-slate-400">
      {loading ? <Loader2 size={14} className="animate-spin" /> : hasMore ? t("common.loadingMore") : t("common.end")}
    </div>
  );
}

export function EmptyPapers() {
  const { t } = useTranslation();
  return (
    <div className="flex h-full items-center justify-center px-6 text-center">
      <div>
        <FileText size={36} className="mx-auto mb-3 text-slate-300" />
        <div className="text-sm font-medium text-slate-700">{t("papers.empty")}</div>
      </div>
    </div>
  );
}

export function ListLoading() {
  const { t } = useTranslation();
  return (
    <div className="flex h-full items-center justify-center text-sm text-slate-400">
      <Loader2 size={18} className="mr-2 animate-spin" />
      {t("papers.loading")}
    </div>
  );
}
