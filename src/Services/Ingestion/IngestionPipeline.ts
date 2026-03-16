import pMap from "p-map";
import { batchEmbedChunk, cleanupFailedWork, type PendingEmbedding } from "@/Services/Ingestion/Ingestion";
import { getSettings } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Semaphore";
import { BoundedQueue } from "@/Lib/BoundedQueue";
import { ingestStep } from "@/Services/Ingestion/Steps/IngestStep";
import type { StepContext } from "@/Lib/BaseStep";
import type { IngestionInput } from "@/Types/Retrieval";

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
  const embedDone = runEmbedFlusher(embedQueue);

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
      };

      downloadedFiles.push({ workId: item.input.workId, path: item.input.pdfPath });

      try {
        const result = await ingestStep.run(
          {
            paper: { ...dummyNormalizedPaper, ...item.input.metadata },
            workId: item.input.workId,
            filePath: item.input.pdfPath,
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
  await embedDone;

  // Cleanup failed (skip duplicates — their files may belong to the original work)
  const succeeded = new Set(results.filter((r) => r.status === "ingested").map((r) => r.workId));
  const duplicates = new Set(results.filter((r) => r.status === "duplicate").map((r) => r.workId));
  for (const { workId, path } of downloadedFiles) {
    if (!succeeded.has(workId) && !duplicates.has(workId)) cleanupFailedWork(workId, path);
  }

  return results;
}

// ─── Embed flusher ───

async function runEmbedFlusher(queue: BoundedQueue<PendingEmbedding>): Promise<void> {
  let total = 0;
  while (!queue.isClosed || queue.length > 0) {
    const batch = await queue.waitForDrain(EMBED_FLUSH_SIZE);
    if (batch.length === 0) continue;
    try {
      await batchEmbedChunk(batch);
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
  journal: null,
  abstract: null,
};
