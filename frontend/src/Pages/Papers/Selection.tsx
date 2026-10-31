import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ListChecks, Send } from "lucide-react";
import { Button } from "@/Components/Ui";
import type { PaperMetadata } from "@/Lib/Api/Types";

/** Picking papers in the list (rows toggle instead of opening), to write them to Zotero. */
export interface PaperSelection {
  active: boolean;
  ids: ReadonlySet<string>;
  begin: () => void;
  end: () => void;
  toggle: (paperId: string) => void;
  pick: (paperIds: readonly string[]) => void;
  clear: () => void;
}

export function usePaperSelection(): PaperSelection {
  const [active, setActive] = useState(false);
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const toggle = useCallback((paperId: string) => {
    setIds((current) => {
      const next = new Set(current);
      if (next.has(paperId)) next.delete(paperId);
      else next.add(paperId);
      return next;
    });
  }, []);
  const pick = useCallback(
    (paperIds: readonly string[]) => setIds((current) => new Set([...current, ...paperIds])),
    [],
  );
  const clear = useCallback(() => setIds(new Set()), []);
  const begin = useCallback(() => setActive(true), []);
  const end = useCallback(() => {
    setActive(false);
    setIds(new Set());
  }, []);
  return useMemo(
    () => ({ active, ids, begin, end, toggle, pick, clear }),
    [active, begin, clear, end, ids, pick, toggle],
  );
}

export function SelectionToggle({ selection }: { selection: PaperSelection }) {
  const { t } = useTranslation();
  if (selection.active) return null;
  return (
    <Button size="xs" variant="ghost" icon={ListChecks} onClick={selection.begin} className="hidden md:inline-flex">
      {t("zotero.select")}
    </Button>
  );
}

/** The bar over the list while picking: how many are picked, and what to do with them. */
export function SelectionBar({
  selection,
  loaded,
  onExport,
}: {
  selection: PaperSelection;
  /** The rows loaded so far (the list pages in as it scrolls). */
  loaded: readonly PaperMetadata[];
  onExport: (paperIds: string[]) => void;
}) {
  const { t } = useTranslation();
  if (!selection.active) return null;
  const count = selection.ids.size;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 text-xs sm:px-5">
      <span className="font-medium text-ink">{t("zotero.selectedCount", { count })}</span>
      <Button size="xs" variant="ghost" onClick={() => selection.pick(loaded.map((paper) => paper.paperId))}>
        {t("zotero.selectLoaded")}
      </Button>
      <Button size="xs" variant="ghost" disabled={count === 0} onClick={selection.clear}>
        {t("zotero.clearSelection")}
      </Button>
      <div className="ml-auto flex items-center gap-2">
        <Button
          size="xs"
          variant="primary"
          icon={Send}
          disabled={count === 0}
          onClick={() => onExport([...selection.ids])}
        >
          {t("zotero.writeSelected")}
        </Button>
        <Button size="xs" onClick={selection.end}>
          {t("zotero.selectDone")}
        </Button>
      </div>
    </div>
  );
}
