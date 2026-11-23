/** Daemon role entry — reached via Entry.ts when CITEMINE_ROLE=daemon, started by the supervisor (Supervisor.ts). */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { startServer } from "@/Lib/Server/ServerStartup";
import { daemonStartErrorPath } from "@/Lib/Server/DaemonClient";
import { describeStartupError } from "@/Lib/Errors/StartupError";

// No top-level await: SEA's CJS bundle forbids it. The server keeps the process alive.
void startServer({ autoPort: true }).catch((err: unknown) => {
  console.error(err);
  // ensureDaemon reads the reason from here once the supervisor passes on this exit code.
  try {
    writeFileSync(daemonStartErrorPath(), JSON.stringify(describeStartupError(err)));
  } finally {
    process.exit(1);
  }
});
