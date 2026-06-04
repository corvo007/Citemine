import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type RefObject } from "react";
import { Virtuoso } from "react-virtuoso";
import {
  BarChart3,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Database,
  ExternalLink,
  FileText,
  Filter,
  Loader2,
  RefreshCw,
  Search,
  SortAsc,
  SortDesc,
  Trash2,
  Upload,
  X,
  type LucideIcon,
} from "lucide-react";
import { buildPaperListParams } from "@/features/papers/params";
import { initialPaperUploadState, reducePaperUploadEvent, type PaperUploadState } from "@/features/papers/upload";
import { api } from "@/lib/api/client";
import { apiUrl } from "@/lib/api/base";
import { isDemoMode } from "@/lib/demo";
import { streamPaperUpload } from "@/lib/sse/stream";
import { useLibraryStore } from "@/stores/libraryStore";
import type {
  PaperChunk,
  PaperFullTextFilter,
  PaperMetadata,
  PaperRelationResponse,
  PaperSortBy,
  PaperSortDir,
  PaperStatsResponse,
  RelatedPaper,
} from "@/types/api";

const PAGE_SIZE = 100;
const CHUNK_WINDOW = 5;

const SORT_OPTIONS: Array<{ value: PaperSortBy; label: string }> = [
  { value: "year", label: "年份" },
  { value: "citationCount", label: "引用" },
  { value: "impactFactor", label: "IF" },
  { value: "title", label: "标题" },
];

