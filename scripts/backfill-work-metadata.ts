/**
 * Fill missing authors and journals on stored works (dev entry point): each work with a DOI and no
 * authors or journal is looked up in Crossref + OpenAlex, the way a new ingestion is, and only the
 * missing fields are written — existing values are never replaced.
 *
 * Usage:
 *   npx tsx scripts/backfill-work-metadata.ts [--dry-run] [--limit N]
 *
 * Set CITEMINE_DATA_DIR when running outside the checkout that owns the data.
 * --dry-run prints the fields each work would gain without storing them.
 */

import { and, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import pMap from "p-map";
import { db } from "@/DB/Client";
import { works } from "@/DB/Schema";
import { initLogger } from "@/Lib/Logger";
import { resolveMetadataByDoi } from "@/Services/Ingestion/LocalMetadata";
import { buildMissingWorkMetadataPatch, enrichMissingWorkMetadata } from "@/Services/Ingestion/IngestionRepository";

const argv = process.argv.slice(2);
const dryRun = argv.includes("--dry-run");
const limitAt = argv.indexOf("--limit");
const limit = limitAt >= 0 ? Number(argv[limitAt + 1]) : undefined;
if (limit != null && !(Number.isInteger(limit) && limit > 0)) throw new Error("--limit takes a positive integer");

await initLogger({ mode: "cli", level: process.env["LOG_LEVEL"] ?? "warn" });
const missing = or(
  isNull(works.authors),
  inArray(works.authors, ["", "[]"]),
  isNull(works.journal),
  eq(works.journal, ""),
);
const candidates = db
  .select({ id: works.id, doi: works.doi })
  .from(works)
  .where(and(isNotNull(works.doi), ne(works.doi, ""), missing))
  .limit(limit ?? -1)
  .all();
console.log(`${candidates.length} works with a DOI and no authors or journal${dryRun ? " (dry run: nothing is stored)" : ""}`);

let filled = 0;
let unchanged = 0;
let notFound = 0;
await pMap(
  candidates,
  async ({ id, doi }) => {
    if (doi == null) return;
    const metadata = await resolveMetadataByDoi(doi, AbortSignal.timeout(60_000));
    if (metadata == null) {
      notFound++;
      console.log(`  not found  ${doi}`);
      return;
    }
    let fields: string[];
    if (dryRun) {
      const existing = db.select().from(works).where(eq(works.id, id)).get();
      fields = existing == null ? [] : Object.keys(buildMissingWorkMetadataPatch(existing, metadata));
    } else {
      fields = enrichMissingWorkMetadata(id, metadata);
    }
    if (fields.length === 0) unchanged++;
    else filled++;
    console.log(`  ${fields.length === 0 ? "unchanged " : "filled    "} ${doi}  ${fields.join(", ")}`);
  },
  { concurrency: 4 },
);
console.log(`filled ${filled}, unchanged ${unchanged}, not found ${notFound}`);
