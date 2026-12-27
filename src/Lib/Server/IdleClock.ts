/**
 * IdleClock — decides when an idle daemon should exit.
 *
 * Wall-clock time keeps running while the machine sleeps, but the process does not. Measuring idleness
 * only from the last request made an overnight suspend look like hours without use: the first check after
 * waking shut the daemon down within ~30 s, before an open page's 2-minute heartbeat could arrive. A check
 * that runs far later than scheduled therefore marks a resume and restarts the idle window.
 */

/** Suspend threshold: a check later than one full interval (and at least 10 s) is not timer jitter. */
const MIN_SUSPEND_LATENESS_MS = 10_000;

export type IdleCheck = { action: "keep" } | { action: "resumed"; suspendedMs: number } | { action: "shutdown" };

export class IdleClock {
  /** Check interval: at most 30 s, at least 100 ms, never longer than the timeout itself. */
  readonly intervalMs: number;
  private lastActivity: number;
  private lastCheck: number;

  constructor(
    private readonly timeoutMs: number,
    now = Date.now(),
  ) {
    this.intervalMs = Math.min(30_000, Math.max(100, timeoutMs));
    this.lastActivity = now;
    this.lastCheck = now;
  }

  /** A request arrived or a task is running. */
  touch(now = Date.now()): void {
    this.lastActivity = now;
  }

  /** Called every `intervalMs`; `busy` = tasks are running. */
  check(busy: boolean, now = Date.now()): IdleCheck {
    const lateMs = now - this.lastCheck - this.intervalMs;
    this.lastCheck = now;
    if (busy) {
      this.touch(now);
      return { action: "keep" };
    }
    if (lateMs > Math.max(this.intervalMs, MIN_SUSPEND_LATENESS_MS)) {
      this.touch(now);
      return { action: "resumed", suspendedMs: lateMs };
    }
    return now - this.lastActivity > this.timeoutMs ? { action: "shutdown" } : { action: "keep" };
  }
}
