import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Dialog } from "@/Components/Dialog";
import { Button } from "@/Components/Ui";
import { api } from "@/Lib/Api/Client";
import type { RecentQuery } from "@/Lib/Api/Types";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import type { QueryGroup } from "@/Types/QueryHistory";

export type HistoryAction =
  | { kind: "create" }
  | { kind: "rename"; group: QueryGroup }
  | { kind: "deleteGroup"; group: QueryGroup }
  | { kind: "move"; query: RecentQuery }
  | { kind: "deleteAnswer"; query: RecentQuery };

export const HISTORY_FIELD = "min-w-0 rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink outline-none focus:border-accent";

/** One lazily mounted form for the entire virtual list. */
export function HistoryActions({ action, groups, onClose, onChanged, onAction }: {
  action: HistoryAction;
  groups: QueryGroup[];
  onClose: () => void;
  onChanged: (action: HistoryAction) => void;
  onAction: (action: HistoryAction) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(action.kind === "rename" ? action.group.name : "");
  const [groupId, setGroupId] = useState(action.kind === "move" ? action.query.groupId ?? "" : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  const deleting = action.kind === "deleteGroup" || action.kind === "deleteAnswer";
  const titleKey = { create: "history.newGroup", rename: "history.renameGroup", deleteGroup: "history.deleteGroup",
    move: "history.moveAnswer", deleteAnswer: "history.deleteAnswer" }[action.kind];
  const ready = !busy && (deleting || action.kind === "move" ||
    (name.trim().length > 0 && (action.kind !== "rename" || name.trim() !== action.group.name)));
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      if (action.kind === "create") await api.changeQueryGroup({ action: "create", name: name.trim() });
      else if (action.kind === "rename") await api.changeQueryGroup({ action: "rename", id: action.group.id, name: name.trim() });
      else if (action.kind === "deleteGroup") await api.changeQueryGroup({ action: "delete", id: action.group.id });
      else if (action.kind === "move") await api.assignQueryGroup(action.query.id, groupId || null);
      else await api.deleteQuery(action.query.id);
      onChanged(action);
      onClose();
    } catch (err) { setError(readError(err)); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open title={t(titleKey)} onOpenChange={(next) => { if (!next && !busy) onClose(); }}
      description={deleting ? t(action.kind === "deleteGroup" ? "history.deleteGroupHint" : "history.deleteAnswerHint") : undefined}
      footer={<>
        <Button disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant={deleting ? "danger" : "primary"} loading={busy} disabled={!ready} onClick={() => void submit()}>
          {t(deleting ? titleKey : action.kind === "create" ? "history.create" : "history.save")}
        </Button>
      </>}>
      <form onSubmit={(event) => { event.preventDefault(); void submit(); }} className="space-y-3">
        {(action.kind === "create" || action.kind === "rename") && (
          <label className="block text-xs text-muted">{t("history.groupName")}
            <input autoFocus maxLength={100} value={name} onChange={(event) => setName(event.target.value)} className={HISTORY_FIELD + " mt-1 w-full"} />
          </label>
        )}
        {"query" in action && <p className="break-words text-ink-2">{action.query.title ?? action.query.question}</p>}
        {"group" in action && deleting && <p className="break-words text-ink-2">{action.group.name}</p>}
        {action.kind === "move" && <>
          <label className="block text-xs text-muted">{t("history.group")}
            <select value={groupId} onChange={(event) => setGroupId(event.target.value)} className={HISTORY_FIELD + " mt-1 w-full"}>
              <option value="">{t("history.ungrouped")}</option>
              {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
          </label>
          <Button variant="danger" size="xs" disabled={action.query.isRunning}
            title={action.query.isRunning ? t("history.stopFirst") : undefined}
            onClick={() => onAction({ kind: "deleteAnswer", query: action.query })}>{t("history.deleteAnswer")}</Button>
        </>}
        {error != null && <p role="alert" className="text-xs text-danger">{messageText(error)}</p>}
      </form>
    </Dialog>
  );
}
