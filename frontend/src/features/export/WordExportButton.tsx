import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FileDown } from "lucide-react";
import { Button } from "@/components/ui";
import { readError } from "@/lib/errors";
import type { ExportDocument } from "./document";
import { downloadWord } from "./word";

/** "Export Word" in a run's question bar; the document is built on click, from the page as it is then. */
export function WordExportButton({
  build,
  disabled,
}: {
  build: () => { doc: ExportDocument; fileName: string };
  /** The run or a follow-up is still writing. */
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
        <span className="max-w-48 truncate text-xs text-danger" title={error}>
          {t("export.failed", { message: error })}
        </span>
      )}
      <Button variant="ghost" icon={FileDown} loading={exporting} disabled={disabled} onClick={exportWord}>
        {t("export.word")}
      </Button>
    </>
  );
}
