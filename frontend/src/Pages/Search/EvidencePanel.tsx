import { memo, useEffect, useMemo, useRef, type ReactNode } from "react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import { useTranslation } from "react-i18next";
import { AlertTriangle, FileText } from "lucide-react";
import { Badge, Segmented, cn } from "@/Components/Ui";
import { RecordCard, recordCardTitle } from "@/Components/DomainReferenceCards";
import { ModelRolesLink } from "@/Components/ModelRolesLink";
import type { EvidenceRationaleNotice } from "@/Types/EvidenceRationale";
import { isCitedRecord, type CitedEvidence, type CitedRecord } from "@/Lib/References";
import type { EvidenceEvent } from "@/Stores/QueryStore";
import { useFindReveal, useFindSurface, type FindSegment } from "@/Features/Find/Context";
import { scrollRowIntoView } from "@/Features/Find/Virtual";
import { EvidenceCard, EvidenceEmpty, EvidenceSkeleton, evidenceFindSegments } from "./Components";
import type { ConceptGroups } from "./Concepts";

export type EvidenceFilter = "all" | "fulltext" | "structured";

/**
 * The quick-search evidence column: the run's passages in rank order, then what its follow-ups
 * found (numbered after them) under their own heading: passages, and the trials, labels, FAERS
 * summaries and database records they read, on the cards Deep Research shows them with.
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
  concepts = [],
  aspects = [],
  rationaleNotice = null,
}: {
  /** Every passage and record on the page, sorted by rank. */
  evidence: CitedEvidence[];
  /** Ranks above this came from follow-ups. */
  followUpFromRank: number;
  filter: EvidenceFilter;
  onFilterChange: (filter: EvidenceFilter) => void;
  running: boolean;
  highlighted: (contextId: string) => boolean;
  onOpen: (item: CitedEvidence) => void;
  /** The export of the references the answer cites, beside the filter. */
  actions?: ReactNode;
  focusRequest?: { contextId: string } | null;
  /** A list-only search: the evidence is the page's main content, not a column beside an answer. */
  main?: boolean;
  /** A list-only run's retrieval concepts, marked in each card. */
  concepts?: ConceptGroups;
  /** A list-only run's question aspects, which the cards' explanations name. */
  aspects?: string[];
  /** A list-only run whose passages carry no explanation, or not all of them, says why above the list. */
  rationaleNotice?: EvidenceRationaleNotice | null;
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
    {
      id: "search-evidence",
      order: 1,
      root,
      segments: () =>
        visible.flatMap((item) => (isCitedRecord(item) ? recordFindSegments(item) : evidenceFindSegments(item, t))),
    },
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
      {rationaleNotice != null && <RationaleNotice notice={rationaleNotice} />}
      {aspects.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 border-b border-line bg-surface px-3 py-1.5 text-[11px] text-muted">
          <span className="mr-0.5">{t("search.questionAspects")}</span>
          {aspects.map((aspect) => (
            <Badge key={aspect} tone="outline">
              {aspect}
            </Badge>
          ))}
        </div>
      )}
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
                {isCitedRecord(item) ? (
                  <RecordRow record={item} highlighted={highlighted(item.contextId)} onOpen={onOpen} />
                ) : (
                  <EvidenceRow
                    item={item}
                    highlighted={highlighted(item.contextId)}
                    onOpen={onOpen}
                    concepts={concepts}
                  />
                )}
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

/**
 * Why the passages below carry no explanation (no summarizer model, with the way to choose one) or
 * not all of them (how many failed, and the first error). The run keeps it, so a reopened run shows it too.
 */
function RationaleNotice({ notice }: { notice: EvidenceRationaleNotice }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      data-testid="evidence-rationale-notice"
      className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-warn/25 bg-warn-soft px-3 py-2 text-sm text-ink-2"
    >
      <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warn" />
      <p className="min-w-0 flex-1 break-words">
        {notice.code === "evidence_rationale_unavailable"
          ? t("progress.evidenceRationaleUnavailable")
          : t("progress.evidenceRationaleFailed", { count: notice.count, error: notice.error ?? "" })}
      </p>
      {notice.code === "evidence_rationale_unavailable" && <ModelRolesLink variant="inline" />}
    </div>
  );
}

const EvidenceRow = memo(function EvidenceRow({
  item,
  highlighted,
  onOpen,
  concepts,
}: {
  item: EvidenceEvent;
  highlighted: boolean;
  onOpen: (item: CitedEvidence) => void;
  concepts: ConceptGroups;
}) {
  return <EvidenceCard item={item} highlighted={highlighted} onOpen={() => onOpen(item)} concepts={concepts} />;
});

/** A record a follow-up cited, on its report card; Inspect opens it in full beside the page. */
const RecordRow = memo(function RecordRow({
  record,
  highlighted,
  onOpen,
}: {
  record: CitedRecord;
  highlighted: boolean;
  onOpen: (item: CitedEvidence) => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      id={`evidence-${record.contextId}`}
      className={cn("mb-2 rounded-lg transition-shadow animate-rise", highlighted && "shadow-card ring-2 ring-accent")}
    >
      <RecordCard reference={record.reference} onOpen={() => onOpen(record)} findKey={recordFindKey(record)} />
      <button
        type="button"
        onClick={() => onOpen(record)}
        className="mt-1 flex items-center gap-1 px-1 text-[11px] font-medium text-accent-ink hover:underline"
      >
        <FileText size={11} /> {t("search.inspect")}
      </button>
    </div>
  );
});

const recordFindKey = (record: CitedRecord): string => `${record.contextId}/title`;

/** What page find searches in a record's card: its title. */
function recordFindSegments(record: CitedRecord): FindSegment[] {
  return [{ key: recordFindKey(record), text: recordCardTitle(record.reference), path: [record.contextId] }];
}

/** The filters sort paper passages; a record shows under "all". */
function matchesFilter(item: CitedEvidence, filter: EvidenceFilter): boolean {
  if (isCitedRecord(item)) return filter === "all";
  if (filter === "fulltext") return item.fullTextAvailable;
  if (filter === "structured")
    return item.objectType != null && item.objectType !== "chunk" && item.objectType !== "text";
  return true;
}
