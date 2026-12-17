import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/Lib/Api/Client";
import type { PaperChunk, PaperMetadata, PaperRelationResponse, RelatedPaper } from "@/Lib/Api/Types";
import { isAbortLike, readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import { CHUNK_WINDOW, relationFailure, type RelationFailure } from "./Detail";

export type RelationTab = "chunks" | "references" | "citations" | "similar";
type RelationKind = Exclude<RelationTab, "chunks">;
type Relations = Record<RelationKind, RelatedPaper[] | null>;

const EMPTY_RELATIONS: Relations = { references: null, citations: null, similar: null };
const NO_CHUNKS: PaperChunk[] = [];

/**
 * The paper open in the detail panel, with its passages and related papers. Every request answers for
 * one paper: opening another aborts the earlier paper's requests, and what was fetched is stored with
 * the id of the paper it belongs to, so a response that outlives its paper is never shown under the next.
 */
export function usePaperDetail() {
  const [selected, setSelected] = useState<PaperMetadata | null>(null);
  const [detailError, setDetailError] = useState<UiMessage | null>(null);
  const [chunkStart, setChunkStart] = useState(0);
  const [chunkState, setChunkState] = useState<{ paperId: string; chunks: PaperChunk[] } | null>(null);
  const [chunksLoading, setChunksLoading] = useState(false);
  const [relationTab, setRelationTab] = useState<RelationTab>("chunks");
  const [relationState, setRelationState] = useState<{ paperId: string; byTab: Relations } | null>(null);
  const [relationsLoading, setRelationsLoading] = useState(false);
  const [relationError, setRelationError] = useState<RelationFailure | null>(null);
  const [relationAttempt, setRelationAttempt] = useState(0);
  const openRequest = useRef<AbortController | null>(null);

  const paperId = selected?.paperId ?? null;
  const abstractOnly = selected?.fulltextSource === "abstract_only";
  const chunks = chunkState != null && chunkState.paperId === paperId ? chunkState.chunks : NO_CHUNKS;
  const relations = relationState != null && relationState.paperId === paperId ? relationState.byTab : EMPTY_RELATIONS;
  const relationLoaded = relationTab !== "chunks" && relations[relationTab] != null;

  const abortOpen = useCallback(() => {
    openRequest.current?.abort();
    openRequest.current = null;
  }, []);
  useEffect(() => abortOpen, [abortOpen]);

  const open = useCallback(
    async (paper: PaperMetadata) => {
      abortOpen();
      const controller = new AbortController();
      openRequest.current = controller;
      setSelected(paper);
      setDetailError(null);
      setChunkStart(0);
      setChunkState(null);
      setRelationTab("chunks");
      setRelationState(null);
      try {
        // Keep the list's library scope and its membership timestamp in the detail panel.
        const full = await api.getPaper(paper.paperId, undefined, controller.signal);
        if (controller.signal.aborted) return;
        setSelected({ ...full, libraryIds: paper.libraryIds, addedAt: paper.addedAt });
      } catch (error) {
        if (!controller.signal.aborted && !isAbortLike(error)) setDetailError(readError(error));
      }
    },
    [abortOpen],
  );

  const close = useCallback(() => {
    abortOpen();
    setSelected(null);
    setChunkStart(0);
    setChunkState(null);
    setRelationState(null);
  }, [abortOpen]);

  useEffect(() => {
    // An abstract-only paper has no body indexed: there are no passages to read.
    if (paperId == null || relationTab !== "chunks" || abstractOnly) return;
    const controller = new AbortController();
    setChunksLoading(true);
    setDetailError(null);
    api
      .readPaper({ paperId, startChunk: chunkStart, endChunk: chunkStart + CHUNK_WINDOW - 1 }, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setChunkState({ paperId, chunks: result.chunks });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted && !isAbortLike(error)) setDetailError(readError(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setChunksLoading(false);
      });
    return () => {
      controller.abort();
      setChunksLoading(false);
    };
  }, [abstractOnly, chunkStart, paperId, relationTab]);

  useEffect(() => {
    if (paperId == null || relationTab === "chunks" || relationLoaded) return;
    const kind = relationTab;
    const controller = new AbortController();
    setRelationsLoading(true);
    setRelationError(null);
    const request: Promise<PaperRelationResponse> =
      kind === "similar"
        ? api.getSimilarPapers(paperId, 10, controller.signal)
        : api.getPaperReferences(paperId, kind, 20, controller.signal);
    request
      .then((result) => {
        if (controller.signal.aborted) return;
        setRelationState((current) => ({
          paperId,
          byTab: { ...(current?.paperId === paperId ? current.byTab : EMPTY_RELATIONS), [kind]: result.papers },
        }));
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted && !isAbortLike(error)) setRelationError(relationFailure(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setRelationsLoading(false);
      });
    return () => {
      controller.abort();
      setRelationsLoading(false);
    };
  }, [paperId, relationAttempt, relationLoaded, relationTab]);

  const retryRelations = useCallback(() => {
    setRelationError(null);
    setRelationAttempt((attempt) => attempt + 1);
  }, []);

  return {
    selected,
    open,
    close,
    replaceSelected: setSelected,
    detailError,
    setDetailError,
    chunks,
    chunksLoading,
    chunkStart,
    setChunkStart,
    relationTab,
    setRelationTab,
    relations,
    relationsLoading,
    relationError,
    retryRelations,
  };
}
