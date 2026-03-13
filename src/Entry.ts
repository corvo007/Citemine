import { serve } from "@hono/node-server";
import { initializeDatabase } from "@/DB/Seed";
import app from "@/App";

await initializeDatabase();

const PORT = 3000;

serve({
  fetch: app.fetch,
  port: PORT,
});

console.log(`Server running on http://localhost:${PORT}`);
