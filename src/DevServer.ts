/** Dev server entry point — no idle timeout (watch mode). */
import "dotenv/config";
import { startServer } from "@/Lib/ServerStartup";

await startServer({ idleTimeoutMs: 0 });
