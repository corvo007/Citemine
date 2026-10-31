import { db } from "@/DB/Client";
import { works, libraryWorks, libraries } from "@/DB/Schema";
import { getLibrary } from "@/Services/Library";
import { runIngestionPipeline } from "@/Services/Ingestion/IngestionPipeline";
import { generateId } from "@/Lib/IdGenerator";
import type { PipelineItem, PipelineResult } from "@/Services/Ingestion/IngestionPipeline";
import { createZoteroClient, type ZoteroClient } from "@/Providers/Zotero/Client";
import { getSettings } from "@/Services/Settings";
import type { ProgressReporter, ProgressText } from "@/Lib/Pipeline/ProgressReporter";
import type { ZoteroConfig } from "@/Types/Settings";
import {
  zoteroItemDataSchema,
  zoteroAttachmentDataSchema,
  bbtExportResultSchema,
  ACADEMIC_ITEM_TYPES,
  mapZoteroCreators,
  mapZoteroYear,
  extractJournal,
  selectPrimaryPdf,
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
import { BadRequestError, ServiceUnavailableError, NotFoundError } from "@/Lib/ApiError";
import { DATA_DIR } from "@/DB/Client";
import { log } from "@/Lib/Logger";
import { plainMetadataText } from "@/Lib/MetadataText";

const ZOTERO_PDF_DIR = join(DATA_DIR, "papers", "zotero");

// Per-item progress lines (the client words them from `code`)
const NO_PDF_TEXT: ProgressText = { code: "zotero_no_pdf", message: "No PDF attachment, skipped" };
const EXPORTED_TEXT: ProgressText = { code: "zotero_exported", message: "Created a Zotero item" };
const MATCHED_TEXT: ProgressText = { code: "zotero_matched", message: "Matched an existing Zotero item" };
const failureText = (code: "ingest_failed" | "zotero_export_failed", err: unknown): ProgressText => ({
  code,
  message: code === "ingest_failed" ? "Cannot read the PDF" : "Export failed",
  error: err instanceof Error ? err.message : String(err),
});

export interface ZoteroImportOptions {
  /** Zotero collection to read; omitted = whole user library */
  collectionKey?: string;
  /** The CiteMine library imported papers go to */
  libraryId: string;
  signal?: AbortSignal;
  progress?: ProgressReporter;
}

export interface ZoteroExportOptions {
  /** Debug Bridge token (Zotero hidden pref `extensions.zotero.debug-bridge.token`) */
  bbtToken?: string;
  /** Works to export; omitted = every work in libraryId without a Zotero key */
  workIds?: string[];
  /** Zotero collection to file the items under */
  collectionKey?: string;
  /** Limits the export to this library; required when workIds is omitted */
  libraryId?: string;
  signal?: AbortSignal;
  progress?: ProgressReporter;
}

// ─── Public API ───

/** Check if Zotero desktop is running */
export async function getZoteroStatus(config: ZoteroConfig = getSettings().zotero): Promise<ZoteroStatus> {
  const client = createZoteroClient(config);
  const available = await client.pingZotero();
  const bridgeAvailable = config.bbtToken.length > 0 ? await client.pingBBT(config.bbtToken) : null;
  return { available, bridgeAvailable };
}

/** List Zotero collections */
export async function listZoteroCollections(signal?: AbortSignal): Promise<ZoteroCollectionInfo[]> {
  const client = createZoteroClient(getSettings().zotero);
  await requireZotero(client);
  const collections = await client.fetchZoteroCollections(signal);
  return collections.map((c) => ({
    key: c.key,
    name: c.data.name,
    parentKey: c.data.parentCollection,
    itemCount: c.meta.numItems,
  }));
}

/** Import papers from Zotero into a CiteMine library */
export async function importFromZotero(options: ZoteroImportOptions): Promise<ZoteroImportResult> {
  const { collectionKey, signal, progress } = options;
  const client = createZoteroClient(getSettings().zotero);
  await requireZotero(client);
  const libId = resolveLibraryId(options.libraryId);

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

/**
 * Export papers from CiteMine to Zotero via the Debug Bridge plugin.
 *
 * Each work becomes a Zotero item with the PDF linked (not copied) from CiteMine's
 * data dir; a work whose DOI/title already exists in Zotero is matched instead of
 * duplicated. The Zotero key is written back per work as soon as it is known, so an
 * abort or crash mid-batch never leaves created items untracked.
 */
export async function exportToZotero(options: ZoteroExportOptions): Promise<ZoteroExportResult> {
  const { workIds, collectionKey, signal, progress } = options;
  const config = getSettings().zotero;
  const bbtToken = options.bbtToken ?? config.bbtToken;
  if (bbtToken.length === 0)
    throw new ServiceUnavailableError(
      "Configure the Zotero Debug Bridge token in Settings → Zotero or pass --token",
      "zotero-bbt",
    );
  const client = createZoteroClient(config);
  const libId = options.libraryId != null ? resolveLibraryId(options.libraryId) : null;
  if (workIds == null && libId == null) {
    throw new BadRequestError("Export needs workIds, or the libraryId whose papers not yet in Zotero to export");
  }

  const reachable = await client.pingBBT(bbtToken, signal);
  if (!reachable) {
    throw new ServiceUnavailableError(
      "Zotero Debug Bridge is not reachable (Zotero running? plugin installed? token matches extensions.zotero.debug-bridge.token?)",
      "zotero-bbt",
    );
  }

  // One preflight instead of N identical per-item failures inside the bridge
  if (collectionKey != null) {
    const collections = await client.fetchZoteroCollections(signal);
    if (!collections.some((c) => c.key === collectionKey)) {
      throw new NotFoundError(`Zotero collection not found: ${collectionKey}`);
    }
  }

  const exportColumns = {
    id: works.id,
    title: works.title,
    doi: works.doi,
    authors: works.authors,
    year: works.year,
    journal: works.journal,
    fileLocation: works.fileLocation,
    landingPageUrl: works.landingPageUrl,
    zoteroItemKey: works.zoteroItemKey,
  };
  // Papers are global: named works export wherever they are tagged, unless a library narrows them.
  const inLibrary =
    libId == null
      ? undefined
      : inArray(
          works.id,
          db.select({ id: libraryWorks.workId }).from(libraryWorks).where(eq(libraryWorks.libraryId, libId)),
        );
  const rows = db
    .select(exportColumns)
    .from(works)
    .where(workIds != null ? and(inArray(works.id, workIds), inLibrary) : and(inLibrary, isNull(works.zoteroItemKey)))
    .all();

  const total = rows.length;
  let exported = 0;
  let matched = 0;
  let metadataOnly = 0;
  let skipped = 0;
  let failed = 0;

  const stopped = () => signal?.aborted === true; // a stop reports what was written before it
  for (const row of rows) {
    if (stopped()) break;

    // Already linked to a Zotero item (only reachable when workIds names it explicitly)
    if (row.zoteroItemKey != null) {
      skipped++;
      continue;
    }

    // fileLocation is a local PDF for pdf_ocr works, a source URL for html_api works,
    // and a never-written path for abstract-only works — only the first gets an attachment.
    const pdfAbsPath = localPdfPath(row.fileLocation);
    const work: ExportableWork = {
      id: row.id,
      title: row.title,
      doi: row.doi,
      authors: row.authors,
      year: row.year,
      journal: row.journal,
      url: row.landingPageUrl ?? (/^https?:\/\//.test(row.fileLocation) ? row.fileLocation : null),
    };
    const script = buildItemScript(work, pdfAbsPath != null ? client.zoteroFilePath(pdfAbsPath) : null, collectionKey);

    try {
      const result = bbtExportResultSchema.parse(await client.executeBBT(script, bbtToken, signal));
      db.update(works).set({ zoteroItemKey: result.key }).where(eq(works.id, row.id)).run();
      if (result.existed) matched++;
      else exported++;
      if (pdfAbsPath == null) metadataOnly++;
      progress?.paper(row.id, "zotero", "done", result.existed ? MATCHED_TEXT : EXPORTED_TEXT, row.title ?? undefined);
      log.debug(
        { module: "Zotero" },
        `Export: "${row.title}" → ${result.key}${result.existed ? " (existing)" : ""}${result.attached ? " +pdf" : ""}`,
      );
    } catch (err) {
      if (stopped()) break;
      // Intentional batch-continuation: log + count, don't re-throw (other items should still export)
      failed++;
      log.error({ module: "Zotero" }, `Export failed "${row.title}": ${(err as Error).message}`);
      progress?.paper(row.id, "zotero", "failed", failureText("zotero_export_failed", err), row.title ?? undefined);
    }
  }

  log.info(
    { module: "Zotero" },
    `Export done: ${exported} exported, ${matched} matched (${metadataOnly} without PDF), ${skipped} skipped, ${failed} failed`,
  );
  return { exported, matched, metadataOnly, skipped, failed, total };
}

/** Absolute path of a work's PDF when fileLocation is a local file that exists, else null */
function localPdfPath(fileLocation: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(fileLocation)) return null;
  const abs = resolve(fileLocation);
  return existsSync(abs) ? abs : null;
}

/**
 * Incremental sync: detect new/modified items in Zotero, import or update.
 *
 * The cursor is the local API's instance-specific library version; it is only
 * reused when the stored `Zotero-Server-ID` still matches the running instance
 * (a different data directory or reinstall restarts from zero).
 */
export async function syncFromZotero(options: ZoteroImportOptions): Promise<ZoteroSyncResult> {
  const { collectionKey, signal, progress } = options;
  const client = createZoteroClient(getSettings().zotero);
  await requireZotero(client);
  const libId = resolveLibraryId(options.libraryId);

  // A cursor only holds for the Zotero instance and the collection it was recorded against:
  // another collection's items older than the cursor would never be seen.
  const serverId = await client.fetchZoteroServerId(signal);
  const followed = collectionKey ?? null;
  const cursor = getSyncCursor(libId);
  let sinceVersion = cursor.version ?? 0;
  if (cursor.version != null && (cursor.serverId !== serverId || cursor.collectionKey !== followed)) {
    log.warn(
      { module: "Zotero" },
      `Sync cursor belongs to Zotero instance ${cursor.serverId ?? "unknown"} / collection ${cursor.collectionKey ?? "(whole library)"}, ` +
        `now ${serverId ?? "unknown"} / ${followed ?? "(whole library)"} — full resync`,
    );
    sinceVersion = 0;
  }

  const { items: envelopes, libraryVersion: newVersion } = await client.fetchZoteroItemsSince(
    sinceVersion,
    collectionKey,
    signal,
  );
  log.info({ module: "Zotero" }, `Sync since=v${sinceVersion}: ${envelopes.length} items, library v${newVersion}`);

  if (envelopes.length === 0) {
    setSyncCursor(libId, { version: newVersion, serverId, collectionKey: followed });
    return { imported: 0, updated: 0, alreadyPresent: 0, noPdf: 0, failed: 0, total: 0, otherTypes: 0 };
  }

  const academic = filterAcademic(envelopes);
  const otherTypes = envelopes.length - academic.length;
  const existingKeys = getExistingZoteroKeys(
    academic.map((e) => e.key),
    libId,
  );

  // Split into existing (update metadata) and new (import)
  const toUpdate = academic.filter((e) => existingKeys.has(e.key));
  const toImport = academic.filter((e) => !existingKeys.has(e.key));
  progress?.stage("zotero", "progress", {
    code: "zotero_changes",
    message: `${academic.length} papers changed in Zotero: ${toImport.length} to import, ${toUpdate.length} to update`,
    metrics: { total: academic.length, pending: toImport.length, updating: toUpdate.length },
  });

  // Update metadata for existing works
  let updated = 0;
  let updateFailed = 0;
  for (const env of toUpdate) {
    signal?.throwIfAborted();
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
    const result = await importNewItems(client, toImport, libId, signal, progress);
    imported = result.imported;
    noPdf = result.noPdf;
    duplicates = result.duplicates;
    failed = result.failed;
  }

  // Only advance sync cursor if no failures and no stop (retry failed and cancelled items next sync)
  if (failed === 0 && updateFailed === 0 && signal?.aborted !== true) {
    setSyncCursor(libId, { version: newVersion, serverId, collectionKey: followed });
  } else {
    log.warn(
      { module: "Zotero" },
      `Sync: ${failed + updateFailed} failures (${failed} import, ${updateFailed} update), stopped: ${signal?.aborted === true} — cursor NOT advanced`,
    );
  }

  log.info(
    { module: "Zotero" },
    `Sync done: ${imported} imported, ${updated} updated, ${duplicates} already present, ${noPdf} without PDF, ${failed + updateFailed} failed`,
  );
  // A failed metadata update holds the cursor back as much as a failed import does
  const allFailed = failed + updateFailed;
  return {
    imported,
    updated,
    alreadyPresent: duplicates,
    noPdf,
    failed: allFailed,
    total: academic.length,
    otherTypes,
  };
}

// ─── Shared import logic ───

/** Import new Zotero items: acquire PDFs + run ingestion + write back keys */
async function importNewItems(
  client: ZoteroClient,
  envelopes: ZoteroEnvelope[],
  libraryId: string,
  signal?: AbortSignal,
  progress?: ProgressReporter,
): Promise<{ imported: number; noPdf: number; duplicates: number; failed: number }> {
  if (!existsSync(ZOTERO_PDF_DIR)) mkdirSync(ZOTERO_PDF_DIR, { recursive: true });

  const pipelineItems: PipelineItem[] = [];
  const zoteroKeyMap = new Map<string, string>();
  let noPdf = 0;
  let acquireFailed = 0;

  for (const env of envelopes) {
    signal?.throwIfAborted();
    const itemData = zoteroItemDataSchema.parse(env.data);
    const title = plainMetadataText(itemData.title); // Zotero titles keep <i>/<sub> markup
    const pdf = await findPdfAttachment(client, env.key, signal);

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
      if (signal?.aborted === true) throw err;
      // Intentional batch-continuation: one unreadable/moved file must not sink the batch
      acquireFailed++;
      log.error({ module: "Zotero" }, `Cannot read PDF for "${title}" (${env.key}): ${(err as Error).message}`);
      progress?.paper(env.key, "zotero", "failed", failureText("ingest_failed", err), title);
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
    `${pipelineItems.length} items with PDF, ${noPdf} without, ${acquireFailed} unreadable`,
  );

  if (pipelineItems.length === 0) {
    return { imported: 0, noPdf, duplicates: 0, failed: acquireFailed };
  }

  const results = await runIngestionPipeline(pipelineItems, { libraryId, signal, progress });

  // Write back zoteroItemKey for every work now in CiteMine (an abstract-only one too, or it is redone
  // on each import). Use index-based access: pipelineItems[i].input.workId is the temp ID in
  // zoteroKeyMap, while r.workId is the canonical ID (same for ingested, different for duplicates)
  const inCitemine = (r: PipelineResult) => r.status === "ingested" || r.status === "abstract-only";
  for (const [i, r] of results.entries()) {
    if (!inCitemine(r) && r.status !== "duplicate") continue;
    const inputWorkId = pipelineItems[i]?.input.workId;
    if (inputWorkId == null) continue;
    const zKey = zoteroKeyMap.get(inputWorkId);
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

// ─── Internal helpers ───

async function requireZotero(client: ZoteroClient): Promise<void> {
  if (!(await client.pingZotero())) throw new ServiceUnavailableError("Zotero is not running", "zotero");
}

/** Reject unknown library IDs up front (404) */
function resolveLibraryId(libraryId: string): string {
  return getLibrary(libraryId).id;
}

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
      title: plainMetadataText(itemData.title),
      doi: itemData.DOI !== "" ? itemData.DOI : null,
      authors: JSON.stringify(mapZoteroCreators(itemData.creators)),
      year: mapZoteroYear(itemData.date),
      journal: extractJournal(itemData),
    })
    .where(eq(works.zoteroItemKey, env.key))
    .run();
}

/** Sync cursor: local API library version + the Zotero instance and collection it belongs to */
interface SyncCursor {
  version: number | null;
  serverId: string | null;
  /** null = the whole Zotero library */
  collectionKey: string | null;
}

function getSyncCursor(libraryId: string): SyncCursor {
  const row = db
    .select({
      version: libraries.zoteroSyncVersion,
      serverId: libraries.zoteroServerId,
      collectionKey: libraries.zoteroCollectionKey,
    })
    .from(libraries)
    .where(eq(libraries.id, libraryId))
    .get();
  return { version: row?.version ?? null, serverId: row?.serverId ?? null, collectionKey: row?.collectionKey ?? null };
}

function setSyncCursor(libraryId: string, cursor: SyncCursor & { version: number }): void {
  db.update(libraries)
    .set({
      zoteroSyncVersion: cursor.version,
      zoteroServerId: cursor.serverId,
      zoteroCollectionKey: cursor.collectionKey,
      zoteroSyncedAt: new Date().toISOString(),
    })
    .where(eq(libraries.id, libraryId))
    .run();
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
