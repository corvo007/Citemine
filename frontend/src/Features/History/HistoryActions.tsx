import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Dialog } from "@/Components/Dialog";
import { Button } from "@/Components/Ui";
import { api } from "@/Lib/Api/Client";
import type { RecentQuery } from "@/Lib/Api/Types";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import type { QueryGroup } from "@/Types/QueryHistory";
import { GroupPicker } from "./GroupPicker";

export type HistoryAction =
  | { kind: "create" }
  | { kind: "rename"; group: QueryGroup }
  | { kind: "deleteGroup"; group: QueryGroup }
  | { kind: "move"; query: RecentQuery }
  | { kind: "remove"; query: RecentQuery }
  | { kind: "deleteAnswer"; query: RecentQuery };

export function HistoryActions({ action, groups, onClose, onChanged, onGroupCreated, restoreFocus }: {
  action: HistoryAction; groups: QueryGroup[];
  onClose: () => void; onChanged: (action: HistoryAction, groupId?: string | null) => void;
  onGroupCreated: (group: QueryGroup) => void; restoreFocus: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(action.kind === "rename" ? action.group.name : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  if (action.kind === "move" || action.kind === "remove") {
    return <GroupPicker query={action.query} groups={groups} removing={action.kind === "remove"}
      onClose={onClose} onChanged={(groupId) => onChanged(action, groupId)}
      onGroupCreated={onGroupCreated} restoreFocus={restoreFocus} />;
  }
  const deleting = action.kind === "deleteGroup" || action.kind === "deleteAnswer";
  const title = t({ create: "history.newGroup", rename: "history.renameGroup",
    deleteGroup: "history.deleteGroup", deleteAnswer: "history.deleteAnswer" }[action.kind]);
  const ready = !busy && (deleting || (name.trim().length > 0 && (action.kind !== "rename" || name.trim() !== action.group.name)));
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      if (action.kind === "create") await api.changeQueryGroup({ action: "create", name: name.trim() });
      else if (action.kind === "rename") await api.changeQueryGroup({ action: "rename", id: action.group.id, name: name.trim() });
      else if (action.kind === "deleteGroup") await api.changeQueryGroup({ action: "delete", id: action.group.id });
      else await api.deleteQuery(action.query.id);
      onChanged(action);
      onClose();
    } catch (err) { setError(readError(err)); }
    finally { setBusy(false); }
  };
  return <Dialog open title={title} className="!w-[min(26rem,calc(100vw-2rem))] font-sans"
    onOpenChange={(open) => { if (!open && !busy) onClose(); }} onCloseAutoFocus={restoreFocus}
    description={deleting ? t(action.kind === "deleteGroup" ? "history.deleteGroupHint" : "history.deleteAnswerHint") : undefined}
    footer={<>
      <Button variant="ghost" disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>
      <Button variant={deleting ? "danger" : "primary"} loading={busy} disabled={!ready}
        onClick={() => void submit()}>{deleting ? title : t(action.kind === "create" ? "history.create" : "history.save")}</Button>
    </>}>
    <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      {(action.kind === "create" || action.kind === "rename") && <label className="block text-xs text-muted">
        {t("history.groupName")}
        <input autoFocus maxLength={100} value={name} onChange={(event) => setName(event.target.value)}
          className="mt-2 h-10 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent-soft" />
      </label>}
      {"query" in action && <p className="break-words text-sm text-ink-2">{action.query.title ?? action.query.question}</p>}
      {"group" in action && deleting && <p className="break-words text-sm text-ink-2">{action.group.name}</p>}
    </form>
    {error != null && <p role="alert" className="text-xs text-danger">{messageText(error)}</p>}
  </Dialog>;
}
