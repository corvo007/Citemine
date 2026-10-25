import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  Search,
  Table as TableIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { apiUrl } from "@/lib/api/base";
import { Markdown } from "@/components/Markdown";
import { Badge, EmptyState, Kbd, cn } from "@/components/ui";
import { authorYearLine, paperChipLabel, previewText } from "@/lib/paperLabel";
import type { EvidenceEvent } from "@/stores/queryStore";
import type { SearchMode } from "@/types/api";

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
    <Badge tone="warn" icon={AlertTriangle} title={issue.detail}>
      {label}
    </Badge>
  );
}

function ObjectTypeBadge({ objectType }: { objectType: string | undefined }) {
  const { t } = useTranslation();
  if (objectType === "table") {
    return (
      <Badge tone="struct" icon={TableIcon}>
        {t("search.table")}
      </Badge>
    );
  }
  if (objectType === "chart" || objectType === "diagram" || objectType === "image") {
    return (
      <Badge tone="struct" icon={ImageIcon}>
        {t("search.figure")}
      </Badge>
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
    <ol className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1.5">
      {STEPS[mode].map((step, index) => {
        const active = !done && index === currentIndex;
        // On a clean finish `done` marks every step complete. On an interrupted run we only know the
        // steps strictly before where it stopped actually finished — never claim the whole pipeline.
        const complete = interrupted
          ? currentIndex >= 0 && index < currentIndex
          : done || (currentIndex >= 0 && index < currentIndex);
        return (
          <li key={step.key} className="flex items-center gap-1">
            {index > 0 && <span className={cn("h-px w-3", complete || active ? "bg-line-strong" : "bg-line")} />}
            <span
              aria-current={active ? "step" : undefined}
              className={cn(
                "inline-flex h-6 items-center gap-1 rounded-full px-2 text-[11px] font-medium",
                complete
                  ? "bg-ok-soft text-ok"
                  : active
                    ? "bg-accent text-paper"
                    : "border border-line bg-surface text-faint",
              )}
            >
              {complete ? <Check size={11} /> : active ? <Loader2 size={11} className="animate-spin" /> : null}
              {t(step.labelKey)}
            </span>
          </li>
        );
      })}
      {statusStep === "degradation" && <Badge tone="warn">{t("step.degradation")}</Badge>}
      {statusStep === "cancelled" && <Badge tone="neutral">{t("step.cancelled")}</Badge>}
    </ol>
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
  const chip = paperChipLabel(item.docAuthors, item.docYear, `#${item.rank}`);
  return (
    <article
      id={`evidence-${item.contextId}`}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter") onOpen();
      }}
      className={cn(
        "group mb-2 rounded-lg border bg-surface p-3 text-left transition-[border-color,box-shadow] animate-rise",
        highlighted
          ? "border-accent shadow-card ring-2 ring-accent-soft"
          : "border-line hover:border-line-strong hover:shadow-card",
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded bg-ink px-1 font-mono text-[10px] font-semibold text-paper">
          {item.rank}
        </span>
        <span className="min-w-0 truncate text-xs font-semibold text-ink">{chip}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          <QualityBadge value={item.sourceQuality} />
          <ObjectTypeBadge objectType={item.objectType} />
          <ExtractionBadge issue={item.extractionIssue} />
          {!item.fullTextAvailable && <Badge tone="outline">{t("search.abs")}</Badge>}
        </span>
        {item.preliminary === true ? (
          <Badge tone="warn" className="ml-auto">
            {t("search.preliminary")}
          </Badge>
        ) : item.section != null ? (
          <span className="ml-auto min-w-0 max-w-[30%] truncate text-[10px] text-faint" title={item.section}>
            {item.section}
          </span>
        ) : null}
      </div>
      <div className="mt-1.5 line-clamp-2 text-[12.5px] font-medium leading-snug text-ink">
        {item.docTitle ?? t("search.untitled")}
      </div>
      <div className="mt-0.5 truncate text-[11px] text-muted">
        {authorYearLine(item.docAuthors, item.docYear, t("search.unknownAuthor"))} ·{" "}
        {item.docJournal ?? t("search.journalUnknown")}
      </div>
      <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-ink-2">
        {previewText(item.summary, item.objectType)}
      </p>
      <div className="mt-2 flex items-center gap-3 text-[11px] text-faint">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpen();
          }}
          className="flex items-center gap-1 font-medium text-accent-ink hover:underline"
        >
          <FileText size={11} /> {t("search.inspect")}
        </button>
        {item.externalUrl != null && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              window.open(item.externalUrl ?? undefined, "_blank", "noopener,noreferrer");
            }}
            className="flex items-center gap-1 hover:text-ink"
          >
            <ExternalLink size={11} /> {t("common.open")}
          </button>
        )}
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            void navigator.clipboard.writeText(`[${chip}] ${item.docTitle ?? ""}`);
          }}
          className="flex items-center gap-1 hover:text-ink"
        >
          <Copy size={11} /> {t("common.copy")}
        </button>
      </div>
    </article>
  );
}

export function QualityBadge({ value }: { value: number | null | undefined }) {
  const { t } = useTranslation();
  if (value == null) {
    return (
      <Badge tone="outline" title={t("search.qualityUnknown")}>
        Q?
      </Badge>
    );
  }
  const tone = value <= 1 ? "ok" : value === 2 ? "accent" : value === 3 ? "warn" : "neutral";
  return (
    <Badge tone={tone} title={t("search.qualityTier", { tier: value })}>
      Q{value}
    </Badge>
  );
}

