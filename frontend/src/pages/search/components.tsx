import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  Table as TableIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { apiUrl } from "@/lib/api/base";
import { Markdown } from "@/components/Markdown";
import type { EvidenceEvent } from "@/stores/queryStore";
import type { SearchMode } from "@/types/api";
import { formatScore } from "./demo";

/** A short type chip for non-text evidence (extracted tables / figures). */
/** Evidence kept despite an extraction problem; the tooltip carries the full note. */
function ExtractionBadge({ issue }: { issue: EvidenceEvent["extractionIssue"] }) {
  const { t } = useTranslation();
  if (issue == null) return null;
  const label =
    issue.kind === "table_image_only"
      ? t("search.extractionImageOnly")
      : issue.kind === "table_structure_unverified"
        ? t("search.extractionUnverified")
        : t("search.extractionGlyphs");
  return (
    <span title={issue.detail} className="flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
      <AlertTriangle size={10} /> {label}
    </span>
  );
}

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

/** `key` matches the backend status step; `labelKey` resolves a short mode-specific label. */
export const STEPS: Record<QuickSearchMode, Array<{ key: string; labelKey: string }>> = {
  local: [
    { key: "planning", labelKey: "searchStep.planning" },
    { key: "retrieval", labelKey: "searchStep.retrievalLocal" },
    { key: "reranking", labelKey: "searchStep.reranking" },
    { key: "evidence", labelKey: "searchStep.evidence" },
    { key: "answering", labelKey: "searchStep.answering" },
  ],
  hybrid: [
    { key: "planning", labelKey: "searchStep.planning" },
    { key: "online_search", labelKey: "searchStep.online" },
    { key: "retrieval", labelKey: "searchStep.local" },
    { key: "reranking", labelKey: "searchStep.reranking" },
    { key: "evidence", labelKey: "searchStep.evidence" },
    { key: "answering", labelKey: "searchStep.answering" },
  ],
  online: [
    { key: "planning", labelKey: "searchStep.planning" },
    { key: "online_search", labelKey: "searchStep.online" },
    { key: "retrieval", labelKey: "searchStep.ingestRetrieve" },
    { key: "reranking", labelKey: "searchStep.reranking" },
    { key: "evidence", labelKey: "searchStep.evidence" },
    { key: "answering", labelKey: "searchStep.answering" },
  ],
};

export function Stepper({
  mode,
  statusStep,
  done,
  interrupted = false,
}: {
  mode: QuickSearchMode;
  statusStep: string;
  done: boolean;
  /** Cancelled or errored: the run stopped early, so don't paint every step as completed. */
  interrupted?: boolean;
}) {
  const { t } = useTranslation();
  const currentIndex = STEPS[mode].findIndex((step) => step.key === statusStep);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      {STEPS[mode].map((step, index) => {
        const active = !done && index === currentIndex;
        // On a clean finish `done` marks every step complete. On an interrupted run we only know the
        // steps strictly before where it stopped actually finished — never claim the whole pipeline.
        const complete = interrupted
          ? currentIndex >= 0 && index < currentIndex
          : done || (currentIndex >= 0 && index < currentIndex);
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
            {t(step.labelKey)}
          </div>
        );
      })}
      {statusStep === "degradation" && <span className="rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-700">{t("step.degradation")}</span>}
      {statusStep === "cancelled" && <span className="rounded-md bg-slate-100 px-2 py-1 text-xs text-slate-500">{t("step.cancelled")}</span>}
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
  const { t } = useTranslation();
  return (
    <div
      id={`evidence-${item.contextId}`}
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
        <ExtractionBadge issue={item.extractionIssue} />
        {!item.fullTextAvailable && <span className="rounded border border-slate-300 px-1 py-0.5 text-[10px] font-medium text-slate-500">{t("search.abs")}</span>}
        {item.preliminary === true ? (
          <span className="ml-auto rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">{t("search.preliminary")}</span>
        ) : item.section != null ? (
          <span className="ml-auto max-w-[45%] truncate text-[10px] text-slate-400" title={item.section}>
            {item.section}
          </span>
        ) : null}
      </div>
      <div className="line-clamp-2 text-xs font-medium leading-tight text-slate-800">{item.docTitle ?? t("search.untitled")}</div>
      <div className="mt-1 truncate text-[11px] text-slate-500">
        {(item.docAuthors?.[0] ?? t("search.unknownAuthor"))} {item.docYear != null ? `(${item.docYear})` : ""} · {item.docJournal ?? t("search.journalUnknown")}
      </div>
      <p className="mt-2 line-clamp-3 text-[11px] leading-relaxed text-slate-600">{item.summary}</p>
      <div className="mt-2 flex items-center gap-2">
        <button type="button" onClick={(event) => { event.stopPropagation(); onOpen(); }} className="flex items-center gap-1 text-[10px] font-medium text-blue-600 hover:text-blue-800">
          <FileText size={11} /> {t("search.inspect")}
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
            <ExternalLink size={11} /> {t("common.open")}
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
          <Copy size={11} /> {t("common.copy")}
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
  // Real row boundaries preserve empty cells; only repair legacy flattened tables.
  if (/\r?\n\s*\|/.test(text)) return text;
  if (!/\|\s*:?-{3,}/.test(text)) return text;
  const firstPipe = text.indexOf("|");
  if (firstPipe < 0) return text;
  const caption = text.slice(0, firstPipe).trim();
  const table = text.slice(firstPipe).replace(/\|\s*\|/g, "|\n|");
  return caption.length > 0 ? `${caption}\n\n${table}` : table;
}

