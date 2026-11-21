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
import { daemonHealthSchema, legacyHealthSchema, startupErrorSchema, type DaemonHealth } from "@/Types/Daemon";
import { StartupError } from "@/Lib/Errors/StartupError";
import { formatIdentity, planDaemonReuse, type DaemonIdentity } from "@/Lib/Server/Version";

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

export function getDaemonUrl(): string {
  return `http://127.0.0.1:${resolvePort()}`;
}

/**
 * Where a daemon that fails to start writes why. ensureDaemon starts it with its output ignored,
 * so this file is how a CLI, MCP or desktop start learns the reason (e.g. settings that no longer parse).
 */
export function daemonStartErrorPath(): string {
  return process.env["CITEMINE_START_ERROR_PATH"] ?? join(resolveDataDir(), "daemon.start-error");
}

// ─── ensureDaemon ───

async function readDaemonHealth(url: string): Promise<DaemonHealth | null> {
  let res: Response;
  try {
    res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
  } catch {
    return null; // No listener or a timed-out listener: try starting the daemon.
  }
  const stopHint = `stop it with \`citemine stop\`, \`curl -X POST ${url}/shutdown\` or by ending its process, then retry`;
  const message = `Port at ${url} is occupied by a service without CiteMine daemon identity — another program, or a CiteMine daemon from before 2026-10-27. Stop that program or choose another port (CITEMINE_PORT); for an old CiteMine, ${stopHint}.`;
  if (!res.ok) throw new StartupError("PORT_IN_USE", message);
  let body: unknown;
  try {
    body = await res.json();
  } catch (cause) {
    throw new StartupError("PORT_IN_USE", message, { cause });
  }
  const parsed = daemonHealthSchema.safeParse(body);
  if (parsed.success) return parsed.data;
  if (legacyHealthSchema.safeParse(body).success) {
    throw new StartupError(
      "SERVICE_INCOMPATIBLE",
      `Port at ${url} answers like a CiteMine daemon from before 2026-10-27, which cannot report its version or data directory. To replace it, ${stopHint}.`,
    );
  }
  throw new StartupError("PORT_IN_USE", message);
}

async function probeDaemon(port: number, recorded = false): Promise<DaemonHealth | null> {
  try {
    return await readDaemonHealth(`http://127.0.0.1:${port}`);
  } catch (cause) {
    if (recorded && cause instanceof StartupError && cause.code === "SERVICE_INCOMPATIBLE") {
      throw new StartupError(
        "SERVICE_INCOMPATIBLE",
        "An older CiteMine service is still running for this data directory. Close that service and reopen CiteMine to use the current version.",
        { cause },
      );
    }
    if (cause instanceof StartupError && ["PORT_IN_USE", "SERVICE_INCOMPATIBLE"].includes(cause.code)) {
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
  const recordedPort = readPortFile();
  let port = recordedPort ?? opts?.port ?? resolvePort();
  const url = `http://127.0.0.1:${port}`;
  const expected = opts?.expected;

  // Health check — already running?
  const health = await probeDaemon(port, recordedPort != null);
  if (recordedPort != null && health == null) {
    // A previous process may be shutting down, starting, or no longer identifiable.
    // The ownership lock below prevents a second daemon from touching its databases.
    process.stderr.write("Checking the service recorded for this data directory.\n");
  }
  if (health != null && usesDataDirectory(health)) {
    const plan = expected == null ? "reuse" : planDaemonReuse(health, expected);
    if (expected == null || plan === "reuse") return { port, started: false, frontend: health.frontend === true };
    const mismatch = `CiteMine at ${url} runs ${formatIdentity(health)}; this client needs ${formatIdentity(expected)}.`;
    if (plan === "refuse") {
      throw new StartupError(
        "SERVICE_INCOMPATIBLE",
        "This data directory is in use by a different version of CiteMine. Close that service and reopen CiteMine.",
        { cause: new Error(mismatch) },
      );
    }
    const stopped = await fetch(`${url}/shutdown/idle`, { method: "POST", signal: AbortSignal.timeout(5000) });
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
  // Single-entry dispatch: re-enter citemine.js (packaged) / Entry.ts (dev) with
  // CITEMINE_ROLE=daemon, which routes to the daemon branch. Already the
  // SEA-friendly shape — for a future single exe, process.execPath IS the entry.
  const spawnArgs =
    typeof __CITEMINE_SEA__ !== "undefined" && __CITEMINE_SEA__
      ? [] // SEA: process.execPath IS the citemine exe — re-run it (role via env)
      : typeof __CITEMINE_PACKAGED__ !== "undefined" && __CITEMINE_PACKAGED__
        ? [join(import.meta.dirname, "citemine.js")]
        : ["--import", import.meta.resolve("tsx/esm"), join(import.meta.dirname, "..", "..", "Entry.ts")];
  const child = spawn(process.execPath, spawnArgs, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: {
      ...process.env,
      CITEMINE_ROLE: "daemon",
      CITEMINE_DATA_DIR: resolveDataDir(),
      CITEMINE_START_ERROR_PATH: startErrorPath,
      PORT: String(port),
      ...(typeof __CITEMINE_PACKAGED__ === "undefined" || !__CITEMINE_PACKAGED__
        ? { TSX_TSCONFIG_PATH: join(import.meta.dirname, "..", "..", "..", "tsconfig.json") }
        : {}),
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

  // Poll health (max 10s); a daemon that exits first is reported with the reason it left.
  const deadline = Date.now() + 10_000;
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
      rmSync(startErrorPath, { force: true });
      process.stderr.write("Daemon ready.\n");
      return { port: actualPort ?? port, started: exitCode === undefined, frontend: ready.frontend === true };
    }
    if (exitCode !== undefined && existsSync(startErrorPath)) {
      const failure = startupErrorSchema.parse(JSON.parse(readFileSync(startErrorPath, "utf8")));
      // Another simultaneous client may be starting the owner; wait for its port file.
      if (failure.code === "DATA_DIRECTORY_IN_USE") continue;
      rmSync(startErrorPath, { force: true });
      throw new StartupError(failure.code, failure.message, { cause: new Error(failure.details) });
    }
  }

  if (existsSync(startErrorPath)) {
    const failure = startupErrorSchema.parse(JSON.parse(readFileSync(startErrorPath, "utf8")));
    rmSync(startErrorPath, { force: true });
    throw new StartupError(failure.code, failure.message, { cause: new Error(failure.details) });
  }
  throw new StartupError(
    "START_TIMEOUT",
    "The CiteMine service did not start in time. Try again, or open the logs for details.",
  );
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

  const res = await fetch(`${url}${path}`, {
    method,
    headers: opts?.body != null ? { "Content-Type": "application/json" } : undefined,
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

      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) {
          event = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          data += (data.length > 0 ? "\n" : "") + line.slice(5).trim();
        }
      }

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
  const res = await fetch(`${url}${path}`, { signal });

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
    headers: { "Content-Type": "application/json" },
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
  const res = await fetch(`${url}${path}`, {
    method: "POST",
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
