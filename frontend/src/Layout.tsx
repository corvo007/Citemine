import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  BookOpen,
  Bug,
  FlaskConical,
  History,
  Languages,
  Menu,
  Monitor,
  Moon,
  PanelLeft,
  PanelLeftClose,
  Search,
  Server,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { hasCustomConnection } from "@/Lib/Api/Base";
import { isDesktopApp } from "@/Lib/Platform";
import { useAuthStore } from "@/Stores/AuthStore";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { setLanguage } from "@/Lib/I18n";
import { settingsSectionPath } from "@/Lib/SettingsSections";
import { useTheme, type ThemePreference } from "@/Lib/Theme";
import { useDrStore } from "@/Stores/DrStore";
import { useLibraryStore } from "@/Stores/LibraryStore";
import { useSettingsStore } from "@/Stores/SettingsStore";
import { LogoMark, Wordmark } from "@/Components/Brand";
import { IconButton, cn } from "@/Components/Ui";
import { BackendRestart, isBackendUnreachable } from "@/Features/Backend/BackendRestart";
import { LastExitNotice } from "@/Features/Backend/LastExitNotice";
import { usePageTelemetry } from "@/Features/Telemetry/usePageTelemetry";
import { FindProvider } from "@/Features/Find/FindProvider";
import { ErrorBoundary } from "@/Components/ErrorBoundary";
import { DOCK_MIN_PAGE_WIDTH, MIN_PAGE_BESIDE_PANEL, SourcePanel } from "@/Components/SourcePanel";
import { RecentAnswers } from "@/Features/History/RecentAnswers";
import { HistoryKindMenu } from "@/Features/History/HistoryKindMenu";
import { useHistoryKind } from "@/Features/History/useHistoryKind";

export interface DrawerState {
  open: boolean;
  title: string;
  content: ReactNode;
  /** Controls beside the title, such as stepping through the report's citations. */
  actions?: ReactNode;
}

const CLOSED_DRAWER: DrawerState = { open: false, title: "", content: null };

/** Fired by the global ⌘K shortcut; the search page focuses its composer when it hears it. */
export const FOCUS_SEARCH_EVENT = "citemine:focus-search";

