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

  /** Push a single item. Awaits if queue is full. Returns false if closed. */
  async push(item: T): Promise<boolean> {
    while (this.buf.length >= this.maxSize && !this._closed) {
      await new Promise<void>((r) => this.pushWaiters.push(r));
    }
    if (this._closed) {
      console.warn("[BoundedQueue] push() called on closed queue — item discarded");
      return false;
    }
    this.buf.push(item);
    this.wakeDrainWaiters();
    return true;
  }

  /** Push multiple items. Awaits if queue is full between items. Returns count of items pushed. */
  async pushBatch(items: T[]): Promise<number> {
    let pushed = 0;
    for (const item of items) {
      const ok = await this.push(item);
      if (!ok) break;
      pushed++;
    }
    return pushed;
  }

  /** Non-blocking drain up to batchSize items. */
  drain(batchSize: number): T[] {
    const batch = this.buf.splice(0, batchSize);
    if (batch.length > 0) this.wakePushWaiters();
    return batch;
  }

  /** Block until data is available or queue is closed. Returns drained batch. */
  async waitForDrain(batchSize: number): Promise<T[]> {
    while (this.buf.length === 0 && !this._closed) {
      await new Promise<void>((r) => this.drainWaiters.push(r));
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
