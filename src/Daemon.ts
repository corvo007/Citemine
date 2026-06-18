/** Daemon role entry — reached via Entry.ts when CITEMINE_ROLE=daemon. */
import "dotenv/config";
import { startServer } from "@/Lib/Daemon";

// No top-level await: SEA's CJS bundle forbids it. The server keeps the process alive.
void startServer().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
