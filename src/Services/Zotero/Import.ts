import { and, eq, inArray, isNull } from "drizzle-orm";
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { db, DATA_DIR } from "@/DB/Client";
import { libraryWorks, works } from "@/DB/Schema";
import { NotFoundError } from "@/Lib/ApiError";
import { generateId } from "@/Lib/IdGenerator";
import { log } from "@/Lib/Logger";
import { plainMetadataText } from "@/Lib/MetadataText";
import type { ProgressReporter, ProgressText } from "@/Lib/Pipeline/ProgressReporter";
import {
  ACADEMIC_ITEM_TYPES,
  extractJournal,
  mapZoteroCreators,
  mapZoteroYear,
  selectPrimaryPdf,
} from "@/Lib/ZoteroItems";
import { createZoteroClient, type ZoteroClient } from "@/Providers/Zotero/Client";
import { runIngestionPipeline, type PipelineItem, type PipelineResult } from "@/Services/Ingestion/IngestionPipeline";
import { getLibrary } from "@/Services/Library";
import { getSettings } from "@/Services/Settings";
import {
  zoteroAttachmentDataSchema,
  zoteroItemDataSchema,
  type ZoteroAttachmentData,
  type ZoteroEnvelope,
  type ZoteroImportResult,
} from "@/Types/Zotero";
import { requireZotero } from "./Connection";

export interface ZoteroImportOptions {
  /** Zotero collection to read; omitted = whole user library */
  collectionKey?: string;
  /** The CiteMine library imported papers go to */
  libraryId: string;
  signal?: AbortSignal;
  progress?: ProgressReporter;
}

/** Import papers from Zotero into a CiteMine library */
export async function importFromZotero(options: ZoteroImportOptions): Promise<ZoteroImportResult> {
  const { collectionKey, signal, progress } = options;
  const client = createZoteroClient(getSettings().zotero);
  await requireZotero(client);
  const libId = getLibrary(options.libraryId).id; // an unknown library is a 404 up front

  const envelopes = await client.fetchZoteroItems(collectionKey, signal);
  log.info({ module: "Zotero" }, `Fetched ${envelopes.length} items`);

  const academic = filterAcademic(envelopes);
  const otherTypes = envelopes.length - academic.length;
  log.info({ module: "Zotero" }, `${academic.length} academic items (of ${envelopes.length} total)`);

  const existingKeys = getExistingZoteroKeys(
    academic.map((e) => e.key),
    libId,
  );
  const newItems = academic.filter((e) => !existingKeys.has(e.key));
  const alreadyImported = academic.length - newItems.length;
  log.info({ module: "Zotero" }, `${newItems.length} new, ${alreadyImported} already imported`);
  progress?.stage("zotero", "progress", {
    code: "zotero_items",
    message: `${academic.length} papers in Zotero, ${newItems.length} to import`,
    metrics: { total: academic.length, pending: newItems.length },
  });

  if (newItems.length === 0) {
    return { imported: 0, alreadyPresent: alreadyImported, noPdf: 0, failed: 0, total: academic.length, otherTypes };
  }

  const { imported, noPdf, duplicates, failed } = await importNewItems(client, newItems, libId, signal, progress);
  return { imported, alreadyPresent: alreadyImported + duplicates, noPdf, failed, total: academic.length, otherTypes };
}

/** Filter envelopes to academic item types */
export function filterAcademic(envelopes: ZoteroEnvelope[]): ZoteroEnvelope[] {
  return envelopes.filter((env) => {
    const parsed = zoteroItemDataSchema.safeParse(env.data);
    return parsed.success && ACADEMIC_ITEM_TYPES.has(parsed.data.itemType);
  });
}

