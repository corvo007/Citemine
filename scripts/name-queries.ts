/**
 * Name the runs recorded before titles were generated (dev entry point): each query without a title
 * gets one from its question, the way a new run is named.
 *
 * Usage:
 *   npx tsx scripts/name-queries.ts [--dry-run] [--limit N]
 *
 * Run it after the daemon has started once with this version (startup adds the title column). Set
 * CITEMINE_DATA_DIR when running outside the checkout that owns the data.
 * --dry-run prints the titles without storing them.
 */

import { desc, isNull } from "drizzle-orm";
import { db } from "@/DB/Client";
import { queries } from "@/DB/Schema";
import { initLogger } from "@/Lib/Logger";
import { generateQueryTitle } from "@/Services/Query/QueryTitle";
import { setQueryTitle } from "@/Services/Query/QueryRepository";

const argv = process.argv.slice(2);
const dryRun = argv.includes("--dry-run");
const limitAt = argv.indexOf("--limit");
const limit = limitAt >= 0 ? Number(argv[limitAt + 1]) : undefined;
if (limit != null && !(Number.isInteger(limit) && limit > 0)) throw new Error("--limit takes a positive integer");

await initLogger({ mode: "cli", level: process.env["LOG_LEVEL"] ?? "warn" });
const untitled = db
  .select({ id: queries.id, question: queries.question })
  .from(queries)
  .where(isNull(queries.title))
  .orderBy(desc(queries.createdAt))
  .limit(limit ?? -1)
  .all();
console.log(`${untitled.length} untitled runs${dryRun ? " (dry run: nothing is stored)" : ""}`);

let named = 0;
for (const query of untitled) {
  const title = await generateQueryTitle(query.question, AbortSignal.timeout(60_000));
  const asked = query.question.replace(/\s+/gu, " ").slice(0, 70);
  if (title == null) {
    console.warn(`  ${query.id}  (no usable title)  ← ${asked}`);
    continue;
  }
  if (!dryRun) setQueryTitle(query.id, title);
  named++;
  console.log(`  ${query.id}  ${title}  ← ${asked}`);
}
console.log(`${dryRun ? "Would name" : "Named"} ${named} of ${untitled.length}`);
