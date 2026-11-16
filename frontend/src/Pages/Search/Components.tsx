import { Check, ChevronRight, Copy, ExternalLink, FileText, Loader2, Square, SquareCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { messageText } from "@/Lib/I18n/Message";
import { SECTION_KIND_KEY } from "@/Lib/SectionKind";
import { EvidenceTagBadge, ExtractionBadge, ObjectTypeBadge, QuartileBadge } from "@/Components/SourceBadges";
import { writePlainText } from "@/Features/Export/Clipboard";
import { useCopy } from "@/Features/Export/CopyButton";
import { Badge, EmptyState, cn } from "@/Components/Ui";
import { authorYearLine, paperChipLabel, previewText } from "@/Lib/PaperLabel";
import type { EvidenceEvent } from "@/Stores/QueryStore";
import type { FindSegment } from "@/Features/Find/Context";
import type { TFunction } from "i18next";
import type { LiteraturePreference, SearchMode } from "@/Lib/Api/Types";
import { missingConcepts, type ConceptGroups } from "./Concepts";
import { ConceptText, RationaleBlock } from "./EvidenceRationale";

export type QuickSearchMode = Exclude<SearchMode, "deep_research">;

/** The i18n key of a mode's name: "search.modeLocal", "search.modeHybrid", "search.modeOnline". */
export function modeLabelKey(mode: QuickSearchMode): string {
  return `search.mode${mode.charAt(0).toUpperCase()}${mode.slice(1)}`;
}

/** The i18n key of a literature preference's name. */
export const PREFERENCE_LABEL_KEYS: Record<LiteraturePreference, string> = {
  balanced: "search.preferBalanced",
  classic: "search.preferClassic",
  recent: "search.preferRecent",
};

/**
 * `key` matches the backend status step, in the order the backend runs them (QueryExecutor); the judge
 * starts with the answer and can finish after it, so it comes last. `labelKey` resolves a short
 * mode-specific label. Hybrid searches the library before going online.
 */
export const STEPS: Record<QuickSearchMode, Array<{ key: string; labelKey: string }>> = {
  local: [
    { key: "planning", labelKey: "searchStep.planning" },
    { key: "retrieval", labelKey: "searchStep.retrievalLocal" },
    { key: "reranking", labelKey: "searchStep.reranking" },
    { key: "evidence", labelKey: "searchStep.evidence" },
    { key: "answering", labelKey: "searchStep.answering" },
    { key: "explaining", labelKey: "searchStep.explaining" },
  ],
  hybrid: [
    { key: "planning", labelKey: "searchStep.planning" },
    { key: "retrieval", labelKey: "searchStep.local" },
    { key: "online_search", labelKey: "searchStep.online" },
    { key: "reranking", labelKey: "searchStep.reranking" },
    { key: "evidence", labelKey: "searchStep.evidence" },
    { key: "answering", labelKey: "searchStep.answering" },
    { key: "explaining", labelKey: "searchStep.explaining" },
  ],
  online: [
    { key: "planning", labelKey: "searchStep.planning" },
    { key: "online_search", labelKey: "searchStep.online" },
    { key: "retrieval", labelKey: "searchStep.ingestRetrieve" },
    { key: "reranking", labelKey: "searchStep.reranking" },
    { key: "evidence", labelKey: "searchStep.evidence" },
    { key: "answering", labelKey: "searchStep.answering" },
    { key: "explaining", labelKey: "searchStep.explaining" },
  ],
};

export function Stepper({
  mode,
  statusStep,
  done,
  interrupted = false,
  listOnly = false,
}: {
  mode: QuickSearchMode;
  statusStep: string;
  done: boolean;
  /** Cancelled or errored: the run stopped early, so don't paint every step as completed. */
  interrupted?: boolean;
  /** A list-only search stops after explaining its passages. */
  listOnly?: boolean;
}) {
  const { t } = useTranslation();
  const steps = listOnly ? STEPS[mode].filter((step) => step.key !== "answering") : STEPS[mode];
  const currentIndex = steps.findIndex((step) => step.key === statusStep);
  return (
    // Text, not pills: the colour and icon carry each step's state, so six steps fit one row on a phone.
    <ol className="flex min-w-0 flex-wrap items-center gap-x-0.5 gap-y-1 text-[11px] font-medium">
      {steps.map((step, index) => {
        const active = !done && index === currentIndex;
        // On a clean finish `done` marks every step complete. On an interrupted run we only know the
        // steps strictly before where it stopped actually finished — never claim the whole pipeline.
        const complete = interrupted
          ? currentIndex >= 0 && index < currentIndex
          : done || (currentIndex >= 0 && index < currentIndex);
        return (
          <li key={step.key} className="flex items-center gap-0.5">
            {index > 0 && <ChevronRight size={10} aria-hidden className="text-faint" />}
            <span
              aria-current={active ? "step" : undefined}
              className={cn(
                "inline-flex h-5 items-center gap-0.5",
                complete ? "text-ok" : active ? "text-accent-ink" : "text-faint",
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

/** What page find searches in an evidence card, under the keys the card renders them with. */
export function evidenceFindSegments(item: EvidenceEvent, t: TFunction): FindSegment[] {
  const explanation = item.rationale?.explanation?.trim() ?? "";
  const at = (part: string, text: string): FindSegment => ({
    key: `${item.contextId}/${part}`,
    text,
    path: [item.contextId],
  });
  return [
    ...(item.preliminary !== true && item.section != null ? [at("section", item.section)] : []),
    at("title", item.docTitle ?? t("search.untitled")),
    at(
      "meta",
      `${authorYearLine(item.docAuthors, item.docYear, t("search.unknownAuthor"))} · ${item.docJournal ?? t("search.journalUnknown")}`,
    ),
    explanation.length > 0 ? at("rationale", explanation) : at("preview", previewText(item.summary, item.objectType)),
  ];
}

export function EvidenceCard({
  item,
  highlighted,
  onOpen,
  concepts = [],
  sharedAspects = [],
  rise = false,
  pick,
  showQuote = true,
}: {
  item: EvidenceEvent;
  highlighted: boolean;
  onOpen: () => void;
  /** A list-only run's retrieval concepts, marked in the preview; empty for other runs. */
  concepts?: ConceptGroups;
  /** A list-only run's aspects nearly every relevant passage gives: named above the list, the card marks only passages that do not answer them. */
  sharedAspects?: readonly string[];
  /** The card just arrived: it rises in (not each time a virtual list mounts it again). */
  rise?: boolean;
  /**
   * Set while picking papers to export: the card is a checkbox for its paper and clicking it toggles.
   * `toggle` is null for an online abstract whose paper was never ingested: there is no record to export.
   */
  pick?: { checked: boolean; toggle: (() => void) | null };
  /** The AI note's checked span; an answer run leaves it out (see RationaleBlock). */
  showQuote?: boolean;
}) {
  const { t } = useTranslation();
  const chip = paperChipLabel(item.docAuthors, item.docYear, `#${item.rank}`);
  const { copied, error: copyError, copy } = useCopy();
  const missing = missingConcepts(`${item.docTitle ?? ""}\n${item.sourceText ?? item.summary}`, concepts);
  const unrelated = item.rationale?.relevance === "none";
  const explanation = item.rationale?.explanation?.trim() ?? "";
  const toggle = pick?.toggle ?? null;
  const checked = toggle != null && pick?.checked === true;
  const rationale = item.rationale;
  const evidenceTags = rationale?.evidenceTags ?? [];
  const answered = rationale?.aspects.filter((aspect) => !sharedAspects.includes(aspect)) ?? [];
  const notAnswered =
    rationale != null && !unrelated ? sharedAspects.filter((aspect) => !rationale.aspects.includes(aspect)) : [];
  return (
    <article
      id={`evidence-${item.contextId}`}
      role={toggle != null ? "checkbox" : "button"}
      aria-checked={toggle != null ? checked : undefined}
      tabIndex={0}
      onClick={toggle ?? onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter") (toggle ?? onOpen)();
        else if (event.key === " " && toggle != null) {
          event.preventDefault();
          toggle();
        }
      }}
      className={cn(
        "group mb-2 rounded-lg border p-3 text-left transition-[border-color,box-shadow]",
        checked ? "bg-accent-soft/50" : "bg-surface",
        rise && "animate-rise",
        highlighted
          ? "border-accent shadow-card ring-2 ring-accent-soft"
          : "border-line hover:border-line-strong hover:shadow-card",
        unrelated && !highlighted && "opacity-60 hover:opacity-100",
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {pick != null &&
          (toggle == null ? (
            <span title={t("search.pickNoPaper")} className="shrink-0">
              <Square size={15} className="text-line-strong" aria-hidden="true" />
            </span>
          ) : checked ? (
            <SquareCheck size={15} className="shrink-0 text-accent" aria-hidden="true" />
          ) : (
            <Square size={15} className="shrink-0 text-faint" aria-hidden="true" />
          ))}
        <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded bg-ink px-1 font-mono text-[10px] font-semibold text-paper">
          {item.rank}
        </span>
        <span className="min-w-0 truncate text-xs font-semibold text-ink">{chip}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          <QuartileBadge quartile={item.docQuartile} />
          <ObjectTypeBadge objectType={item.objectType} />
          <ExtractionBadge issue={item.extractionIssue} />
          {item.mentioned === true && <Badge tone="accent">{t("search.mentioned")}</Badge>}
          {!item.fullTextAvailable && <Badge tone="outline">{t("search.abs")}</Badge>}
          {unrelated && <Badge tone="neutral">{t("search.likelyUnrelated")}</Badge>}
        </span>
        {item.preliminary === true ? (
          <Badge tone="warn" className="ml-auto">
            {t("search.preliminary")}
          </Badge>
        ) : item.section != null ? (
          <span
            className="ml-auto flex min-w-0 max-w-[30%] items-baseline gap-1 text-[10px] text-faint"
            title={
              item.sectionKind != null ? `${t(SECTION_KIND_KEY[item.sectionKind])} · ${item.section}` : item.section
            }
          >
            {item.sectionKind != null && (
              <span data-testid="evidence-section-kind" className="shrink-0 font-medium text-muted">
                {t(SECTION_KIND_KEY[item.sectionKind])} ·
              </span>
            )}
            <span data-find-key={`${item.contextId}/section`} className="min-w-0 truncate">
              {item.section}
            </span>
          </span>
        ) : null}
      </div>
      <div
        data-find-key={`${item.contextId}/title`}
        className="mt-1.5 line-clamp-2 text-[12.5px] font-medium leading-snug text-ink"
      >
        {item.docTitle ?? t("search.untitled")}
      </div>
      <div data-find-key={`${item.contextId}/meta`} className="mt-0.5 truncate text-[11px] text-muted">
        {authorYearLine(item.docAuthors, item.docYear, t("search.unknownAuthor"))} ·{" "}
        {item.docJournal ?? t("search.journalUnknown")}
      </div>
      {(evidenceTags.length > 0 || answered.length > 0 || notAnswered.length > 0) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px] text-faint">
          {evidenceTags.map((tag) => (
            <EvidenceTagBadge key={tag.label} tag={tag} />
          ))}
          {answered.length > 0 && (
            <>
              <span className={cn(evidenceTags.length > 0 && "ml-1")}>{t("search.answersAspects")}</span>
              {answered.map((aspect) => (
                <Badge key={aspect} tone="outline">
                  {aspect}
                </Badge>
              ))}
            </>
          )}
          {notAnswered.length > 0 && (
            <span className={cn((evidenceTags.length > 0 || answered.length > 0) && "ml-1")}>
              {t("search.aspectsNotGiven", { aspects: notAnswered.join(" · ") })}
            </span>
          )}
        </div>
      )}
      {explanation.length === 0 && (
        <p data-find-key={`${item.contextId}/preview`} className="mt-2 line-clamp-3 text-xs leading-relaxed text-ink-2">
          <ConceptText text={previewText(item.summary, item.objectType)} concepts={concepts} />
        </p>
      )}
      {missing.length > 0 && (
        <p className="mt-1 text-[11px] text-faint">{t("search.conceptsMissing", { concepts: missing.join(" · ") })}</p>
      )}
      {rationale != null && (
        <RationaleBlock rationale={rationale} findKey={`${item.contextId}/rationale`} showQuote={showQuote} />
      )}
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
            copy(() => writePlainText(`[${chip}] ${item.docTitle ?? ""}`));
          }}
          title={copyError != null ? messageText(copyError) : undefined}
          className={cn("flex min-w-0 items-center gap-1 hover:text-ink", copyError != null && "text-danger")}
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
          <span className="max-w-48 truncate">
            {copyError != null
              ? t("export.copyFailed", { message: messageText(copyError) })
              : copied
                ? t("search.copied")
                : t("common.copy")}
          </span>
        </button>
      </div>
    </article>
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

/** Sample questions on the blank quick-search page. */
export const SAMPLE_QUESTION_KEYS = [
  "search.sampleBtk",
  "search.sampleProtac",
  "search.sampleMrna",
  "search.sampleGlp1",
];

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
