import { Fragment, useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Segmented } from "@/components/ui";
import type { EvidenceEvent } from "@/stores/queryStore";
import { EvidenceCard, EvidenceEmpty, EvidenceSkeleton } from "./components";

export type EvidenceFilter = "all" | "fulltext" | "structured";

/**
 * The quick-search evidence column: the run's passages in rank order, then the ones its follow-ups
 * found (numbered after them) under their own heading.
 */
export function EvidencePanel({
  evidence,
  followUpFromRank,
  filter,
  onFilterChange,
  running,
  highlighted,
  onOpen,
  actions,
}: {
  /** Every passage on the page, sorted by rank. */
  evidence: EvidenceEvent[];
  /** Ranks above this came from follow-ups. */
  followUpFromRank: number;
  filter: EvidenceFilter;
  onFilterChange: (filter: EvidenceFilter) => void;
  running: boolean;
  highlighted: (contextId: string) => boolean;
  onOpen: (item: EvidenceEvent) => void;
  /** The export of the references the answer cites, beside the filter. */
  actions?: ReactNode;
}) {
  const { t } = useTranslation();
  const visible = useMemo(() => evidence.filter((item) => matchesFilter(item, filter)), [evidence, filter]);
  const firstFollowUp = visible.find((item) => item.rank > followUpFromRank)?.contextId;
  return (
    <aside
      data-testid="search-evidence-panel"
      className="flex min-h-0 min-w-0 flex-col border-t border-line bg-paper md:border-l md:border-t-0"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t("search.evidence")}</span>
        <span className="font-mono text-[11px] text-faint">{evidence.length}</span>
        {evidence.length > 0 && (
          <Segmented
            size="xs"
            className="ml-auto"
            value={filter}
            onChange={onFilterChange}
            options={[
              { value: "all", label: t("search.filterAll") },
              { value: "fulltext", label: t("search.filterFullText") },
              { value: "structured", label: t("search.filterStructured") },
            ]}
          />
        )}
        {actions}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {running && evidence.length === 0 && <EvidenceSkeleton />}
        {visible.map((item) => (
          <Fragment key={item.contextId}>
            {item.contextId === firstFollowUp && (
              <div className="mb-2 mt-4 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                {t("followUp.foundEvidence")}
              </div>
            )}
            <EvidenceCard item={item} highlighted={highlighted(item.contextId)} onOpen={() => onOpen(item)} />
          </Fragment>
        ))}
        {evidence.length > 0 && visible.length === 0 && (
          <div className="px-2 py-6 text-center text-xs text-faint">{t("search.filterEmpty")}</div>
        )}
        {!running && evidence.length === 0 && <EvidenceEmpty />}
      </div>
    </aside>
  );
}

function matchesFilter(item: EvidenceEvent, filter: EvidenceFilter): boolean {
  if (filter === "fulltext") return item.fullTextAvailable;
  if (filter === "structured")
    return item.objectType != null && item.objectType !== "chunk" && item.objectType !== "text";
  return true;
}
