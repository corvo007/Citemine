import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  BookOpen,
  FlaskConical,
  Languages,
  Menu,
  Monitor,
  Moon,
  PanelLeft,
  PanelLeftClose,
  Search,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { api } from "@/Lib/Api/Client";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { useDemoMode } from "@/Lib/Demo";
import { setLanguage } from "@/Lib/I18n";
import { useTheme, type ThemePreference } from "@/Lib/Theme";
import { useDrStore } from "@/Stores/DrStore";
import { libraryNameMap } from "@/Lib/Libraries";
import { parseServerTime } from "@/Lib/Time";
import { useLibraryStore } from "@/Stores/LibraryStore";
import { useQueryStore } from "@/Stores/QueryStore";
import { useSettingsStore } from "@/Stores/SettingsStore";
import type { RecentQuery } from "@/Lib/Api/Types";
import { LogoMark, Wordmark } from "@/Components/Brand";
import { IconButton, cn } from "@/Components/Ui";
import { FindProvider } from "@/Features/Find/FindProvider";
import { ErrorBoundary } from "@/Components/ErrorBoundary";

export interface DrawerState {
  open: boolean;
  title: string;
  content: ReactNode;
}

const CLOSED_DRAWER: DrawerState = { open: false, title: "", content: null };

/** Fired by the global ⌘K shortcut; the search page focuses its composer when it hears it. */
export const FOCUS_SEARCH_EVENT = "citemine:focus-search";

/** Runs per page of the recent list; one more is asked for to tell whether older ones exist. */
const RECENT_PAGE = 50;

