import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FileDown } from "lucide-react";
import { Button } from "@/components/ui";
import { readError } from "@/lib/errors";
import { messageText, type UiMessage } from "@/lib/i18n/message";
import type { ExportDocument } from "./document";
import { downloadWord } from "./word";

/** "Export Word" for a run; the document is built on click, from the page as it is then. */
export function WordExportButton({
  build,
  disabled,
  size,
}: {
  build: () => { doc: ExportDocument; fileName: string };
  /** The run or a follow-up is still writing. */
  disabled: boolean;
  size?: "xs" | "sm";
}) {
  const { t } = useTranslation();
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  const exportWord = () => {
    const { doc, fileName } = build();
    setExporting(true);
    setError(null);
    void downloadWord(doc, { references: t("search.references") }, fileName)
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
      <Button variant="ghost" size={size} icon={FileDown} loading={exporting} disabled={disabled} onClick={exportWord}>
        {t("export.word")}
      </Button>
    </>
  );
}
