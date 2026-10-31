import { ServiceUnavailableError } from "@/Lib/ApiError";
import { createZoteroClient, type ZoteroClient } from "@/Providers/Zotero/Client";
import { getSettings } from "@/Services/Settings";
import type { ZoteroConfig } from "@/Types/Settings";
import type { ZoteroCollectionInfo, ZoteroStatus } from "@/Types/Zotero";

/** Check if Zotero desktop is running */
export async function getZoteroStatus(config: ZoteroConfig = getSettings().zotero): Promise<ZoteroStatus> {
  const client = createZoteroClient(config);
  const available = await client.pingZotero();
  const bridgeAvailable = config.bbtToken.length > 0 ? (await client.pingBBT(config.bbtToken)).ok : null;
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

/** Reads go through the local API: fail fast when Zotero does not answer */
export async function requireZotero(client: ZoteroClient): Promise<void> {
  if (!(await client.pingZotero())) throw new ServiceUnavailableError("Zotero is not running", "zotero");
}
