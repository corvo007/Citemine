import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import { FlaskConical, Search, X } from "lucide-react";
import { IconButton, cn } from "@/Components/Ui";
import { messageText } from "@/Lib/I18n/Message";
import { parseServerTime } from "@/Lib/Time";
import type { RecentQuery } from "@/Lib/Api/Types";
import { EMPTY_HISTORY_PAGE, useHistoryPages } from "./useHistoryPages";

const SCOPES = [""];
const resultKey = (_index: number, query: RecentQuery) => query.id;

/** Text nodes only: matching source text can never inject HTML. */
function Match({ text, search }: { text: string; search: string }) {
  if (!search) return text;
  const lower = text.toLocaleLowerCase();
  const needle = search.toLocaleLowerCase();
  const parts = [];
  let start = 0;
  let match = lower.indexOf(needle);
  while (match >= 0) {
    parts.push(text.slice(start, match), <strong key={match} className="font-semibold text-ink">{text.slice(match, match + search.length)}</strong>);
    start = match + search.length;
    match = lower.indexOf(needle, start);
  }
  parts.push(text.slice(start));
  return parts;
}

export function HistorySearch({ onClose, trigger }: {
  onClose: () => void; trigger: RefObject<HTMLButtonElement | null>;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<VirtuosoHandle>(null);
  const composing = useRef(false);
  const [isComposing, setIsComposing] = useState(false);
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [retry, setRetry] = useState(0);
  const [active, setActive] = useState<string | null>(null);
  const { pages, loadMore } = useHistoryPages(SCOPES, search, retry, 0, { preview: true, live: false });
  const page = pages[""] ?? EMPTY_HISTORY_PAGE;
  const pending = isComposing || text.trim() !== search;
  const date = useMemo(() => new Intl.DateTimeFormat(i18n.language, { month: "short", day: "numeric" }), [i18n.language]);
  useEffect(() => {
    if (isComposing) return;
    const timer = window.setTimeout(() => setSearch(text.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [text, isComposing]);
  useEffect(() => {
    setActive((id) => page.rows.some((row) => row.id === id) ? id : page.rows[0]?.id ?? null);
  }, [page.rows]);
  const open = (query: RecentQuery) => {
    navigate(query.searchMode === "deep_research" ? `/dr/${query.id}` : `/search/${query.id}`);
    onClose();
  };
  const row = (_index: number, query: RecentQuery) => {
    const time = query.createdAt == null ? NaN : parseServerTime(query.createdAt);
    return <button id={listId + "-" + query.id} type="button" role="option" aria-selected={active === query.id}
      onClick={() => open(query)} onMouseEnter={() => setActive(query.id)}
      className={cn("flex h-[76px] w-full items-center gap-3 rounded-md px-3 text-left outline-none hover:bg-surface-2 focus-visible:bg-surface-2",
        active === query.id && "bg-surface-2")}>
      {query.searchMode === "deep_research" ? <FlaskConical size={16} className="shrink-0 text-muted" /> : <Search size={16} className="shrink-0 text-muted" />}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-ink"><Match text={query.title ?? query.question} search={search} /></span>
        <span className="mt-1 block truncate text-xs text-muted"><Match text={query.preview ?? query.question} search={search} /></span>
      </span>
      <span className="shrink-0 text-[11px] text-muted">{Number.isFinite(time) ? date.format(time) : ""}</span>
    </button>;
  };
  return <Dialog.Root open onOpenChange={(next) => { if (!next) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="scrim fixed inset-0 z-40" />
      <Dialog.Content aria-describedby={undefined}
        onOpenAutoFocus={(event) => { event.preventDefault(); input.current?.focus(); }}
        onCloseAutoFocus={(event) => { event.preventDefault(); trigger.current?.focus(); }}
        onEscapeKeyDown={(event) => { if (composing.current || event.isComposing) event.preventDefault(); }}
        className="fixed left-1/2 top-[16vh] z-50 w-[min(46rem,calc(100vw-2rem))] -translate-x-1/2 rounded-lg border border-line bg-surface p-3 font-sans text-ink shadow-float outline-none">
        <Dialog.Title className="sr-only">{t("history.search")}</Dialog.Title>
        <div className="flex h-12 items-center gap-2 px-2">
          <Search size={18} className="shrink-0 text-muted" />
          <input ref={input} role="combobox" aria-label={t("history.search")} aria-expanded="true"
            aria-controls={listId} aria-activedescendant={active == null || pending ? undefined : listId + "-" + active}
            maxLength={500} placeholder={t("history.searchPlaceholder")} value={text}
            onChange={(event) => setText(event.target.value)}
            onCompositionStart={() => { composing.current = true; setIsComposing(true); }}
            onCompositionEnd={() => { composing.current = false; setIsComposing(false); }}
            onKeyDown={(event) => {
              if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || pending) return;
              const index = page.rows.findIndex((query) => query.id === active);
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const next = Math.max(0, Math.min(page.rows.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
                setActive(page.rows[next]?.id ?? null);
                list.current?.scrollIntoView({ index: next });
              }
              if (event.key === "Enter" && page.rows[index] != null) { event.preventDefault(); open(page.rows[index]); }
            }}
            className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint" />
          {text && <button type="button" onClick={() => { setText(""); setSearch(""); input.current?.focus(); }}
            className="shrink-0 px-2 text-xs text-accent-ink hover:underline">{t("history.clearSearch")}</button>}
          <Dialog.Close asChild><IconButton label={t("common.close")} icon={X} /></Dialog.Close>
        </div>
        <div className="px-3 pb-2 pt-3 text-xs text-muted">{t(search ? "history.searchResults" : "history.searchRecent")}</div>
        <div aria-live="polite">
          {(pending || (page.loading && page.rows.length === 0)) ? <div role="status" className="space-y-4 p-4">
            {Array.from({ length: 4 }, (_, index) => <div key={index} className="h-10 animate-pulse rounded-md bg-surface-2" />)}
            <span className="sr-only">{t("common.loading")}</span>
          </div> : page.error != null ? <div role="alert" className="p-4 text-sm text-danger">
            {messageText(page.error)} <button type="button" onClick={() => setRetry((value) => value + 1)} className="ml-2 underline">{t("history.retry")}</button>
          </div> : !pending && page.rows.length === 0 ? <p className="py-16 text-center text-sm text-muted">{t(search ? "history.noResults" : "shell.noQueries")}</p>
          : <Virtuoso ref={list} id={listId} role="listbox" aria-label={t("history.searchResults")}
              data={pending ? [] : page.rows} computeItemKey={resultKey} fixedItemHeight={76}
              increaseViewportBy={152}
              style={{ height: "min(52vh, 420px)" }} itemContent={row}
              endReached={() => { if (!pending && page.hasMore) loadMore(""); }} />}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
