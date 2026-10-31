import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import { Button } from "@/Components/Ui";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { Stepper, type QuickSearchMode } from "./Components";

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
}) {
  const { t } = useTranslation();
  const lines = statusLines.length > 0 ? statusLines.map(messageText) : [statusDetail];
  return (
    <div className="rounded-lg border border-line bg-paper px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Stepper mode={mode} statusStep={statusStep} done={done} interrupted={interrupted} listOnly={listOnly} />
        {elapsed != null && <span className="ml-auto font-mono text-[11px] tabular-nums text-muted">{elapsed}</span>}
      </div>
      {(statusDetail.length > 0 || statusLines.length > 0) && (
        <details className="mt-2" open={!done}>
          <summary className="cursor-pointer select-none text-[11px] text-muted hover:text-ink">
            {t("search.runLog")} · {lines.length}
          </summary>
          <div className="mt-1.5 max-h-32 overflow-y-auto rounded-md border border-line bg-surface px-3 py-2 font-mono text-[11px] leading-5">
            {lines.map((line, index) => (
              <div key={`${line}-${index}`} className={index === lines.length - 1 ? "text-ink-2" : "text-faint"}>
                {line}
              </div>
            ))}
          </div>
        </details>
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
    <div className="max-w-[72ch] rounded-lg border border-line bg-paper px-4 py-3 text-sm text-ink-2">
      <p>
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
