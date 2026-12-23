import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import { useTranslation } from "react-i18next";
import { AlertTriangle, ChevronsDown, ChevronsUp, FileText, Loader2 } from "lucide-react";
import { Badge, IconButton, Segmented, cn } from "@/Components/Ui";
import { RecordCard, recordCardTitle } from "@/Components/DomainReferenceCards";
import { SettingsLink } from "@/Components/SettingsLink";
import type { EvidenceRationaleNotice } from "@/Types/EvidenceRationale";
import { isCitedRecord, type CitedEvidence, type CitedRecord } from "@/Lib/References";
import type { EvidenceEvent } from "@/Stores/QueryStore";
import {
  useFindReveal,
  useFindSurface,
  useFindTarget,
  useShowCurrentMatch,
  type FindSegment,
  type FindTarget,
} from "@/Features/Find/Context";
import { scrollRowIntoView } from "@/Features/Find/Virtual";
import { SelectionBar, SelectionToggle, usePaperSelection } from "@/Features/Papers/Selection";
import { FunctionChip } from "@/Features/Discourse/FunctionChip";
import { LIST_FILTER_FUNCTIONS, maskHasFunction } from "@/Features/Discourse/Functions";
import type { DiscourseFunction } from "@/Types/Discourse";
import { EvidenceCard, EvidenceEmpty, EvidenceSkeleton, evidenceFindSegments } from "./EvidenceCard";
import { sharedAspects } from "./Aspects";
import type { ConceptGroups } from "./Concepts";
import { UnreadFold, evidenceRows, isUnread, rowIndex } from "./UnreadEvidence";
import { isMissingStage1Rationale } from "./useExplainPassages";

export type EvidenceFilter = "all" | "fulltext" | "structured";

/**
 * The quick-search evidence column: the run's passages in rank order, then what its follow-ups
 * found (numbered after them) under their own heading: passages, and the trials, labels, FAERS
 * summaries and database records they read, on the cards Deep Research shows them with. A run with
 * an answer folds the passages the answer was not given under one row after those it read.
 */
