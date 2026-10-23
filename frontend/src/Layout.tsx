import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { setLanguage } from "@/lib/i18n";
import {
  BookOpen,
  ChevronDown,
  FlaskConical,
  Languages,
  Library,
  Menu,
  PanelLeft,
  PanelLeftClose,
  Search,
  Settings,
  X,
} from "lucide-react";
import { api } from "@/lib/api/client";
import { useDemoMode } from "@/lib/demo";
import { useDrStore } from "@/stores/drStore";
import { useLibraryStore } from "@/stores/libraryStore";
import { useQueryStore } from "@/stores/queryStore";
import { useSettingsStore } from "@/stores/settingsStore";
import type { RecentQuery } from "@/types/api";

export interface DrawerState {
  open: boolean;
  title: string;
  content: ReactNode;
}

const CLOSED_DRAWER: DrawerState = { open: false, title: "", content: null };

export function Layout() {
  const [collapsed, setCollapsed] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [drawer, setDrawer] = useState<DrawerState>(CLOSED_DRAWER);
  const [recentQueries, setRecentQueries] = useState<RecentQuery[]>([]);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [online, setOnline] = useState(() => navigator.onLine);
  const { i18n, t } = useTranslation();
  const location = useLocation();
  const demo = useDemoMode();
  const { settings, load: loadSettings } = useSettingsStore();
  const { currentLibraryId, libraries, loading: libraryLoading, error: libraryError, load, switchTo } = useLibraryStore();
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
  }, [location.pathname]);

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

  useEffect(() => {
    if (!drawer.open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDrawer();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [closeDrawer, drawer.open]);

  const currentLibrary = useMemo(
    () => libraries.find((libraryItem) => libraryItem.id === currentLibraryId) ?? libraries[0],
    [currentLibraryId, libraries],
  );
  const banner = readBanner({ online, demo, reindex: settings?.reindexRequired === true, libraryError, recentError, t });

  return (
    <div className="flex h-full bg-white text-slate-900">
      {mobileNavOpen && (
        <button
          type="button"
          aria-label={t("shell.closeNav")}
          className="fixed inset-0 z-30 bg-black/30 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-slate-200 bg-slate-50 transition-transform duration-200 lg:static lg:z-auto lg:translate-x-0 lg:transition-[width] ${
          mobileNavOpen ? "translate-x-0" : "-translate-x-full"
        } ${collapsed ? "lg:w-14" : "lg:w-60"}`}
      >
        <div className={`relative flex items-center gap-2 border-b border-slate-200 px-3 py-2.5 ${collapsed ? "justify-center" : ""}`}>
          {!collapsed && (
            <button
              type="button"
              onClick={() => setLibraryOpen((open) => !open)}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              <Library size={16} className="shrink-0 text-slate-500" />
              <span className="truncate">{currentLibrary?.displayName ?? t("shell.currentLibrary")}</span>
              <ChevronDown size={14} className="ml-auto shrink-0 text-slate-400" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            className="hidden rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 lg:block"
            aria-label={collapsed ? t("shell.expandSidebar") : t("shell.collapseSidebar")}
          >
            {collapsed ? <PanelLeft size={16} /> : <PanelLeftClose size={16} />}
          </button>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 lg:hidden"
            aria-label={t("shell.closeNav")}
          >
            <X size={16} />
          </button>
          {libraryOpen && !collapsed && (
            <div className="absolute left-3 right-3 top-12 z-30 rounded-md border border-slate-200 bg-white p-1 shadow-lg">
              {libraries.map((libraryItem) => (
                <button
                  type="button"
                  key={libraryItem.id}
                  onClick={() => {
                    setLibraryOpen(false);
                    if (libraryItem.id !== currentLibraryId) void switchTo(libraryItem.id);
                  }}
                  className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm ${
                    libraryItem.id === currentLibraryId ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate">{libraryItem.displayName}</span>
                  <span className="text-xs text-slate-400">{libraryItem.paperCount}</span>
                </button>
              ))}
              {libraryLoading && <div className="px-2 py-1.5 text-xs text-slate-400">{t("shell.loadingShort")}</div>}
            </div>
          )}
        </div>

        <nav className="flex flex-col gap-0.5 px-2 py-2">
          <ShellLink collapsed={collapsed} to="/search" icon={Search} label={t("nav.search")} />
          <ShellLink collapsed={collapsed} to="/dr" icon={FlaskConical} label={t("nav.deepResearch")} />
          <ShellLink collapsed={collapsed} to="/papers" icon={BookOpen} label={t("nav.papers")} />
        </nav>

        {!collapsed && (
          <div className="flex min-h-0 flex-1 flex-col px-2">
            <div className="flex items-center justify-between px-2 py-1.5">
              <span className="text-xs font-medium uppercase text-slate-400">{t("nav.recent")}</span>
              {currentLibrary != null && <span className="min-w-0 truncate text-[11px] text-slate-400">{currentLibrary.displayName}</span>}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {recentQueries.length === 0 && <div className="px-2 py-2 text-xs text-slate-400">{t("shell.noQueries")}</div>}
              {recentQueries.map((query) => (
                <NavLink
                  key={query.id}
                  to={query.searchMode === "deep_research" ? `/dr/${query.id}` : `/search/${query.id}`}
                  className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                >
                  <span className="relative shrink-0">
                    {query.searchMode === "deep_research" ? (
                      <FlaskConical size={13} className="text-violet-500" />
                    ) : (
                      <Search size={13} className="text-blue-500" />
                    )}
                    {query.isRunning && <span className="absolute -left-1 top-0 h-full w-0.5 rounded-r bg-emerald-500 animate-pulse-dot" />}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{query.question}</span>
                  <span className="shrink-0 text-xs text-slate-400">{query.isRunning ? t("shell.running") : formatRecentTime(query.createdAt)}</span>
                </NavLink>
              ))}
            </div>
          </div>
        )}

        <div className="border-t border-slate-200 px-2 py-2">
          <button
            type="button"
            onClick={() => setLanguage(i18n.language === "zh" ? "en" : "zh")}
            className={`mb-1 flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-slate-600 hover:bg-slate-100 ${
              collapsed ? "justify-center px-0" : ""
            }`}
          >
            <Languages size={16} />
            {!collapsed && <span>{i18n.language === "zh" ? "English" : "中文"}</span>}
          </button>
          <ShellLink collapsed={collapsed} to="/settings" icon={Settings} label={t("nav.settings")} />
        </div>
      </aside>

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
            aria-label={t("shell.openNav")}
          >
            <Menu size={18} />
          </button>
          <span className="min-w-0 truncate text-sm font-medium text-slate-700">
            {currentLibrary?.displayName ?? "CiteMine"}
          </span>
        </div>
        {banner != null && (
          <div className={`flex items-center gap-2 border-b px-4 py-1.5 text-sm ${banner.className}`}>
            <span className="font-medium">{banner.title}</span>
            <span className="min-w-0 truncate">{banner.detail}</span>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Outlet context={{ setDrawer }} />
        </div>
        {drawer.open && (
          <>
            <button type="button" aria-label={t("shell.closeDrawer")} className="absolute inset-0 z-10 bg-black/10" onClick={closeDrawer} />
            <section className="absolute bottom-0 right-0 top-0 z-20 flex w-full min-w-0 flex-col border-l border-slate-200 bg-white shadow-xl sm:w-[80%] sm:min-w-[420px] lg:w-[50%] lg:max-w-[720px]">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <h3 className="truncate text-sm font-medium text-slate-900">{drawer.title}</h3>
                <button type="button" onClick={closeDrawer} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
                  <X size={16} />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-5 text-sm text-slate-700">{drawer.content}</div>
            </section>
          </>
        )}
      </main>
    </div>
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
      className={({ isActive }) =>
        `relative flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors ${
          isActive ? "bg-blue-50 font-medium text-blue-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        } ${collapsed ? "justify-center px-0" : ""}`
      }
    >
      {({ isActive }) => (
        <>
          {isActive && <span className="absolute bottom-1 left-0 top-1 w-0.5 rounded-r bg-blue-600" />}
          <Icon size={16} />
          {!collapsed && <span>{label}</span>}
        </>
      )}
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
    return { title: t("shell.offlineTitle"), detail: t("shell.offline"), className: "border-slate-200 bg-slate-100 text-slate-700" };
  }
  if (libraryError != null || recentError != null) {
    return { title: t("shell.apiTitle"), detail: libraryError ?? recentError ?? "", className: "border-red-200 bg-red-50 text-red-700" };
  }
  if (reindex) {
    return { title: t("shell.reindexTitle"), detail: t("shell.reindex"), className: "border-amber-200 bg-amber-50 text-amber-800" };
  }
  if (demo) {
    return { title: t("shell.demoMode"), detail: t("shell.demoDetail"), className: "border-blue-200 bg-blue-50 text-blue-700" };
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
