import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
import { SourceInspector } from "@/components/SourceInspector";
import type { NoteSource } from "./note-sources";
import { ReferenceInspector } from "@/components/ReferenceInspector";

/**
 * Drawer body for a source a note names: the report's reference entry when the report cites it,
 * otherwise the passage (or paper) the run read. `onBack` returns to the notes it was opened from.
 */
export function NoteSourcePanel({ source, onBack }: { source: NoteSource; onBack?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-4">
      {onBack != null && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
        >
          <ArrowLeft size={12} />
          {t("drNotes.back")}
        </button>
      )}
      {source.view.kind === "reference" ? (
        <ReferenceInspector reference={source.view.reference} />
      ) : (
        <SourceInspector source={source.view.source}>
          {source.refNum == null && <p className="text-xs text-faint">{t("drNotes.notInReport")}</p>}
        </SourceInspector>
      )}
    </div>
  );
}
