import { memo } from "react";
import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { FlaskConical, FolderInput, FolderMinus, Search, Trash2 } from "lucide-react";
import type { RecentQuery } from "@/Lib/Api/Types";
import { cn } from "@/Components/Ui";
import type { HistoryAction } from "./HistoryActions";
import { HistoryMenu, historyMenuItemClass } from "./HistoryMenu";

export const RecentQueryRow = memo(function RecentQueryRow({ query, nested = false, onAction, onMenuSelect }: {
  query: RecentQuery;
  nested?: boolean;
  onAction: (action: HistoryAction) => void;
  onMenuSelect: (trigger: HTMLButtonElement | null) => void;
}) {
  const { t } = useTranslation();
  const isDr = query.searchMode === "deep_research";
  const name = query.title ?? query.question;
  return <div className={cn("group flex h-9 min-w-0 items-center rounded-md px-1 hover:bg-surface-2 has-[[aria-current=page]]:bg-surface-2", nested && "ml-4")}>
    <NavLink to={isDr ? `/dr/${query.id}` : `/search/${query.id}`} title={name}
      className={({ isActive }) => cn("flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-[13px]",
        isActive ? "font-medium text-ink" : "text-ink-2 group-hover:text-ink")}>
      {isDr ? <FlaskConical size={14} className="shrink-0 text-muted" /> : <Search size={14} className="shrink-0 text-muted" />}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {query.isRunning && <span title={t("shell.running")} aria-label={t("shell.running")}
        className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent animate-pulse-dot" />}
    </NavLink>
    <HistoryMenu label={t("history.manageAnswer", { name })} onSelect={onMenuSelect}>
      {(choose) => <>
        <DropdownMenu.Item className={historyMenuItemClass()} onSelect={() => choose(() => onAction({ kind: "move", query }))}>
          <FolderInput size={16} />{t(query.groupId == null ? "history.addToGroup" : "history.moveToGroup")}
        </DropdownMenu.Item>
        {query.groupId != null && <DropdownMenu.Item className={historyMenuItemClass()}
          onSelect={() => choose(() => onAction({ kind: "remove", query }))}>
          <FolderMinus size={16} />{t("history.removeFromGroup")}
        </DropdownMenu.Item>}
        <DropdownMenu.Separator className="my-1 h-px bg-line" />
        <DropdownMenu.Item disabled={query.isRunning} className={historyMenuItemClass(true)}
          onSelect={() => choose(() => onAction({ kind: "deleteAnswer", query }))}>
          <Trash2 size={16} />{t("history.deleteAnswer")}
        </DropdownMenu.Item>
      </>}
    </HistoryMenu>
  </div>;
});
