/**
 * Bounded async queue with backpressure.
 * Producers `pushBatch()` and block when full.
 * Consumers `waitForDrain()` and block when empty.
 */
export class BoundedQueue<T> {
  private buf: T[] = [];
  private pushWaiters: Array<() => void> = [];
  private drainWaiters: Array<() => void> = [];
  private _closed = false;

  constructor(private maxSize: number) {}

  /** Push a single item. Awaits if queue is full. Returns false if closed or aborted. */
  async push(item: T, signal?: AbortSignal): Promise<boolean> {
    while (this.buf.length >= this.maxSize && !this._closed) {
      if (signal?.aborted === true) return false;
      const settled = await new Promise<"woken" | "aborted">((resolve) => {
        const waiter = () => {
          if (signal != null) signal.removeEventListener("abort", onAbort);
          resolve("woken");
        };
        const onAbort = () => {
          const idx = this.pushWaiters.indexOf(waiter);
          if (idx !== -1) this.pushWaiters.splice(idx, 1);
          resolve("aborted");
        };
        this.pushWaiters.push(waiter);
        if (signal != null) signal.addEventListener("abort", onAbort, { once: true });
      });
      if (settled === "aborted") return false;
    }
    if (this._closed) {
      return false;
    }
    this.buf.push(item);
    this.wakeDrainWaiters();
    return true;
  }

  /** Push multiple items. Awaits if queue is full between items. Wakes drain waiters once at the end (not per item) to avoid partial-batch flushes. Returns count of items pushed. */
  async pushBatch(items: T[], signal?: AbortSignal): Promise<number> {
    let pushed = 0;
    for (const item of items) {
      while (this.buf.length >= this.maxSize && !this._closed) {
        if (signal?.aborted === true) return pushed;
        const settled = await new Promise<"woken" | "aborted">((resolve) => {
          const waiter = () => {
            if (signal != null) signal.removeEventListener("abort", onAbort);
            resolve("woken");
          };
          const onAbort = () => {
            const idx = this.pushWaiters.indexOf(waiter);
            if (idx !== -1) this.pushWaiters.splice(idx, 1);
            resolve("aborted");
          };
          this.pushWaiters.push(waiter);
          if (signal != null) signal.addEventListener("abort", onAbort, { once: true });
        });
        if (settled === "aborted") return pushed;
      }
      if (this._closed) break;
      this.buf.push(item);
      pushed++;
    }
    if (pushed > 0) this.wakeDrainWaiters();
    return pushed;
  }

  /** Non-blocking drain up to batchSize items. */
  drain(batchSize: number): T[] {
    const batch = this.buf.splice(0, batchSize);
    if (batch.length > 0) this.wakePushWaiters();
    return batch;
  }

  /** Block until data is available, queue is closed, or signal is aborted. Returns drained batch. */
  async waitForDrain(batchSize: number, signal?: AbortSignal): Promise<T[]> {
    while (this.buf.length === 0 && !this._closed) {
      if (signal?.aborted === true) return [];
      const settled = await new Promise<"woken" | "aborted">((resolve) => {
        const waiter = () => {
          if (signal != null) signal.removeEventListener("abort", onAbort);
          resolve("woken");
        };
        const onAbort = () => {
          const idx = this.drainWaiters.indexOf(waiter);
          if (idx !== -1) this.drainWaiters.splice(idx, 1);
          resolve("aborted");
        };
        this.drainWaiters.push(waiter);
        if (signal != null) signal.addEventListener("abort", onAbort, { once: true });
      });
      if (settled === "aborted") return [];
    }
    return this.drain(batchSize);
  }

  /** Signal that no more items will be pushed. Wakes all waiters. */
  close(): void {
    this._closed = true;
    this.wakePushWaiters();
    this.wakeDrainWaiters();
  }

  get length(): number {
    return this.buf.length;
  }

  get isClosed(): boolean {
    return this._closed;
  }

  private wakePushWaiters(): void {
    const waiters = this.pushWaiters.splice(0);
    for (const w of waiters) w();
  }

  private wakeDrainWaiters(): void {
    const waiters = this.drainWaiters.splice(0);
    for (const w of waiters) w();
  }
}
