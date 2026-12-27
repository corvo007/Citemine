import { z } from "zod";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { http, type HttpResponse } from "@/Lib/HttpClient";
import { ConnectorOfflineError, ProviderError } from "@/Lib/Errors/ApiError";
import { fail, ok, type Result } from "@/Lib/Result";
import type { ZoteroConfig } from "@/Types/Settings";
import {
  detectZoteroBaseAttachmentPath,
  mapZoteroFilePath,
  resolveZoteroAttachmentPath,
} from "@/Lib/Zotero/ZoteroPaths";
import {
  zoteroEnvelopeSchema,
  zoteroCollectionSchema,
  type ZoteroEnvelope,
  type ZoteroCollection,
} from "@/Types/Zotero";

/**
 * Zotero desktop local API client (Zotero 7+, read-only) plus the Debug Bridge
 * plugin endpoint used for writes (Zotero 7–12, see Lib/Zotero/ZoteroItemScript.ts).
 *
 * Version numbers returned by the local API are per-instance `clientVersion`s with
 * no relation to the zotero.org sync versions; every response carries a
 * `Zotero-Server-ID` (Zotero 10+) that identifies the instance they belong to.
 */

type HttpOpts = NonNullable<Parameters<typeof http.fetch>[1]>;

/** One configuration snapshot per operation, shared by local API and Debug Bridge. */
export function createZoteroClient(config: ZoteroConfig, options: { baseAttachmentPath?: string | null } = {}) {
  const ZOTERO_BASE = config.baseUrl;
  const ZOTERO_API = `${ZOTERO_BASE}/api/users/0`;
  const BBT_BRIDGE = `${ZOTERO_BASE}/debug-bridge/execute`;
  const TIMEOUT_MS = config.timeoutMs;
  const USER_AGENT = "citemine/1.0";
  const PAGE_SIZE = 100;
  /** Keys per `itemKey` query: the web API's limit, which the local API mirrors */
  const ITEM_KEY_BATCH = 50;
  const port = URL.parse(ZOTERO_BASE)?.port ?? "";
  const LOOPBACK_HOST = port === "" ? "127.0.0.1" : `127.0.0.1:${port}`;

  /**
   * Every request to Zotero says it is for the loopback: Zotero answers 400 to any other Host header
   * (its DNS-rebinding guard, server.js), so one reached under another name — `host.docker.internal`
   * from a container — would be refused even when the address leads to it.
   * When nothing answers, impit says what failed in its first line and then dumps the Rust error (DNS
   * lookup or refused connection) over many: the line goes in the message, the dump in details. A stop
   * passes through as it is.
   */
  async function zoteroHttp(
    url: string,
    opts: Omit<HttpOpts, "headers">,
    headers: Record<string, string> = {},
  ): Promise<HttpResponse> {
    try {
      return await http.fetch(url, { ...opts, headers: { "User-Agent": USER_AGENT, ...headers, Host: LOOPBACK_HOST } });
    } catch (err) {
      if (opts.signal?.aborted === true || !(err instanceof Error)) throw err;
      const summary = err.message.split("\n")[0] ?? err.message;
      throw new ConnectorOfflineError(`No answer from Zotero at ${ZOTERO_BASE}: ${summary}`, "zotero", {
        transport: err.message,
      });
    }
  }

  async function zoteroFetch(url: string, signal?: AbortSignal): Promise<HttpResponse> {
    const res = await zoteroHttp(url, { timeout: TIMEOUT_MS, signal });
    if (!res.ok) {
      throw new ProviderError(`Zotero API error: ${res.status} ${res.statusText} for ${url}`, "zotero");
    }
    return res;
  }

  async function parseEnvelopes(res: HttpResponse): Promise<ZoteroEnvelope[]> {
    const raw = z.array(z.unknown()).parse(await res.json());
    return raw.map((r) => zoteroEnvelopeSchema.parse(r));
  }

  /** Server ID header (Zotero 10+); null on older versions */
  function readServerId(res: HttpResponse): string | null {
    const id = res.headers.get("Zotero-Server-ID");
    return id != null && id !== "" ? id : null;
  }

  /**
   * Probe the local read API, so a running desktop with its API disabled fails the connection test.
   * The failure says why: no answer at the address, or what Zotero answered instead.
   */
  async function pingZotero(): Promise<Result<void>> {
    let res: HttpResponse;
    try {
      res = await zoteroHttp(`${ZOTERO_API}/items?limit=1`, { timeout: Math.min(TIMEOUT_MS, 3_000) });
    } catch (err) {
      return fail(err instanceof Error ? err : new Error(String(err)));
    }
    if (res.ok) return ok(undefined);
    // Zotero refuses in one line of plain text ("Local API is not enabled"); another server's page is left out.
    const plain = (res.headers.get("Content-Type") ?? "").startsWith("text/plain");
    const said = plain ? (await res.text()).trim() : "";
    const answer = `${res.status} ${res.statusText}${said === "" ? "" : `: ${said}`}`;
    return fail(new ProviderError(`Zotero at ${ZOTERO_BASE} answered ${answer}`, "zotero"));
  }

  /** Identify the running Zotero instance (null on Zotero < 10, which sends no server ID) */
  async function fetchZoteroServerId(signal?: AbortSignal): Promise<string | null> {
    const res = await zoteroFetch(`${ZOTERO_API}/items?limit=1`, signal);
    return readServerId(res);
  }

  /** Paginate a list endpoint; `onPage` sees each response's headers */
  async function fetchAllPages(
    base: string,
    query: string,
    signal: AbortSignal | undefined,
    onPage?: (res: HttpResponse) => void,
  ): Promise<ZoteroEnvelope[]> {
    const items: ZoteroEnvelope[] = [];
    let start = 0;
    while (true) {
      const res = await zoteroFetch(
        `${base}?${query}${query === "" ? "" : "&"}start=${start}&limit=${PAGE_SIZE}`,
        signal,
      );
      onPage?.(res);
      const batch = await parseEnvelopes(res);
      items.push(...batch);

      // An empty page ends pagination even if Total-Results still claims more
      // (counts can drift while paging); otherwise this would spin forever.
      const totalStr = res.headers.get("Total-Results");
      if (batch.length === 0 || totalStr == null || items.length >= parseInt(totalStr, 10)) break;
      start += PAGE_SIZE;
    }
    return items;
  }

  /**
   * Top-level items only, as the collection lists them in Zotero: `/items` also returns child notes
   * and attachments, which belong to their parent and would count as items of other types.
   */
  function itemsBase(collectionKey?: string): string {
    return collectionKey != null ? `${ZOTERO_API}/collections/${collectionKey}/items/top` : `${ZOTERO_API}/items/top`;
  }

  /** Fetch the top-level items (optionally of one collection), standalone notes and attachments included. */
  async function fetchZoteroItems(collectionKey?: string, signal?: AbortSignal): Promise<ZoteroEnvelope[]> {
    return fetchAllPages(itemsBase(collectionKey), "", signal);
  }

  /**
   * The given keys that still name an item of the user library outside the trash: the local API's item
   * search leaves trashed items out, and a deleted key matches nothing (`itemKey`, Zotero 7.0+).
   */
  async function fetchLiveZoteroKeys(keys: readonly string[], signal?: AbortSignal): Promise<Set<string>> {
    const live = new Set<string>();
    for (let i = 0; i < keys.length; i += ITEM_KEY_BATCH) {
      const batch = keys.slice(i, i + ITEM_KEY_BATCH).map(encodeURIComponent);
      for (const item of await fetchAllPages(`${ZOTERO_API}/items`, `itemKey=${batch.join(",")}`, signal)) {
        live.add(item.key);
      }
    }
    return live;
  }

  /** Fetch children (attachments) for an item */
  async function fetchZoteroChildren(itemKey: string, signal?: AbortSignal): Promise<ZoteroEnvelope[]> {
    return parseEnvelopes(await zoteroFetch(`${ZOTERO_API}/items/${itemKey}/children`, signal));
  }

  /** Fetch all collections */
  async function fetchZoteroCollections(signal?: AbortSignal): Promise<ZoteroCollection[]> {
    const res = await zoteroFetch(`${ZOTERO_API}/collections`, signal);
    const raw = z.array(z.unknown()).parse(await res.json());
    return raw.map((r) => zoteroCollectionSchema.parse(r));
  }

  /** Download an attachment file as Buffer.
   *  Zotero's local API returns 302 → file:// URI for imported files,
   *  which fetch() cannot follow. We read from the local filesystem instead. */
  async function downloadZoteroFile(attachmentKey: string, signal?: AbortSignal): Promise<Buffer> {
    const url = `${ZOTERO_API}/items/${attachmentKey}/file`;
    const res = await zoteroHttp(url, { timeout: TIMEOUT_MS, redirect: "manual", signal });

    // 302 → file:// URI: read directly from local Zotero storage
    if (res.status === 302) {
      const location = res.headers.get("Location");
      if (location != null && location.startsWith("file://")) {
        const windows =
          /^file:\/\/\/[A-Za-z]:\//i.test(location) || !["", "localhost"].includes(new URL(location).hostname);
        const localPath = localFilePath(fileURLToPath(location, { windows }));
        return await readFile(localPath, { signal });
      }
      throw new ProviderError(`Zotero file redirect to unexpected location: ${location}`, "zotero");
    }

    if (!res.ok) {
      throw new ProviderError(`Zotero file download error: ${res.status} ${res.statusText}`, "zotero");
    }

    // Direct response (some future Zotero version might serve inline)
    return Buffer.from(await res.arrayBuffer());
  }

  // ─── Debug Bridge (plugin shipped with Better BibTeX; Zotero 7–12) ───

  /**
   * Execute JS code in Zotero via the Debug Bridge.
   * The bridge JSON-encodes the script's return value once (both the 1.x and 3.x
   * plugins); the decoded value is returned as-is for the caller to validate.
   */
  async function executeBBT(code: string, token: string, signal?: AbortSignal): Promise<unknown> {
    const res = await zoteroHttp(
      BBT_BRIDGE,
      { method: "POST", body: code, timeout: TIMEOUT_MS, signal },
      { Authorization: `Bearer ${token}`, "Content-Type": "text/plain" },
    );
    if (res.status !== 201) {
      const body = await res.text().catch(() => "");
      throw new ProviderError(`Debug Bridge error: ${res.status} ${res.statusText} — ${body}`, "zotero-bbt");
    }
    const decoded: unknown = JSON.parse(await res.text());
    return decoded;
  }

  /**
   * Check the Debug Bridge runs scripts for this token; the failure says why (refused, wrong token…).
   * A stop is not an unreachable bridge: it is rethrown.
   */
  async function pingBBT(token: string, signal?: AbortSignal): Promise<Result<void>> {
    let answer: unknown;
    try {
      answer = await executeBBT('return "pong"', token, signal);
    } catch (err) {
      signal?.throwIfAborted();
      return fail(err instanceof Error ? err : new Error(String(err)));
    }
    return answer === "pong"
      ? ok(undefined)
      : fail(new ProviderError(`Debug Bridge answered ${JSON.stringify(answer)} instead of "pong"`, "zotero-bbt"));
  }

  // ─── Incremental fetch ───

  interface ZoteroItemsSince {
    items: ZoteroEnvelope[];
    /** Instance-local library version to store as the next cursor (pair it with fetchZoteroServerId) */
    libraryVersion: number;
  }

  /** Fetch items modified since a given instance-local library version (0 = everything) */
  async function fetchZoteroItemsSince(
    version: number,
    collectionKey?: string,
    signal?: AbortSignal,
  ): Promise<ZoteroItemsSince> {
    let libraryVersion = version;

    const items = await fetchAllPages(itemsBase(collectionKey), `since=${version}`, signal, (res) => {
      const versionHeader = res.headers.get("Last-Modified-Version");
      if (versionHeader != null) {
        const parsed = parseInt(versionHeader, 10);
        if (!Number.isNaN(parsed)) libraryVersion = parsed;
      }
    });

    return { items, libraryVersion };
  }

  let cachedBaseAttachmentPath: string | null | undefined = options.baseAttachmentPath;
  const getBaseAttachmentPath = (): string | null => {
    if (cachedBaseAttachmentPath === undefined) {
      cachedBaseAttachmentPath = detectZoteroBaseAttachmentPath();
    }
    return cachedBaseAttachmentPath;
  };
  const localFilePath = (path: string) => mapZoteroFilePath(path, config.pathMappings, "toCitemine");
  const zoteroFilePath = (path: string) => mapZoteroFilePath(path, config.pathMappings, "toZotero");
  const resolveAttachmentPath = (path: string): string | null => {
    const expanded = resolveZoteroAttachmentPath(path, getBaseAttachmentPath());
    return expanded == null ? null : localFilePath(expanded);
  };
  return {
    localFilePath,
    zoteroFilePath,
    resolveAttachmentPath,
    pingZotero,
    fetchZoteroServerId,
    fetchZoteroItems,
    fetchLiveZoteroKeys,
    fetchZoteroChildren,
    fetchZoteroCollections,
    downloadZoteroFile,
    executeBBT,
    pingBBT,
    fetchZoteroItemsSince,
  };
}

export type ZoteroClient = ReturnType<typeof createZoteroClient>;
