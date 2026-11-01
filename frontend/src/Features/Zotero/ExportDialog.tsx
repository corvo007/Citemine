import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Send } from "lucide-react";
import { Dialog } from "@/Components/Dialog";
import { Button } from "@/Components/Ui";
import { CollectionSelect, WHOLE_LIBRARY } from "./CollectionSelect";
import { useZoteroCollections } from "./useZoteroCollections";
import { useZoteroStatus } from "./useZoteroStatus";
import { useZoteroTask } from "./useZoteroTask";
import { ZoteroStatusLines } from "./ZoteroStatusLines";
import { ZoteroTaskReport } from "./ZoteroTaskReport";

/** The running write, remembered so the page follows it again after a reload (as import and sync are). */
export const ZOTERO_EXPORT_TASK_KEY = "citemine.zoteroExportTaskId";

/** The papers to write: those an answer cites, or those picked in the paper list. */
export interface ZoteroExportRequest {
  paperIds: string[];
  /** Cited sources without a bibliographic item (trials, labels, database records). */
  skipped: number;
}

/**
 * "写入 Zotero": the given papers become Zotero items (matched, not duplicated, when Zotero already
 * has them) in a chosen collection, through the Debug Bridge. Rendered whether open or not, so a
 * write keeps being followed after the dialog is closed or the page reloaded, and its progress or result
 * is there when it reopens (not a second write of the same papers).
 */
export function ZoteroExportDialog({
  request,
  onClose,
}: {
  /** Null while closed. */
  request: ZoteroExportRequest | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const task = useZoteroTask(ZOTERO_EXPORT_TASK_KEY);
  const open = request != null;
  const idle = !task.state.running && !task.state.done;
  const status = useZoteroStatus(open && idle);
  const ready = status.status?.available === true && status.status.bridgeAvailable === true;
  const collections = useZoteroCollections(open && idle && status.status?.available === true);
  const [collectionKey, setCollectionKey] = useState(WHOLE_LIBRARY);

  const close = () => {
    // A finished write has been seen once the dialog closes; a running one keeps going.
    if (task.state.done) task.dismiss();
    onClose();
  };
  const start = () => {
    if (request == null) return;
    task.start({
      action: "export",
      workIds: request.paperIds,
      collectionKey: collectionKey === WHOLE_LIBRARY ? undefined : collectionKey,
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={t("zotero.exportTitle")}
      description={idle ? t("zotero.exportDesc") : undefined}
      footer={
        idle ? (
          <>
            <Button onClick={close}>{t("zotero.cancel")}</Button>
            <Button
              variant="primary"
              icon={Send}
              disabled={!ready || request == null || request.paperIds.length === 0}
              title={ready ? undefined : t("zotero.exportNeedsBridge")}
              onClick={start}
            >
              {t("zotero.startExport")}
            </Button>
          </>
        ) : (
          <Button onClick={close}>{t("zotero.close")}</Button>
        )
      }
    >
      {idle ? (
        <>
          {request != null && (
            <p className="text-ink-2">
              {t("zotero.exportCount", { count: request.paperIds.length })}
              {request.skipped > 0 && ` ${t("zotero.exportSkippedSources", { count: request.skipped })}`}
            </p>
          )}
          <ZoteroStatusLines view={status} bridge />
          <CollectionSelect
            view={collections}
            value={collectionKey}
            onChange={setCollectionKey}
            rootLabel={t("zotero.noCollection")}
            disabled={!ready}
          />
        </>
      ) : (
        <ZoteroTaskReport state={task.state} onCancel={task.cancel} />
      )}
    </Dialog>
  );
}
