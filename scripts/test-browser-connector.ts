import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { Hono } from "hono";
import type { PipelineItem, PipelineConfig, PipelineResult } from "../src/Services/Ingestion/IngestionPipeline";
import type { IngestionMetadata } from "../src/Types/Retrieval";
import vm from "node:vm";
const dir = mkdtempSync(join(tmpdir(), "citemine-connector-test-"));
process.env.CITEMINE_DATA_DIR = dir;
// Exercise the real HTTP bridge and import orchestration offline: no paid OCR/embedding calls,
// no registrar lookups, no writes to the user's library. Full browser-to-library acceptance is separate.
// Run: node --import tsx --experimental-test-module-mocks --test scripts/test-browser-connector.ts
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
    getLibrary: (id: string) => {
      if (!["default", "selected"].includes(id)) throw new Error("Library not found");
      return { id };
    },
    listLibraries: () => [{ id: "default", displayName: "Default" }],
  },
});
// The temporary data directory has no database; imports read the download provider's timeout from settings.
const { DEFAULT_STORED_SETTINGS } = await import("../src/Lib/DefaultSettings");
mock.module("../src/Services/Settings.ts", {
  namedExports: { getSettings: () => DEFAULT_STORED_SETTINGS },
});
mock.module("../src/Services/Ingestion/IngestionRepository.ts", {
  namedExports: { findReusableFullTextByDoi: () => undefined },
});
const doiResolver = mock.fn(
  async (_url: string, _signal?: AbortSignal): Promise<string | null> => "https://www.nature.com/articles/test",
);
mock.module("../src/Lib/Acquisition/DoiResolver.ts", { namedExports: { resolveDoiUrl: doiResolver } });
// The registrars (Crossref / OpenAlex) are network calls; the import only merges what they return.
const registrarRecord: IngestionMetadata = { title: "Registrar title", journal: "Registrar Journal", year: 2024 };
const metadataResolver = mock.fn(
  async (_doi: string, _signal?: AbortSignal): Promise<IngestionMetadata | null> => registrarRecord,
);
mock.module("../src/Services/Ingestion/LocalMetadata.ts", {
  namedExports: { resolveMetadataByDoi: metadataResolver },
});
const bridge = await import("../src/Services/BrowserConnector/Bridge");
/** The connector route behind the app-wide Host / Origin check, mounted where the daemon mounts it */
async function connectorApp() {
  const { browserConnectorRoute } = await import("../src/Routes/BrowserConnector");
  const { localServerSecurity } = await import("../src/Lib/Server/LocalServerSecurity");
  const app = new Hono().use("*", localServerSecurity).route("/api/browser-connector", browserConnectorRoute);
  return (path: string, init: RequestInit = {}) =>
    app.request("http://127.0.0.1:3000/api/browser-connector" + path, {
      ...init,
      headers: { host: "127.0.0.1:3000", ...init.headers },
    });
}
const origin = "chrome-extension://" + "a".repeat(32);
const receipt = {
  articleUrl: "https://www.nature.com/articles/test",
  finalUrl: "https://www.nature.com/articles/test.pdf",
  elapsedMs: 1,
  doi: "10.1234/test",
};
const target = { articleUrl: receipt.articleUrl, doi: receipt.doi };
let primaryConnectorId = "";
test("pairing and authenticated lease lifecycle", async () => {
  assert.equal(bridge.connectorStatus().connected, false);
  await assert.rejects(bridge.downloadUsingBrowser(target, join(dir, "offline.pdf")), /offline/);
  const pair = bridge.newPairingCode();
  assert.throws(() => bridge.pairConnector(pair.code, "https://evil.example"), /extension/);
  const { token, connectorId } = bridge.pairConnector(pair.code, origin);
  primaryConnectorId = connectorId;
  assert.equal(bridge.authenticateConnector(token, origin), connectorId);
  assert.equal(bridge.authenticateConnector(token, "https://evil.example"), null);
  assert.equal(bridge.authenticateConnector("wrong", origin), null);
  assert.throws(() => bridge.pairConnector(pair.code, origin), /incorrect/);
  const path = join(dir, "accepted.pdf");
  const promise = bridge.downloadUsingBrowser(target, path, 2000);
  const task = await bridge.nextBrowserTask(connectorId);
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
test("multiple paired connectors stay active without kicking each other and isolate tab-bound tasks", async () => {
  const secondOrigin = "chrome-extension://" + "b".repeat(32);
  const pair2 = bridge.newPairingCode();
  const second = bridge.pairConnector(pair2.code, secondOrigin);
  assert.equal(bridge.connectorStatus().pairedCount, 2);
  assert.equal(bridge.connectorStatus().connectedCount, 2);
  const pending = bridge.downloadUsingBrowser(
    { ...target, tabId: 42 },
    join(dir, "second-only.pdf"),
    2000,
    undefined,
    false,
    { preferredConnectorId: second.connectorId },
  );
  // First connector must not steal a tab-bound save initiated by the second connector.
  const wrongPicker = await bridge.nextBrowserTask(primaryConnectorId, AbortSignal.timeout(50)).catch(() => null);
  assert.equal(wrongPicker, null);
  const rightPicker = await bridge.nextBrowserTask(second.connectorId);
  assert.ok(rightPicker);
  await bridge.acceptBrowserPdf(rightPicker.id, rightPicker.lease, Buffer.from("%PDF-second"), receipt);
  await pending;
});
test("DOI is resolved to a publisher URL before the browser task is queued", async () => {
  const controller = new AbortController();
  const pending = bridge.downloadUsingBrowser(
    { articleUrl: "https://doi.org/10.1234/test", doi: receipt.doi },
    join(dir, "resolved.pdf"),
    2000,
    controller.signal,
  );
  const task = await bridge.nextBrowserTask(primaryConnectorId);
  assert.ok(task);
  assert.equal(task.articleUrl, receipt.articleUrl);
  assert.equal(doiResolver.mock.calls.at(-1)?.arguments[1], controller.signal);
  await bridge.acceptBrowserPdf(task.id, task.lease, Buffer.from("%PDF-resolved"), receipt);
  await pending;
});
test("an article read through an institutional proxy is kept under the publisher's URL", async () => {
  const pending = bridge.downloadUsingBrowser(target, join(dir, "proxied.pdf"), 2000);
  const task = await bridge.nextBrowserTask(primaryConnectorId);
  assert.ok(task);
  await bridge.acceptBrowserPdf(task.id, task.lease, Buffer.from("%PDF-proxied"), {
    ...receipt,
    articleUrl: "https://www-nature-com.ezproxy.example.edu:2443/articles/test?via=ezproxy",
    proxyHost: "ezproxy.example.edu:2443",
  });
  assert.equal((await pending).articleUrl, "https://www.nature.com/articles/test?via=ezproxy");
});
test("cancel and timeout release task and reject late uploads", async () => {
  const controller = new AbortController();
  const p = bridge.downloadUsingBrowser(target, join(dir, "cancelled.pdf"), 1000, controller.signal);
  const task = await bridge.nextBrowserTask(primaryConnectorId);
  assert.ok(task);
  controller.abort();
  await assert.rejects(p, /cancelled/);
  await assert.rejects(bridge.acceptBrowserPdf(task.id, task.lease, Buffer.from("%PDF-test"), receipt), /expired/);
  // The run timeout starts when the extension leases the task; a queued task waits up to the queue limit.
  const timedOut = bridge.downloadUsingBrowser(target, join(dir, "timeout.pdf"), 10);
  assert.ok(await bridge.nextBrowserTask(primaryConnectorId));
  await assert.rejects(timedOut, /timed out/);
  assert.equal(bridge.connectorStatus().pending, 0);
});
test("queued requests retain distinct identity and file destinations", async () => {
  const promises = Array.from({ length: 20 }, (_, i) =>
    bridge.downloadUsingBrowser(target, join(dir, `${i}.pdf`), 2000),
  );
  const ids = new Set();
  for (let i = 0; i < 20; i++) {
    const task = await bridge.nextBrowserTask(primaryConnectorId);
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
      normalizeServerUrl: (s: string) => string;
    };
    URL: typeof URL;
  } = { URL };
  vm.runInNewContext(readFileSync("extensions/citemine-connector/connectorCore.js", "utf8"), sandbox);
  const core = sandbox.CiteMineCore!;
  assert.equal(core.normalizeServerUrl("http://127.0.0.1:3000/"), "http://127.0.0.1:3000");
  assert.equal(core.normalizeServerUrl("https://citemine.example.com/"), "https://citemine.example.com");
  assert.equal(core.normalizeServerUrl("https://lab.tailnet.ts.net:8443"), "https://lab.tailnet.ts.net:8443");
  assert.throws(() => core.normalizeServerUrl("http://citemine.example.com:3000"));
  assert.throws(() => core.normalizeServerUrl("https://citemine.example.com/subpath"));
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
test("extension and backend decode EZproxy, Wengine WebVPN, and Subdomain URLs identically", async () => {
  const { encryptWengineHost, unproxyHostname, unproxyUrl } = await import("../src/Lib/Acquisition/EzProxy");
  const sandbox: {
    CiteMineCore?: {
      unproxyHostname: (hostname: string, proxy?: unknown) => string;
      unproxyUrl: (url: string, proxy?: unknown) => URL;
      rewriteProxyUrl: (url: string, proxy?: unknown) => string;
    };
    CiteMineWengine?: {
      encryptWengineHost: (host: string, key?: string, iv?: string) => string | null;
    };
    URL: typeof URL;
    TextEncoder: typeof TextEncoder;
    TextDecoder: typeof TextDecoder;
  } = { URL, TextEncoder, TextDecoder };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(readFileSync("extensions/citemine-connector/wengineCipher.js", "utf8"), ctx);
  vm.runInContext(readFileSync("extensions/citemine-connector/connectorCore.js", "utf8"), ctx);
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

  // Wengine WebVPN parity (default key + custom key/iv + non-default port)
  assert.equal(sandbox.CiteMineWengine!.encryptWengineHost("www.cnki.net"), encryptWengineHost("www.cnki.net"));
  assert.equal(
    sandbox.CiteMineWengine!.encryptWengineHost("thesis.lib.pku.edu.cn"),
    encryptWengineHost("thesis.lib.pku.edu.cn"),
  );
  const wengineCases = [
    {
      proxy: { kind: "wengine" as const, host: "webvpn.zju.edu.cn" },
      original: "https://www.nature.com/articles/s43018-026-01220-4.pdf",
    },
    {
      proxy: { kind: "wengine" as const, host: "webvpn.neu.edu.cn", key: "wrdvpnisthebest!", iv: "1234567890abcdef" },
      original: "https://ieeexplore.ieee.org:8443/document/12345?x=1",
    },
    {
      proxy: { kind: "subdomain" as const, host: "webvpn.bjmu.edu.cn" },
      original: "https://www.nature.com/articles/nature12373.pdf?proof=true",
    },
  ];
  for (const { proxy: proxyConfig, original } of wengineCases) {
    const rewritten = sandbox.CiteMineCore!.rewriteProxyUrl(original, proxyConfig);
    assert.equal(sandbox.CiteMineCore!.unproxyUrl(rewritten, proxyConfig).href, original);
    assert.equal(unproxyUrl(rewritten, proxyConfig).href, original);
  }

  assert.equal(bridge.receiptSchema.parse({ ...receipt, proxyHost: "ezproxy.example.edu:2443" }).proxyHost, "ezproxy.example.edu:2443");
  assert.equal(
    bridge.receiptSchema.parse({ ...receipt, proxyConfig: { kind: "wengine", host: "webvpn.cpu.edu.cn" } }).proxyConfig?.kind,
    "wengine",
  );
  assert.throws(() => bridge.receiptSchema.parse({ ...receipt, proxyHost: "ezproxy.example.edu/login" }));
  assert.throws(() =>
    bridge.receiptSchema.parse({ ...receipt, proxyConfig: { kind: "wengine", host: "webvpn.cpu.edu.cn", key: "short" } }),
  );
});
test("HTTP route rejects hostile origins and bad extension tokens", async () => {
  const request = await connectorApp();
  assert.equal((await request("/status")).status, 200);
  assert.equal(
    (await request("/pairing", { method: "POST", headers: { origin: "https://evil.example" } })).status,
    403,
  );
  assert.equal((await request("/next", { headers: { origin, authorization: "Bearer invalid" } })).status, 403);
  assert.equal(
    (await request("/next", { method: "POST", headers: { origin, authorization: "Bearer invalid" } })).status,
    403,
  );
  assert.equal((await request("/next", { method: "POST" })).status, 403);
  assert.equal((await request("/status", { headers: { host: "attacker.example" } })).status, 403);
  assert.equal((await request("/status", { headers: { origin: "https://evil.example" } })).status, 403);
});

async function startAndUpload(libraryId = "default") {
  const call = await connectorApp();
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

test("HTTP save waits for ingestion and uses the library it names", async () => {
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
  // Registrar fields fill in what the page does not name; the page's title wins
  const lookup = metadataResolver.mock.calls.at(-1)!.arguments;
  assert.equal(lookup[0], receipt.doi);
  assert.equal(lookup[1], args[1]?.signal);
  assert.equal(args[0][0]?.input.metadata?.journal, registrarRecord.journal);
  assert.equal(args[0][0]?.input.metadata?.title, "Connector integration fixture");
  pending.resolve([{ workId: `browser-${job.id}`, status: "ingested" }]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await job.read()).state, "done");
});

test("every import names an existing library", async () => {
  const { browserRequestSchema, startBrowserImport } = await import("../src/Services/BrowserConnector/Imports");
  assert.equal(browserRequestSchema.safeParse({ ...target, libraryId: "default" }).success, true);
  // There is no current library to fall back on
  assert.equal(browserRequestSchema.safeParse(target).success, false);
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
test("pairing again replaces the old pairing, and clearing revokes every pairing", async () => {
  const call = await connectorApp();
  const pairOnce = async (authorization?: string) => {
    const response = await call("/pair", {
      method: "POST",
      headers: { origin, "content-type": "application/json", ...(authorization ? { authorization } : {}) },
      body: JSON.stringify({ code: bridge.newPairingCode().code }),
    });
    return ((await response.json()) as { token: string }).token;
  };
  const first = await pairOnce();
  const before = bridge.connectorStatus().pairedCount;
  const second = await pairOnce(`Bearer ${first}`);
  assert.equal(bridge.connectorStatus().pairedCount, before, "pairing again must not add a pairing");
  assert.equal(bridge.authenticateConnector(first, origin), null, "the replaced token is revoked");
  assert.ok(bridge.authenticateConnector(second, origin));

  const clear = (headers: Record<string, string>) =>
    call("/pairings", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ action: "clear" }),
    });
  // A paired extension may not revoke pairings; the local settings page may.
  assert.equal((await clear({ origin, authorization: `Bearer ${second}` })).status, 403);
  const cleared = await clear({});
  assert.equal(cleared.status, 200);
  assert.ok(((await cleared.json()) as { removed: number }).removed >= 1);
  assert.equal(bridge.connectorStatus().pairedCount, 0);
  assert.equal(bridge.authenticateConnector(second, origin), null);
});

test("local extension connects without pairing when CITEMINE_AUTH_TOKEN is not set", async () => {
  const call = await connectorApp();
  const localOrigin = "chrome-extension://" + "c".repeat(32);
  // Extension heartbeats/polls without an Authorization header.
  const hb = await call("/heartbeat", {
    method: "POST",
    headers: { origin: localOrigin, "content-type": "application/json" },
    body: JSON.stringify({ id: "none", lease: "none" }),
  });
  assert.equal(hb.status, 200);
  const st = await call("/status", { headers: { origin: localOrigin } });
  assert.equal(st.status, 200);
  const body = (await st.json()) as { paired: boolean; connected: boolean; authRequired: boolean };
  assert.equal(body.paired, true);
  assert.equal(body.connected, true);
  assert.equal(body.authRequired, false);
  // A bogus Bearer token is still rejected rather than silently falling back to local mode.
  const badToken = await call("/heartbeat", {
    method: "POST",
    headers: { origin: localOrigin, authorization: "Bearer wrong-token", "content-type": "application/json" },
    body: JSON.stringify({ id: "none", lease: "none" }),
  });
  assert.equal(badToken.status, 403);
  // An unpaired local extension still cannot revoke pairings.
  const clear = await call("/pairings", {
    method: "POST",
    headers: { origin: localOrigin, "content-type": "application/json" },
    body: JSON.stringify({ action: "clear" }),
  });
  assert.equal(clear.status, 403);
});
