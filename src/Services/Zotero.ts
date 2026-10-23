import { z } from "zod";
import { db, sqlite } from "@/DB/Client";
import { works, libraryWorks } from "@/DB/Schema";
import { getCurrentLibraryId } from "@/Services/Library";
import { runIngestionPipeline } from "@/Services/Ingestion/IngestionPipeline";
import { generateId } from "@/Lib/IdGenerator";
import type { PipelineItem } from "@/Services/Ingestion/IngestionPipeline";
import {
  pingZotero,
  fetchZoteroItems,
  fetchZoteroChildren,
  fetchZoteroCollections,
  downloadZoteroFile,
  executeBBT,
  pingBBT,
  fetchZoteroItemsSince,
} from "@/Providers/Zotero/Client";
import {
  zoteroItemDataSchema,
  zoteroAttachmentDataSchema,
  ACADEMIC_ITEM_TYPES,
  mapZoteroCreators,
  mapZoteroYear,
  extractJournal,
  buildItemScript,
  type ZoteroAttachmentData,
  type ZoteroEnvelope,
  type ZoteroStatus,
  type ZoteroCollectionInfo,
  type ZoteroImportResult,
  type ZoteroExportResult,
  type ZoteroSyncResult,
  type ExportableWork,
} from "@/Types/Zotero";
import { eq, and, inArray, isNull } from "drizzle-orm";
import { mkdirSync, existsSync, copyFileSync, writeFileSync } from "node:fs";
import { basename, resolve, join } from "node:path";
import { ServiceUnavailableError, NotFoundError } from "@/Lib/ApiError";
import { DATA_DIR } from "@/DB/Client";
import { log } from "@/Lib/Logger";

const ZOTERO_PDF_DIR = join(DATA_DIR, "papers", "zotero");

// ─── Public API ───

/** Check if Zotero desktop is running */
export async function getZoteroStatus(): Promise<ZoteroStatus> {
  return { available: await pingZotero() };
}

/** List Zotero collections */
export async function listZoteroCollections(): Promise<ZoteroCollectionInfo[]> {
  const running = await pingZotero();
  if (!running) throw new ServiceUnavailableError("Zotero is not running", "zotero");

  const collections = await fetchZoteroCollections();
  return collections.map((c) => ({
    key: c.key,
    name: c.data.name,
    parentKey: c.data.parentCollection,
    itemCount: c.meta.numItems,
  }));
}

/** Import papers from Zotero into the current library */
export async function importFromZotero(collectionKey?: string, libraryId?: string): Promise<ZoteroImportResult> {
  const running = await pingZotero();
  if (!running) throw new ServiceUnavailableError("Zotero is not running", "zotero");
  const libId = libraryId ?? getCurrentLibraryId();

  const envelopes = await fetchZoteroItems(collectionKey);
  log.info({ module: "Zotero" }, `Fetched ${envelopes.length} items`);

  const academic = filterAcademic(envelopes);
  log.info({ module: "Zotero" }, `${academic.length} academic items (of ${envelopes.length} total)`);

  const existingKeys = getExistingZoteroKeys(
    academic.map((e) => e.key),
    libId,
  );
  const newItems = academic.filter((e) => !existingKeys.has(e.key));
  const skipped = academic.length - newItems.length;
  log.info({ module: "Zotero" }, `${newItems.length} new, ${skipped} already imported`);

  if (newItems.length === 0) {
    return { imported: 0, skipped, failed: 0, total: academic.length };
  }

  const { imported, noPdf, duplicates, failed } = await importNewItems(newItems, libId);

  return {
    imported,
    skipped: skipped + noPdf + duplicates,
    failed,
    total: academic.length,
  };
}

