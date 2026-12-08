import { DurableObject } from "cloudflare:workers";

/**
 * CiteMine run collector: a Cloudflare Worker that receives run files (gzipped JSON, one per finished
 * search, Deep Research run or follow-up) from CiteMine installations and writes them to R2.
 *
 * The client is open source and holds no storage credential: this Worker is the only writer, and anyone
 * can call it. What it costs is bounded here: each address and each installation has a rate, all of them
 * together a daily budget of files and bytes (DailyBudget), and a file a size, compressed and once
 * decompressed (so whoever reads the bucket never opens a gzip bomb). A file is written once, under the
 * key the client named, and never replaced:
 *   <mode>/<YYYY-MM-DD>/<installId>/<fileId>.json.gz
 * where a run file's ID is the run's ID and when that execution started, a feedback file's the rated run's
 * ID and a random suffix. Anyone can send a file in this shape, so what the files say is the sender's word.
 * Reading the files is done with the R2 dashboard, `wrangler r2 object get`, or an S3 client and a
 * read token; this Worker serves no reads.
 */

export interface Env {
  RUNS: R2Bucket;
  INSTALL_LIMIT: RateLimit;
  IP_LIMIT: RateLimit;
  BUDGET: DurableObjectNamespace<DailyBudget>;
  /** Largest accepted file, compressed (bytes). */
  MAX_BYTES?: string;
  /** Largest accepted file once decompressed (bytes). */
  MAX_RAW_BYTES?: string;
  /** What every installation together may store in one UTC day: files, and compressed bytes. */
  DAILY_MAX_FILES?: string;
  DAILY_MAX_BYTES?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `<mode>/<date>/<installId>/<fileId>.json.gz`, as RunUpload.ts names it. */
const KEY =
  /^(?:local|online|hybrid|deep_research|follow_up|feedback)\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\/[A-Za-z0-9_.-]{1,120}\.json\.gz$/;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const DEFAULT_MAX_RAW_BYTES = 64 * 1024 * 1024;
const DEFAULT_DAILY_MAX_FILES = 20_000;
const DEFAULT_DAILY_MAX_BYTES = 1024 * 1024 * 1024;

function reply(status: number, body: string): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

/**
 * The size the body decompresses to, read through without keeping it (memory stays flat whatever the
 * ratio); "too large" past `max`, "not gzip" when it does not decompress.
 */
async function rawSize(body: ArrayBuffer, max: number): Promise<number | "too large" | "not gzip"> {
  const reader = new Blob([body]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return total;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel();
        return "too large";
      }
    }
  } catch {
    // Not gzip, or cut short: refused with 400.
    return "not gzip";
  }
}

interface Spent {
  day: string;
  files: number;
  bytes: number;
}

/**
 * The daily budget, one instance for every installation: the rate limits count per Cloudflare location,
 * so only this bounds what many addresses together can store. Spent for the day, files are refused with
 * 503 and the clients keep them to send later.
 */
export class DailyBudget extends DurableObject<Env> {
  /** Count one file of `bytes` against today; false once today's files or bytes are spent. */
  async take(bytes: number): Promise<boolean> {
    const day = new Date().toISOString().slice(0, 10);
    const stored = await this.ctx.storage.get<Spent>("spent");
    const spent = stored?.day === day ? stored : { day, files: 0, bytes: 0 };
    const maxFiles = Number(this.env.DAILY_MAX_FILES ?? DEFAULT_DAILY_MAX_FILES);
    const maxBytes = Number(this.env.DAILY_MAX_BYTES ?? DEFAULT_DAILY_MAX_BYTES);
    if (spent.files + 1 > maxFiles || spent.bytes + bytes > maxBytes) return false;
    await this.ctx.storage.put("spent", { day, files: spent.files + 1, bytes: spent.bytes + bytes });
    return true;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") return reply(200, "ok");
    if (url.pathname !== "/runs") return reply(404, "not found");
    if (request.method !== "POST") return reply(405, "POST only");

    const installId = request.headers.get("x-citemine-install") ?? "";
    const key = request.headers.get("x-citemine-key") ?? "";
    if (!UUID.test(installId)) return reply(400, "bad install id");
    if (!KEY.test(key) || key.split("/")[2] !== installId) return reply(400, "bad key");

    // The install ID is the client's own word (a new one per request costs nothing); the address is not.
    const address = request.headers.get("cf-connecting-ip") ?? "";
    if (!(await env.IP_LIMIT.limit({ key: address })).success) return reply(429, "rate limited");
    if (!(await env.INSTALL_LIMIT.limit({ key: installId })).success) return reply(429, "rate limited");

    const max = Number(env.MAX_BYTES ?? DEFAULT_MAX_BYTES);
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > max) return reply(413, "too large");
    const body = await request.arrayBuffer();
    if (body.byteLength === 0 || body.byteLength > max) return reply(413, "too large or empty");

    const raw = await rawSize(body, Number(env.MAX_RAW_BYTES ?? DEFAULT_MAX_RAW_BYTES));
    if (raw === "not gzip") return reply(400, "not gzip");
    if (raw === "too large") return reply(413, "too large once decompressed");

    if (!(await env.BUDGET.getByName("all").take(body.byteLength))) return reply(503, "daily budget spent");

    const stored = await env.RUNS.put(key, body, {
      // Written once: a retry after a lost reply finds it there, and no one replaces another's file.
      onlyIf: new Headers({ "If-None-Match": "*" }),
      httpMetadata: { contentType: "application/json", contentEncoding: "gzip" },
      customMetadata: {
        installId,
        release: request.headers.get("x-citemine-release") ?? "",
        country: request.headers.get("cf-ipcountry") ?? "",
        receivedAt: new Date().toISOString(),
      },
    });
    return stored == null ? reply(200, "already stored") : reply(201, key);
  },
} satisfies ExportedHandler<Env>;
