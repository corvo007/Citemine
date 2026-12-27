import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, FolderInput, RefreshCcw, RefreshCw } from "lucide-react";
import { Dialog } from "@/Components/Dialog";
import { LibraryPicker } from "@/Components/LibraryPicker";
import { Button, IconButton, PanelHeading } from "@/Components/Ui";
import { CollectionSelect, WHOLE_LIBRARY } from "@/Features/Zotero/CollectionSelect";
import { useZoteroCollections } from "@/Features/Zotero/useZoteroCollections";
import { useZoteroStatus, type ZoteroStatusView } from "@/Features/Zotero/useZoteroStatus";
import { useZoteroTask } from "@/Features/Zotero/useZoteroTask";
import { ZoteroStatusLines } from "@/Features/Zotero/ZoteroStatusLines";
import { ZoteroTaskReport } from "@/Features/Zotero/ZoteroTaskReport";
import type { OrderedCollection } from "@/Features/Zotero/Collections";
import type { ZoteroTaskRequest } from "@/Lib/Sse/Stream";
import { defaultTargetLibrary, isDeepResearchLibrary, writePreferredLibraryId } from "@/Lib/Libraries";
import type { LibrarySummary } from "@/Lib/Api/Types";

/** The running import / sync, remembered so the page follows it again after a reload. */
export const ZOTERO_TASK_KEY = "citemine.zoteroTaskId";

type PullMode = "import" | "sync";

interface PullForm {
  mode: PullMode;
  libraryId: string | null;
  /** WHOLE_LIBRARY, a collection key, or null while not chosen. */
  collection: string | null;
  /** The user picked the collection: switching libraries keeps it, rather than the next library's default. */
  collectionChosen: boolean;
}

/**
 * What a library's sync follows: its cursor's collection (or the whole library). Null when it never synced, or
 * when its cursor predates cursors naming their collection (it has no sync time either): the user chooses.
 */
function followedCollection(library: LibrarySummary | undefined): string | null {
  if (library?.zoteroSyncVersion == null || library.zoteroSyncedAt == null) return null;
  return library.zoteroCollectionKey ?? WHOLE_LIBRARY;
}

/**
 * The paper list's Zotero corner: whether Zotero and the Debug Bridge answer, importing a collection
 * into a library, syncing a library again, and the task that is running or has just finished.
 */
export function ZoteroPanel({
  libraries,
  libraryFilter,
  onSettled,
}: {
  libraries: readonly LibrarySummary[];
  /** The library the list is filtered to: the one a sync starts with. */
  libraryFilter: string | null;
  /** An import or sync ended: papers, counts and sync cursors may have changed. */
  onSettled: () => void;
}) {
  const { t } = useTranslation();
  const task = useZoteroTask(ZOTERO_TASK_KEY, onSettled);
  const status = useZoteroStatus();
  const [form, setForm] = useState<PullForm | null>(null);

  const openForm = (mode: PullMode) => {
    status.refresh();
    const filtered = libraries.find((item) => item.id === libraryFilter);
    const libraryId =
      mode === "sync" && filtered != null && !isDeepResearchLibrary(filtered)
        ? filtered.id
        : defaultTargetLibrary(libraries);
    const library = libraries.find((item) => item.id === libraryId);
    setForm({
      mode,
      libraryId,
      collection: mode === "sync" ? followedCollection(library) : null,
      collectionChosen: false,
    });
  };
  const start = (request: ZoteroTaskRequest) => {
    setForm(null);
    task.start(request);
  };

  return (
    <div data-telemetry-section="papers_zotero" className="space-y-2.5 border-t border-line p-4">
      <PanelHeading
        trailing={
          <IconButton
            label={t("zotero.refreshStatus")}
            icon={RefreshCw}
            size="xs"
            disabled={status.checking}
            onClick={status.refresh}
          />
        }
      >
        {t("zotero.title")}
      </PanelHeading>
      <ZoteroStatusLines view={status} bridge foldHint />
      <div className="grid grid-cols-2 gap-2">
        <Button
          size="xs"
          icon={Download}
          disabled={task.state.running}
          data-telemetry-id="zotero_import"
          onClick={() => openForm("import")}
        >
          {t("zotero.import")}
        </Button>
        <Button
          size="xs"
          icon={RefreshCcw}
          disabled={task.state.running}
          data-telemetry-id="zotero_sync"
          onClick={() => openForm("sync")}
        >
          {t("zotero.sync")}
        </Button>
      </div>
      <ZoteroTaskReport state={task.state} onCancel={task.cancel} onDismiss={task.dismiss} />
      <ZoteroPullDialog
        form={form}
        onChange={setForm}
        onClose={() => setForm(null)}
        onStart={start}
        status={status}
        libraries={libraries}
      />
    </div>
  );
}

