import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { log } from "@/Lib/Logger";
import {
  acceptBrowserPdf,
  acceptBrowserHtml,
  authenticateConnector,
  connectorStatus,
  failBrowserTask,
  heartbeat,
  MAX_PDF_BYTES,
  newPairingCode,
  nextBrowserTask,
  pairConnector,
  receiptSchema,
} from "@/Services/BrowserConnector/Bridge";
import { MAX_HTML_BYTES } from "@/Services/BrowserConnector/Html";
import {
  browserRequestSchema,
  cancelBrowserJob,
  getBrowserJob,
  startBrowserImport,
} from "@/Services/BrowserConnector/Imports";
import { listLibraries, getCurrentLibraryId } from "@/Services/Library";

export const browserConnectorRoute = new Hono();
browserConnectorRoute.use("*", async (c, next) => {
  const host = c.req.header("host") ?? "";
  const origin = c.req.header("origin");
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host))
    throw new HTTPException(403, { message: "Loopback host required" });
  const local = origin == null || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  const extension = authenticateConnector(c.req.header("authorization")?.replace(/^Bearer /, ""), origin);
  const path = new URL(c.req.url).pathname;
  if (path.endsWith("/pair")) {
    if (!origin?.match(/^chrome-extension:\/\/[a-p]{32}$/)) throw new HTTPException(403);
  } else if (["/next", "/heartbeat", "/upload", "/html", "/failure"].some((s) => path.endsWith(s))) {
    if (!extension) throw new HTTPException(403);
  } else if (path.endsWith("/pairing")) {
    if (!local) throw new HTTPException(403);
  } else if (!local && !extension) throw new HTTPException(403);
  await next();
});
browserConnectorRoute.get("/status", (c) => c.json(connectorStatus()));
browserConnectorRoute.post("/pairing", (c) => c.json(newPairingCode()));
browserConnectorRoute.post("/pair", async (c) => {
  const { code } = z.object({ code: z.string().max(100) }).parse(await c.req.json());
  try {
    return c.json(pairConnector(code, c.req.header("origin") ?? ""));
  } catch {
    throw new HTTPException(403, { message: "Pairing code incorrect or expired" });
  }
});
browserConnectorRoute.get("/next", async (c) => {
  // End each long-poll connection so a daemon restart cannot leave the browser
  // indefinitely talking to a draining old process on a persistent socket.
  c.header("Connection", "close");
  return c.json({ task: await nextBrowserTask(c.req.raw.signal) });
});
// Chromium may omit Origin on extension GET fetches. POST sends the bound Origin
// and preserves the same token + origin authentication used by pairing/uploads.
browserConnectorRoute.post("/next", async (c) => {
  c.header("Connection", "close");
  return c.json({ task: await nextBrowserTask(c.req.raw.signal) });
});
const leaseSchema = z.object({ id: z.string(), lease: z.string() });
browserConnectorRoute.post("/heartbeat", async (c) => {
  const { id, lease, phase } = leaseSchema
    .extend({
      phase: z
        .enum([
          "finding-article",
          "proxy-fallback",
          "opening-article",
          "waiting-authenticated-link",
          "fetching-pdf",
          "visible-window-fallback",
          "uploading-pdf",
          "checking-html",
        ])
        .optional(),
    })
    .parse(await c.req.json());
  if (phase != null) log.debug({ module: "BrowserConnector", taskId: id, phase }, "Browser acquisition phase");
  return c.json({ active: heartbeat(id, lease) });
});
browserConnectorRoute.post("/failure", async (c) => {
  const { id, lease, error } = leaseSchema.extend({ error: z.string().max(1000) }).parse(await c.req.json());
  failBrowserTask(id, lease, error);
  return c.json({ ok: true });
});
browserConnectorRoute.on("POST", ["/upload", "/html"], async (c) => {
  const { id, lease } = leaseSchema.parse({ id: c.req.query("id"), lease: c.req.query("lease") });
  const isHtml = c.req.path.endsWith("/html");
  const maxBytes = isHtml ? MAX_HTML_BYTES : MAX_PDF_BYTES;
  const tooLarge = isHtml ? "HTML exceeds 8 MB" : "PDF exceeds 100 MB";
  try {
    const receipt = receiptSchema.parse(JSON.parse(decodeURIComponent(c.req.header("x-citemine-receipt") ?? "")));
    if (Number(c.req.header("content-length")) > maxBytes) throw new Error(tooLarge);
    const reader = (c.req.raw.body as ReadableStream<Uint8Array> | null)?.getReader();
    if (!reader) throw new Error("Empty article payload");
    const parts: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error(tooLarge);
        }
        parts.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    if (isHtml) return c.json(await acceptBrowserHtml(id, lease, Buffer.concat(parts), receipt));
    await acceptBrowserPdf(id, lease, Buffer.concat(parts), receipt);
    return c.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failBrowserTask(id, lease, message);
    throw new HTTPException(400, { message });
  }
});
browserConnectorRoute.get("/libraries", (c) =>
  c.json({
    libraries: listLibraries().map((l) => ({ id: l.id, displayName: l.displayName })),
    currentLibrary: getCurrentLibraryId(),
  }),
);
browserConnectorRoute.post("/request", async (c) => {
  const parsed = browserRequestSchema.safeParse(await c.req.json());
  if (!parsed.success) throw new HTTPException(400, { message: parsed.error.message });
  return c.json(startBrowserImport(parsed.data), 202);
});
browserConnectorRoute.get("/jobs/:id", (c) => {
  const job = getBrowserJob(c.req.param("id"));
  if (!job) throw new HTTPException(404);
  return c.json(job);
});
browserConnectorRoute.post("/jobs/:id/cancel", (c) => {
  cancelBrowserJob(c.req.param("id"));
  return c.json({ ok: true });
});
