/**
 * Backfill `works.language` for papers that were ingested before language detection was added.
 * Reads text chunks from evidence_objects, runs detectLanguageFromChunks, updates works.language.
 *
 * Usage: npx tsx scripts/backfill-language.ts [--library <id>]
 */
import { db } from "@/DB/Client";
import { sql } from "drizzle-orm";
import { detectLanguageFromChunks } from "@/Lib/LanguageDetect";

const args = process.argv.slice(2);
const libIdx = args.indexOf("--library");
const libraryFilter = libIdx >= 0 ? args[libIdx + 1] : null;

// Get all works with null language
const worksToFix = (libraryFilter
  ? db.all(sql`SELECT w.id, w.title FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE w.language IS NULL AND lw.library_id = ${libraryFilter}`)
  : db.all(sql`SELECT id, title FROM works WHERE language IS NULL`)
) as { id: string; title: string | null }[];

console.log(`Found ${worksToFix.length} papers with null language${libraryFilter ? ` in library ${libraryFilter}` : ""}`);

let updated = 0;
let skipped = 0;
const langCounts: Record<string, number> = {};

for (let i = 0; i < worksToFix.length; i++) {
  const w = worksToFix[i]!;
  try {
    // Read a few text chunks — substr to avoid loading full content into memory
    const chunks = db.all(
      sql`SELECT substr(raw_payload, 1, 300) as sample FROM evidence_objects WHERE work_id = ${w.id} AND object_type = 'text' LIMIT 8`
    ) as { sample: string | null }[];

    const texts = chunks.map((c) => c.sample).filter((t): t is string => t != null && t.length > 30);
    if (texts.length === 0) {
      skipped++;
      continue;
    }

    const lang = detectLanguageFromChunks(texts);
    if (lang !== "other") {
      db.run(sql`UPDATE works SET language = ${lang} WHERE id = ${w.id}`);
      updated++;
      langCounts[lang] = (langCounts[lang] ?? 0) + 1;
    } else {
      skipped++;
    }

    if ((i + 1) % 50 === 0) console.log(`  Progress: ${i + 1}/${worksToFix.length}`);
  } catch (err) {
    console.error(`  Error on ${w.id}: ${(err as Error).message}`);
    skipped++;
  }
}

console.log(`Updated: ${updated}, Skipped: ${skipped}`);
console.log("Language counts:", langCounts);

// Show final distribution
const dist = (libraryFilter
  ? db.all(sql`SELECT w.language, COUNT(*) as n FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ${libraryFilter} GROUP BY w.language ORDER BY n DESC`)
  : db.all(sql`SELECT language, COUNT(*) as n FROM works GROUP BY language ORDER BY n DESC`)
) as { language: string | null; n: number }[];
console.log("\nFinal distribution:");
for (const row of dist) {
  console.log(`  ${row.language ?? "null"}: ${row.n}`);
}

process.exit(0);
