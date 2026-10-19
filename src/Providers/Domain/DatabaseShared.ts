import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { http } from "@/Lib/HttpClient";
import { withRetry } from "@/Lib/Retry";
import { BadRequestError, NotFoundError, ProviderError, RateLimitError } from "@/Lib/ApiError";
import { readEvidencePage } from "@/Lib/EvidenceRead";
import {
  databaseCursorSchema,
  databaseRecordSchema,
  type DatabaseSearch,
  type DatabaseRead,
  type DatabaseRecord,
} from "@/Types/Database";

const nextRequestAt = new Map<string, number>();
async function paceRequest(url: string, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const host = new URL(url).hostname;
  const interval = host === "eutils.ncbi.nlm.nih.gov" ? 400 : host === "pubchem.ncbi.nlm.nih.gov" ? 250 : 1000;
  const now = Date.now(),
    start = Math.max(now, nextRequestAt.get(host) ?? 0);
  nextRequestAt.set(host, start + interval);
  if (start > now) await delay(start - now, undefined, { signal });
}

export async function databaseFetch(
  url: string,
  signal?: AbortSignal,
  options: { html?: boolean; body?: string; timeoutMs?: number } = {},
) {
  return withRetry(
    async () => {
      await paceRequest(url, signal);
      const response = await http.fetch(url, {
        method: options.body == null ? "GET" : "POST",
        headers: {
          Accept: options.html === true ? "text/html" : "application/json",
          ...(options.body == null ? {} : { "Content-Type": "application/json" }),
        },
        ...(options.body == null ? {} : { body: options.body }),
        timeout: options.timeoutMs ?? 30000,
        signal,
      });
      if (response.status === 404) throw new NotFoundError("Database record was not found: " + url);
      if (response.status === 429) {
        const value = response.headers.get("retry-after");
        const milliseconds =
          value == null ? 0 : /^\d+$/u.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
        const retryAfterMs = Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : 0;
        nextRequestAt.set(new URL(url).hostname, Date.now() + Math.max(30000, retryAfterMs));
        throw new RateLimitError("Database rate limit", new URL(url).hostname, { retryAfterMs });
      }
      if (!response.ok)
        throw new ProviderError(
          "Database request failed: HTTP " + response.status,
          new URL(url).hostname,
          response.status >= 500,
        );
      return response;
    },
    { label: new URL(url).hostname, attempts: 2, signal },
  );
}
export function recordFromJson(
  meta: Omit<DatabaseRecord, "sections" | "raw" | "accessedAt">,
  raw: DatabaseRecord["raw"],
): DatabaseRecord {
  const entries =
    raw != null && typeof raw === "object" && !Array.isArray(raw) ? Object.entries(raw) : [["record", raw]];
  return databaseRecordSchema.parse({
    ...meta,
    accessedAt: new Date().toISOString(),
    raw,
    sections: entries.map(([id, value]) => ({ id, title: id, text: JSON.stringify(value, null, 2) })),
  });
}
export function formatDatabaseRecord(record: DatabaseRecord, options: Partial<DatabaseRead> = {}): string {
  const section = options.section ?? "all";
  const selected =
    section === "index"
      ? JSON.stringify(
          record.sections.map((s) => ({ section: s.id, title: s.title, characters: s.text.length })),
          null,
          2,
        )
      : section === "raw"
        ? JSON.stringify(record.raw, null, 2)
        : record.sections
            .filter((s) => section === "all" || s.id === section)
            .map((s) => "### " + s.title + "\n" + s.text)
            .join("\n\n");
  if (selected.length === 0)
    throw new BadRequestError(
      "Unknown section. Available: all, raw, index, " + record.sections.map((s) => s.id).join(", "),
    );
  // Acquisition time is displayed but excluded from cursor identity; unchanged live content can be continued.
  const header =
    "[" +
    record.source +
    ":" +
    record.id +
    "] " +
    record.title +
    "\n" +
    record.url +
    "\nVersion: " +
    (record.version ?? "not supplied") +
    "; Section: " +
    section +
    "\nCoverage: " +
    record.coverage;
  const paging =
    record.nextDataCursor === undefined
      ? ""
      : "\n" +
        JSON.stringify({
          nextDataCursor: record.nextDataCursor,
          instruction:
            "Text complete refers to this captured data page. When continuing text with cursor, keep the current dataCursor unchanged. For the next upstream page, use dataCursor=nextDataCursor and omit cursor.",
        });
  return "Retrieved: " + record.accessedAt + "\n" + readEvidencePage(selected, header, options) + paging;
}
export function canonicalDatabaseId(record: Pick<DatabaseRecord, "source" | "id" | "dataCursor">): string {
  return (
    "db-" +
    record.source.replaceAll("_", "-") +
    "-" +
    createHash("sha256")
      .update(record.id + (record.dataCursor == null ? "" : "\n" + record.dataCursor))
      .digest("hex")
      .slice(0, 20)
  );
}
export async function databaseJson(url: string, signal?: AbortSignal, body?: string): Promise<DatabaseRecord["raw"]> {
  const response = await databaseFetch(url, signal, { body });
  return z.json().parse(await response.json());
}
function queryHash(params: DatabaseSearch): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        source: params.source,
        query: params.query,
        resource: params.resource,
        taxonId: params.taxonId,
        pageSize: params.pageSize,
      }),
    )
    .digest("hex");
}
export function searchToken(params: DatabaseSearch): string | null {
  if (params.cursor == null) return null;
  try {
    const parsed = databaseCursorSchema.parse(JSON.parse(Buffer.from(params.cursor, "base64url").toString("utf8")));
    if (parsed.queryHash !== queryHash(params)) throw new Error("changed query");
    return parsed.token;
  } catch {
    throw new BadRequestError("Pagination cursor does not match this source/query/filter/pageSize.");
  }
}
export function searchCursor(params: DatabaseSearch, token: string | null): string | null {
  return token == null
    ? null
    : Buffer.from(JSON.stringify({ queryHash: queryHash(params), token })).toString("base64url");
}
export function pageOffset(params: DatabaseSearch): number {
  const token = searchToken(params);
  if (token == null) return 0;
  if (!/^\d+$/u.test(token) || !Number.isSafeInteger(Number(token))) throw new BadRequestError("Invalid page offset.");
  return Number(token);
}