export function EvidenceSkeleton() {
  return (
    <div className="space-y-2" aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="rounded-lg border border-line bg-surface p-3">
          <div className="mb-3 flex items-center gap-2">
            <div className="h-5 w-5 animate-pulse rounded bg-surface-3" />
            <div className="h-3 w-24 animate-pulse rounded bg-surface-3" />
          </div>
          <div className="space-y-1.5">
            <div className="h-2.5 animate-pulse rounded bg-surface-2" />
            <div className="h-2.5 w-4/5 animate-pulse rounded bg-surface-2" />
            <div className="h-2.5 w-3/5 animate-pulse rounded bg-surface-2" />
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

function MetaLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex h-5 items-center gap-1 rounded bg-accent-soft px-1.5 text-[11px] font-medium text-accent-ink hover:brightness-95"
    >
      {children}
    </a>
  );
}

/** Rich evidence drawer body: metadata + markdown-rendered source (tables render as tables) + media. */
export function EvidenceInspector({ item }: { item: EvidenceEvent }) {
  const { t } = useTranslation();
  const images = item.media.filter((media) => media.url != null && media.mediaType !== "table");
  const tables = item.media.filter((media) => media.tableMarkdown != null && media.tableMarkdown.length > 0);
  const body = item.sourceText != null && item.sourceText.length > 0 ? item.sourceText : item.summary;
  // A table chunk's text is the table itself, which the media block below renders with its caption.
  const bodyIsTable = item.objectType === "table" && tables.length > 0;
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <div className="text-sm text-ink-2">
          {item.docAuthors?.join(", ") ?? t("search.unknownAuthors")}
          {item.docYear != null ? ` (${item.docYear})` : ""}
        </div>
        <div className="text-xs text-muted">{item.docJournal ?? t("search.journalUnknown")}</div>
        <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
          <QualityBadge value={item.sourceQuality} />
          <ObjectTypeBadge objectType={item.objectType} />
          <ExtractionBadge issue={item.extractionIssue} />
          {item.pageNum != null && <Badge tone="neutral">{t("search.pageLabel", { page: item.pageNum })}</Badge>}
          {item.fulltextSource != null && (
            <Badge tone="outline" mono>
              {item.fulltextSource}
            </Badge>
          )}
          {item.docDoi != null && <MetaLink href={`https://doi.org/${item.docDoi}`}>DOI</MetaLink>}
          {item.pdfUrl != null && (
            <MetaLink href={`${apiUrl(item.pdfUrl)}${item.pageNum != null ? `#page=${item.pageNum}` : ""}`}>
              PDF{item.pageNum != null ? ` · ${t("search.pageLabel", { page: item.pageNum })}` : ""}
            </MetaLink>
          )}
          {item.externalUrl != null && (
            <MetaLink href={item.externalUrl}>
              <ExternalLink size={10} /> {t("common.open")}
            </MetaLink>
          )}
        </div>
      </div>

      {!bodyIsTable && (
        <div className="rounded-lg border border-line bg-surface p-4">
          {/* The section the passage comes from reads as its heading, the way it does in the paper. */}
          {item.section != null && item.section.length > 0 && (
            <h4 className="mb-2 text-sm font-semibold leading-snug text-ink">{item.section}</h4>
          )}
          <Markdown content={normalizeInlineTable(body)} />
        </div>
      )}

      {tables.map((media, index) => (
        <div key={`table-${index}`} className="rounded-lg border border-struct/30 bg-struct-soft/40 p-3">
          {media.description != null && (
            <div className="mb-1 text-[11px] font-medium text-struct">{media.description}</div>
          )}
          <Markdown content={normalizeInlineTable(media.tableMarkdown ?? "")} />
        </div>
      ))}

      {images.map((media, index) => (
        <figure key={`img-${index}`} className="rounded-lg border border-line bg-surface-2 p-2">
          <img
            src={apiUrl(media.url ?? "")}
            alt={media.description ?? t("search.figure")}
            className="mx-auto max-h-[60vh] max-w-full rounded"
          />
          {media.description != null && (
            <figcaption className="mt-1 text-center text-[11px] text-muted">{media.description}</figcaption>
          )}
        </figure>
      ))}
    </div>
  );
}

const SAMPLE_QUESTIONS = [
  "BTK inhibitors in CLL treatment outcomes",
  "PROTAC degraders clinical trials",
  "mRNA vaccine stability and cold chain",
  "GLP-1 receptor agonists cardiovascular outcomes",
];

export function IdleState({ setQuestion }: { setQuestion: (question: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className="mt-12 flex flex-col items-center text-center sm:mt-20">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-accent-soft text-accent-ink">
        <Search size={22} strokeWidth={1.8} />
      </div>
      <h1 className="font-serif text-2xl font-semibold tracking-tight text-ink">{t("search.idleTitle")}</h1>
      <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted">{t("search.idleSubtitle")}</p>
      <div className="mt-6 flex max-w-2xl flex-wrap justify-center gap-2">
        {SAMPLE_QUESTIONS.map((sample) => (
          <button
            key={sample}
            type="button"
            onClick={() => setQuestion(sample)}
            className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-ink-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-ink"
          >
            {sample}
          </button>
        ))}
      </div>
      <p className="mt-8 flex items-center gap-1.5 text-[11px] text-faint">
        <Kbd>⌘</Kbd>
        <Kbd>K</Kbd>
        {t("search.shortcutHint")}
      </p>
    </div>
  );
}

export function EvidenceEmpty() {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon={FileText}
      title={t("search.evidencePlaceholder")}
      description={t("search.evidencePlaceholderDesc")}
      className="mt-16"
    />
  );
}
