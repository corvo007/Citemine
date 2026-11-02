import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderPlus, ListChecks } from "lucide-react";
import { Button, cn } from "@/Components/Ui";
import { CitationExportMenu } from "@/Features/Export/CitationExportMenu";
import { AddToLibraryDialog } from "./AddToLibraryDialog";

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

/** Framed in a wide toolbar; plain beside a report heading; only its icon in the narrow evidence column (named on hover). */
export function SelectionToggle({
  selection,
  variant = "secondary",
}: {
  selection: PaperSelection;
  variant?: "secondary" | "ghost" | "icon";
}) {
  const { t } = useTranslation();
  if (selection.active) return null;
  // Desktop width only (the narrow layout has no room for the bar). The wrapper hides it: on the
  // Button itself, "hidden" loses to the Button's own inline-flex. Inline, so it can sit in a heading.
  return (
    <span className="hidden md:inline-flex">
      {variant === "icon" ? (
        <Button
          size="xs"
          variant="ghost"
          aria-label={t("zotero.select")}
          title={t("zotero.select")}
          onClick={selection.begin}
        >
          <ListChecks size={14} />
        </Button>
      ) : (
        <Button size="xs" variant={variant} icon={ListChecks} onClick={selection.begin}>
          {t("zotero.select")}
        </Button>
      )}
    </span>
  );
}

/**
 * The bar over the list while picking: how many are picked, and what to do with them: tag them with a
 * library, or export them with the same menu a quick-search answer has (RIS, BibTeX, 写入 Zotero…).
 * The papers page picks library rows; quick search the papers behind its evidence cards; Deep
 * Research the papers in its report's reference list.
 */
export function SelectionBar({
  selection,
  listed,
  selectAllLabel,
  listName,
  onAdded,
  menuPlacement = "down",
  className,
}: {
  selection: PaperSelection;
  /** The papers the list shows now (rows loaded so far, cards under the filter, the report's references): what select-all picks. */
  listed: readonly string[];
  selectAllLabel: string;
  /** What the list is (a library's name, all papers, or a run's title): names an exported file. */
  listName: string;
  /** Papers were tagged with a library: the list reloads what it shows of their libraries. */
  onAdded?: () => void;
  /** A bar pinned to the bottom of the view opens its export menu upward. */
  menuPlacement?: "down" | "up";
  /** The bar's own frame (border, background, padding); the papers page's by default. */
  className?: string;
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState<readonly string[] | null>(null);
  if (!selection.active) return null;
  const count = selection.ids.size;
  return (
    <div
      className={cn(
        "@container flex flex-wrap items-center gap-x-1 gap-y-1.5 py-2 text-xs",
        className ?? "border-b border-line bg-surface-2 px-4 sm:px-5",
      )}
    >
      {/* The count is plain text, picking all or none are text links beside it, and what to do with
          the picked papers are framed buttons. A bar too narrow for one row keeps 完成 at the top
          right and gives those buttons a row of their own. */}
      <span className="mr-1 font-medium tabular-nums text-ink">{t("zotero.selectedCount", { count })}</span>
      <Button size="xs" variant="link" onClick={() => selection.pick(listed)}>
        {selectAllLabel}
      </Button>
      <Button size="xs" variant="link" disabled={count === 0} onClick={selection.clear}>
        {t("zotero.clearSelection")}
      </Button>
      <div className="ml-auto flex items-center gap-2 @max-[30rem]:order-last @max-[30rem]:ml-0 @max-[30rem]:basis-full">
        <Button size="xs" icon={FolderPlus} disabled={count === 0} onClick={() => setAdding([...selection.ids])}>
          {t("papers.addToLibrary")}
        </Button>
        <CitationExportMenu
          name={listName}
          disabled={count === 0}
          placement={menuPlacement}
          variant="secondary"
          collect={() => ({ paperIds: [...selection.ids], skipped: 0 })}
        />
      </div>
      <Button size="xs" className="ml-1 @max-[30rem]:ml-auto" onClick={selection.end}>
        {t("zotero.selectDone")}
      </Button>
      {adding != null && <AddToLibraryDialog paperIds={adding} onClose={() => setAdding(null)} onAdded={onAdded} />}
    </div>
  );
}
