import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import type { PipelineItem, PipelineConfig, PipelineResult } from "../src/Services/Ingestion/IngestionPipeline";
import vm from "node:vm";
const dir = mkdtempSync(join(tmpdir(), "citemine-connector-test-"));
process.env.CITEMINE_DATA_DIR = dir;
// Exercise the real HTTP bridge and import orchestration without paid OCR/embedding
// calls or writes to the user's library. Full browser-to-library acceptance is separate.
const pipeline = mock.fn(
  async (items: PipelineItem[], _config?: Partial<PipelineConfig>): Promise<PipelineResult[]> =>
    items.map(({ input }) => ({ workId: input.workId, status: "ingested" })),
);
mock.module("../src/Services/Ingestion/IngestionPipeline.ts", {
  namedExports: { runIngestionPipeline: pipeline },
});
mock.module("../src/Services/Library/index.ts", {
  namedExports: {
    addPaperToLibrary: () => {},
    getCurrentLibraryId: () => "default",
    getLibrary: (id: string) => {
      if (!["default", "selected"].includes(id)) throw new Error("Library not found");
      return { id };
    },
    listLibraries: () => [{ id: "default", displayName: "Default" }],
  },
});
mock.module("../src/Services/Ingestion/IngestionRepository.ts", {
  namedExports: { findReusableFullTextByDoi: () => undefined },
});
const doiResolver = mock.fn(
  async (_url: string, _signal?: AbortSignal): Promise<string | null> => "https://www.nature.com/articles/test",
);
mock.module("../src/Lib/DoiResolver.ts", { namedExports: { resolveDoiUrl: doiResolver } });
const bridge = await import("../src/Services/BrowserConnector/Bridge");
const origin = "chrome-extension://" + "a".repeat(32);
const receipt = {
  articleUrl: "https://www.nature.com/articles/test",
  finalUrl: "https://www.nature.com/articles/test.pdf",
  elapsedMs: 1,
  doi: "10.1234/test",
};
const target = { articleUrl: receipt.articleUrl, doi: receipt.doi };
test("pairing and authenticated lease lifecycle", async () => {
  assert.equal(bridge.connectorStatus().connected, false);
  await assert.rejects(bridge.downloadUsingBrowser(target, join(dir, "offline.pdf")), /offline/);
  const pair = bridge.newPairingCode();
  assert.throws(() => bridge.pairConnector(pair.code, "https://evil.example"), /extension/);
  const { token } = bridge.pairConnector(pair.code, origin);
  assert.equal(bridge.authenticateConnector(token, origin), true);
  assert.equal(bridge.authenticateConnector(token, "https://evil.example"), false);
  assert.equal(bridge.authenticateConnector("wrong", origin), false);
  assert.throws(() => bridge.pairConnector(pair.code, origin), /incorrect/);
  const path = join(dir, "accepted.pdf");
  const promise = bridge.downloadUsingBrowser(target, path, 2000);
  const task = await bridge.nextBrowserTask();
  assert.ok(task);
  assert.equal(bridge.browserTaskActive(task.id, "wrong"), false);
  await assert.rejects(bridge.acceptBrowserPdf(task.id, task.lease, Buffer.from("<html>log in"), receipt), /PDF/);
  await assert.rejects(
    bridge.acceptBrowserPdf(task.id, task.lease, Buffer.from("%PDF-test"), { ...receipt, doi: "10.1234/wrong" }),
    /DOI/,
  );
  await bridge.acceptBrowserPdf(task.id, task.lease, Buffer.from("%PDF-test"), receipt);
  assert.equal((await promise).doi, receipt.doi);
  assert.equal(readFileSync(path, "utf8"), "%PDF-test");
  assert.equal(bridge.connectorStatus().pending, 0);
});
test("DOI is resolved to a publisher URL before the browser task is queued", async () => {
  const controller = new AbortController();
  const pending = bridge.downloadUsingBrowser(
    { articleUrl: "https://doi.org/10.1234/test", doi: receipt.doi },
    join(dir, "resolved.pdf"),
    2000,
    controller.signal,
  );
  const task = await bridge.nextBrowserTask();
  assert.ok(task);
  assert.equal(task.articleUrl, receipt.articleUrl);
  assert.equal(doiResolver.mock.calls.at(-1)?.arguments[1], controller.signal);
  await bridge.acceptBrowserPdf(task.id, task.lease, Buffer.from("%PDF-resolved"), receipt);
  await pending;
});
test("cancel and timeout release task and reject late uploads", async () => {
  const controller = new AbortController();
  const p = bridge.downloadUsingBrowser(target, join(dir, "cancelled.pdf"), 1000, controller.signal);
  const task = await bridge.nextBrowserTask();
  assert.ok(task);
  controller.abort();
  await assert.rejects(p, /cancelled/);
  await assert.rejects(bridge.acceptBrowserPdf(task.id, task.lease, Buffer.from("%PDF-test"), receipt), /expired/);
  await assert.rejects(bridge.downloadUsingBrowser(target, join(dir, "timeout.pdf"), 10), /timed out/);
  assert.equal(bridge.connectorStatus().pending, 0);
});
test("queued requests retain distinct identity and file destinations", async () => {
  const promises = Array.from({ length: 20 }, (_, i) =>
    bridge.downloadUsingBrowser(target, join(dir, `${i}.pdf`), 2000),
  );
  const ids = new Set();
  for (let i = 0; i < 20; i++) {
    const task = await bridge.nextBrowserTask();
    assert.ok(task);
    ids.add(task.id);
    await bridge.acceptBrowserPdf(task.id, task.lease, Buffer.from("%PDF-" + i), receipt);
  }
  await Promise.all(promises);
  assert.equal(ids.size, 20);
  assert.equal(bridge.connectorStatus().pending, 0);
});
test("article matching rejects same-host different papers and recognizes institutional proxy", () => {
  const sandbox: {
    CiteMineCore?: {
      sameArticleUrl: (a: string, b: string) => boolean;
      matchesArticle: (a: unknown, b: unknown) => boolean;
      validateRemoteUrl: (s: string) => unknown;
    };
    URL: typeof URL;
  } = { URL };
  vm.runInNewContext(readFileSync("extensions/citemine-connector/connectorCore.js", "utf8"), sandbox);
  const core = sandbox.CiteMineCore!;
  assert.equal(
    core.sameArticleUrl("https://www-nature-com.example-u.idm.oclc.org/articles/a", "https://www.nature.com/articles/a"),
    true,
  );
  assert.equal(
    core.matchesArticle(target, { ...receipt, articleUrl: "https://www.nature.com/articles/b", doi: "10.1234/b" }),
    false,
  );
  assert.equal(core.matchesArticle(target, { ...receipt, doi: "10.1234/TEST" }), true);
  assert.throws(() => core.validateRemoteUrl("https://127.0.0.1/private"));
  assert.throws(() => core.validateRemoteUrl("file:///etc/passwd"));
});
test("extension and backend decode EZproxy hostnames identically", async () => {
  const { unproxyHostname } = await import("../src/Lib/EzProxy");
  const sandbox: {
    CiteMineCore?: { unproxyHostname: (hostname: string, proxyHost?: string) => string };
    URL: typeof URL;
  } = { URL };
  vm.runInNewContext(readFileSync("extensions/citemine-connector/connectorCore.js", "utf8"), sandbox);
  const cases: [string, string?][] = [
    ["www-thieme--connect-de.example-u.idm.oclc.org"],
    ["www.thieme-connect.de.example-u.idm.oclc.org"],
    ["www-nature-com.another-school.idm.oclc.org"],
    ["www.nature.com"],
    ["www-thieme--connect-de.ezproxy.example.edu", "ezproxy.example.edu:2443"],
    ["www-sciencedirect-com.ezproxy.example.edu", "ezproxy.example.edu"],
    ["ezproxy.example.edu", "ezproxy.example.edu"],
    ["www-nature-com.ezproxy.example.edu"],
  ];
  for (const [hostname, proxyHost] of cases)
    assert.equal(sandbox.CiteMineCore!.unproxyHostname(hostname, proxyHost), unproxyHostname(hostname, proxyHost));
  assert.equal(unproxyHostname("www-thieme--connect-de.example-u.idm.oclc.org"), "www.thieme-connect.de");
  assert.equal(unproxyHostname("www-sciencedirect-com.ezproxy.example.edu", "ezproxy.example.edu:2443"), "www.sciencedirect.com");
  assert.equal(bridge.receiptSchema.parse({ ...receipt, proxyHost: "ezproxy.example.edu:2443" }).proxyHost, "ezproxy.example.edu:2443");
  assert.throws(() => bridge.receiptSchema.parse({ ...receipt, proxyHost: "ezproxy.example.edu/login" }));
});
test("HTTP route rejects hostile origins and unauthenticated extension uploads", async () => {
  const { browserConnectorRoute } = await import("../src/Routes/BrowserConnector");
  const request = (path: string, init: RequestInit = {}) =>
    browserConnectorRoute.request("http://127.0.0.1:3000" + path, {
      ...init,
      headers: { host: "127.0.0.1:3000", ...init.headers },
    });
  assert.equal((await request("/status")).status, 200);
  assert.equal(
    (await request("/pairing", { method: "POST", headers: { origin: "https://evil.example" } })).status,
    403,
  );
  assert.equal((await request("/next", { headers: { origin } })).status, 403);
  assert.equal((await request("/next", { method: "POST", headers: { origin } })).status, 403);
  assert.equal((await request("/status", { headers: { host: "attacker.example" } })).status, 403);
});

