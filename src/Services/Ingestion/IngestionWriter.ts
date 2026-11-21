import { db } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews, libraryWorks, journalQualityCache } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import { generateId } from "@/Lib/IdGenerator";
import { cleanAbstractText } from "@/Lib/Evidence/TextCleaning";
import { plainMetadataText, journalQualityKey } from "@/Lib/Paper/MetadataText";
import { toStoredLocation } from "@/Services/Ingestion/ContentStore";
import type { PendingEmbedding, ProjectedObject } from "@/Types/Retrieval";

type SqliteTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Shared SQLite transaction: insert work + objects + views + library tag, collect pending embeddings */
export function writeProjectedToSqlite(
  projected: ProjectedObject[],
  libraryId: string,
  workRow: Omit<typeof works.$inferInsert, "authors" | "sources" | "isRetracted" | "isOpenAccess"> & {
    contentHash: string;
    authors?: string[];
    isRetracted?: boolean | null;
    isOpenAccess?: boolean | null;
    sources?: string[] | null;
  },
): PendingEmbedding[] {
  const pendingEmbeddings: PendingEmbedding[] = [];

  const cachedQ = lookupCachedQuality(workRow.journal ?? undefined);

  db.transaction((tx) => {
    const previous = tx.select().from(works).where(eq(works.id, workRow.id)).get();
    const workValues = {
      id: workRow.id,
      fileLocation: toStoredLocation(workRow.fileLocation),
      sourceMode: workRow.sourceMode,
      contentHash: workRow.contentHash,
      embeddingStatus: "pending",
      fulltextSource: /^https?:/.test(workRow.fileLocation) ? "html_api" : "pdf_ocr",
      title: workRow.title == null ? null : plainMetadataText(workRow.title),
      doi: workRow.doi,
      authors: workRow.authors !== undefined ? JSON.stringify(workRow.authors) : null,
      year: workRow.year,
      journal: workRow.journal,
      pdfUrl: workRow.pdfUrl,
      titleFingerprint: workRow.titleFingerprint ?? null,
      sourceQuality: cachedQ.tier,
      abstract: cleanAbstractText(workRow.abstract),
      citationCount: workRow.citationCount ?? null,
      isRetracted: workRow.isRetracted === true ? 1 : 0,
      s2Id: workRow.s2Id ?? null,
      landingPageUrl: workRow.landingPageUrl ?? null,
      publisherDomain: workRow.publisherDomain ?? null,
      impactFactor: workRow.impactFactor ?? cachedQ.impactFactor,
      sciQuartile: workRow.sciQuartile ?? cachedQ.sciQuartile,
      pmid: workRow.pmid ?? null,
      pmcid: workRow.pmcid ?? null,
      arxivId: workRow.arxivId ?? null,
      volume: workRow.volume ?? null,
      issue: workRow.issue ?? null,
      pages: workRow.pages ?? null,
      paperType: workRow.paperType ?? null,
      isOpenAccess: workRow.isOpenAccess === true ? 1 : 0,
      language: workRow.language ?? null,
      publisher: workRow.publisher ?? null,
      primaryCategory: workRow.primaryCategory ?? null,
      sources: workRow.sources != null && workRow.sources.length > 0 ? JSON.stringify(workRow.sources) : null,
    } satisfies typeof works.$inferInsert;
    if (previous?.fulltextSource === "abstract_only") {
      for (const field of [
        "title",
        "doi",
        "authors",
        "journal",
        "abstract",
        "s2Id",
        "landingPageUrl",
        "publisherDomain",
        "sciQuartile",
        "pmid",
        "pmcid",
        "arxivId",
        "volume",
        "issue",
        "pages",
        "paperType",
        "language",
        "publisher",
        "primaryCategory",
        "sources",
        "titleFingerprint",
      ] as const)
        workValues[field] = workValues[field] ?? previous[field];
      for (const field of ["year", "citationCount", "impactFactor", "sourceQuality"] as const)
        workValues[field] = workValues[field] ?? previous[field];
      if (workRow.isOpenAccess == null) workValues.isOpenAccess = previous.isOpenAccess ?? 0;
      if (workRow.isRetracted == null) workValues.isRetracted = previous.isRetracted ?? 0;
    }
    tx.insert(works)
      .values(workValues)
      .onConflictDoUpdate({
        target: works.id,
        set: workValues,
        setWhere: eq(works.fulltextSource, "abstract_only"),
      })
      .run();

    pendingEmbeddings.push(...insertProjectedObjects(tx, workRow.id, workRow.sourceMode, projected));
    tx.insert(libraryWorks).values({ libraryId, workId: workRow.id }).onConflictDoNothing().run();
  });

  return pendingEmbeddings;
}

