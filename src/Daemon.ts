/** Standalone daemon entry point — used by `serve --daemon` and auto-start. */
import "dotenv/config";
import { startServer } from "@/Lib/Daemon";

await startServer();
