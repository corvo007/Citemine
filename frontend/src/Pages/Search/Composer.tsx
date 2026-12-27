import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Check,
  ChevronDown,
  Clock,
  Database,
  Globe2,
  Landmark,
  Layers3,
  ListChecks,
  MessageSquareText,
  Scale,
  Search,
  type LucideIcon,
} from "lucide-react";
import { Button, Kbd, cn } from "@/Components/Ui";
import { SourceMenu } from "./SourceMenu";
import { writePreferredLibraryId } from "@/Lib/Libraries";
import { isImeKey } from "@/Lib/Platform";
import type { LibrarySummary, LiteraturePreference } from "@/Lib/Api/Types";
import type { QuickSearchMode } from "./ComposerOptions";
import { MentionChips, MentionPanel } from "@/Features/Mentions/MentionPanel";
import type { PaperMentionsState } from "@/Features/Mentions/usePaperMentions";

const LIST_ONLY_KEY = "citemine.quickSearch.listOnly";

/** Whether new searches list evidence without generating an answer: the last choice made here. */
export function readListOnlyPreference(): boolean {
  try {
    return localStorage.getItem(LIST_ONLY_KEY) === "1";
  } catch {
    return false; // private window or blocked storage: the default, generating an answer
  }
}

function writeListOnlyPreference(listOnly: boolean): void {
  try {
    localStorage.setItem(LIST_ONLY_KEY, listOnly ? "1" : "0");
  } catch {
    /* private window or blocked storage: the choice just is not remembered */
  }
}

const PREFERENCE_KEY = "citemine.quickSearch.preference";
const PREFERENCES: readonly LiteraturePreference[] = ["balanced", "classic", "recent"];

/** Which papers new searches favor: the last choice made here, balanced by default. */
export function readLiteraturePreference(): LiteraturePreference {
  try {
    const stored = localStorage.getItem(PREFERENCE_KEY);
    return PREFERENCES.find((preference) => preference === stored) ?? "balanced";
  } catch {
    return "balanced"; // private window or blocked storage: the default
  }
}

function writeLiteraturePreference(preference: LiteraturePreference): void {
  try {
    localStorage.setItem(PREFERENCE_KEY, preference);
  } catch {
    /* private window or blocked storage: the choice just is not remembered */
  }
}

/**
 * A sleek, compact dropdown chip that keeps the search composer toolbar clean and single-line.
 * Options are displayed with rich descriptions in the popup menu on demand.
 */
function ChipDropdown<T extends string>({
  value,
  options,
  onChange,
  disabled = false,
  ariaLabel,
  className,
}: {
  value: T;
  options: Array<{ value: T; label: string; icon: LucideIcon; title: string }>;
  onChange: (value: T) => void;
  disabled?: boolean;
  ariaLabel: string;
  className?: string;
}) {
  const current = options.find((opt) => opt.value === value) ?? options[0];
  const CurrentIcon = current?.icon;

  return (
    <div className="relative inline-flex items-center">
      {/* Hidden radio inputs ensure full accessibility and standard testing compatibility */}
      <div role="radiogroup" aria-label={ariaLabel} className="sr-only">
        {options.map((opt) => (
          <input
            key={opt.value}
            type="radio"
            role="radio"
            name={ariaLabel}
            aria-label={opt.label}
            value={opt.value}
            checked={opt.value === value}
            onChange={() => onChange(opt.value)}
          />
        ))}
      </div>

      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild disabled={disabled}>
          <button
            type="button"
            aria-label={ariaLabel}
            title={current?.title}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50",
              className,
            )}
          >
            {CurrentIcon != null && <CurrentIcon size={13} className="shrink-0 text-accent" />}
            <span>{current?.label}</span>
            <ChevronDown size={11} className="ml-0.5 shrink-0 text-faint" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={5}
            className="z-50 min-w-56 rounded-xl border border-line bg-surface p-1 shadow-float font-sans text-ink animate-in fade-in-0 zoom-in-95"
          >
            {options.map((opt) => {
              const OptIcon = opt.icon;
              const isSelected = opt.value === value;
              return (
                <DropdownMenu.Item
                  key={opt.value}
                  onSelect={() => onChange(opt.value)}
                  className="flex cursor-pointer select-none items-start gap-2.5 rounded-lg px-2.5 py-2 text-xs outline-none hover:bg-surface-2 data-[highlighted]:bg-surface-2 transition-colors"
                >
                  <OptIcon size={14} className="mt-0.5 shrink-0 text-muted" />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className={cn("font-medium", isSelected ? "text-accent-ink" : "text-ink")}>{opt.label}</span>
                    <span className="text-[11px] leading-tight text-faint">{opt.title}</span>
                  </div>
                  {isSelected && <Check size={13} className="ml-2 mt-0.5 shrink-0 text-accent" />}
                </DropdownMenu.Item>
              );
            })}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

