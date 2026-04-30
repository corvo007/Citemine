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
    // If max was increased (stall expansion), allow more through
    if (this.count < this.max && this.queue.length === 0) {
      this.count++;
      return;
    }
    const next = this.queue.shift();
    if (next != null) {
      next();
    } else {
      this.count++;
    }
  }

  /** Safely expand capacity and wake queued waiters without over-crediting. */
  resize(newMax: number): void {
    if (newMax <= this.max) return;
    const added = newMax - this.max;
    this.max = newMax;
    // Wake queued waiters up to the number of new permits
    let woken = 0;
    while (woken < added && this.queue.length > 0) {
      const next = this.queue.shift();
      if (next != null) {
        next();
        woken++;
      }
    }
    // Remaining permits go to available count
    this.count += added - woken;
  }

  get pending(): number {
    return this.queue.length;
  }

  get available(): number {
    return this.count;
  }
}
