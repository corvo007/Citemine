import { Check, ChevronRight, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge, cn } from "@/Components/Ui";
import type { QuickSearchMode } from "./ComposerOptions";

/**
 * `key` matches the backend status step, in the order the backend runs them (QueryExecutor); the judge
 * starts with the answer and can finish after it, so it comes last. `labelKey` resolves a short
 * mode-specific label. Hybrid searches the library before going online.
 */
export const STEPS: Record<QuickSearchMode, Array<{ key: string; labelKey: string }>> = {
  local: [
    { key: "planning", labelKey: "searchStep.planning" },
    { key: "retrieval", labelKey: "searchStep.retrievalLocal" },
    { key: "reranking", labelKey: "searchStep.reranking" },
    { key: "evidence", labelKey: "searchStep.evidence" },
    { key: "answering", labelKey: "searchStep.answering" },
    { key: "explaining", labelKey: "searchStep.explaining" },
  ],
  hybrid: [
    { key: "planning", labelKey: "searchStep.planning" },
    { key: "retrieval", labelKey: "searchStep.local" },
    { key: "online_search", labelKey: "searchStep.online" },
    { key: "reranking", labelKey: "searchStep.reranking" },
    { key: "evidence", labelKey: "searchStep.evidence" },
    { key: "answering", labelKey: "searchStep.answering" },
    { key: "explaining", labelKey: "searchStep.explaining" },
  ],
  online: [
    { key: "planning", labelKey: "searchStep.planning" },
    { key: "online_search", labelKey: "searchStep.online" },
    { key: "retrieval", labelKey: "searchStep.ingestRetrieve" },
    { key: "reranking", labelKey: "searchStep.reranking" },
    { key: "evidence", labelKey: "searchStep.evidence" },
    { key: "answering", labelKey: "searchStep.answering" },
    { key: "explaining", labelKey: "searchStep.explaining" },
  ],
};

export function Stepper({
  mode,
  statusStep,
  done,
  interrupted = false,
  listOnly = false,
}: {
  mode: QuickSearchMode;
  statusStep: string;
  done: boolean;
  /** Cancelled or errored: the run stopped early, so don't paint every step as completed. */
  interrupted?: boolean;
  /** A list-only search stops after explaining its passages. */
  listOnly?: boolean;
}) {
  const { t } = useTranslation();
  const steps = listOnly ? STEPS[mode].filter((step) => step.key !== "answering") : STEPS[mode];
  const currentIndex = steps.findIndex((step) => step.key === statusStep);
  return (
    // Text, not pills: the colour and icon carry each step's state, so six steps fit one row on a phone.
    <ol className="flex min-w-0 flex-wrap items-center gap-x-0.5 gap-y-1 text-[11px] font-medium">
      {steps.map((step, index) => {
        const active = !done && index === currentIndex;
        // On a clean finish `done` marks every step complete. On an interrupted run we only know the
        // steps strictly before where it stopped actually finished — never claim the whole pipeline.
        const complete = interrupted
          ? currentIndex >= 0 && index < currentIndex
          : done || (currentIndex >= 0 && index < currentIndex);
        return (
          <li key={step.key} className="flex items-center gap-0.5">
            {index > 0 && <ChevronRight size={10} aria-hidden className="text-faint" />}
            <span
              aria-current={active ? "step" : undefined}
              className={cn(
                "inline-flex h-5 items-center gap-0.5",
                complete ? "text-ok" : active ? "text-accent-ink" : "text-faint",
              )}
            >
              {complete ? <Check size={11} /> : active ? <Loader2 size={11} className="animate-spin" /> : null}
              {t(step.labelKey)}
            </span>
          </li>
        );
      })}
      {statusStep === "degradation" && <Badge tone="warn">{t("step.degradation")}</Badge>}
      {statusStep === "cancelled" && <Badge tone="neutral">{t("step.cancelled")}</Badge>}
      {statusStep === "interrupted" && <Badge tone="warn">{t("step.interrupted")}</Badge>}
    </ol>
  );
}

/** What page find searches in an evidence card, under the keys the card renders them with. */
