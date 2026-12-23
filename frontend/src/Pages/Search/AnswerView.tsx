import { memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { FlaskConical } from "lucide-react";
import { Markdown, type CitationContext } from "@/Components/Markdown";
import { SourceCheckNote } from "@/Components/SourceCheckNote";
import { Badge, Button } from "@/Components/Ui";
import { copyExportDocument } from "@/Features/Export/Clipboard";
import { CopyButton } from "@/Features/Export/CopyButton";
import type { ExportDocument } from "@/Features/Export/Document";
import { messageText } from "@/Lib/I18n/Message";
import { stripLeadingTitle } from "@/Lib/Outline";
import { RunFeedback } from "@/Features/Feedback/RunFeedback";
import type { FeedbackState } from "@/Features/Feedback/useFeedback";
import { useQueryStore } from "@/Stores/QueryStore";
import { FollowUpThread, RegenerateButton } from "../FollowUp/FollowUpThread";
import type { useFollowUps } from "../FollowUp/useFollowUps";

export interface AnswerViewProps {
  question: string;
  runName: string;
  modeLabel: string;
  evidenceCount: number;
  paperCount: number;
  /** Shown once the run has finished. */
  elapsed: string | null;
  cancelled: boolean;
  /** The backend stopped the run (it restarted mid-run); the user did not cancel it. */
  interrupted: boolean;
  answer: string;
  citations: CitationContext;
  streaming: boolean;
  finished: boolean;
  /** Keys the copy button, so another run's answer does not show this one's copy result. */
  runKey: string;
  answerDocument: (text: string) => ExportDocument;
  followUps: ReturnType<typeof useFollowUps>;
  onRegenerate: () => void;
  onDeepResearch: (question: string) => void;
  /** The run's ratings: the answer and each follow-up turn can be rated. */
  feedback: FeedbackState;
  /** A list-only search followed up on: no answer, only a note pointing at the evidence column. */
  listOnly?: boolean;
}

/** A quick search's answer (or, list-only, a note) under its name, with its actions and the follow-ups asked on it. */
export function AnswerView({
  question,
  runName,
  modeLabel,
  evidenceCount,
  paperCount,
  elapsed,
  cancelled,
  interrupted,
  answer,
  citations,
  streaming,
  finished,
  runKey,
  answerDocument,
  followUps,
  onRegenerate,
  onDeepResearch,
  feedback,
  listOnly = false,
}: AnswerViewProps) {
  const { t } = useTranslation();
  return (
    <div data-telemetry-section="search_answer" className="w-full">
      <header className="mb-5 border-b border-line pb-4">
        <h1 className="whitespace-pre-line font-serif text-xl font-semibold leading-snug tracking-tight text-ink">
          {runName}
        </h1>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
          <Badge tone="neutral">{modeLabel}</Badge>
          <span>{t("search.evidenceSummary", { chunks: evidenceCount, papers: paperCount })}</span>
          {finished && elapsed != null && <span>· {elapsed}</span>}
        </div>
      </header>
      {cancelled && (
        <div className="mb-4 rounded-md border border-warn/30 bg-warn-soft px-3 py-2 text-xs text-warn">
          {t(interrupted ? "search.interruptedPartial" : "search.cancelledPartial")}
        </div>
      )}
      {listOnly ? (
        <p className="text-sm text-muted">{t("search.listOnlyThread")}</p>
      ) : (
        <Markdown content={answer} citations={citations} />
      )}
      {streaming && <span className="cursor-blink" />}
      {finished && (
        <div className="mt-3 flex flex-wrap items-center gap-1">
          {!listOnly && (
            <CopyButton
              key={runKey}
              surface="answer"
              label={t("search.copyAnswer")}
              write={() => copyExportDocument(answerDocument(answer), { references: t("search.references") })}
            />
          )}
          <RegenerateButton
            dropsTurns={followUps.turns.length}
            onRegenerate={onRegenerate}
            disabled={followUps.running}
            label={listOnly ? t("search.rerun") : undefined}
          />
          <Button size="xs" variant="ghost" icon={FlaskConical} onClick={() => onDeepResearch(question)}>
            {t("search.toDeepResearch")}
          </Button>
          {!listOnly && (
            <span className="ml-auto flex items-center gap-2 pl-2">
              <SourceCheckNote />
              <RunFeedback feedback={feedback} />
            </span>
          )}
        </div>
      )}
      <FollowUpThread
        turns={followUps.turns}
        renderAnswer={(turn) => <Markdown content={turn.answer} citations={citations} />}
        copyDocument={(turn) => answerDocument(turn.answer)}
        onRegenerate={followUps.regenerate}
        busy={followUps.running}
        feedback={feedback}
        onDeepResearch={(turn) => onDeepResearch(`${turn.question}\n\n${t("followUp.drContext", { question })}`)}
      />
      {followUps.loadError != null && (
        <p className="mt-4 text-xs text-danger">
          {t("followUp.loadFailed", { message: messageText(followUps.loadError) })}
        </p>
      )}
    </div>
  );
}

/**
 * Store-connected answer view: isolates the streaming `answer` subscription here so `answer_delta`
 * chunks do not re-render `SearchPage` or `EvidencePanel`.
 */
export const ConnectedAnswerView = memo(function ConnectedAnswerView(props: Omit<AnswerViewProps, "answer">) {
  const answer = useQueryStore((s) => s.answer);
  const answerBody = useMemo(() => stripLeadingTitle(answer), [answer]);
  return <AnswerView {...props} answer={answerBody} />;
});
