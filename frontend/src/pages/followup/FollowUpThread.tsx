import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Check, Copy, CornerDownRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui";
import type { FollowUpActivity, FollowUpTurn } from "./turn";

/**
 * The follow-up turns under an answer or report. The page renders each answer (it knows which
 * citations resolve) and what a copy of it contains.
 */
export function FollowUpThread({
  turns,
  renderAnswer,
  copyText,
}: {
  turns: FollowUpTurn[];
  renderAnswer: (turn: FollowUpTurn) => ReactNode;
  copyText: (turn: FollowUpTurn) => string;
}) {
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
          renderAnswer={renderAnswer}
          copyText={copyText}
        />
      ))}
    </>
  );
}

function TurnView({
  turn,
  renderAnswer,
  copyText,
  ref,
}: {
  turn: FollowUpTurn;
  renderAnswer: (turn: FollowUpTurn) => ReactNode;
  copyText: (turn: FollowUpTurn) => string;
  ref?: React.Ref<HTMLElement>;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(copyText(turn)).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };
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
          {t("followUp.failed", { message: turn.error ?? "" })}
        </div>
      )}
      {turn.status === "cancelled" && (
        <div className="mt-3 rounded-md border border-warn/30 bg-warn-soft px-3 py-2 text-xs text-warn">
          {turn.answer.length > 0 ? t("followUp.cancelledPartial") : t("followUp.cancelled")}
        </div>
      )}
      {turn.status === "done" && (
        <div className="mt-3 flex items-center gap-1">
          <Button size="xs" variant="ghost" icon={copied ? Check : Copy} onClick={copy}>
            {copied ? t("search.copied") : t("followUp.copy")}
          </Button>
        </div>
      )}
    </section>
  );
}

function activityLabel(activity: FollowUpActivity | null, t: TFunction): string {
  if (activity == null) return t("followUp.thinking");
  if (activity.tool === "search_library")
    return activity.query != null ? t("followUp.searching", { query: activity.query }) : t("followUp.searchingAny");
  if (activity.tool === "read_paper") return t("followUp.reading", { count: activity.papers ?? 1 });
  if (activity.tool === "get_paper_details") return t("followUp.details");
  return t("followUp.thinking");
}
