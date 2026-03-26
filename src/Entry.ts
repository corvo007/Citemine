import "dotenv/config";
import { setupLogging } from "@/Lib/Logger";
import { serve } from "@hono/node-server";
import { initializeDatabase } from "@/DB/Seed";
import { registerAllProviders } from "@/Lib/ProviderRegistry";
import { refreshModelCapabilities } from "@/Lib/ModelCapabilities";
import app from "@/App";

setupLogging();

await initializeDatabase();
registerAllProviders();

// Background: update model capabilities from LiteLLM (non-blocking)
void refreshModelCapabilities();

const PORT = Number(process.env["PORT"] ?? 3000);

serve({
  fetch: app.fetch,
  port: PORT,
  hostname: "127.0.0.1",
});

console.log(`Server running on http://localhost:${PORT}`);
