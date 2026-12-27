import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pMapIterable, pMapSkip } from "p-map";
import { db } from "@/DB/Client";
import { libraryWorks, works } from "@/DB/Schema";
import { NotFoundError } from "@/Lib/Errors/ApiError";
import { errorText } from "@/Lib/Errors/ErrorContext";
import { generateId } from "@/Lib/IdGenerator";
import { log } from "@/Lib/Logger";
import type { ProgressReporter, ProgressText } from "@/Lib/Pipeline/ProgressReporter";
import {
  ACADEMIC_ITEM_TYPES,
  extractJournal,
  mapZoteroCreators,
  mapZoteroTitle,
  mapZoteroYear,
  selectPrimaryPdf,
} from "@/Lib/Zotero/ZoteroItems";
import { ZOTERO_ATTACHMENTS_PREFIX } from "@/Lib/Zotero/ZoteroPaths";
import { createZoteroClient, type ZoteroClient } from "@/Providers/Zotero/Client";
import { discardStagedPdf, STAGING_DIRS } from "@/Services/Ingestion/ContentStore";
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
import { requireZotero, requireZoteroCollection } from "./Connection";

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

  let envelopes: ZoteroEnvelope[];
  try {
    await requireZoteroCollection(client, collectionKey, signal);
    envelopes = await client.fetchZoteroItems(collectionKey, signal);
  } catch (err) {
    // Stopped while reading the item list: nothing was imported, and the task still reports that
    if (signal?.aborted === true)
      return { imported: 0, alreadyPresent: 0, noPdf: 0, failed: 0, total: 0, otherTypes: 0 };
    throw err;
  }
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

// Per-item progress lines (the client words them from `code`)
const NO_PDF_TEXT: ProgressText = { code: "zotero_no_pdf", message: "No PDF attachment, skipped" };
const unreadablePdfText = (err: unknown): ProgressText => ({
  code: "ingest_failed",
  message: "Cannot read the PDF",
  error: errorText(err),
});

export interface ZoteroImportCounts {
  /** Now in CiteMine, abstract-only papers included */
  imported: number;
  noPdf: number;
  /** The same PDF was already in CiteMine */
  duplicates: number;
  failed: number;
}

/** Items whose PDF is read from Zotero at a time: two local API requests each (children, then the file) */
const PDF_READ_CONCURRENCY = 4;

/**
 * Import Zotero items not yet in the library: pick each item's original PDF, copy it and hand it to
 * ingestion at once (a few items are read at a time, so the first paper is ingested while the rest are
 * still being read), then link the works to their Zotero keys. A stop keeps the counts so far: no
 * further PDF is read, the pipeline rolls back the papers it had not finished and removes the copies
 * it did not ingest. A failed Zotero read (not a stop) ends the reading too, and is thrown once the
 * copies read before it are ingested; one unreadable PDF only counts as failed.
 */
