import { initializeDatabase } from "@/db/seed";
import app from "@/app";

await initializeDatabase();

const PORT = 3000;
console.log(`Server running on http://localhost:${PORT}`);

export default {
  port: PORT,
  fetch: app.fetch,
};
