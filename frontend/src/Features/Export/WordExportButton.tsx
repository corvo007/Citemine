import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FileDown } from "lucide-react";
import { Button } from "@/Components/Ui";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import type { ExportDocument } from "./Document";
import { downloadWord } from "./Word";
import { clientKind, trackClientEvent, type ExportSurface } from "@/Features/Telemetry/Telemetry";

/** "Export Word" for a run; the document is built on click, from the page as it is then. */
export function WordExportButton({
  build,
  disabled,
  size,
  compact = false,
  surface,
}: {
  build: () => { doc: ExportDocument; fileName: string };
  /** What is exported, for the usage statistics (only that an export happened). */
  surface: ExportSurface;
  /** The run or a follow-up is still writing. */
  disabled: boolean;
  size?: "xs" | "sm";
  /** On a phone only the icon shows. */
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  const exportWord = () => {
    const { doc, fileName } = build();
    setExporting(true);
    setError(null);
    void downloadWord(doc, { references: t("search.references") }, fileName)
      .then(() =>
        trackClientEvent({ event: "export_completed", properties: { format: "word", surface, client: clientKind() } }),
      )
      .catch((err: unknown) => setError(readError(err)))
      .finally(() => setExporting(false));
  };
  return (
    <>
      {error != null && (
        <span className="max-w-48 truncate text-xs text-danger" title={messageText(error)}>
          {t("export.failed", { message: messageText(error) })}
        </span>
      )}
      <Button
        variant="ghost"
        size={size}
        icon={FileDown}
        loading={exporting}
        disabled={disabled}
        compact={compact}
        onClick={exportWord}
      >
        {t("export.word")}
      </Button>
    </>
  );
}
