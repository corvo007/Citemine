import { BoundedQueue } from "@/Lib/Concurrency/BoundedQueue";
import { InternalError } from "@/Lib/Errors/ApiError";
import { log } from "@/Lib/Logger";
import { PID, TID_BACKGROUND, type Tracer } from "@/Lib/Pipeline/Tracer";
import { safeAwait, type Result } from "@/Lib/Result";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import { batchEmbedChunk } from "@/Services/Ingestion/EmbeddingWriter";
import { markWorksEmbedded } from "@/Services/Ingestion/IngestionRepository";
import { getSettings } from "@/Services/Settings";
import type { PendingEmbedding } from "@/Types/Retrieval";

export interface EmbedFlusherStats {
  totalEmbeddings: number;
  batches: number;
}

export interface StartEmbedRunOptions {
  flushSize?: number;
  queueCapacity?: number;
  tracer?: Tracer;
}

/**
 * Active EmbedRun reference count per workId across all concurrent runs.
 * Prevents an earlier-finishing run from withdrawing a pending work that another active run
 * is still embedding (ONL-02).
 */
const activeEmbeddingWorkRefs = new Map<string, number>();

/** Whether any active EmbedRun still has pending embeddings in flight for this workId. */
export function hasActiveEmbeddingRun(workId: string): boolean {
  return (activeEmbeddingWorkRefs.get(workId) ?? 0) > 0;
}

/**
 * Owns a run's embedding queue, background flusher, and per-work completion countdown.
 *
 * A work is marked `embedding_status = "ready"` only after every pending item registered for it has
 * been written in a succeeded batch. Works spanning multiple concurrent batches stay `pending` (or
 * `reextracting`) if any batch fails or if queueing is cut short; works with zero embeddable views
 * are marked `ready` immediately on enqueue.
 */
export class EmbedRun {
  private readonly queue: BoundedQueue<PendingEmbedding>;
  private readonly remaining = new Map<string, number>();
  private readonly enqueued = new Set<string>();
  private readonly activeWorkIds = new Set<string>();
  private finalized = false;
  /** Resolves (never rejects) when the background flusher finishes draining or fails. */
  readonly done: Promise<Result<EmbedFlusherStats>>;

  constructor(opts: StartEmbedRunOptions = {}) {
    const flushSize = opts.flushSize ?? getSettings().embedding.batchSize ?? 64;
    const queueCapacity = opts.queueCapacity ?? flushSize * 3;
    this.queue = new BoundedQueue<PendingEmbedding>(queueCapacity);
    this.done = safeAwait(
      flushEmbeddings(this.queue, flushSize, (batch) => this.onBatchWritten(batch), opts.tracer),
    ).then((result) => {
      this.releaseAllActiveRefs();
      return result;
    });
  }

  /**
   * Register and queue all pending embeddings for a work.
   *
   * The expected count is recorded BEFORE pushing to the queue so a fast flusher draining an early
   * batch cannot decrement the count to 0 before the rest of the work is queued. If pushing is cut
   * short (queue closed or signal aborted), `remaining` never reaches 0 and the work stays non-ready.
   */
  async enqueue(workId: string, pending: PendingEmbedding[], signal?: AbortSignal): Promise<void> {
    for (const item of pending) {
      if (item.workId !== workId) {
        throw new InternalError(`EmbedRun.enqueue workId mismatch: expected ${workId}, got ${item.workId}`);
      }
    }
    this.enqueued.add(workId);
    if (pending.length === 0) {
      if (!this.queue.isClosed && signal?.aborted !== true) {
        markWorksEmbedded([workId]);
      }
      return;
    }
    if (this.queue.isClosed || this.finalized || signal?.aborted === true) {
      throw new Error(`Stopped after queueing 0 of ${pending.length} vectors`);
    }
    this.acquireActiveRef(workId);
    this.remaining.set(workId, (this.remaining.get(workId) ?? 0) + pending.length);
    const pushed = await this.queue.pushBatch(pending, signal);
    if (pushed < pending.length) {
      throw new Error(`Stopped after queueing ${pushed} of ${pending.length} vectors`);
    }
  }

  /** Close the queue so no more items enter, and wait for all in-flight batches to finish. */
  close(): Promise<Result<EmbedFlusherStats>> {
    this.queue.close();
    return this.done;
  }

  /** Every workId handed to `enqueue` during this run (including upgraded abstract-only ids). */
  enqueuedWorkIds(): string[] {
    return [...this.enqueued];
  }

  private acquireActiveRef(workId: string): void {
    if (this.finalized || this.activeWorkIds.has(workId)) return;
    this.activeWorkIds.add(workId);
    activeEmbeddingWorkRefs.set(workId, (activeEmbeddingWorkRefs.get(workId) ?? 0) + 1);
  }

  private releaseActiveRef(workId: string): void {
    if (!this.activeWorkIds.delete(workId)) return;
    const current = activeEmbeddingWorkRefs.get(workId) ?? 0;
    if (current <= 1) activeEmbeddingWorkRefs.delete(workId);
    else activeEmbeddingWorkRefs.set(workId, current - 1);
  }

  private releaseAllActiveRefs(): void {
    this.finalized = true;
    for (const workId of [...this.activeWorkIds]) {
      this.releaseActiveRef(workId);
    }
  }

  /**
   * Decrement per-work counts for items consumed by a succeeded batch, promoting works that reach 0.
   * Counts pending items (not written records) so views intentionally skipped by batchEmbedChunk
   * (e.g. blank/pipe-only text or unsupported visual views) still count as handled.
   */
  private onBatchWritten(batch: readonly PendingEmbedding[]): void {
    const completed: string[] = [];
    for (const item of batch) {
      const left = this.remaining.get(item.workId);
      if (left == null) continue;
      if (left <= 1) {
        this.remaining.delete(item.workId);
        completed.push(item.workId);
      } else {
        this.remaining.set(item.workId, left - 1);
      }
    }
    if (completed.length > 0) {
      markWorksEmbedded(completed);
      for (const workId of completed) this.releaseActiveRef(workId);
    }
  }
}

/** Start a background embedding run with per-work readiness tracking. */
export function startEmbedRun(opts?: StartEmbedRunOptions): EmbedRun {
  return new EmbedRun(opts);
}

/**
 * Up to `embedding.concurrency` batches in flight. One at a time left the endpoint's other slots idle:
 * the 11-07 online runs spent a median 28.7 s embedding after their last paper was ingested. A slot is
 * taken before draining, so a batch keeps filling while every slot is busy.
 */
async function flushEmbeddings(
  queue: BoundedQueue<PendingEmbedding>,
  flushSize: number,
  onBatchWritten: (batch: readonly PendingEmbedding[]) => void,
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
        onBatchWritten(batch);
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
