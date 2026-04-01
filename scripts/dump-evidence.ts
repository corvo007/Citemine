import "dotenv/config";
process.env["ORT_LOG_LEVEL"] = "ERROR";
import { db } from "@/DB/Client";
import { contexts } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import { initializeDatabase } from "@/DB/Seed";

initializeDatabase();

const queryId = process.argv[2];
if (!queryId) { console.log("Usage: dump-evidence.ts <queryId>"); process.exit(1); }

const rows = db.select().from(contexts).where(eq(contexts.queryId, queryId)).all();
console.log(`Found ${rows.length} evidence rows for ${queryId}\n`);

for (const r of rows) {
  console.log("=".repeat(80));
  console.log(`Rank: ${r.rank} | id: ${r.id} | score: ${r.score}`);
  console.log(`Paper: ${r.docTitle} (${r.docYear})`);
  console.log(`Journal: ${r.docJournal} | DOI: ${r.docDoi ?? "n/a"}`);
  console.log(`Authors: ${r.docAuthors ?? "n/a"}`);
  console.log(`ObjectType: ${r.objectType} | FullText: ${r.fullTextAvailable}`);
  console.log("--- Evidence Text ---");
  console.log(r.sourceText ?? "(no sourceText)");
  console.log();
}
