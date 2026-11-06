import { useTranslation } from "react-i18next";
import { FileText, Loader2, RefreshCw, Square, SquareCheck, Upload } from "lucide-react";
import type { PaperMetadata, PaperStatsResponse } from "@/Lib/Api/Types";
import { Badge, Button, EmptyState, StatTile, cn } from "@/Components/Ui";
import { ErrorNotice } from "@/Components/ErrorNotice";
import type { UiMessage } from "@/Lib/I18n/Message";
import { authorYearLine } from "@/Lib/PaperLabel";
import { AddedTime } from "./AddedTime";

/** The counts, or a dash while they load or when they did not: never a 0 the library may not have. */
export function StatsStrip({ stats }: { stats: PaperStatsResponse | null }) {
  const { t } = useTranslation();
  const overview = stats?.overview;
  const count = (value: number | undefined) => (value == null ? "–" : value.toLocaleString());
  return (
    <div className="mt-3 grid grid-cols-3 gap-2">
      <StatTile
        label={t("papers.statTotal")}
        value={count(overview?.totalPapers)}
        className="px-2.5 py-1.5"
      />
      <StatTile
        label={t("papers.statFullText")}
        value={count(overview?.fullText)}
        className="px-2.5 py-1.5"
      />
      <StatTile
        label={t("papers.statAbstract")}
        value={count(overview?.abstractOnly)}
        className="px-2.5 py-1.5"
      />
    </div>
  );
}

/** The first two library tags of a row, then "+n": enough to place a paper without crowding the line. */
export function LibraryTags({
  ids,
  names,
  max = 2,
}: {
  ids: string[] | undefined;
  names: Map<string, string>;
  max?: number;
}) {
  if (ids == null || ids.length === 0) return null;
  const shown = ids.slice(0, max);
  return (
    <>
      {shown.map((id) => (
        <Badge key={id} tone="outline" className="max-w-36" title={names.get(id) ?? id}>
          {names.get(id) ?? id}
        </Badge>
      ))}
      {ids.length > shown.length && (
        <Badge
          tone="outline"
          title={ids
            .slice(max)
            .map((id) => names.get(id) ?? id)
            .join(", ")}
        >
          +{ids.length - shown.length}
        </Badge>
      )}
    </>
  );
}

export function PaperRow({
  paper,
  selected,
  onOpen,
  libraryNames,
  checked,
}: {
  paper: PaperMetadata;
  selected: boolean;
  onOpen: () => void;
  libraryNames: Map<string, string>;
  /** Set while picking papers: the row is a checkbox and clicking it toggles (onOpen does the toggling). */
  checked?: boolean;
}) {
  const { t } = useTranslation();
  const picking = checked != null;
  return (
    <button
      type="button"
      onClick={onOpen}
      role={picking ? "checkbox" : undefined}
      aria-checked={checked}
      aria-current={selected && !picking ? "true" : undefined}
      className={cn(
        "relative flex w-full min-w-0 items-start gap-3 border-b border-line px-4 py-3 text-left transition-colors hover:bg-surface-2 sm:px-5",
        selected || checked === true ? "bg-accent-soft/50" : "bg-surface",
      )}
    >
      {selected && !picking && <span className="absolute inset-y-2 left-0 w-0.5 rounded-r bg-accent" aria-hidden="true" />}
      {picking &&
        (checked ? (
          <SquareCheck size={15} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
        ) : (
          <Square size={15} className="mt-0.5 shrink-0 text-faint" aria-hidden="true" />
        ))}
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium leading-snug text-ink">{paper.title}</div>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
          <span className="max-w-56 truncate">
            {authorYearLine(paper.authors, paper.year, t("papers.unknownAuthors"))}
          </span>
          <span className="max-w-52 truncate">{paper.journal || t("papers.unknownJournal")}</span>
          {paper.quartile != null && <Badge tone={paper.quartile === "Q1" ? "ok" : "neutral"}>{paper.quartile}</Badge>}
          {paper.impactFactor != null && (
            <Badge tone="neutral" mono>
              IF {paper.impactFactor.toFixed(1)}
            </Badge>
          )}
          {paper.fullTextAvailable ? (
            <Badge tone="ok">{t("papers.fullTextTrue")}</Badge>
          ) : (
            <Badge tone="outline">{t("papers.fullTextFalse")}</Badge>
          )}
          <LibraryTags ids={paper.libraryIds} names={libraryNames} />
          <AddedTime value={paper.addedAt} />
        </div>
      </div>
      <div
        className="hidden w-14 shrink-0 text-right font-mono text-xs text-faint lg:block"
        title={t("papers.citationsCount")}
      >
        {paper.citationCount ?? "–"}
      </div>
    </button>
  );
}

export function ListFooter({ loading, hasMore }: { loading: boolean; hasMore: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex h-12 items-center justify-center text-xs text-faint">
      {loading ? <Loader2 size={14} className="animate-spin" /> : hasMore ? t("common.loadingMore") : t("common.end")}
    </div>
  );
}

/** An empty list under a filter is "nothing matched", not "the library is empty": offer to clear, not to upload. */
export function EmptyPapers({
  onUpload,
  filtered = false,
  onClearFilters,
}: {
  onUpload?: () => void;
  filtered?: boolean;
  onClearFilters?: () => void;
}) {
  const { t } = useTranslation();
  if (filtered) {
    return (
      <div className="flex h-full items-center justify-center">
        <EmptyState icon={FileText} title={t("papers.emptyFiltered")} description={t("papers.emptyFilteredDesc")}>
          {onClearFilters != null && (
            <Button variant="soft" onClick={onClearFilters}>
              {t("papers.clearFilters")}
            </Button>
          )}
        </EmptyState>
      </div>
    );
  }
  return (
    <div className="flex h-full items-center justify-center">
      <EmptyState icon={FileText} title={t("papers.empty")} description={t("papers.emptyDesc")}>
        {onUpload != null && (
          <Button variant="primary" icon={Upload} onClick={onUpload}>
            {t("papers.selectPdf")}
          </Button>
        )}
      </EmptyState>
    </div>
  );
}

export function ListFailed({ message, onRetry }: { message: UiMessage; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex h-full items-center justify-center p-6">
      <ErrorNotice className="max-w-lg" title={t("papers.listFailed")} message={message}>
        <Button icon={RefreshCw} onClick={onRetry}>
          {t("common.retry")}
        </Button>
      </ErrorNotice>
    </div>
  );
}

export function ListLoading() {
  const { t } = useTranslation();
  return (
    <div className="flex h-full items-center justify-center text-sm text-muted">
      <Loader2 size={18} className="mr-2 animate-spin" />
      {t("papers.loading")}
    </div>
  );
}
