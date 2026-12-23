import { useTranslation } from "react-i18next";
import { ChevronRight, Loader2 } from "lucide-react";
import { cn } from "@/Components/Ui";
import { isCitedRecord, type CitedEvidence } from "@/Lib/References";

/** A row of the evidence list: a card, or the fold over the passages the answer was not given. */
export type EvidenceListRow = { kind: "item"; item: CitedEvidence } | { kind: "unread"; count: number };

/** A passage of a run with an answer that the answer was not given (the run says so per passage). */
export function isUnread(item: CitedEvidence): boolean {
  return !isCitedRecord(item) && item.readByAnswer === false;
}

/**
 * The run's passages the answer read, in rank order (cited papers' passages included wherever they rank),
 * then one fold over those it did not, then what follow-ups found. A run with nothing unread is its list.
 */
export function evidenceRows(
  visible: readonly CitedEvidence[],
  followUpFromRank: number,
  showUnread: boolean,
): EvidenceListRow[] {
  const unread = visible.filter(isUnread);
  const row = (item: CitedEvidence): EvidenceListRow => ({ kind: "item", item });
  if (unread.length === 0) return visible.map(row);
  const read = visible.filter((item) => !isUnread(item) && item.rank <= followUpFromRank);
  const followUps = visible.filter((item) => !isUnread(item) && item.rank > followUpFromRank);
  return [
    ...read.map(row),
    { kind: "unread", count: unread.length },
    ...(showUnread ? unread.map(row) : []),
    ...followUps.map(row),
  ];
}

export function rowIndex(rows: readonly EvidenceListRow[], contextId: string): number {
  return rows.findIndex((row) => row.kind === "item" && row.item.contextId === contextId);
}

/** Where the passages the answer was not given begin: folded at first, one click lists them. */
export function UnreadFold({
  count,
  open,
  explaining = false,
  onToggle,
}: {
  count: number;
  open: boolean;
  explaining?: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      data-testid="unread-evidence-fold"
      data-telemetry-id="toggle_unread_evidence"
      aria-expanded={open}
      onClick={onToggle}
      className={cn(
        "mb-2 flex w-full items-start gap-2 rounded-lg border border-dashed border-line-strong px-3 py-2 text-left",
        "text-muted transition-colors hover:bg-surface-2 hover:text-ink-2",
        open ? "bg-surface-2" : "bg-surface",
      )}
    >
      <ChevronRight size={14} className={cn("mt-0.5 shrink-0 transition-transform", open && "rotate-90")} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5 text-xs">
          <span className="font-medium text-ink-2">{t("search.unreadEvidence")}</span>
          <span className="tabular-nums text-faint">{t("search.unreadEvidenceCount", { count })}</span>
          {open && explaining && (
            <span
              data-testid="unread-evidence-explaining"
              className="inline-flex items-center gap-1 text-[11px] text-muted"
            >
              <Loader2 size={11} className="animate-spin" />
              {t("search.explainingUnread")}
            </span>
          )}
        </span>
        <span className="mt-0.5 block text-[11px] leading-snug text-faint">{t("search.unreadEvidenceHint")}</span>
      </span>
      <span className="shrink-0 text-[11px] text-faint">{t(open ? "search.foldUnread" : "search.showUnread")}</span>
    </button>
  );
}
