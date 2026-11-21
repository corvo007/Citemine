import { createHash } from "node:crypto";
import { z } from "zod";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch } from "@/Types/Database";
import { databaseFetch, searchToken, searchCursor } from "./DatabaseShared";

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
    const response = await databaseFetch(url, signal, { timeoutMs: 60000 });
    const text = await response.text();
    signal?.throwIfAborted();
    return snapshotSchema.parse({
      raw: JSON.parse(text),
      version: "sha256:" + createHash("sha256").update(text).digest("hex"),
      fetchedAt: new Date().toISOString(),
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
