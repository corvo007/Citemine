import { eq } from "drizzle-orm";
import { db } from "@/DB/Client";
import { libraries, works } from "@/DB/Schema";
import { log } from "@/Lib/Logger";
import { extractJournal, mapZoteroCreators, mapZoteroTitle, mapZoteroYear } from "@/Lib/Zotero/ZoteroItems";
import { createZoteroClient, type ZoteroClient } from "@/Providers/Zotero/Client";
import { getLibrary } from "@/Services/Library";
import { getSettings } from "@/Services/Settings";
import { zoteroItemDataSchema, type ZoteroEnvelope, type ZoteroSyncResult } from "@/Types/Zotero";
import { requireZotero, requireZoteroCollection } from "./Connection";
import { filterAcademic, getExistingZoteroKeys, importNewItems, type ZoteroImportOptions } from "./Import";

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
  const libId = getLibrary(options.libraryId).id; // an unknown library is a 404 up front

  const nothing: ZoteroSyncResult = {
    imported: 0,
    updated: 0,
    alreadyPresent: 0,
    noPdf: 0,
    failed: 0,
    total: 0,
    otherTypes: 0,
  };
  const followed = collectionKey ?? null;
  let changes: { serverId: string | null; envelopes: ZoteroEnvelope[]; newVersion: number };
  try {
    await requireZoteroCollection(client, collectionKey, signal);
    changes = await fetchChanges(client, libId, collectionKey, signal);
  } catch (err) {
    // Stopped while reading the changes: nothing was synced (the cursor stays), and the task still reports that
    if (signal?.aborted === true) return nothing;
    throw err;
  }
  const { serverId, envelopes, newVersion } = changes;

  if (envelopes.length === 0) {
    setSyncCursor(libId, { version: newVersion, serverId, collectionKey: followed });
    return nothing;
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

  // Update metadata for existing works; a stop reports what was done before it
  let updated = 0;
  let updateFailed = 0;
  for (const env of toUpdate) {
    if (signal?.aborted === true) break;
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

/** Items changed in Zotero since the library's cursor, with the instance and library version to record next */
async function fetchChanges(
  client: ZoteroClient,
  libId: string,
  collectionKey: string | undefined,
  signal: AbortSignal | undefined,
): Promise<{ serverId: string | null; envelopes: ZoteroEnvelope[]; newVersion: number }> {
  // A cursor only holds for the Zotero instance and the collection it was recorded against:
  // another collection's items older than the cursor would never be seen. One recorded before cursors
  // named their collection (it has no sync time either) holds for none, the whole library included.
  const serverId = await client.fetchZoteroServerId(signal);
  const followed = collectionKey ?? null;
  const cursor = getSyncCursor(libId);
  let sinceVersion = cursor.version ?? 0;
  const sameTarget = cursor.syncedAt != null && cursor.serverId === serverId && cursor.collectionKey === followed;
  if (cursor.version != null && !sameTarget) {
    log.warn(
      { module: "Zotero" },
      `Sync cursor belongs to Zotero instance ${cursor.serverId ?? "unknown"} / collection ${cursor.collectionKey ?? "(whole library)"}, ` +
        `now ${serverId ?? "unknown"} / ${followed ?? "(whole library)"} — full resync`,
    );
    sinceVersion = 0;
  }

  const { items, libraryVersion } = await client.fetchZoteroItemsSince(sinceVersion, collectionKey, signal);
  log.info({ module: "Zotero" }, `Sync since=v${sinceVersion}: ${items.length} items, library v${libraryVersion}`);
  return { serverId, envelopes: items, newVersion: libraryVersion };
}

/** Update metadata fields on an existing work matched by zoteroItemKey */
function updateWorkMetadata(env: ZoteroEnvelope): void {
  const itemData = zoteroItemDataSchema.parse(env.data);

  db.update(works)
    .set({
      title: mapZoteroTitle(itemData),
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

/** The stored cursor, with when it was written (null before cursors named their collection) */
function getSyncCursor(libraryId: string): SyncCursor & { syncedAt: string | null } {
  const row = db
    .select({
      version: libraries.zoteroSyncVersion,
      serverId: libraries.zoteroServerId,
      collectionKey: libraries.zoteroCollectionKey,
      syncedAt: libraries.zoteroSyncedAt,
    })
    .from(libraries)
    .where(eq(libraries.id, libraryId))
    .get();
  return {
    version: row?.version ?? null,
    serverId: row?.serverId ?? null,
    collectionKey: row?.collectionKey ?? null,
    syncedAt: row?.syncedAt ?? null,
  };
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
