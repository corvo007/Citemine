/**
 * DaemonClient — HTTP thin client for CLI → daemon communication.
 *
 * Provides:
 *   getDaemonUrl()    — resolve daemon URL from port file / env / default
 *   ensureDaemon()    — health check + auto-start daemon if not running
 *   daemonFetch<T>()  — typed JSON fetch with error handling
 *   daemonSSE()       — POST + consume SSE stream with typed handlers
 *   daemonUploadSSE() — multipart POST + consume SSE stream
 */

import { existsSync, readFileSync, rmSync, realpathSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  paperListResponseSchema,
  PAPER_LIST_MAX_LIMIT,
  type PaperListResponse,
  type PaperMetadata,
} from "@/Types/Library";
import { resolveDataDir } from "@/Lib/Paths";
import { daemonHealthSchema, startupErrorSchema, type DaemonHealth } from "@/Types/Daemon";
import { StartupError } from "@/Lib/Errors/StartupError";
import { formatIdentity, planDaemonReuse, type DaemonIdentity } from "@/Lib/Server/Version";
import { selfInvocation } from "@/Lib/Server/DaemonSpawn";
import { TELEMETRY_OPT_OUT_VARIABLES } from "@/Lib/Telemetry/Config";

// ─── Error class ───

export class DaemonError extends Error {
  constructor(
    public status: number,
    public body: string,
  ) {
    super(`Daemon responded ${status}: ${body.slice(0, 200)}`);
    this.name = "DaemonError";
  }
}

/** How long a started daemon may take to answer before START_TIMEOUT: about twice the slowest first start seen. */
export const DAEMON_START_TIMEOUT_MS = 60_000;

// ─── Port discovery ───

function readPortFile(): number | undefined {
  const portFile = join(resolveDataDir(), "daemon.port");
  try {
    const parsed = Number(readFileSync(portFile, "utf8").trim());
    if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) return parsed;
  } catch (cause) {
    if (!(cause instanceof Error && "code" in cause && cause.code === "ENOENT")) throw cause;
  }
  return undefined;
}

function resolvePort(): number {
  const recorded = readPortFile();
  if (recorded != null) return recorded;
  // 2. Env var
  const envPort = process.env["CITEMINE_PORT"] ?? process.env["PORT"];
  if (envPort != null) {
    const parsed = Number(envPort);
    if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) return parsed;
  }
  // 3. Default
  return 3000;
}

export function getRemoteDaemonUrl(): string | null {
  const raw = process.env["CITEMINE_URL"]?.trim();
  if (raw == null || raw.length === 0) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid CITEMINE_URL: ${raw}`);
  }
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error(`Invalid CITEMINE_URL (use http:// or https:// without credentials or query): ${raw}`);
  }
  return raw.replace(/\/+$/, "");
}

/** Which client this process is (set once by the CLI or MCP entry), sent with every request for usage counts. */
let clientKind: "cli" | "mcp" = "cli";

export function setDaemonClientKind(kind: "cli" | "mcp"): void {
  clientKind = kind;
}

