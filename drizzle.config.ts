import { join } from "node:path";
import type { Config } from "drizzle-kit";

// The daemon's database: CITEMINE_DATA_DIR when set, as the daemon resolves it, else the repository's data/.
const dataDir = process.env["CITEMINE_DATA_DIR"] ?? "./data";

export default {
  schema: "./src/DB/Schema.ts",
  out: "./drizzle",
  dialect: "sqlite",
  dbCredentials: {
    url: join(dataDir, "app.db"),
  },
  // The FTS5 table and its shadow tables are not in Schema.ts (Seed.ts creates them); push leaves them alone.
  tablesFilter: ["!retrieval_views_fts*"],
} satisfies Config;
