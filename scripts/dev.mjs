import "dotenv/config";
import { spawn, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const children = new Set();
let stopping = false;
let exitCode = 0;
let forceTimer;

function terminate(child, signal) {
  if (child.pid == null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") console.error(error);
  }
}

function stop(code) {
  if (stopping) return;
  stopping = true;
  exitCode = code;
  for (const child of children) terminate(child, "SIGTERM");
  forceTimer = setTimeout(() => {
    for (const child of children) terminate(child, "SIGKILL");
  }, 5000);
  forceTimer.unref();
}

function start(name, args, cwd) {
  const child = spawn(process.execPath, args, {
    cwd,
    stdio: "inherit",
    detached: process.platform !== "win32",
  });
  children.add(child);
  child.on("error", (error) => {
    console.error(`${name}: ${error.message}`);
    stop(1);
  });
  child.on("close", (code) => {
    children.delete(child);
    if (!stopping) stop(code ?? 1);
    if (children.size === 0) {
      clearTimeout(forceTimer);
      process.exitCode = exitCode;
    }
  });
}

process.on("SIGINT", () => stop(130));
process.on("SIGTERM", () => stop(143));
start("backend", [join(root, "node_modules/tsx/dist/cli.mjs"), "--watch", "src/DevServer.ts"], root);
start(
  "frontend",
  [join(root, "frontend/node_modules/vite/bin/vite.js"), "--strictPort", "--clearScreen", "false"],
  join(root, "frontend"),
);
