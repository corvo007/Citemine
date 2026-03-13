import type { Config } from "drizzle-kit";

export default {
  schema: "./src/DB/Schema.ts",
  out: "./drizzle",
  dialect: "sqlite",
  dbCredentials: {
    url: "./data/app.db",
  },
} satisfies Config;
