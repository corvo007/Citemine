import { useTranslation } from "react-i18next";
import { Plus, Search, Square } from "lucide-react";
import { RunHeader } from "@/components/RunHeader";
import { Button, StatTile } from "@/components/ui";
import { buildCitedDocument, followUpParts, headedBy } from "@/features/export/document";
import { exportFileName, formatDay } from "@/features/export/download";
import { WordExportButton } from "@/features/export/WordExportButton";
import type { EvidenceEvent } from "@/stores/queryStore";
import type { FollowUpTurn } from "@/pages/followup/turn";

const clip = (text: string, length: number): string =>
  [...text].length > length ? `${[...text].slice(0, length - 1).join("")}…` : text;

/** The loaded quick search's question bar: mode and scope folded, run details opened, and the run's actions. */
export function SearchRunHeader({
  question,
  modeLabel,
  scopeLabel,
  ingestLabel,
  elapsed,
  running,
  onCancel,
  onNewSearch,
  answer,
  followUps,
  evidence,
  exportDisabled,
}: {
  question: string;
  modeLabel: string;
  scopeLabel: string;
  /** Where online papers go; null when the search does not ingest. */
  ingestLabel: string | null;
  elapsed: string | null;
  running: boolean;
  onCancel: () => void;
  onNewSearch: () => void;
  /** What "Export Word" writes: the answer, its finished follow-ups and one reference list for both. */
  answer: string;
  followUps: readonly FollowUpTurn[];
  evidence: readonly EvidenceEvent[];
  exportDisabled: boolean;
}) {
  const { t } = useTranslation();
  const buildExport = () => {
    const now = new Date();
    const doc = buildCitedDocument({
      parts: [
        { heading: null, quote: null, text: answer },
        ...followUpParts(followUps, (asked) => t("export.followUpHeading", { question: asked })),
      ],
      evidence,
    });
    return {
      doc: headedBy(doc, question, `CiteMine · ${formatDay(now)} · ${modeLabel} · ${clip(scopeLabel, 30)}`),
      fileName: exportFileName(question, "docx", now),
    };
  };
  return (
    <RunHeader
      icon={Search}
      question={question}
      placeholder={t("search.question")}
      summary={`${modeLabel} · ${scopeLabel}`}
      details={
        <>
          <StatTile label={t("search.mode")} value={modeLabel} className="py-1.5" />
          <StatTile
            label={t("search.scope")}
            value={<span className="block max-w-56 truncate">{scopeLabel}</span>}
            hint={scopeLabel}
            className="py-1.5"
          />
          {ingestLabel != null && (
            <StatTile
              label={t("search.ingestTo")}
              value={<span className="block max-w-56 truncate">{ingestLabel}</span>}
              className="py-1.5"
            />
          )}
          {elapsed != null && <StatTile label={t("search.elapsed")} value={elapsed} className="py-1.5" />}
        </>
      }
      actions={
        running ? (
          <Button variant="secondary" icon={Square} onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        ) : (
          <>
            <WordExportButton build={buildExport} disabled={exportDisabled} />
            <Button variant="soft" icon={Plus} onClick={onNewSearch}>
              {t("search.newSearch")}
            </Button>
          </>
        )
      }
    />
  );
}
