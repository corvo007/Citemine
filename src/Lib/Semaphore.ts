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

  async acquire(): Promise<void> {
    if (this.count > 0) {
      this.count--;
      return;
    }
    return new Promise<void>((resolve) => this.queue.push(resolve));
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

  get pending(): number {
    return this.queue.length;
  }

  get available(): number {
    return this.count;
  }
}
