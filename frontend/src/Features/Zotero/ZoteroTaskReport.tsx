import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle2, CircleSlash, Loader2, X } from "lucide-react";
import { Badge, Button, IconButton, cn } from "@/Components/Ui";
import { messageText } from "@/Lib/I18n/Message";
import { formatProgressDetail, progressMessage } from "@/Lib/Progress";
import { summarizeZoteroResult, type ZoteroTaskState } from "./Task";

const RUNNING_KEYS = { import: "zotero.runningImport", sync: "zotero.runningSync", export: "zotero.runningExport" };
const DONE_KEYS = { import: "zotero.doneImport", sync: "zotero.doneSync", export: "zotero.doneExport" };

/**
 * The task's latest stage line, then a line per paper (the last `limit` updated, or all): what
 * happened to it first, so a narrow column cuts the title rather than the outcome.
 */
function ProgressLog({ state, limit }: { state: ZoteroTaskState; limit?: number }) {
  const { t } = useTranslation();
  const papers = limit == null ? state.papers : state.papers.slice(-limit);
  const stage = state.stage == null ? "" : formatProgressDetail(state.stage);
  if (stage.length === 0 && papers.length === 0) return null;
  return (
    <div className="max-h-28 space-y-0.5 overflow-auto text-[11px] text-muted">
      {stage.length > 0 && (
        <div className="truncate" title={stage}>
          {stage}
        </div>
      )}
      {papers.map((line) => {
        const outcome = messageText(progressMessage(line.event));
        const title = line.title ?? t("zotero.untitledPaper");
        return (
          <div key={line.key} className="flex gap-1.5" title={`${title}: ${outcome}`}>
            <span className={cn("shrink-0", line.event.status === "failed" ? "text-danger" : "text-ink-2")}>
              {outcome}
            </span>
            <span className={cn("min-w-0 truncate", line.title == null && "italic")}>{title}</span>
          </div>
        );
      })}
    </div>
  );
}

/** A Zotero task while it runs (its log, a stop button) and once it ends (its counts, or why it failed). */
export function ZoteroTaskReport({
  state,
  onCancel,
  onDismiss,
}: {
  state: ZoteroTaskState;
  onCancel: () => void;
  onDismiss?: () => void;
}) {
  const { t } = useTranslation();
  const summary = useMemo(
    () => (state.result == null ? null : summarizeZoteroResult(state.result, state.cancelRequested)),
    [state.result, state.cancelRequested],
  );

  if (state.running) {
    const label = state.resumed || state.action == null ? "zotero.resuming" : RUNNING_KEYS[state.action];
    return (
      <div className="space-y-1.5">
        <div className="flex items-center gap-2 text-xs text-ink-2">
          <Loader2 size={13} className="shrink-0 animate-spin text-accent" />
          <span className="min-w-0 flex-1 truncate">{t(label)}</span>
          <Button
            variant="ghost"
            size="xs"
            icon={X}
            disabled={state.taskId == null || state.cancelRequested}
            onClick={onCancel}
            className="text-danger"
          >
            {t(state.cancelRequested ? "zotero.stopping" : "zotero.stop")}
          </Button>
        </div>
        {state.cancelError != null && (
          <p role="alert" className="text-xs text-danger">
            {t("zotero.cancelFailed", { message: messageText(state.cancelError) })}
          </p>
        )}
        <ProgressLog state={state} limit={4} />
      </div>
    );
  }
  if (!state.done) return null;

  const dismiss = onDismiss != null && (
    <IconButton label={t("zotero.close")} icon={X} size="xs" onClick={onDismiss} className="ml-auto" />
  );
  if (state.failed) {
    return (
      <div role="alert" className="flex items-start gap-2 text-xs text-danger">
        <span className="min-w-0 flex-1">
          {t("zotero.failed", { message: messageText(state.error ?? { key: "zotero.unknownError" }) })}
        </span>
        {dismiss}
      </div>
    );
  }
  const title =
    state.result == null
      ? t(state.cancelRequested ? "zotero.stoppedEmpty" : "zotero.noResult")
      : t(state.cancelRequested ? "zotero.stopped" : DONE_KEYS[state.result.action]);
  return (
    <div role="status" className="space-y-1.5 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs">
      <div className="flex items-center gap-1.5 font-medium text-ink">
        {state.cancelRequested ? (
          <CircleSlash size={13} className="shrink-0 text-muted" />
        ) : (
          <CheckCircle2 size={13} className="shrink-0 text-ok" />
        )}
        <span className="min-w-0 flex-1">{title}</span>
        {dismiss}
      </div>
      {summary != null && (
        <div className="flex flex-wrap gap-1">
          {summary.counts.map((item, index) => (
            <Badge key={index} tone={item.tone}>
              {messageText(item.text)}
            </Badge>
          ))}
        </div>
      )}
      {summary?.notes.map((note, index) => (
        <p key={index} className="leading-5 text-muted">
          {messageText(note)}
        </p>
      ))}
      {(state.stage != null || state.papers.length > 0) && (
        <details>
          <summary className="cursor-pointer text-[11px] text-faint hover:text-muted">{t("zotero.log")}</summary>
          <div className="mt-1">
            <ProgressLog state={state} />
          </div>
        </details>
      )}
    </div>
  );
}