/** Query existing zotero_item_key values tagged to a specific library */
export function getExistingZoteroKeys(candidateKeys: string[], libraryId: string): Set<string> {
  if (candidateKeys.length === 0) return new Set();

  const BATCH = 500;
  const existing = new Set<string>();
  for (let i = 0; i < candidateKeys.length; i += BATCH) {
    const batch = candidateKeys.slice(i, i + BATCH);
    const rows = db
      .select({ zoteroItemKey: works.zoteroItemKey })
      .from(works)
      .innerJoin(libraryWorks, eq(libraryWorks.workId, works.id))
      .where(and(eq(libraryWorks.libraryId, libraryId), inArray(works.zoteroItemKey, batch)))
      .all();
    for (const r of rows) {
      if (r.zoteroItemKey != null) existing.add(r.zoteroItemKey);
    }
  }
  return existing;
}

/** Where the PDFs of Zotero items are copied before ingestion moves them into the content store. */
const ZOTERO_PDF_DIR = join(DATA_DIR, "papers", "zotero");

// Per-item progress lines (the client words them from `code`)
const NO_PDF_TEXT: ProgressText = { code: "zotero_no_pdf", message: "No PDF attachment, skipped" };
const unreadablePdfText = (err: unknown): ProgressText => ({
  code: "ingest_failed",
  message: "Cannot read the PDF",
  error: err instanceof Error ? err.message : String(err),
});

export interface ZoteroImportCounts {
  /** Now in CiteMine, abstract-only papers included */
  imported: number;
  noPdf: number;
  /** The same PDF was already in CiteMine */
  duplicates: number;
  failed: number;
}

/**
 * Import Zotero items not yet in the library: pick each item's original PDF, copy it, ingest the
 * copies, and link the works to their Zotero keys. A stop keeps the counts so far: copies that were
 * never ingested are removed, and the pipeline rolls back the papers it had not finished.
 */
export async function importNewItems(
  client: ZoteroClient,
  envelopes: ZoteroEnvelope[],
  libraryId: string,
  signal?: AbortSignal,
  progress?: ProgressReporter,
): Promise<ZoteroImportCounts> {
  if (!existsSync(ZOTERO_PDF_DIR)) mkdirSync(ZOTERO_PDF_DIR, { recursive: true });

  const pipelineItems: PipelineItem[] = [];
  const zoteroKeyMap = new Map<string, string>();
  let noPdf = 0;
  let acquireFailed = 0;
  const stopped = () => signal?.aborted === true; // read afresh: a stop lands while items await

  for (const env of envelopes) {
    if (stopped()) break;
    const itemData = zoteroItemDataSchema.parse(env.data);
    const title = plainMetadataText(itemData.title); // Zotero titles keep <i>/<sub> markup
    let pdf: ZoteroAttachmentData | null;
    try {
      pdf = await findPdfAttachment(client, env.key, signal);
    } catch (err) {
      if (stopped()) break;
      throw err;
    }

    if (pdf == null) {
      log.warn({ module: "Zotero" }, `No PDF for "${title}" (${env.key}), skipping`);
      progress?.paper(env.key, "zotero", "done", NO_PDF_TEXT, title);
      noPdf++;
      continue;
    }

    const workId = generateId();
    const safeFilename = sanitizeFilename(pdf.filename ?? `${env.key}.pdf`);
    const destPath = `${ZOTERO_PDF_DIR}/${workId}-${safeFilename}`;

    try {
      await acquirePdf(client, pdf, destPath, signal);
    } catch (err) {
      if (stopped()) break;
      // Intentional batch-continuation: one unreadable/moved file must not sink the batch
      acquireFailed++;
      log.error({ module: "Zotero" }, `Cannot read PDF for "${title}" (${env.key}): ${(err as Error).message}`);
      progress?.paper(env.key, "zotero", "failed", unreadablePdfText(err), title);
      continue;
    }

    zoteroKeyMap.set(workId, env.key);
    pipelineItems.push({
      input: {
        workId,
        pdfPath: destPath,
        sourceMode: "zotero",
        metadata: {
          title: title !== "" ? title : undefined,
          doi: itemData.DOI !== "" ? itemData.DOI : undefined,
          authors: mapZoteroCreators(itemData.creators),
          year: mapZoteroYear(itemData.date) ?? undefined,
          journal: extractJournal(itemData) ?? undefined,
          abstract: itemData.abstractNote !== "" ? itemData.abstractNote : undefined,
        },
      },
    });
  }

  log.info(
    { module: "Zotero" },
    `${pipelineItems.length} items with PDF, ${noPdf} without, ${acquireFailed} unreadable${stopped() ? ", stopped" : ""}`,
  );

  if (stopped()) {
    for (const item of pipelineItems) dropCopy(item.input.pdfPath);
    return { imported: 0, noPdf, duplicates: 0, failed: acquireFailed };
  }
  if (pipelineItems.length === 0) {
    return { imported: 0, noPdf, duplicates: 0, failed: acquireFailed };
  }

  const results = await runIngestionPipeline(pipelineItems, { libraryId, signal, progress });

  // Write back zoteroItemKey for every work now in CiteMine (an abstract-only one too, or it is redone
  // on each import). Use index-based access: pipelineItems[i].input.workId is the temp ID in
  // zoteroKeyMap, while r.workId is the canonical ID (same for ingested, different for duplicates)
  const inCitemine = (r: PipelineResult) => r.status === "ingested" || r.status === "abstract-only";
  for (const [i, r] of results.entries()) {
    const item = pipelineItems[i];
    if (item == null) continue;
    // A paper the stop reached before ingestion started keeps its copy; the pipeline removed the rest
    if (r.status === "cancelled") dropCopy(item.input.pdfPath);
    if (!inCitemine(r) && r.status !== "duplicate") continue;
    const zKey = zoteroKeyMap.get(item.input.workId);
    if (zKey == null) continue;
    db.update(works)
      .set({ zoteroItemKey: zKey })
      .where(and(eq(works.id, r.workId), isNull(works.zoteroItemKey)))
      .run();
  }

  const imported = results.filter(inCitemine).length; // abstract-only: no PDF text, its log line says so
  const duplicates = results.filter((r) => r.status === "duplicate").length;
  const failed = results.filter((r) => r.status === "failed").length + acquireFailed;

  log.info({ module: "Zotero" }, `Import batch: ${imported} ingested, ${duplicates} dup, ${failed} failed`);
  return { imported, noPdf, duplicates, failed };
}

