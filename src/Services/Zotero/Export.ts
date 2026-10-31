import { and, eq, inArray, isNull } from "drizzle-orm";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { db } from "@/DB/Client";
import { libraryWorks, works } from "@/DB/Schema";
import { BadRequestError, NotFoundError, ServiceUnavailableError } from "@/Lib/ApiError";
import { log } from "@/Lib/Logger";
import type { ProgressReporter, ProgressText } from "@/Lib/Pipeline/ProgressReporter";
import { buildItemScript } from "@/Lib/ZoteroItemScript";
import { createZoteroClient } from "@/Providers/Zotero/Client";
import { getLibrary } from "@/Services/Library";
import { getSettings } from "@/Services/Settings";
import { bbtExportResultSchema, type ExportableWork, type ZoteroExportResult } from "@/Types/Zotero";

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
  /** Works to export; omitted = every work in libraryId without a Zotero key */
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
      progress?.paper(row.id, "zotero", "failed", exportFailedText(err), row.title ?? undefined);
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
