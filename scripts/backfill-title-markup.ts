/**
 * Clean stored titles that kept character references or inline markup (dev entry point). Europe PMC
 * (PubMed), CORE, OpenAlex and Semantic Scholar deliver titles such as "&lt;i&gt;in vivo&lt;/i&gt;",
 * "<sup>18</sup>F" or "ex&nbsp;vivo", and ingestion stored them as delivered until 2026-10-31. Each
 * value is rewritten with plainMetadataText, the function ingestion now applies, together with the
 * copies derived from it:
 *   - works.title, and works.title_fingerprint recomputed from the stored title and authors (the
 *     dedup key; titles cleaned with SQL on 10-23 kept the fingerprint of their marked-up form)
 *   - contexts.doc_title / doc_journal (quick-search evidence snapshots read by history and follow-ups)
 *   - paper_references.cited_title / cited_journal (citation lists)
 * Retrieval views are not rewritten (stock chunk cleanup was dropped on 10-27): their "Title >
 * Section: " header keeps the title as projected and readers match it by the title's letters; their
 * FTS rows and vectors stay as indexed. The script counts the views whose header differs.
 *
 * Usage:
 *   npx tsx scripts/backfill-title-markup.ts [--apply]
 *
 * Without --apply it prints every change and stores nothing; --apply writes them in one transaction.
 * Set CITEMINE_DATA_DIR when running outside the checkout that owns the data.
 */

import { and, eq, sql } from "drizzle-orm";
import { db } from "@/DB/Client";
import { contexts, paperReferences, retrievalViews, works } from "@/DB/Schema";
import { initLogger } from "@/Lib/Logger";
import { plainMetadataText } from "@/Lib/Paper/MetadataText";
import { computeTitleFingerprint } from "@/Lib/Paper/WorkIdentity";
import { safeParseAuthors } from "@/Services/Query/Evidence";

const apply = process.argv.slice(2).includes("--apply");
await initLogger({ mode: "cli", level: process.env["LOG_LEVEL"] ?? "warn" });

const cleaned = (value: string | null): string | null => (value == null ? null : plainMetadataText(value));
const show = (value: string | null): string => JSON.stringify(value);

// works: title, and the fingerprint derived from it
const workRows = db
  .select({ id: works.id, title: works.title, authors: works.authors, fingerprint: works.titleFingerprint })
  .from(works)
  .all();
const workUpdates: Array<{ id: string; title: string | null; fingerprint: string | null }> = [];
let titleChanges = 0;
let staleHeaders = 0;
for (const row of workRows) {
  const title = cleaned(row.title);
  const fingerprint = computeTitleFingerprint(title, safeParseAuthors(row.authors) ?? undefined);
  if (title === row.title && fingerprint === row.fingerprint) continue;
  workUpdates.push({ id: row.id, title, fingerprint });
  if (title !== row.title && title != null) {
    titleChanges++;
    const headers = db
      .select({ n: sql<number>`count(*)` })
      .from(retrievalViews)
      .where(
        and(
          eq(retrievalViews.workId, row.id),
          eq(retrievalViews.viewType, "lexical_text"),
          sql`substr(${retrievalViews.content}, 1, length(${title})) != ${title}`,
        ),
      )
      .get();
    staleHeaders += headers?.n ?? 0;
    console.log(`works.title  ${row.id}\n  - ${show(row.title)}\n  + ${show(title)}`);
    console.log(
      `  fingerprint ${row.fingerprint} → ${fingerprint}; ${headers?.n ?? 0} view headers spell it otherwise`,
    );
  } else {
    console.log(`works.title_fingerprint  ${row.id}  ${row.fingerprint} → ${fingerprint}  ${show(row.title)}`);
  }
}

// contexts: snapshot copies, grouped by value since one paper recurs across runs
const contextRows = db
  .select({ queryId: contexts.queryId, id: contexts.id, docTitle: contexts.docTitle, docJournal: contexts.docJournal })
  .from(contexts)
  .all();
const contextUpdates = contextRows.filter(
  (row) => cleaned(row.docTitle) !== row.docTitle || cleaned(row.docJournal) !== row.docJournal,
);
const contextChanges = new Map<string, number>();
for (const row of contextUpdates) {
  for (const [field, value] of [
    ["doc_title", row.docTitle],
    ["doc_journal", row.docJournal],
  ] as const) {
    if (cleaned(value) === value) continue;
    const key = `contexts.${field}\n  - ${show(value)}\n  + ${show(cleaned(value))}`;
    contextChanges.set(key, (contextChanges.get(key) ?? 0) + 1);
  }
}
for (const [change, count] of contextChanges) console.log(change.replace("\n", ` ×${count}\n`));

// paper_references: citation lists
const referenceUpdates = db
  .select({
    id: paperReferences.id,
    citedTitle: paperReferences.citedTitle,
    citedJournal: paperReferences.citedJournal,
  })
  .from(paperReferences)
  .all()
  .filter(
    (row) => plainMetadataText(row.citedTitle) !== row.citedTitle || cleaned(row.citedJournal) !== row.citedJournal,
  );
for (const row of referenceUpdates) {
  console.log(`paper_references  ${row.id}`);
  if (plainMetadataText(row.citedTitle) !== row.citedTitle)
    console.log(`  title   - ${show(row.citedTitle)}\n          + ${show(plainMetadataText(row.citedTitle))}`);
  if (cleaned(row.citedJournal) !== row.citedJournal)
    console.log(`  journal - ${show(row.citedJournal)}\n          + ${show(cleaned(row.citedJournal))}`);
}

console.log(
  `\n${titleChanges} titles and ${workUpdates.length - titleChanges} further fingerprints, ` +
    `${contextUpdates.length} evidence snapshots, ${referenceUpdates.length} references` +
    `${apply ? "" : " (dry run: nothing is stored; pass --apply to write)"}`,
);
console.log(
  `${staleHeaders} retrieval views of the retitled works spell the title otherwise in their header (kept as indexed)`,
);

if (apply) {
  db.transaction((tx) => {
    for (const row of workUpdates)
      tx.update(works).set({ title: row.title, titleFingerprint: row.fingerprint }).where(eq(works.id, row.id)).run();
    for (const row of contextUpdates)
      tx.update(contexts)
        .set({ docTitle: cleaned(row.docTitle), docJournal: cleaned(row.docJournal) })
        .where(and(eq(contexts.queryId, row.queryId), eq(contexts.id, row.id)))
        .run();
    for (const row of referenceUpdates)
      tx.update(paperReferences)
        .set({ citedTitle: plainMetadataText(row.citedTitle), citedJournal: cleaned(row.citedJournal) })
        .where(eq(paperReferences.id, row.id))
        .run();
  });
  console.log("Written.");
}
