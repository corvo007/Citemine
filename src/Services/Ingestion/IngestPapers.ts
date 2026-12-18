import { type NormalizedPaper } from "@/Services/Online/SearchDispatch";
import { acquirePapers, type AcquisitionConfig } from "@/Services/Ingestion/AcquisitionPipeline";
import {
  finishIngestionRun,
  ingestSingleItem,
  type FinishIngestionRunResult,
} from "@/Services/Ingestion/IngestionPipeline";
import { prewarmOcr } from "@/Services/Ingestion/OCR";
import { startEmbedRun } from "@/Services/Ingestion/EmbedFlusher";
import { getSettings } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";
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
  const embedRun = startEmbedRun({ flushSize: embedBatchSize });
  let ingested: string[] = [];
  const skipped: string[] = [];
  const abstractOnly: Array<{ workId: string; title: string; doi: string | null; reason: string }> = [];
  const failed: Array<{ title: string; doi: string | null; reason: string }> = [];
  const paperTidMap = new Map<string, number>();
  /** Non-duplicate works this run attempted to ingest, keyed by workId for withdrawal & failure reporting. */
  const attempted = new Map<string, { title: string; doi: string | null }>();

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

  let finished!: FinishIngestionRunResult;
  try {
    await acquirePapers(
      papers,
      libraryId,
      acqConfig,
      async (item, paper) => {
        const paperInfo = { title: paper.title, doi: paper.doi };
        attempted.set(item.input.workId, paperInfo);
        const result = await ingestSingleItem(item, {
          ocrSem,
          embedRun,
          libraryId,
          signal: effectiveSignal,
          tracer,
          paperTidMap,
        });
        if (result.status === "ingested") {
          attempted.set(result.workId, paperInfo);
          ingested.push(result.workId);
          onProgress?.({
            code: "papers_ingested",
            message: `Ingested ${ingested.length}/${papers.length}`,
            metrics: { ingested: ingested.length, total: papers.length },
          });
        } else if (result.status === "duplicate") {
          attempted.delete(item.input.workId);
          skipped.push(result.workId);
        } else if (result.status === "abstract-only") {
          attempted.delete(item.input.workId);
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
  } finally {
    finished = await finishIngestionRun(embedRun, attempted.keys());
  }

  const { embed, incomplete } = finished;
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
  }

  if (incomplete.length > 0) {
    const incompleteSet = new Set(incomplete);
    const reason = embed.ok ? "Stopped before all its vectors were written" : `Embedding failed: ${embedError}`;
    for (const id of ingested) {
      if (!incompleteSet.has(id)) continue;
      const info = attempted.get(id);
      failed.push({ title: info?.title ?? "Untitled", doi: info?.doi ?? null, reason });
    }
    ingested = ingested.filter((id) => !incompleteSet.has(id));
  }

  return { ingested, skipped, abstractOnly, failed, embedFailed, embedError };
}
