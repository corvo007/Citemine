import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp, RefreshCw, ScrollText } from "lucide-react";
import { Button, cn } from "@/Components/Ui";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { Stepper } from "./Stepper";
import { type QuickSearchMode } from "./ComposerOptions";

/** A run's elapsed time: "42s", or "3m 05s" from a minute on. */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** A quick-search run's progress: the step bar, this tab's timer, the run log and any error. */
export function RunStatusPanel({
  mode,
  statusStep,
  done,
  interrupted,
  elapsed,
  statusDetail,
  statusLines,
  error,
  listOnly,
  className,
}: {
  mode: QuickSearchMode;
  statusStep: string;
  done: boolean;
  interrupted: boolean;
  listOnly: boolean;
  /** Shown only for a run timed in this tab. */
  elapsed: string | null;
  statusDetail: string;
  statusLines: UiMessage[];
  error: UiMessage | null;
  className?: string;
}) {
  const { t } = useTranslation();
  const lines = statusLines.length > 0 ? statusLines.map(messageText) : [statusDetail];
  const hasLog = statusDetail.length > 0 || statusLines.length > 0;
  // The log is open while the run works and folds once it is done; the reader can open it again.
  const [log, setLog] = useState({ done, open: !done });
  if (log.done !== done) setLog({ done, open: !done });
  return (
    <div className={cn("rounded-lg border border-line bg-paper px-3 py-2", className)}>
      {/* One row: the steps, then the elapsed time and the log's toggle at its end. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Stepper mode={mode} statusStep={statusStep} done={done} interrupted={interrupted} listOnly={listOnly} />
        <div className="ml-auto flex items-center gap-2 text-[11px] text-muted">
          {elapsed != null && <span className="tabular-nums">{elapsed}</span>}
          {hasLog && (
            <button
              type="button"
              aria-expanded={log.open}
              onClick={() => setLog({ done, open: !log.open })}
              title={t("search.runLog")}
              className="flex items-center gap-0.5 rounded px-1 py-0.5 hover:bg-surface-2 hover:text-ink"
            >
              {/* On a phone the icon stands for the label, so the log stays on the steps' row. */}
              <ScrollText size={11} className="sm:hidden" />
              <span className="max-sm:sr-only">{t("search.runLog")}</span> {lines.length}
              {log.open ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
            </button>
          )}
        </div>
      </div>
      {hasLog && log.open && (
        <div className="mt-1.5 max-h-32 overflow-y-auto rounded-md border border-line bg-surface px-3 py-2 font-mono text-[11px] leading-5">
          {lines.map((line, index) => (
            <div key={`${line}-${index}`} className={index === lines.length - 1 ? "text-ink-2" : "text-faint"}>
              {line}
            </div>
          ))}
        </div>
      )}
      {error != null && (
        <div className="mt-2 rounded-md border border-danger/20 bg-danger-soft px-3 py-2 text-xs text-danger">
          {messageText(error)}
        </div>
      )}
    </div>
  );
}

/**
 * A finished run with no answer to show: cancelled, failed, nothing found, or an answer model that
 * returned nothing. For a cancel, the reason it carries ("Server restarted") beats the generic label.
 */
export function RunEndNotice({
  cancelled,
  statusDetail,
  error,
  noEvidence,
  mode,
  onRegenerate,
}: {
  cancelled: boolean;
  statusDetail: string;
  error: UiMessage | null;
  noEvidence: boolean;
  mode: QuickSearchMode;
  onRegenerate: () => void;
}) {
  const { t } = useTranslation();
  const hint = !noEvidence
    ? "search.noAnswerHint"
    : mode === "local"
      ? "search.noEvidenceLocalHint"
      : "search.noEvidenceHint";
  return (
    <div
      className={
        error != null
          ? "w-full rounded-lg border border-danger/30 bg-danger-soft/40 px-4 py-3.5 text-sm text-ink"
          : "w-full rounded-lg border border-line bg-paper px-4 py-3.5 text-sm text-ink-2"
      }
    >
      <p className={error != null ? "text-danger" : undefined}>
        {cancelled
          ? statusDetail || t("search.cancelledByUser")
          : messageText(error ?? { key: noEvidence ? "search.noEvidence" : "search.noAnswer" })}
      </p>
      {!cancelled && error == null && <p className="mt-1 text-xs text-muted">{t(hint)}</p>}
      <Button icon={RefreshCw} onClick={onRegenerate} className="mt-3">
        {t("followUp.regenerate")}
      </Button>
    </div>
  );
}
