import { type NormalizedPaper } from "@/Services/Online/SearchDispatch";
import { acquirePapers, type AcquisitionConfig } from "@/Services/Ingestion/AcquisitionPipeline";
import { ingestSingleItem } from "@/Services/Ingestion/IngestionPipeline";
import { prewarmOcr } from "@/Services/Ingestion/OCR";
import { runEmbedFlusher } from "@/Services/Ingestion/EmbedFlusher";
import { cleanupLanceDbForWorks, cleanupFailedWork } from "@/Services/Ingestion/Ingestion";
import { getWorkEmbeddingStatus } from "@/Services/Ingestion/IngestionRepository";
import { getSettings } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import { BoundedQueue } from "@/Lib/Concurrency/BoundedQueue";
import { type PendingEmbedding } from "@/Services/Ingestion/Ingestion";
import type { ProgressLine } from "@/Types/Progress";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { ACQUISITION_CONCURRENCY } from "@/Lib/Pipeline/PipelineConstants";

/**
 * Ingest a set of pre-searched NormalizedPapers into a library.
 * Used by DR ingest_papers tool after agent selects candidates.
 */
export async function ingestPapers(
  papers: NormalizedPaper[],
  libraryId: string,
  onProgress?: (line: ProgressLine) => void,
  signal?: AbortSignal,
  tracer?: Tracer,
): Promise<{
  ingested: string[];
  skipped: string[];
  /** Kept in the library with metadata and abstract only: no body is indexed. */
  abstractOnly: Array<{ workId: string; title: string; doi: string | null; reason: string }>;
  failed: Array<{ title: string; doi: string | null; reason: string }>;
  embedFailed?: boolean;
  embedError?: string;
}> {
  // Overall 5-minute timeout: prevents pipeline deadlock under high concurrency
  // (20+ DR agents sharing embedding API + LanceDB write lock).
  const INGEST_TIMEOUT_MS = 300_000;
  const timeoutSignal = AbortSignal.timeout(INGEST_TIMEOUT_MS);
  const effectiveSignal = signal != null ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  const settings = getSettings();
  prewarmOcr(); // while the papers download
  const config = settings.onlineSearch;
  const embedBatchSize = settings.embedding.batchSize ?? 64;
  const ocrSem = new Semaphore(config.initialConcurrency);
  const embedQueue = new BoundedQueue<PendingEmbedding>(embedBatchSize * 3);
  const embedDone = runEmbedFlusher(embedQueue, embedBatchSize);
  let ingested: string[] = [];
  const skipped: string[] = [];
  const abstractOnly: Array<{ workId: string; title: string; doi: string | null; reason: string }> = [];
  const failed: Array<{ title: string; doi: string | null; reason: string }> = [];
  const paperTidMap = new Map<string, number>();

  const acqConfig: AcquisitionConfig = {
    fullText: config.fullText,
    fullTextProviders: config.fullTextProviders,
    pdfSourceProviders: config.pdfSourceProviders,
    downloadProviders: config.downloadProviders,
    acquisitionMode: config.acquisitionMode,
    fulltextConcurrency: config.initialConcurrency,
    downloadConcurrency: config.initialConcurrency,
    pMapConcurrency: ACQUISITION_CONCURRENCY,
    tracer,
    paperTidMap,
  };

  await acquirePapers(
    papers,
    libraryId,
    acqConfig,
    async (item) => {
      const result = await ingestSingleItem(item, {
        ocrSem,
        embedQueue,
        libraryId,
        signal: effectiveSignal,
        tracer,
        paperTidMap,
      });
      if (result.status === "ingested") {
        ingested.push(result.workId);
        onProgress?.({
          code: "papers_ingested",
          message: `Ingested ${ingested.length}/${papers.length}`,
          metrics: { ingested: ingested.length, total: papers.length },
        });
      } else if (result.status === "duplicate") {
        skipped.push(result.workId);
      } else if (result.status === "abstract-only") {
        abstractOnly.push({
          workId: result.workId,
          title: item.input.metadata?.title ?? "Untitled",
          doi: item.input.metadata?.doi ?? null,
          reason: "the fetched text has no article body",
        });
      }
    },
    (paper, reason, retainedWorkId) => {
      if (retainedWorkId != null) {
        abstractOnly.push({
          workId: retainedWorkId,
          title: paper.title,
          doi: paper.doi,
          reason: `no full text: ${reason}`,
        });
      } else {
        failed.push({ title: paper.title, doi: paper.doi, reason });
      }
    },
    effectiveSignal,
    (workId) => skipped.push(workId),
  );

  embedQueue.close();
  const embed = await embedDone;
  const embedFailed = !embed.ok;
  const embedError = embed.ok ? undefined : embed.error.message;
  if (embed.ok) {
    onProgress?.({
      code: "embedding_done",
      message: `Embedding done: ${embed.data.totalEmbeddings} vectors in ${embed.data.batches} batches`,
      metrics: { vectors: embed.data.totalEmbeddings, batches: embed.data.batches },
    });
  } else {
    onProgress?.({ code: "embedding_failed", message: `Embedding failed: ${embedError}`, error: embedError });
    const failedIds = ingested.filter((id) => getWorkEmbeddingStatus(id) !== "ready");
    if (failedIds.length > 0) {
      await cleanupLanceDbForWorks(failedIds);
      for (const id of failedIds) cleanupFailedWork(id);
    }
    ingested = ingested.filter((id) => !failedIds.includes(id));
  }

  return { ingested, skipped, abstractOnly, failed, embedFailed, embedError };
}