/** Rich evidence drawer body: metadata + markdown-rendered source (tables render as tables) + media. */
export function EvidenceInspector({ item }: { item: EvidenceEvent }) {
  const { t } = useTranslation();
  const images = item.media.filter((media) => media.url != null && media.mediaType !== "table");
  const tables = item.media.filter((media) => media.tableMarkdown != null && media.tableMarkdown.length > 0);
  const body = item.sourceText != null && item.sourceText.length > 0 ? item.sourceText : item.summary;
  return (
    <div className="space-y-4">
      <div className="space-y-0.5">
        <div className="text-xs text-slate-600">
          {item.docAuthors?.join(", ") ?? t("search.unknownAuthors")}
          {item.docYear != null ? ` (${item.docYear})` : ""}
        </div>
        <div className="text-xs text-slate-500">{item.docJournal ?? t("search.journalUnknown")}</div>
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <ObjectTypeBadge objectType={item.objectType} />
          <ExtractionBadge issue={item.extractionIssue} />
          {item.section != null && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">{item.section}</span>
          )}
          {item.pageNum != null && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">{t("search.page")} {item.pageNum}</span>
          )}
          {item.rerankScore != null && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
              {t("search.rerankScore")} {formatScore(item.rerankScore)}
            </span>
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
          {item.pdfUrl != null && (
            <a
              href={`${apiUrl(item.pdfUrl)}${item.pageNum != null ? `#page=${item.pageNum}` : ""}`}
              target="_blank"
              rel="noreferrer"
              className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-600 hover:bg-blue-100"
            >
              PDF{item.pageNum != null ? ` · ${t("search.page")} ${item.pageNum}` : ""}
            </a>
          )}
          {item.externalUrl != null && (
            <a
              href={item.externalUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-slate-200"
            >
              <ExternalLink size={10} /> {t("common.open")}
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
          <img src={apiUrl(media.url ?? "")} alt={media.description ?? t("search.figure")} className="mx-auto max-h-[60vh] max-w-full rounded" />
          {media.description != null && (
            <figcaption className="mt-1 text-center text-[11px] text-slate-500">{media.description}</figcaption>
          )}
        </figure>
      ))}
    </div>
  );
}

export function IdleState({ setQuestion }: { setQuestion: (question: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className="mt-16 text-center">
      <h1 className="text-lg font-medium text-slate-700">{t("search.idleTitle")}</h1>
      <p className="mt-1 text-sm text-slate-500">{t("search.idleSubtitle")}</p>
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
