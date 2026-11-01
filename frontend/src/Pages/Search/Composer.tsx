import { useLayoutEffect, useMemo, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Database, FolderInput, Globe2, Layers3, Library, ListChecks, MessageSquareText, Search } from "lucide-react";
import { LibraryPicker } from "@/Components/LibraryPicker";
import { Button, Kbd, Segmented } from "@/Components/Ui";
import { writePreferredLibraryId } from "@/Lib/Libraries";
import { isImeKey } from "@/Lib/Platform";
import type { LibrarySummary } from "@/Lib/Api/Types";
import type { QuickSearchMode } from "./Components";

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
  demo,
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
  demo: boolean;
}) {
  const { t } = useTranslation();

  // The composer grows with the question (up to ~6 lines) instead of scrolling inside one line.
  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (element == null) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 168)}px`;
  }, [question, textareaRef]);

  const modeOptions = useMemo(
    () => [
      { value: "local" as const, label: t("search.modeLocal"), icon: Database, title: t("search.modeLocalDesc") },
      { value: "hybrid" as const, label: t("search.modeHybrid"), icon: Layers3, title: t("search.modeHybridDesc") },
      { value: "online" as const, label: t("search.modeOnline"), icon: Globe2, title: t("search.modeOnlineDesc") },
    ],
    [t],
  );
  const outputOptions = useMemo(
    () => [
      { value: "answer" as const, label: t("search.withAnswer"), icon: MessageSquareText, title: t("search.withAnswerDesc") },
      { value: "list" as const, label: t("search.listOnly"), icon: ListChecks, title: t("search.listOnlyDesc") },
    ],
    [t],
  );
  const modeHint =
    searchMode === "local"
      ? t("search.modeLocalDesc")
      : searchMode === "hybrid"
        ? t("search.modeHybridDesc")
        : t("search.modeOnlineDesc");

  return (
    <div className="rounded-xl border border-line-strong/70 bg-surface shadow-card transition-[border-color,box-shadow] focus-within:border-accent/60 focus-within:ring-4 focus-within:ring-accent-soft">
      <div className="flex items-start gap-2 px-4 pt-3">
        <Search size={18} className="mt-0.5 shrink-0 text-faint" />
        <textarea
          ref={textareaRef}
          rows={1}
          value={question}
          onChange={(event) => onQuestionChange(event.target.value)}
          onKeyDown={(event) => {
            // Enter submits; Shift+Enter adds a line; never submit while an IME is composing.
            if (event.key === "Enter" && !event.shiftKey && !isImeKey(event.nativeEvent)) {
              event.preventDefault();
              onSubmit();
            }
          }}
          placeholder={t("search.placeholder")}
          aria-label={t("search.question")}
          className="min-w-0 flex-1 resize-none border-0 bg-transparent py-0.5 text-[15px] leading-6 text-ink outline-none placeholder:text-faint"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2 px-3 pb-2.5 pt-2">
        <Segmented value={searchMode} options={modeOptions} onChange={onSearchModeChange} />
        <Segmented
          value={listOnly ? "list" : "answer"}
          options={outputOptions}
          onChange={(value) => {
            onListOnlyChange(value === "list");
            writeListOnlyPreference(value === "list");
          }}
        />
        {!demo && (
          <LibraryPicker
            libraries={libraries}
            value={scopeLibraryId}
            onChange={onScopeChange}
            allowAll
            ariaLabel={t("search.scope")}
            icon={Library}
          />
        )}
        {!demo && needsIngestTarget && libraries.length > 0 && (
          <LibraryPicker
            libraries={libraries}
            value={ingestLibraryId}
            onChange={(id) => {
              if (id != null) {
                onIngestChange(id);
                writePreferredLibraryId(id);
              }
            }}
            ariaLabel={t("search.ingestTo")}
            icon={FolderInput}
          />
        )}
        <span className="hidden min-w-0 truncate text-[11px] text-faint xl:inline">{modeHint}</span>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden items-center gap-1 text-[11px] text-faint md:flex">
            <Kbd>⏎</Kbd> {t("common.search")}
          </span>
          <Button variant="primary" icon={Search} onClick={onSubmit} disabled={!canSubmit}>
            {t("common.search")}
          </Button>
        </div>
      </div>
    </div>
  );
}