export const EvidencePanel = memo(function EvidencePanel({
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
  pickPapers = null,
  floatingBoxBelow = false,
  showQuotes = true,
  onExpandUnread,
  explainingUnread = false,
  onExplainMissing,
  explainingMissing = false,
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
  /** After picking papers: the export of the references the answer cites, or a list-only run's export, rerun and Deep Research. */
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
  /**
   * A finished run offers picking papers to export or add to a library: `list` is the run, `name` names the file.
   * Picks belong to the cards in view, as on the papers page: another run or filter drops them, so no
   * hidden paper is exported. Picking ends when this goes null (a rerun starts).
   */
  pickPapers?: { list: string; name: string } | null;
  /** The follow-up box floats over the bottom of the list (a list-only run): the list ends with room for it. */
  floatingBoxBelow?: boolean;
  /** Cards show the AI note's checked span; an answer run, whose citations open the passage, leaves it out. */
  showQuotes?: boolean;
  /** Called whenever the folded unread passages are revealed so Stage 2 rationales can load on demand. */
  onExpandUnread?: () => void;
  /** Whether Stage 2 on-demand unread explanation is currently streaming. */
  explainingUnread?: boolean;
  /** Called when the user asks to complete Stage 1 rationales truncated by the post-answer grace limit. */
  onExplainMissing?: () => void;
  /** Whether Stage 2 on-demand explanation for missing Stage 1 passages is currently streaming. */
  explainingMissing?: boolean;
}) {
  const { t } = useTranslation();
  const arriving = useArrivingIds(evidence);
  const pendingMissingCount = useMemo(
    () => evidence.filter((item) => isMissingStage1Rationale(item, followUpFromRank)).length,
    [evidence, followUpFromRank],
  );
  const filtered = useMemo(() => evidence.filter((item) => matchesFilter(item, filter)), [evidence, filter]);
  // Sentence functions the classifier labelled in the listed passages: each with a passage count, and the
  // reader's picks among them. A pick whose function the list no longer has does nothing.
  const functionCounts = useMemo(
    () =>
      LIST_FILTER_FUNCTIONS.flatMap((fn) => {
        const count = filtered.filter((item) => !isCitedRecord(item) && maskHasFunction(item.discourseMask, fn)).length;
        return count > 0 ? [{ fn, count }] : [];
      }),
    [filtered],
  );
  const [pickedFunctions, setPickedFunctions] = useState<readonly DiscourseFunction[]>([]);
  const functionFilter = useMemo(
    () => pickedFunctions.filter((fn) => functionCounts.some((entry) => entry.fn === fn)),
    [pickedFunctions, functionCounts],
  );
  const visible = useMemo(
    () =>
      functionFilter.length === 0
        ? filtered
        : filtered.filter(
            (item) => !isCitedRecord(item) && functionFilter.some((fn) => maskHasFunction(item.discourseMask, fn)),
          ),
    [filtered, functionFilter],
  );
  /** Everything that decides which cards are listed: picks and the find position belong to one listing. */
  const listing = JSON.stringify([filter, functionFilter]);
  // Folded again for each run (a new run starts from no evidence).
  const [showUnread, setShowUnread] = useState(false);
  if (showUnread && evidence.length === 0) setShowUnread(false);
  useEffect(() => {
    if (showUnread) onExpandUnread?.();
  }, [showUnread, onExpandUnread]);
  const rows = useMemo(
    () => evidenceRows(visible, followUpFromRank, showUnread),
    [visible, followUpFromRank, showUnread],
  );
  const shownItems = useMemo(() => rows.flatMap((row) => (row.kind === "item" ? [row.item] : [])), [rows]);
  // Room to scroll the last card up past the follow-up box floating over the list.
  const components = useMemo(
    () => (floatingBoxBelow ? { Footer: () => <div aria-hidden className="h-24" /> } : {}),
    [floatingBoxBelow],
  );
  const selection = usePaperSelection(pickPapers == null ? "" : JSON.stringify([pickPapers.list, listing]));
  const canPick = pickPapers != null;
  const endPicking = selection.end;
  useEffect(() => {
    if (!canPick) endPicking();
  }, [canPick, endPicking]);
  const picking = canPick && selection.active;
  const listedPapers = useMemo(() => papersOf(shownItems), [shownItems]);
  const toggleUnread = () => {
    // Folded away, a paper picked only among those passages would be exported unseen: it is unpicked.
    if (showUnread) {
      const kept = new Set(papersOf(shownItems.filter((item) => !isUnread(item))));
      for (const paperId of selection.ids) if (!kept.has(paperId)) selection.toggle(paperId);
    }
    setShowUnread(!showUnread);
  };
  const firstFollowUp = shownItems.find((item) => item.rank > followUpFromRank)?.contextId;
  const shared = useMemo(
    () =>
      sharedAspects(
        aspects,
        evidence.flatMap((item) => (isCitedRecord(item) || item.rationale == null ? [] : [item.rationale])),
      ),
    [aspects, evidence],
  );
  // A phone stacks the evidence under the answer; folded, it leaves the answer the screen. A citation
  // tapped in the answer unfolds it to show that passage: the list unfolding mounts anew (see the
  // Virtuoso's key) and starts at it (`startAt`). Only the reader's own choice is remembered.
  const [fold, setFold] = useState<{ folded: boolean; focus: typeof focusRequest; startAt: string | null }>(() => ({
    folded: readEvidenceFolded(),
    focus: focusRequest,
    startAt: null,
  }));
  if (fold.focus !== focusRequest) {
    const unfoldAt = focusRequest != null && fold.folded ? focusRequest.contextId : null;
    setFold({ folded: focusRequest != null ? false : fold.folded, focus: focusRequest, startAt: unfoldAt });
    // A follow-up can cite a passage the answer was not given: its group opens to show it.
    if (focusRequest != null && evidence.some((item) => item.contextId === focusRequest.contextId && isUnread(item))) {
      setShowUnread(true);
    }
  }
  const phoneFolded = !main && fold.folded;
  const startIndex = fold.startAt == null ? -1 : rowIndex(rows, fold.startAt);
  const listRef = useRef<VirtuosoHandle>(null);
  const handledFocus = useRef<typeof focusRequest>(null);
  useEffect(() => {
    if (focusRequest == null || handledFocus.current === focusRequest) return;
    const index = rowIndex(rows, focusRequest.contextId);
    if (index < 0 || listRef.current == null) return;
    // Virtuoso consumes new filtered data in its own effects before accepting a new index, and a list
    // the tap just unfolded on a phone measures itself in the frame after: scrolled before that, it
    // stayed blank. So the scroll waits two frames.
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        listRef.current?.scrollToIndex({ index, align: "center", behavior: "auto" });
        handledFocus.current = focusRequest;
      });
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [focusRequest, rows]);
  // Page find searches every card under the current filter, rendered or folded or not; a blank page has none.
  const root = useRef<HTMLElement>(null);
  useFindSurface(
    evidence.length === 0
      ? null
      : {
          id: "search-evidence",
          order: 1,
          root,
          segments: () =>
            visible.flatMap((item) => (isCitedRecord(item) ? recordFindSegments(item) : evidenceFindSegments(item, t))),
        },
    [visible, t],
  );
  const listed = (target: FindTarget) => visible.find((item) => item.contextId === target.path[0]);
  useFindReveal(
    (target) => listed(target) != null,
    (target) => {
      const match = listed(target);
      const unfold = !showUnread && match != null && isUnread(match);
      if (!phoneFolded && !unfold) return scrollRowIntoView(listRef, rowIndex(rows, target.path[0] ?? ""), target);
      // Folded on a phone, or among the passages the answer was not given: show them first, and
      // scroll once the list has measured itself.
      if (phoneFolded) setFold({ folded: false, focus: focusRequest, startAt: null });
      if (unfold) setShowUnread(true);
      const index = rowIndex(evidenceRows(visible, followUpFromRank, showUnread || unfold), target.path[0] ?? "");
      requestAnimationFrame(() => scrollRowIntoView(listRef, index, target));
    },
  );
  // Another filter lays the list out anew: a current match that is still listed comes back into view.
  const findTarget = useFindTarget();
  const showCurrentMatch = useShowCurrentMatch();
  const shownListing = useRef(listing);
  useEffect(() => {
    if (shownListing.current === listing) return;
    shownListing.current = listing;
    if (findTarget != null && visible.some((item) => item.contextId === findTarget.path[0])) showCurrentMatch();
  }, [listing, findTarget, showCurrentMatch, visible]);
  const itemRow = (item: CitedEvidence) => (
    <div>
      {item.contextId === firstFollowUp && (
        <div className="mb-2 mt-4 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
          {t("followUp.foundEvidence")}
        </div>
      )}
      {isCitedRecord(item) ? (
        <RecordRow
          record={item}
          highlighted={highlighted(item.contextId)}
          onOpen={onOpen}
          rise={arriving.has(item.contextId)}
        />
      ) : (
        <EvidenceRow
          item={item}
          highlighted={highlighted(item.contextId)}
          onOpen={onOpen}
          concepts={concepts}
          sharedAspects={shared}
          rise={arriving.has(item.contextId)}
          picking={picking}
          checked={item.paperId != null && selection.ids.has(item.paperId)}
          onToggle={selection.toggle}
          showQuote={showQuotes}
        />
      )}
    </div>
  );
  return (
    <aside
      ref={root}
      data-testid="search-evidence-panel"
      data-telemetry-section="search_evidence"
      className={cn(
        "flex min-h-0 min-w-0 flex-col bg-paper",
        main
          ? "w-full flex-1 overflow-hidden rounded-lg border border-line"
          : "border-t border-line md:border-l md:border-t-0",
        // Under the answer on a phone: under half the screen, or only its header when folded.
        !main && !phoneFolded && "max-md:h-[45dvh]",
      )}
    >
      {/* One row: what the list is and how it is filtered on the left, what to do with it on the right.
          Beside an answer the column is narrow, so its actions show only their icons (named on hover). */}
      <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-surface px-4 py-2">
        <span className="flex items-baseline gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t("search.evidence")}</span>
          <span className="text-[11px] tabular-nums text-faint">{evidence.length}</span>
        </span>
        {evidence.length > 0 && (
          <Segmented
            size="xs"
            value={filter}
            onChange={onFilterChange}
            options={[
              { value: "all", label: t("search.filterAll") },
              { value: "fulltext", label: t("search.filterFullText") },
              { value: "structured", label: t("search.filterStructured") },
            ]}
          />
        )}
        <div
          className={cn("ml-auto flex flex-wrap items-center justify-end", main ? "gap-2 max-sm:gap-0.5" : "gap-0.5")}
        >
          {canPick && <SelectionToggle selection={selection} variant={main ? "secondary" : "icon"} />}
          {!picking && actions}
          {!main && (
            <IconButton
              label={t(phoneFolded ? "search.unfoldEvidence" : "search.foldEvidence")}
              icon={phoneFolded ? ChevronsUp : ChevronsDown}
              aria-expanded={!phoneFolded}
              onClick={() => {
                writeEvidenceFolded(!phoneFolded);
                setFold({ folded: !phoneFolded, focus: focusRequest, startAt: null });
              }}
              className="md:hidden"
            />
          )}
        </div>
      </div>
      {pickPapers != null && (
        <SelectionBar
          selection={selection}
          listed={listedPapers}
          selectAllLabel={t("search.selectListed")}
          listName={pickPapers.name}
          className="border-b border-line bg-surface-2 px-3"
        />
      )}
      {rationaleNotice != null && (
        <RationaleNotice
          notice={rationaleNotice}
          pendingMissingCount={pendingMissingCount}
          onExplainMissing={onExplainMissing}
          explainingMissing={explainingMissing}
        />
      )}
      {aspects.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 border-b border-line bg-surface px-3 py-1.5 text-[11px] text-muted">
          <span className="mr-0.5">{t("search.questionAspects")}</span>
          {aspects.map((aspect) => (
            <Badge key={aspect} tone="outline">
              {aspect}
            </Badge>
          ))}
          {shared.length > 0 && (
            <span className="ml-1 text-faint">
              {shared.length === aspects.length
                ? t("search.aspectsAllShared")
                : t("search.aspectsShared", { aspects: shared.join(" · ") })}
            </span>
          )}
        </div>
      )}
      {functionCounts.length > 0 && (
        <div
          data-testid="evidence-function-filter"
          className={cn(
            "flex flex-wrap items-center gap-1 border-b border-line bg-surface px-3 py-1.5 text-[11px] text-muted",
            phoneFolded && "max-md:hidden",
          )}
          title={t("discourse.hint")}
        >
          <span className="mr-0.5">{t("discourse.passagesWith")}</span>
          {functionCounts.map(({ fn, count }) => (
            <FunctionChip
              key={fn}
              fn={fn}
              count={count}
              active={functionFilter.includes(fn)}
              onToggle={() =>
                setPickedFunctions((picked) =>
                  picked.includes(fn) ? picked.filter((other) => other !== fn) : [...picked, fn],
                )
              }
            />
          ))}
        </div>
      )}
      <div className={cn("min-h-0 flex-1 p-3", phoneFolded && "max-md:hidden")}>
        {running && evidence.length === 0 && <EvidenceSkeleton />}
        {visible.length > 0 && (
          <Virtuoso
            // Mounted inside a folded (hidden) column, the list stays blank once shown: unfolding mounts a new one.
            key={phoneFolded ? "folded" : "shown"}
            initialTopMostItemIndex={startIndex >= 0 ? { index: startIndex, align: "center" } : 0}
            ref={listRef}
            className="h-full"
            data={rows}
            components={components}
            computeItemKey={(_index, row) => (row.kind === "item" ? row.item.contextId : "unread-fold")}
            itemContent={(_index, row) =>
              row.kind === "unread" ? (
                <UnreadFold count={row.count} open={showUnread} explaining={explainingUnread} onToggle={toggleUnread} />
              ) : (
                itemRow(row.item)
              )
            }
          />
        )}
        {evidence.length > 0 && visible.length === 0 && (
          <div className="px-2 py-6 text-center text-xs text-faint">{t("search.filterEmpty")}</div>
        )}
        {!running && evidence.length === 0 && <EvidenceEmpty />}
      </div>
    </aside>
  );
});

