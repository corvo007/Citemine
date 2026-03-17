import pMap from "p-map";
import {
  batchEmbedChunk,
  cleanupFailedWork,
  cleanupLanceDbForWorks,
  type PendingEmbedding,
} from "@/Services/Ingestion/Ingestion";
import { getSettings } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Semaphore";
import { BoundedQueue } from "@/Lib/BoundedQueue";
import { ingestStep } from "@/Services/Ingestion/Steps/IngestStep";
import type { StepContext } from "@/Lib/BaseStep";
import type { IngestionInput } from "@/Types/Retrieval";
import type { EmbeddingConfig } from "@/Types/Settings";

const EMBED_FLUSH_SIZE = 64;
const STALL_CHECK_MS = 5_000;

/** Input for a single paper ingestion */
export interface PipelineItem {
  input: IngestionInput;
  onProgress?: (step: string, status: string) => void;
}

/** Result for a single paper */
export interface PipelineResult {
  workId: string;
  status: "ingested" | "duplicate" | "failed";
  error?: string;
  timings?: { ingestMs: number };
}

/** Pipeline config (derived from settings, can be overridden) */
export interface PipelineConfig {
  concurrency: number;
  maxConcurrency: number;
  stallThresholdMs: number;
  libraryId?: string;
  signal?: AbortSignal;
}

/**
 * Unified ingestion pipeline. Accepts pre-downloaded PDFs with metadata.
 * Handles: hash dedup → OCR → projection → SQLite → batched embedding.
 *
 * Used by both local upload (Papers route) and online search (OnlineSearch).
 * All items enter simultaneously; ocrSem controls OCR concurrency;
 * BoundedQueue provides embed backpressure.
 */
export async function runIngestionPipeline(
  items: PipelineItem[],
  config?: Partial<PipelineConfig>,
): Promise<PipelineResult[]> {
  if (items.length === 0) return [];

  const settings = getSettings();
  const { onlineSearch } = settings;
  const concurrency = config?.concurrency ?? onlineSearch.initialConcurrency;
  const maxConcurrency = config?.maxConcurrency ?? onlineSearch.maxConcurrency;
  const stallThresholdMs = config?.stallThresholdMs ?? onlineSearch.stallThresholdMs;

  const ocrSem = new Semaphore(concurrency);
  const embedQueue = new BoundedQueue<PendingEmbedding>(EMBED_FLUSH_SIZE * 3);
  const embedDone = runEmbedFlusher(embedQueue, settings.embedding);

  let lastProgressTime = Date.now();
  const downloadedFiles: { workId: string; path: string }[] = [];

  // Stall detector — expands OCR concurrency when all workers are blocked
  const stallDetector = setInterval(() => {
    if (ocrSem.max >= maxConcurrency) return;
    if (Date.now() - lastProgressTime >= stallThresholdMs) {
      ocrSem.max++;
      ocrSem.release();
      lastProgressTime = Date.now();
      console.log(`[Pipeline] Stall → OCR concurrency expanded to ${ocrSem.max}`);
    }
  }, STALL_CHECK_MS);

  const results = await pMap(
    items,
    async (item): Promise<PipelineResult> => {
      const ctx: StepContext = {
        paperId: item.input.workId,
        semaphores: { ingest: ocrSem },
        onProgress: item.onProgress,
        libraryId: config?.libraryId,
        signal: config?.signal,
      };

      downloadedFiles.push({ workId: item.input.workId, path: item.input.pdfPath });

      try {
        const result = await ingestStep.run(
          {
            paper: { ...dummyNormalizedPaper, ...item.input.metadata },
            workId: item.input.workId,
            filePath: item.input.pdfPath,
            sourceMode: item.input.sourceMode,
          },
          ctx,
        );
        lastProgressTime = Date.now();

        if (result.output.isDuplicate) {
          return { workId: result.output.workId, status: "duplicate" };
        }

        await embedQueue.pushBatch(result.output.pendingEmbeddings);
        return {
          workId: result.output.workId,
          status: "ingested",
          timings: { ingestMs: result.durationMs },
        };
      } catch (err) {
        lastProgressTime = Date.now();
        return { workId: item.input.workId, status: "failed", error: (err as Error).message };
      }
    },
    { concurrency: Math.min(items.length, 50), stopOnError: false },
  );

  clearInterval(stallDetector);
  embedQueue.close();

  let embedFailed = false;
  try {
    await embedDone;
  } catch (err) {
    embedFailed = true;
    console.error(`[Pipeline] Embed flusher failed: ${(err as Error).message}`);
    for (const r of results) {
      if (r.status === "ingested") r.status = "failed";
    }
  }

  // Cleanup failed (skip duplicates — their files may belong to the original work)
  const succeeded = new Set(results.filter((r) => r.status === "ingested").map((r) => r.workId));
  const duplicates = new Set(results.filter((r) => r.status === "duplicate").map((r) => r.workId));
  const failedWorkIds: string[] = [];
  for (const { workId } of downloadedFiles) {
    if (!succeeded.has(workId) && !duplicates.has(workId)) failedWorkIds.push(workId);
  }

  // Clean orphan LanceDB vectors BEFORE deleting SQLite rows (need viewIds for lookup)
  if (embedFailed && failedWorkIds.length > 0) {
    await cleanupLanceDbForWorks(failedWorkIds);
  }

  for (const { workId, path } of downloadedFiles) {
    if (!succeeded.has(workId) && !duplicates.has(workId)) cleanupFailedWork(workId, path);
  }

  if (embedFailed) throw new Error("Embedding pipeline failed — cleaned up ingested items");

  return results;
}

// ─── Embed flusher ───

async function runEmbedFlusher(queue: BoundedQueue<PendingEmbedding>, embeddingConfig: EmbeddingConfig): Promise<void> {
  let total = 0;
  while (!queue.isClosed || queue.length > 0) {
    const batch = await queue.waitForDrain(EMBED_FLUSH_SIZE);
    if (batch.length === 0) continue;
    try {
      await batchEmbedChunk(batch, embeddingConfig);
    } catch (err) {
      console.error(`[Pipeline] Embed flusher error, closing queue: ${(err as Error).message}`);
      queue.close();
      throw err;
    }
    total += batch.length;
  }
  if (total > 0) console.log(`[Pipeline] Embed complete: ${total} total`);
}

// ─── Placeholder for IngestStep compatibility ───

import type { NormalizedPaper } from "@/Types/Retrieval";

const dummyNormalizedPaper: NormalizedPaper = {
  doi: null,
  title: "",
  authors: [],
  year: null,
  citationCount: null,
  isRetracted: false,
  pdfUrl: null,
  landingPageUrl: null,
  publisherDomain: null,
  journal: null,
  abstract: null,
};
