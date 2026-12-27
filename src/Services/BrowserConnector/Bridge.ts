import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { writeFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { DATA_DIR } from "@/DB/Client";
import { proxyConfigSchema, unproxyUrl } from "@/Lib/Acquisition/EzProxy";
import { validateDownloadUrl } from "@/Lib/Acquisition/UrlValidation";
import { resolveDoiUrl } from "@/Lib/Acquisition/DoiResolver";
import { log } from "@/Lib/Logger";
import { ConnectorOfflineError } from "@/Lib/Errors/ApiError";
import { PID, type Tracer } from "@/Lib/Pipeline/Tracer";
import { extractBrowserHtml, MAX_HTML_BYTES } from "./Html";
import type { ExtractedFullText } from "@/Providers/FullText/Types";

export const MAX_PDF_BYTES = 100 * 1024 * 1024;
export const targetSchema = z.object({
  articleUrl: z.string().url(),
  pdfUrl: z.string().url().optional(),
  doi: z.string().max(300).optional(),
  title: z.string().max(2000).optional(),
  tabId: z.number().int().optional(),
});
export type BrowserTarget = z.infer<typeof targetSchema>;

const legacyCredentialsSchema = z.object({ token: z.string().min(1), origin: z.string().min(1) });
const connectorEntrySchema = z.object({
  id: z.string().min(1),
  token: z.string().min(1),
  origin: z.string().min(1),
  pairedAt: z.number().nonnegative(),
});
type ConnectorEntry = z.infer<typeof connectorEntrySchema>;
const connectorStoreSchema = z.union([
  z.object({ connectors: z.array(connectorEntrySchema) }),
  legacyCredentialsSchema.transform((legacy) => ({
    connectors: [{ id: "legacy", token: legacy.token, origin: legacy.origin, pairedAt: 0 }],
  })),
]);

export const receiptSchema = z.object({
  finalUrl: z.string().url(),
  articleUrl: z.string().url(),
  doi: z.string().max(300).optional(),
  title: z.string().max(2000).optional(),
  elapsedMs: z.number().nonnegative(),
  /** The extension's configured EZproxy host[:port], used to decode self-hosted proxy hostnames. */
  proxyHost: z
    .string()
    .max(260)
    .regex(/^[a-z0-9.-]+(?::\d{1,5})?$/u)
    .optional(),
  /** Structured institutional proxy configuration (EZproxy, Wengine WebVPN, or Subdomain). */
  proxyConfig: proxyConfigSchema.optional(),
});
export type BrowserReceipt = z.infer<typeof receiptSchema>;
/** A receipt as the backend keeps it: `articleUrl` is the publisher's URL, not the proxy the browser went through. */
export type BrowserAcquisition = BrowserReceipt & { fullText?: ExtractedFullText };

const credentialsPath = join(DATA_DIR, "browser-connector.json");
const connectors: ConnectorEntry[] = existsSync(credentialsPath)
  ? connectorStoreSchema.parse(JSON.parse(readFileSync(credentialsPath, "utf8"))).connectors
  : [];
let pairing: { code: string; expires: number } | null = null;
const lastSeenByConnector = new Map<string, number>();
const connectionWaiters = new Set<() => void>();

const CONNECTOR_ONLINE_WINDOW_MS = 45_000;

/**
 * A task waits this long for the extension to pick it up; its run time starts from the pick-up. Wide
 * enough for several tasks of the same host to run ahead of it, one at a time.
 */
const QUEUE_TIMEOUT_MS = 180_000;
/**
 * How many tasks one extension instance works on at once. A task counts toward MAX_ACTIVE until it
 * stalls: its phase has not changed for STALL_MS, or it waits on a person. A stalled task makes room
 * for the next one (as the download stall detector does), up to MAX_RUNNING per connector. One
 * publisher host never gets more than one task at a time across all connectors, stalled or not, so
 * a hung page is not retried against the same site.
 */
const MAX_ACTIVE = 3;
const MAX_RUNNING = 6;
const STALL_MS = 15_000;
const WAITING_ON_PERSON = new Set(["waiting-authenticated-link", "visible-window-fallback"]);
type TaskOutcome = "ok-pdf" | "ok-html" | "failed" | "timeout-queued" | "timeout-running" | "cancelled";
type Task = {
  id: string;
  target: BrowserTarget;
  savePath: string;
  /** Until the first pick-up this is the queue limit; after it, the end of the run. */
  deadline: number;
  lease: string | null;
  leasedByConnectorId: string | null;
  /** Popup saves carry a browser-local tabId and must only be picked up by the originating connector. */
  preferredConnectorId: string | undefined;
  leaseUntil: number;
  writing: boolean;
  acceptHtml: boolean;
  finish: (error?: Error, receipt?: BrowserAcquisition) => void;
  runTimeoutMs: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  queuedAt: number;
  leasedAt: number | null;
  leases: number;
  endReason: "timeout-queued" | "timeout-running" | "cancelled" | undefined;
  ended: boolean;
  host: string;
  paperId: string | undefined;
  phase: string | null;
  phaseAt: number;
  stalledAt: number | null;
  /** Why the last pick-up skipped this task: its host is busy, or the extension is at capacity. */
  blockedBy: "host" | "capacity" | null;
  visibleWindow: boolean;
  tracer: Tracer | undefined;
  tid: number;
};
const tasks = new Map<string, Task>();

function isConnectorOnline(connectorId: string, now: number): boolean {
  const seen = lastSeenByConnector.get(connectorId);
  return seen != null && now - seen < CONNECTOR_ONLINE_WINDOW_MS;
}

function saveConnectors(): void {
  writeFileSync(credentialsPath, JSON.stringify({ connectors }), { mode: 0o600 });
}

function taskFields(task: Task) {
  return {
    module: "BrowserConnector",
    taskId: task.id,
    paperId: task.paperId,
    doi: task.target.doi,
    host: task.host,
  };
}

function mark(task: Task, name: string, attrs: Record<string, unknown> = {}) {
  task.tracer?.event(name, {
    pid: PID.CONNECTOR,
    tid: task.tid,
    attrs: { taskId: task.id, host: task.host, ...attrs },
  });
}

function recordTaskEnd(task: Task, error: Error | undefined, receipt: BrowserAcquisition | undefined) {
  const now = Date.now();
  const outcome: TaskOutcome =
    receipt != null ? (receipt.fullText ? "ok-html" : "ok-pdf") : (task.endReason ?? "failed");
  const queueMs = (task.leasedAt ?? now) - task.queuedAt;
  const runMs = task.leasedAt == null ? 0 : now - task.leasedAt;
  const summary = {
    queueMs,
    runMs,
    leases: task.leases,
    lastPhase: task.phase,
    stalled: task.stalledAt != null,
    blockedBy: task.blockedBy,
    visibleWindow: task.visibleWindow,
    outcome,
  };
  const message = `Browser task ${outcome}${error != null ? `: ${error.message.slice(0, 500)}` : ""}`;
  if (outcome.startsWith("ok") || outcome === "cancelled") log.info({ ...taskFields(task), ...summary }, message);
  else log.warn({ ...taskFields(task), ...summary }, message);
  if (task.tracer == null) return;
  const attrs = { taskId: task.id, host: task.host, paperId: task.paperId, ...summary };
  const options = { kind: "tool", pid: PID.CONNECTOR, tid: task.tid, attrs } as const;
  task.tracer.addCompletedSpan("connector:queued", task.queuedAt, queueMs, options);
  if (task.leasedAt != null) {
    const running = task.tracer.addCompletedSpan("connector:running", task.leasedAt, runMs, options);
    if (!outcome.startsWith("ok")) running.setStatus(outcome === "cancelled" ? "degraded" : "error");
  }
  mark(task, "connector:done", summary);
}

const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;

/** Stable ID for an unpaired extension talking to a local daemon (no CITEMINE_AUTH_TOKEN). */
export function localConnectorId(origin: string | undefined): string | null {
  return origin != null && EXTENSION_ORIGIN.test(origin) ? `local:${origin}` : null;
}

export function connectorStatus(connectorId?: string, opts?: { authRequired?: boolean }) {
  const now = Date.now();
  const pairedCount = connectors.length;
  const onlineIds = new Set<string>();
  for (const entry of connectors) {
    if (isConnectorOnline(entry.id, now)) onlineIds.add(entry.id);
  }
  for (const id of lastSeenByConnector.keys()) {
    if (id.startsWith("local:") && isConnectorOnline(id, now)) onlineIds.add(id);
  }
  const connectedCount = onlineIds.size;
  const authRequired = opts?.authRequired ?? false;
  if (connectorId != null) {
    const isLocal = connectorId.startsWith("local:");
    return {
      paired: isLocal || connectors.some((entry) => entry.id === connectorId),
      connected: isConnectorOnline(connectorId, now),
      pending: tasks.size,
      pairedCount,
      connectedCount,
      authRequired,
    };
  }
  return {
    paired: pairedCount > 0 || connectedCount > 0,
    connected: connectedCount > 0,
    pending: tasks.size,
    pairedCount,
    connectedCount,
    authRequired,
  };
}

export function newPairingCode() {
  pairing = { code: randomBytes(6).toString("hex"), expires: Date.now() + 300_000 };
  return { code: pairing.code, expiresAt: pairing.expires };
}

/** Drop a pairing and end the tasks it holds or was picked for: no other connector can finish them. */
function removeConnector(connectorId: string, reason: string) {
  const index = connectors.findIndex((entry) => entry.id === connectorId);
  if (index >= 0) connectors.splice(index, 1);
  lastSeenByConnector.delete(connectorId);
  for (const task of tasks.values()) {
    if (task.leasedByConnectorId === connectorId || task.preferredConnectorId === connectorId) {
      task.finish(new Error(reason));
    }
  }
}

/**
 * `replacing`: the pairing the extension authenticated with when it asked to pair again. The new
 * pairing takes its place, so one browser keeps one token and pairing again revokes the old one.
 */
export function pairConnector(code: string, origin: string, replacing: string | null = null) {
  if (!/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) throw new Error("Use the CiteMine extension to pair");
  if (!pairing || Date.now() > pairing.expires || code !== pairing.code)
    throw new Error("Pairing code expired or incorrect");
  if (replacing != null) removeConnector(replacing, "Browser connector was paired again");
  const now = Date.now();
  const entry: ConnectorEntry = {
    id: randomUUID(),
    token: randomBytes(32).toString("hex"),
    origin,
    pairedAt: now,
  };
  connectors.push(entry);
  saveConnectors();
  pairing = null;
  lastSeenByConnector.set(entry.id, now);
  return { token: entry.token, connectorId: entry.id };
}

/** Revoke every pairing (a lost device, or a reset); each browser pairs again with a new code. */
export function clearConnectorPairings() {
  const removed = connectors.length;
  for (const entry of [...connectors]) removeConnector(entry.id, "Browser connector pairings were cleared");
  saveConnectors();
  return { removed };
}

/** Authenticate an extension request and return its connector ID, or null if invalid. */
export function authenticateConnector(token: string | undefined, origin: string | undefined): string | null {
  if (token == null || token === "" || origin == null) return null;
  const actual = Buffer.from(token);
  for (const entry of connectors) {
    if (origin !== entry.origin) continue;
    const expected = Buffer.from(entry.token);
    if (actual.length === expected.length && timingSafeEqual(actual, expected)) return entry.id;
  }
  return null;
}

export function heartbeat(connectorId: string, id?: string, lease?: string, phase?: string): boolean {
  lastSeenByConnector.set(connectorId, Date.now());
  if (id == null || id === "") return true;
  const task = tasks.get(id);
  if (!task || task.lease !== lease || task.deadline <= Date.now()) return false;
  task.leaseUntil = Date.now() + 30_000;
  if (phase != null && phase !== task.phase) {
    task.phase = phase;
    task.phaseAt = Date.now();
    if (phase === "visible-window-fallback") task.visibleWindow = true;
    log.debug({ ...taskFields(task), phase }, "Browser acquisition phase");
    mark(task, "connector:phase", { phase });
  }
  return true;
}

/** The extension picked the task up: the queue limit ends and the run's own clock starts. */
function startRun(task: Task, load: { active: number; running: number }) {
  const now = Date.now();
  task.leasedAt = now;
  task.deadline = now + task.runTimeoutMs;
  clearTimeout(task.timer);
  task.timer = setTimeout(() => {
    task.endReason = "timeout-running";
    task.finish(new Error("Browser download timed out; check the publisher or institutional login"));
  }, task.runTimeoutMs);
  const picked = { queueMs: now - task.queuedAt, blockedBy: task.blockedBy, ...load };
  log.debug({ ...taskFields(task), ...picked }, "Browser task leased");
  mark(task, "connector:leased", picked);
}

function isRunning(task: Task, now: number) {
  return task.lease != null && task.leaseUntil >= now;
}

function isStalled(task: Task, now: number) {
  return (task.phase != null && WAITING_ON_PERSON.has(task.phase)) || now - task.phaseAt >= STALL_MS;
}

/** The next queued task the limits allow for this connector, or null when none may start yet. */
function takeTask(connectorId: string) {
  const now = Date.now();
  const running = [...tasks.values()].filter((task) => isRunning(task, now));
  const runningHere = running.filter((task) => task.leasedByConnectorId === connectorId);
  let active = 0;
  for (const task of runningHere) {
    if (!isStalled(task, now)) active++;
    else if (task.stalledAt == null) {
      task.stalledAt = now;
      log.info({ ...taskFields(task), phase: task.phase, runMs: now - (task.leasedAt ?? now) }, "Browser task stalled");
      mark(task, "connector:stalled", { phase: task.phase });
    }
  }
  const full = runningHere.length >= MAX_RUNNING || active >= MAX_ACTIVE;
  const busyHosts = new Set(running.map((task) => task.host));
  for (const task of tasks.values()) {
    if (task.writing || isRunning(task, now)) continue;
    if (task.preferredConnectorId != null && task.preferredConnectorId !== connectorId) continue;
    if (full || busyHosts.has(task.host)) {
      task.blockedBy = full ? "capacity" : "host";
      continue;
    }
    task.lease = randomUUID();
    task.leasedByConnectorId = connectorId;
    task.leaseUntil = now + 30_000;
    task.leases++;
    task.phase = null;
    task.phaseAt = now;
    if (task.leasedAt == null) startRun(task, { active, running: runningHere.length });
    return { id: task.id, lease: task.lease, deadline: task.deadline, acceptHtml: task.acceptHtml, ...task.target };
  }
  return null;
}

/** Long-poll for the next task; gated tasks are looked at again every second until one may start. */
export async function nextBrowserTask(connectorId: string, signal?: AbortSignal) {
  heartbeat(connectorId);
  const until = Date.now() + 15_000;
  let task = takeTask(connectorId);
  while (!task && signal?.aborted !== true && Date.now() < until) {
    const aborted = await new Promise<boolean>((resolve) => {
      const done = (didAbort: boolean) => {
        clearTimeout(timer);
        connectionWaiters.delete(onWake);
        signal?.removeEventListener("abort", onAbort);
        resolve(didAbort);
      };
      const onWake = () => done(false);
      const onAbort = () => done(true);
      const timer = setTimeout(onWake, Math.min(1000, until - Date.now()));
      connectionWaiters.add(onWake);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    if (aborted) return null;
    task = takeTask(connectorId);
  }
  return task;
}

/**
 * The extension only accepts HTTPS article URLs. A DOI can still resolve to an `http://` address
 * (doi.org redirects to http://doi.wiley.com/… and http://www.bioone.org/… for some journals), and
 * the publishers answer on HTTPS, so the scheme is upgraded here instead of failing in the browser.
 */
function httpsTarget(target: BrowserTarget): BrowserTarget {
  const upgrade = (value: string) => value.replace(/^http:\/\//iu, "https://");
  return {
    ...target,
    articleUrl: upgrade(target.articleUrl),
    ...(target.pdfUrl != null ? { pdfUrl: upgrade(target.pdfUrl) } : {}),
  };
}

export async function downloadUsingBrowser(
  target: BrowserTarget,
  savePath: string,
  timeoutMs = 120_000,
  signal?: AbortSignal,
  acceptHtml = false,
  context: { paperId?: string; tracer?: Tracer; preferredConnectorId?: string } = {},
): Promise<BrowserAcquisition> {
  target = httpsTarget(targetSchema.parse(target));
  validateDownloadUrl(target.articleUrl);
  if (target.pdfUrl != null) validateDownloadUrl(target.pdfUrl);
  const status = connectorStatus(context.preferredConnectorId);
  if (!status.connected) {
    return Promise.reject(
      new ConnectorOfflineError(
        "Browser connector is offline; open your browser and pair the extension",
        "browser_connector",
      ),
    );
  }
  if (tasks.size >= 64) return Promise.reject(new Error("Browser download queue is full"));
  signal?.throwIfAborted();
  // Resolve DOI redirects server-side first. Browser fetch may reject a publisher
  // redirect before exposing its URL, preventing institutional proxy routing.
  if (target.pdfUrl == null && /^(dx\.)?doi\.org$/.test(new URL(target.articleUrl).hostname)) {
    const publisherUrl = await resolveDoiUrl(target.articleUrl, signal);
    signal?.throwIfAborted();
    if (publisherUrl != null) {
      target = httpsTarget({ ...target, articleUrl: publisherUrl });
      validateDownloadUrl(target.articleUrl);
    }
  }
  return new Promise<BrowserAcquisition>((resolve, reject) => {
    const id = randomUUID();
    const now = Date.now();
    const host = new URL(target.articleUrl).hostname;
    const { paperId, tracer, preferredConnectorId } = context;
    const abort = () => {
      task.endReason = "cancelled";
      task.finish(new DOMException("Browser download cancelled", "AbortError"));
    };
    const task: Task = {
      id,
      target,
      savePath,
      deadline: now + QUEUE_TIMEOUT_MS,
      lease: null,
      leasedByConnectorId: null,
      preferredConnectorId,
      leaseUntil: 0,
      writing: false,
      acceptHtml,
      finish: (error, receipt) => {
        if (task.ended) return;
        task.ended = true;
        clearTimeout(task.timer);
        signal?.removeEventListener("abort", abort);
        tasks.delete(id);
        recordTaskEnd(task, error, receipt);
        if (error) reject(error);
        else if (receipt) resolve(receipt);
        else reject(new Error("No article receipt"));
      },
      runTimeoutMs: timeoutMs,
      timer: undefined,
      queuedAt: now,
      leasedAt: null,
      leases: 0,
      endReason: undefined,
      ended: false,
      host,
      paperId,
      phase: null,
      phaseAt: now,
      stalledAt: null,
      blockedBy: null,
      visibleWindow: false,
      tracer,
      tid: tracer?.allocateTid(PID.CONNECTOR, `${host} ${paperId ?? target.doi ?? ""}`.trim()) ?? 0,
    };
    task.timer = setTimeout(() => {
      task.endReason = "timeout-queued";
      task.finish(
        new Error(`Browser connector is busy: the task was not picked up within ${QUEUE_TIMEOUT_MS / 1000} s`),
      );
    }, QUEUE_TIMEOUT_MS);
    tasks.set(id, task);
    log.debug({ ...taskFields(task), pending: tasks.size }, "Browser task queued");
    mark(task, "connector:queued", { pending: tasks.size });
    signal?.addEventListener("abort", abort, { once: true });
    for (const wake of connectionWaiters) wake();
  });
}

export function browserTaskActive(id: string, lease: string) {
  const task = tasks.get(id);
  return !!task && task.lease === lease && task.deadline > Date.now() && !task.writing;
}

export function failBrowserTask(id: string, lease: string, message: string) {
  const task = tasks.get(id);
  if (task?.lease === lease) task.finish(new Error(message.slice(0, 500)));
}

export async function acceptBrowserHtml(id: string, lease: string, bytes: Uint8Array, receipt: BrowserReceipt) {
  const task = tasks.get(id);
  if (!task || !browserTaskActive(id, lease)) throw new Error("Article task expired or already completed");
  if (!task.acceptHtml) return { accepted: false, reason: "pdf_required" };
  if (bytes.byteLength > MAX_HTML_BYTES) return { accepted: false, reason: "html_too_large" };
  validateDownloadUrl(receipt.articleUrl);
  validateDownloadUrl(receipt.finalUrl);
  // The work keeps the article's own URL (its landing page, an HTML work's source), not the proxy's
  const proxy = receipt.proxyConfig ?? receipt.proxyHost;
  const articleUrl = unproxyUrl(receipt.articleUrl, proxy).href;
  task.writing = true;
  try {
    const fullText = await extractBrowserHtml(Buffer.from(bytes).toString("utf8"), articleUrl, task.target, proxy);
    if (!tasks.has(id) || task.deadline <= Date.now() || task.lease !== lease)
      throw new Error("Article task expired during HTML parsing");
    if (!fullText) return { accepted: false, reason: "no_qualifying_body" };
    task.finish(undefined, { ...receipt, articleUrl, doi: task.target.doi ?? receipt.doi, fullText });
    return { accepted: true };
  } finally {
    task.writing = false;
  }
}

export async function acceptBrowserPdf(id: string, lease: string, bytes: Uint8Array, receipt: BrowserReceipt) {
  const task = tasks.get(id);
  if (!task || !browserTaskActive(id, lease)) throw new Error("Download task expired or already completed");
  if (
    bytes.byteLength < 5 ||
    bytes.byteLength > MAX_PDF_BYTES ||
    Buffer.from(bytes.subarray(0, 5)).toString("ascii") !== "%PDF-"
  )
    throw new Error("Response is not a valid PDF payload");
  validateDownloadUrl(receipt.finalUrl);
  validateDownloadUrl(receipt.articleUrl);
  if (task.target.doi != null && receipt.doi != null && task.target.doi.toLowerCase() !== receipt.doi.toLowerCase())
    throw new Error("Article DOI differs from requested DOI");
  task.writing = true;
  const temporary = task.savePath + "." + id + ".part";
  try {
    await writeFile(temporary, bytes, { mode: 0o600 });
    if (!tasks.has(id) || task.deadline <= Date.now()) throw new Error("Download task expired before saving");
    await rename(temporary, task.savePath);
    task.finish(undefined, {
      ...receipt,
      articleUrl: unproxyUrl(receipt.articleUrl, receipt.proxyConfig ?? receipt.proxyHost).href,
    });
  } catch (error) {
    await unlink(temporary).catch(() => {});
    task.finish(error instanceof Error ? error : new Error(String(error)));
    throw error;
  }
}
