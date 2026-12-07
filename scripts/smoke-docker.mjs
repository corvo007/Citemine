import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const image = process.argv[2] ?? "citemine:local";
const name = `citemine-smoke-${process.pid}`;
const volume = `${name}-data`;
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8" }).trim();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let url;
async function start() {
  docker(
    "run",
    "-d",
    "--platform",
    "linux/amd64",
    "--name",
    name,
    "--init",
    "-p",
    "127.0.0.1::3000",
    "--mount",
    `source=${volume},target=/data`,
    image,
  );
  const port = docker("port", name, "3000/tcp").split(":").at(-1);
  url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try {
      const response = await fetch(`${url}/health`);
      if (response.ok) {
        assert.equal((await response.json()).service, "citemine");
        return;
      }
    } catch {
      /* Container is still starting. */
    }
    await delay(500);
  }
  throw new Error("Container did not become healthy in 60s");
}
async function post(path, body) {
  const response = await fetch(`${url}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 200);
  return response.json();
}
try {
  await start();
  for (const path of ["/", "/search", "/dr/example", "/settings"]) {
    const response = await fetch(`${url}${path}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/html/);
  }
  assert.equal((await fetch(`${url}/api/missing`)).status, 404);
  assert.equal((await fetch(`${url}/api/settings`, { headers: { Origin: "https://evil.invalid" } })).status, 403);
  await post("/api/settings/zotero", { baseUrl: "http://localhost:23119", bbtToken: "smoke-token", timeoutMs: 12345 });
  docker("rm", "-f", name);
  await start();
  const settings = await (await fetch(`${url}/api/settings`)).json();
  assert.equal(settings.zotero.bbtToken, "smoke-token");
  assert.equal(settings.zotero.timeoutMs, 12345);
  docker("cp", fileURLToPath(new URL("../packages/docext/test/sample.pdf", import.meta.url)), `${name}:/tmp/smoke.pdf`);
  const native = docker(
    "exec",
    name,
    "/app/node",
    "--input-type=module",
    "-e",
    "const{createRequire}=await import('node:module');const a=createRequire(import.meta.url)('@citemine/docext-linux-x64');const p=a.extractPage('/tmp/smoke.pdf',0,1);console.log(JSON.stringify({api:a.getApiVersion(),pages:a.getPageCount('/tmp/smoke.pdf'),lines:p.textLines.length}));a.dispose()",
  );
  const extracted = JSON.parse(native);
  // The native API scripts/stage-docext.mjs requires; the image must carry the same runtime.
  assert.equal(extracted.api, 6);
  assert.ok(extracted.pages > 0 && extracted.lines > 0);
  // The image ships no local models: they download into the data volume on first use.
  const models = await (await fetch(`${url}/api/local-models`)).json();
  assert.equal(models.source, "downloaded");
  assert.equal(models.dir, "/data/models");
  // Container deployment locks data-dir to the mounted volume and disables one-click MCP setup.
  const dataDir = await (await fetch(`${url}/api/daemon/data-dir`)).json();
  assert.equal(dataDir.lockedByEnv, true);
  assert.equal(dataDir.lockedReason, "container");
  const mcp = await (await fetch(`${url}/api/daemon/mcp-clients`)).json();
  assert.equal(mcp.available, false);
  assert.equal(mcp.unavailableReason, "container");
  assert.equal(mcp.standardConfigJson, "");
  const mcpPost = await fetch(`${url}/api/daemon/mcp-clients`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "install", clientIds: ["claude-code"], force: false }),
  });
  assert.equal(mcpPost.status, 403);
  console.log(
    "PASS: container identity, frontend/SPA, API 404, origin guard, native PDF extraction, models kept in the data volume, container guards, and persistent settings after recreation",
  );
} catch (error) {
  try {
    console.error(docker("logs", "--tail", "80", name));
  } catch {
    console.error("Container logs unavailable");
  }
  throw error;
} finally {
  for (const args of [
    ["rm", "-f", name],
    ["volume", "rm", volume],
  ]) {
    try {
      docker(...args);
    } catch {
      console.error(`Cleanup failed for ${args.at(-1)}`);
    }
  }
}
