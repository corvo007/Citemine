import { memo, useEffect, useMemo, useRef, type ReactNode } from "react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import { useTranslation } from "react-i18next";
import { Segmented, cn } from "@/components/ui";
import type { EvidenceEvent } from "@/stores/queryStore";
import { useFindReveal, useFindSurface } from "@/features/find/context";
import { scrollRowIntoView } from "@/features/find/virtual";
import { EvidenceCard, EvidenceEmpty, EvidenceSkeleton, evidenceFindSegments } from "./components";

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
  focusRequest,
  main = false,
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
  focusRequest?: { contextId: string } | null;
  /** A list-only search: the evidence is the page's main content, not a column beside an answer. */
  main?: boolean;
}) {
  const { t } = useTranslation();
  const visible = useMemo(() => evidence.filter((item) => matchesFilter(item, filter)), [evidence, filter]);
  const firstFollowUp = visible.find((item) => item.rank > followUpFromRank)?.contextId;
  const listRef = useRef<VirtuosoHandle>(null);
  const handledFocus = useRef<typeof focusRequest>(null);
  useEffect(() => {
    if (focusRequest == null || handledFocus.current === focusRequest) return;
    const index = visible.findIndex((item) => item.contextId === focusRequest.contextId);
    if (index < 0 || listRef.current == null) return;
    // Virtuoso consumes new filtered data in its own effects before accepting a new index.
    const frame = requestAnimationFrame(() => {
      listRef.current?.scrollToIndex({ index, align: "center", behavior: "auto" });
      handledFocus.current = focusRequest;
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest, visible]);
  // Page find searches every card under the current filter, rendered or not.
  const root = useRef<HTMLElement>(null);
  useFindSurface(
    { id: "search-evidence", order: 1, root, segments: () => visible.flatMap((item) => evidenceFindSegments(item, t)) },
    [visible, t],
  );
  useFindReveal(
    (target) => visible.some((item) => item.contextId === target.path[0]),
    (target) =>
      scrollRowIntoView(
        listRef,
        visible.findIndex((item) => item.contextId === target.path[0]),
      ),
  );
  return (
    <aside
      ref={root}
      data-testid="search-evidence-panel"
      className={cn(
        "flex min-h-0 min-w-0 flex-col bg-paper",
        main
          ? "w-full max-w-[72ch] flex-1 overflow-hidden rounded-lg border border-line"
          : "border-t border-line md:border-l md:border-t-0",
      )}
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
      <div className="min-h-0 flex-1 p-3">
        {running && evidence.length === 0 && <EvidenceSkeleton />}
        {visible.length > 0 && (
          <Virtuoso
            ref={listRef}
            className="h-full"
            data={visible}
            computeItemKey={(_index, item) => item.contextId}
            itemContent={(_index, item) => (
              <div>
                {item.contextId === firstFollowUp && (
                  <div className="mb-2 mt-4 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    {t("followUp.foundEvidence")}
                  </div>
                )}
                <EvidenceRow item={item} highlighted={highlighted(item.contextId)} onOpen={onOpen} />
              </div>
            )}
          />
        )}
        {evidence.length > 0 && visible.length === 0 && (
          <div className="px-2 py-6 text-center text-xs text-faint">{t("search.filterEmpty")}</div>
        )}
        {!running && evidence.length === 0 && <EvidenceEmpty />}
      </div>
    </aside>
  );
}

const EvidenceRow = memo(function EvidenceRow({
  item,
  highlighted,
  onOpen,
}: {
  item: EvidenceEvent;
  highlighted: boolean;
  onOpen: (item: EvidenceEvent) => void;
}) {
  return <EvidenceCard item={item} highlighted={highlighted} onOpen={() => onOpen(item)} />;
});

function matchesFilter(item: EvidenceEvent, filter: EvidenceFilter): boolean {
  if (filter === "fulltext") return item.fullTextAvailable;
  if (filter === "structured")
    return item.objectType != null && item.objectType !== "chunk" && item.objectType !== "text";
  return true;
}