/** Export papers from CiteMine to Zotero via BBT debug-bridge */
export async function exportToZotero(
  bbtToken: string,
  workIds?: string[],
  collectionKey?: string,
  libraryId?: string,
): Promise<ZoteroExportResult> {
  const reachable = await pingBBT(bbtToken);
  if (!reachable)
    throw new ServiceUnavailableError("BBT debug-bridge is not reachable (check Zotero + BBT + token)", "zotero-bbt");

  const libId = libraryId ?? getCurrentLibraryId();

  // Query works to export
  const exportColumns = {
    id: works.id,
    title: works.title,
    doi: works.doi,
    authors: works.authors,
    year: works.year,
    journal: works.journal,
    fileLocation: works.fileLocation,
    zoteroItemKey: works.zoteroItemKey,
  };
  const rows =
    workIds != null
      ? db
          .select(exportColumns)
          .from(works)
          .innerJoin(libraryWorks, eq(libraryWorks.workId, works.id))
          .where(and(eq(libraryWorks.libraryId, libId), inArray(works.id, workIds)))
          .all()
      : db
          .select(exportColumns)
          .from(works)
          .innerJoin(libraryWorks, eq(libraryWorks.workId, works.id))
          .where(and(eq(libraryWorks.libraryId, libId), isNull(works.zoteroItemKey)))
          .all();

  const total = rows.length;
  let exported = 0;
  let skipped = 0;
  let failed = 0;

  const pendingUpdates: Array<{ workId: string; zoteroKey: string }> = [];

  for (const row of rows) {
    // Skip if already exported (when workIds explicitly includes already-exported items)
    if (row.zoteroItemKey != null && workIds != null) {
      skipped++;
      continue;
    }

    const work: ExportableWork = {
      id: row.id,
      title: row.title,
      doi: row.doi,
      authors: row.authors,
      year: row.year,
      journal: row.journal,
      fileLocation: row.fileLocation,
    };

    const pdfAbsPath = resolve(work.fileLocation);
    const script = buildItemScript(work, pdfAbsPath, collectionKey);

    try {
      const raw = await executeBBT(script, bbtToken);
      const parsed = z.object({ key: z.string() }).parse(raw);
      pendingUpdates.push({ workId: row.id, zoteroKey: parsed.key });
      exported++;
      log.debug({ module: "Zotero" }, `Export: "${row.title}" → ${parsed.key}`);
    } catch (err) {
      // Intentional batch-continuation: log + count, don't re-throw (other items should still export)
      failed++;
      log.error({ module: "Zotero" }, `Export failed "${row.title}": ${(err as Error).message}`);
    }
  }

  // Batch DB updates in a single transaction (no network I/O inside)
  if (pendingUpdates.length > 0) {
    db.transaction((tx) => {
      for (const { workId, zoteroKey } of pendingUpdates) {
        tx.update(works).set({ zoteroItemKey: zoteroKey }).where(eq(works.id, workId)).run();
      }
    });
  }

  log.info({ module: "Zotero" }, `Export done: ${exported} exported, ${skipped} skipped, ${failed} failed`);
  return { exported, skipped, failed, total };
}

