import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Virtuoso } from "react-virtuoso";
import { Database, Filter, Library, Loader2, RefreshCw, Search, SortAsc, SortDesc, Upload, X } from "lucide-react";
import { buildPaperListParams } from "@/Features/Papers/Params";
import { api } from "@/Lib/Api/Client";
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
import { usePaperUpload } from "./Papers/usePaperUpload";
import { SelectionBar, SelectionToggle, usePaperSelection } from "@/Features/Papers/Selection";
import { ZoteroPanel } from "./Papers/ZoteroPanel";
import { LibraryPicker } from "@/Components/LibraryPicker";
import { isDeepResearchLibrary, libraryNameMap, validTargetLibrary, writePreferredLibraryId } from "@/Lib/Libraries";
import { LibrarySection } from "./Papers/LibrarySection";
import { Segmented } from "./Papers/LibraryFilter";
import { CHUNK_WINDOW } from "./Papers/Detail";
import { IconButton, PanelHeading } from "@/Components/Ui";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";

const PAGE_SIZE = 100;
// A visible name above each sidebar filter, so the controls read as filters rather than loose widgets.
const FIELD_LABEL = "mb-1 block text-xs text-muted";

const SORT_OPTIONS: Array<{ value: PaperSortBy; labelKey: string }> = [
  { value: "addedAt", labelKey: "papers.sortAddedAt" },
  { value: "year", labelKey: "papers.sortYear" },
  { value: "citationCount", labelKey: "papers.sortCitation" },
  { value: "impactFactor", labelKey: "papers.sortIf" },
  { value: "title", labelKey: "papers.sortTitle" },
];