async function startAndUpload(libraryId?: string) {
  const { browserConnectorRoute } = await import("../src/Routes/BrowserConnector");
  const call = (path: string, init: RequestInit = {}) =>
    browserConnectorRoute.request("http://127.0.0.1:3000" + path, {
      ...init,
      headers: { host: "127.0.0.1:3000", ...init.headers },
    });
  const code = bridge.newPairingCode().code;
  const paired = await call("/pair", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ code }),
  });
  const { token } = (await paired.json()) as { token: string };
  const headers = { origin, authorization: `Bearer ${token}` };
  const started = await call("/request", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ ...target, title: "Connector integration fixture", libraryId }),
  });
  assert.equal(started.status, 202);
  const { id } = (await started.json()) as { id: string };
  const missingOrigin = await call("/next", { method: "POST", headers: { authorization: `Bearer ${token}` } });
  assert.equal(missingOrigin.status, 403);
  const next = await call("/next", { method: "POST", headers });
  assert.equal(next.headers.get("connection"), "close");
  const { task } = (await next.json()) as { task: { id: string; lease: string } };
  const pulse = await call('/heartbeat', {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ ...task, phase: 'proxy-fallback' }),
  });
  assert.equal(pulse.status, 200);
  assert.deepEqual(await pulse.json(), { active: true });
  const uploaded = await call(`/upload?id=${task.id}&lease=${task.lease}`, {
    method: "POST",
    headers: {
      ...headers,
      "content-type": "application/pdf",
      "x-citemine-receipt": encodeURIComponent(JSON.stringify(receipt)),
    },
    body: "%PDF-integration-fixture",
  });
  assert.equal(uploaded.status, 200);
  // The import hashes and moves the received file asynchronously before OCR.
  // Wait for that observable transition rather than assuming a microtask order.
  const deadline = Date.now() + 2000;
  while (true) {
    const state = (await (await call(`/jobs/${id}`, { headers })).json()) as { state: string };
    if (state.state !== "downloading") break;
    assert.ok(Date.now() < deadline, "download did not transition to ingestion");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return {
    id,
    read: async () =>
      (await (await call(`/jobs/${id}`, { headers })).json()) as {
        state: string;
        file: string;
        result?: PipelineResult[];
        error?: string;
      },
    cancel: () => call(`/jobs/${id}/cancel`, { method: "POST", headers }),
  };
}

