/** Dev server entry point — no idle timeout (watch mode). */
import "dotenv/config";
import { startServer } from "@/Lib/Server/ServerStartup";

await startServer({ idleTimeoutMs: 0 });