/**
 * Why the passages below carry no explanation (no judge model, with the way to choose one) or
 * not all of them (how many, and a failed call's error; passages the model left out carry none).
 * The run keeps it, so a reopened run shows it too.
 */
function RationaleNotice({
  notice,
  pendingMissingCount,
  onExplainMissing,
  explainingMissing,
}: {
  notice: EvidenceRationaleNotice;
  pendingMissingCount: number;
  onExplainMissing?: () => void;
  explainingMissing: boolean;
}) {
  const { t } = useTranslation();
  if (notice.code === "evidence_rationale_timed_out" && pendingMissingCount === 0) return null;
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
          : notice.code === "evidence_rationale_timed_out"
            ? t("progress.evidenceRationaleTimedOut", { count: pendingMissingCount })
            : notice.error != null
              ? t("progress.evidenceRationaleFailed", { count: notice.count, error: notice.error })
              : t("progress.evidenceRationalePartial", { count: notice.count })}
      </p>
      {notice.code === "evidence_rationale_unavailable" && <SettingsLink section="roles" variant="inline" />}
      {notice.code === "evidence_rationale_timed_out" && onExplainMissing != null && (
        <button
          type="button"
          data-testid="explain-missing-button"
          disabled={explainingMissing}
          onClick={onExplainMissing}
          className="inline-flex shrink-0 items-center gap-1 font-medium text-accent-ink hover:underline disabled:opacity-60"
        >
          {explainingMissing && <Loader2 size={13} className="animate-spin" />}
          {t(explainingMissing ? "search.explainingUnread" : "search.explainMissing")}
        </button>
      )}
    </div>
  );
}

