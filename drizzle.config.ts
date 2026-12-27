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
  // Back up first: a change that rebuilds a table can fail half-way in drizzle-kit (docs/plans/2026-10-31-schema-single-source.md §5).
  tablesFilter: ["!retrieval_views_fts*", "!query_history_fts*"],
} satisfies Config;