/** The blank quick-search page's question box. Once a run starts, the page shows the run's header instead. */
export function SearchComposer({
  textareaRef,
  question,
  onQuestionChange,
  onSubmit,
  canSubmit,
  searchMode,
  onSearchModeChange,
  libraries,
  scopeLibraryId,
  onScopeChange,
  ingestLibraryId,
  onIngestChange,
  needsIngestTarget,
  listOnly,
  onListOnlyChange,
  preference,
  onPreferenceChange,
  mention,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  question: string;
  onQuestionChange: (question: string) => void;
  onSubmit: () => void;
  canSubmit: boolean;
  searchMode: QuickSearchMode;
  onSearchModeChange: (mode: QuickSearchMode) => void;
  libraries: readonly LibrarySummary[];
  scopeLibraryId: string | null;
  onScopeChange: (id: string | null) => void;
  ingestLibraryId: string | null;
  onIngestChange: (id: string) => void;
  needsIngestTarget: boolean;
  /** List the evidence without generating an answer. */
  listOnly: boolean;
  onListOnlyChange: (listOnly: boolean) => void;
  /** Which papers an online search favors among those on topic. */
  preference: LiteraturePreference;
  onPreferenceChange: (preference: LiteraturePreference) => void;
  /** @ mentions of the question box; the page sends the cited papers with the search. */
  mention: PaperMentionsState;
}) {
  const { t } = useTranslation();
  const boxRef = useRef<HTMLDivElement>(null);

  // The composer grows with the question (up to ~6 lines) instead of scrolling inside one line.
  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (element == null) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 168)}px`;
  }, [question, textareaRef]);

  const modeOptions = useMemo(
    () => [
      { value: "hybrid" as const, label: t("search.modeHybrid"), icon: Layers3, title: t("search.modeHybridDesc") },
      { value: "local" as const, label: t("search.modeLocal"), icon: Database, title: t("search.modeLocalDesc") },
      { value: "online" as const, label: t("search.modeOnline"), icon: Globe2, title: t("search.modeOnlineDesc") },
    ],
    [t],
  );
  const outputOptions = useMemo(
    () => [
      {
        value: "answer" as const,
        label: t("search.withAnswer"),
        icon: MessageSquareText,
        title: t("search.withAnswerDesc"),
      },
      { value: "list" as const, label: t("search.listOnly"), icon: ListChecks, title: t("search.listOnlyDesc") },
    ],
    [t],
  );
  const preferenceOptions = useMemo(
    () => [
      {
        value: "balanced" as const,
        label: t("search.preferBalanced"),
        icon: Scale,
        title: t("search.preferBalancedDesc"),
      },
      {
        value: "classic" as const,
        label: t("search.preferClassic"),
        icon: Landmark,
        title: t("search.preferClassicDesc"),
      },
      { value: "recent" as const, label: t("search.preferRecent"), icon: Clock, title: t("search.preferRecentDesc") },
    ],
    [t],
  );

  return (
    <div
      ref={boxRef}
      data-telemetry-section="search_composer"
      className="mx-auto w-full max-w-3xl rounded-2xl border border-line-strong/60 bg-surface shadow-card transition-all duration-200 focus-within:border-accent/60 focus-within:ring-4 focus-within:ring-accent-soft"
    >
      <MentionChips cited={mention.cited} onRemove={mention.remove} className="px-4 pt-3" />
      <div className="flex items-start gap-2.5 px-4 pt-3.5">
        <Search size={18} className="mt-0.5 shrink-0 text-faint" />
        <textarea
          ref={textareaRef}
          rows={1}
          value={question}
          {...mention.inputProps}
          onChange={(event) => onQuestionChange(event.target.value)}
          onKeyDown={(event) => {
            if (mention.handleKeyDown(event)) return;
            // Enter submits; Shift+Enter adds a line; never submit while an IME is composing.
            if (event.key === "Enter" && !event.shiftKey && !isImeKey(event.nativeEvent)) {
              event.preventDefault();
              onSubmit();
            }
          }}
          placeholder={t("search.placeholder")}
          aria-label={t("search.question")}
          className="min-h-6 min-w-0 flex-1 resize-none border-0 bg-transparent py-0.5 text-[15px] leading-6 text-ink outline-none placeholder:text-faint"
        />
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {/* Where to look, which papers to favor, what to return: one chip each (11-10 redesign). */}
          <SourceMenu
            modeOptions={modeOptions}
            searchMode={searchMode}
            onSearchModeChange={onSearchModeChange}
            libraries={libraries}
            scopeLibraryId={scopeLibraryId}
            onScopeChange={onScopeChange}
            ingestLibraryId={ingestLibraryId}
            onIngestChange={(id) => {
              onIngestChange(id);
              writePreferredLibraryId(id);
            }}
            needsIngestTarget={needsIngestTarget && libraries.length > 0}
          />
          <ChipDropdown
            value={preference}
            options={preferenceOptions}
            onChange={(value) => {
              onPreferenceChange(value);
              writeLiteraturePreference(value);
            }}
            ariaLabel={t("search.preference")}
          />
          <ChipDropdown
            value={listOnly ? "list" : "answer"}
            options={outputOptions}
            onChange={(value) => {
              onListOnlyChange(value === "list");
              writeListOnlyPreference(value === "list");
            }}
            ariaLabel={t("search.outputMode")}
          />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <span className="hidden items-center gap-1 text-[11px] text-faint 2xl:flex">
            <Kbd>⏎</Kbd> {t("common.search")}
          </span>
          <Button variant="primary" icon={Search} onClick={onSubmit} disabled={!canSubmit}>
            {t("common.search")}
          </Button>
        </div>
      </div>
      <MentionPanel state={mention.panel} anchorRef={boxRef} />
    </div>
  );
}