const ARRIVAL_MS = 1000;

/**
 * The cards that arrived in the last moment, which rise in. Virtuoso mounts a row each time it
 * scrolls into view, so an entry animation on mount replayed from transparent on every scroll and
 * left blank frames; cards already there when the panel opened, or that came a while ago, just show.
 * Set before paint, so a new card never shows a frame before its animation starts.
 */
function useArrivingIds(evidence: readonly CitedEvidence[]): ReadonlySet<string> {
  const seen = useRef<Set<string> | null>(null);
  const [arriving, setArriving] = useState<ReadonlySet<string>>(() => new Set());
  useLayoutEffect(() => {
    const ids = evidence.map((item) => item.contextId);
    if (seen.current == null) {
      seen.current = new Set(ids);
      return;
    }
    const known = seen.current;
    const added = ids.filter((id) => !known.has(id));
    if (added.length === 0) return;
    for (const id of added) known.add(id);
    setArriving((current) => new Set([...current, ...added]));
  }, [evidence]);
  useEffect(() => {
    if (arriving.size === 0) return;
    const timer = setTimeout(() => setArriving(new Set()), ARRIVAL_MS);
    return () => clearTimeout(timer);
  }, [arriving]);
  return arriving;
}

const EvidenceRow = memo(function EvidenceRow({
  item,
  highlighted,
  onOpen,
  concepts,
  sharedAspects,
  rise,
  picking,
  checked,
  onToggle,
  showQuote,
}: {
  item: EvidenceEvent;
  highlighted: boolean;
  onOpen: (item: CitedEvidence) => void;
  concepts: ConceptGroups;
  sharedAspects: readonly string[];
  rise: boolean;
  /** Picking papers to export: the card toggles its paper instead of opening. */
  picking: boolean;
  checked: boolean;
  onToggle: (paperId: string) => void;
  showQuote: boolean;
}) {
  const paperId = item.paperId;
  return (
    <EvidenceCard
      item={item}
      highlighted={highlighted}
      onOpen={() => onOpen(item)}
      concepts={concepts}
      sharedAspects={sharedAspects}
      rise={rise}
      pick={picking ? { checked, toggle: paperId != null ? () => onToggle(paperId) : null } : undefined}
      showQuote={showQuote}
    />
  );
});

