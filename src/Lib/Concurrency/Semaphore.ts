/**
 * Classic promise-queue semaphore for bounding concurrency.
 * `max` is public so stall detectors can dynamically expand capacity.
 */
export class Semaphore {
  private count: number;
  private queue: Array<() => void> = [];

  constructor(public max: number) {
    this.count = max;
  }

  async acquire(signal?: AbortSignal): Promise<number> {
    if (signal?.aborted === true) {
      const err = new Error("Semaphore acquire aborted");
      err.name = "AbortError";
      throw err;
    }
    if (this.count > 0) {
      this.count--;
      return 0;
    }
    const enqueueTime = Date.now();
    return new Promise<number>((resolve, reject) => {
      const waiter = () => {
        if (signal != null) signal.removeEventListener("abort", onAbort);
        resolve(Date.now() - enqueueTime);
      };

      const onAbort = () => {
        const idx = this.queue.indexOf(waiter);
        if (idx !== -1) {
          this.queue.splice(idx, 1);
          const err = new Error("Semaphore acquire aborted");
          err.name = "AbortError";
          reject(err);
        }
      };

      this.queue.push(waiter);

      if (signal != null) {
        signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  }

  release(): void {
    // When max was shrunk below active in-flight calls, pay down the deficit before waking waiters.
    if (this.count < 0) {
      this.count++;
      return;
    }
    const next = this.queue.shift();
    if (next != null) {
      next();
    } else if (this.count < this.max) {
      this.count++;
    }
  }

  /** Safely adjust capacity up or down while preserving the inFlight + count === max invariant. */
  resize(newMax: number): void {
    if (newMax <= 0 || newMax === this.max) return;
    this.count += newMax - this.max;
    this.max = newMax;
    while (this.count > 0 && this.queue.length > 0) {
      const next = this.queue.shift();
      if (next != null) {
        this.count--;
        next();
      }
    }
  }

  get pending(): number {
    return this.queue.length;
  }

  get available(): number {
    return this.count;
  }
}
