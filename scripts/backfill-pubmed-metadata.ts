/**
 * Repair bibliographic fields that were missed by the older Europe PMC normalizer.
 *
 * This is intentionally a one-shot data migration rather than a startup fallback: current
 * ingestion already preserves Europe PMC's structured journal/author fields, while existing
 * databases need an explicit, observable backfill.
 *
 * Run: yarn -s tsx scripts/backfill-pubmed-metadata.ts
 */

import { db } from "@/DB/Client";
import { works } from "@/DB/Schema";
import { isNotNull } from "drizzle-orm";
import { normalizeEuropePmcEntry, searchEuropePmc } from "@/Providers/Search/PubMed";
import { enrichMissingWorkMetadata } from "@/Services/Ingestion/IngestionRepository";
import { isMissingMetadataString } from "@/Services/Ingestion/WorkIdentity";
import { normalizeEvidenceDoi } from "@/Services/Query/DeepResearch/EvidenceIdentity";

function hasStoredAuthors(value: string | null): boolean {
  if (value == null || value.trim().length === 0) return false;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.some((author) => typeof author === "string" && !isMissingMetadataString(author));
  } catch {
    return true;
  }
}

const candidates = db
  .select({
    id: works.id,
    title: works.title,
    doi: works.doi,
    authors: works.authors,
    journal: works.journal,
    sources: works.sources,
  })
  .from(works)
  .where(isNotNull(works.doi))
  .all()
  .filter(
    (work) =>
      work.sources?.includes("pubmed") === true &&
      (isMissingMetadataString(work.journal) || !hasStoredAuthors(work.authors)),
  );

if (candidates.length === 0) {
  console.log("PubMed metadata backfill: no incomplete DOI records found.");
  process.exit(0);
}

const query = `(${candidates.map((work) => `DOI:\"${work.doi}\"`).join(" OR ")})`;
const results = await searchEuropePmc(query, Math.min(Math.max(candidates.length * 2, 50), 100), "MED");
const normalizedPapers = results.map(normalizeEuropePmcEntry);
const normalizedByDoi = new Map(
  normalizedPapers.flatMap((paper) => {
    const doi = normalizeEvidenceDoi(paper.doi);
    return doi != null ? ([[doi, paper]] as const) : [];
  }),
);

let updated = 0;
const unresolved: Array<{ id: string; doi: string | null; title: string | null }> = [];
for (const work of candidates) {
  const doi = normalizeEvidenceDoi(work.doi);
  const paper = doi != null ? normalizedByDoi.get(doi) : undefined;
  if (paper == null) {
    unresolved.push({ id: work.id, doi: work.doi, title: work.title });
    continue;
  }
  const fields = enrichMissingWorkMetadata(work.id, {
    title: paper.title,
    doi: paper.doi ?? undefined,
    authors: paper.authors,
    year: paper.year ?? undefined,
    journal: paper.journal ?? undefined,
    abstract: paper.abstract ?? undefined,
    citationCount: paper.citationCount ?? undefined,
    pmid: paper.pmid ?? undefined,
    pmcid: paper.pmcid ?? undefined,
    volume: paper.volume ?? undefined,
    issue: paper.issue ?? undefined,
    pages: paper.pages ?? undefined,
    paperType: paper.paperType ?? undefined,
    language: paper.language ?? undefined,
  });
  if (fields.length > 0) {
    updated++;
    console.log(`${work.id}: ${fields.join(", ")}`);
  }
}

console.log(`PubMed metadata backfill: ${updated}/${candidates.length} records updated.`);
if (unresolved.length > 0) {
  console.warn(`Europe PMC returned no exact DOI match for ${unresolved.length} record(s):`);
  for (const work of unresolved) console.warn(`- ${work.id} | ${work.doi ?? "no DOI"} | ${work.title ?? "untitled"}`);
}
