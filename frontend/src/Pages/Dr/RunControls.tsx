import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, RotateCcw, Square } from "lucide-react";
import { ErrorNotice } from "@/Components/ErrorNotice";
import { Badge, Button } from "@/Components/Ui";
import type { UiMessage } from "@/Lib/I18n/Message";
import type { DrRunState } from "@/Stores/DrStore";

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
        <Button variant="soft" icon={Plus} onClick={onNewResearch}>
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
  /** Null where the run cannot be continued from this page (the demo). */
  onResume: (() => void) | null;
}) {
  const { t } = useTranslation();
  const resume =
    resumable && onResume != null ? (
      <Button variant="soft" icon={RotateCcw} onClick={onResume}>
        {t("dr.resume")}
      </Button>
    ) : null;
  if (error != null) {
    return (
      <ErrorNotice title={t("dr.failedTitle")} message={error}>
        {resume}
      </ErrorNotice>
    );
  }
  return (
    <div
      role="status"
      className="flex flex-wrap items-start gap-x-4 gap-y-2 rounded-lg border border-line bg-surface-2 px-4 py-3"
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">
          {t(stopReason != null ? "dr.interruptedTitle" : "dr.cancelledTitle")}
        </p>
        <p className="mt-0.5 break-words text-xs leading-5 text-ink-2">
          {stopReason != null && <span className="mr-1 font-mono">{stopReason}.</span>}
          {t(resumable ? "dr.resumableHint" : "dr.notResumableHint")}
        </p>
      </div>
      {resume != null && <div className="flex shrink-0 items-center gap-2">{resume}</div>}
    </div>
  );
}
