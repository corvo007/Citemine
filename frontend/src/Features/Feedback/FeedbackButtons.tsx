import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { Dialog } from "@/Components/Dialog";
import { Button, IconButton, cn } from "@/Components/Ui";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { ApiError, api } from "@/Lib/Api/Client";
import { asRecord } from "@/Lib/Records";
import {
  FEEDBACK_NOT_QUEUED,
  feedbackDownTagSchema,
  feedbackUpTagSchema,
  type Feedback,
  type FeedbackRating,
  type FeedbackTag,
} from "@/Types/Feedback";

const TAGS: Record<FeedbackRating, readonly FeedbackTag[]> = {
  up: feedbackUpTagSchema.options,
  down: feedbackDownTagSchema.options,
};

/**
 * 👍 / 👎 under an answer, a report or a follow-up turn. A thumb opens a form with reasons and a comment;
 * sending stores the rating and sends it with the run (question, evidence and answer) to the developers.
 * This works whether diagnostic data is on or off: the user decides here. `current` is the stored
 * rating, shown pressed; rating again replaces it.
 */
export function FeedbackButtons({
  queryId,
  followUpId,
  current,
  onSaved,
}: {
  queryId: string;
  followUpId?: string;
  current: Feedback | null;
  onSaved: (feedback: Feedback) => void;
}) {
  const { t } = useTranslation();
  const [rating, setRating] = useState<FeedbackRating | null>(null);
  const [tags, setTags] = useState<FeedbackTag[]>([]);
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);

  const open = (next: FeedbackRating) => {
    setRating(next);
    setTags(current?.rating === next ? current.tags : []);
    setComment(current?.rating === next ? (current.comment ?? "") : "");
    setError(null);
  };
  const toggle = (tag: FeedbackTag) =>
    setTags((chosen) => (chosen.includes(tag) ? chosen.filter((other) => other !== tag) : [...chosen, tag]));

  const send = () => {
    if (rating == null) return;
    setSending(true);
    setError(null);
    api
      .submitFeedback({
        queryId,
        ...(followUpId != null && { followUpId }),
        rating,
        tags,
        ...(comment.trim().length > 0 && { comment: comment.trim() }),
      })
      .then((saved) => {
        onSaved(saved);
        setRating(null);
      })
      .catch((err: unknown) =>
        setError(
          err instanceof ApiError && asRecord(err.payload)["code"] === FEEDBACK_NOT_QUEUED
            ? { key: "feedback.notQueued" }
            : readError(err),
        ),
      )
      .finally(() => setSending(false));
  };

  return (
    <>
      <IconButton
        label={t("feedback.up")}
        icon={ThumbsUp}
        size="xs"
        data-telemetry-id="feedback_thumbs_up"
        className={cn(current?.rating === "up" && "text-accent-ink")}
        aria-pressed={current?.rating === "up"}
        onClick={() => open("up")}
      />
      <IconButton
        label={t("feedback.down")}
        icon={ThumbsDown}
        size="xs"
        data-telemetry-id="feedback_thumbs_down"
        className={cn(current?.rating === "down" && "text-danger")}
        aria-pressed={current?.rating === "down"}
        onClick={() => open("down")}
      />
      <Dialog
        open={rating != null}
        onOpenChange={(next) => {
          if (!next) setRating(null);
        }}
        title={t(rating === "up" ? "feedback.titleUp" : "feedback.titleDown")}
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setRating(null)} disabled={sending}>
              {t("common.cancel")}
            </Button>
            <Button size="sm" variant="primary" data-telemetry-id="feedback_submit" onClick={send} loading={sending}>
              {t("feedback.send")}
            </Button>
          </>
        }
      >
        {rating != null && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("feedback.reasons")}>
            {TAGS[rating].map((tag) => {
              const chosen = tags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={chosen}
                  onClick={() => toggle(tag)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs transition-colors",
                    chosen
                      ? "border-accent/50 bg-accent-soft text-accent-ink"
                      : "border-line text-ink-2 hover:bg-surface-2",
                  )}
                >
                  {t(`feedback.tag.${tag}`)}
                </button>
              );
            })}
          </div>
        )}
        <textarea
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          maxLength={4000}
          rows={3}
          placeholder={t("feedback.commentPlaceholder")}
          aria-label={t("feedback.comment")}
          className="w-full resize-y rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-accent focus:outline-none"
        />
        <p className="text-xs leading-relaxed text-muted">{t("feedback.disclosure")}</p>
        {error != null && <p className="text-xs text-danger">{messageText(error)}</p>}
      </Dialog>
    </>
  );
}
