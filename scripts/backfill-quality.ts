/**
 * Backfill `works.impact_factor`, `works.sci_quartile`, and `works.source_quality`
 * from `journal_quality_cache` for papers ingested before the cachedQ fallback fix.
 *
 * Pure SQL — no API calls, completes in milliseconds.
 *
 * Usage: npx tsx scripts/backfill-quality.ts
 */
import { db } from "@/DB/Client";
import { sql } from "drizzle-orm";

const before = db.all(sql`
  SELECT COUNT(*) as total,
         SUM(CASE WHEN impact_factor IS NULL THEN 1 ELSE 0 END) as null_if,
         SUM(CASE WHEN sci_quartile IS NULL THEN 1 ELSE 0 END) as null_sq,
         SUM(CASE WHEN source_quality IS NULL THEN 1 ELSE 0 END) as null_sq2
  FROM works WHERE journal IS NOT NULL
`) as { total: number; null_if: number; null_sq: number; null_sq2: number }[];
const stats = before[0]!;
console.log(`Papers with journal: ${stats.total}`);
console.log(`  impact_factor NULL: ${stats.null_if}`);
console.log(`  sci_quartile NULL:  ${stats.null_sq}`);
console.log(`  source_quality NULL: ${stats.null_sq2}`);

const result = db.run(sql`
  UPDATE works SET
    impact_factor  = (SELECT impact_factor FROM journal_quality_cache WHERE journal_name = LOWER(TRIM(works.journal))),
    sci_quartile   = (SELECT sci_quartile  FROM journal_quality_cache WHERE journal_name = LOWER(TRIM(works.journal))),
    source_quality = (SELECT quality_tier  FROM journal_quality_cache WHERE journal_name = LOWER(TRIM(works.journal)))
  WHERE journal IS NOT NULL
    AND (impact_factor IS NULL OR sci_quartile IS NULL OR source_quality IS NULL)
    AND EXISTS (SELECT 1 FROM journal_quality_cache WHERE journal_name = LOWER(TRIM(works.journal)))
`);

console.log(`\nUpdated ${result.changes} rows`);

const after = db.all(sql`
  SELECT COUNT(*) as total,
         SUM(CASE WHEN impact_factor IS NULL THEN 1 ELSE 0 END) as null_if,
         SUM(CASE WHEN sci_quartile IS NULL THEN 1 ELSE 0 END) as null_sq,
         SUM(CASE WHEN source_quality IS NULL THEN 1 ELSE 0 END) as null_sq2
  FROM works WHERE journal IS NOT NULL
`) as { total: number; null_if: number; null_sq: number; null_sq2: number }[];
const a = after[0]!;
console.log(`\nAfter backfill:`);
console.log(`  impact_factor NULL: ${a.null_if}`);
console.log(`  sci_quartile NULL:  ${a.null_sq}`);
console.log(`  source_quality NULL: ${a.null_sq2}`);

process.exit(0);
