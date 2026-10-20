import { db } from "@/DB/Client";
import { works, libraryWorks } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import type { IngestionInput, IngestCoreResult } from "@/Types/Retrieval";
import type { BodyAssessment } from "@/Lib/BodyPresence";
import { computeTitleFingerprint } from "@/Services/Ingestion/WorkIdentity";
import { findExistingWork } from "@/Services/Ingestion/IngestionRepository";
import { cleanAbstractText } from "@/Lib/TextCleaning";

function findStoredWork(input: IngestionInput) {
  const metadata = input.metadata;
  const match = findExistingWork(
    metadata?.doi ?? null,
    computeTitleFingerprint(metadata?.title, metadata?.authors),
    true,
  );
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
    fileLocation: contentHash != null ? input.pdfPath : (stored?.fileLocation ?? input.pdfPath),
    sourceMode: input.sourceMode,
    contentHash: contentHash ?? stored?.contentHash ?? null,
    title: metadata?.title ?? (assessment.title.length > 0 ? assessment.title : (stored?.title ?? "Untitled")),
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