function ZoteroPullDialog({
  form,
  onChange,
  onClose,
  onStart,
  status,
  libraries,
}: {
  form: PullForm | null;
  onChange: (form: PullForm) => void;
  onClose: () => void;
  onStart: (request: ZoteroTaskRequest) => void;
  status: ZoteroStatusView;
  libraries: readonly LibrarySummary[];
}) {
  const { t } = useTranslation();
  const available = status.status?.available === true;
  const collections = useZoteroCollections(form != null && available);
  const sync = form?.mode === "sync";
  const library = libraries.find((item) => item.id === form?.libraryId);
  // Only what Zotero lists now can be read: not a collection deleted or trashed since the last sync
  const listed =
    form?.collection === WHOLE_LIBRARY || collections.collections.some((item) => item.key === form?.collection);

  const submit = () => {
    if (form?.libraryId == null || form.collection == null || !listed) return;
    const collectionKey = form.collection === WHOLE_LIBRARY ? undefined : form.collection;
    onStart({ action: form.mode, libraryId: form.libraryId, collectionKey });
  };
  const chooseLibrary = (libraryId: string | null) => {
    if (form == null) return;
    if (form.mode === "import") {
      if (libraryId != null) writePreferredLibraryId(libraryId);
      onChange({ ...form, libraryId });
    } else {
      // Until the user picks a collection, the dialog offers the chosen library's own (none when it never
      // synced); a collection the user picked stays, and the sync state says when it is not the library's.
      const next = libraries.find((item) => item.id === libraryId);
      onChange({ ...form, libraryId, collection: form.collectionChosen ? form.collection : followedCollection(next) });
    }
  };

  return (
    <Dialog
      open={form != null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t(sync ? "zotero.syncTitle" : "zotero.importTitle")}
      description={t(sync ? "zotero.syncDesc" : "zotero.importDesc")}
      footer={
        <>
          <Button onClick={onClose}>{t("zotero.cancel")}</Button>
          <Button
            variant="primary"
            icon={sync ? RefreshCcw : Download}
            disabled={!available || form?.libraryId == null || !listed}
            onClick={submit}
          >
            {t(sync ? "zotero.startSync" : "zotero.startImport")}
          </Button>
        </>
      }
    >
      <ZoteroStatusLines view={status} bridge={false} />
      {form != null && (
        <>
          <CollectionSelect
            view={collections}
            value={form.collection}
            onChange={(collection) => onChange({ ...form, collection, collectionChosen: true })}
            rootLabel={t("zotero.wholeLibrary")}
            disabled={!available}
          />
          <div>
            <span className="mb-1 block text-xs font-medium text-ink-2">
              {t(sync ? "zotero.syncLibrary" : "zotero.importTo")}
            </span>
            {libraries.length === 0 ? (
              <p className="text-xs text-muted">{t("zotero.noLibraries")}</p>
            ) : (
              <LibraryPicker
                libraries={libraries}
                value={form.libraryId}
                onChange={chooseLibrary}
                ariaLabel={t(sync ? "zotero.syncLibrary" : "zotero.importTo")}
                icon={FolderInput}
                className="h-9 w-full max-w-none"
              />
            )}
          </div>
          {sync && library != null && (
            <SyncState library={library} collections={collections.collections} chosen={form.collection} />
          )}
        </>
      )}
    </Dialog>
  );
}

function formatSyncTime(iso: string, language: string): string {
  return new Date(iso).toLocaleString(language === "zh" ? "zh-CN" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/** Where a library's sync cursor stands: when it last synced and with which collection. */
function SyncState({
  library,
  collections,
  chosen,
}: {
  library: LibrarySummary;
  collections: readonly OrderedCollection[];
  chosen: string | null;
}) {
  const { t, i18n } = useTranslation();
  const followed = followedCollection(library);
  const collectionName = (key: string | null) =>
    key == null
      ? t("zotero.wholeLibrary")
      : (collections.find((collection) => collection.key === key)?.name ?? t("zotero.unknownCollection", { key }));
  const line =
    library.zoteroSyncedAt != null
      ? t("zotero.lastSynced", {
          time: formatSyncTime(library.zoteroSyncedAt, i18n.language),
          collection: collectionName(library.zoteroCollectionKey),
        })
      : library.zoteroSyncVersion != null
        ? t("zotero.syncedNoTime", { version: library.zoteroSyncVersion })
        : t("zotero.neverSynced");
  return (
    <div className="space-y-1 text-xs leading-5 text-muted" data-testid="zotero-sync-state">
      <p>{line}</p>
      {followed != null && chosen != null && chosen !== followed && (
        <p className="text-warn">{t("zotero.collectionChanged")}</p>
      )}
    </div>
  );
}
