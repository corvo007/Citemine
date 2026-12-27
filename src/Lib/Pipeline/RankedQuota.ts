import { AbortError } from "@/Lib/Pipeline/PipelineContext";

type SlotState = "pending" | "parked" | "admitted" | "ingested" | "dropped";

/**
 * An ingestion quota filled in rank order, not in order of arrival.
 *
 * Candidates download concurrently, and a fast HTML paper used to take a slot from a better-ranked
 * PDF that was still downloading or already downloaded. Here a downloaded paper is admitted only while
 * fewer than `target` candidates ranked above it are still in play (downloading, waiting, ingesting or
 * ingested); otherwise it waits. A candidate leaves play when it fails, so the next one moves up.
 * Acquisition stops once the best-ranked `target` candidates in play are all ingested. Candidates
 * still downloading after `waitMs` stop holding back lower-ranked ones, so a hung download costs at
 * most that long.
 */
export class RankedQuota {
  private readonly states: SlotState[];
  private readonly waiters = new Map<number, (admitted: boolean) => void>();
  private expired = false;
  private stopped = false;
  private readonly timer: ReturnType<typeof setTimeout>;

  constructor(
    count: number,
    private readonly target: number,
    waitMs: number,
    private readonly onStop: () => void,
    private readonly signal?: AbortSignal,
  ) {
    this.states = Array.from({ length: count }, (): SlotState => "pending");
    this.timer = setTimeout(() => {
      this.expired = true;
      this.evaluate();
    }, waitMs);
    signal?.addEventListener("abort", () => this.close(), { once: true });
  }

  /** A downloaded candidate: resolves true when it may be ingested, false once the quota is met. */
  admit(rank: number): Promise<boolean> {
    if (this.signal?.aborted === true) return Promise.reject(new AbortError());
    if (!Number.isInteger(rank) || rank < 0 || rank >= this.states.length) {
      throw new RangeError(`RankedQuota: rank ${rank} is not one of the ${this.states.length} candidates`);
    }
    if (this.stopped || this.states[rank] !== "pending") return Promise.resolve(false);
    this.states[rank] = "parked";
    return new Promise<boolean>((resolve, reject) => {
      this.waiters.set(rank, (admitted) =>
        this.signal?.aborted === true ? reject(new AbortError()) : resolve(admitted),
      );
      this.evaluate();
    });
  }

  ingested(rank: number): void {
    this.states[rank] = "ingested";
    this.evaluate();
  }

  /** Failed to download or to ingest, or settled without a result: it no longer holds a place. */
  dropped(rank: number): void {
    if (this.states[rank] === "ingested") return;
    this.states[rank] = "dropped";
    this.evaluate();
  }

  /** Releases every waiting candidate (as not admitted) and the timer. */
  close(): void {
    clearTimeout(this.timer);
    this.stopped = true;
    for (const [rank, release] of this.waiters) {
      this.waiters.delete(rank);
      if (this.states[rank] === "parked") this.states[rank] = "dropped";
      release(false);
    }
  }

  private inPlay(state: SlotState): boolean {
    return state === "parked" || state === "admitted" || state === "ingested" || (state === "pending" && !this.expired);
  }

  private evaluate(): void {
    if (this.stopped) return;
    let above = 0;
    for (const [rank, state] of this.states.entries()) {
      if (state === "parked" && above < this.target) {
        this.states[rank] = "admitted";
        this.waiters.get(rank)?.(true);
        this.waiters.delete(rank);
      }
      if (this.inPlay(this.states[rank] ?? "dropped")) above++;
    }
    const best = this.states.filter((state) => this.inPlay(state)).slice(0, this.target);
    if (best.length === this.target && best.every((state) => state === "ingested")) {
      this.close();
      this.onStop();
    }
  }
}
