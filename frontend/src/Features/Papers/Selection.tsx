import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderPlus, ListChecks } from "lucide-react";
import { Button, cn } from "@/Components/Ui";
import { CitationExportMenu } from "@/Features/Export/CitationExportMenu";

/** Picking papers in a list (rows or cards toggle instead of opening), to add them to a library or export them. */
export interface PaperSelection {
  active: boolean;
  ids: ReadonlySet<string>;
  begin: () => void;
  end: () => void;
  toggle: (paperId: string) => void;
  pick: (paperIds: readonly string[]) => void;
  clear: () => void;
}

/**
 * `list` names the list the papers are picked from (its library, search and full-text filter). The picked
 * papers belong to it: when it changes they are dropped, so the selection never holds papers the list no
 * longer shows (switching to a one-paper library would otherwise keep and write 100 hidden ones).
 */
export function usePaperSelection(list: string): PaperSelection {
  const [active, setActive] = useState(false);
  const [picked, setPicked] = useState<{ list: string; ids: ReadonlySet<string> }>(() => ({ list, ids: new Set() }));
  // Another list: drop the papers picked in the last one (React renders again at once with the reset)
  if (picked.list !== list) setPicked({ list, ids: new Set() });
  const ids = picked.ids;
  const change = useCallback(
    (edit: (next: Set<string>) => void) =>
      setPicked((current) => {
        const next = new Set(current.ids);
        edit(next);
        return { list: current.list, ids: next };
      }),
    [],
  );
  const toggle = useCallback(
    (paperId: string) =>
      change((next) => {
        if (next.has(paperId)) next.delete(paperId);
        else next.add(paperId);
      }),
    [change],
  );
  const pick = useCallback(
    (paperIds: readonly string[]) =>
      change((next) => {
        for (const paperId of paperIds) next.add(paperId);
      }),
    [change],
  );
  const clear = useCallback(() => change((next) => next.clear()), [change]);
  const begin = useCallback(() => setActive(true), []);
  const end = useCallback(() => {
    setActive(false);
    clear();
  }, [clear]);
  return useMemo(
    () => ({ active, ids, begin, end, toggle, pick, clear }),
    [active, begin, clear, end, ids, pick, toggle],
  );
}

export function SelectionToggle({ selection }: { selection: PaperSelection }) {
  const { t } = useTranslation();
  if (selection.active) return null;
  // Desktop width only (the narrow layout has no room for the bar). The wrapper hides it: on the
  // Button itself, "hidden" loses to the Button's own inline-flex.
  return (
    <div className="hidden md:block">
      <Button size="xs" variant="ghost" icon={ListChecks} onClick={selection.begin}>
        {t("zotero.select")}
      </Button>
    </div>
  );
}

/**
 * The bar over the list while picking: how many are picked, and what to do with them. Export is the
 * same menu a quick-search answer has (RIS, BibTeX, 写入 Zotero…), over the picked papers. The papers
 * page picks library rows; a list-only quick search picks the papers behind its evidence cards.
 */
export function SelectionBar({
  selection,
  listed,
  selectAllLabel,
  listName,
  onAddToLibrary,
  className,
}: {
  selection: PaperSelection;
  /** The papers the list shows now (rows loaded so far, or cards under the current filter): what select-all picks. */
  listed: readonly string[];
  selectAllLabel: string;
  /** What the list is (a library's name, all papers, or a run's title): names an exported file. */
  listName: string;
  /** Tag the picked papers with a library; lists that cannot leave it out. */
  onAddToLibrary?: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  if (!selection.active) return null;
  const count = selection.ids.size;
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-2 border-b border-line bg-surface-2 py-2 text-xs",
        className ?? "px-4 sm:px-5",
      )}
    >
      <span className="font-medium text-ink">{t("zotero.selectedCount", { count })}</span>
      <Button size="xs" variant="ghost" onClick={() => selection.pick(listed)}>
        {selectAllLabel}
      </Button>
      <Button size="xs" variant="ghost" disabled={count === 0} onClick={selection.clear}>
        {t("zotero.clearSelection")}
      </Button>
      <div className="ml-auto flex items-center gap-2">
        {onAddToLibrary != null && (
          <Button size="xs" icon={FolderPlus} disabled={count === 0} onClick={onAddToLibrary}>
            {t("papers.addToLibrary")}
          </Button>
        )}
        <CitationExportMenu
          name={listName}
          disabled={count === 0}
          collect={() => ({ paperIds: [...selection.ids], skipped: 0 })}
        />
        <Button size="xs" onClick={selection.end}>
          {t("zotero.selectDone")}
        </Button>
      </div>
    </div>
  );
}
