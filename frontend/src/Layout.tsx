import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  BookOpen,
  Check,
  ChevronsUpDown,
  FlaskConical,
  Languages,
  Library,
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
import { api } from "@/lib/api/client";
import { useDemoMode } from "@/lib/demo";
import { setLanguage } from "@/lib/i18n";
import { useTheme, type ThemePreference } from "@/lib/theme";
import { useDrStore } from "@/stores/drStore";
import { useLibraryStore } from "@/stores/libraryStore";
import { useQueryStore } from "@/stores/queryStore";
import { useSettingsStore } from "@/stores/settingsStore";
import type { RecentQuery } from "@/types/api";
import { LogoMark, Wordmark } from "@/components/Brand";
import { IconButton, cn } from "@/components/ui";

export interface DrawerState {
  open: boolean;
  title: string;
  content: ReactNode;
}

const CLOSED_DRAWER: DrawerState = { open: false, title: "", content: null };

/** Fired by the global ⌘K shortcut; the search page focuses its composer when it hears it. */
export const FOCUS_SEARCH_EVENT = "citemine:focus-search";

export function Layout() {
  const [collapsed, setCollapsed] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryFilter, setLibraryFilter] = useState("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [drawer, setDrawer] = useState<DrawerState>(CLOSED_DRAWER);
  const [recentQueries, setRecentQueries] = useState<RecentQuery[]>([]);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [online, setOnline] = useState(() => navigator.onLine);
  const { i18n, t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const demo = useDemoMode();
  const { settings, load: loadSettings } = useSettingsStore();
  const {
    currentLibraryId,
    libraries,
    loading: libraryLoading,
    error: libraryError,
    load,
    switchTo,
  } = useLibraryStore();
  // A run finishing (done, cancelled or failed) flips these; the recent list re-reads so the
  // "running" marker clears without a route change.
  const quickSearchDone = useQueryStore((state) => state.done);
  const deepResearchDone = useDrStore((state) => state.done);

  useEffect(() => {
    void load();
    void loadSettings();
  }, [load, loadSettings]);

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
    setLibraryOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!libraryOpen) setLibraryFilter("");
  }, [libraryOpen]);

  useEffect(() => {
    let cancelled = false;
    if (currentLibraryId == null) {
      setRecentQueries([]);
      setRecentError(null);
      return () => {
        cancelled = true;
      };
    }
    const libraryId = currentLibraryId;
    async function loadRecent() {
      try {
        const queries = await api.listQueries(libraryId);
        if (!cancelled) {
          setRecentQueries(queries);
          setRecentError(null);
        }
      } catch (error) {
        if (!cancelled) setRecentError(error instanceof Error ? error.message : String(error));
      }
    }
    void loadRecent();
    return () => {
      cancelled = true;
    };
  }, [currentLibraryId, location.pathname, quickSearchDone, deepResearchDone]);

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

  const currentLibrary = useMemo(
    () => libraries.find((libraryItem) => libraryItem.id === currentLibraryId) ?? libraries[0],
    [currentLibraryId, libraries],
  );
  const visibleLibraries = useMemo(() => {
    const needle = libraryFilter.trim().toLowerCase();
    return needle.length === 0
      ? libraries
      : libraries.filter((item) => item.displayName.toLowerCase().includes(needle));
  }, [libraries, libraryFilter]);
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
      {mobileNavOpen && (
        <button
          type="button"
          aria-label={t("shell.closeNav")}
          className="fixed inset-0 z-30 bg-black/30 lg:hidden"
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
            <IconButton
              label={collapsed ? t("shell.expandSidebar") : t("shell.collapseSidebar")}
              icon={collapsed ? PanelLeft : PanelLeftClose}
              onClick={() => setCollapsed((value) => !value)}
              className="hidden lg:inline-flex"
            />
            <IconButton
              label={t("shell.closeNav")}
              icon={X}
              onClick={() => setMobileNavOpen(false)}
              className="lg:hidden"
            />
          </div>
        </div>

        {!collapsed && (
          <div className="relative px-3 pb-2">
            <button
              type="button"
              onClick={() => setLibraryOpen((open) => !open)}
              aria-expanded={libraryOpen}
              className="flex w-full items-center gap-2 rounded-md border border-line bg-surface px-2.5 py-2 text-left text-sm shadow-card hover:border-line-strong"
            >
              <Library size={15} className="shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">
                  {currentLibrary?.displayName ?? t("shell.currentLibrary")}
                </span>
                {currentLibrary != null && (
                  <span className="block text-[11px] text-muted">
                    {t("shell.papersCount", { count: currentLibrary.paperCount })}
                  </span>
                )}
              </span>
              <ChevronsUpDown size={14} className="shrink-0 text-faint" />
            </button>
            {libraryOpen && (
              <div className="absolute left-3 right-3 top-full z-30 mt-1 flex max-h-96 flex-col rounded-md border border-line bg-surface p-1 shadow-float">
                <div className="flex items-center justify-between px-2 py-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    {t("shell.libraries")}
                  </span>
                  <span className="font-mono text-[11px] text-faint">{libraries.length}</span>
                </div>
                {libraries.length > 6 && (
                  <input
                    autoFocus
                    value={libraryFilter}
                    onChange={(event) => setLibraryFilter(event.target.value)}
                    placeholder={t("shell.filterLibraries")}
                    aria-label={t("shell.filterLibraries")}
                    className="mx-1 mb-1 h-8 rounded-md border border-line bg-paper px-2 text-sm text-ink outline-none placeholder:text-faint focus:border-accent"
                  />
                )}
                <div className="min-h-0 flex-1 overflow-y-auto">
                  {visibleLibraries.map((libraryItem) => {
                    const active = libraryItem.id === currentLibraryId;
                    return (
                      <button
                        type="button"
                        key={libraryItem.id}
                        onClick={() => {
                          setLibraryOpen(false);
                          if (!active) void switchTo(libraryItem.id);
                        }}
                        className={cn(
                          "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm",
                          active ? "bg-accent-soft text-accent-ink" : "text-ink-2 hover:bg-surface-2",
                        )}
                      >
                        <span className="min-w-0 flex-1 truncate">{libraryItem.displayName}</span>
                        <span className="font-mono text-[11px] text-muted">{libraryItem.paperCount}</span>
                        {active && <Check size={13} className="shrink-0" />}
                      </button>
                    );
                  })}
                  {visibleLibraries.length === 0 && (
                    <div className="px-2 py-2 text-xs text-faint">{t("shell.noLibraryMatch")}</div>
                  )}
                  {libraryLoading && <div className="px-2 py-1.5 text-xs text-muted">{t("shell.loadingShort")}</div>}
                </div>
              </div>
            )}
          </div>
        )}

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
              {recentQueries.length === 0 && <div className="px-2 py-2 text-xs text-faint">{t("shell.noQueries")}</div>}
              {recentQueries.map((query) => {
                const isDr = query.searchMode === "deep_research";
                return (
                  <NavLink
                    key={query.id}
                    to={isDr ? `/dr/${query.id}` : `/search/${query.id}`}
                    title={query.question}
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
                    <span className="min-w-0 flex-1 truncate">{query.question}</span>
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

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-surface lg:my-2 lg:mr-2 lg:rounded-lg lg:border lg:border-line lg:shadow-card">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2 lg:hidden">
          <IconButton label={t("shell.openNav")} icon={Menu} onClick={() => setMobileNavOpen(true)} />
          <LogoMark size={20} />
          <span className="min-w-0 truncate text-sm font-medium text-ink">
            {currentLibrary?.displayName ?? "CiteMine"}
          </span>
        </div>
        {banner != null && (
          <div className={cn("flex items-center gap-2 border-b px-4 py-1.5 text-sm", banner.className)}>
            <span className="font-medium">{banner.title}</span>
            <span className="min-w-0 truncate">{banner.detail}</span>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Outlet context={{ setDrawer }} />
        </div>
        {drawer.open && (
          <>
            <button
              type="button"
              aria-label={t("shell.closeDrawer")}
              className="absolute inset-0 z-10 bg-black/20"
              onClick={closeDrawer}
            />
            <section className="absolute bottom-0 right-0 top-0 z-20 flex w-full min-w-0 flex-col border-l border-line bg-surface shadow-float animate-rise sm:w-[80%] sm:min-w-[420px] lg:w-[50%] lg:max-w-[760px]">
              <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
                <h3 className="min-w-0 truncate text-sm font-semibold text-ink">{drawer.title}</h3>
                <IconButton label={t("common.close")} icon={X} onClick={closeDrawer} />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-5 text-sm text-ink-2">{drawer.content}</div>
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
  libraryError: string | null;
  recentError: string | null;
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
      detail: libraryError ?? recentError ?? "",
      className: "border-danger/20 bg-danger-soft text-danger",
    };
  }
  if (reindex) {
    return {
      title: t("shell.reindexTitle"),
      detail: t("shell.reindex"),
      className: "border-warn/20 bg-warn-soft text-warn",
    };
  }
  if (demo) {
    return {
      title: t("shell.demoMode"),
      detail: t("shell.demoDetail"),
      className: "border-accent/20 bg-accent-soft text-accent-ink",
    };
  }
  return null;
}

function formatRecentTime(value: string | null): string {
  if (value == null) return "";
  // createdAt is SQLite's "YYYY-MM-DD HH:MM:SS" (UTC, no T/Z); completedAt is full ISO with Z.
  // Normalize to a spec-compliant ISO string so parsing is not engine-dependent.
  const iso = value.includes("T") ? value : value.replace(" ", "T");
  const time = new Date(iso.endsWith("Z") ? iso : `${iso}Z`).getTime();
  if (!Number.isFinite(time)) return "";
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
