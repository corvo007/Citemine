import { useState, useEffect, useCallback } from "react";
import { Outlet, NavLink, useLocation } from "react-router-dom";
import {
  Search, FlaskConical, Library, Settings, ChevronDown,
  PanelLeftClose, PanelLeft, MoreHorizontal, Pin, Pencil, Trash2,
} from "lucide-react";
import { MOCK_RECENT_QUERIES } from "./mock/data";

export function Layout() {
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState<{ open: boolean; title: string; content: string }>({
    open: false, title: "", content: "",
  });
  const [hoverQueryId, setHoverQueryId] = useState<string | null>(null);
  const location = useLocation();

  const closeDrawer = useCallback(
    () => setDrawer({ open: false, title: "", content: "" }),
    [],
  );

  useEffect(() => {
    if (!drawer.open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDrawer();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [drawer.open, closeDrawer]);

  return (
    <div className="flex h-full bg-white">
      {/* Sidebar */}
      <aside
        className={`flex flex-col border-r border-slate-200 bg-slate-50 transition-all duration-200 ${collapsed ? "w-14" : "w-60"} shrink-0`}
      >
        {/* Library switcher */}
        <div className={`flex items-center gap-2 border-b border-slate-200 px-3 py-2.5 ${collapsed ? "justify-center" : ""}`}>
          {!collapsed && (
            <button className="flex flex-1 items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium text-slate-700 hover:bg-slate-100">
              <Library size={16} className="text-slate-500" />
              <span className="truncate">My Library</span>
              <ChevronDown size={14} className="ml-auto text-slate-400" />
            </button>
          )}
          <button
            onClick={() => setCollapsed(!collapsed)}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            {collapsed ? <PanelLeft size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>

        {/* Nav items */}
        <nav className="flex flex-col gap-0.5 px-2 py-2">
          {[
            { to: "/search", icon: Search, label: "快搜" },
            { to: "/dr", icon: FlaskConical, label: "Deep Research" },
          ].map(({ to, icon: Icon, label }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `relative flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors ${
                  isActive
                    ? "bg-blue-50 font-medium text-blue-700"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                } ${collapsed ? "justify-center px-0" : ""}`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && <span className="absolute left-0 top-1 bottom-1 w-0.5 rounded-r bg-blue-600" />}
                  <Icon size={16} />
                  {!collapsed && <span>{label}</span>}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Recent queries */}
        {!collapsed && (
          <div className="flex flex-1 flex-col overflow-hidden px-2">
            <div className="flex items-center justify-between px-2 py-1.5">
              <span className="text-xs font-medium text-slate-400 uppercase tracking-wider">Recent</span>
            </div>
            <div className="flex-1 overflow-y-auto">
              {MOCK_RECENT_QUERIES.map((q) => (
                <div
                  key={q.id}
                  className="group relative flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-slate-600 hover:bg-slate-100"
                  onMouseEnter={() => setHoverQueryId(q.id)}
                  onMouseLeave={() => setHoverQueryId(null)}
                >
                  {/* Running indicator */}
                  {q.status === "running" ? (
                    <span className="relative shrink-0">
                      {q.mode === "deep_research" ? (
                        <FlaskConical size={13} className="text-violet-500" />
                      ) : (
                        <Search size={13} className="text-blue-500" />
                      )}
                      <span className="absolute -left-1 top-0 bottom-0 w-0.5 rounded-r bg-emerald-500 animate-pulse-dot" />
                    </span>
                  ) : q.mode === "deep_research" ? (
                    <FlaskConical size={13} className="shrink-0 text-violet-500" />
                  ) : (
                    <Search size={13} className="shrink-0 text-slate-400" />
                  )}
                  <span className={`truncate ${q.status === "running" ? "font-medium text-slate-800" : ""}`}>
                    {q.question}
                  </span>

                  {/* Hover actions vs timestamp */}
                  {hoverQueryId === q.id ? (
                    <div className="ml-auto flex shrink-0 items-center gap-0.5">
                      <button className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600" title="Pin">
                        <Pin size={11} />
                      </button>
                      <button className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600" title="Rename">
                        <Pencil size={11} />
                      </button>
                      <button className="rounded p-0.5 text-slate-400 hover:bg-red-100 hover:text-red-500" title="Delete">
                        <Trash2 size={11} />
                      </button>
                    </div>
                  ) : (
                    <span className="ml-auto shrink-0 text-xs text-slate-400">
                      {q.status === "running" ? (
                        <span className="text-emerald-600 font-medium">运行中</span>
                      ) : (
                        q.createdAt
                      )}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Bottom: settings */}
        <div className="border-t border-slate-200 px-2 py-2">
          <NavLink
            to="/settings"
            className={({ isActive }) =>
              `relative flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors ${
                isActive
                  ? "bg-blue-50 font-medium text-blue-700"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              } ${collapsed ? "justify-center px-0" : ""}`
            }
          >
            {({ isActive }) => (
              <>
                {isActive && <span className="absolute left-0 top-1 bottom-1 w-0.5 rounded-r bg-blue-600" />}
                <span className="relative">
                  <Settings size={16} />
                  {/* Status dot: amber = reindex running */}
                  <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full border border-slate-50 bg-amber-500 animate-pulse-dot" />
                </span>
                {!collapsed && <span>设置</span>}
              </>
            )}
          </NavLink>
        </div>
      </aside>

      {/* Main content */}
      <main className="relative flex flex-1 flex-col overflow-hidden">
        {/* Top banner slot (demo: reindex) */}
        {location.pathname === "/dr" && (
          <div className="flex items-center gap-2 bg-amber-50 border-b border-amber-200 px-4 py-1.5 text-sm text-amber-800">
            <span className="font-medium">⚠ Reindexing</span>
            <span className="text-amber-600">— 当前查询走 FTS 降级模式</span>
            <button className="ml-auto text-amber-700 underline hover:no-underline text-xs">查看进度</button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto">
          <Outlet context={{ setDrawer }} />
        </div>

        {/* Right drawer overlay */}
        {drawer.open && (
          <>
            <div
              className="absolute inset-0 bg-black/10 z-10"
              onClick={closeDrawer}
            />
            <div className="absolute right-0 top-0 bottom-0 z-20 w-[50%] min-w-[480px] bg-white border-l border-slate-200 shadow-xl flex flex-col transition-transform duration-200">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <h3 className="text-sm font-medium text-slate-900">{drawer.title}</h3>
                <div className="flex items-center gap-2">
                  <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-500">Esc</kbd>
                  <button
                    onClick={closeDrawer}
                    className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 text-xs"
                  >
                    ✕
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-6">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-8 text-center">
                  <div className="text-4xl mb-3">📄</div>
                  <div className="text-sm font-medium text-slate-700">{drawer.title}</div>
                  <div className="mt-2 text-xs text-slate-500 whitespace-pre-wrap">{drawer.content}</div>
                  <div className="mt-4 mx-auto w-full max-w-md h-96 bg-slate-200 rounded flex items-center justify-center text-sm text-slate-500">
                    PDF Viewer Placeholder
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
