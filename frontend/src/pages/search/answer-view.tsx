import { useTranslation } from "react-i18next";
import { FlaskConical } from "lucide-react";
import { Markdown, type CitationContext } from "@/components/Markdown";
import { Badge, Button } from "@/components/ui";
import { copyExportDocument } from "@/features/export/clipboard";
import { CopyButton } from "@/features/export/CopyButton";
import type { ExportDocument } from "@/features/export/document";
import { messageText } from "@/lib/i18n/message";
import { FollowUpThread, RegenerateButton } from "../followup/FollowUpThread";
import type { useFollowUps } from "../followup/useFollowUps";

/** A quick search's answer under its name, with its actions and the follow-ups asked on it. */
export function AnswerView({
  question,
  runName,
  modeLabel,
  evidenceCount,
  paperCount,
  elapsed,
  cancelled,
  answer,
  citations,
  streaming,
  finished,
  runKey,
  answerDocument,
  followUps,
  onRegenerate,
  onDeepResearch,
}: {
  question: string;
  runName: string;
  modeLabel: string;
  evidenceCount: number;
  paperCount: number;
  /** Shown once the run has finished. */
  elapsed: string | null;
  cancelled: boolean;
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
}) {
  const { t } = useTranslation();
  return (
    <div className="max-w-[72ch]">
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
          {t("search.cancelledPartial")}
        </div>
      )}
      <Markdown content={answer} citations={citations} />
      {streaming && <span className="cursor-blink" />}
      {finished && (
        <div className="mt-3 flex flex-wrap items-center gap-1">
          <CopyButton
            key={runKey}
            label={t("search.copyAnswer")}
            write={() => copyExportDocument(answerDocument(answer), { references: t("search.references") })}
          />
          <RegenerateButton dropsTurns={followUps.turns.length} onRegenerate={onRegenerate} disabled={followUps.running} />
          <Button size="xs" variant="ghost" icon={FlaskConical} onClick={() => onDeepResearch(question)}>
            {t("search.toDeepResearch")}
          </Button>
        </div>
      )}
      <FollowUpThread
        turns={followUps.turns}
        renderAnswer={(turn) => <Markdown content={turn.answer} citations={citations} />}
        copyDocument={(turn) => answerDocument(turn.answer)}
        onRegenerate={followUps.regenerate}
        busy={followUps.running}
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
