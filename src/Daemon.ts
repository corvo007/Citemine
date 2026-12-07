/** Daemon role entry — reached via Entry.ts when CITEMINE_ROLE=daemon, started by the supervisor (Supervisor.ts). */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { startServer } from "@/Lib/Server/ServerStartup";
import { daemonStartErrorPath } from "@/Lib/Server/DaemonClient";
import { describeStartupError } from "@/Lib/Errors/StartupError";
import { captureError, flushTelemetry } from "@/Lib/Telemetry/Telemetry";

/** Start failures the user can act on (the port or data directory in use, data from a newer version); the rest are reported. */
const EXPECTED_START_FAILURES = new Set([
  "DATA_DIRECTORY_IN_USE",
  "DATABASE_BUSY",
  "DATA_NEWER_THAN_APP",
  "PORT_IN_USE",
]);

// No top-level await: SEA's CJS bundle forbids it. The server keeps the process alive.
void startServer({ autoPort: true }).catch(async (err: unknown) => {
  console.error(err);
  const failure = describeStartupError(err);
  // ensureDaemon reads the reason from here once the supervisor passes on this exit code.
  try {
    writeFileSync(daemonStartErrorPath(), JSON.stringify(failure));
  } finally {
    if (!EXPECTED_START_FAILURES.has(failure.code)) captureError(err, { area: "daemon_start", level: "fatal" });
    await flushTelemetry();
    process.exit(1);
  }
});
