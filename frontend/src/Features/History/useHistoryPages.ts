import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { api } from "@/Lib/Api/Client";
import type { QueryKind, RecentQuery } from "@/Lib/Api/Types";
import { isAbortLike, readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import { useQueryStore } from "@/Stores/QueryStore";
import { useDrStore } from "@/Stores/DrStore";

const PAGE = 50;
export type HistoryPage = {
  key: string; rows: RecentQuery[]; hasMore: boolean; loading: boolean;
  loadingMore: boolean; error: UiMessage | null;
};
export const EMPTY_HISTORY_PAGE: HistoryPage = {
  key: "", rows: [], hasMore: false, loading: false, loadingMore: false, error: null,
};

/** One cache/request per visible section. Collapsed groups are not fetched or retained. */
export function useHistoryPages(scopes: readonly string[], search: string, retry: number, revision: number,
  { preview = false, live = true, kind }: { preview?: boolean; live?: boolean; kind?: QueryKind } = {}) {
  const { pathname } = useLocation();
  const quickDone = useQueryStore((state) => state.done);
  const drDone = useDrStore((state) => state.done);
  const quickTitle = useQueryStore((state) => state.title);
  const drTitle = useDrStore((state) => state.title);
  const [pages, setPages] = useState<Record<string, HistoryPage>>({});
  const current = useRef(pages);
  const requests = useRef(new Map<string, AbortController>());
  const lastRefresh = useRef("");
  const [poll, setPoll] = useState(0);
  const key = JSON.stringify([search, preview, kind, revision]);
  const refresh = JSON.stringify([key, retry, poll, ...(live ? [pathname, quickDone, drDone, quickTitle, drTitle] : [])]);

  const publish = useCallback((scope: string, page: HistoryPage) => {
    current.current = { ...current.current, [scope]: page };
    setPages(current.current);
  }, []);

  const read = useCallback((scope: string, more: boolean) => {
    const old = current.current[scope] ?? EMPTY_HISTORY_PAGE;
    if (more && (old.loading || old.loadingMore || !old.hasMore || old.key !== key)) return;
    requests.current.get(scope)?.abort();
    const controller = new AbortController();
    requests.current.set(scope, controller);
    const previous = old.key === key ? old : EMPTY_HISTORY_PAGE;
    publish(scope, { ...previous, key, loading: !more, loadingMore: more });
    const last = more ? previous.rows.at(-1) : undefined;
    api.listQueries({
      limit: PAGE + 1,
      ...(scope ? { groupId: scope } : {}),
      ...(search ? { search } : {}),
      ...(kind != null ? { kind } : {}),
      ...(preview ? { preview: true } : {}),
      ...(last != null ? { beforeId: last.id, beforeCreatedAt: last.createdAt ?? "" } : {}),
    }, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        const fetched = result.slice(0, PAGE);
        const retained = more ? previous.rows : result.length > PAGE ? previous.rows : [];
        const primary = more ? retained : fetched;
        const secondary = more ? fetched : retained;
        const ids = new Set(primary.map((row) => row.id));
        const rows = [...primary, ...secondary.filter((row) => !ids.has(row.id))];
        // Retain the full overlap on a first-page refresh, including its former last row.
        publish(scope, { key, rows, loading: false, loadingMore: false, error: null,
          hasMore: !more && rows.length > PAGE ? previous.hasMore : result.length > PAGE });
      })
      .catch((err: unknown) => {
        if (!isAbortLike(err) && !controller.signal.aborted) {
          publish(scope, { ...previous, key, loading: false, loadingMore: false, error: readError(err) });
        }
      })
      .finally(() => {
        if (requests.current.get(scope) === controller) requests.current.delete(scope);
      });
  }, [key, search, preview, kind, publish]);

  useEffect(() => {
    const refreshing = lastRefresh.current !== refresh;
    lastRefresh.current = refresh;
    for (const [scope, controller] of requests.current) {
      if (refreshing || !scopes.includes(scope)) {
        controller.abort();
        requests.current.delete(scope);
      }
    }
    const kept = Object.fromEntries(Object.entries(current.current).filter(([scope]) => scopes.includes(scope)));
    current.current = kept;
    setPages(kept);
    for (const scope of scopes) {
      if (refreshing || current.current[scope] == null) read(scope, false);
    }
  }, [refresh, scopes, read]);

  useEffect(() => () => {
    for (const controller of requests.current.values()) controller.abort();
    requests.current.clear();
    current.current = {};
    lastRefresh.current = "";
  }, []);

  const running = Object.values(pages).some((page) => page.rows.some((row) => row.isRunning));
  useEffect(() => {
    if (!live || !running) return;
    const timer = window.setTimeout(() => setPoll((value) => value + 1), 15_000);
    return () => window.clearTimeout(timer);
  }, [live, running, poll]);

  const loadMore = useCallback((scope: string) => read(scope, true), [read]);
  const visible = useMemo(() => Object.fromEntries(Object.entries(pages)
    .filter(([scope, page]) => scopes.includes(scope) && page.key === key)), [pages, scopes, key]);
  return { pages: visible, loadMore };
}
