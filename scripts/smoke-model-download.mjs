/**
 * scripts/smoke-model-download.mjs — verify first-use local model download end-to-end on a packaged SEA.
 *
 * Extracts the packaged archive to an isolated temp directory, boots the daemon with a fresh
 * CITEMINE_DATA_DIR, triggers POST /api/local-models { action: "download" }, polls GET /api/local-models
 * until ready, and verifies every file in resources/local-models.json exists with exact byte size.
 *
 * Run: node scripts/smoke-model-download.mjs <sea-archive>
 */

import assert from "node:assert/strict";
import { execSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const isWin = process.platform === "win32";
const archive = process.argv[2];
if (!archive) {
  console.error("Usage: node scripts/smoke-model-download.mjs <sea-archive>");
  process.exit(1);
}

async function freePort() {
  const srv = createServer();
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const port = srv.address().port;
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

const PORT = await freePort();
const work = mkdtempSync(join(tmpdir(), "citemine-models-smoke-"));
const pkg = join(work, "citemine");
const dataDir = join(work, "data");
const installDir = join(work, "install");
const env = {
  ...process.env,
  CITEMINE_DATA_DIR: dataDir,
  CITEMINE_INSTALL_DIR: installDir,
  CITEMINE_PORT: String(PORT),
  CITEMINE_IDLE_TIMEOUT: "600000",
};
delete env.CITEMINE_MODELS_DIR;

let isSea = false;
let launcher = "";
let useCmd = false;
function resolvePackageKind() {
  isSea = !existsSync(join(pkg, "citemine.js"));
  launcher = join(pkg, isWin ? (isSea ? "citemine.exe" : "citemine.cmd") : "citemine");
  useCmd = isWin && !isSea;
}

const runLauncher = (args) =>
  useCmd
    ? spawnSync("cmd", ["/c", launcher, ...args], { env, encoding: "utf8" })
    : spawnSync(launcher, args, { env, encoding: "utf8" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function stopDaemon() {
  try {
    runLauncher(["stop"]);
  } catch {
    /* ignore */
  }
  for (let i = 0; i < 25; i++) {
    await sleep(300);
    try {
      await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(500) });
    } catch {
      return;
    }
  }
}

function rmQuiet(p) {
  for (let i = 0; i < 6; i++) {
    try {
      rmSync(p, { recursive: true, force: true });
      return;
    } catch {
      /* retry while handles close */
    }
  }
}

function dumpLogs() {
  const logs = join(dataDir, "logs");
  if (!existsSync(logs)) return;
  for (const name of readdirSync(logs)) {
    console.error(`--- ${name}\n${readFileSync(join(logs, name), "utf8").split("\n").slice(-40).join("\n")}`);
  }
}

const startedAt = Date.now();
try {
  console.log(`smoke-model-download: archive = ${archive}`);
  const tarCmd = isWin ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  execSync(`"${tarCmd}" -xf "${archive}" -C "${work}"`, { stdio: "inherit" });
  resolvePackageKind();
  assert.ok(existsSync(launcher), `launcher missing: ${launcher}`);

  const cli = runLauncher(["library", "list"]);
  assert.equal(cli.status, 0, `CLI 'library list' exited ${cli.status}\n${cli.stderr ?? ""}`);

  let healthOk = false;
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) {
        healthOk = true;
        break;
      }
    } catch {
      /* daemon still starting */
    }
    await sleep(500);
  }
  assert.ok(healthOk, "daemon /health did not respond");

  const base = `http://127.0.0.1:${PORT}`;
  const initRes = await fetch(`${base}/api/local-models`, { signal: AbortSignal.timeout(5000) });
  assert.equal(initRes.status, 200, `GET /api/local-models returned ${initRes.status}`);
  const initial = await initRes.json();
  assert.equal(initial.source, "downloaded", `expected source=downloaded, got ${initial.source}`);
  assert.equal(initial.state, "missing", `expected initial state=missing, got ${initial.state}`);
  assert.equal(initial.extractionReady, false, "expected extractionReady=false initially");
  assert.equal(initial.discourseReady, false, "expected discourseReady=false initially");

  const triggerRes = await fetch(`${base}/api/local-models`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "download" }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(triggerRes.status, 200, `POST /api/local-models returned ${triggerRes.status}`);

  const deadline = Date.now() + 10 * 60 * 1000;
  let lastState = "";
  let lastReceived = -1;
  let finalStatus = null;
  while (Date.now() < deadline) {
    const res = await fetch(`${base}/api/local-models`, { signal: AbortSignal.timeout(5000) });
    assert.equal(res.status, 200, `poll GET /api/local-models returned ${res.status}`);
    const status = await res.json();
    if (status.state !== lastState || status.receivedBytes !== lastReceived) {
      const mb = (status.receivedBytes / (1024 * 1024)).toFixed(1);
      const totalMb = (status.totalBytes / (1024 * 1024)).toFixed(1);
      console.log(`  state=${status.state} progress=${mb}/${totalMb} MB endpoint=${status.endpoint ?? "-"}`);
      lastState = status.state;
      lastReceived = status.receivedBytes;
    }
    if (status.state === "failed") {
      throw new Error(`local model download failed: ${status.error ?? "unknown error"}`);
    }
    if (status.state === "ready") {
      finalStatus = status;
      break;
    }
    await sleep(3000);
  }

  assert.ok(finalStatus, "local model download timed out after 10 minutes");
  assert.equal(finalStatus.extractionReady, true, "expected extractionReady=true");
  assert.equal(finalStatus.discourseReady, true, "expected discourseReady=true");

  const manifestPath = join(pkg, "resources", "local-models.json");
  assert.ok(existsSync(manifestPath), `manifest missing at ${manifestPath}`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  for (const file of manifest.files) {
    const dest = join(dataDir, "models", file.path);
    assert.ok(existsSync(dest), `missing downloaded model file: ${dest}`);
    const size = statSync(dest).size;
    assert.equal(size, file.bytes, `size mismatch for ${file.path}: got ${size}, expected ${file.bytes}`);
  }

  const elapsedS = ((Date.now() - startedAt) / 1000).toFixed(1);
  const totalMb = (finalStatus.totalBytes / (1024 * 1024)).toFixed(1);
  console.log(
    `MODEL DOWNLOAD SMOKE PASS: platform=${process.platform} arch=${process.arch} endpoint=${finalStatus.endpoint ?? "-"} total=${totalMb} MB elapsed=${elapsedS}s`,
  );
} catch (err) {
  console.error(`\nMODEL DOWNLOAD SMOKE FAIL: ${err instanceof Error ? err.message : String(err)}`);
  dumpLogs();
  process.exitCode = 1;
} finally {
  await stopDaemon();
  rmQuiet(work);
}
