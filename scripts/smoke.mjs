/**
 * scripts/smoke.mjs — self-containment smoke test for a packaged build.
 *
 * Extracts a release archive to a throwaway dir OUTSIDE the repo, then exercises
 * all three entry points using the BUNDLED node (absolute path) — never the
 * system node — proving the artifact runs with no Node / tsx / Python on PATH:
 *
 *   1. CLI    — launcher `library list` (also boots the daemon)
 *   2. server — HTTP GET /health on the daemon the CLI spawned
 *   3. MCP    — stdio initialize → tools/list → tools/call list_libraries
 *
 * Run: node scripts/smoke.mjs [archive]
 *      (default: newest release/citemine-*.{zip,tar.gz})
 */

import { existsSync, readdirSync, readFileSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execSync, spawnSync, spawn } from "node:child_process";

const isWin = process.platform === "win32";
const root = process.cwd();
const PORT = 3491;

function findArchive() {
  const dir = join(root, "release");
  const cands = existsSync(dir) ? readdirSync(dir).filter((f) => /^citemine-.*\.(zip|tar\.gz)$/.test(f)) : [];
  if (cands.length === 0) {
    throw new Error("no release/citemine-*.{zip,tar.gz} found — run `node scripts/package.mjs --zip` first");
  }
  cands.sort((a, b) => statSync(join(dir, b)).mtimeMs - statSync(join(dir, a)).mtimeMs);
  return join(dir, cands[0]);
}

const archive = process.argv[2] ?? findArchive();
console.log(`smoke: archive = ${archive}`);

const work = mkdtempSync(join(tmpdir(), "citemine-smoke-"));
const pkg = join(work, "citemine");
const nodeBin = join(pkg, isWin ? "node.exe" : "node");
const env = { ...process.env, CITEMINE_DATA_DIR: join(work, "data"), CITEMINE_PORT: String(PORT) };

// Package kind (L2 folder vs SEA single-exe) is resolved AFTER extraction — the
// helpers below close over these `let`s and are only called once they are set.
let isSea = false;
let launcher = "";
let useCmd = false;
function resolvePackageKind() {
  // L2 = bundled node.exe + citemine.js + launcher; SEA = a single citemine(.exe).
  isSea = !existsSync(join(pkg, "citemine.js"));
  launcher = join(pkg, isWin ? (isSea ? "citemine.exe" : "citemine.cmd") : "citemine");
  useCmd = isWin && !isSea; // Windows .cmd needs `cmd /c`; SEA .exe + unix run directly
}

const runLauncher = (args) =>
  useCmd
    ? spawnSync("cmd", ["/c", launcher, ...args], { env, encoding: "utf8" })
    : spawnSync(launcher, args, { env, encoding: "utf8" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Stop the daemon and wait until it actually exits — Windows locks the running node.exe. */
async function stopDaemon() {
  runLauncher(["stop"]);
  for (let i = 0; i < 25; i++) {
    await sleep(300);
    try {
      await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(500) });
    } catch {
      return; // /health unreachable → daemon process gone, file handles released
    }
  }
}

/** Best-effort recursive delete with retries — cleanup must never fail the test. */
function rmQuiet(p) {
  for (let i = 0; i < 6; i++) {
    try {
      rmSync(p, { recursive: true, force: true });
      return;
    } catch {
      /* a still-exiting process may hold a handle — retry */
    }
  }
}

