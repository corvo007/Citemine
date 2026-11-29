import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { z } from "zod";
import { log } from "@/Lib/Logger";
import { resolveDataDir } from "@/Lib/Paths";
import { isTelemetryDebug, telemetryKeys } from "@/Lib/Telemetry/Config";
import { redactor, scrubJson, type Json } from "@/Lib/Telemetry/Scrub";
import { releaseName } from "@/Lib/Telemetry/Telemetry";
import type { RunKind } from "@/Types/Telemetry";

/**
 * Files for the run collector (collector/, a Cloudflare Worker that writes to R2), gzipped JSON:
 *
 * - a run file for each finished search, Deep Research run and follow-up, while telemetry is on: the
 *   question, plan, papers found with their scores, timings and the pipeline trace, without the answer,
 *   the report or passage text;
 * - a feedback file when the user rates a result, telemetry on or off: the rating and the whole run,
 *   answer, report and evidence passages included, linked to the run file by the run's ID.
 *
 * The open-source client holds no storage credential: the collector checks the file and the install ID
 * and writes it. Credentials are taken out first. Files wait in `<dataDir>/telemetry-outbox/` until the
 * collector took them, so a file queued offline or just before a quit is sent at the next start.
 */

const OUTBOX = "telemetry-outbox";
/** The collector's own limit on one file (compressed). */
const MAX_FILE_BYTES = 8 * 1024 * 1024;
/** What the outbox may hold while the collector is unreachable; the oldest files go first. */
const MAX_OUTBOX_BYTES = 200 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 60_000;
const RETRY_INTERVAL_MS = 10 * 60_000;

/** Beside each queued file: the key it is stored under and the installation it is filed for. */
const sidecarSchema = z.object({ key: z.string(), installId: z.string(), kind: z.string() });

function outboxDir(): string {
  return join(resolveDataDir(), OUTBOX);
}

let sending: Promise<void> | null = null;
/** A file was queued during the running send. */
let again = false;
let timer: NodeJS.Timeout | null = null;

export interface RunFile {
  kind: RunKind;
  /** The query, follow-up or feedback ID; with the install ID it names the file in the bucket. */
  id: string;
  /** The search mode, "follow_up" or "feedback": a folder in the bucket. */
  mode: string;
  installId: string;
  body: Json;
}

/** Whether this build sends files anywhere (a collector address, or debug printing). */
export function hasRunCollector(): boolean {
  return telemetryKeys().runCollectorUrl.length > 0 || isTelemetryDebug();
}

/** Queue a file and send what is queued; never awaited by the run, never throws. Returns its key. */
export function queueRunFile(file: RunFile): string | null {
  if (!hasRunCollector()) return null;
  try {
    const key = `${file.mode}/${new Date().toISOString().slice(0, 10)}/${file.installId}/${file.id}.json.gz`;
    const body = scrubJson(
      {
        schema: 1,
        release: releaseName(),
        installId: file.installId,
        kind: file.kind,
        id: file.id,
        key,
        run: file.body,
      },
      redactor(),
    );
    const gz = gzipSync(Buffer.from(JSON.stringify(body), "utf8"));
    if (isTelemetryDebug()) {
      process.stderr.write(`[telemetry] run file ${key} (${gz.byteLength} bytes gzipped)\n`);
      return key;
    }
    if (gz.byteLength > MAX_FILE_BYTES) {
      log.warn({ module: "Telemetry", key, bytes: gz.byteLength }, "Run file over the collector's limit; not sent");
      return null;
    }
    const dir = outboxDir();
    mkdirSync(dir, { recursive: true });
    const name = `${Date.now()}-${file.id.replace(/[^A-Za-z0-9_-]/g, "_")}.json.gz`;
    // The file name keeps the order of arrival; the sidecar holds what the collector's headers carry.
    writeFileSync(join(dir, `${name}.tmp`), gz);
    writeFileSync(join(dir, `${name}.meta`), JSON.stringify({ key, installId: file.installId, kind: file.kind }));
    renameSync(join(dir, `${name}.tmp`), join(dir, name));
    trimOutbox(dir);
    void flushRunFiles();
    return key;
  } catch (err) {
    log.warn({ module: "Telemetry", err, id: file.id }, "Run file not queued");
    return null;
  }
}