/** Remove a copy that was never ingested; failing to only leaves a stray file in ZOTERO_PDF_DIR. */
function dropCopy(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch (err) {
    log.warn({ module: "Zotero" }, `Could not remove the unused copy ${path}: ${(err as Error).message}`);
  }
}

/** Pick the PDF to ingest among an item's children (original over derived copies) */
async function findPdfAttachment(
  client: ZoteroClient,
  itemKey: string,
  signal?: AbortSignal,
): Promise<ZoteroAttachmentData | null> {
  const children = await client.fetchZoteroChildren(itemKey, signal);
  const attachments: ZoteroAttachmentData[] = [];
  for (const child of children) {
    const parsed = zoteroAttachmentDataSchema.safeParse(child.data);
    if (parsed.success) attachments.push(parsed.data);
  }
  return selectPrimaryPdf(attachments);
}

/** Copy linked_file or download imported_file to destPath */
async function acquirePdf(
  client: ZoteroClient,
  att: ZoteroAttachmentData,
  destPath: string,
  signal?: AbortSignal,
): Promise<void> {
  if (att.linkMode === "linked_file" && att.path != null) {
    const path = client.localFilePath(att.path);
    if (!existsSync(path)) {
      throw new NotFoundError(
        `Linked PDF not found: ${path}. For Docker, mount the attachment directory and configure Zotero path mappings.`,
      );
    }
    copyFileSync(path, destPath);
  } else {
    const buf = await client.downloadZoteroFile(att.key, signal);
    writeFileSync(destPath, buf);
  }
}

/** Remove characters unsafe for filenames */
function sanitizeFilename(name: string): string {
  return basename(name)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .slice(0, 200);
}
