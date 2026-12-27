import { db } from "@/DB/Client";
import { works, libraryWorks, evidenceObjects, retrievalViews } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import type { IngestionInput, IngestCoreResult } from "@/Types/Retrieval";
import type { BodyAssessment } from "@/Lib/FullText/BodyPresence";
import { computeTitleFingerprint } from "@/Lib/Paper/WorkIdentity";
import { findExistingWork } from "@/Services/Ingestion/IngestionRepository";
import { toStoredLocation } from "@/Services/Ingestion/ContentStore";
import { cleanAbstractText } from "@/Lib/Evidence/TextCleaning";
import { plainMetadataText } from "@/Lib/Paper/MetadataText";
import { NotFoundError } from "@/Lib/Errors/ApiError";

function findStoredWork(input: IngestionInput) {
  const metadata = input.metadata;
  const match = findExistingWork(metadata?.doi ?? null, computeTitleFingerprint(metadata?.title, metadata?.authors), {
    includeAbstractOnly: true,
  });
  return db
    .select()
    .from(works)
    .where(eq(works.id, match?.id ?? input.workId))
    .get();
}

/** Upgrade a metadata-only record in place, retaining its ID and all library tags. */
export function ingestionWorkId(input: IngestionInput): string {
  const stored = findStoredWork(input);
  return stored?.fulltextSource === "abstract_only" ? stored.id : input.workId;
}

/** Retain metadata only. No evidence objects, retrieval views or embedding jobs are created. */
export function retainAbstractOnly(
  input: IngestionInput,
  libraryId: string,
  contentHash: string | null,
  assessment: BodyAssessment,
  timings: Record<string, number> = {},
): IngestCoreResult {
  const stored = findStoredWork(input);
  const workId = stored?.id ?? input.workId;
  if (stored != null && stored.fulltextSource !== "abstract_only") {
    db.insert(libraryWorks).values({ libraryId, workId }).onConflictDoNothing().run();
    return {
      workId,
      isDuplicate: true,
      contentHash: stored.contentHash ?? "",
      objectCount: 0,
      pendingEmbeddings: [],
      timings,
    };
  }
  const metadata = input.metadata;
  const row = {
    ...stored,
    ...metadata,
    id: workId,
    fileLocation: toStoredLocation(contentHash != null ? input.pdfPath : (stored?.fileLocation ?? input.pdfPath)),
    sourceMode: input.sourceMode,
    contentHash: contentHash ?? stored?.contentHash ?? null,
    title: plainMetadataText(
      metadata?.title ?? (assessment.title.length > 0 ? assessment.title : (stored?.title ?? "Untitled")),
    ),
    abstract: cleanAbstractText(
      metadata?.abstract ?? (assessment.abstract.length > 0 ? assessment.abstract : stored?.abstract),
    ),
    authors: metadata?.authors != null ? JSON.stringify(metadata.authors) : stored?.authors,
    sources: metadata?.sources != null ? JSON.stringify(metadata.sources) : stored?.sources,
    isRetracted: metadata?.isRetracted == null ? stored?.isRetracted : Number(metadata.isRetracted),
    isOpenAccess: metadata?.isOpenAccess == null ? stored?.isOpenAccess : Number(metadata.isOpenAccess),
    titleFingerprint: computeTitleFingerprint(metadata?.title ?? assessment.title, metadata?.authors),
    embeddingStatus: "not_required",
    fulltextSource: "abstract_only",
    acquisitionTrace: JSON.stringify([{ provider: "body_presence", success: false, error: assessment.reason }]),
  } satisfies typeof works.$inferInsert;
  db.transaction((tx) => {
    tx.insert(works).values(row).onConflictDoUpdate({ target: works.id, set: row }).run();
    tx.insert(libraryWorks).values({ libraryId, workId }).onConflictDoNothing().run();
  });
  return {
    workId,
    isDuplicate: false,
    abstractOnly: true,
    contentHash: row.contentHash ?? "",
    objectCount: 0,
    pendingEmbeddings: [],
    timings,
  };
}

/**
 * Turn an indexed work whose stored text is not an article body (for example a paywalled page that
 * showed only the abstract) into an abstract-only record. Evidence objects and retrieval views are
 * removed; metadata and library tags stay. The caller removes the work's vectors first.
 */
export function demoteToAbstractOnly(workId: string, assessment: BodyAssessment): void {
  const stored = db.select({ abstract: works.abstract }).from(works).where(eq(works.id, workId)).get();
  if (stored == null) throw new NotFoundError(`Work not found: ${workId}`);
  db.transaction((tx) => {
    tx.delete(retrievalViews).where(eq(retrievalViews.workId, workId)).run();
    tx.delete(evidenceObjects).where(eq(evidenceObjects.workId, workId)).run();
    tx.update(works)
      .set({
        fulltextSource: "abstract_only",
        embeddingStatus: "not_required",
        abstract: cleanAbstractText(stored.abstract ?? (assessment.abstract.length > 0 ? assessment.abstract : null)),
        acquisitionTrace: JSON.stringify([{ provider: "body_presence", success: false, error: assessment.reason }]),
      })
      .where(eq(works.id, workId))
      .run();
  });
}