/** Minimal MCP stdio client: handshake → tools/list → tools/call list_libraries. */
function mcpCheck() {
  return new Promise((resolve) => {
    const child = useCmd
      ? spawn("cmd", ["/c", launcher, "mcp"], { env, stdio: ["pipe", "pipe", "pipe"] })
      : spawn(launcher, ["mcp"], { env, stdio: ["pipe", "pipe", "pipe"] });
    let buf = "";
    let stderr = "";
    let toolCount = 0;
    const send = (m) => child.stdin.write(JSON.stringify(m) + "\n");
    const done = (res) => {
      clearTimeout(timer);
      child.kill();
      resolve(res);
    };
    const timer = setTimeout(() => done({ ok: false, reason: "timeout (30s)", toolCount, stderr }), 30_000);
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", (e) => done({ ok: false, reason: e.message, toolCount, stderr }));
    child.stdout.on("data", (d) => {
      buf += d.toString();
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line === "") continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1 && msg.result != null) {
          send({ jsonrpc: "2.0", method: "notifications/initialized" });
          send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
        } else if (msg.id === 2 && msg.result != null) {
          toolCount = (msg.result.tools ?? []).length;
          send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_libraries", arguments: {} } });
        } else if (msg.id === 3) {
          done({
            ok: msg.result != null && msg.result.isError !== true,
            toolCount,
            stderr,
            payload: msg.result ?? msg.error,
          });
        }
      }
    });
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "smoke", version: "0" } },
    });
  });
}

const fail = (msg) => {
  console.error(`\nSMOKE FAIL: ${msg}`);
  // The daemon's own logs are the only record of why it did not start; the work dir is removed below.
  const logs = join(env.CITEMINE_DATA_DIR, "logs");
  if (existsSync(logs)) {
    for (const name of readdirSync(logs)) {
      console.error(`--- ${name}\n${readFileSync(join(logs, name), "utf8").split("\n").slice(-40).join("\n")}`);
    }
  }
  try {
    runLauncher(["stop"]);
  } catch {
    /* ignore */
  }
  rmQuiet(work);
  process.exit(1);
};

try {
  // 1. extract — bsdtar (.zip on Windows) and GNU/bsd tar (.tar.gz) both auto-detect with -xf.
  const tarCmd = isWin ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  execSync(`"${tarCmd}" -xf "${archive}" -C "${work}"`, { stdio: "inherit" });
  resolvePackageKind(); // now that the package is on disk
  if (!existsSync(launcher)) fail(`launcher missing: ${launcher}`);
  if (isSea) {
    console.log(`smoke: SEA single-exe at ${launcher}`);
  } else {
    if (!existsSync(nodeBin)) fail(`bundled node missing at ${nodeBin}`);
    const ver = spawnSync(nodeBin, ["--version"], { encoding: "utf8" });
    if (ver.status !== 0) fail("bundled node failed to run --version");
    console.log(`smoke: bundled node ${ver.stdout.trim()} at ${nodeBin}`);
  }

  // 2. CLI + daemon boot
  const cli = runLauncher(["library", "list"]);
  process.stdout.write(cli.stdout ?? "");
  if (cli.status !== 0) fail(`CLI 'library list' exited ${cli.status}\n${cli.stderr ?? ""}`);
  if (!/Default/.test((cli.stdout ?? "") + (cli.stderr ?? ""))) fail("CLI: expected default library in output");
  console.log("smoke: [1/3] CLI + daemon boot OK");

  // 3. server — HTTP health on the daemon the CLI just spawned
  const health = await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(5000) }).catch((e) => {
    fail(`server: /health unreachable — ${e.message}`);
  });
  if (!health.ok) fail(`server: /health returned ${health.status}`);
  console.log(`smoke: [2/3] server /health OK (${(await health.text()).trim()})`);

  // 4. MCP stdio
  const mcp = await mcpCheck();
  if (!mcp.ok)
    fail(`MCP: ${mcp.reason ?? "tools/call list_libraries errored"} (tools=${mcp.toolCount})\n${mcp.stderr ?? ""}`);
  if (mcp.toolCount < 1) fail("MCP: tools/list returned no tools");
  console.log(`smoke: [3/3] MCP OK (${mcp.toolCount} tools, list_libraries round-trip via daemon)`);

  console.log("\nSMOKE PASS: CLI + server + MCP all run self-contained on the bundled node.");
  await stopDaemon(); // wait for the daemon to release node.exe before cleanup
  rmQuiet(work);
  process.exit(0);
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}