/** Insert a work's evidence objects and retrieval views inside the caller's transaction; return what needs embedding. */
export function insertProjectedObjects(
  tx: SqliteTx,
  workId: string,
  sourceMode: string,
  projected: ProjectedObject[],
): PendingEmbedding[] {
  const pendingEmbeddings: PendingEmbedding[] = [];
  // Collect all values for batch insert (avoid 500+ individual INSERTs)
  const objValues: Array<typeof evidenceObjects.$inferInsert> = [];
  const viewValues: Array<typeof retrievalViews.$inferInsert> = [];

  for (const obj of projected) {
    const objectId = generateId();
    objValues.push({
      id: objectId,
      workId,
      objectType: obj.objectType,
      pageNum: obj.pageNum,
      sourcePage: obj.sourcePage,
      caption: obj.caption,
      semanticSummary: obj.semanticSummary,
      rawPayload: obj.rawPayload,
    });

    for (const view of obj.views) {
      const viewId = generateId();
      viewValues.push({
        id: viewId,
        workId,
        objectId,
        objectType: obj.objectType,
        viewType: view.viewType,
        pageNum: obj.pageNum,
        content: view.content,
        metadata: view.metadata,
      });

      if (shouldEmbed(view.viewType)) {
        pendingEmbeddings.push({
          viewId,
          objectId,
          workId,
          sourceMode,
          text: view.content,
          viewType: view.viewType,
          objectType: obj.objectType,
          pageNum: obj.pageNum,
          caption: obj.caption ?? "",
          metadata: view.metadata,
        });
      }
    }
  }

  // Batch insert with SQLite 999-variable guard (8 cols → 112 rows/batch)
  const OBJ_BATCH = 112;
  for (let i = 0; i < objValues.length; i += OBJ_BATCH) {
    tx.insert(evidenceObjects)
      .values(objValues.slice(i, i + OBJ_BATCH))
      .run();
  }
  const VIEW_BATCH = 112; // 8 cols → 112 rows/batch
  for (let i = 0; i < viewValues.length; i += VIEW_BATCH) {
    tx.insert(retrievalViews)
      .values(viewValues.slice(i, i + VIEW_BATCH))
      .run();
  }
  return pendingEmbeddings;
}

function shouldEmbed(viewType: string): boolean {
  return (
    viewType === "lexical_text" ||
    viewType === "caption_text" ||
    viewType === "keywords" ||
    viewType === "visual_embedding"
  );
}

/** Read quality tier from cache (populated during online search). No API call. */
function lookupCachedQuality(journal: string | undefined): {
  tier: number | null;
  impactFactor: number | null;
  sciQuartile: string | null;
} {
  if (journal === undefined) return { tier: null, impactFactor: null, sciQuartile: null };
  const row = db
    .select({
      qualityTier: journalQualityCache.qualityTier,
      impactFactor: journalQualityCache.impactFactor,
      sciQuartile: journalQualityCache.sciQuartile,
    })
    .from(journalQualityCache)
    .where(eq(journalQualityCache.journalName, journalQualityKey(journal)))
    .get();
  return {
    tier: row?.qualityTier ?? null,
    impactFactor: row?.impactFactor ?? null,
    sciQuartile: row?.sciQuartile ?? null,
  };
}