export function PapersPage() {
  const demo = isDemoMode();
  const { currentLibraryId, load: loadLibraries } = useLibraryStore();
  const [papers, setPapers] = useState<PaperMetadata[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<PaperStatsResponse | null>(null);
  const [q, setQ] = useState("");
  const [fullText, setFullText] = useState<PaperFullTextFilter>("all");
  const [sortBy, setSortBy] = useState<PaperSortBy>("year");
  const [sortDir, setSortDir] = useState<PaperSortDir>("desc");
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<PaperMetadata | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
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
  const [relationError, setRelationError] = useState<string | null>(null);
  const [uploadState, setUploadState] = useState<PaperUploadState>(initialPaperUploadState);
  const uploadControllerRef = useRef<AbortController | null>(null);
  const uploadTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (currentLibraryId == null && !demo) void loadLibraries();
  }, [currentLibraryId, demo, loadLibraries]);

  const loadStats = useCallback(async () => {
    if (demo) {
      setStats(buildDemoStats(DEMO_PAPERS));
      return;
    }
    try {
      setStats(await api.getPaperStats(currentLibraryId ?? undefined));
    } catch (error) {
      setListError(readError(error));
    }
  }, [currentLibraryId, demo]);

  const fetchPapers = useCallback(
    async (offset: number) => {
      setLoading(true);
      setListError(null);
      const filters = { libraryId: currentLibraryId, q, fullText, sortBy, sortDir, limit: PAGE_SIZE, offset };
      try {
        if (demo) {
          const result = filterDemoPapers(DEMO_PAPERS, filters);
          setPapers((current) => (offset === 0 ? result.papers : [...current, ...result.papers]));
          setTotal(result.total);
          return;
        }
        const result = await api.listPapers(buildPaperListParams(filters));
        setPapers((current) => (offset === 0 ? result.papers : [...current, ...result.papers]));
        setTotal(result.total);
      } catch (error) {
        setListError(readError(error));
      } finally {
        setLoading(false);
      }
    },
    [currentLibraryId, demo, fullText, q, sortBy, sortDir],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchPapers(0);
      void loadStats();
    }, 120);
    return () => clearTimeout(timer);
  }, [fetchPapers, loadStats]);

  useEffect(() => {
    setSelected(null);
    setChunks([]);
    setChunkStart(0);
  }, [currentLibraryId]);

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
        setSelected(await api.getPaper(paper.paperId, currentLibraryId ?? undefined));
      } catch (error) {
        setDetailError(readError(error));
      }
    },
    [currentLibraryId, demo],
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
          libraryId: currentLibraryId ?? undefined,
        });
        setChunks(result.chunks);
      } catch (error) {
        setDetailError(readError(error));
      } finally {
        setChunksLoading(false);
      }
    },
    [currentLibraryId, demo],
  );

  useEffect(() => {
    if (selected == null || relationTab !== "chunks") return;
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
      .catch((error) => setRelationError(readError(error)))
      .finally(() => setRelationsLoading(false));
  }, [demo, relationTab, relations, selected]);

  const applyUploadEvent = useCallback((event: { type: string; data: unknown }) => {
    setUploadState((current) => reducePaperUploadEvent(current, event));
  }, []);

  useEffect(() => {
    if (!uploadState.done || uploadState.error != null) return;
    void fetchPapers(0);
    void loadStats();
  }, [fetchPapers, loadStats, uploadState.done, uploadState.error]);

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
        setUploadState({ ...initialPaperUploadState, done: true, error: "No PDF files selected" });
        return;
      }
      uploadControllerRef.current?.abort();
      for (const timer of uploadTimersRef.current) clearTimeout(timer);
      uploadTimersRef.current = [];
      setUploadState({ ...initialPaperUploadState, running: true, detail: `Uploading ${pdfFiles.length} PDF(s)` });

      if (demo) {
        runDemoUpload(pdfFiles, applyUploadEvent, uploadTimersRef.current);
        return;
      }

      const controller = new AbortController();
      uploadControllerRef.current = controller;
      void streamPaperUpload(pdfFiles, currentLibraryId, {
        signal: controller.signal,
        onEvent: applyUploadEvent,
      })
        .catch((error) => {
          if (!isAbortLike(error)) applyUploadEvent({ type: "error", data: { message: readError(error) } });
        })
        .finally(() => {
          if (uploadControllerRef.current === controller) uploadControllerRef.current = null;
        });
    },
    [applyUploadEvent, currentLibraryId, demo],
  );

  const cancelUpload = useCallback(() => {
    uploadControllerRef.current?.abort();
    if (uploadState.taskId != null && !demo) void api.cancelPaperTask(uploadState.taskId).catch(() => {});
    applyUploadEvent({ type: "error", data: { detail: "Upload cancelled" } });
  }, [applyUploadEvent, demo, uploadState.taskId]);

  const removeSelected = useCallback(async () => {
    if (selected == null) return;
    if (demo) {
      setPapers((current) => current.filter((paper) => paper.paperId !== selected.paperId));
      setSelected(null);
      return;
    }
    try {
      await api.removePaper(selected.paperId, currentLibraryId ?? undefined);
      setSelected(null);
      await fetchPapers(0);
      await loadStats();
    } catch (error) {
      setDetailError(readError(error));
    }
  }, [currentLibraryId, demo, fetchPapers, loadStats, selected]);

  const hasMore = papers.length < total;

  return (
    <div className="relative flex h-full min-w-0 overflow-hidden bg-white text-slate-900">
      <aside className="flex w-72 shrink-0 flex-col border-r border-slate-200 bg-slate-50">
        <div className="border-b border-slate-200 p-4">
          <div className="flex items-center gap-2">
            <Database size={18} className="text-slate-500" />
            <h1 className="text-sm font-semibold text-slate-800">论文库</h1>
            <IconButton label="刷新" icon={RefreshCw} onClick={() => void fetchPapers(0)} className="ml-auto" />
          </div>
          <StatsStrip stats={stats} />
        </div>

        <UploadPanel state={uploadState} fileInputRef={fileInputRef} onFiles={startUpload} onCancel={cancelUpload} />

        <div className="space-y-3 border-t border-slate-200 p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <Filter size={13} />
            筛选
          </div>
          <label className="block">
            <span className="sr-only">搜索论文</span>
            <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-white px-2 py-1.5">
              <Search size={14} className="text-slate-400" />
              <input
                value={q}
                onChange={(event) => setQ(event.target.value)}
                placeholder="标题、作者、DOI"
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400"
              />
            </div>
          </label>
          <Segmented
            value={fullText}
            options={[
              ["all", "全部"],
              ["true", "全文"],
              ["false", "摘要"],
            ]}
            onChange={(value) => setFullText(value as PaperFullTextFilter)}
          />
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <select
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as PaperSortBy)}
              className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm outline-none"
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <IconButton
              label={sortDir === "desc" ? "降序" : "升序"}
              icon={sortDir === "desc" ? SortDesc : SortAsc}
              onClick={() => setSortDir((current) => (current === "desc" ? "asc" : "desc"))}
            />
          </div>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-3">
          <div className="text-sm font-medium text-slate-800">
            {papers.length.toLocaleString()} / {total.toLocaleString()} 篇论文
          </div>
          {loading && <Loader2 size={14} className="animate-spin text-slate-400" />}
          {listError != null && <div className="min-w-0 truncate text-xs text-red-600">{listError}</div>}
          <div className="ml-auto text-xs text-slate-400">{currentLibraryId ?? "current"}</div>
        </div>

        <div className="min-h-0 flex-1">
          {papers.length === 0 && !loading ? (
            <EmptyPapers />
          ) : (
            <Virtuoso
              className="h-full"
              data={papers}
              initialItemCount={Math.min(papers.length, 20)}
              endReached={() => {
                if (!loading && hasMore) void fetchPapers(papers.length);
              }}
              itemContent={(_, paper) => (
                <PaperRow
                  paper={paper}
                  selected={selected?.paperId === paper.paperId}
                  onOpen={() => void openPaper(paper)}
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
          detailError={detailError}
          onClose={() => setSelected(null)}
          onChunkStart={setChunkStart}
          onTab={setRelationTab}
          onRemove={() => void removeSelected()}
          libraryId={currentLibraryId}
        />
      )}
    </div>
  );
}

