/** Daemon role entry — reached via Entry.ts when CITEMINE_ROLE=daemon. */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { startServer } from "@/Server";
import { daemonStartErrorPath } from "@/Lib/DaemonClient";

// No top-level await: SEA's CJS bundle forbids it. The server keeps the process alive.
void startServer().catch((err: unknown) => {
  console.error(err);
  // ensureDaemon starts this process with its output ignored and reads the reason from here.
  try {
    writeFileSync(daemonStartErrorPath(), err instanceof Error ? err.message : String(err));
  } finally {
    process.exit(1);
  }
});