export function Layout() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const [drawer, setDrawer] = useState<DrawerState>(CLOSED_DRAWER);
  const [recentError, setRecentError] = useState<UiMessage | null>(null);
  const [retries, setRetries] = useState(0);
  const [historySearchOpen, setHistorySearchOpen] = useState(false);
  const historySearchTrigger = useRef<HTMLButtonElement>(null);
  const closeHistorySearch = useCallback(() => setHistorySearchOpen(false), []);
  const [historyKind, setHistoryKind] = useHistoryKind();
  const [online, setOnline] = useState(() => navigator.onLine);
  const { i18n, t } = useTranslation();
  const location = useLocation();
  const isSettingsPage = location.pathname === "/settings";
  const isLogsSection = isSettingsPage && new URLSearchParams(location.search).get("section") === "logs";
  const navigate = useNavigate();
  const { settings, load: loadSettings } = useSettingsStore();
  const { error: libraryError, load } = useLibraryStore();
  const deepResearchTitle = useDrStore((state) => state.title);
  usePageTelemetry();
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

  const closeDrawer = useCallback(() => setDrawer(CLOSED_DRAWER), []);
  const drawerRef = useRef<HTMLElement>(null);
  const drawerOpens = useRef(0);
  const showDrawer = useCallback((next: DrawerState) => {
    drawerOpens.current += 1;
    setDrawer(next);
  }, []);

  // A page read beside its sources (the DR report) docks the drawer as a column next to it; when
  // the page or its run goes away, the sources it opened go too.
  const [dockRequested, setDockRequested] = useState(false);
  const dockDrawer = useCallback((on: boolean) => {
    setDockRequested(on);
    if (!on) setDrawer(CLOSED_DRAWER);
  }, []);
  const pageRowRef = useRef<HTMLDivElement>(null);
  const [pageRowWidth, setPageRowWidth] = useState(0);
  useEffect(() => {
    const row = pageRowRef.current;
    if (row == null) return;
    const observer = new ResizeObserver(() => setPageRowWidth(row.clientWidth));
    observer.observe(row);
    return () => observer.disconnect();
  }, []);
  const docked = dockRequested && pageRowWidth >= DOCK_MIN_PAGE_WIDTH;

  // A click outside the drawer closes it when it lies over the page, on wide screens too where no
  // scrim catches it. A click that opens another source into it (a citation, an evidence card)
  // switches it instead, and a drag that selects text (to quote in a follow-up) is not a click away.
  // Docked beside the page it covers nothing, so reading and clicking in the page leave it open.
  useEffect(() => {
    if (docked) return;
    let opensBeforeClick = 0;
    const beforeClick = () => {
      opensBeforeClick = drawerOpens.current;
    };
    const afterClick = (event: MouseEvent) => {
      const panel = drawerRef.current;
      if (panel == null || drawerOpens.current !== opensBeforeClick) return;
      if (event.target instanceof Node && panel.contains(event.target)) return;
      if (window.getSelection()?.isCollapsed === false) return;
      closeDrawer();
    };
    document.addEventListener("click", beforeClick, true);
    document.addEventListener("click", afterClick);
    return () => {
      document.removeEventListener("click", beforeClick, true);
      document.removeEventListener("click", afterClick);
    };
  }, [closeDrawer, docked]);

  const failing = recentError != null || libraryError != null;
  const failedAttempts = useRef(0);
  useEffect(() => {
    if (!failing) { failedAttempts.current = 0; return; }
    const timer = window.setTimeout(() => setRetries((count) => count + 1),
      Math.min(2000 * 2 ** failedAttempts.current++, 30_000));
    return () => window.clearTimeout(timer);
  }, [failing, retries]);
  useEffect(() => {
    if (retries > 0 && useLibraryStore.getState().error != null) void load();
  }, [retries, load]);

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
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "h") {
        event.preventDefault();
        setHistorySearchOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [closeDrawer, drawer.open, location.pathname, navigate]);

  const banner = readBanner({
    online,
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
            {!collapsed && <button ref={historySearchTrigger} type="button"
              aria-label={t("history.search")} title={t("history.search")} onClick={() => setHistorySearchOpen(true)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink">
              <Search size={16} />
            </button>}
            {!collapsed && <HistoryKindMenu value={historyKind} onChange={setHistoryKind} />}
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
          {collapsed && (
            <button
              ref={historySearchTrigger}
              type="button"
              aria-label={t("history.search")}
              title={t("history.search")}
              onClick={() => setHistorySearchOpen(true)}
              className="flex h-9 w-full items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink"
            >
              <History size={18} />
            </button>
          )}
        </nav>

        <RecentAnswers hidden={collapsed} kind={historyKind} retry={retries} onError={setRecentError}
          searchOpen={historySearchOpen} onSearchClose={closeHistorySearch} searchTrigger={historySearchTrigger} />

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
          {!isDesktopApp() && (hasCustomConnection() || Boolean(import.meta.env.VITE_API_BASE)) && (
            <button
              type="button"
              onClick={() => useAuthStore.getState().openDialog()}
              title={collapsed ? t("auth.connectionButton") : undefined}
              className={cn(
                "flex h-8 w-full items-center gap-2.5 rounded-md text-sm text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink",
                collapsed ? "justify-center px-0" : "px-2.5",
              )}
            >
              <Server size={16} />
              {!collapsed && <span className="truncate">{t("auth.connectionButton")}</span>}
            </button>
          )}
          <ShellLink
            collapsed={collapsed}
            to={settingsSectionPath("logs")}
            icon={Bug}
            label={t("nav.feedback")}
            active={isLogsSection}
          />
          <ShellLink
            collapsed={collapsed}
            to="/settings"
            icon={Settings}
            label={t("nav.settings")}
            active={isSettingsPage && !isLogsSection}
          />
        </div>
      </aside>

      <main
        ref={mainRef}
        tabIndex={-1}
        className={cn(
          "relative flex min-w-0 flex-1 flex-col overflow-hidden outline-none",
          isSettingsPage
            ? "bg-paper"
            : "bg-surface lg:my-2 lg:mr-2 lg:rounded-lg lg:border lg:border-line lg:shadow-card",
        )}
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
              <span className="ml-auto shrink-0">
                <BackendRestart message={libraryError ?? recentError} size="xs" />
              </span>
            )}
            {(libraryError != null || recentError != null) && (
              <button
                type="button"
                onClick={() => setRetries((count) => count + 1)}
                className="shrink-0 rounded px-2 py-0.5 text-xs font-medium underline-offset-2 hover:underline"
              >
                {t("common.retry")}
              </button>
            )}
          </div>
        )}
        <LastExitNotice />
        <div ref={pageRowRef} className="flex min-h-0 flex-1">
          <FindProvider>
            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
              <ErrorBoundary resetKey={location.pathname} className="m-6 max-w-2xl">
                <Outlet context={{ setDrawer: showDrawer, dockDrawer }} />
              </ErrorBoundary>
            </div>
          </FindProvider>
          {drawer.open && docked && (
            <SourcePanel
              docked
              title={drawer.title}
              actions={drawer.actions}
              onClose={closeDrawer}
              maxWidth={pageRowWidth - MIN_PAGE_BESIDE_PANEL}
              panelRef={drawerRef}
            >
              {drawer.content}
            </SourcePanel>
          )}
        </div>
        {drawer.open && !docked && (
          <>
            <button
              type="button"
              aria-label={t("shell.closeDrawer")}
              className="scrim absolute inset-0 z-10 xl:hidden [--scrim:0.2]"
              onClick={closeDrawer}
            />
            <SourcePanel
              docked={false}
              title={drawer.title}
              actions={drawer.actions}
              onClose={closeDrawer}
              maxWidth={0}
              panelRef={drawerRef}
            >
              {drawer.content}
            </SourcePanel>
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
  active,
}: {
  collapsed: boolean;
  to: string;
  icon: typeof Search;
  label: string;
  active?: boolean;
}) {
  return (
    <NavLink
      to={to}
      title={collapsed ? label : undefined}
      className={({ isActive }) => {
        const selected = active ?? isActive;
        return cn(
          "relative flex h-8 items-center gap-2.5 rounded-md text-sm transition-colors",
          selected ? "bg-accent-soft font-medium text-accent-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
          collapsed ? "justify-center px-0" : "px-2.5",
        );
      }}
    >
      <Icon size={16} />
      {!collapsed && <span>{label}</span>}
    </NavLink>
  );
}

function readBanner({
  online,
  reindex,
  libraryError,
  recentError,
  t,
}: {
  online: boolean;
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
      title: t(isBackendUnreachable(libraryError ?? recentError) ? "shell.backendLostTitle" : "shell.apiTitle"),
      detail: messageText(libraryError ?? recentError ?? ""),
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
  return null;
}
