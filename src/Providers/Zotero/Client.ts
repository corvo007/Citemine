import { z } from "zod";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { http } from "@/Lib/HttpClient";
import type { ImpitResponse } from "impit";
import { ProviderError } from "@/Lib/ApiError";
import {
  zoteroEnvelopeSchema,
  zoteroCollectionSchema,
  type ZoteroEnvelope,
  type ZoteroCollection,
} from "@/Types/Zotero";

const ZOTERO_BASE = "http://localhost:23119";
const ZOTERO_API = `${ZOTERO_BASE}/api/users/0`;
const BBT_BRIDGE = `${ZOTERO_BASE}/debug-bridge/execute`;
const TIMEOUT_MS = 30_000;
const USER_AGENT = "citemine/1.0";

async function zoteroFetch(url: string): Promise<ImpitResponse> {
  const res = await http.fetch(url, {
    headers: { "User-Agent": USER_AGENT },
    timeout: TIMEOUT_MS,
  });
  if (!res.ok) {
    throw new ProviderError(`Zotero API error: ${res.status} ${res.statusText} for ${url}`, "zotero");
  }
  return res;
}

/** Check if Zotero is running (GET /connector/ping → 200) */
export async function pingZotero(): Promise<boolean> {
  try {
    const res = await http.fetch(`${ZOTERO_BASE}/connector/ping`, {
      headers: { "User-Agent": USER_AGENT },
      timeout: 3_000,
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Fetch items (optionally filtered by collection). Excludes attachments. */
export async function fetchZoteroItems(collectionKey?: string): Promise<ZoteroEnvelope[]> {
  const base = collectionKey != null ? `${ZOTERO_API}/collections/${collectionKey}/items` : `${ZOTERO_API}/items`;

  const items: ZoteroEnvelope[] = [];
  let start = 0;
  const limit = 100;

  // Paginate — Zotero returns Total-Results header
  while (true) {
    const url = `${base}?itemType=-attachment&start=${start}&limit=${limit}`;
    const res = await zoteroFetch(url);
    const raw = z.array(z.unknown()).parse(await res.json());
    const batch = raw.map((r) => zoteroEnvelopeSchema.parse(r));
    items.push(...batch);

    const totalStr = res.headers.get("Total-Results");
    if (totalStr == null || items.length >= parseInt(totalStr, 10)) break;
    start += limit;
  }

  return items;
}

/** Fetch children (attachments) for an item */
export async function fetchZoteroChildren(itemKey: string): Promise<ZoteroEnvelope[]> {
  const res = await zoteroFetch(`${ZOTERO_API}/items/${itemKey}/children`);
  const raw = z.array(z.unknown()).parse(await res.json());
  return raw.map((r) => zoteroEnvelopeSchema.parse(r));
}

/** Fetch all collections */
export async function fetchZoteroCollections(): Promise<ZoteroCollection[]> {
  const res = await zoteroFetch(`${ZOTERO_API}/collections`);
  const raw = z.array(z.unknown()).parse(await res.json());
  return raw.map((r) => zoteroCollectionSchema.parse(r));
}

/** Download an attachment file as Buffer.
 *  Zotero's local API returns 302 → file:// URI for imported files,
 *  which fetch() cannot follow. We read from the local filesystem instead. */
export async function downloadZoteroFile(attachmentKey: string): Promise<Buffer> {
  const url = `${ZOTERO_API}/items/${attachmentKey}/file`;
  const res = await http.fetch(url, {
    headers: { "User-Agent": USER_AGENT },
    timeout: TIMEOUT_MS,
    redirect: "manual",
  });

  // 302 → file:// URI: read directly from local Zotero storage
  if (res.status === 302) {
    const location = res.headers.get("Location");
    if (location != null && location.startsWith("file://")) {
      const localPath = fileURLToPath(location);
      return await readFile(localPath);
    }
    throw new ProviderError(`Zotero file redirect to unexpected location: ${location}`, "zotero");
  }

  if (!res.ok) {
    throw new ProviderError(`Zotero file download error: ${res.status} ${res.statusText}`, "zotero");
  }

  // Direct response (some future Zotero version might serve inline)
  return Buffer.from(await res.arrayBuffer());
}

// ─── BBT debug-bridge ───

/** Execute JS code in Zotero via BBT debug-bridge */
export async function executeBBT(code: string, token: string): Promise<unknown> {
  const res = await http.fetch(BBT_BRIDGE, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "text/plain",
    },
    body: code,
    timeout: TIMEOUT_MS,
  });
  if (res.status !== 201) {
    const body = await res.text().catch(() => "");
    throw new ProviderError(`BBT debug-bridge error: ${res.status} ${res.statusText} — ${body}`, "zotero-bbt");
  }
  const text = await res.text();
  return JSON.parse(text) as unknown;
}

/** Check if BBT debug-bridge is reachable */
export async function pingBBT(token: string): Promise<boolean> {
  try {
    const result = await executeBBT('return "pong"', token);
    return result === "pong";
  } catch {
    return false;
  }
}

// ─── Incremental fetch ───

/** Fetch items modified since a given library version */
export async function fetchZoteroItemsSince(
  version: number,
  collectionKey?: string,
): Promise<{ items: ZoteroEnvelope[]; libraryVersion: number }> {
  const base = collectionKey != null ? `${ZOTERO_API}/collections/${collectionKey}/items` : `${ZOTERO_API}/items`;

  const items: ZoteroEnvelope[] = [];
  let libraryVersion = version;
  let start = 0;
  const limit = 100;

  while (true) {
    const url = `${base}?itemType=-attachment&since=${version}&start=${start}&limit=${limit}`;
    const res = await zoteroFetch(url);

    const versionHeader = res.headers.get("Last-Modified-Version");
    if (versionHeader != null) {
      const parsed = parseInt(versionHeader, 10);
      if (!Number.isNaN(parsed)) libraryVersion = parsed;
    }

    const raw = z.array(z.unknown()).parse(await res.json());
    const batch = raw.map((r) => zoteroEnvelopeSchema.parse(r));
    items.push(...batch);

    const totalStr = res.headers.get("Total-Results");
    if (totalStr == null || items.length >= parseInt(totalStr, 10)) break;
    start += limit;
  }

  return { items, libraryVersion };
}
