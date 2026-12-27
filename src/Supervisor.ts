/**
 * Supervisor role entry — reached via Entry.ts when CITEMINE_ROLE=supervisor, the process ensureDaemon
 * detaches. It starts the daemon and waits for it: a daemon killed by a native crash logs nothing
 * itself, so the supervisor records how it ended (exit code or signal, its last stderr) for the next
 * daemon to show. It exits with the daemon's code, so ensureDaemon still sees a daemon that could not
 * start. Clean exits (idle shutdown, `citemine stop`, exit code 0) are not recorded.
 */
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import { daemonStderrPath, readTail, recordDaemonExit } from "@/Lib/Server/DaemonExit";
import { selfInvocation } from "@/Lib/Server/DaemonSpawn";

const stderrPath = daemonStderrPath();
mkdirSync(dirname(stderrPath), { recursive: true });
// A file rather than a pipe: a daemon writing to a pipe whose reader died would fail with EPIPE.
const stderr = openSync(stderrPath, "w");
const startedAt = new Date().toISOString();
const self = selfInvocation();
const daemon = spawn(self.command, self.args, {
  stdio: ["ignore", "ignore", stderr],
  windowsHide: true,
  env: {
    ...process.env,
    ...self.env,
    CITEMINE_ROLE: "daemon",
    // Only warnings and errors reach stderr; the full log is the daemon's own file.
    LOG_LEVEL: process.env["LOG_LEVEL"] ?? "warn",
  },
});
closeSync(stderr);

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  process.on(signal, () => daemon.kill(signal));
}

// A daemon that could not start wrote why here, and ensureDaemon reports it once this process exits.
const startErrorPath = process.env["CITEMINE_START_ERROR_PATH"];

function finish(exitCode: number | null, signal: string | null): void {
  if (exitCode !== 0 && !(startErrorPath != null && existsSync(startErrorPath))) {
    recordDaemonExit({
      exitCode,
      signal,
      startedAt,
      exitedAt: new Date().toISOString(),
      stderrTail: readTail(stderrPath),
    });
  }
  process.exit(exitCode ?? 1);
}

daemon.once("error", (error) => {
  // The daemon could not be started at all; its stderr file stays empty, so the reason goes there.
  recordDaemonExit({
    exitCode: null,
    signal: null,
    startedAt,
    exitedAt: new Date().toISOString(),
    stderrTail: error.stack ?? error.message,
  });
  process.exit(1);
});
daemon.once("exit", finish);