function removeQueued(path: string): void {
  rmSync(path, { force: true });
  rmSync(`${path}.meta`, { force: true });
}

function trimOutbox(dir: string): void {
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".json.gz"))
    .sort();
  let total = files.reduce((sum, name) => sum + statSync(join(dir, name)).size, 0);
  for (const name of files) {
    if (total <= MAX_OUTBOX_BYTES) break;
    total -= statSync(join(dir, name)).size;
    removeQueued(join(dir, name));
    log.warn({ module: "Telemetry", file: name }, "Run file outbox full; oldest file dropped");
  }
}

/**
 * Send every queued file, one at a time; a failure leaves the rest for the next try. A file queued while
 * a send is running is picked up by one more pass right after it, not by the next timer.
 */
export function flushRunFiles(): Promise<void> {
  if (sending != null) {
    again = true;
    return sending;
  }
  sending = (async () => {
    do {
      again = false;
      await sendAll();
    } while (again);
  })().finally(() => {
    sending = null;
  });
  return sending;
}

async function sendAll(): Promise<void> {
  const { runCollectorUrl } = telemetryKeys();
  if (runCollectorUrl.length === 0) return;
  const dir = outboxDir();
  let names: string[];
  try {
    names = readdirSync(dir)
      .filter((name) => name.endsWith(".json.gz"))
      .sort();
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "ENOENT") return;
    throw err;
  }
  for (const name of names) {
    const path = join(dir, name);
    const meta = sidecarSchema.safeParse(JSON.parse(readFileSync(`${path}.meta`, "utf8")));
    if (!meta.success) {
      log.warn({ module: "Telemetry", file: name }, "Queued run file without a readable sidecar; dropped");
      removeQueued(path);
      continue;
    }
    const { key, installId } = meta.data;
    try {
      const response = await fetch(new URL("/runs", runCollectorUrl), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Encoding": "gzip",
          "X-CiteMine-Install": installId,
          "X-CiteMine-Key": key,
          "X-CiteMine-Release": releaseName(),
        },
        body: readFileSync(path),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      // 4xx other than a rate limit is final (the collector refused this file); retrying would not change it.
      if (response.ok || (response.status >= 400 && response.status < 500 && response.status !== 429)) {
        if (!response.ok)
          log.warn({ module: "Telemetry", key, status: response.status }, "Run collector refused a file");
        removeQueued(path);
        continue;
      }
      throw new Error(`HTTP ${response.status}`);
    } catch (err) {
      log.debug({ module: "Telemetry", key, err }, "Run file not delivered; kept for the next try");
      return;
    }
  }
}

/**
 * Send what is queued now and retry every few minutes. Started at boot whatever the telemetry switch
 * says: a feedback file is the user's own choice to send, so it goes even with telemetry off.
 */
export function startRunUploads(): void {
  if (timer != null) return;
  void flushRunFiles();
  timer = setInterval(() => void flushRunFiles(), RETRY_INTERVAL_MS);
  timer.unref();
}

export function stopRunUploads(): void {
  if (timer != null) clearInterval(timer);
  timer = null;
}

/** Telemetry was turned off: the queued run files go unsent; feedback files the user submitted stay. */
export function dropQueuedRunFiles(): void {
  const dir = outboxDir();
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".json.gz"));
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "ENOENT") return;
    throw err;
  }
  for (const name of names) {
    const path = join(dir, name);
    const meta = sidecarSchema.safeParse(JSON.parse(readFileSync(`${path}.meta`, "utf8")));
    if (!meta.success || meta.data.kind !== "feedback") removeQueued(path);
  }
}
