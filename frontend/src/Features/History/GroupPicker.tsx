import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Virtuoso } from "react-virtuoso";
import { Check, Folder, FolderPlus, Search } from "lucide-react";
import { Dialog } from "@/Components/Dialog";
import { Button, cn } from "@/Components/Ui";
import { api } from "@/Lib/Api/Client";
import type { RecentQuery } from "@/Lib/Api/Types";
import type { QueryGroup } from "@/Types/QueryHistory";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";

const groupKey = (_index: number, group: QueryGroup) => group.id;

/** Searchable choices replace the nested native select. Only visible choices are mounted. */
export function GroupPicker({ query, groups, removing, onClose, onChanged, onGroupCreated, restoreFocus }: {
  query: RecentQuery; groups: QueryGroup[]; removing: boolean;
  onClose: () => void; onChanged: (groupId: string | null) => void;
  onGroupCreated: (group: QueryGroup) => void; restoreFocus: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState(removing ? "" : query.groupId ?? "");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  const choices = useMemo(() => [{ id: "", name: t("history.ungrouped") }, ...groups]
    .filter((group) => group.name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase())), [groups, filter, t]);
  const currentName = groups.find((group) => group.id === query.groupId)?.name ?? t("history.ungrouped");
  const save = async () => {
    if (busy || selected === (query.groupId ?? "")) return;
    setBusy(true);
    setError(null);
    try {
      await api.assignQueryGroup(query.id, selected || null);
      onChanged(selected || null);
      onClose();
    } catch (err) { setError(readError(err)); }
    finally { setBusy(false); }
  };
  const create = async () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const group = await api.changeQueryGroup({ action: "create", name: name.trim() });
      if (group != null) {
        onGroupCreated(group);
        setSelected(group.id);
        setFilter("");
        setCreating(false);
        setName("");
      }
    } catch (err) { setError(readError(err)); }
    finally { setBusy(false); }
  };
  return <Dialog open title={t(removing ? "history.removeFromGroup" : "history.pickGroup")}
    className="!w-[min(27rem,calc(100vw-2rem))] font-sans"
    onOpenChange={(open) => { if (!open && !busy) onClose(); }} onCloseAutoFocus={restoreFocus}
    onOpenAutoFocus={(event) => { event.preventDefault(); input.current?.focus(); }}
    footer={<>
      <Button variant="ghost" disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>
      <Button variant="primary" loading={busy} disabled={selected === (query.groupId ?? "")}
        onClick={() => void save()}>{t("history.save")}</Button>
    </>}>
    <p className="truncate text-sm text-ink-2" title={query.title ?? query.question}>{query.title ?? query.question}</p>
    <p className="text-xs text-muted">{t("history.currentGroup", { name: currentName })}</p>
    <div className="relative">
      <Search size={15} className="pointer-events-none absolute left-3 top-2.5 text-muted" />
      <input ref={input} value={filter} onChange={(event) => setFilter(event.target.value)}
        aria-label={t("history.groupSearch")} placeholder={t("history.groupSearch")}
        className="h-9 w-full rounded-md border border-line bg-surface pl-9 pr-3 text-sm outline-none placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent-soft" />
    </div>
    <div role="group" aria-label={t("history.group")}>
      {choices.length === 0 ? <p className="py-6 text-center text-xs text-muted">{t("history.noGroupsMatching")}</p>
        : <Virtuoso data={choices} computeItemKey={groupKey} fixedItemHeight={42}
            style={{ height: Math.min(6, choices.length) * 42 }}
            itemContent={(_index, group) => <button type="button" disabled={busy}
              aria-pressed={selected === group.id} onClick={() => setSelected(group.id)}
              className={cn("flex h-10 w-full items-center gap-3 rounded-md px-3 text-left text-sm hover:bg-surface-2",
                selected === group.id && "bg-surface-2")}>
              <Folder size={16} className="shrink-0 text-muted" /><span className="min-w-0 flex-1 truncate">{group.name}</span>
              {selected === group.id && <Check size={16} className="shrink-0 text-ink" />}
            </button>} />}
    </div>
    {creating ? <form className="flex gap-2 border-t border-line pt-3" onSubmit={(event) => { event.preventDefault(); void create(); }}>
      <input autoFocus maxLength={100} value={name} onChange={(event) => setName(event.target.value)}
        aria-label={t("history.groupName")} placeholder={t("history.groupName")}
        className="min-w-0 flex-1 rounded-md border border-line bg-surface px-3 text-sm outline-none placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent-soft" />
      <Button loading={busy} disabled={!name.trim()} onClick={() => void create()}>{t("history.create")}</Button>
    </form> : <button type="button" disabled={busy} onClick={() => setCreating(true)}
      className="flex h-10 w-full items-center gap-3 rounded-md border-t border-line px-3 text-sm text-ink-2 hover:bg-surface-2">
      <FolderPlus size={16} />{t("history.newGroup")}
    </button>}
    {error != null && <p role="alert" className="text-xs text-danger">{messageText(error)}</p>}
  </Dialog>;
}
