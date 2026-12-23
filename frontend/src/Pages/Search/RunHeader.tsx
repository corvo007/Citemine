import { useTranslation } from "react-i18next";
import { Plus, Search, Square } from "lucide-react";
import { RunHeader } from "@/Components/RunHeader";
import { Button, StatTile } from "@/Components/Ui";
import type { ExportDocument } from "@/Features/Export/Document";
import { WordExportButton } from "@/Features/Export/WordExportButton";

/** The loaded quick search's question bar: mode and scope folded, run details opened, and the run's actions. */
export function SearchRunHeader({
  question,
  title,
  modeLabel,
  scopeLabel,
  preferenceLabel,
  ingestLabel,
  elapsed,
  running,
  onCancel,
  onNewSearch,
  buildExport,
  exportDisabled,
}: {
  question: string;
  title: string | null;
  modeLabel: string;
  scopeLabel: string;
  /** The paper preference the run used; null for balanced, the default. */
  preferenceLabel: string | null;
  /** Where online papers go; null when the search does not ingest. */
  ingestLabel: string | null;
  elapsed: string | null;
  running: boolean;
  onCancel: () => void;
  onNewSearch: () => void;
  /** What "Export Word" writes, built on click. */
  buildExport: () => { doc: ExportDocument; fileName: string };
  exportDisabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <RunHeader
      icon={Search}
      question={question}
      title={title}
      placeholder={t("search.question")}
      summary={[modeLabel, scopeLabel, ...(preferenceLabel != null ? [preferenceLabel] : [])].join(" · ")}
      details={
        <>
          <StatTile label={t("search.mode")} value={modeLabel} className="py-1.5" />
          <StatTile
            label={t("search.scope")}
            value={<span className="block max-w-56 truncate">{scopeLabel}</span>}
            hint={scopeLabel}
            className="py-1.5"
          />
          {preferenceLabel != null && (
            <StatTile label={t("search.preference")} value={preferenceLabel} className="py-1.5" />
          )}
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
          <Button variant="secondary" icon={Square} compact onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        ) : (
          <>
            <WordExportButton surface="answer" build={buildExport} disabled={exportDisabled} compact />
            <Button variant="soft" icon={Plus} compact onClick={onNewSearch}>
              {t("search.newSearch")}
            </Button>
          </>
        )
      }
    />
  );
}
