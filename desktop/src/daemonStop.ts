import { existsSync } from "node:fs";

/** As long as DaemonClient.connectDaemon waits for a replaced daemon to go. */
const DAEMON_EXIT_WAIT_MS = 10_000;
const SHUTDOWN_REQUEST_TIMEOUT_MS = 3_000;
const HEALTH_PROBE_TIMEOUT_MS = 500;
const DAEMON_EXIT_POLL_MS = 200;

/** The daemon this shell talks to: its address and the port file it removes as the last step of shutdown. */
export type DaemonLocation = { origin: string; portFile: string };

export type DaemonStopOutcome = { kind: "stopped" } | { kind: "busy" } | { kind: "failed"; reason: string };

async function answersHealth(origin: string): Promise<boolean> {
  try {
    const res = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(HEALTH_PROBE_TIMEOUT_MS) });
    await res.body?.cancel();
    return true;
  } catch {
    return false; // No listener (or a listener that no longer answers) is what this probe asks about.
  }
}

/**
 * The daemon has exited once it no longer answers and its port file is gone. /health stops answering
 * at the first step of shutdown, before tasks are cancelled and the database is closed; the port file
 * is removed last (Server.ts shutdown), the same signal DaemonClient.connectDaemon waits for.
 */
async function daemonGone(daemon: DaemonLocation): Promise<boolean> {
  return !existsSync(daemon.portFile) && !(await answersHealth(daemon.origin));
}

async function waitForDaemonExit(daemon: DaemonLocation): Promise<boolean> {
  const deadline = Date.now() + DAEMON_EXIT_WAIT_MS;
  while (!(await daemonGone(daemon))) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, DAEMON_EXIT_POLL_MS));
  }
  return true;
}

/** Ask the daemon to shut down if no task runs, and report `stopped` only once it has exited. */
export async function stopDaemonIfIdle(daemon: DaemonLocation | null): Promise<DaemonStopOutcome> {
  if (daemon == null) return { kind: "failed", reason: "the shell is not connected to the CiteMine service" };
  let res: Response;
  try {
    res = await fetch(`${daemon.origin}/shutdown/idle`, {
      method: "POST",
      signal: AbortSignal.timeout(SHUTDOWN_REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    // Nothing answered: the daemon may already have exited (idle shutdown), which only its exit signal shows.
    if (await daemonGone(daemon)) return { kind: "stopped" };
    return {
      kind: "failed",
      reason: `shutdown request failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  await res.body?.cancel();
  if (res.status === 409) return { kind: "busy" };
  if (!res.ok) return { kind: "failed", reason: `shutdown request answered ${res.status}` };
  if (await waitForDaemonExit(daemon)) return { kind: "stopped" };
  return { kind: "failed", reason: `the service did not finish shutting down within ${DAEMON_EXIT_WAIT_MS / 1000} s` };
}