/** Incremental sync: detect new/modified items in Zotero, import or update */
export async function syncFromZotero(collectionKey?: string, libraryId?: string): Promise<ZoteroSyncResult> {
  const running = await pingZotero();
  if (!running) throw new ServiceUnavailableError("Zotero is not running", "zotero");

  const libId = libraryId ?? getCurrentLibraryId();
  const syncVersion = getSyncVersion(libId);

  // Fetch items (incremental — since=0 on first sync captures the version header)
  const sinceVersion = syncVersion ?? 0;
  const { items: envelopes, libraryVersion: newVersion } = await fetchZoteroItemsSince(sinceVersion, collectionKey);
  log.info({ module: "Zotero" }, `Sync since=v${sinceVersion}: ${envelopes.length} items, library v${newVersion}`);

  if (envelopes.length === 0) {
    setSyncVersion(libId, newVersion);
    return { imported: 0, updated: 0, skipped: 0, failed: 0, total: 0 };
  }

  const academic = filterAcademic(envelopes);
  const existingKeys = getExistingZoteroKeys(
    academic.map((e) => e.key),
    libId,
  );

  // Split into existing (update metadata) and new (import)
  const toUpdate = academic.filter((e) => existingKeys.has(e.key));
  const toImport = academic.filter((e) => !existingKeys.has(e.key));

  // Update metadata for existing works
  let updated = 0;
  let updateFailed = 0;
  for (const env of toUpdate) {
    try {
      updateWorkMetadata(env);
      updated++;
    } catch (err) {
      // Intentional batch-continuation: log + count, don't re-throw (other items should still sync)
      updateFailed++;
      log.warn({ module: "Zotero" }, `Sync failed to update ${env.key}: ${(err as Error).message}`);
    }
  }

  // Import new items
  let imported = 0;
  let noPdf = 0;
  let duplicates = 0;
  let failed = 0;

  if (toImport.length > 0) {
    const result = await importNewItems(toImport, libId);
    imported = result.imported;
    noPdf = result.noPdf;
    duplicates = result.duplicates;
    failed = result.failed;
  }

  // Only advance sync cursor if no failures (retry failed items next sync)
  if (failed === 0 && updateFailed === 0) {
    setSyncVersion(libId, newVersion);
  } else {
    log.warn(
      { module: "Zotero" },
      `Sync: ${failed + updateFailed} failures (${failed} import, ${updateFailed} update) — cursor NOT advanced`,
    );
  }

  const total = academic.length;
  const skipped = academic.length - toUpdate.length - toImport.length + noPdf + duplicates;

  log.info(
    { module: "Zotero" },
    `Sync done: ${imported} imported, ${updated} updated, ${skipped} skipped, ${failed} failed`,
  );
  return { imported, updated, skipped, failed, total };
}

// ─── Shared import logic ───

/** Import new Zotero items: acquire PDFs + run ingestion + write back keys */
async function importNewItems(
  envelopes: ZoteroEnvelope[],
  libraryId: string,
): Promise<{ imported: number; noPdf: number; duplicates: number; failed: number }> {
  if (!existsSync(ZOTERO_PDF_DIR)) mkdirSync(ZOTERO_PDF_DIR, { recursive: true });

  const pipelineItems: PipelineItem[] = [];
  const zoteroKeyMap = new Map<string, string>();
  let noPdf = 0;

  for (const env of envelopes) {
    const itemData = zoteroItemDataSchema.parse(env.data);
    const pdf = await findPdfAttachment(env.key);

    if (pdf == null) {
      log.warn({ module: "Zotero" }, `No PDF for "${itemData.title}" (${env.key}), skipping`);
      noPdf++;
      continue;
    }

    const workId = generateId();
    const safeFilename = sanitizeFilename(pdf.filename ?? `${env.key}.pdf`);
    const destPath = `${ZOTERO_PDF_DIR}/${workId}-${safeFilename}`;

    await acquirePdf(pdf, destPath);

    zoteroKeyMap.set(workId, env.key);
    pipelineItems.push({
      input: {
        workId,
        pdfPath: destPath,
        sourceMode: "zotero",
        metadata: {
          title: itemData.title !== "" ? itemData.title : undefined,
          doi: itemData.DOI !== "" ? itemData.DOI : undefined,
          authors: mapZoteroCreators(itemData.creators),
          year: mapZoteroYear(itemData.date) ?? undefined,
          journal: extractJournal(itemData) ?? undefined,
        },
      },
    });
  }

  log.info({ module: "Zotero" }, `${pipelineItems.length} items with PDF, ${noPdf} without`);

  if (pipelineItems.length === 0) {
    return { imported: 0, noPdf, duplicates: 0, failed: 0 };
  }

  const results = await runIngestionPipeline(pipelineItems, { libraryId });

  // Write back zoteroItemKey for successfully ingested and duplicate works
  // Use index-based access: pipelineItems[i].input.workId is the temp ID in zoteroKeyMap,
  // while r.workId is the canonical ID (same for ingested, different for duplicates)
  for (const [i, r] of results.entries()) {
    if (r.status !== "ingested" && r.status !== "duplicate") continue;
    const inputWorkId = pipelineItems[i]?.input.workId;
    if (inputWorkId == null) continue;
    const zKey = zoteroKeyMap.get(inputWorkId);
    if (zKey == null) continue;
    db.update(works)
      .set({ zoteroItemKey: zKey })
      .where(and(eq(works.id, r.workId), isNull(works.zoteroItemKey)))
      .run();
  }

  const imported = results.filter((r) => r.status === "ingested").length;
  const duplicates = results.filter((r) => r.status === "duplicate").length;
  const failed = results.filter((r) => r.status === "failed").length;

  log.info({ module: "Zotero" }, `Import batch: ${imported} ingested, ${duplicates} dup, ${failed} failed`);
  return { imported, noPdf, duplicates, failed };
}

