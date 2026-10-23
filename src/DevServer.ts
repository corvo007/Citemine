/** Dev server entry point — no idle timeout (watch mode). */
import "dotenv/config";
import { startServer } from "@/Server";

await startServer({ idleTimeoutMs: 0 });