function getAuthHeaders(): Record<string, string> {
  const token = process.env["CITEMINE_AUTH_TOKEN"]?.trim();
  return {
    "X-CiteMine-Client": clientKind,
    ...(token != null && token.length > 0 ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export function getDaemonUrl(): string {
  return getRemoteDaemonUrl() ?? `http://127.0.0.1:${resolvePort()}`;
}

/**
 * Where a daemon that fails to start writes why. ensureDaemon starts it with its output ignored,
 * so this file is how a CLI, MCP or desktop start learns the reason (e.g. settings that no longer parse).
 */
export function daemonStartErrorPath(): string {
  return process.env["CITEMINE_START_ERROR_PATH"] ?? join(resolveDataDir(), "daemon.start-error");
}

// ─── ensureDaemon ───

async function readDaemonHealth(url: string, timeoutMs = 2000): Promise<DaemonHealth | null> {
  let res: Response;
  try {
    res = await fetch(`${url}/health`, { headers: getAuthHeaders(), signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    return null; // No listener or a timed-out listener: try starting the daemon.
  }
  const stopHint = `stop it with \`citemine stop\`, \`curl -X POST ${url}/shutdown\` or by ending its process, then retry`;
  const message = `Port at ${url} is occupied by a service without CiteMine daemon identity — another program, or a CiteMine daemon from another version. Stop that program or choose another port (CITEMINE_PORT); for a CiteMine daemon, ${stopHint}.`;
  if (!res.ok) throw new StartupError("PORT_IN_USE", message);
  let body: unknown;
  try {
    body = await res.json();
  } catch (cause) {
    throw new StartupError("PORT_IN_USE", message, { cause });
  }
  const parsed = daemonHealthSchema.safeParse(body);
  if (parsed.success) return parsed.data;
  throw new StartupError("PORT_IN_USE", message);
}

async function probeDaemon(port: number): Promise<DaemonHealth | null> {
  try {
    return await readDaemonHealth(`http://127.0.0.1:${port}`);
  } catch (cause) {
    if (cause instanceof StartupError && cause.code === "PORT_IN_USE") {
      process.stderr.write(`Port ${port} is used by another service; looking for an available CiteMine service.\n`);
      return null;
    }
    throw cause;
  }
}

function usesDataDirectory(health: DaemonHealth): boolean {
  const wanted = resolveDataDir();
  return existsSync(health.dataDir) && existsSync(wanted) && realpathSync(health.dataDir) === realpathSync(wanted);
}

/** A local daemon for this data directory is answering now; none is started. */
export async function localDaemonRunning(): Promise<boolean> {
  const health = await probeDaemon(resolvePort());
  return health != null && usesDataDirectory(health);
}

/**
 * Ensure daemon is running. Auto-starts if not.
 * Prints a message to stderr if daemon needs starting.
 */
export async function ensureDaemon(
  opts?: { port?: number; expected?: DaemonIdentity },
  trace?: boolean,
  debug?: boolean,
): Promise<number> {
  return (await connectDaemon(opts, trace, debug)).port;
}

/**
 * ensureDaemon, also reporting whether this call started the daemon and whether the daemon serves
 * the web pages (a reused development daemon does not). With `expected`, a release daemon of
 * another build is stopped once idle (`/shutdown/idle`) and replaced; development daemons are only
 * reused on an equal version (planDaemonReuse), never stopped.
 */
export async function connectDaemon(
  opts?: { port?: number; expected?: DaemonIdentity },
  trace?: boolean,
  debug?: boolean,
): Promise<{ port: number; started: boolean; frontend: boolean }> {
  const remoteUrl = getRemoteDaemonUrl();
  if (remoteUrl != null) {
    const health = await readDaemonHealth(remoteUrl, 5000);
    if (health == null) {
      throw new StartupError(
        "START_FAILED",
        `Cannot reach remote CiteMine server at ${remoteUrl}. Check CITEMINE_URL and ensure the server is running.`,
      );
    }
    const parsed = new URL(remoteUrl);
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80;
    return { port, started: false, frontend: health.frontend };
  }

  const recordedPort = readPortFile();
  let port = recordedPort ?? opts?.port ?? resolvePort();
  const url = `http://127.0.0.1:${port}`;
  const expected = opts?.expected;

  // Health check — already running?
  const health = await probeDaemon(port);
  if (recordedPort != null && health == null) {
    // A previous process may be shutting down, starting, or no longer identifiable.
    // The ownership lock below prevents a second daemon from touching its databases.
    process.stderr.write("Checking the service recorded for this data directory.\n");
  }
  if (health != null && usesDataDirectory(health)) {
    const plan = expected == null ? "reuse" : planDaemonReuse(health, expected);
    if (expected == null || plan === "reuse") return { port, started: false, frontend: health.frontend };
    const mismatch = `CiteMine at ${url} runs ${formatIdentity(health)}; this client needs ${formatIdentity(expected)}.`;
    if (plan === "refuse") {
      throw new StartupError(
        "SERVICE_INCOMPATIBLE",
        "This data directory is in use by a different version of CiteMine. Close that service and reopen CiteMine.",
        { cause: new Error(mismatch) },
      );
    }
    const stopped = await fetch(`${url}/shutdown/idle`, {
      method: "POST",
      headers: getAuthHeaders(),
      signal: AbortSignal.timeout(5000),
    });
    if (!stopped.ok) {
      throw new StartupError(
        "SERVICE_BUSY",
        "The CiteMine service is running tasks and cannot be updated yet. Wait for those tasks to finish, then reopen CiteMine.",
        { cause: new Error(`${mismatch} (${stopped.status})`) },
      );
    }
    // The port file is removed last in shutdown, after the database is closed.
    const portFile = join(resolveDataDir(), "daemon.port");
    const deadline = Date.now() + 10_000;
    while ((await probeDaemon(port)) != null || existsSync(portFile)) {
      if (Date.now() >= deadline)
        throw new StartupError(
          "START_TIMEOUT",
          "The previous CiteMine service is still shutting down. Wait a moment and try again.",
        );
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  } else if (health != null) {
    process.stderr.write(
      `The CiteMine service on port ${port} uses another data directory; selecting an available port.\n`,
    );
    port = 0;
  }

  // Fork daemon
  process.stderr.write("Starting CiteMine daemon...\n");
  const startErrorPath = join(resolveDataDir(), `daemon.start-error.${randomUUID()}`);
  const { spawn } = await import("node:child_process");
  // The detached process is the supervisor (Supervisor.ts), which starts the daemon and records how it
  // ended; it exits with the daemon's code, so the wait below still sees a daemon that could not start.
  const self = selfInvocation();
  // The daemon is shared, so its telemetry follows its own switch (About page, `citemine telemetry
  // disable`), not whichever client started it first: an MCP host's opt-out variables are not passed on.
  const inherited = { ...process.env };
  if (clientKind === "mcp") for (const name of TELEMETRY_OPT_OUT_VARIABLES) delete inherited[name];
  const child = spawn(self.command, self.args, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: {
      ...inherited,
      ...self.env,
      CITEMINE_ROLE: "supervisor",
      // Hand off the resolved data directory via an internal env var so the child uses the exact
      // same directory without tricking isDataDirLockedByEnv() into locking the UI.
      CITEMINE_RESOLVED_DATA_DIR: resolveDataDir(),
      CITEMINE_START_ERROR_PATH: startErrorPath,
      PORT: String(port),
      ...(trace === true ? { TRACE: "1" } : {}),
      ...(debug === true ? { LOG_LEVEL: "debug" } : {}),
    },
  });
  let exitCode: number | null | undefined;
  let spawnError: Error | undefined;
  child.once("error", (error) => {
    spawnError = error;
  });
  child.once("exit", (code) => {
    exitCode = code;
  });
  child.unref();

  // Poll health; a daemon that exits first is reported at once with the reason it left, so the limit only
  // bounds one that neither starts nor exits. A first start took 21 s and 28 s (11-22/23, Windows on Arm
  // translating x64 for the first time, Defender scanning the new native modules; later starts ~1 s).
  const deadline = Date.now() + DAEMON_START_TIMEOUT_MS;
  let exitGracePolls = 0;
  try {
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 300));
      if (spawnError != null) throw spawnError;
      const actualPort = readPortFile();
      const ready = actualPort != null ? await probeDaemon(actualPort) : null;
      if (ready != null && usesDataDirectory(ready)) {
        if (expected != null && planDaemonReuse(ready, expected) !== "reuse") {
          throw new StartupError(
            "SERVICE_INCOMPATIBLE",
            "The service for this data directory does not match the current CiteMine version. Close that service and try again.",
          );
        }
        process.stderr.write("Daemon ready.\n");
        return { port: actualPort ?? port, started: exitCode === undefined, frontend: ready.frontend };
      }
      if (exitCode !== undefined && existsSync(startErrorPath)) {
        const failure = startupErrorSchema.parse(JSON.parse(readFileSync(startErrorPath, "utf8")));
        // Another simultaneous client may be starting the owner; wait for its port file.
        if (failure.code === "DATA_DIRECTORY_IN_USE") continue;
        throw new StartupError(failure.code, failure.message, { cause: new Error(failure.details) });
      }
      if (exitCode !== undefined) {
        // Allow 2 polls in case a competing launcher won the lock and is writing daemon.port, then fail fast.
        exitGracePolls++;
        if (exitGracePolls >= 2) {
          throw new StartupError(
            "START_FAILED",
            `The CiteMine service exited unexpectedly (code ${exitCode ?? "unknown"}). Check the logs for details.`,
          );
        }
      }
    }

    if (existsSync(startErrorPath)) {
      const failure = startupErrorSchema.parse(JSON.parse(readFileSync(startErrorPath, "utf8")));
      throw new StartupError(failure.code, failure.message, { cause: new Error(failure.details) });
    }
    throw new StartupError(
      "START_TIMEOUT",
      "The CiteMine service did not start in time. Try again, or open the logs for details.",
    );
  } finally {
    rmSync(startErrorPath, { force: true });
  }
}

// ─── daemonFetch ───

/**
 * Typed fetch to daemon. Throws DaemonError on non-2xx.
 * Default method: GET if no body, POST if body provided.
 */
export async function daemonFetch<T = unknown>(
  path: string,
  opts?: { method?: string; body?: unknown; signal?: AbortSignal },
): Promise<T> {
  const url = getDaemonUrl();
  const method = opts?.method ?? (opts?.body != null ? "POST" : "GET");
  const headers: Record<string, string> = {
    ...getAuthHeaders(),
    ...(opts?.body != null ? { "Content-Type": "application/json" } : {}),
  };

  const res = await fetch(`${url}${path}`, {
    method,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    body: opts?.body != null ? JSON.stringify(opts.body) : undefined,
    signal: opts?.signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new DaemonError(res.status, text);
  }

  // 204 No Content — no body to parse
  if (res.status === 204) return undefined as T;

  return (await res.json()) as T;
}

/** Read one page of papers: one library's, or every paper's. */
export async function daemonListPapersPage(
  libraryId: string | undefined,
  offset: number,
  limit: number,
  signal?: AbortSignal,
): Promise<PaperListResponse> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (libraryId != null) params.set("libraryId", libraryId);
  const page = paperListResponseSchema.parse(await daemonFetch<unknown>(`/api/papers?${params}`, { signal }));
  if (page.offset !== offset) throw new Error("Paper list returned an unexpected offset");
  return page;
}

/** Read every page for consumers that promise a complete list (the CLI): one library's, or every paper's. */
export async function daemonListPapers(libraryId?: string, signal?: AbortSignal): Promise<PaperMetadata[]> {
  const papers: PaperMetadata[] = [];
  let offset = 0;
  while (true) {
    // Each page request reads the whole list server-side, so take the largest page.
    const page = await daemonListPapersPage(libraryId, offset, PAPER_LIST_MAX_LIMIT, signal);
    papers.push(...page.papers);
    offset += page.papers.length;
    if (offset >= page.total) return papers;
    if (page.papers.length === 0) throw new Error("Paper list ended before the reported total");
  }
}

// ─── SSE handling ───

export type SseHandlers = {
  [event: string]: ((data: unknown) => void) | undefined;
};

/**
 * Parse an SSE text stream. Handles chunk boundaries correctly.
 * Calls the matching handler for each complete event.
 */
export async function consumeSseStream(
  body: ReadableStream<Uint8Array>,
  handlers: SseHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const decoder = new TextDecoder();
  let buf = "";

  for await (const chunk of body) {
    if (signal?.aborted === true) break;
    buf += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, "\n");

    // Split on double newline — SSE event boundary
    const parts = buf.split("\n\n");
    // Last part is incomplete — keep in buffer
    buf = parts.pop() ?? "";

    for (const block of parts) {
      let event = "message";
      let data = "";
      let hasData = false;

      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) {
          event = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          hasData = true;
          data += (data.length > 0 ? "\n" : "") + line.slice(5).trim();
        }
      }

      // Skip comment-only blocks (e.g. `: ping` keepalive frames).
      if (!hasData && event === "message") continue;

      if (event === "done") {
        handlers["done"]?.(data ? tryParseJson(data) : {});
        return; // Stream complete
      }

      if (event === "error") {
        handlers["error"]?.(tryParseJson(data));
        continue;
      }

      handlers[event]?.(tryParseJson(data));
    }
  }
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * GET SSE stream from daemon.
 * For: reconnecting to running tasks (reindex --status, query stream, etc.).
 */
