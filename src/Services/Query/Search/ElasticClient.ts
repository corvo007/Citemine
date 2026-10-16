import { z } from "zod";
import { withRetry } from "@/Lib/Retry";

const configSchema = z.object({
  url: z.url(),
  index: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/),
  username: z.string().optional(),
  password: z.string().optional(),
  apiKey: z.string().optional(),
});
export function getElasticConfig() {
  const config = configSchema.parse({
    url: process.env["CITEMINE_ES_URL"] ?? "https://localhost:19200",
    index: process.env["CITEMINE_ES_INDEX"] ?? "citemine-es-experiment",
    username: process.env["CITEMINE_ES_USERNAME"],
    password: process.env["CITEMINE_ES_PASSWORD"],
    apiKey: process.env["CITEMINE_ES_API_KEY"],
  });
  const url = new URL(config.url);
  if (url.username || url.password || url.search || url.hash)
    throw new Error("ES URL must not contain credentials, query, or fragment");
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  ) {
    throw new Error("ES requires HTTPS; HTTP is allowed only for loopback fixtures");
  }
  if ((config.username == null) !== (config.password == null))
    throw new Error("ES username and password must be configured together");
  return config;
}

export function isElasticBackend(): boolean {
  const backend = process.env["CITEMINE_SEARCH_BACKEND"] ?? "legacy";
  if (!["legacy", "elasticsearch"].includes(backend)) throw new Error(`Unknown search backend: ${backend}`);
  return backend === "elasticsearch";
}

export class ElasticSearchError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ElasticSearchError";
  }
}

const requestOptionsSchema = z.object({
  method: z.enum(["GET", "POST", "PUT", "DELETE", "HEAD"]).optional(),
  body: z.unknown().optional(),
  contentType: z.string().optional(),
  signal: z.custom<AbortSignal>((v) => v instanceof AbortSignal).optional(),
});
type RequestOptions = z.infer<typeof requestOptionsSchema>;
const errorBodySchema = z.object({ error: z.object({ type: z.string(), reason: z.string() }) });

/** Native fetch uses NODE_EXTRA_CA_CERTS; certificate validation is never disabled. */
export async function elasticRequest(path: string, input: RequestOptions = {}): Promise<unknown> {
  const { method = "GET", body, signal, contentType } = requestOptionsSchema.parse(input);
  if (!path.startsWith("/") || path.startsWith("//"))
    throw new Error("ES request path must be relative to the configured service");
  const config = getElasticConfig();
  const headers: Record<string, string> = { "content-type": contentType ?? "application/json" };
  if (config.apiKey != null) headers["authorization"] = `ApiKey ${config.apiKey}`;
  else if (config.username != null)
    headers["authorization"] = `Basic ${Buffer.from(`${config.username}:${config.password}`).toString("base64")}`;
  const url = `${config.url.replace(/\/$/, "")}${path}`;
  return withRetry(
    async () => {
      signal?.throwIfAborted();
      const timeout = AbortSignal.timeout(30_000);
      let response: Response;
      try {
        response = await fetch(url, {
          method,
          headers,
          redirect: "error",
          body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
          signal: signal == null ? timeout : AbortSignal.any([signal, timeout]),
        });
      } catch (cause) {
        signal?.throwIfAborted();
        throw new ElasticSearchError("Elasticsearch is unavailable or the request timed out", true, { cause });
      }
      if (!response.ok) {
        let detail = "";
        if (response.headers.get("content-type")?.includes("application/json") === true) {
          const parsed = errorBodySchema.safeParse(await response.json());
          if (parsed.success) detail = `: ${parsed.data.error.type}: ${parsed.data.error.reason.slice(0, 300)}`;
        } else await response.body?.cancel();
        throw new ElasticSearchError(
          `Elasticsearch request failed (HTTP ${response.status})${detail}`,
          response.status === 429 || response.status >= 500,
        );
      }
      if (method === "HEAD" || response.status === 204) return null;
      return response.json();
    },
    {
      attempts: method === "GET" || path.endsWith("/_search") ? 3 : 1,
      label: "Elasticsearch",
      signal,
      shouldRetry: (error) => error instanceof ElasticSearchError && error.retryable,
    },
  );
}
