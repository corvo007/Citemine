import { memo } from "react";
import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FlaskConical, MoreHorizontal, Search } from "lucide-react";
import type { RecentQuery } from "@/Lib/Api/Types";
import { parseServerTime } from "@/Lib/Time";
import { cn, IconButton } from "@/Components/Ui";

export const RecentQueryRow = memo(function RecentQueryRow({ query, libraryNames, onManage }: {
  query: RecentQuery;
  libraryNames: Map<string, string>;
  onManage: (query: RecentQuery) => void;
}) {
  const { t } = useTranslation();
  const isDr = query.searchMode === "deep_research";
  const name = query.title ?? query.question;
  const scope = query.libraryScope === "all" || query.libraryId == null
    ? t("shell.scopeAll") : libraryNames.get(query.libraryId) ?? query.libraryId;
  return (
    <div className="group flex h-9 items-center gap-0.5">
      <NavLink to={isDr ? `/dr/${query.id}` : `/search/${query.id}`} title={name}
        className={({ isActive }) => cn("flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-[13px]",
          isActive ? "bg-surface-2 text-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink")}>
        <span className="relative shrink-0 text-muted">
          {isDr ? <FlaskConical size={13} /> : <Search size={13} />}
          {query.isRunning && <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-accent animate-pulse-dot" />}
        </span>
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className="hidden max-w-[3rem] shrink-0 truncate text-[10px] text-faint sm:inline" title={scope}>{scope}</span>
        <span className={cn("shrink-0 text-[11px]", query.isRunning ? "font-medium text-accent-ink" : "text-faint")}>
          {query.isRunning ? t("shell.running") : formatRecentTime(query.createdAt)}
        </span>
      </NavLink>
      <IconButton size="xs" icon={MoreHorizontal} label={t("history.manageAnswer", { name })}
        className="opacity-70 hover:opacity-100 focus:opacity-100" onClick={() => onManage(query)} />
    </div>
  );
});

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
