import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, rmSync, statSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, connect } from "node:net";
import { _electron as electron } from "playwright-core";

const run = promisify(execFile);
const release = join(import.meta.dirname, "..", "..", "release-desktop");
const candidates =
  process.platform === "darwin"
    ? [join(release, `mac-${process.arch}`, "CiteMine.app", "Contents", "MacOS", "CiteMine")]
    : process.platform === "win32"
      ? [join(release, "win-unpacked", "CiteMine.exe")]
      : [join(release, "linux-unpacked", "citemine-desktop"), join(release, "linux-unpacked", "citemine")];
const executable = process.argv[2] ? resolve(process.argv[2]) : candidates.find(existsSync);
assert.ok(executable, "Build the desktop app first: yarn build:desktop:dir");
const work = mkdtempSync(join(tmpdir(), "citemine-desktop-"));
const listener = createServer();
await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
const dataDir = join(work, "data");
const installDir = join(work, "install");
const idleTimeoutMs = 15_000;
const env = {
  ...process.env,
  CITEMINE_DATA_DIR: dataDir,
  CITEMINE_INSTALL_DIR: installDir,
  CITEMINE_PORT: String(port),
  CITEMINE_IDLE_TIMEOUT: String(idleTimeoutMs),
  CITEMINE_DISABLE_AUTO_UPDATE: "1",
};
delete env.ELECTRON_RUN_AS_NODE;
const args = [`--user-data-dir=${join(work, "profile")}`];
let application;
const origin = `http://127.0.0.1:${port}`;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** The last lines of the daemon's own logs, for a failure that leaves no other trace. */
function daemonLogTail() {
  const logs = join(dataDir, "logs");
  if (!existsSync(logs)) return "(no logs directory)";
  return readdirSync(logs)
    .map((name) => `--- ${name}\n${readFileSync(join(logs, name), "utf8").split("\n").slice(-25).join("\n")}`)
    .join("\n");
}
async function health() {
  const result = await fetch(`${origin}/health`);
  assert.equal(result.status, 200);
  return result.json();
}

