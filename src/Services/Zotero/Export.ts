import { and, eq, inArray } from "drizzle-orm";
import { existsSync } from "node:fs";
import { db } from "@/DB/Client";
import { libraryWorks, works } from "@/DB/Schema";
import { BadRequestError, NotFoundError, ServiceUnavailableError } from "@/Lib/ApiError";
import { log } from "@/Lib/Logger";
import type { ProgressReporter, ProgressText } from "@/Lib/Pipeline/ProgressReporter";
import { buildItemScript, buildLiveItemsScript } from "@/Lib/ZoteroItemScript";
import { createZoteroClient, type ZoteroClient } from "@/Providers/Zotero/Client";
import { getLibrary } from "@/Services/Library";
import { getSettings } from "@/Services/Settings";
import { fromStoredLocation } from "@/Services/Ingestion/ContentStore";
import {
  bbtExportResultSchema,
  bbtLiveItemsResultSchema,
  type ExportableWork,
  type ZoteroExportResult,
} from "@/Types/Zotero";

// Per-item export progress lines (the client words them from `code`)
const EXPORTED_TEXT: ProgressText = { code: "zotero_exported", message: "Created a Zotero item" };
const MATCHED_TEXT: ProgressText = { code: "zotero_matched", message: "Matched an existing Zotero item" };
const exportFailedText = (err: unknown): ProgressText => ({
  code: "zotero_export_failed",
  message: "Export failed",
  error: err instanceof Error ? err.message : String(err),
});

export interface ZoteroExportOptions {
  /** Debug Bridge token (Zotero hidden pref `extensions.zotero.debug-bridge.token`) */
  bbtToken?: string;
  /** Works to export; omitted = every work in libraryId without a Zotero item (none recorded, or deleted or trashed since) */
  workIds?: string[];
  /** Zotero collection to file the items under */
  collectionKey?: string;
  /** Limits the export to this library; required when workIds is omitted */
  libraryId?: string;
  signal?: AbortSignal;
  progress?: ProgressReporter;
}

/**
 * Export papers from CiteMine to Zotero via the Debug Bridge plugin.
 *
 * Each work becomes a Zotero item with the PDF linked (not copied) from CiteMine's
 * data dir; a work whose DOI/title already exists in Zotero is matched instead of
 * duplicated. The Zotero key is written back per work as soon as it is known, so an
 * abort or crash mid-batch never leaves created items untracked.
 *
 * A recorded key is checked in Zotero first: a work whose item is still there is skipped, one whose
 * item the user deleted or trashed is written again like a work never written (the trashed item is
 * not restored: the user removed it, and the search never matches trashed items), and the new key
 * replaces the old.
 *
 * A stop takes effect between items and the task still reports what was written: before the
 * first item that is nothing, not an error.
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
  const libId = options.libraryId != null ? getLibrary(options.libraryId).id : null;
  if (workIds == null && libId == null) {
    throw new BadRequestError("Export needs workIds, or the libraryId whose papers not yet in Zotero to export");
  }

  const rows = selectExportRows(workIds, libId);
  const counts: ZoteroExportResult = {
    exported: 0,
    matched: 0,
    metadataOnly: 0,
    skipped: 0,
    failed: 0,
    total: rows.length,
  };
  const stopped = () => signal?.aborted === true; // read afresh: a stop lands while items await

  let live: Set<string>;
  try {
    await checkBridge(client, bbtToken, collectionKey, signal);
    live = await liveItemKeys(
      client,
      bbtToken,
      rows.flatMap((row) => (row.zoteroItemKey != null ? [row.zoteroItemKey] : [])),
      signal,
    );
  } catch (err) {
    if (stopped()) return counts;
    throw err;
  }

  for (const row of rows) {
    if (stopped()) break;

    if (row.zoteroItemKey != null) {
      if (live.has(row.zoteroItemKey)) {
        counts.skipped++;
        continue;
      }
      log.info(
        { module: "Zotero" },
        `Export: "${row.title}" was written as ${row.zoteroItemKey}, now deleted or trashed in Zotero — writing it again`,
      );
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
      // No signal: once sent, the script runs to its end inside Zotero whether or not the request is cut,
      // and cutting it would only lose the key of the item it creates. A stop waits for this item.
      const result = bbtExportResultSchema.parse(await client.executeBBT(script, bbtToken));
      db.update(works).set({ zoteroItemKey: result.key }).where(eq(works.id, row.id)).run();
      if (result.existed) counts.matched++;
      else counts.exported++;
      if (pdfAbsPath == null) counts.metadataOnly++;
      progress?.paper(row.id, "zotero", "done", result.existed ? MATCHED_TEXT : EXPORTED_TEXT, row.title ?? undefined);
      log.debug(
        { module: "Zotero" },
        `Export: "${row.title}" → ${result.key}${result.existed ? " (existing)" : ""}${result.attached ? " +pdf" : ""}`,
      );
    } catch (err) {
      // Intentional batch-continuation: log + count, don't re-throw (other items should still export)
      counts.failed++;
      log.error({ module: "Zotero" }, `Export failed "${row.title}": ${(err as Error).message}`);
      progress?.paper(row.id, "zotero", "failed", exportFailedText(err), row.title ?? undefined);
    }
  }

  log.info(
    { module: "Zotero" },
    `Export ${stopped() ? "stopped" : "done"}: ${counts.exported} exported, ${counts.matched} matched (${counts.metadataOnly} without PDF), ${counts.skipped} skipped, ${counts.failed} failed`,
  );
  return counts;
}

/** The bridge answers this token, and the target collection exists: one check instead of N identical per-item failures */
async function checkBridge(
  client: ZoteroClient,
  bbtToken: string,
  collectionKey: string | undefined,
  signal: AbortSignal | undefined,
): Promise<void> {
  const bridge = await client.pingBBT(bbtToken, signal);
  if (!bridge.ok) {
    throw new ServiceUnavailableError(
      `Zotero Debug Bridge is not reachable (Zotero running? plugin installed? token matches extensions.zotero.debug-bridge.token?): ${bridge.error.message}`,
      "zotero-bbt",
    );
  }
  if (collectionKey != null) {
    const collections = await client.fetchZoteroCollections(signal);
    if (!collections.some((c) => c.key === collectionKey)) {
      throw new NotFoundError(`Zotero collection not found: ${collectionKey}`);
    }
  }
}

/** The recorded keys whose item is still in Zotero, outside the trash: one bridge call for the batch */
async function liveItemKeys(
  client: ZoteroClient,
  bbtToken: string,
  keys: string[],
  signal: AbortSignal | undefined,
): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  // Read-only, so a stop may cut it
  const result = bbtLiveItemsResultSchema.parse(await client.executeBBT(buildLiveItemsScript(keys), bbtToken, signal));
  return new Set(result.live);
}

/** Named works wherever they are tagged (narrowed to a library when one is given), or all of a library's works */
function selectExportRows(workIds: string[] | undefined, libId: string | null) {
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
  return db
    .select(exportColumns)
    .from(works)
    .where(workIds != null ? and(inArray(works.id, workIds), inLibrary) : inLibrary)
    .all();
}

/** Absolute path of a work's PDF when fileLocation is a local file that exists, else null */
function localPdfPath(fileLocation: string): string | null {
  const abs = fromStoredLocation(fileLocation);
  return abs != null && existsSync(abs) ? abs : null;
}