export async function importNewItems(
  client: ZoteroClient,
  envelopes: ZoteroEnvelope[],
  libraryId: string,
  signal?: AbortSignal,
  progress?: ProgressReporter,
): Promise<ZoteroImportCounts> {
  if (!existsSync(STAGING_DIRS.zotero)) mkdirSync(STAGING_DIRS.zotero, { recursive: true });

  const handedOver: PipelineItem[] = []; // in the order ingestion received them, which its results follow
  const zoteroKeyMap = new Map<string, string>();
  let noPdf = 0;
  let acquireFailed = 0;
  let readError: Error | null = null;
  const stopped = () => signal?.aborted === true; // read afresh: a stop lands while items await

  // Never throws: the pipeline takes whatever this yields, and a failure is counted or kept in readError
  const copyPdf = async (env: ZoteroEnvelope): Promise<PipelineItem | typeof pMapSkip> => {
    if (stopped() || readError != null) return pMapSkip;
    const itemData = zoteroItemDataSchema.parse(env.data);
    const title = mapZoteroTitle(itemData) ?? undefined;
    let pdf: ZoteroAttachmentData | null;
    try {
      pdf = await findPdfAttachment(client, env.key, signal);
    } catch (err) {
      if (!stopped()) readError ??= err instanceof Error ? err : new Error(String(err));
      return pMapSkip;
    }

    if (pdf == null) {
      log.warn({ module: "Zotero" }, `No PDF for "${title}" (${env.key}), skipping`);
      progress?.paper(env.key, "zotero", "done", NO_PDF_TEXT, title);
      noPdf++;
      return pMapSkip;
    }

    const workId = generateId();
    const safeFilename = sanitizeFilename(pdf.filename ?? `${env.key}.pdf`);
    const destPath = join(STAGING_DIRS.zotero, `${workId}-${safeFilename}`);

    try {
      await acquirePdf(client, pdf, destPath, signal);
    } catch (err) {
      discardStagedPdf(destPath);
      if (stopped()) return pMapSkip;
      // Intentional batch-continuation: one unreadable/moved file must not sink the batch
      acquireFailed++;
      log.error({ module: "Zotero" }, `Cannot read PDF for "${title}" (${env.key}): ${(err as Error).message}`);
      progress?.paper(env.key, "zotero", "failed", unreadablePdfText(err), title);
      return pMapSkip;
    }

    zoteroKeyMap.set(workId, env.key);
    return {
      input: {
        workId,
        pdfPath: destPath,
        sourceMode: "zotero",
        metadata: {
          title,
          doi: itemData.DOI !== "" ? itemData.DOI : undefined,
          authors: mapZoteroCreators(itemData.creators),
          year: mapZoteroYear(itemData.date) ?? undefined,
          journal: extractJournal(itemData) ?? undefined,
          abstract: itemData.abstractNote !== "" ? itemData.abstractNote : undefined,
        },
      },
    };
  };
  async function* copiedPdfs(): AsyncGenerator<PipelineItem> {
    for await (const item of pMapIterable(envelopes, copyPdf, { concurrency: PDF_READ_CONCURRENCY })) {
      handedOver.push(item);
      yield item;
    }
  }

  const results = await runIngestionPipeline(copiedPdfs(), { libraryId, signal, progress });

  // Write back zoteroItemKey for every work now in CiteMine (an abstract-only one too, or it is redone
  // on each import). Use index-based access: handedOver[i].input.workId is the temp ID in
  // zoteroKeyMap, while r.workId is the canonical ID (same for ingested, different for duplicates)
  const inCitemine = (r: PipelineResult) => r.status === "ingested" || r.status === "abstract-only";
  const links: Array<{ workId: string; zKey: string }> = [];
  for (const [i, r] of results.entries()) {
    const item = handedOver[i];
    if (item == null) continue;
    if (!inCitemine(r) && r.status !== "duplicate") continue;
    const zKey = zoteroKeyMap.get(item.input.workId);
    if (zKey != null) links.push({ workId: r.workId, zKey });
  }
  // A work already linked to another item keeps that link while the item is live (the user has the
  // paper twice in Zotero). One whose item was deleted or trashed since takes the new key: otherwise
  // the re-added item is imported again on every run and its changes are never synced.
  const recorded = otherRecordedKeys(links);
  const dead = recorded.size > 0 && !stopped() ? await deadZoteroKeys(client, [...recorded.values()], signal) : [];
  for (const { workId, zKey } of links) {
    const old = recorded.get(workId);
    const replace = old != null && dead.includes(old);
    const { changes } = db
      .update(works)
      .set({ zoteroItemKey: zKey })
      .where(and(eq(works.id, workId), replace ? eq(works.zoteroItemKey, old) : isNull(works.zoteroItemKey)))
      .run();
    if (replace && changes > 0)
      log.info({ module: "Zotero" }, `Work ${workId}: Zotero item ${old} deleted or trashed, linked to ${zKey}`);
  }

  const imported = results.filter(inCitemine).length; // abstract-only: no PDF text, its log line says so
  const duplicates = results.filter((r) => r.status === "duplicate").length;
  const failed = results.filter((r) => r.status === "failed").length + acquireFailed;

  log.info(
    { module: "Zotero" },
    `Import batch: ${imported} ingested, ${duplicates} dup, ${noPdf} without PDF, ${failed} failed (${acquireFailed} unreadable)${stopped() ? ", stopped" : ""}`,
  );
  if (readError != null) throw readError;
  return { imported, noPdf, duplicates, failed };
}

/** The keys these works are linked to already, other than the items being linked (Zotero has just listed those) */
function otherRecordedKeys(links: ReadonlyArray<{ workId: string; zKey: string }>): Map<string, string> {
  const linking = new Set(links.map((l) => l.zKey));
  const workIds = [...new Set(links.map((l) => l.workId))];
  const recorded = new Map<string, string>();
  const BATCH = 500;
  for (let i = 0; i < workIds.length; i += BATCH) {
    const rows = db
      .select({ id: works.id, zoteroItemKey: works.zoteroItemKey })
      .from(works)
      .where(and(inArray(works.id, workIds.slice(i, i + BATCH)), isNotNull(works.zoteroItemKey)))
      .all();
    for (const row of rows) {
      if (row.zoteroItemKey != null && !linking.has(row.zoteroItemKey)) recorded.set(row.id, row.zoteroItemKey);
    }
  }
  return recorded;
}

/**
 * The recorded keys whose item was deleted from Zotero or is in its trash: only these may be replaced.
 * When Zotero cannot tell (a stop, a failed read) none counts as gone, so a live key is never replaced;
 * the re-added item stays unlinked and the next import asks again.
 */
async function deadZoteroKeys(client: ZoteroClient, keys: string[], signal?: AbortSignal): Promise<string[]> {
  try {
    const live = await client.fetchLiveZoteroKeys(keys, signal);
    return keys.filter((key) => !live.has(key));
  } catch (err) {
    if (signal?.aborted !== true) {
      const reason = err instanceof Error ? err.message : String(err);
      log.warn({ module: "Zotero" }, `Cannot check ${keys.length} recorded Zotero keys, keeping them: ${reason}`);
    }
    return [];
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
export async function acquirePdf(
  client: ZoteroClient,
  att: ZoteroAttachmentData,
  destPath: string,
  signal?: AbortSignal,
): Promise<void> {
  if (att.linkMode === "linked_file" && att.path != null) {
    const resolved = client.resolveAttachmentPath(att.path);
    if (resolved != null && existsSync(resolved)) {
      copyFileSync(resolved, destPath);
      return;
    }
    if (att.path.startsWith(ZOTERO_ATTACHMENTS_PREFIX)) {
      // Base attachment directory may live on another host (e.g. Docker) or outside scanned profiles;
      // fall back to Zotero's local API /file endpoint, which resolves `attachments:` into a 302 file:// URI.
      const buf = await client.downloadZoteroFile(att.key, signal);
      writeFileSync(destPath, buf);
      return;
    }
    throw new NotFoundError(
      `Linked PDF not found: ${resolved ?? att.path}. For Docker, mount the attachment directory and configure Zotero path mappings.`,
    );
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