export async function daemonGetSSE(path: string, handlers: SseHandlers, signal?: AbortSignal): Promise<void> {
  const url = getDaemonUrl();
  const auth = getAuthHeaders();
  const res = await fetch(`${url}${path}`, {
    headers: Object.keys(auth).length > 0 ? auth : undefined,
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new DaemonError(res.status, text);
  }

  if (res.body == null) throw new Error("No response body for SSE stream");
  await consumeSseStream(res.body, handlers, signal);
}

/**
 * POST JSON to daemon, consume SSE response.
 * For: search, dr, zotero import/sync.
 */
export async function daemonSSE(
  path: string,
  body: unknown,
  handlers: SseHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const url = getDaemonUrl();
  const res = await fetch(`${url}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new DaemonError(res.status, text);
  }

  if (res.body == null) throw new Error("No response body for SSE stream");
  await consumeSseStream(res.body, handlers, signal);
}

/**
 * POST multipart FormData to daemon, consume SSE response.
 * For: papers upload.
 */
export async function daemonUploadSSE(
  path: string,
  formData: FormData,
  handlers: SseHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const url = getDaemonUrl();
  const auth = getAuthHeaders();
  const res = await fetch(`${url}${path}`, {
    method: "POST",
    headers: Object.keys(auth).length > 0 ? auth : undefined,
    body: formData,
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new DaemonError(res.status, text);
  }

  if (res.body == null) throw new Error("No response body for SSE stream");
  await consumeSseStream(res.body, handlers, signal);
}