export function PapersPage() {
  const { t } = useTranslation();
  const { libraries, load: loadLibraries } = useLibraryStore();
  const libraryNames = useMemo(() => libraryNameMap(libraries), [libraries]);
  // The list spans every library unless filtered; uploads go to a chosen target library.
  const [libraryFilter, setLibraryFilter] = useState<string | null>(null);
  const [targetLibraryId, setTargetLibraryId] = useState<string | null>(null);
  useEffect(() => {
    const valid = validTargetLibrary(libraries, targetLibraryId);
    if (valid !== targetLibraryId) setTargetLibraryId(valid);
  }, [libraries, targetLibraryId]);
  const [papers, setPapers] = useState<PaperMetadata[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<PaperStatsResponse | null>(null);
  const [q, setQ] = useState("");
  const [fullText, setFullText] = useState<PaperFullTextFilter>("all");
  const [sortBy, setSortBy] = useState<PaperSortBy>("addedAt");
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
  const fileInputRef = useRef<HTMLInputElement>(null);
  // A selection is of the list on screen: another library, search or full-text filter starts it empty
  const selection = usePaperSelection(JSON.stringify([libraryFilter, q.trim(), fullText]));

  // Read on every visit: libraries come and go elsewhere (another tab, an MCP agent, a DR run).
  useEffect(() => {
    void loadLibraries();
  }, [loadLibraries]);

  const loadStats = useCallback(async () => {
    try {
      setStats(await api.getPaperStats(libraryFilter ?? undefined));
    } catch (error) {
      setStats(null);
      setListError(readError(error));
    }
  }, [libraryFilter]);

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
        const result = await api.listPapers(buildPaperListParams(filters));
        if (request !== listRequest.current) return;
        setPapers((current) => (offset === 0 ? result.papers : [...current, ...result.papers]));
        setTotal(result.total);
      } catch (error) {
        if (request === listRequest.current) setListError(readError(error));
      } finally {
        if (request === listRequest.current) setLoading(false);
      }
    },
    [fullText, libraryFilter, q, sortBy, sortDir],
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
    void loadLibraries();
  }, [fetchPapers, loadLibraries, loadStats]);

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
      try {
        // Keep the list's library scope and its membership timestamp in the detail panel.
        setSelected({ ...(await api.getPaper(paper.paperId)), libraryIds: paper.libraryIds, addedAt: paper.addedAt });
      } catch (error) {
        setDetailError(readError(error));
      }
    },
    [],
  );

  const loadChunks = useCallback(
    async (paper: PaperMetadata, start: number) => {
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
    [],
  );

  useEffect(() => {
    // An abstract-only paper has no body indexed: there are no passages to read.
    if (selected == null || relationTab !== "chunks" || selected.fulltextSource === "abstract_only") return;
    void loadChunks(selected, chunkStart);
  }, [chunkStart, loadChunks, relationTab, selected]);

  useEffect(() => {
    if (selected == null || relationTab === "chunks" || relations[relationTab] != null) return;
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
  }, [relationAttempt, relationTab, relations, selected]);

  // An upload that ended with a result changed papers and counts: the page refreshes.
  const upload = usePaperUpload({ targetLibraryId, onEnded: refresh });

  // A paper is a tag set; removing it from one library leaves it in the others.
  const removeFromLibrary = useCallback(
    async (libraryId: string) => {
      if (selected == null) return;
      const remaining = (selected.libraryIds ?? []).filter((id) => id !== libraryId);
      try {
        await api.removePaper(selected.paperId, libraryId);
        if (remaining.length === 0 || libraryFilter === libraryId) setSelected(null);
        else setSelected({ ...selected, libraryIds: remaining });
        refresh();
      } catch (error) {
        setDetailError(readError(error));
      }
    },
    [libraryFilter, refresh, selected],
  );

  const hasMore = papers.length < total;

  const libraryName =
    libraryFilter == null ? t("shell.allLibraries") : (libraryNames.get(libraryFilter) ?? libraryFilter);
  const pickFiles = () => fileInputRef.current?.click();
  // Narrower than md the side panel is hidden: the upload panel (target library, progress, report) opens
  // under the header instead, and picking files from the empty state opens it too.
  const [narrowUpload, setNarrowUpload] = useState(false);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const openUploadDialog = () => {
    setNarrowUpload(true);
    pickFiles();
  };
  const uploadPanel = (
    <UploadPanel
      state={upload.state}
      onPick={pickFiles}
      onFiles={upload.start}
      onCancel={upload.cancel}
      onDismiss={upload.dismiss}
      libraries={libraries}
      targetLibraryId={targetLibraryId}
      onTargetChange={(id) => {
        setTargetLibraryId(id);
        if (id != null) writePreferredLibraryId(id);
      }}
    />
  );

  const filterAsideContent = (
    <>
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
      <ZoteroPanel libraries={libraries} libraryFilter={libraryFilter} onSettled={refresh} />

      <LibrarySection
        current={libraries.find((library) => library.id === libraryFilter && !isDeepResearchLibrary(library)) ?? null}
        // The filter change reloads the list and stats; the pickers need the libraries again.
        onCreated={(id) => {
          setLibraryFilter(id);
          setMobileFilterOpen(false);
          void loadLibraries();
        }}
        onChanged={() => void loadLibraries()}
        onDeleted={() => {
          setLibraryFilter(null);
          void loadLibraries();
        }}
      >
        <LibraryPicker
          libraries={libraries}
          value={libraryFilter}
          onChange={(id) => {
            setLibraryFilter(id);
            setMobileFilterOpen(false);
          }}
          allowAll
          ariaLabel={t("papers.filterLibrary")}
          icon={Library}
          className="w-full max-w-none"
        />
      </LibrarySection>

      <div className="space-y-3 border-t border-line p-4">
        <PanelHeading>{t("papers.filterAndSort")}</PanelHeading>
        <label className="block">
          <span className={FIELD_LABEL}>{t("papers.keyword")}</span>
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
        <fieldset className="min-w-0">
          <legend className={FIELD_LABEL}>{t("papers.contentFilter")}</legend>
          <Segmented
            value={fullText}
            options={[
              ["all", t("papers.fullTextAll")],
              ["true", t("papers.fullTextTrue")],
              ["false", t("papers.fullTextFalse")],
            ]}
            onChange={(value) => setFullText(value as PaperFullTextFilter)}
          />
        </fieldset>
        <fieldset className="min-w-0">
          <legend className={FIELD_LABEL}>{t("papers.sortBy")}</legend>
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
        </fieldset>
      </div>
    </>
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
          upload.start(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />
      <aside className="hidden w-72 shrink-0 flex-col overflow-y-auto border-r border-line bg-paper md:flex">
        {filterAsideContent}
      </aside>

      {mobileFilterOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            aria-label={t("common.close")}
            className="scrim absolute inset-0 [--scrim:0.3]"
            onClick={() => setMobileFilterOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r border-line bg-paper shadow-float animate-rise">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
              <span className="text-sm font-semibold text-ink">{t("papers.filter")}</span>
              <IconButton label={t("common.close")} icon={X} onClick={() => setMobileFilterOpen(false)} />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {filterAsideContent}
            </div>
          </aside>
        </div>
      )}

      <main className="flex min-w-0 flex-1 flex-col">
        {/* On a phone the count takes its own line and search fills the next, beside its buttons. */}
        <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2 sm:px-5">
          {/* No count before a list has loaded: "0 / 0" would say the library is empty. */}
          {(papers.length > 0 || (!loading && listError == null)) && (
            <div className="min-w-0 truncate text-sm font-medium text-ink max-md:basis-full">
              {t("papers.countLine", { shown: papers.length.toLocaleString(), total: total.toLocaleString() })}
            </div>
          )}
          {loading && <Loader2 size={14} className="animate-spin text-faint" />}
          {listError != null && papers.length > 0 && (
            <div className="min-w-0 truncate text-xs text-danger">{messageText(listError)}</div>
          )}
          <div className="flex min-w-0 flex-1 items-center gap-1.5 md:hidden">
            <IconButton
              label={t("papers.filter")}
              icon={Filter}
              aria-expanded={mobileFilterOpen}
              onClick={() => setMobileFilterOpen(true)}
              className={libraryFilter != null || fullText !== "all" ? "border border-accent bg-accent-soft text-accent" : "border border-line bg-surface"}
            />
            <input
              value={q}
              onChange={(event) => setQ(event.target.value)}
              placeholder={t("papers.searchPlaceholder")}
              aria-label={t("papers.searchPapers")}
              className="h-8 min-w-0 flex-1 rounded-md border border-line bg-surface px-2 text-sm text-ink outline-none placeholder:text-faint focus:border-accent"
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
          <SelectionToggle selection={selection} />
        </div>
        {narrowUpload && <div className="border-b border-line bg-paper md:hidden">{uploadPanel}</div>}
        <SelectionBar
          selection={selection}
          listed={papers.map((paper) => paper.paperId)}
          selectAllLabel={t("zotero.selectLoaded")}
          listName={libraryName}
          onAdded={refresh}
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
    </div>
  );
}
