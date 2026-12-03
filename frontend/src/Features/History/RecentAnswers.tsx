import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Virtuoso } from "react-virtuoso";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, ChevronRight, FlaskConical, Folder, Plus, Pencil, Search, Trash2 } from "lucide-react";
import { Segmented, cn } from "@/Components/Ui";
import { api } from "@/Lib/Api/Client";
import type { QueryKind, RecentQuery } from "@/Lib/Api/Types";
import { isAbortLike, readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import type { QueryGroup } from "@/Types/QueryHistory";
import { useDrStore } from "@/Stores/DrStore";
import { useQueryStore } from "@/Stores/QueryStore";
import { HistoryActions, type HistoryAction } from "./HistoryActions";
import { HistoryMenu, historyMenuItemClass } from "./HistoryMenu";
import { RecentQueryRow } from "./RecentQueryRow";
import { EMPTY_HISTORY_PAGE, useHistoryPages } from "./useHistoryPages";
import { HistorySearch } from "./HistorySearch";

type SidebarRow =
  | { kind: "groups"; key: string }
  | { kind: "recent"; key: string }
  | { kind: "group"; key: string; group: QueryGroup }
  | { kind: "answer"; key: string; query: RecentQuery; nested: boolean }
  | { kind: "more" | "empty" | "loading"; key: string; scope: string };
const rowKey = (_index: number, row: SidebarRow) => row.key;

type KindFilter = QueryKind | "all";
const KIND_FILTER_KEY = "citemine.historyKind";
function readKindFilter(): KindFilter {
  const saved = localStorage.getItem(KIND_FILTER_KEY);
  return saved === "quick" || saved === "deep_research" ? saved : "all";
}

export const RecentAnswers = memo(function RecentAnswers({ hidden, retry, onError, searchOpen, onSearchClose, searchTrigger }: {
  hidden: boolean; retry: number; onError: (error: UiMessage | null) => void;
  searchOpen: boolean; onSearchClose: () => void; searchTrigger: RefObject<HTMLButtonElement | null>;
}) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const sidebar = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const [revision, setRevision] = useState(0);
  const [groups, setGroups] = useState<QueryGroup[]>([]);
  const [groupError, setGroupError] = useState<UiMessage | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [action, setAction] = useState<HistoryAction | null>(null);
  const [kind, setKind] = useState<KindFilter>(readKindFilter);
  const chooseKind = useCallback((next: KindFilter) => {
    setKind(next);
    if (next === "all") localStorage.removeItem(KIND_FILTER_KEY);
    else localStorage.setItem(KIND_FILTER_KEY, next);
  }, []);
  const scopes = useMemo(() => ["ungrouped", ...groups.filter((group) => expanded.has(group.id)).map((group) => group.id)], [groups, expanded]);
  const { pages, loadMore } = useHistoryPages(scopes, "", retry, revision, kind === "all" ? {} : { kind });
  const pageError = Object.values(pages).find((page) => page.error != null)?.error ?? null;

  useEffect(() => {
    const controller = new AbortController();
    api.listQueryGroups(controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setGroups(result);
      setGroupError(null);
    }).catch((err: unknown) => {
      if (!isAbortLike(err) && !controller.signal.aborted) setGroupError(readError(err));
    });
    return () => controller.abort();
  }, [retry, revision]);
  useEffect(() => { onError(pageError ?? groupError); }, [pageError, groupError, onError]);

  const remember = useCallback((trigger: HTMLButtonElement | null) => { origin.current = trigger; }, []);
  const restoreFocus = useCallback((event: Event) => {
    event.preventDefault();
    (origin.current?.isConnected === true ? origin.current : sidebar.current)?.focus();
  }, []);
  const chooseAction = useCallback((next: HistoryAction) => setAction(next), []);
  const close = useCallback(() => setAction(null), []);
  const toggle = useCallback((id: string) => setExpanded((old) => {
    const next = new Set(old);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), []);
  const created = useCallback((group: QueryGroup) => {
    setGroups((old) => [...old.filter((item) => item.id !== group.id), group]
      .sort((a, b) => a.name.localeCompare(b.name)));
  }, []);
  const changed = (completed: HistoryAction, targetGroup?: string | null) => {
    if (completed.kind === "deleteAnswer") {
      const id = completed.query.id;
      if (useQueryStore.getState().queryId === id) useQueryStore.getState().reset();
      if (pathname === `/search/${id}` || pathname === `/dr/${id}`) {
        if (completed.query.searchMode === "deep_research") useDrStore.getState().reset();
        navigate(completed.query.searchMode === "deep_research" ? "/dr" : "/search", { replace: true });
      }
    }
    if (completed.kind === "deleteGroup") setExpanded((old) => {
      const next = new Set(old); next.delete(completed.group.id); return next;
    });
    if (targetGroup != null) setExpanded((old) => new Set([...old, targetGroup]));
    setRevision((value) => value + 1);
  };

  const rows = useMemo(() => {
    const result: SidebarRow[] = [{ kind: "groups", key: "groups" }];
    const append = (scope: string, nested: boolean) => {
      const page = pages[scope] ?? EMPTY_HISTORY_PAGE;
      for (const query of page.rows) result.push({ kind: "answer", key: scope + ":" + query.id, query, nested });
      if (page.rows.length === 0 && page.error == null) result.push({ kind: page.loading ? "loading" : "empty", key: scope + ":empty", scope });
      if (page.hasMore) result.push({ kind: "more", key: scope + ":more", scope });
    };
    for (const group of groups) {
      result.push({ kind: "group", key: group.id, group });
      if (expanded.has(group.id)) append(group.id, true);
    }
    result.push({ kind: "recent", key: "recent" });
    append("ungrouped", false);
    return result;
  }, [groups, expanded, pages]);

  const render = useCallback((_index: number, row: SidebarRow) => {
    if (row.kind === "groups") return <div className="group flex h-9 items-center justify-between px-2">
      <span className="text-xs font-medium text-muted">{t("history.groups")}</span>
      <button type="button" aria-label={t("history.newGroup")} title={t("history.newGroup")}
        onClick={(event) => { origin.current = event.currentTarget; chooseAction({ kind: "create" }); }}
        className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink">
        <Plus size={15} />
      </button>
    </div>;
    if (row.kind === "recent") return <div className="flex h-9 items-center px-2 pt-2 text-xs font-medium text-muted">{t("history.recent")}</div>;
    if (row.kind === "answer") return <RecentQueryRow query={row.query} nested={row.nested} onAction={chooseAction} onMenuSelect={remember} />;
    if (row.kind === "group") {
      const open = expanded.has(row.group.id);
      return <div className="group flex h-9 items-center rounded-md px-1 hover:bg-surface-2">
        <button type="button" aria-expanded={open} onClick={() => toggle(row.group.id)}
          aria-label={t(open ? "history.collapseGroup" : "history.expandGroup", { name: row.group.name })}
          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1 text-left text-[13px] text-ink-2 outline-none focus-visible:ring-2 focus-visible:ring-accent">
          {open ? <ChevronDown size={13} className="shrink-0 text-faint" /> : <ChevronRight size={13} className="shrink-0 text-faint" />}
          <Folder size={16} className="shrink-0" /><span className="truncate">{row.group.name}</span>
        </button>
        <HistoryMenu label={t("history.groupOptions", { name: row.group.name })} onSelect={remember}>
          {(choose) => <>
            <DropdownMenu.Item className={historyMenuItemClass()} onSelect={() => choose(() => chooseAction({ kind: "rename", group: row.group }))}>
              <Pencil size={16} />{t("history.renameGroup")}
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px bg-line" />
            <DropdownMenu.Item className={historyMenuItemClass(true)}
              onSelect={() => choose(() => chooseAction({ kind: "deleteGroup", group: row.group }))}>
              <Trash2 size={16} />{t("history.deleteGroup")}
            </DropdownMenu.Item>
          </>}
        </HistoryMenu>
      </div>;
    }
    const page = pages[row.scope] ?? EMPTY_HISTORY_PAGE;
    if (row.kind === "more") return <button type="button" onClick={() => loadMore(row.scope)} disabled={page.loading || page.loadingMore}
      className={cn("h-9 w-full rounded-md px-3 text-left text-xs text-muted hover:bg-surface-2 disabled:opacity-50", row.scope !== "ungrouped" && "pl-9")}>
      {t(page.loadingMore ? "common.loading" : "history.loadGroup")}
    </button>;
    return <div role="status" className={cn("flex h-9 items-center px-3 text-xs text-faint", row.scope !== "ungrouped" && "pl-9")}>
      {t(row.kind === "loading" ? "common.loading" : "shell.noQueries")}
    </div>;
  }, [t, chooseAction, remember, expanded, toggle, pages, loadMore]);

  return <>
    <div ref={sidebar} tabIndex={-1} aria-label={t("history.recent")}
      className={hidden ? "hidden" : "flex min-h-0 flex-1 flex-col px-2 pt-3 outline-none"}>
      <Segmented size="xs" label={t("history.kindFilter")} value={kind} onChange={chooseKind} className="mx-1 mb-1 self-start"
        options={[
          { value: "all", label: t("history.kindAll") },
          { value: "quick", label: t("nav.search"), icon: Search },
          { value: "deep_research", label: t("nav.deepResearch"), icon: FlaskConical },
        ]} />
      <div className="min-h-0 flex-1">
        <Virtuoso data={rows} fixedItemHeight={36} computeItemKey={rowKey} itemContent={render}
          increaseViewportBy={120} style={{ height: "100%" }} />
      </div>
    </div>
    {action && <HistoryActions key={action.kind} action={action} groups={groups}
      onClose={close} onChanged={changed} onGroupCreated={created} restoreFocus={restoreFocus} />}
    {searchOpen && <HistorySearch onClose={onSearchClose} trigger={searchTrigger} />}
  </>;
});
