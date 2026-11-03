import { memo, useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Virtuoso } from "react-virtuoso";
import { FolderPlus, Pencil, Search, Trash2, X } from "lucide-react";
import { IconButton } from "@/Components/Ui";
import { api } from "@/Lib/Api/Client";
import type { RecentQuery } from "@/Lib/Api/Types";
import { isAbortLike, readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import type { QueryGroup } from "@/Types/QueryHistory";
import { useDrStore } from "@/Stores/DrStore";
import { useQueryStore } from "@/Stores/QueryStore";
import { HistoryActions, HISTORY_FIELD, type HistoryAction } from "./HistoryActions";
import { RecentQueryRow } from "./RecentQueryRow";
import { useRecentQueries } from "./useRecentQueries";

type FooterContext = { hasMore: boolean; loading: boolean; loadMore: () => void };
function HistoryFooter({ context }: { context?: FooterContext }) {
  const { t } = useTranslation();
  if (context?.hasMore !== true) return null;
  return <button type="button" onClick={context.loadMore} disabled={context.loading}
    className="w-full rounded-md px-2 py-2 text-left text-xs text-muted hover:bg-surface-2 disabled:opacity-60">
    {t(context.loading ? "common.loading" : "shell.loadOlder")}
  </button>;
}
const COMPONENTS = { Footer: HistoryFooter };
const queryKey = (_index: number, query: RecentQuery) => query.id;

export const RecentAnswers = memo(function RecentAnswers({ hidden, retry, libraryNames, onError }: {
  hidden: boolean;
  retry: number;
  libraryNames: Map<string, string>;
  onError: (error: UiMessage | null) => void;
}) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [input, setInput] = useState("");
  const [composing, setComposing] = useState(false);
  const [search, setSearch] = useState("");
  const [groupId, setGroupId] = useState("");
  const [version, setVersion] = useState(0);
  const [groups, setGroups] = useState<QueryGroup[]>([]);
  const [groupError, setGroupError] = useState<UiMessage | null>(null);
  const [action, setAction] = useState<HistoryAction | null>(null);
  const history = useRecentQueries(retry, search, groupId, version);
  const selectedGroup = groups.find((group) => group.id === groupId);

  useEffect(() => {
    if (composing) return;
    const timer = window.setTimeout(() => setSearch(input.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [input, composing]);

  useEffect(() => {
    const controller = new AbortController();
    api.listQueryGroups(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setGroups(result);
        setGroupError(null);
        setGroupId((current) => current && current !== "ungrouped" && !result.some((group) => group.id === current) ? "" : current);
      })
      .catch((err: unknown) => { if (!isAbortLike(err) && !controller.signal.aborted) setGroupError(readError(err)); });
    return () => controller.abort();
  }, [retry, version]);

  useEffect(() => { onError(history.error ?? groupError); }, [history.error, groupError, onError]);

  const manage = useCallback((query: RecentQuery) => setAction({ kind: "move", query }), []);
  const renderRow = useCallback((_index: number, query: RecentQuery) =>
    <RecentQueryRow query={query} libraryNames={libraryNames} onManage={manage} />, [libraryNames, manage]);
  const changed = (completed: HistoryAction) => {
    if (completed.kind === "deleteAnswer") {
      const id = completed.query.id;
      if (useQueryStore.getState().queryId === id) useQueryStore.getState().reset();
      if (pathname === `/search/${id}` || pathname === `/dr/${id}`) {
        if (completed.query.searchMode === "deep_research") useDrStore.getState().reset();
        navigate(completed.query.searchMode === "deep_research" ? "/dr" : "/search", { replace: true });
      }
    }
    if (completed.kind === "deleteGroup") setGroupId("");
    setVersion((value) => value + 1);
  };

  return <div className={hidden ? "hidden" : "flex min-h-0 flex-1 flex-col px-2 pt-3"}>
    <div className="flex items-center justify-between px-2 pb-1">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t("nav.recent")}</span>
      <IconButton size="xs" icon={FolderPlus} label={t("history.newGroup")} onClick={() => setAction({ kind: "create" })} />
    </div>
    <div className="relative mb-1">
      <Search size={12} className="pointer-events-none absolute left-2 top-2.5 text-faint" />
      <input type="text" role="searchbox" maxLength={500} aria-label={t("history.search")} placeholder={t("history.searchPlaceholder")}
        value={input} onChange={(event) => setInput(event.target.value)}
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
        className={HISTORY_FIELD + " w-full pl-6 pr-7"} />
      {input && <IconButton size="xs" icon={X} label={t("history.clearSearch")} className="absolute right-1 top-0.5"
        onClick={() => { setInput(""); setSearch(""); }} />}
    </div>
    <div className="mb-1 flex items-center gap-0.5">
      <select aria-label={t("history.filterGroup")} value={groupId} onChange={(event) => setGroupId(event.target.value)}
        className={HISTORY_FIELD + " flex-1"}>
        <option value="">{t("history.allGroups")}</option>
        <option value="ungrouped">{t("history.ungrouped")}</option>
        {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
      </select>
      {selectedGroup && <>
        <IconButton size="xs" icon={Pencil} label={t("history.renameGroup")} onClick={() => setAction({ kind: "rename", group: selectedGroup })} />
        <IconButton size="xs" icon={Trash2} label={t("history.deleteGroup")} onClick={() => setAction({ kind: "deleteGroup", group: selectedGroup })} />
      </>}
    </div>
    <div className="min-h-0 flex-1" aria-busy={history.loading}>
      {history.rows.length === 0
        ? <div role="status" className="px-2 py-2 text-xs text-faint">
            {t(history.loading ? "common.loading" : search || groupId ? "history.noResults" : "shell.noQueries")}
          </div>
        : <Virtuoso key={JSON.stringify([search, groupId, version])} data={history.rows} fixedItemHeight={36}
            initialItemCount={Math.min(15, history.rows.length)} increaseViewportBy={120} computeItemKey={queryKey} itemContent={renderRow}
            components={COMPONENTS} context={{ hasMore: history.hasMore, loading: history.loadingMore || history.loading, loadMore: history.loadMore }}
            style={{ height: "100%" }} />}
    </div>
    {action && <HistoryActions key={action.kind} action={action} groups={groups} onAction={setAction}
      onClose={() => setAction(null)} onChanged={changed} />}
  </div>;
});
