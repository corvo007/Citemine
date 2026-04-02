import "dotenv/config";
import { setupLogging } from "@/Lib/Logger";
import { serve } from "@hono/node-server";
import { initializeDatabase } from "@/DB/Seed";
import { sqlite } from "@/DB/Client";
import { registerAllProviders } from "@/Lib/ProviderRegistry";
import { refreshModelCapabilities } from "@/Lib/ModelCapabilities";
import { cleanupOrphanQueriesOnStartup, cleanupStaleQueries } from "@/Services/Query/QueryRepository";
import { getRunningTaskIds } from "@/Lib/TaskRegistry";
import app from "@/App";

setupLogging();

// Safety net: log-and-survive instead of crash on stray unhandled rejections.
// Root causes should still be fixed — this just prevents the server from dying.
process.on("unhandledRejection", (reason) => {
  console.error("[UNHANDLED REJECTION]", reason instanceof Error ? (reason.stack ?? reason.message) : reason);
});
process.on("uncaughtException", (err) => {
  console.error("[UNCAUGHT EXCEPTION]", err.stack ?? err.message);
  // uncaughtException leaves Node in an undefined state — exit after logging
  process.exit(1);
});

await initializeDatabase();
registerAllProviders();

// Startup: cancel any queries orphaned by previous crash/restart
const orphaned = cleanupOrphanQueriesOnStartup();
if (orphaned > 0) console.log(`[Startup] Cancelled ${orphaned} orphan query(s) from previous session`);

// Background: update model capabilities from LiteLLM (non-blocking)
void refreshModelCapabilities();

const PORT = Number(process.env["PORT"] ?? 3000);

serve({
  fetch: app.fetch,
  port: PORT,
  hostname: "127.0.0.1",
});

console.log(`Server running on http://localhost:${PORT}`);

// Periodic: clean up stale queries every 60s
const CLEANUP_INTERVAL_MS = 60_000;
const cleanupTimer = setInterval(() => {
  try {
    cleanupStaleQueries(getRunningTaskIds());
  } catch (err) {
    console.error("[OrphanCleanup] Periodic sweep failed:", (err as Error).message);
  }
}, CLEANUP_INTERVAL_MS);
cleanupTimer.unref(); // don't prevent process exit

// Graceful shutdown — flush WAL + optimize before exit
function shutdown() {
  console.log("[Server] Shutting down, closing database");
  try {
    sqlite.exec("PRAGMA optimize");
    sqlite.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    sqlite.close();
  } catch {
    /* best-effort */
  }
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
