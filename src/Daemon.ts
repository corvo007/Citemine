/** Daemon role entry — reached via Entry.ts when CITEMINE_ROLE=daemon. */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { startServer } from "@/Lib/ServerStartup";
import { daemonStartErrorPath } from "@/Lib/DaemonClient";
import { describeStartupError } from "@/Lib/StartupError";

// No top-level await: SEA's CJS bundle forbids it. The server keeps the process alive.
void startServer({ autoPort: true }).catch((err: unknown) => {
  console.error(err);
  // ensureDaemon starts this process with its output ignored and reads the reason from here.
  try {
    writeFileSync(daemonStartErrorPath(), JSON.stringify(describeStartupError(err)));
  } finally {
    process.exit(1);
  }
});