export function Layout() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const [drawer, setDrawer] = useState<DrawerState>(CLOSED_DRAWER);
  // The newest page, read again on every refresh, and the older pages loaded below it on request.
  const [recentQueries, setRecentQueries] = useState<RecentQuery[]>([]);
  const [olderQueries, setOlderQueries] = useState<RecentQuery[]>([]);
  const [newestHasMore, setNewestHasMore] = useState(false);
  const [olderHasMore, setOlderHasMore] = useState<boolean | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [recentError, setRecentError] = useState<UiMessage | null>(null);
  // Bumped by the error banner's "Retry" and by the list's own re-reads.
  const [retries, setRetries] = useState(0);
  const [online, setOnline] = useState(() => navigator.onLine);
  const { i18n, t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const demo = useDemoMode();
  const { settings, load: loadSettings } = useSettingsStore();
  const { libraries, error: libraryError, load } = useLibraryStore();
  // Libraries are tags shown on rows and recent queries; nothing in the shell is scoped to one.
  const libraryNames = useMemo(() => libraryNameMap(libraries), [libraries]);
  // A run finishing (done, cancelled or failed) flips these; the recent list re-reads so the
  // "running" marker clears without a route change. A new run's title arrives the same way.
  const quickSearchDone = useQueryStore((state) => state.done);
  const deepResearchDone = useDrStore((state) => state.done);
  const quickSearchTitle = useQueryStore((state) => state.title);
  const deepResearchTitle = useDrStore((state) => state.title);

  useEffect(() => {
    void load();
    void loadSettings();
  }, [load, loadSettings]);

  useEffect(() => {
    // A DR title also renames its collection; refresh the names used by tags and selectors.
    if (deepResearchTitle != null) void load();
  }, [deepResearchTitle, load]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  // Close the off-canvas mobile sidebar whenever the route changes.
  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let cancelled = false;
    async function loadRecent() {
      try {
        const queries = await api.listQueries({ limit: RECENT_PAGE + 1 });
        if (!cancelled) {
          setRecentQueries(queries.slice(0, RECENT_PAGE));
          setNewestHasMore(queries.length > RECENT_PAGE);
          setRecentError(null);
          // The backend answers again, so a library list that failed while it was away loads now.
          if (useLibraryStore.getState().error != null) void load();
        }
      } catch (error) {
        if (!cancelled) setRecentError(readError(error));
      }
    }
    void loadRecent();
    return () => {
      cancelled = true;
    };
  }, [location.pathname, quickSearchDone, deepResearchDone, quickSearchTitle, deepResearchTitle, retries, load]);

  // The list is read again on its own while it may be stale: while the backend does not answer
  // (backing off to 30 s), and while it shows a run as running, which can end, or lose its backend
  // to a restart, with no page here to say so. The banner and the marks clear without a click.
  const failing = recentError != null || libraryError != null;
  const shownQueries = useMemo(() => {
    const newest = new Set(recentQueries.map((query) => query.id));
    return [...recentQueries, ...olderQueries.filter((query) => !newest.has(query.id))];
  }, [olderQueries, recentQueries]);
  const anyRunning = shownQueries.some((query) => query.isRunning);
  const failedAttempts = useRef(0);
  useEffect(() => {
    if (!failing) failedAttempts.current = 0;
    if (!failing && !anyRunning) return;
    const delay = failing ? Math.min(2000 * 2 ** failedAttempts.current++, 30_000) : 15_000;
    const timer = window.setTimeout(() => setRetries((count) => count + 1), delay);
    return () => window.clearTimeout(timer);
  }, [anyRunning, failing, retries]);

  // The next page after the runs shown; runs started since then shift it, so a run seen twice is shown once.
  const loadOlder = useCallback(() => {
    setLoadingOlder(true);
    api
      .listQueries({ limit: RECENT_PAGE + 1, offset: shownQueries.length })
      .then((page) => {
        setOlderQueries((older) => {
          const known = new Set(older.map((query) => query.id));
          return [...older, ...page.slice(0, RECENT_PAGE).filter((query) => !known.has(query.id))];
        });
        setOlderHasMore(page.length > RECENT_PAGE);
      })
      .catch((error: unknown) => setRecentError(readError(error)))
      .finally(() => setLoadingOlder(false));
  }, [shownQueries.length]);

  const closeDrawer = useCallback(() => setDrawer(CLOSED_DRAWER), []);

  // Global keys: Esc closes the drawer; ⌘K / Ctrl+K jumps to the search composer.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape" && drawer.open) {
        closeDrawer();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (location.pathname !== "/search") navigate("/search");
        window.setTimeout(() => window.dispatchEvent(new Event(FOCUS_SEARCH_EVENT)), 0);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [closeDrawer, drawer.open, location.pathname, navigate]);

  const banner = readBanner({
    online,
    demo,
    reindex: settings?.reindexRequired === true,
    libraryError,
    recentError,
    t,
  });

  return (
    <div className="flex h-full bg-paper text-ink">
      {/* The first Tab stop: keyboard users reach the page without going through the sidebar's recent queries. */}
      <button
        type="button"
        onClick={() => mainRef.current?.focus()}
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-accent-ink focus:shadow-float"
      >
        {t("shell.skipToContent")}
      </button>
      {mobileNavOpen && (
        <button
          type="button"
          aria-label={t("shell.closeNav")}
          className="scrim fixed inset-0 z-30 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-line bg-paper transition-transform duration-200 lg:static lg:z-auto lg:translate-x-0 lg:transition-[width]",
          mobileNavOpen ? "translate-x-0" : "-translate-x-full",
          collapsed ? "lg:w-14" : "lg:w-64",
        )}
      >
        <div className={cn("flex h-14 items-center gap-2 px-3", collapsed ? "justify-center" : "")}>
          {!collapsed && (
            <NavLink to="/search" className="flex min-w-0 items-center gap-2 rounded-md px-1 py-1 hover:bg-surface-2">
              <LogoMark size={24} />
              <Wordmark className="text-[15px]" />
            </NavLink>
          )}
          <div className="ml-auto flex items-center">
            {/* A wrapper hides it below lg: on the IconButton, "hidden" loses to its own inline-flex. */}
            <span className="hidden lg:contents">
              <IconButton
                label={collapsed ? t("shell.expandSidebar") : t("shell.collapseSidebar")}
                icon={collapsed ? PanelLeft : PanelLeftClose}
                onClick={() => setCollapsed((value) => !value)}
              />
            </span>
            <IconButton
              label={t("shell.closeNav")}
              icon={X}
              onClick={() => setMobileNavOpen(false)}
              className="lg:hidden"
            />
          </div>
        </div>

        <nav className="flex flex-col gap-0.5 px-2 py-1">
          <ShellLink collapsed={collapsed} to="/search" icon={Search} label={t("nav.search")} />
          <ShellLink collapsed={collapsed} to="/dr" icon={FlaskConical} label={t("nav.deepResearch")} />
          <ShellLink collapsed={collapsed} to="/papers" icon={BookOpen} label={t("nav.papers")} />
        </nav>

        {!collapsed && (
          <div className="flex min-h-0 flex-1 flex-col px-2 pt-3">
            <div className="flex items-center justify-between px-2 pb-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t("nav.recent")}</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {shownQueries.length === 0 && <div className="px-2 py-2 text-xs text-faint">{t("shell.noQueries")}</div>}
              {shownQueries.map((query) => {
                const isDr = query.searchMode === "deep_research";
                // A run goes by its title; hovering shows the whole of it, and only the run's own
                // question bar opens onto the question.
                const name = query.title ?? query.question;
                const scope =
                  query.libraryScope === "all" || query.libraryId == null
                    ? t("shell.scopeAll")
                    : (libraryNames.get(query.libraryId) ?? query.libraryId);
                return (
                  <NavLink
                    key={query.id}
                    to={isDr ? `/dr/${query.id}` : `/search/${query.id}`}
                    title={name}
                    className={({ isActive }) =>
                      cn(
                        "group flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px]",
                        isActive ? "bg-surface-2 text-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
                      )
                    }
                  >
                    <span className="relative shrink-0 text-muted">
                      {isDr ? <FlaskConical size={13} /> : <Search size={13} />}
                      {query.isRunning && (
                        <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-accent animate-pulse-dot" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    <span
                      className="hidden max-w-[4.5rem] shrink-0 truncate rounded bg-surface-2 px-1 text-[10px] leading-4 text-faint group-hover:text-muted sm:inline"
                      title={scope}
                    >
                      {scope}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 text-[11px]",
                        query.isRunning ? "font-medium text-accent-ink" : "text-faint",
                      )}
                    >
                      {query.isRunning ? t("shell.running") : formatRecentTime(query.createdAt)}
                    </span>
                  </NavLink>
                );
              })}
              {(olderHasMore ?? newestHasMore) && (
                <button
                  type="button"
                  onClick={loadOlder}
                  disabled={loadingOlder}
                  className="w-full rounded-md px-2 py-1.5 text-left text-xs text-muted hover:bg-surface-2 hover:text-ink disabled:cursor-wait disabled:opacity-60"
                >
                  {t(loadingOlder ? "common.loading" : "shell.loadOlder")}
                </button>
              )}
            </div>
          </div>
        )}

        <div
          className={cn("mt-auto border-t border-line px-2 py-2", collapsed ? "flex flex-col items-center gap-1" : "")}
        >
          <div className={cn("flex items-center gap-1", collapsed ? "flex-col" : "")}>
            <ThemeToggle collapsed={collapsed} />
            <button
              type="button"
              onClick={() => setLanguage(i18n.language === "zh" ? "en" : "zh")}
              title={t("shell.switchLanguage")}
              className={cn(
                "flex items-center gap-2 rounded-md text-sm text-ink-2 hover:bg-surface-2 hover:text-ink",
                collapsed ? "h-8 w-8 justify-center" : "h-8 flex-1 px-2.5",
              )}
            >
              <Languages size={15} />
              {!collapsed && <span>{i18n.language === "zh" ? "English" : "中文"}</span>}
            </button>
          </div>
          <ShellLink collapsed={collapsed} to="/settings" icon={Settings} label={t("nav.settings")} />
        </div>
      </aside>

      <main
        ref={mainRef}
        tabIndex={-1}
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-surface outline-none lg:my-2 lg:mr-2 lg:rounded-lg lg:border lg:border-line lg:shadow-card"
      >
        <div className="flex items-center gap-2 border-b border-line px-3 py-2 lg:hidden">
          <IconButton label={t("shell.openNav")} icon={Menu} onClick={() => setMobileNavOpen(true)} />
          <LogoMark size={20} />
          <span className="min-w-0 truncate text-sm font-medium text-ink">CiteMine</span>
        </div>
        {banner != null && (
          <div className={cn("flex items-center gap-2 border-b px-4 py-1.5 text-sm", banner.className)}>
            <span className="font-medium">{banner.title}</span>
            <span className="min-w-0 truncate">{banner.detail}</span>
            {(libraryError != null || recentError != null) && (
              <button
                type="button"
                onClick={() => setRetries((count) => count + 1)}
                className="ml-auto shrink-0 rounded px-2 py-0.5 text-xs font-medium underline-offset-2 hover:underline"
              >
                {t("common.retry")}
              </button>
            )}
          </div>
        )}
        <FindProvider>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <ErrorBoundary resetKey={location.pathname} className="m-6 max-w-2xl">
              <Outlet context={{ setDrawer }} />
            </ErrorBoundary>
          </div>
        </FindProvider>
        {drawer.open && (
          <>
            <button
              type="button"
              aria-label={t("shell.closeDrawer")}
              className="scrim absolute inset-0 z-10 [--scrim:0.2]"
              onClick={closeDrawer}
            />
            <section className="absolute bottom-0 right-0 top-0 z-20 flex w-full min-w-0 flex-col border-l border-line bg-surface shadow-float animate-rise sm:w-[80%] sm:min-w-[420px] lg:w-[50%] lg:max-w-[760px]">
              <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-3">
                <h3 className="min-w-0 flex-1 break-words text-sm font-semibold leading-relaxed text-ink">{drawer.title}</h3>
                <IconButton label={t("common.close")} icon={X} onClick={closeDrawer} className="shrink-0" />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-5 text-sm text-ink-2">
                <ErrorBoundary resetKey={drawer.content}>{drawer.content}</ErrorBoundary>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

const THEME_ORDER: ThemePreference[] = ["system", "light", "dark"];

function ThemeToggle({ collapsed }: { collapsed: boolean }) {
  const { t } = useTranslation();
  const { preference, setPreference } = useTheme();
  const Icon = preference === "dark" ? Moon : preference === "light" ? Sun : Monitor;
  const label =
    preference === "dark"
      ? t("shell.themeDark")
      : preference === "light"
        ? t("shell.themeLight")
        : t("shell.themeSystem");
  const next = THEME_ORDER[(THEME_ORDER.indexOf(preference) + 1) % THEME_ORDER.length] ?? "system";
  return (
    <button
      type="button"
      onClick={() => setPreference(next)}
      title={`${t("shell.theme")}: ${label}`}
      className={cn(
        "flex items-center gap-2 rounded-md text-sm text-ink-2 hover:bg-surface-2 hover:text-ink",
        collapsed ? "h-8 w-8 justify-center" : "h-8 flex-1 px-2.5",
      )}
    >
      <Icon size={15} />
      {!collapsed && <span className="truncate">{label}</span>}
    </button>
  );
}

function ShellLink({
  collapsed,
  to,
  icon: Icon,
  label,
}: {
  collapsed: boolean;
  to: string;
  icon: typeof Search;
  label: string;
}) {
  return (
    <NavLink
      to={to}
      title={collapsed ? label : undefined}
      className={({ isActive }) =>
        cn(
          "relative flex h-8 items-center gap-2.5 rounded-md text-sm transition-colors",
          isActive ? "bg-accent-soft font-medium text-accent-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
          collapsed ? "justify-center px-0" : "px-2.5",
        )
      }
    >
      <Icon size={16} />
      {!collapsed && <span>{label}</span>}
    </NavLink>
  );
}

function readBanner({
  online,
  demo,
  reindex,
  libraryError,
  recentError,
  t,
}: {
  online: boolean;
  demo: boolean;
  reindex: boolean;
  libraryError: UiMessage | null;
  recentError: UiMessage | null;
  t: (key: string) => string;
}) {
  if (!online) {
    return {
      title: t("shell.offlineTitle"),
      detail: t("shell.offline"),
      className: "border-line bg-surface-2 text-ink-2",
    };
  }
  if (libraryError != null || recentError != null) {
    return {
      title: t("shell.apiTitle"),
      detail: messageText(libraryError ?? recentError ?? ""),
      className: "border-danger/20 bg-danger-soft text-danger",
    };
  }
  // Demo pages show demo data, so the notice that says so comes before one about the real index.
  if (demo) {
    return {
      title: t("shell.demoMode"),
      detail: t("shell.demoDetail"),
      className: "border-accent/20 bg-accent-soft text-accent-ink",
    };
  }
  if (reindex) {
    return {
      title: t("shell.reindexTitle"),
      detail: t("shell.reindex"),
      className: "border-warn/20 bg-warn-soft text-warn",
    };
  }
  return null;
}

function formatRecentTime(value: string | null): string {
  if (value == null) return "";
  const time = parseServerTime(value);
  if (!Number.isFinite(time)) return "";
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
