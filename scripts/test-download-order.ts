import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = await mkdtemp(join(tmpdir(), "citemine-order-"));
process.env.CITEMINE_DATA_DIR = dir;
let mode = "success";
let events: string[] = [];
let connected = true;
mock.module("../src/Services/BrowserConnector/Bridge.ts", {
  namedExports: {
    connectorStatus: () => ({ connected }),
    downloadUsingBrowser: async () => {
      events.push("browser");
      if (mode === "all-fail") throw new Error("offline");
    },
  },
});
const resolve = async (...args: any[]) => {
  events.push("resolve");
  if (mode === "throw") throw new Error("resolver error");
  if (mode === "no-url") return null;
  const candidate = { url: "https://example.org/paper.pdf", provider: "ordinary" };
  return args[5] && !(await args[5](candidate)) ? null : candidate;
};
mock.module("../src/Services/Online/PdfSourceDispatch.ts", {
  namedExports: { resolvePdfUrl: resolve, resolvePdfUrlRace: resolve },
});
mock.module("../src/Providers/Download/FetchDownload.ts", { namedExports: { headCheckPdfUrl: async () => true } });
mock.module("../src/Services/Ingestion/DownloadDispatch.ts", {
  namedExports: {
    downloadPdf: async (_url: string, path: string, providers: any[], signal?: AbortSignal) => {
      assert.ok(providers.every((p) => p.provider !== "browser_extension"));
      events.push("pdf");
      if (mode === "abort") {
        controller.abort();
        signal?.throwIfAborted();
      }
      if (mode === "pdf-fail" || mode === "all-fail") throw new Error("download failed");
      await writeFile(path, "%PDF-" + "x".repeat(60000));
      return { attempts: [] };
    },
  },
});
const { downloadStep } = await import("../src/Services/Ingestion/Steps/DownloadStep");
let controller = new AbortController();
for (const [scenario, expected] of [
  ["success", ["resolve", "pdf"]],
  ["no-url", ["resolve", "browser"]],
  ["throw", ["resolve", "browser"]],
  ["pdf-fail", ["resolve", "pdf", "resolve", "browser"]],
  ["all-fail", ["resolve", "pdf", "resolve", "browser"]],
  ["abort", ["resolve", "pdf"]],
  ["disconnected", ["resolve"]],
] as const) {
  test(scenario, async () => {
    mode = scenario === "disconnected" ? "no-url" : scenario;
    connected = scenario !== "disconnected";
    events = [];
    controller = new AbortController();
    const p = downloadStep.run(
      {
        paper: { doi: "10.1234/test", title: "Test" } as any,
        savePath: join(dir, "paper.pdf"),
        pdfSourceProviders: [],
        downloadProviders: [
          { provider: "fetch", enabled: true },
          { provider: "browser_extension", enabled: true, timeoutMs: 1000 },
        ] as any,
      },
      { paperId: "test", signal: controller.signal },
    );
    if (scenario === "abort") await assert.rejects(p, /cancelled/);
    else {
      const result = await p;
      assert.equal(
        result.output?.provider,
        scenario === "success"
          ? "ordinary"
          : ["all-fail", "disconnected"].includes(scenario)
            ? undefined
            : "browser_extension",
      );
    }
    assert.deepEqual(events, [...expected]);
  });
}
