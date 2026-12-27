import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, Ban, Plus, RotateCcw, Square } from "lucide-react";
import { ErrorNotice } from "@/Components/ErrorNotice";
import { Badge, Button, cn } from "@/Components/Ui";
import type { UiMessage } from "@/Lib/I18n/Message";
import type { DrRunState } from "@/Stores/DrStore";

export function DrTabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "-mb-px flex items-center border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors",
        active ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

/**
 * Where a run stands, as its header shows it. `interrupted` is a stop the backend made (a daemon
 * restart), `cancelled` the user's own; `idle` says nothing (the page lost the run's stream, or has
 * not loaded it yet).
 */
export type RunPhase = "running" | "stopping" | "done" | "cancelled" | "interrupted" | "failed" | "idle";

/** The phase a run's state shows; `stopping` lasts from the user's stop until the run's end arrives. */
export function runPhase(
  run: Pick<DrRunState, "done" | "cancelled" | "stopReason" | "error">,
  page: { running: boolean; stopping: boolean; succeeded: boolean },
): RunPhase {
  if (page.stopping && !run.done) return "stopping";
  if (page.running) return "running";
  if (run.error != null) return "failed";
  if (run.cancelled) return run.stopReason != null ? "interrupted" : "cancelled";
  return page.succeeded ? "done" : "idle";
}

/** The run's status, and what can be done about it: stop a running run (asked once first), or start another. */
export function RunActions({
  phase,
  onStop,
  onNewResearch,
}: {
  phase: RunPhase;
  onStop: () => void;
  onNewResearch: () => void;
}) {
  const { t } = useTranslation();
  // Stopping drops what the run's agents are doing; a misclick on a 40-minute run is asked about first.
  const [confirming, setConfirming] = useState(false);
  const asking = confirming && phase === "running";
  return (
    <>
      <PhaseBadge phase={phase} />
      {phase === "running" &&
        (asking ? (
          <>
            <span className="text-xs text-ink-2">{t("dr.stopConfirm")}</span>
            <Button
              variant="danger"
              icon={Square}
              data-telemetry-id="dr_stop"
              onClick={() => {
                setConfirming(false);
                onStop();
              }}
            >
              {t("dr.stop")}
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              {t("dr.keepRunning")}
            </Button>
          </>
        ) : (
          <Button variant="secondary" icon={Square} onClick={() => setConfirming(true)}>
            {t("common.cancel")}
          </Button>
        ))}
      {phase !== "running" && phase !== "stopping" && (
        <Button variant="soft" icon={Plus} data-telemetry-id="dr_new_research" onClick={onNewResearch}>
          {t("dr.newResearch")}
        </Button>
      )}
    </>
  );
}

function PhaseBadge({ phase }: { phase: RunPhase }) {
  const { t } = useTranslation();
  if (phase === "running") {
    return (
      <Badge tone="accent">
        <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-accent animate-pulse-dot" />
        {t("dr.running")}
      </Badge>
    );
  }
  if (phase === "stopping") return <Badge tone="neutral">{t("dr.stopping")}</Badge>;
  if (phase === "done") return <Badge tone="ok">{t("dr.done")}</Badge>;
  if (phase === "cancelled") return <Badge tone="neutral">{t("dr.cancelled")}</Badge>;
  if (phase === "interrupted") return <Badge tone="warn">{t("dr.interrupted")}</Badge>;
  // What went wrong is told in full under the tabs, beside what can be done about it.
  if (phase === "failed") return <Badge tone="danger">{t("dr.failed")}</Badge>;
  return null;
}

/**
 * Why a run ended without its report, and continuing it when it saved a stage: a failure with its
 * message, a cancel or an interruption with the reason the backend gave.
 */
export function RunEndNotice({
  error,
  stopReason,
  resumable,
  onResume,
}: {
  error: UiMessage | null;
  stopReason: string | null;
  resumable: boolean;
  /** Null when there is no run that can be continued from this page. */
  onResume: (() => void) | null;
}) {
  const { t } = useTranslation();
  const resume =
    resumable && onResume != null ? (
      <Button variant="soft" icon={RotateCcw} data-telemetry-id="dr_resume" onClick={onResume}>
        {t("dr.resume")}
      </Button>
    ) : null;
  if (error != null) {
    return (
      <ErrorNotice title={t("dr.failedTitle")} where="dr_run" message={error}>
        {resume}
      </ErrorNotice>
    );
  }
  const isInterrupted = stopReason != null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-card"
    >
      <div className="flex min-w-0 items-center gap-3">
        <div
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
            isInterrupted ? "bg-warn-soft text-warn" : "bg-surface-2 text-muted",
          )}
        >
          {isInterrupted ? <AlertCircle size={16} /> : <Ban size={16} />}
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-ink">
            {t(isInterrupted ? "dr.interruptedTitle" : "dr.cancelledTitle")}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-muted">
            {stopReason != null && <span className="mr-1 font-mono">{stopReason}.</span>}
            {t(resumable ? "dr.resumableHint" : "dr.notResumableHint")}
          </p>
        </div>
      </div>
      {resume != null && <div className="flex shrink-0 items-center gap-2">{resume}</div>}
    </div>
  );
}
