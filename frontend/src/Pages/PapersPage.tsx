import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Virtuoso } from "react-virtuoso";
import { Database, Filter, Library, Loader2, RefreshCw, Search, SortAsc, SortDesc, Upload } from "lucide-react";
import { buildPaperListParams } from "@/Features/Papers/Params";
import {
  initialPaperUploadState,
  lostPaperUpload,
  reducePaperUploadEvent,
  type PaperUploadState,
} from "@/Features/Papers/Upload";
import { api, ApiError } from "@/Lib/Api/Client";
import { isDemoMode } from "@/Lib/Demo";
import { reconnectPaperUpload, streamPaperUpload } from "@/Lib/Sse/Stream";
import { useLibraryStore } from "@/Stores/LibraryStore";
import type {
  PaperChunk,
  PaperFullTextFilter,
  PaperMetadata,
  PaperRelationResponse,
  PaperSortBy,
  PaperSortDir,
  PaperStatsResponse,
  RelatedPaper,
} from "@/Lib/Api/Types";
import { PaperDetail, relationFailure, type RelationFailure } from "./Papers/Detail";
import { EmptyPapers, ListFailed, ListFooter, ListLoading, PaperRow, StatsStrip } from "./Papers/List";
import { UploadPanel } from "./Papers/UploadPanel";
import { SelectionBar, SelectionToggle, usePaperSelection } from "./Papers/Selection";
import { ZoteroPanel } from "./Papers/ZoteroPanel";
import { ZoteroExportDialog, type ZoteroExportRequest } from "@/Features/Zotero/ExportDialog";
import { LibraryPicker } from "@/Components/LibraryPicker";
import { defaultTargetLibrary, libraryNameMap, writePreferredLibraryId } from "@/Lib/Libraries";
import { Segmented, CHUNK_WINDOW } from "./Papers/Shared";
import { IconButton } from "@/Components/Ui";
import { isAbortLike, readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import {
  buildDemoChunks,
  buildDemoStats,
  DEMO_PAPERS,
  DEMO_RELATED,
  filterDemoPapers,
  runDemoUpload,
} from "./Papers/Demo";

const PAGE_SIZE = 100;
const UPLOAD_TASK_KEY = "citemine.uploadTaskId";

const SORT_OPTIONS: Array<{ value: PaperSortBy; labelKey: string }> = [
  { value: "year", labelKey: "papers.sortYear" },
  { value: "citationCount", labelKey: "papers.sortCitation" },
  { value: "impactFactor", labelKey: "papers.sortIf" },
  { value: "title", labelKey: "papers.sortTitle" },
];

export function PapersPage() {
  const { t } = useTranslation();
  const demo = isDemoMode();
  const { libraries, load: loadLibraries } = useLibraryStore();
  const libraryNames = useMemo(() => libraryNameMap(libraries), [libraries]);
  // The list spans every library unless filtered; uploads go to a chosen target library.
  const [libraryFilter, setLibraryFilter] = useState<string | null>(null);
  const [targetLibraryId, setTargetLibraryId] = useState<string | null>(null);
  useEffect(() => {
    if (targetLibraryId == null && libraries.length > 0) setTargetLibraryId(defaultTargetLibrary(libraries));
  }, [libraries, targetLibraryId]);
  const [papers, setPapers] = useState<PaperMetadata[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<PaperStatsResponse | null>(null);
  const [q, setQ] = useState("");
  const [fullText, setFullText] = useState<PaperFullTextFilter>("all");
  const [sortBy, setSortBy] = useState<PaperSortBy>("year");
  const [sortDir, setSortDir] = useState<PaperSortDir>("desc");
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<UiMessage | null>(null);
  const [selected, setSelected] = useState<PaperMetadata | null>(null);
  const [detailError, setDetailError] = useState<UiMessage | null>(null);
  const [chunks, setChunks] = useState<PaperChunk[]>([]);
  const [chunksLoading, setChunksLoading] = useState(false);
  const [chunkStart, setChunkStart] = useState(0);
  const [relationTab, setRelationTab] = useState<"chunks" | "references" | "citations" | "similar">("chunks");
  const [relations, setRelations] = useState<Record<"references" | "citations" | "similar", RelatedPaper[] | null>>({
    references: null,
    citations: null,
    similar: null,
  });
  const [relationsLoading, setRelationsLoading] = useState(false);
  const [relationError, setRelationError] = useState<RelationFailure | null>(null);
  const [relationAttempt, setRelationAttempt] = useState(0);
  const [uploadState, setUploadState] = useState<PaperUploadState>(initialPaperUploadState);
  const uploadControllerRef = useRef<AbortController | null>(null);
  const uploadTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // A selection is of the list on screen: another library, search or full-text filter starts it empty
  const selection = usePaperSelection(JSON.stringify([libraryFilter, q.trim(), fullText]));
  const [zoteroExport, setZoteroExport] = useState<ZoteroExportRequest | null>(null);

  // Read on every visit: libraries come and go elsewhere (another tab, an MCP agent, a DR run).
  useEffect(() => {
    if (!demo) void loadLibraries();
  }, [demo, loadLibraries]);

  const loadStats = useCallback(async () => {
    if (demo) {
      setStats(buildDemoStats(DEMO_PAPERS));
      return;
    }
    try {
      setStats(await api.getPaperStats(libraryFilter ?? undefined));
    } catch (error) {
      setStats(null);
      setListError(readError(error));
    }
  }, [demo, libraryFilter]);

  // A first page starts a new list; a page of an earlier list (another library or filter) that
  // answers late is dropped rather than appended to this one.
  const listRequest = useRef(0);
  const fetchPapers = useCallback(
    async (offset: number) => {
      const request = offset === 0 ? ++listRequest.current : listRequest.current;
      setLoading(true);
      setListError(null);
      const filters = { libraryId: libraryFilter, q, fullText, sortBy, sortDir, limit: PAGE_SIZE, offset };
      try {
        const result = demo
          ? filterDemoPapers(DEMO_PAPERS, filters)
          : await api.listPapers(buildPaperListParams(filters));
        if (request !== listRequest.current) return;
        setPapers((current) => (offset === 0 ? result.papers : [...current, ...result.papers]));
        setTotal(result.total);
      } catch (error) {
        if (request === listRequest.current) setListError(readError(error));
      } finally {
        if (request === listRequest.current) setLoading(false);
      }
    },
    [demo, fullText, libraryFilter, q, sortBy, sortDir],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchPapers(0);
      void loadStats();
    }, 120);
    return () => clearTimeout(timer);
  }, [fetchPapers, loadStats]);

  // What changes papers (an upload, an import or sync, a removal) changes the libraries' paper counts
  // the pickers show too: a refresh reads the list, the stats and the libraries.
  const refresh = useCallback(() => {
    void fetchPapers(0);
    void loadStats();
    if (!demo) void loadLibraries();
  }, [demo, fetchPapers, loadLibraries, loadStats]);

  useEffect(() => {
    setSelected(null);
    setChunks([]);
    setChunkStart(0);
  }, [libraryFilter]);

  const openPaper = useCallback(
    async (paper: PaperMetadata) => {
      setSelected(paper);
      setDetailError(null);
      setChunks([]);
      setChunkStart(0);
      setRelationTab("chunks");
      setRelations({ references: null, citations: null, similar: null });
      if (demo) return;
      try {
        // The detail endpoint has no library tags; keep the ones the list row carried.
        setSelected({ ...(await api.getPaper(paper.paperId)), libraryIds: paper.libraryIds });
      } catch (error) {
        setDetailError(readError(error));
      }
    },
    [demo],
  );

  const loadChunks = useCallback(
    async (paper: PaperMetadata, start: number) => {
      if (demo) {
        setChunks(buildDemoChunks(paper, start));
        return;
      }
      setChunksLoading(true);
      setDetailError(null);
      try {
        const result = await api.readPaper({
          paperId: paper.paperId,
          startChunk: start,
          endChunk: start + CHUNK_WINDOW - 1,
        });
        setChunks(result.chunks);
      } catch (error) {
        setDetailError(readError(error));
      } finally {
        setChunksLoading(false);
      }
    },
    [demo],
  );

  useEffect(() => {
    // An abstract-only paper has no body indexed: there are no passages to read.
    if (selected == null || relationTab !== "chunks" || selected.fulltextSource === "abstract_only") return;
    void loadChunks(selected, chunkStart);
  }, [chunkStart, loadChunks, relationTab, selected]);

  useEffect(() => {
    if (selected == null || relationTab === "chunks" || relations[relationTab] != null) return;
    if (demo) {
      setRelations((current) => ({ ...current, [relationTab]: DEMO_RELATED }));
      return;
    }
    setRelationsLoading(true);
    setRelationError(null);
    const request: Promise<PaperRelationResponse> =
      relationTab === "similar"
        ? api.getSimilarPapers(selected.paperId, 10)
        : api.getPaperReferences(selected.paperId, relationTab, 20);
    void request
      .then((result) => setRelations((current) => ({ ...current, [relationTab]: result.papers })))
      .catch((error) => setRelationError(relationFailure(error)))
      .finally(() => setRelationsLoading(false));
  }, [demo, relationAttempt, relationTab, relations, selected]);

  const applyUploadEvent = useCallback((event: { type: string; data: unknown }) => {
    setUploadState((current) => reducePaperUploadEvent(current, event));
  }, []);

  // An upload that ended with a result changed papers and counts, stopped part-way or not; once per upload.
  const refreshedUpload = useRef<PaperUploadState["result"]>(null);
  useEffect(() => {
    if (!uploadState.done || uploadState.result == null || refreshedUpload.current === uploadState.result) return;
    refreshedUpload.current = uploadState.result;
    refresh();
  }, [refresh, uploadState.done, uploadState.result]);

  // Persist the in-flight upload taskId so progress can be resumed after navigation/refresh; forget
  // it once the upload has ended, not when this page only lost its stream (as a reload does).
  useEffect(() => {
    if (demo) return;
    if (uploadState.taskId != null && !uploadState.done) {
      localStorage.setItem(UPLOAD_TASK_KEY, uploadState.taskId);
    } else if (uploadState.done && !uploadState.lost) {
      localStorage.removeItem(UPLOAD_TASK_KEY);
    }
  }, [demo, uploadState.taskId, uploadState.done, uploadState.lost]);

  // On mount, reconnect to a still-running upload task (the backend task survives disconnects).
  useEffect(() => {
    if (demo) return;
    const taskId = localStorage.getItem(UPLOAD_TASK_KEY);
    if (taskId == null) return;
    const controller = new AbortController();
    uploadControllerRef.current = controller;
    setUploadState({ ...initialPaperUploadState, running: true, taskId, detail: { key: "papers.resumingUpload" } });
    void reconnectPaperUpload(taskId, { signal: controller.signal, onEvent: applyUploadEvent })
      .catch((error) => {
        if (isAbortLike(error)) return;
        // The backend forgets a finished task after a while: then there is nothing left to show.
        if (error instanceof ApiError && error.status === 404) {
          localStorage.removeItem(UPLOAD_TASK_KEY);
          setUploadState(initialPaperUploadState);
        } else setUploadState((current) => lostPaperUpload(current, readError(error)));
      })
      .finally(() => {
        if (uploadControllerRef.current === controller) uploadControllerRef.current = null;
      });
    return () => {
      if (uploadControllerRef.current === controller) {
        controller.abort();
        uploadControllerRef.current = null;
      }
    };
  }, [demo, applyUploadEvent]);

  useEffect(
    () => () => {
      uploadControllerRef.current?.abort();
      for (const timer of uploadTimersRef.current) clearTimeout(timer);
    },
    [],
  );

  const startUpload = useCallback(
    (files: File[]) => {
      const pdfFiles = files.filter((file) => file.name.toLowerCase().endsWith(".pdf"));
      if (pdfFiles.length === 0) {
        setUploadState({ ...initialPaperUploadState, done: true, failed: true, error: { key: "papers.noPdfSelected" } });
        return;
      }
      // Uploads go to the library picked beside the button; the libraries may still be loading.
      const target = demo ? "demo" : targetLibraryId;
      if (target == null) {
        setUploadState({ ...initialPaperUploadState, done: true, failed: true, error: { key: "papers.noTargetLibrary" } });
        return;
      }
      uploadControllerRef.current?.abort();
      for (const timer of uploadTimersRef.current) clearTimeout(timer);
      uploadTimersRef.current = [];
      setUploadState({
        ...initialPaperUploadState,
        running: true,
        detail: { key: "papers.uploading", values: { count: pdfFiles.length } },
      });

      if (demo) {
        runDemoUpload(pdfFiles, applyUploadEvent, uploadTimersRef.current);
        return;
      }

      const controller = new AbortController();
      uploadControllerRef.current = controller;
      void streamPaperUpload(pdfFiles, target, {
        signal: controller.signal,
        onEvent: applyUploadEvent,
      })
        .catch((error) => {
          if (!isAbortLike(error)) setUploadState((current) => lostPaperUpload(current, readError(error)));
        })
        .finally(() => {
          if (uploadControllerRef.current === controller) uploadControllerRef.current = null;
        });
    },
    [applyUploadEvent, demo, targetLibraryId],
  );

  // A running upload is asked to stop and followed until it says what it ingested before stopping; one
  // the server has not named yet (its files still sending) is stopped by dropping the request.
  const taskId = uploadState.taskId;
  const cancelUpload = useCallback(() => {
    if (taskId == null || demo) {
      uploadControllerRef.current?.abort();
      for (const timer of uploadTimersRef.current) clearTimeout(timer);
      setUploadState({ ...initialPaperUploadState, done: true, cancelled: true });
      return;
    }
    setUploadState((current) => ({ ...current, cancelled: true, cancelError: null }));
    api.cancelPaperTask(taskId).catch((error: unknown) => {
      // 404: the upload had already ended; its result and `done` come on the stream.
      if (error instanceof ApiError && error.status === 404) return;
      setUploadState((current) => ({ ...current, cancelled: false, cancelError: readError(error) }));
    });
  }, [demo, taskId]);

  // A paper is a tag set; removing it from one library leaves it in the others.
  const removeFromLibrary = useCallback(
    async (libraryId: string) => {
      if (selected == null) return;
      const remaining = (selected.libraryIds ?? []).filter((id) => id !== libraryId);
      if (demo) {
        setPapers((current) => current.filter((paper) => paper.paperId !== selected.paperId));
        setSelected(null);
        return;
      }
      try {
        await api.removePaper(selected.paperId, libraryId);
        if (remaining.length === 0 || libraryFilter === libraryId) setSelected(null);
        else setSelected({ ...selected, libraryIds: remaining });
        refresh();
      } catch (error) {
        setDetailError(readError(error));
      }
    },
    [demo, libraryFilter, refresh, selected],
  );

  const hasMore = papers.length < total;

  const libraryName =
    libraryFilter == null ? t("shell.allLibraries") : (libraryNames.get(libraryFilter) ?? libraryFilter);
  const pickFiles = () => fileInputRef.current?.click();
  // Narrower than md the side panel is hidden: the upload panel (target library, progress, report) opens
  // under the header instead, and picking files from the empty state opens it too.
  const [narrowUpload, setNarrowUpload] = useState(false);
  const openUploadDialog = () => {
    setNarrowUpload(true);
    pickFiles();
  };
  const uploadPanel = (
    <UploadPanel
      state={uploadState}
      onPick={pickFiles}
      onFiles={startUpload}
      onCancel={cancelUpload}
      libraries={demo ? [] : libraries}
      targetLibraryId={targetLibraryId}
      onTargetChange={(id) => {
        setTargetLibraryId(id);
        if (id != null) writePreferredLibraryId(id);
      }}
    />
  );

  return (
    <div className="relative flex h-full min-w-0 overflow-hidden bg-surface text-ink">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="hidden"
        onChange={(event) => {
          startUpload(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />
      <aside className="hidden w-72 shrink-0 flex-col overflow-y-auto border-r border-line bg-paper md:flex">
        <div className="border-b border-line p-4">
          <div className="flex items-center gap-2">
            <Database size={16} className="shrink-0 text-muted" />
            <h1 className="min-w-0 flex-1 truncate text-sm font-semibold text-ink" title={libraryName}>
              {libraryName}
            </h1>
            <IconButton label={t("papers.refresh")} icon={RefreshCw} onClick={refresh} />
          </div>
          <StatsStrip stats={stats} />
        </div>

        {uploadPanel}

        {/* A Zotero import or sync ends with new papers, counts and the libraries' sync cursors. */}
        {!demo && <ZoteroPanel libraries={libraries} libraryFilter={libraryFilter} onSettled={refresh} />}

        <div className="space-y-3 border-t border-line p-4">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
            <Filter size={12} />
            {t("papers.filter")}
          </div>
          {!demo && (
            <LibraryPicker
              libraries={libraries}
              value={libraryFilter}
              onChange={setLibraryFilter}
              allowAll
              ariaLabel={t("papers.filterLibrary")}
              icon={Library}
              className="w-full max-w-none"
            />
          )}
          <label className="block">
            <span className="sr-only">{t("papers.searchPapers")}</span>
            <div className="flex h-9 items-center gap-2 rounded-md border border-line bg-surface px-2.5 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent-soft">
              <Search size={14} className="text-faint" />
              <input
                value={q}
                onChange={(event) => setQ(event.target.value)}
                placeholder={t("papers.searchPlaceholder")}
                className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-faint"
              />
            </div>
          </label>
          <Segmented
            value={fullText}
            options={[
              ["all", t("papers.fullTextAll")],
              ["true", t("papers.fullTextTrue")],
              ["false", t("papers.fullTextFalse")],
            ]}
            onChange={(value) => setFullText(value as PaperFullTextFilter)}
          />
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <select
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as PaperSortBy)}
              aria-label={t("papers.sortBy")}
              className="h-8 rounded-md border border-line bg-surface px-2 text-sm text-ink outline-none focus:border-accent"
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
            <IconButton
              label={sortDir === "desc" ? t("papers.descending") : t("papers.ascending")}
              icon={sortDir === "desc" ? SortDesc : SortAsc}
              onClick={() => setSortDir((current) => (current === "desc" ? "asc" : "desc"))}
              className="border border-line bg-surface"
            />
          </div>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-line px-4 py-2.5 sm:px-5">
          {/* No count before a list has loaded: "0 / 0" would say the library is empty. */}
          {(papers.length > 0 || (!loading && listError == null)) && (
            <div className="min-w-0 truncate text-sm font-medium text-ink">
              {t("papers.countLine", { shown: papers.length.toLocaleString(), total: total.toLocaleString() })}
            </div>
          )}
          {loading && <Loader2 size={14} className="animate-spin text-faint" />}
          {listError != null && papers.length > 0 && (
            <div className="min-w-0 truncate text-xs text-danger">{messageText(listError)}</div>
          )}
          <div className="ml-auto flex items-center gap-2 md:hidden">
            <input
              value={q}
              onChange={(event) => setQ(event.target.value)}
              placeholder={t("papers.searchPlaceholder")}
              aria-label={t("papers.searchPapers")}
              className="h-8 w-36 rounded-md border border-line bg-surface px-2 text-sm text-ink outline-none placeholder:text-faint focus:border-accent"
            />
            <IconButton
              label={t("papers.selectPdf")}
              icon={Upload}
              aria-expanded={narrowUpload}
              onClick={() => setNarrowUpload((open) => !open)}
              className={narrowUpload ? "border border-accent bg-accent-soft" : "border border-line bg-surface"}
            />
          </div>
          <div className="ml-auto hidden truncate text-xs text-faint md:block" title={libraryFilter ?? undefined}>
            {libraryName}
          </div>
          {!demo && <SelectionToggle selection={selection} />}
        </div>
        {narrowUpload && <div className="border-b border-line bg-paper md:hidden">{uploadPanel}</div>}
        <SelectionBar
          selection={selection}
          loaded={papers}
          onExport={(paperIds) => setZoteroExport({ paperIds, skipped: 0 })}
        />

        <div className="min-h-0 flex-1">
          {papers.length === 0 ? (
            loading ? (
              <ListLoading />
            ) : listError != null ? (
              // A list that did not load is not an empty library: say so, and offer to load it again.
              <ListFailed message={listError} onRetry={refresh} />
            ) : (
              <EmptyPapers
                onUpload={openUploadDialog}
                filtered={q.trim().length > 0 || fullText !== "all"}
                onClearFilters={() => {
                  setQ("");
                  setFullText("all");
                }}
              />
            )
          ) : (
            <Virtuoso
              className="h-full"
              data={papers}
              endReached={() => {
                if (!loading && hasMore) void fetchPapers(papers.length);
              }}
              itemContent={(_, paper) => (
                <PaperRow
                  paper={paper}
                  selected={selected?.paperId === paper.paperId}
                  onOpen={selection.active ? () => selection.toggle(paper.paperId) : () => void openPaper(paper)}
                  checked={selection.active ? selection.ids.has(paper.paperId) : undefined}
                  libraryNames={libraryNames}
                />
              )}
              components={{
                Footer: () => <ListFooter loading={loading} hasMore={hasMore} />,
              }}
            />
          )}
        </div>
      </main>

      {selected != null && (
        <PaperDetail
          paper={selected}
          demo={demo}
          chunks={chunks}
          chunksLoading={chunksLoading}
          chunkStart={chunkStart}
          relationTab={relationTab}
          relations={relations}
          relationsLoading={relationsLoading}
          relationError={relationError}
          onRetryRelations={() => {
            setRelationError(null);
            setRelationAttempt((attempt) => attempt + 1);
          }}
          detailError={detailError}
          onClose={() => setSelected(null)}
          onChunkStart={setChunkStart}
          onTab={setRelationTab}
          libraryNames={libraryNames}
          onShowLibrary={setLibraryFilter}
          onRemoveFromLibrary={(libraryId) => void removeFromLibrary(libraryId)}
        />
      )}
      <ZoteroExportDialog request={zoteroExport} onClose={() => setZoteroExport(null)} />
    </div>
  );
}
