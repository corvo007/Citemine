import { useState, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, CheckCircle2, CircleSlash, FolderInput, Loader2, Upload, X } from "lucide-react";
import { messageText } from "@/Lib/I18n/Message";
import { summarizeUpload, type PaperUploadState } from "@/Features/Papers/Upload";
import type { LibrarySummary } from "@/Lib/Api/Types";
import { Badge, Button, IconButton, cn } from "@/Components/Ui";
import { LibraryPicker } from "@/Components/LibraryPicker";
import { PaperProgressLines } from "@/Components/PaperProgressLines";
import { LocalModelsProgress } from "@/Features/LocalModels/LocalModelsProgress";

/**
 * Upload PDFs into a chosen library: drop or pick files, follow progress in a compact block below,
 * and view counts by outcome once finished.
 */
export function UploadPanel({
  state,
  onPick,
  onFiles,
  onCancel,
  onDismiss,
  libraries,
  targetLibraryId,
  onTargetChange,
}: {
  state: PaperUploadState;
  /** Opens the page's file picker (one for the side panel and the narrow layout's). */
  onPick: () => void;
  onFiles: (files: File[]) => void;
  onCancel: () => void;
  /** Clear or dismiss the upload status / report. */
  onDismiss: () => void;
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

  const finished = state.result != null && state.done && !state.failed ? state.result : null;
  const isCleanSuccess =
    !state.cancelled &&
    !state.failed &&
    finished != null &&
    finished.ingested > 0 &&
    finished.failed === 0 &&
    finished.duplicates === 0 &&
    finished.abstractOnly === 0 &&
    finished.cancelled === 0;

  return (
    <div data-telemetry-section="papers_upload" className="p-4">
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
          if (state.running) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          if (state.running) return;
          onDrop(event);
        }}
        className={cn(
          "rounded-lg border border-dashed p-3 transition-colors",
          state.running
            ? "border-line bg-surface opacity-60 cursor-not-allowed"
            : dragging
              ? "border-accent bg-accent-soft"
              : "border-line-strong bg-surface",
        )}
      >
        <button
          type="button"
          data-telemetry-id="upload_pick_files"
          onClick={onPick}
          disabled={state.running || !canUpload}
          className="flex w-full flex-col items-center gap-1 rounded-md py-2 text-center hover:bg-surface-2 disabled:cursor-not-allowed"
        >
          <Upload size={18} className="text-muted" />
          <span className="text-sm font-medium text-ink">{t("papers.selectPdf")}</span>
          <span className="text-[11px] text-faint">{t("papers.dropHint")}</span>
        </button>
      </div>
      <LocalModelsProgress className="mt-2.5" />

      {state.running && (
        <div className="mt-2.5 space-y-1.5" role="status">
          <div className="flex items-center gap-2 text-xs text-ink-2">
            <Loader2 size={13} className="shrink-0 animate-spin text-accent" />
            <span className="min-w-0 flex-1 truncate font-medium">
              {state.taskId == null && state.detail != null ? messageText(state.detail) : t("papers.uploadingTitle")}
            </span>
            <Button
              variant="ghost"
              size="xs"
              icon={X}
              disabled={state.cancelled}
              data-telemetry-id="upload_cancel"
              onClick={onCancel}
              className="text-danger"
            >
              {t(state.cancelled ? "papers.stopping" : "papers.cancel")}
            </Button>
          </div>
          {state.cancelError != null && (
            <p role="alert" className="text-xs text-danger">
              {t("papers.cancelFailed", { message: messageText(state.cancelError) })}
            </p>
          )}
          {state.taskId != null && state.detail != null && (
            <div className="truncate text-[11px] text-muted">{messageText(state.detail)}</div>
          )}
          {state.papers.length > 0 && (
            <div className="max-h-24 space-y-0.5 overflow-auto text-[11px] text-muted">
              <PaperProgressLines lines={state.papers.slice(-4)} untitled={t("papers.untitledFile")} />
            </div>
          )}
        </div>
      )}

      {state.failed && (
        <div
          role="alert"
          className="mt-2.5 flex items-start gap-2 rounded-md border border-line bg-surface-2 p-2.5 text-xs text-danger"
        >
          <span className="min-w-0 flex-1">{messageText(state.error ?? { key: "papers.uploadUnknownError" })}</span>
          <IconButton label={t("papers.dismiss")} icon={X} size="xs" onClick={onDismiss} className="shrink-0" />
        </div>
      )}

      {!state.running && !state.failed && isCleanSuccess && finished != null && (
        <div
          role="status"
          className="mt-2.5 flex items-center gap-1.5 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs"
        >
          <CheckCircle2 size={13} className="shrink-0 text-ok" />
          <span className="min-w-0 flex-1 font-medium text-ink">
            {t("papers.imported", {
              ingested: finished.ingested,
              total: finished.total,
            })}
          </span>
          <IconButton label={t("papers.dismiss")} icon={X} size="xs" onClick={onDismiss} className="shrink-0" />
        </div>
      )}

      {!state.running && !state.failed && !isCleanSuccess && (finished != null || (state.cancelled && state.done)) && (
        <div role="status" className="mt-2.5 space-y-1.5 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-ink">
            {state.cancelled ? (
              <CircleSlash size={13} className="shrink-0 text-muted" />
            ) : (finished?.ingested ?? 0) > 0 ? (
              <CheckCircle2 size={13} className="shrink-0 text-ok" />
            ) : (
              <AlertCircle size={13} className="shrink-0 text-warn" />
            )}
            <span className="min-w-0 flex-1">
              {state.cancelled
                ? finished != null
                  ? t("papers.uploadStopped", { ingested: finished.ingested, total: finished.total })
                  : t("papers.uploadCancelled")
                : finished != null
                  ? t("papers.imported", { ingested: finished.ingested, total: finished.total })
                  : ""}
            </span>
            <IconButton label={t("papers.dismiss")} icon={X} size="xs" onClick={onDismiss} className="shrink-0" />
          </div>
          {finished != null && summarizeUpload(finished).length > 0 && (
            <div className="flex flex-wrap gap-1">
              {summarizeUpload(finished).map((item, index) => (
                <Badge key={index} tone={item.tone}>
                  {messageText(item.text)}
                </Badge>
              ))}
            </div>
          )}
          {state.papers.length > 0 && (
            <details className="mt-1">
              <summary className="cursor-pointer text-[11px] text-faint hover:text-muted">{t("papers.log")}</summary>
              <div className="mt-1 max-h-28 space-y-0.5 overflow-auto text-[11px] text-muted">
                <PaperProgressLines lines={state.papers} untitled={t("papers.untitledFile")} />
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
