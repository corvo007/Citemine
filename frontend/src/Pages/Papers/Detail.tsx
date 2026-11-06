import { useState } from "react";
import { BookOpen, ChevronLeft, ChevronRight, ExternalLink, Loader2, RefreshCw, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { apiUrl } from "@/Lib/Api/Base";
import { ApiError } from "@/Lib/Api/Client";
import { readError } from "@/Lib/Errors";
import { asRecord } from "@/Lib/Records";
import { paperLookupUnavailableSchema } from "@/Types/Library";
import type { PaperChunk, PaperMetadata, RelatedPaper } from "@/Lib/Api/Types";
import { AuthorList } from "@/Components/AuthorList";
import { Dialog } from "@/Components/Dialog";
import { Markdown } from "@/Components/Markdown";
import { normalizeInlineTable } from "@/Components/SourceInspector";
import { Badge, Button, IconButton, cn } from "@/Components/Ui";
import { FulltextSourceBadge } from "@/Components/SourceBadges";
import { CHUNK_WINDOW } from "./Shared";
import { AddedTime } from "./AddedTime";

/** Why a relation tab has nothing to show, and whether trying again could change that. */
export interface RelationFailure {
  message: UiMessage;
  retryable: boolean;
}

/** A paper with no DOI or Semantic Scholar ID has nothing to look its relations up by: no retry helps. */
export function relationFailure(error: unknown): RelationFailure {
  const details = error instanceof ApiError ? asRecord(error.payload).details : undefined;
  return paperLookupUnavailableSchema.safeParse(details).success
    ? { message: { key: "papers.noLookupIdentifier" }, retryable: false }
    : { message: readError(error), retryable: true };
}

export function PaperDetail({
  paper,
  chunks,
  chunksLoading,
  chunkStart,
  relationTab,
  relations,
  relationsLoading,
  relationError,
  onRetryRelations,
  detailError,
  onClose,
  onChunkStart,
  onTab,
  libraryNames,
  onShowLibrary,
  onRemoveFromLibrary,
}: {
  paper: PaperMetadata;
  chunks: PaperChunk[];
  chunksLoading: boolean;
  chunkStart: number;
  relationTab: "chunks" | "references" | "citations" | "similar";
  relations: Record<"references" | "citations" | "similar", RelatedPaper[] | null>;
  relationsLoading: boolean;
  relationError: RelationFailure | null;
  onRetryRelations: () => void;
  detailError: UiMessage | null;
  onClose: () => void;
  onChunkStart: (start: number) => void;
  onTab: (tab: "chunks" | "references" | "citations" | "similar") => void;
  libraryNames: Map<string, string>;
  /** Filters the list to one tag: the way to a Deep Research run's papers, which the pickers do not list. */
  onShowLibrary: (libraryId: string) => void;
  /** Removing the paper from one library leaves its other tags in place. */
  onRemoveFromLibrary: (libraryId: string) => void;
}) {
  const { t } = useTranslation();
  const pdfHref = apiUrl(`/api/papers/${encodeURIComponent(paper.paperId)}/pdf`);
  const libraryIds = paper.libraryIds ?? [];
  // A paper no library tags is deleted, with its PDF, when the daemon next starts: removing its last
  // tag asks first.
  const [lastLibrary, setLastLibrary] = useState<string | null>(null);
  const lastLibraryName = lastLibrary == null ? "" : (libraryNames.get(lastLibrary) ?? lastLibrary);
  const [expandedAbstractId, setExpandedAbstractId] = useState<string | null>(null);
  const abstractExpanded = expandedAbstractId === paper.paperId;

  return (
    <aside className="absolute inset-y-0 right-0 z-20 flex w-full max-w-full shrink-0 flex-col border-l border-line bg-surface shadow-xl sm:w-[420px] sm:max-w-[calc(100%-2rem)] xl:relative xl:z-auto xl:max-w-[45vw] xl:shadow-none">
      <div className="flex min-h-12 items-center gap-2 border-b border-line px-4 py-2">
        <BookOpen size={17} className="text-muted" />
        <div className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{t("papers.detailTitle")}</div>
        <IconButton label={t("papers.close")} icon={X} onClick={onClose} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="border-b border-line px-4 py-4">
          <h2 className="text-base font-semibold leading-snug text-ink">{paper.title}</h2>
          <AuthorList
            key={paper.paperId}
            authors={paper.authors}
            unknown={t("papers.unknownAuthors")}
            className="mt-2 text-xs leading-relaxed text-muted"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge>{paper.year || t("papers.noDate")}</Badge>
            <Badge>{paper.journal || t("papers.journalUnknown")}</Badge>
            {paper.quartile != null && <Badge>{paper.quartile}</Badge>}
            <FulltextSourceBadge source={paper.fulltextSource} />
          </div>
          <div className="mt-2 text-xs text-muted">
            <AddedTime value={paper.addedAt} />
          </div>
          {paper.abstract != null && (
            <div className="mt-3">
              <p className={cn("text-sm leading-relaxed text-ink-2", !abstractExpanded && "line-clamp-5")}>
                {paper.abstract}
              </p>
              {paper.abstract.length > 240 && (
                <button
                  type="button"
                  onClick={() => setExpandedAbstractId(abstractExpanded ? null : paper.paperId)}
                  className="mt-1 text-xs font-medium text-accent hover:underline"
                >
                  {t(abstractExpanded ? "common.collapse" : "common.expand")}
                </button>
              )}
            </div>
          )}
          {detailError != null && <div className="mt-3 text-xs text-danger">{messageText(detailError)}</div>}
          <div className="mt-3 flex flex-wrap gap-2">
            {paper.doi != null && paper.doi.length > 0 && (
              <a
                href={`https://doi.org/${paper.doi}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs font-medium text-ink-2 hover:bg-surface-2"
              >
                <ExternalLink size={13} />
                {t("papers.openSource")}
              </a>
            )}
            {paper.hasLocalPdf && (
              <a
                href={pdfHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs font-medium text-ink-2 hover:bg-surface-2"
              >
                <ExternalLink size={13} />
                PDF
              </a>
            )}
          </div>
          {libraryIds.length > 0 && (
            <div className="mt-3">
              <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-faint">
                {t("papers.inLibraries")}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {libraryIds.map((id) => {
                  const name = libraryNames.get(id) ?? id;
                  return (
                    <span
                      key={id}
                      className="inline-flex max-w-full items-center gap-1 rounded-md border border-line bg-surface-2 py-0.5 pl-2 pr-1 text-xs text-ink-2"
                    >
                      <button
                        type="button"
                        onClick={() => onShowLibrary(id)}
                        title={t("papers.showLibrary", { name })}
                        className="truncate rounded text-left hover:text-accent-ink hover:underline"
                      >
                        {name}
                      </button>
                      <button
                        type="button"
                        onClick={() => (libraryIds.length === 1 ? setLastLibrary(id) : onRemoveFromLibrary(id))}
                        title={t("papers.removeFromLibrary", { name })}
                        aria-label={t("papers.removeFromLibrary", { name })}
                        className="rounded p-0.5 text-faint hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2 size={11} />
                      </button>
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="flex border-b border-line">
          <DetailTab active={relationTab === "chunks"} onClick={() => onTab("chunks")}>
            {t("papers.tabChunks")}
          </DetailTab>
          <DetailTab active={relationTab === "references"} onClick={() => onTab("references")}>
            {t("papers.tabRefs")}
          </DetailTab>
          <DetailTab active={relationTab === "citations"} onClick={() => onTab("citations")}>
            {t("papers.tabCited")}
          </DetailTab>
          <DetailTab active={relationTab === "similar"} onClick={() => onTab("similar")}>
            {t("papers.tabSimilar")}
          </DetailTab>
        </div>

        <Dialog
          open={lastLibrary != null}
          onOpenChange={(open) => {
            if (!open) setLastLibrary(null);
          }}
          title={t("papers.removeLastTitle")}
          footer={
            <>
              <Button onClick={() => setLastLibrary(null)}>{t("papers.cancel")}</Button>
              <Button
                variant="danger"
                icon={Trash2}
                onClick={() => {
                  if (lastLibrary != null) onRemoveFromLibrary(lastLibrary);
                  setLastLibrary(null);
                }}
              >
                {t("papers.removeLastConfirm")}
              </Button>
            </>
          }
        >
          <p className="leading-relaxed text-ink-2">{t("papers.removeLastBody", { name: lastLibraryName })}</p>
        </Dialog>

        {relationTab === "chunks" && paper.fulltextSource === "abstract_only" ? (
          <div className="space-y-3 p-4">
            <p className="text-sm text-muted">{t("papers.abstractOnlyNoChunks")}</p>
            {paper.abstract != null && (
              <p className="whitespace-pre-wrap rounded-md border border-line bg-surface-2 p-3 text-sm leading-relaxed text-ink-2">
                {paper.abstract}
              </p>
            )}
          </div>
        ) : relationTab === "chunks" ? (
          <div className="p-4">
            <div className="mb-3 flex items-center gap-2">
              <IconButton
                label={t("papers.prevGroup")}
                icon={ChevronLeft}
                disabled={chunkStart === 0 || chunksLoading}
                onClick={() => onChunkStart(Math.max(0, chunkStart - CHUNK_WINDOW))}
              />
              <div className="font-mono text-xs text-muted">
                {chunks.length > 0
                  ? `${chunkStart + 1}–${chunkStart + chunks.length}`
                  : `${chunkStart}–${chunkStart + CHUNK_WINDOW}`}
              </div>
              <IconButton
                label={t("papers.nextGroup")}
                icon={ChevronRight}
                disabled={chunks.length < CHUNK_WINDOW || chunksLoading}
                onClick={() => onChunkStart(chunkStart + CHUNK_WINDOW)}
              />
              {chunksLoading && <Loader2 size={14} className="animate-spin text-faint" />}
            </div>
            {chunks.length === 0 && !chunksLoading ? (
              <div className="rounded-md border border-dashed border-line-strong bg-surface-2 p-5 text-center text-sm text-faint">
                {t("papers.noChunks")}
              </div>
            ) : (
              <div className="space-y-3">
                {chunks.map((chunk) => (
                  <div key={chunk.objectId} className="rounded-md border border-line bg-surface-2 p-3">
                    <div className="mb-1 flex items-center gap-2 text-[11px] text-faint">
                      <span className="font-mono">#{chunk.chunkIndex}</span>
                      <span>{chunk.objectType ?? "text"}</span>
                    </div>
                    <Markdown content={normalizeInlineTable(chunk.content)} size="sm" />
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <RelationList
            items={relations[relationTab]}
            loading={relationsLoading}
            error={relationError}
            onRetry={onRetryRelations}
          />
        )}
      </div>
    </aside>
  );
}

function RelationList({
  items,
  loading,
  error,
  onRetry,
}: {
  items: RelatedPaper[] | null;
  loading: boolean;
  error: RelationFailure | null;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  if (loading) {
    return (
      <div className="flex items-center gap-2 p-5 text-sm text-muted">
        <Loader2 size={14} className="animate-spin" />
        {t("common.loading")}
      </div>
    );
  }
  if (error != null && !error.retryable) return <p className="p-5 text-sm text-muted">{messageText(error.message)}</p>;
  if (error != null) {
    return (
      <div className="p-5">
        <p className="text-sm text-danger">{messageText(error.message)}</p>
        <p className="mt-1 text-xs text-muted">{t("papers.relationUnavailable")}</p>
        <Button icon={RefreshCw} onClick={onRetry} className="mt-3">
          {t("common.retry")}
        </Button>
      </div>
    );
  }
  if (items == null || items.length === 0) return <div className="p-5 text-sm text-faint">{t("common.noPapers")}</div>;
  return (
    <div className="divide-y divide-line">
      {items.map((paper) => (
        <div key={paper.candidateId} className="px-4 py-3">
          <div className="line-clamp-2 text-sm font-medium text-ink">{paper.title}</div>
          <div className="mt-1 text-xs text-muted">
            {[
              paper.year,
              paper.journal,
              paper.citationCount != null ? `${paper.citationCount} ${t("papers.cites")}` : null,
            ]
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
      className={`-mb-px border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors ${active ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}
    >
      {children}
    </button>
  );
}
