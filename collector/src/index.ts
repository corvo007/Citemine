/**
 * CiteMine run collector: a Cloudflare Worker that receives run files (gzipped JSON, one per finished
 * search, Deep Research run or follow-up) from CiteMine installations and writes them to R2.
 *
 * The client is open source and holds no storage credential: this Worker is the only writer. It checks
 * what it can without trusting the client (size, gzip, JSON, key shape, install ID shape) and limits each
 * installation's rate, then stores the file under the key the client named:
 *   <mode>/<YYYY-MM-DD>/<installId>/<fileId>.json.gz
 * where a run file's ID is the run's ID and when that execution started, a feedback file's the rated run's
 * ID and a random suffix.
 * Reading the files is done with the R2 dashboard, `wrangler r2 object get`, or an S3 client and a
 * read token; this Worker serves no reads.
 */

export interface Env {
  RUNS: R2Bucket;
  INSTALL_LIMIT: RateLimit;
  /** Largest accepted file, compressed (bytes). */
  MAX_BYTES?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `<mode>/<date>/<installId>/<fileId>.json.gz`, as RunUpload.ts names it. */
const KEY =
  /^(?:local|online|hybrid|deep_research|follow_up|feedback)\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\/[A-Za-z0-9_.-]{1,120}\.json\.gz$/;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

function reply(status: number, body: string): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

/** The body decompressed, to check it is the JSON the client said; null when it is not gzip or not JSON. */
async function readJson(body: ArrayBuffer): Promise<Record<string, unknown> | null> {
  try {
    const stream = new Response(body).body?.pipeThrough(new DecompressionStream("gzip"));
    if (stream == null) return null;
    const parsed: unknown = JSON.parse(await new Response(stream).text());
    return parsed != null && typeof parsed === "object" && !Array.isArray(parsed)
      ? Object.fromEntries(Object.entries(parsed))
      : null;
  } catch {
    // Not gzip, or not JSON: refused below with 400.
    return null;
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

    const { success } = await env.INSTALL_LIMIT.limit({ key: installId });
    if (!success) return reply(429, "rate limited");

    const max = Number(env.MAX_BYTES ?? DEFAULT_MAX_BYTES);
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > max) return reply(413, "too large");
    const body = await request.arrayBuffer();
    if (body.byteLength === 0 || body.byteLength > max) return reply(413, "too large or empty");

    const json = await readJson(body);
    if (json == null) return reply(400, "not gzipped JSON");
    if (json["installId"] !== installId || json["key"] !== key) return reply(400, "body does not match headers");

    await env.RUNS.put(key, body, {
      httpMetadata: { contentType: "application/json", contentEncoding: "gzip" },
      customMetadata: {
        installId,
        release: request.headers.get("x-citemine-release") ?? "",
        country: request.headers.get("cf-ipcountry") ?? "",
        receivedAt: new Date().toISOString(),
      },
    });
    return reply(201, key);
  },
} satisfies ExportedHandler<Env>;
