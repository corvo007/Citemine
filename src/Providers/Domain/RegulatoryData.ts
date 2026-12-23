import { createHash } from "node:crypto";
import { z } from "zod";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch } from "@/Types/Database";
import { databaseFetch, searchToken, searchCursor } from "./DatabaseShared";

const textSnapshotSchema = z.object({ text: z.string(), version: z.string(), fetchedAt: z.string() });
type TextSnapshot = z.infer<typeof textSnapshotSchema>;
const textCache = new Map<string, { expires: number; value: Promise<TextSnapshot> }>();
/** Cache official bulk HTML/text regulatory indexes briefly in memory, with content-hash versioning. */
export async function regulatoryText(
  url: string,
  signal?: AbortSignal,
  options: { html?: boolean; timeoutMs?: number } = {},
): Promise<TextSnapshot> {
  signal?.throwIfAborted();
  const current = textCache.get(url);
  if (current != null && current.expires > Date.now()) {
    const value = await current.value;
    signal?.throwIfAborted();
    return value;
  }
  const value = (async () => {
    const response = await databaseFetch(url, signal, {
      html: options.html,
      timeoutMs: options.timeoutMs ?? 60000,
    });
    const text = await response.text();
    signal?.throwIfAborted();
    return textSnapshotSchema.parse({
      text,
      version: "sha256:" + createHash("sha256").update(text).digest("hex"),
      fetchedAt: new Date().toISOString(),
    });
  })();
  textCache.set(url, { expires: Date.now() + 10 * 60 * 1000, value });
  try {
    return await value;
  } catch (error) {
    if (textCache.get(url)?.value === value) textCache.delete(url);
    throw error;
  }
}

const snapshotSchema = z.object({ raw: z.json(), version: z.string(), fetchedAt: z.string() });
type Snapshot = z.infer<typeof snapshotSchema>;
const cache = new Map<string, { expires: number; value: Promise<Snapshot> }>();
/** Official downloadable datasets have no row-search API; cache validated full responses briefly in memory. */
export async function regulatoryData(url: string, signal?: AbortSignal): Promise<Snapshot> {
  signal?.throwIfAborted();
  const current = cache.get(url);
  if (current != null && current.expires > Date.now()) {
    const value = await current.value;
    signal?.throwIfAborted();
    return value;
  }
  const value = (async () => {
    const raw = await regulatoryText(url, signal);
    return snapshotSchema.parse({
      raw: JSON.parse(raw.text),
      version: raw.version,
      fetchedAt: raw.fetchedAt,
    });
  })();
  cache.set(url, { expires: Date.now() + 10 * 60 * 1000, value });
  try {
    return await value;
  } catch (error) {
    if (cache.get(url)?.value === value) cache.delete(url);
    throw error;
  }
}
export function regulatoryOffset(p: DatabaseSearch, version: string): number {
  const token = searchToken(p);
  if (token == null) return 0;
  try {
    const value = z.object({ offset: z.number().int().nonnegative(), version: z.string() }).parse(JSON.parse(token));
    if (value.version !== version) throw new Error("changed dataset");
    return value.offset;
  } catch {
    throw new BadRequestError("Regulatory dataset changed or cursor is invalid; restart this search.");
  }
}
export function regulatoryCursor(p: DatabaseSearch, version: string, offset: number, total: number): string | null {
  return searchCursor(p, offset < total ? JSON.stringify({ offset, version }) : null);
}
export function matchesRegulatoryQuery(query: string, text: string): boolean {
  return query
    .toLocaleLowerCase()
    .split(/\s+/u)
    .every((token) => text.toLocaleLowerCase().includes(token));
}
