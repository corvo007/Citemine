import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { http } from "@/Lib/HttpClient";
import { parseRetryAfter, withRetry } from "@/Lib/Concurrency/Retry";
import { BadRequestError, NotFoundError, ProviderError, RateLimitError } from "@/Lib/Errors/ApiError";
import { log } from "@/Lib/Logger";
import { readEvidencePage } from "@/Lib/Evidence/EvidenceRead";
import { isJsonObject, renderJson, sectionsByKey, type KeySectionSpec } from "@/Lib/Evidence/DatabaseRecordText";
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
        const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
        nextRequestAt.set(new URL(url).hostname, Date.now() + Math.max(30000, retryAfterMs ?? 0));
        throw new RateLimitError(
          "Database rate limit",
          new URL(url).hostname,
          retryAfterMs != null ? { retryAfterMs } : {},
        );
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
/** A record from a source's own sections; `coreSections` are what a read without section returns. */
export function recordFromSections(
  meta: Omit<DatabaseRecord, "sections" | "raw" | "accessedAt" | "coreSections">,
  raw: DatabaseRecord["raw"],
  sections: DatabaseRecord["sections"],
  coreSections: string[],
): DatabaseRecord {
  return databaseRecordSchema.parse({
    ...meta,
    accessedAt: new Date().toISOString(),
    raw,
    sections,
    coreSections: coreSections.filter((id) => sections.some((section) => section.id === id)),
  });
}
/** A record whose sections are its top-level keys (after an overview of scalar fields); see sectionsByKey. */
export function recordFromKeys(
  meta: Omit<DatabaseRecord, "sections" | "raw" | "accessedAt" | "coreSections">,
  raw: DatabaseRecord["raw"],
  spec: KeySectionSpec,
  coreSections: string[],
): DatabaseRecord {
  const sections = isJsonObject(raw)
    ? sectionsByKey(raw, spec)
    : [{ id: "record", title: "Record", text: renderJson(raw) }];
  return recordFromSections(meta, raw, sections, coreSections);
}
function sectionText(sections: DatabaseRecord["sections"]): string {
  return sections.map((s) => "### " + s.title + "\n" + s.text).join("\n\n");
}
/** Every section's ID, title and size first, so a reader cut off mid-page still sees what exists; then the core sections. */
function coreText(record: DatabaseRecord, core: Set<string>): string {
  const index = record.sections.map(
    (s) => `- ${s.id}: ${s.title} (${s.text.length} characters${core.has(s.id) ? ", below" : ""})`,
  );
  return (
    "### Sections of this record (read others with section=<ID>, all, or raw)\n" +
    index.join("\n") +
    "\n\n" +
    sectionText(record.sections.filter((s) => core.has(s.id)))
  );
}
export function formatDatabaseRecord(record: DatabaseRecord, options: Partial<DatabaseRead> = {}): string {
  const core = new Set(record.coreSections ?? []);
  const section = options.section ?? (core.size > 0 ? "core" : "all");
  const selected =
    section === "index"
      ? JSON.stringify(
          record.sections.map((s) => ({ section: s.id, title: s.title, characters: s.text.length })),
          null,
          2,
        )
      : section === "raw"
        ? JSON.stringify(record.raw, null, 2)
        : section === "core" && core.size > 0
          ? coreText(record, core)
          : sectionText(record.sections.filter((s) => section === "all" || section === "core" || s.id === section));
  if (selected.length === 0)
    throw new BadRequestError(
      "Unknown section. Available: core, all, raw, index, " + record.sections.map((s) => s.id).join(", "),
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
export function isUpstreamParseError(err: unknown): err is z.ZodError | SyntaxError {
  return err instanceof z.ZodError || err instanceof SyntaxError;
}

/**
 * Wrap upstream JSON/schema parse failures as a non-retryable ProviderError so routes and DR tools
 * do not misclassify broken external API responses as HTTP 422/400 caller parameter errors.
 */
export function wrapUpstreamParseError(provider: string, context: string, err: unknown): ProviderError {
  const detail =
    err instanceof z.ZodError
      ? err.issues
          .slice(0, 3)
          .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
          .join("; ")
      : err instanceof Error
        ? err.message
        : String(err);
  log.warn({ module: "Domain", provider }, `${context} upstream response contract mismatch: ${detail}`);
  return new ProviderError(`${context} returned an unexpected response format: ${detail}`, provider, false);
}

export function parseUpstreamSchema<T>(schema: z.ZodType<T>, data: unknown, provider: string, context: string): T {
  try {
    return schema.parse(data);
  } catch (err) {
    if (isUpstreamParseError(err)) throw wrapUpstreamParseError(provider, context, err);
    throw err;
  }
}

export async function databaseJson(url: string, signal?: AbortSignal, body?: string): Promise<DatabaseRecord["raw"]> {
  const response = await databaseFetch(url, signal, { body });
  const host = new URL(url).hostname;
  try {
    return z.json().parse(await response.json());
  } catch (err) {
    if (isUpstreamParseError(err)) throw wrapUpstreamParseError(host, `${host} JSON response`, err);
    throw err;
  }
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