// ─── Internal helpers ───

/** Filter envelopes to academic item types */
function filterAcademic(envelopes: ZoteroEnvelope[]): ZoteroEnvelope[] {
  return envelopes.filter((env) => {
    const parsed = zoteroItemDataSchema.safeParse(env.data);
    return parsed.success && ACADEMIC_ITEM_TYPES.has(parsed.data.itemType);
  });
}

/** Query existing zotero_item_key values tagged to a specific library */
function getExistingZoteroKeys(candidateKeys: string[], libraryId: string): Set<string> {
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

/** Update metadata fields on an existing work matched by zoteroItemKey */
function updateWorkMetadata(env: ZoteroEnvelope): void {
  const itemData = zoteroItemDataSchema.parse(env.data);

  db.update(works)
    .set({
      title: itemData.title,
      doi: itemData.DOI !== "" ? itemData.DOI : null,
      authors: JSON.stringify(mapZoteroCreators(itemData.creators)),
      year: mapZoteroYear(itemData.date),
      journal: extractJournal(itemData),
    })
    .where(eq(works.zoteroItemKey, env.key))
    .run();
}

/** Read zotero_sync_version for a library (raw SQL — not in Drizzle schema) */
const syncVersionRowSchema = z.object({ zotero_sync_version: z.number().nullable() }).optional();

function getSyncVersion(libraryId: string): number | null {
  const row = syncVersionRowSchema.parse(
    sqlite.prepare("SELECT zotero_sync_version FROM libraries WHERE id = ?").get(libraryId),
  );
  return row?.zotero_sync_version ?? null;
}

/** Write zotero_sync_version for a library (raw SQL) */
function setSyncVersion(libraryId: string, version: number): void {
  sqlite.prepare("UPDATE libraries SET zotero_sync_version = ? WHERE id = ?").run(version, libraryId);
}

/** Find a PDF attachment among an item's children */
async function findPdfAttachment(itemKey: string): Promise<ZoteroAttachmentData | null> {
  const children = await fetchZoteroChildren(itemKey);

  for (const child of children) {
    const parsed = zoteroAttachmentDataSchema.safeParse(child.data);
    if (!parsed.success) continue;
    const att = parsed.data;
    if (att.contentType !== "application/pdf") continue;

    if (att.linkMode === "imported_file" || att.linkMode === "imported_url") return att;
    if (att.linkMode === "linked_file" && att.path != null) return att;
  }

  return null;
}

/** Copy linked_file or download imported_file to destPath */
async function acquirePdf(att: ZoteroAttachmentData, destPath: string): Promise<void> {
  if (att.linkMode === "linked_file" && att.path != null) {
    if (!existsSync(att.path)) {
      throw new NotFoundError(`Linked PDF not found: ${att.path}`);
    }
    copyFileSync(att.path, destPath);
  } else {
    const buf = await downloadZoteroFile(att.key);
    writeFileSync(destPath, buf);
  }
}

/** Remove characters unsafe for filenames */
function sanitizeFilename(name: string): string {
  return basename(name)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .slice(0, 200);
}
