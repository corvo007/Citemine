import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { messageText } from "@/Lib/I18n/Message";
import { CornerDownRight, FlaskConical, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/Components/Ui";
import type { ExportDocument } from "@/Features/Export/Document";
import { copyExportDocument } from "@/Features/Export/Clipboard";
import { CopyButton } from "@/Features/Export/CopyButton";
import { DATABASE_SOURCES, databaseSourceSchema } from "@/Types/Database";
import { RunFeedback } from "@/Features/Feedback/RunFeedback";
import type { FeedbackState } from "@/Features/Feedback/useFeedback";
import type { FollowUpActivity, FollowUpTurn } from "./Turn";

interface TurnActions {
  renderAnswer: (turn: FollowUpTurn) => ReactNode;
  /** What a copy of the turn contains: its answer with the references it cites. */
  copyDocument: (turn: FollowUpTurn) => ExportDocument;
  onRegenerate: (turn: FollowUpTurn) => void;
  /** Present where a turn can open as a Deep Research question (quick search). */
  onDeepResearch?: (turn: FollowUpTurn) => void;
  /** A turn is running; only one runs at a time, so no other can be regenerated. */
  busy: boolean;
  /** The run's ratings; each finished turn can be rated. */
  feedback: FeedbackState;
}

/**
 * The follow-up turns under an answer or report. The page renders each answer (it knows which
 * citations resolve) and what a copy of it contains; every finished turn can be copied and
 * answered again.
 */
export function FollowUpThread({ turns, ...actions }: TurnActions & { turns: FollowUpTurn[] }) {
  const lastRef = useRef<HTMLElement>(null);
  const count = useRef(turns.length);
  // A newly asked turn scrolls into view; reloading a thread does not move the page.
  useEffect(() => {
    if (turns.length > count.current && turns.at(-1)?.status === "running") {
      lastRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    }
    count.current = turns.length;
  }, [turns]);

  return (
    <>
      {turns.map((turn, index) => (
        <TurnView
          key={turn.key}
          ref={index === turns.length - 1 ? lastRef : undefined}
          turn={turn}
          dropsTurns={turns.length - index - 1}
          {...actions}
        />
      ))}
    </>
  );
}

function TurnView({
  turn,
  renderAnswer,
  copyDocument,
  onRegenerate,
  onDeepResearch,
  busy,
  feedback,
  dropsTurns,
  ref,
}: TurnActions & { turn: FollowUpTurn; dropsTurns: number; ref?: React.Ref<HTMLElement> }) {
  const { t } = useTranslation();
  const running = turn.status === "running";
  return (
    <section ref={ref} className="mt-8 scroll-mt-4 border-t border-line pt-6">
      <div className="mb-3 flex items-start gap-2">
        <CornerDownRight size={16} className="mt-1 shrink-0 text-faint" />
        <h2 className="whitespace-pre-line font-serif text-lg font-semibold leading-snug text-ink">{turn.question}</h2>
      </div>
      {turn.quote != null && (
        <blockquote className="mb-4 ml-6 line-clamp-4 border-l-2 border-accent/40 bg-surface-2 px-3 py-2 text-xs leading-5 text-muted">
          {turn.quote}
        </blockquote>
      )}
      {running && turn.answer.length === 0 && (
        <div className="flex items-center gap-2 text-sm text-muted">
          <Loader2 size={15} className="animate-spin" />
          {activityLabel(turn.activity, t)}
        </div>
      )}
      {turn.answer.length > 0 && renderAnswer(turn)}
      {running && turn.answer.length > 0 && <span className="cursor-blink" />}
      {turn.status === "error" && (
        <div className="mt-3 rounded-md border border-danger/20 bg-danger-soft px-3 py-2 text-xs text-danger">
          {t("followUp.failed", { message: messageText(turn.error ?? "") })}
        </div>
      )}
      {turn.status === "cancelled" && (
        <div className="mt-3 rounded-md border border-warn/30 bg-warn-soft px-3 py-2 text-xs text-warn">
          {/* A cancel with a reason is the backend's (it restarted mid-turn), not the user's. */}
          {turn.error != null
            ? t(turn.answer.length > 0 ? "followUp.interruptedPartial" : "followUp.interrupted")
            : t(turn.answer.length > 0 ? "followUp.cancelledPartial" : "followUp.cancelled")}
        </div>
      )}
      {!running && (
        <div className="mt-3 flex flex-wrap items-center gap-1">
          {turn.answer.length > 0 && (
            <CopyButton
              surface="follow_up"
              label={t("followUp.copy")}
              write={() => copyExportDocument(copyDocument(turn), { references: t("search.references") })}
            />
          )}
          <RegenerateButton
            dropsTurns={dropsTurns}
            onRegenerate={() => {
              if (turn.id != null) feedback.cleared(turn.id);
              onRegenerate(turn);
            }}
            disabled={busy || turn.id == null}
          />
          {onDeepResearch != null && turn.status === "done" && (
            <Button size="xs" variant="ghost" icon={FlaskConical} onClick={() => onDeepResearch(turn)}>
              {t("search.toDeepResearch")}
            </Button>
          )}
          {turn.id != null && turn.answer.length > 0 && (
            <span className="ml-auto flex items-center gap-0.5">
              <RunFeedback feedback={feedback} followUpId={turn.id} />
            </span>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Regenerate an answer. When follow-ups asked on it would be dropped, the first click says how many
 * and a second within a few seconds runs it.
 */
export function RegenerateButton({
  dropsTurns,
  onRegenerate,
  disabled,
  label,
}: {
  dropsTurns: number;
  onRegenerate: () => void;
  disabled?: boolean;
  /** Names the action where it is not an answer being regenerated (a list-only search runs again). */
  label?: string;
}) {
  const { t } = useTranslation();
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(timer);
  }, [armed]);
  return (
    <Button
      size="xs"
      variant={armed ? "danger" : "ghost"}
      icon={RefreshCw}
      disabled={disabled}
      data-telemetry-id="regenerate"
      onClick={() => {
        if (dropsTurns > 0 && !armed) {
          setArmed(true);
          return;
        }
        setArmed(false);
        onRegenerate();
      }}
    >
      {armed ? t("followUp.regenerateConfirm", { count: dropsTurns }) : (label ?? t("followUp.regenerate"))}
    </Button>
  );
}

/** The database tools' activity lines, each naming what it looks up. */
const DATABASE_ACTIVITY: Record<string, string> = {
  search_clinical_trials: "followUp.trialSearch",
  get_trial_details: "followUp.trialDetails",
  get_drug_label: "followUp.drugLabel",
  get_drug_safety: "followUp.drugSafety",
  search_database: "followUp.databaseSearch",
  get_database_record: "followUp.databaseRecord",
};

function activityLabel(activity: FollowUpActivity | null, t: TFunction): string {
  if (activity == null) return t("followUp.thinking");
  if (activity.message != null) return messageText(activity.message);
  if (activity.tool === "search_online")
    return activity.query != null
      ? t("followUp.searchingOnline", { query: activity.query })
      : t("followUp.searchingOnlineAny");
  if (activity.tool === "ingest_papers") return t("followUp.ingesting", { count: activity.papers ?? 1 });
  if (activity.tool === "search_library")
    return activity.query != null ? t("followUp.searching", { query: activity.query }) : t("followUp.searchingAny");
  if (activity.tool === "read_paper") return t("followUp.reading", { count: activity.papers ?? 1 });
  if (activity.tool === "get_paper_details") return t("followUp.details");
  if (activity.tool === "database_guide") return t("followUp.databaseGuide");
  const key = DATABASE_ACTIVITY[activity.tool];
  if (key == null) return t("followUp.thinking");
  if (activity.query == null) return t("followUp.database");
  const source = databaseSourceSchema.safeParse(activity.source);
  return t(key, {
    query: activity.query,
    source: source.success ? DATABASE_SOURCES[source.data].displayName : activity.source,
  });
}