test("HTTP default save waits for ingestion and uses the active library", async () => {
  const pending = Promise.withResolvers<PipelineResult[]>();
  pipeline.mock.mockImplementation(() => pending.promise);
  const job = await startAndUpload();
  const waiting = await job.read();
  assert.equal(waiting.state, "ingesting");
  assert.equal(readFileSync(waiting.file, "utf8"), "%PDF-integration-fixture");
  const args = pipeline.mock.calls.at(-1)!.arguments;
  assert.equal(args[1]?.libraryId, "default");
  assert.ok(args[1]?.signal instanceof AbortSignal);
  assert.equal(args[0][0]?.input.pdfPath, waiting.file);
  assert.equal(args[0][0]?.input.metadata?.doi, receipt.doi);
  pending.resolve([{ workId: `browser-${job.id}`, status: "ingested" }]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await job.read()).state, "done");
});

test("legacy download-only requests are rejected before acquiring a PDF", async () => {
  const { browserConnectorRoute } = await import("../src/Routes/BrowserConnector");
  const { browserRequestSchema, startBrowserImport } = await import("../src/Services/BrowserConnector/Imports");
  const response = await browserConnectorRoute.request("http://127.0.0.1:3000/request", {
    method: "POST",
    headers: { host: "127.0.0.1:3000", "content-type": "application/json" },
    body: JSON.stringify({ ...target, ingest: false }),
  });
  assert.equal(response.status, 400);
  assert.equal(bridge.connectorStatus().pending, 0);
  assert.equal(browserRequestSchema.safeParse({ ...target, ingest: true }).success, true);
  assert.throws(
    () => startBrowserImport(browserRequestSchema.parse({ ...target, libraryId: "missing" })),
    /Library not found/,
  );
});

test("import outcomes preserve body qualification, failures and cancellation", async (t) => {
  for (const [status, expected] of [
    ["duplicate", "done"],
    ["abstract-only", "abstract-only"],
    ["failed", "failed"],
    ["skipped", "failed"],
  ] as const) {
    await t.test(status, async () => {
      pipeline.mock.mockImplementation(async (items) => [
        { workId: items[0]!.input.workId, status, error: status === "failed" ? "OCR failed" : undefined },
      ]);
      const job = await startAndUpload("selected");
      const result = await job.read();
      assert.equal(result.state, expected);
      assert.equal(pipeline.mock.calls.at(-1)!.arguments[1]?.libraryId, "selected");
      if (status === "failed") assert.equal(result.error, "OCR failed");
      if (status === "skipped") assert.match(result.error ?? "", /not saved/);
    });
  }
  await t.test("empty pipeline result is not success", async () => {
    pipeline.mock.mockImplementation(async () => []);
    assert.equal((await (await startAndUpload()).read()).state, "failed");
  });
  await t.test("cancellation reaches the ingestion pipeline", async () => {
    const pending = Promise.withResolvers<PipelineResult[]>();
    pipeline.mock.mockImplementation(() => pending.promise);
    const job = await startAndUpload();
    await job.cancel();
    assert.equal(pipeline.mock.calls.at(-1)!.arguments[1]?.signal?.aborted, true);
    pending.resolve([{ workId: `browser-${job.id}`, status: "skipped" }]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal((await job.read()).state, "cancelled");
  });
});
