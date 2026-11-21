import type { BoundedQueue } from "@/Lib/Concurrency/BoundedQueue";
import { log } from "@/Lib/Logger";
import { PID, TID_BACKGROUND, type Tracer } from "@/Lib/Pipeline/Tracer";
import { safeAwait, type Result } from "@/Lib/Result";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import { batchEmbedChunk } from "@/Services/Ingestion/EmbeddingWriter";
import { getSettings } from "@/Services/Settings";
import type { PendingEmbedding } from "@/Types/Retrieval";

export interface EmbedFlusherStats {
  totalEmbeddings: number;
  batches: number;
}

/**
 * Background embed flusher — drains queue in batches, writes to LanceDB.
 *
 * It runs alongside the ingestion that fills the queue and is awaited only when that ends, so its
 * failure is a value rather than a rejection: rejected mid-run, it would have no handler yet and
 * surface as an unhandled rejection.
 */
export function runEmbedFlusher(
  queue: BoundedQueue<PendingEmbedding>,
  flushSize: number,
  tracer?: Tracer,
): Promise<Result<EmbedFlusherStats>> {
  return safeAwait(flushEmbeddings(queue, flushSize, tracer));
}

/**
 * Up to `embedding.concurrency` batches in flight. One at a time left the endpoint's other slots idle:
 * the 11-07 online runs spent a median 28.7 s embedding after their last paper was ingested. A slot is
 * taken before draining, so a batch keeps filling while every slot is busy.
 */
async function flushEmbeddings(
  queue: BoundedQueue<PendingEmbedding>,
  flushSize: number,
  tracer?: Tracer,
): Promise<EmbedFlusherStats> {
  const slots = new Semaphore(getSettings().embedding.concurrency ?? 1);
  const inFlight = new Set<Promise<void>>();
  let total = 0;
  let batches = 0;
  let failure: unknown = null;
  while ((!queue.isClosed || queue.length > 0) && failure == null) {
    await slots.acquire();
    const batch = await queue.waitForDrain(flushSize);
    if (batch.length === 0) {
      slots.release();
      continue;
    }
    const flushSpan = tracer?.startSpan("embed_flush", {
      kind: "embedding",
      pid: PID.INGESTION,
      tid: TID_BACKGROUND,
      attrs: { batchSize: batch.length, batchIndex: batches++ },
    });
    const task = batchEmbedChunk(batch, tracer)
      .then(() => {
        flushSpan?.end();
        total += batch.length;
      })
      .catch((err: unknown) => {
        flushSpan?.setStatus("error");
        flushSpan?.end();
        tracer?.event("embed_flusher_error", { pid: PID.INGESTION, attrs: { error: (err as Error).message } });
        log.error({ module: "Pipeline" }, `Embed flusher error, closing queue: ${(err as Error).message}`);
        failure ??= err;
        queue.close();
      })
      .finally(() => {
        slots.release();
        inFlight.delete(task);
      });
    inFlight.add(task);
  }
  await Promise.all(inFlight);
  if (failure != null) throw failure;
  return { totalEmbeddings: total, batches };
}