try {
  application = await electron.launch({ executablePath: executable, args, env, timeout: 45_000 });
  let page = await application.firstWindow();
  // The window opens on a starting page (a data: URL that also says CiteMine) while the service starts;
  // wait for the service's page itself.
  await page.waitForURL(`${origin}/**`, { timeout: 120_000 });
  await page.waitForLoadState("domcontentloaded");
  await page.getByText("CiteMine", { exact: false }).first().waitFor();
  assert.equal((await health()).dataDir, dataDir);
  const isolation = await page.evaluate(() => ({ node: typeof process, require: typeof require }));
  assert.deepEqual(isolation, { node: "undefined", require: "undefined" });
  const preferences = await application.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(),
  );
  assert.equal(preferences.sandbox, true);
  assert.equal(preferences.contextIsolation, true);
  assert.equal(preferences.nodeIntegration, false);
  const resources = await application.evaluate(() => process.resourcesPath);
  env.CITEMINE_RESOURCES_DIR = join(resources, "citemine", "assets");
  const sea = join(resources, "citemine", process.platform === "win32" ? "citemine.exe" : "citemine");
  const started = statSync(join(dataDir, "daemon.port")).mtimeMs;
  const bootstrap = await run(sea, ["serve", "--daemon", "--json"], { env });
  assert.equal(JSON.parse(bootstrap.stdout).port, port);
  assert.ok(!bootstrap.stderr.includes("Starting CiteMine"));
  assert.equal(statSync(join(dataDir, "daemon.port")).mtimeMs, started);
  console.log("PASS: packaged app starts its SEA; CLI reuses it; renderer is isolated and sandboxed");

  const second = spawn(executable, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  let secondOutput = "";
  second.stdout.on("data", (chunk) => (secondOutput += chunk));
  second.stderr.on("data", (chunk) => (secondOutput += chunk));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      second.kill();
      reject(new Error(`Second instance did not exit\n${secondOutput}`));
    }, 10_000);
    second.on("exit", (code, signal) => {
      clearTimeout(timer);
      code === 0
        ? resolve()
        : reject(new Error(`Second instance exit ${code ?? `signal ${signal}`}\n${secondOutput.slice(-4000)}`));
    });
    second.on("error", reject);
  });
  assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
  console.log("PASS: second app instance focuses the existing window");

  const clipboardPermission = await page.evaluate(
    async () => (await navigator.permissions.query({ name: "clipboard-write" })).state,
  );
  assert.equal(clipboardPermission, "granted");
  console.log("PASS: trusted renderer has clipboard-write permission");

  await application.evaluate(({ shell }) => {
    globalThis.__citemineExternal = [];
    shell.openExternal = async (url) => {
      globalThis.__citemineExternal.push(url);
    };
  });
  await page.evaluate(() => window.open("https://doi.org/10.1000/citemine-desktop-smoke"));
  await delay(300);
  assert.deepEqual(await application.evaluate(() => globalThis.__citemineExternal), [
    "https://doi.org/10.1000/citemine-desktop-smoke",
  ]);
  await page.evaluate(() => window.open("file:///etc/passwd"));
  await delay(200);
  assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
  assert.equal(await application.evaluate(() => globalThis.__citemineExternal.length), 1);
  console.log("PASS: DOI links use the system browser handler; file URLs cannot open windows");

  const mainUrl = page.url();
  const childCreated = application.waitForEvent("window");
  await page.evaluate(() => window.open(`${location.origin}/health`, "_blank"));
  const child = await childCreated;
  await child.waitForLoadState("domcontentloaded");
  assert.equal(page.url(), mainUrl);
  assert.match(await child.textContent("body"), /citemine/);
  const childPreferences = await application.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((window) => window.webContents.getURL().endsWith("/health"))
      .webContents.getLastWebPreferences(),
  );
  assert.equal(childPreferences.sandbox, true);
  assert.equal(childPreferences.nodeIntegration, false);
  assert.equal(await child.evaluate(() => navigator.pdfViewerEnabled), true);
  await child.close();
  console.log("PASS: local document windows keep the main app open and inherit renderer isolation");

  await page.goto(`${origin}/settings`);
  await page.waitForLoadState("domcontentloaded");
  await page.getByText("Zotero", { exact: false }).first().waitFor();
  if (process.env.CITEMINE_DESKTOP_SCREENSHOT) await page.screenshot({ path: process.env.CITEMINE_DESKTOP_SCREENSHOT });
  if (process.platform === "darwin") {
    await application.evaluate(
      ({ BrowserWindow }) =>
        new Promise((resolve) => {
          const window = BrowserWindow.getAllWindows()[0];
          window.once("closed", resolve);
          window.close();
        }),
    );
    assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 0);
    assert.equal((await health()).service, "citemine");
    await application.evaluate(({ app }) => app.emit("activate"));
    page = await application.firstWindow();
    await page.waitForURL(`${origin}/**`, { timeout: 60_000 });
    await page.waitForLoadState("domcontentloaded");
    assert.equal(statSync(join(dataDir, "daemon.port")).mtimeMs, started);
    console.log("PASS: macOS window closes without quitting; Dock activation reuses the warm daemon");
  }
  // Quit from inside and wait for Electron's own exit. Playwright's close() waits until its pipes close,
  // and the daemon the shell started keeps a copy of them (Linux): close() returned only when the daemon
  // reached its idle timeout, after which there was no daemon left to check (27 s, 12-02).
  const quitStarted = Date.now();
  const electronProcess = application.process();
  const exited = new Promise((resolve) => electronProcess.once("exit", (code, signal) => resolve({ code, signal })));
  await application.evaluate(({ app }) => setTimeout(() => app.quit(), 0));
  let quitTimer;
  const exit = await Promise.race([
    exited,
    new Promise((_, reject) => {
      quitTimer = setTimeout(() => reject(new Error(`Electron did not quit within 30 s\n${daemonLogTail()}`)), 30_000);
    }),
  ]).finally(() => clearTimeout(quitTimer));
  // A crash while quitting would pass the checks below: the daemon runs on without the shell.
  if (exit.code !== 0 || exit.signal != null)
    throw new Error(`Electron quit with code ${exit.code}, signal ${exit.signal}\n${daemonLogTail()}`);
  application = undefined;
  console.log(`Electron quit in ${Date.now() - quitStarted} ms`);
  try {
    assert.equal((await health()).service, "citemine");
  } catch (error) {
    console.log(`Daemon log after the shell quit:\n${daemonLogTail()}`);
    throw error;
  }
  const cli = await run(sea, ["library", "list"], { env });
  assert.match(cli.stdout, /Default/);
  console.log("PASS: quitting Electron leaves the daemon usable by CLI");

  const portFile = join(dataDir, "daemon.port");
  const deadline = Date.now() + idleTimeoutMs * 2 + 15_000;
  while (Date.now() < deadline) {
    const listening = await new Promise((resolve) => {
      const socket = connect(port, "127.0.0.1");
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => resolve(false));
    });
    if (!listening && !existsSync(portFile)) break;
    await delay(500);
  }
  assert.ok(!existsSync(portFile), "Daemon did not exit after idle timeout");
  console.log("PASS: backend exits after the configured idle timeout once the shell is closed");
} finally {
  // After a failed check: close() can wait on the daemon's copy of its pipes, so end Electron directly.
  if (application) application.process().kill();
  try {
    await fetch(`${origin}/shutdown`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(1000),
    });
  } catch (error) {
    console.log(`Cleanup: test daemon unavailable (${error.message})`);
  }
  await delay(500);
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