function UploadPanel({
  state,
  fileInputRef,
  onFiles,
  onCancel,
}: {
  state: PaperUploadState;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onFiles: (files: File[]) => void;
  onCancel: () => void;
}) {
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
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`rounded-md border border-dashed p-3 ${dragging ? "border-blue-400 bg-blue-50" : "border-slate-300 bg-white"}`}
      >
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700"
        >
          <Upload size={15} />
          选择 PDF
        </button>
        {state.detail != null && <div className="mt-2 truncate text-xs text-slate-500">{state.detail}</div>}
        {state.error != null && <div className="mt-2 text-xs text-red-600">{state.error}</div>}
        {state.running && (
          <button
            type="button"
            onClick={onCancel}
            className="mt-2 flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700"
          >
            <X size={12} />
            取消
          </button>
        )}
        {state.progress.length > 0 && (
          <div className="mt-3 max-h-24 space-y-1 overflow-auto">
            {state.progress.slice(-4).map((item, index) => (
              <div key={`${item.workId ?? "progress"}-${index}`} className="truncate text-[11px] text-slate-500">
                {item.message}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function StatsStrip({ stats }: { stats: PaperStatsResponse | null }) {
  const overview = stats?.overview;
  return (
    <div className="mt-3 grid grid-cols-3 gap-2">
      <MiniMetric label="Total" value={overview?.totalPapers ?? 0} />
      <MiniMetric label="Full" value={overview?.fullText ?? 0} />
      <MiniMetric label="Abs" value={overview?.abstractOnly ?? 0} />
    </div>
  );
}

function MiniMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border border-slate-200 bg-white px-2 py-1.5">
      <div className="text-[10px] uppercase text-slate-400">{label}</div>
      <div className="font-mono text-sm text-slate-700">{value.toLocaleString()}</div>
    </div>
  );
}

function PaperRow({ paper, selected, onOpen }: { paper: PaperMetadata; selected: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`flex w-full min-w-0 gap-3 border-b border-slate-100 px-5 py-3 text-left hover:bg-slate-50 ${
        selected ? "bg-blue-50" : "bg-white"
      }`}
    >
      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500">
        <FileText size={17} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-slate-800">{paper.title}</div>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
          <span className="max-w-52 truncate">{paper.authors.slice(0, 3).join(", ") || "Unknown authors"}</span>
          <span>{paper.year || "n.d."}</span>
          <span className="max-w-44 truncate">{paper.journal || "Unknown journal"}</span>
          {paper.quartile != null && <Badge>{paper.quartile}</Badge>}
          {paper.impactFactor != null && <Badge>IF {paper.impactFactor.toFixed(1)}</Badge>}
          {paper.fullTextAvailable ? <Badge tone="green">全文</Badge> : <Badge tone="slate">摘要</Badge>}
        </div>
      </div>
      <div className="hidden w-16 shrink-0 text-right font-mono text-xs text-slate-400 lg:block">
        {paper.citationCount ?? "-"}
      </div>
    </button>
  );
}

function PaperDetail({
  paper,
  demo,
  chunks,
  chunksLoading,
  chunkStart,
  relationTab,
  relations,
  relationsLoading,
  relationError,
  detailError,
  onClose,
  onChunkStart,
  onTab,
  onRemove,
  libraryId,
}: {
  paper: PaperMetadata;
  demo: boolean;
  chunks: PaperChunk[];
  chunksLoading: boolean;
  chunkStart: number;
  relationTab: "chunks" | "references" | "citations" | "similar";
  relations: Record<"references" | "citations" | "similar", RelatedPaper[] | null>;
  relationsLoading: boolean;
  relationError: string | null;
  detailError: string | null;
  onClose: () => void;
  onChunkStart: (start: number) => void;
  onTab: (tab: "chunks" | "references" | "citations" | "similar") => void;
  onRemove: () => void;
  libraryId: string | null;
}) {
  const pdfHref = demo
    ? null
    : apiUrl(
        `/api/papers/${encodeURIComponent(paper.paperId)}/pdf${libraryId == null ? "" : `?libraryId=${encodeURIComponent(libraryId)}`}`,
      );

  return (
    <aside className="absolute inset-y-0 right-0 z-20 flex w-[420px] max-w-[calc(100%-18rem)] shrink-0 flex-col border-l border-slate-200 bg-white shadow-xl xl:relative xl:z-auto xl:max-w-[45vw] xl:shadow-none">
      <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
        <BookOpen size={17} className="text-slate-500" />
        <div className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800">论文详情</div>
        <IconButton label="关闭" icon={X} onClick={onClose} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="border-b border-slate-100 px-4 py-4">
          <h2 className="text-base font-semibold leading-snug text-slate-900">{paper.title}</h2>
          <div className="mt-2 text-xs leading-relaxed text-slate-500">
            {paper.authors.join(", ") || "Unknown authors"}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge>{paper.year || "n.d."}</Badge>
            <Badge>{paper.journal || "Journal unknown"}</Badge>
            {paper.quartile != null && <Badge>{paper.quartile}</Badge>}
            {paper.fulltextSource != null && <Badge tone="blue">{paper.fulltextSource}</Badge>}
          </div>
          {paper.abstract != null && (
            <p className="mt-3 line-clamp-5 text-sm leading-relaxed text-slate-600">{paper.abstract}</p>
          )}
          {detailError != null && <div className="mt-3 text-xs text-red-600">{detailError}</div>}
          <div className="mt-3 flex flex-wrap gap-2">
            {pdfHref != null && paper.fullTextAvailable && (
              <a
                href={pdfHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <ExternalLink size={13} />
                PDF
              </a>
            )}
            <button
              type="button"
              onClick={onRemove}
              className="inline-flex items-center gap-1.5 rounded-md border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50"
            >
              <Trash2 size={13} />
              移除
            </button>
          </div>
        </div>

        <div className="flex border-b border-slate-200">
          <DetailTab active={relationTab === "chunks"} onClick={() => onTab("chunks")}>
            Chunks
          </DetailTab>
          <DetailTab active={relationTab === "references"} onClick={() => onTab("references")}>
            Refs
          </DetailTab>
          <DetailTab active={relationTab === "citations"} onClick={() => onTab("citations")}>
            Cited
          </DetailTab>
          <DetailTab active={relationTab === "similar"} onClick={() => onTab("similar")}>
            Similar
          </DetailTab>
        </div>

        {relationTab === "chunks" ? (
          <div className="p-4">
            <div className="mb-3 flex items-center gap-2">
              <IconButton
                label="上一组"
                icon={ChevronLeft}
                onClick={() => onChunkStart(Math.max(0, chunkStart - CHUNK_WINDOW))}
              />
              <div className="font-mono text-xs text-slate-500">
                {chunkStart}-{chunkStart + CHUNK_WINDOW - 1}
              </div>
              <IconButton label="下一组" icon={ChevronRight} onClick={() => onChunkStart(chunkStart + CHUNK_WINDOW)} />
              {chunksLoading && <Loader2 size={14} className="animate-spin text-slate-400" />}
            </div>
            {chunks.length === 0 && !chunksLoading ? (
              <div className="rounded-md border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-sm text-slate-400">
                暂无可读 chunk
              </div>
            ) : (
              <div className="space-y-3">
                {chunks.map((chunk) => (
                  <div key={chunk.objectId} className="rounded-md border border-slate-200 bg-slate-50 p-3">
                    <div className="mb-1 flex items-center gap-2 text-[11px] text-slate-400">
                      <span className="font-mono">#{chunk.chunkIndex}</span>
                      <span>{chunk.objectType ?? "text"}</span>
                    </div>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{chunk.content}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <RelationList items={relations[relationTab]} loading={relationsLoading} error={relationError} />
        )}
      </div>
    </aside>
  );
}

function RelationList({
  items,
  loading,
  error,
}: {
  items: RelatedPaper[] | null;
  loading: boolean;
  error: string | null;
}) {
  if (loading) return <div className="p-5 text-sm text-slate-400">Loading...</div>;
  if (error != null) return <div className="p-5 text-sm text-red-600">{error}</div>;
  if (items == null || items.length === 0) return <div className="p-5 text-sm text-slate-400">No papers.</div>;
  return (
    <div className="divide-y divide-slate-100">
      {items.map((paper) => (
        <div key={paper.candidateId} className="px-4 py-3">
          <div className="line-clamp-2 text-sm font-medium text-slate-800">{paper.title}</div>
          <div className="mt-1 text-xs text-slate-500">
            {[paper.year, paper.journal, paper.citationCount != null ? `${paper.citationCount} cites` : null]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
      ))}
    </div>
  );
}

function DetailTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`border-b-2 px-3 py-2 text-xs font-medium ${active ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}
    >
      {children}
    </button>
  );
}

function Segmented({
  value,
  options,
  onChange,
}: {
  value: string;
  options: Array<[string, string]>;
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid grid-cols-3 rounded-md border border-slate-200 bg-white p-0.5">
      {options.map(([key, label]) => (
        <button
          key={key}
          type="button"
          onClick={() => onChange(key)}
          className={`rounded px-2 py-1 text-xs font-medium ${value === key ? "bg-slate-900 text-white" : "text-slate-500 hover:bg-slate-100"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function IconButton({
  label,
  icon: Icon,
  onClick,
  className = "",
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800 ${className}`}
    >
      <Icon size={15} />
    </button>
  );
}

function Badge({ children, tone = "slate" }: { children: React.ReactNode; tone?: "slate" | "green" | "blue" }) {
  const cls =
    tone === "green"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : tone === "blue"
        ? "border-blue-200 bg-blue-50 text-blue-700"
        : "border-slate-200 bg-slate-50 text-slate-600";
  return <span className={`rounded border px-1.5 py-0.5 text-[11px] ${cls}`}>{children}</span>;
}

function ListFooter({ loading, hasMore }: { loading: boolean; hasMore: boolean }) {
  return (
    <div className="flex h-12 items-center justify-center text-xs text-slate-400">
      {loading ? <Loader2 size={14} className="animate-spin" /> : hasMore ? "Loading more..." : "End"}
    </div>
  );
}

function EmptyPapers() {
  return (
    <div className="flex h-full items-center justify-center px-6 text-center">
      <div>
        <FileText size={36} className="mx-auto mb-3 text-slate-300" />
        <div className="text-sm font-medium text-slate-700">暂无论文</div>
      </div>
    </div>
  );
}

function filterDemoPapers(
  papers: PaperMetadata[],
  filters: {
    q: string;
    fullText: PaperFullTextFilter;
    sortBy: PaperSortBy;
    sortDir: PaperSortDir;
    limit: number;
    offset: number;
  },
) {
  const needle = filters.q.trim().toLowerCase();
  let result = papers;
  if (needle.length > 0) {
    result = result.filter((paper) =>
      [paper.title, paper.journal, paper.doi ?? "", ...paper.authors].join(" ").toLowerCase().includes(needle),
    );
  }
  if (filters.fullText !== "all")
    result = result.filter((paper) => paper.fullTextAvailable === (filters.fullText === "true"));
  const direction = filters.sortDir === "asc" ? 1 : -1;
  result = [...result].sort((a, b) => {
    const av = a[filters.sortBy];
    const bv = b[filters.sortBy];
    if (typeof av === "string" || typeof bv === "string")
      return direction * String(av ?? "").localeCompare(String(bv ?? ""));
    return direction * ((av ?? -Infinity) - (bv ?? -Infinity));
  });
  return { papers: result.slice(filters.offset, filters.offset + filters.limit), total: result.length };
}

function buildDemoStats(papers: PaperMetadata[]): PaperStatsResponse {
  const fullTextCount = papers.filter((paper) => paper.fullTextAvailable).length;
  const byYear: Record<string, number> = {};
  const byJournalTier: Record<string, number> = {};
  const sourceCounts = new Map<string | null, number>();
  for (const paper of papers) {
    byYear[String(paper.year)] = (byYear[String(paper.year)] ?? 0) + 1;
    byJournalTier[paper.quartile ?? "unknown"] = (byJournalTier[paper.quartile ?? "unknown"] ?? 0) + 1;
    sourceCounts.set(paper.fulltextSource, (sourceCounts.get(paper.fulltextSource) ?? 0) + 1);
  }
  return {
    overview: {
      totalPapers: papers.length,
      fullText: fullTextCount,
      abstractOnly: papers.length - fullTextCount,
      byJournalTier,
      byYear,
      topJournals: [...new Set(papers.map((paper) => paper.journal))].slice(0, 10),
      recentSearchQueries: [],
    },
    sources: [...sourceCounts.entries()].map(([mode, count]) => ({ mode, count })),
  };
}

function buildDemoChunks(paper: PaperMetadata, start: number): PaperChunk[] {
  return Array.from({ length: CHUNK_WINDOW }, (_, index) => {
    const chunkIndex = start + index;
    return {
      objectId: `${paper.paperId}-chunk-${chunkIndex}`,
      paperId: paper.paperId,
      chunkIndex,
      content:
        chunkIndex === 0
          ? (paper.abstract ?? "Demo chunk text.")
          : `Demo chunk ${chunkIndex} from ${paper.title}. This fixture stays isolated behind demo mode.`,
      objectType: "text",
      paperTitle: paper.title,
      authors: paper.authors,
      journal: paper.journal,
      year: paper.year,
      doi: paper.doi,
    };
  });
}

function runDemoUpload(
  files: File[],
  emit: (event: { type: string; data: unknown }) => void,
  timers: Array<ReturnType<typeof setTimeout>>,
) {
  const taskId = `demo-upload-${Date.now()}`;
  timers.push(setTimeout(() => emit({ type: "status", data: { step: "init", detail: "Upload started", taskId } }), 80));
  timers.push(
    setTimeout(
      () =>
        emit({
          type: "progress",
          data: {
            level: "paper",
            status: "progress",
            message: `Parsing ${files[0]?.name ?? "PDF"}`,
            workId: "demo-upload",
          },
        }),
      500,
    ),
  );
  timers.push(
    setTimeout(
      () =>
        emit({
          type: "upload_result",
          data: {
            total: files.length,
            ingested: files.length,
            duplicates: 0,
            failed: 0,
            results: files.map((_, i) => ({ workId: `demo-${i}`, status: "ingested" })),
          },
        }),
      1100,
    ),
  );
  timers.push(setTimeout(() => emit({ type: "done", data: {} }), 1300));
}

function readError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function isAbortLike(error: unknown): boolean {
  return (error instanceof DOMException || error instanceof Error) && error.name === "AbortError";
}

const DEMO_PAPERS: PaperMetadata[] = [
  {
    paperId: "demo-paper-1",
    title: "Covalent BTK inhibitors and long-term outcomes in chronic lymphocytic leukemia",
    authors: ["A. Johnson", "M. Chen", "R. Patel"],
    journal: "Blood",
    year: 2024,
    doi: "10.1000/demo-btk-1",
    impactFactor: 20.3,
    quartile: "Q1",
    citationCount: 128,
    abstract:
      "Long-term follow-up confirms durable disease control with covalent BTK inhibition while highlighting resistance and tolerability constraints.",
    fullTextAvailable: true,
    fulltextSource: "pdf_ocr",
    isRetracted: false,
    paperType: "article",
    volume: "142",
    issue: "3",
    pages: "410-424",
  },
  {
    paperId: "demo-paper-2",
    title: "Non-covalent BTK inhibition after C481S-mediated resistance",
    authors: ["S. Garcia", "L. Wang"],
    journal: "Journal of Clinical Oncology",
    year: 2023,
    doi: "10.1000/demo-btk-2",
    impactFactor: 45.4,
    quartile: "Q1",
    citationCount: 86,
    abstract:
      "Reversible BTK inhibitors retain activity in patients previously exposed to covalent agents, including C481S-mutated disease.",
    fullTextAvailable: true,
    fulltextSource: "html_api",
    isRetracted: false,
    paperType: "clinical_trial",
    volume: "41",
    issue: "12",
    pages: "2210-2221",
  },
  {
    paperId: "demo-paper-3",
    title: "Comparative selectivity of second-generation BTK inhibitors",
    authors: ["N. Smith", "T. Ito", "H. Lee"],
    journal: "Leukemia",
    year: 2022,
    doi: null,
    impactFactor: 12.8,
    quartile: "Q1",
    citationCount: 52,
    abstract:
      "Second-generation inhibitors reduce off-target kinase binding, but clinical tolerability depends on patient history and comorbidity patterns.",
    fullTextAvailable: false,
    fulltextSource: "abstract_only",
    isRetracted: false,
    paperType: "review",
    volume: null,
    issue: null,
    pages: null,
  },
];

const DEMO_RELATED: RelatedPaper[] = [
  {
    candidateId: "cand-demo-1",
    doi: "10.1000/related-1",
    s2Id: "S2-DEMO-1",
    title: "Resistance mechanisms after targeted kinase inhibition in B-cell malignancies",
    authors: ["D. Miller", "E. Novak"],
    year: 2024,
    journal: "Cancer Discovery",
    citationCount: 34,
    isOpenAccess: true,
    abstract: "Demo related paper.",
  },
];
