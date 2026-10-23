import { db } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import { existsSync } from "node:fs";
import { z } from "zod";
import { parsePdf } from "@/Services/Ingestion/OCR";
import { contentPath, getOcrCache, setOcrCache } from "@/Services/Ingestion/ContentStore";
import { insertProjectedObjects } from "@/Services/Ingestion/IngestionWriter";
import { batchEmbedChunk, cleanupLanceDbForWorks } from "@/Services/Ingestion/EmbeddingWriter";
import { projectRegions } from "@/Lib/ObjectProjection";
import { assessBodyPresence } from "@/Lib/BodyPresence";
import { diffExtraction, type ExtractedContent, type ExtractionDiff } from "@/Lib/ExtractionDiff";
import { getSettings } from "@/Services/Settings";
import { NotFoundError } from "@/Lib/ApiError";
import { log } from "@/Lib/Logger";

/**
 * Re-extract an indexed PDF with the current extraction pipeline and replace its evidence
 * in place: the works row, library tags and metadata stay; evidence objects, retrieval
 * views and vectors are rebuilt. Dev entry point (scripts/reextract-works.ts); not wired
 * into routes or MCP.
 */

export interface ReextractOptions {
  /** Extract and diff, but leave the database untouched. */
  dryRun: boolean;
  signal?: AbortSignal;
  onStatus?: (message: string) => void;
}

export interface ReextractResult {
  workId: string;
  title: string | null;
  status: "updated" | "dry_run" | "skipped";
  reason?: string;
  diff?: ExtractionDiff;
  timings: Record<string, number>;
}

const rawPayloadSchema = z.object({ content: z.string() }).passthrough();

export async function reextractWork(workId: string, opts: ReextractOptions): Promise<ReextractResult> {
  const timings: Record<string, number> = {};
  const row = db.select().from(works).where(eq(works.id, workId)).get();
  if (row == null) throw new NotFoundError(`Work not found: ${workId}`);
  const base = { workId, title: row.title, timings };

  if (row.fulltextSource !== "pdf_ocr") {
    return { ...base, status: "skipped", reason: `fulltext_source is ${row.fulltextSource ?? "empty"}, not pdf_ocr` };
  }
  if (row.contentHash == null) return { ...base, status: "skipped", reason: "no content hash" };
  const pdfPath = existsSync(contentPath(row.contentHash)) ? contentPath(row.contentHash) : row.fileLocation;
  if (!existsSync(pdfPath)) return { ...base, status: "skipped", reason: `PDF missing: ${pdfPath}` };

  const before: ExtractedContent[] = db
    .select({ objectType: evidenceObjects.objectType, rawPayload: evidenceObjects.rawPayload })
    .from(evidenceObjects)
    .where(eq(evidenceObjects.workId, workId))
    .all()
    .map((o) => ({
      objectType: o.objectType,
      content: o.rawPayload == null ? "" : rawPayloadSchema.parse(JSON.parse(o.rawPayload)).content,
    }));

  // Extraction (cache-first: a version bump already invalidates stale caches)
  let t = Date.now();
  let regions = getOcrCache(row.contentHash);
  if (regions == null) {
    regions = await parsePdf(pdfPath, opts.onStatus, opts.signal);
    regions = setOcrCache(row.contentHash, regions);
  }
  timings["ocr"] = Date.now() - t;

  const settings = getSettings();
  const assessment = assessBodyPresence(regions, settings.retrieval.minArticleWords, row.abstract ?? undefined);
  if (!assessment.bodyPresent) {
    return { ...base, status: "skipped", reason: `body not present after re-extraction (${assessment.reason})` };
  }
  if (settings.retrieval.skipImages) {
    for (const r of regions) r.imagePath = null;
  }
  const projected = projectRegions(regions, row.title ?? undefined);
  if (projected.length === 0) return { ...base, status: "skipped", reason: "re-extraction produced zero regions" };

  const after: ExtractedContent[] = projected.map((p) => ({
    objectType: p.objectType,
    content: rawPayloadSchema.parse(JSON.parse(p.rawPayload)).content,
  }));
  const diff = diffExtraction(before, after);
  if (opts.dryRun) return { ...base, status: "dry_run", diff };

  // Vectors first: the cleanup reads view ids from SQLite before they are deleted.
  t = Date.now();
  await cleanupLanceDbForWorks([workId]);
  const pending = db.transaction((tx) => {
    tx.delete(retrievalViews).where(eq(retrievalViews.workId, workId)).run();
    tx.delete(evidenceObjects).where(eq(evidenceObjects.workId, workId)).run();
    tx.update(works).set({ embeddingStatus: "pending" }).where(eq(works.id, workId)).run();
    return insertProjectedObjects(tx, workId, row.sourceMode, projected);
  });
  timings["sqlite"] = Date.now() - t;

  t = Date.now();
  await batchEmbedChunk(pending, undefined, opts.signal);
  timings["embed"] = Date.now() - t;

  log.info(
    { module: "Reextraction" },
    `${workId}: ${before.length} → ${after.length} objects, ${pending.length} embeddings, ` +
      `unchanged ${(diff.unchangedShare * 100).toFixed(0)}%`,
  );
  return { ...base, status: "updated", diff };
}
