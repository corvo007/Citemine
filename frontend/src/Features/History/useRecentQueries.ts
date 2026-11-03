import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { api } from "@/Lib/Api/Client";
import type { RecentQuery } from "@/Lib/Api/Types";
import { isAbortLike, readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import { useQueryStore } from "@/Stores/QueryStore";
import { useDrStore } from "@/Stores/DrStore";

const PAGE = 50;
type HistoryPage = { key: string; rows: RecentQuery[]; hasMore: boolean };

export function useRecentQueries(retry: number, search: string, groupId: string, version: number) {
  const { pathname } = useLocation();
  const quickDone = useQueryStore((state) => state.done);
  const drDone = useDrStore((state) => state.done);
  const quickTitle = useQueryStore((state) => state.title);
  const drTitle = useDrStore((state) => state.title);
  const [page, setPage] = useState<HistoryPage>({ key: "", rows: [], hasMore: false });
  const [error, setError] = useState<UiMessage | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [poll, setPoll] = useState(0);
  const generation = useRef(0);
  const moreRequest = useRef<AbortController | null>(null);
  const key = JSON.stringify([search, groupId, version]);
  const filters = useMemo(() => ({ ...(search ? { search } : {}), ...(groupId ? { groupId } : {}) }), [search, groupId]);

  useEffect(() => {
    const controller = new AbortController();
    generation.current++;
    moreRequest.current?.abort();
    setLoadingMore(false);
    setLoading(true);
    api.listQueries({ limit: PAGE + 1, ...filters }, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        const newest = result.slice(0, PAGE);
        setPage((old) => {
          const ids = new Set(newest.map((row) => row.id));
          const older = old.key === key ? old.rows.slice(PAGE).filter((row) => !ids.has(row.id)) : [];
          return { key, rows: [...newest, ...older], hasMore: older.length ? old.hasMore : result.length > PAGE };
        });
        setError(null);
      })
      .catch((err: unknown) => { if (!isAbortLike(err) && !controller.signal.aborted) setError(readError(err)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); moreRequest.current?.abort(); };
  }, [pathname, quickDone, drDone, quickTitle, drTitle, retry, poll, key, filters]);

  const rows = page.key === key ? page.rows : [];
  const running = rows.some((row) => row.isRunning);
  useEffect(() => {
    if (!running || error != null) return;
    const timer = window.setTimeout(() => setPoll((n) => n + 1), 15_000);
    return () => window.clearTimeout(timer);
  }, [error, running, poll]);

  const loadMore = useCallback(() => {
    if (loading || loadingMore || !page.hasMore || page.key !== key) return;
    const controller = new AbortController();
    moreRequest.current?.abort();
    moreRequest.current = controller;
    const current = generation.current;
    setLoadingMore(true);
    api.listQueries({ limit: PAGE + 1, offset: page.rows.length, ...filters }, controller.signal)
      .then((result) => {
        if (controller.signal.aborted || current !== generation.current) return;
        setPage((old) => {
          const known = new Set(old.rows.map((row) => row.id));
          return { key, rows: [...old.rows, ...result.slice(0, PAGE).filter((row) => !known.has(row.id))],
            hasMore: result.length > PAGE };
        });
        setError(null);
      })
      .catch((err: unknown) => { if (!isAbortLike(err) && !controller.signal.aborted) setError(readError(err)); })
      .finally(() => { if (!controller.signal.aborted) setLoadingMore(false); });
  }, [loading, loadingMore, page, key, filters]);

  return { rows, error, loading, loadingMore, hasMore: page.key === key && page.hasMore, loadMore };
}
