import type { BoundedQueue } from "@/Lib/BoundedQueue";
import { log } from "@/Lib/Logger";
import { PID, TID_BACKGROUND, type Tracer } from "@/Lib/Pipeline/Tracer";
import { safeAwait, type Result } from "@/Lib/Result";
import { batchEmbedChunk } from "@/Services/Ingestion/EmbeddingWriter";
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

async function flushEmbeddings(
  queue: BoundedQueue<PendingEmbedding>,
  flushSize: number,
  tracer?: Tracer,
): Promise<EmbedFlusherStats> {
  let total = 0;
  let batches = 0;
  while (!queue.isClosed || queue.length > 0) {
    const batch = await queue.waitForDrain(flushSize);
    if (batch.length === 0) continue;
    const flushSpan = tracer?.startSpan("embed_flush", {
      kind: "embedding",
      pid: PID.INGESTION,
      tid: TID_BACKGROUND,
      attrs: { batchSize: batch.length, batchIndex: batches },
    });
    try {
      await batchEmbedChunk(batch, tracer);
      flushSpan?.end();
    } catch (err) {
      flushSpan?.setStatus("error");
      flushSpan?.end();
      tracer?.event("embed_flusher_error", { pid: PID.INGESTION, attrs: { error: (err as Error).message } });
      log.error({ module: "Pipeline" }, `Embed flusher error, closing queue: ${(err as Error).message}`);
      queue.close();
      throw err;
    }
    total += batch.length;
    batches++;
  }
  return { totalEmbeddings: total, batches };
}