/** A record a follow-up cited, on its report card; Inspect opens it in full beside the page. */
const RecordRow = memo(function RecordRow({
  record,
  highlighted,
  onOpen,
  rise,
}: {
  record: CitedRecord;
  highlighted: boolean;
  onOpen: (item: CitedEvidence) => void;
  rise: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div
      id={`evidence-${record.contextId}`}
      className={cn(
        "mb-2 rounded-lg transition-shadow",
        rise && "animate-rise",
        highlighted && "shadow-card ring-2 ring-accent",
      )}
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

/** The library papers behind the cards, each once; an online abstract or a record has none. */
function papersOf(items: readonly CitedEvidence[]): string[] {
  return [...new Set(items.flatMap((item) => (isCitedRecord(item) || item.paperId == null ? [] : [item.paperId])))];
}

/** The filters sort paper passages; a record shows under "all". */
function matchesFilter(item: CitedEvidence, filter: EvidenceFilter): boolean {
  if (isCitedRecord(item)) return filter === "all";
  if (filter === "fulltext") return item.fullTextAvailable;
  if (filter === "structured")
    return item.objectType != null && item.objectType !== "chunk" && item.objectType !== "text";
  return true;
}

const FOLDED_KEY = "citemine.evidenceFolded";

/**
 * Whether the evidence under the answer starts folded: the reader's last choice in this browser, else
 * folded on a phone (user 11-02: unfolded, it left the answer only its title) and shown on a wider screen.
 */
function readEvidenceFolded(): boolean {
  try {
    const saved = localStorage.getItem(FOLDED_KEY);
    if (saved != null) return saved === "1";
  } catch {
    /* private window or blocked storage: no remembered choice, so the screen decides */
  }
  return typeof window.matchMedia === "function" && window.matchMedia("(width < 48rem)").matches;
}

function writeEvidenceFolded(folded: boolean): void {
  try {
    localStorage.setItem(FOLDED_KEY, folded ? "1" : "0");
  } catch {
    /* private window or blocked storage: the choice just is not remembered */
  }
}
