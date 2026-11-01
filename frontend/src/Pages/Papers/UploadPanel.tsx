import { useState, type ChangeEvent, type DragEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { FolderInput, Loader2, Upload, X } from "lucide-react";
import { messageText } from "@/Lib/I18n/Message";
import { summarizeUpload, type PaperUploadState } from "@/Features/Papers/Upload";
import type { LibrarySummary } from "@/Lib/Api/Types";
import { Badge, Button, cn } from "@/Components/Ui";
import { LibraryPicker } from "@/Components/LibraryPicker";
import { PaperProgressLines } from "@/Components/PaperProgressLines";

/**
 * Upload PDFs into a chosen library: drop or pick files, follow each file's line while they are read,
 * then the counts by outcome (ingested, already in the library, abstract only, failed) and every
 * file's line, a failure with its reason.
 */
export function UploadPanel({
  state,
  fileInputRef,
  onFiles,
  onCancel,
  libraries,
  targetLibraryId,
  onTargetChange,
}: {
  state: PaperUploadState;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onFiles: (files: File[]) => void;
  onCancel: () => void;
  libraries: readonly LibrarySummary[];
  /** Where uploaded PDFs are tagged; null when no library exists yet. */
  targetLibraryId: string | null;
  onTargetChange: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const canUpload = libraries.length === 0 || targetLibraryId != null;
  const [dragging, setDragging] = useState(false);
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    onFiles(Array.from(event.dataTransfer.files));
  };
  const onSelect = (event: ChangeEvent<HTMLInputElement>) => {
    onFiles(Array.from(event.target.files ?? []));
    event.target.value = "";
  };
  const finished = state.result != null && state.done && !state.failed ? state.result : null;

  return (
    <div className="p-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="hidden"
        onChange={onSelect}
      />
      {libraries.length > 0 && (
        <div className="mb-2">
          <LibraryPicker
            libraries={libraries}
            value={targetLibraryId}
            onChange={onTargetChange}
            disabled={state.running}
            ariaLabel={t("papers.uploadTo")}
            icon={FolderInput}
            className="w-full max-w-none"
          />
        </div>
      )}
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "rounded-lg border border-dashed p-3 transition-colors",
          dragging ? "border-accent bg-accent-soft" : "border-line-strong bg-surface",
        )}
      >
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={state.running || !canUpload}
          className="flex w-full flex-col items-center gap-1 rounded-md py-2 text-center hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {state.running ? (
            <Loader2 size={18} className="animate-spin text-accent" />
          ) : (
            <Upload size={18} className="text-muted" />
          )}
          <span className="text-sm font-medium text-ink">
            {state.running ? t("papers.uploadingTitle") : t("papers.selectPdf")}
          </span>
          <span className="text-[11px] text-faint">{t("papers.dropHint")}</span>
        </button>
        {state.running && state.detail != null && (
          <div className="mt-2 truncate text-xs text-muted">{messageText(state.detail)}</div>
        )}
        {finished != null && (
          <div role="status" className="mt-2 space-y-1.5">
            <div className={cn("text-xs font-medium", finished.ingested > 0 ? "text-ok" : "text-ink-2")}>
              {t(state.cancelled ? "papers.uploadStopped" : "papers.imported", {
                ingested: finished.ingested,
                total: finished.total,
              })}
            </div>
            {summarizeUpload(finished).length > 0 && (
              <div className="flex flex-wrap gap-1">
                {summarizeUpload(finished).map((item, index) => (
                  <Badge key={index} tone={item.tone}>
                    {messageText(item.text)}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        )}
        {state.cancelled && state.done && finished == null && !state.failed && (
          <div className="mt-2 text-xs text-muted">{t("papers.uploadCancelled")}</div>
        )}
        {state.cancelError != null && (
          <p role="alert" className="mt-2 text-xs text-danger">
            {t("papers.cancelFailed", { message: messageText(state.cancelError) })}
          </p>
        )}
        {state.failed && (
          <div className="mt-2 text-xs text-danger">{messageText(state.error ?? { key: "papers.uploadUnknownError" })}</div>
        )}
        {state.running && (
          <Button
            variant="ghost"
            size="xs"
            icon={X}
            disabled={state.cancelled}
            onClick={onCancel}
            className="mt-1 text-danger"
          >
            {t(state.cancelled ? "papers.stopping" : "papers.cancel")}
          </Button>
        )}
        {state.papers.length > 0 && (
          <div className="mt-2 max-h-32 space-y-0.5 overflow-auto border-t border-line pt-2 text-[11px] text-muted">
            <PaperProgressLines
              lines={state.running ? state.papers.slice(-4) : state.papers}
              untitled={t("papers.untitledFile")}
            />
          </div>
        )}
      </div>
    </div>
  );
}
