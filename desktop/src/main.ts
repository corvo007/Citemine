import { app, BrowserWindow, dialog, Menu, powerMonitor, session, shell } from "electron";
import { connectBackend, BackendStartupError } from "./backend.js";
import { guardNavigation } from "./navigation.js";
import { mkdirSync } from "node:fs";
import { z } from "zod";

app.setName("CiteMine");
const profile = app.commandLine.getSwitchValue("user-data-dir");
if (profile.length > 0) {
  mkdirSync(profile, { recursive: true });
  app.setPath("userData", profile);
}
let window: BrowserWindow | null = null;
let windowOrigin = "";
let opening: Promise<void> | undefined;
let recovering: Promise<void> | undefined;

/** Chromium's ERR_ABORTED: a newer navigation replaced this one; not a backend failure. */
const ERR_ABORTED = -3;
const abortedLoadSchema = z.object({ code: z.literal("ERR_ABORTED") });

async function showStartupError(error: unknown): Promise<void> {
  console.error("CiteMine startup failed", error);
  const result = await dialog.showMessageBox({
    type: "error",
    title: "无法打开 CiteMine",
    message:
      error instanceof BackendStartupError ? error.message : "CiteMine 暂时无法打开，请重试，或查看日志了解详细原因。",
    buttons: ["好", "查看日志"],
    defaultId: 0,
    cancelId: 0,
  });
  if (result.response === 1) await shell.openPath(app.getPath("logs"));
}

async function openWindow(): Promise<void> {
  if (window != null) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return;
  }
  if (opening != null) return opening;
  opening = createWindow()
    .catch(async (error: unknown) => {
      await showStartupError(error);
      app.quit();
    })
    .finally(() => {
      opening = undefined;
    });
  return opening;
}

/**
 * The daemon may have exited while the window stayed open (idle shutdown, crash, system sleep).
 * Re-run the bootstrap, which restarts it if needed, then reload the page when it failed to load or
 * now talks to a new daemon process. Concurrent triggers share one attempt, so a reload that fails
 * again cannot loop; the user retries from 视图 → 重新加载.
 */
function recover(target: BrowserWindow, url: string, failed: boolean): Promise<void> {
  recovering ??= (async () => {
    try {
      const backend = await connectBackend();
      if (target.isDestroyed()) return;
      if (backend.origin !== windowOrigin) {
        // The daemon came back on another port: the window's navigation guard is bound to the old origin.
        target.destroy();
        window = null;
        await openWindow();
        return;
      }
      if (!failed && !backend.started) return;
      await target.loadURL(URL.parse(url)?.origin === backend.origin ? url : backend.origin);
    } catch (error) {
      if (abortedLoadSchema.safeParse(error).success) return;
      console.error("CiteMine backend recovery failed", error);
      await showStartupError(error);
    }
  })().finally(() => {
    recovering = undefined;
  });
  return recovering;
}

async function createWindow(): Promise<void> {
  const { origin } = await connectBackend();
  windowOrigin = origin;
  const canWriteClipboard = (permission: string, url: string): boolean =>
    permission === "clipboard-sanitized-write" && URL.parse(url)?.origin === origin;
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(details.isMainFrame && canWriteClipboard(permission, details.requestingUrl));
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    canWriteClipboard(permission, requestingOrigin),
  );
  const next = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: "CiteMine",
    backgroundColor: "#fafaf9",
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false },
  });
  window = next;
  guardNavigation(next.webContents, origin);
  next.on("closed", () => {
    if (window === next) window = null;
  });
  next.once("ready-to-show", () => next.show());
  next.webContents.on("render-process-gone", (_event, details) => {
    console.error("CiteMine renderer exited", details);
    if (details.reason !== "clean-exit") {
      dialog.showErrorBox("CiteMine 页面已停止", "请重新打开窗口。后端任务会继续运行。");
      next.close();
    }
  });
  await next.loadURL(origin);
  // After the first load: a failed first load is reported by openWindow instead.
  next.webContents.on("did-fail-load", (_event, errorCode, _description, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === ERR_ABORTED || URL.parse(validatedURL)?.origin !== origin) return;
    void recover(next, validatedURL, true);
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    void app.whenReady().then(openWindow);
  });
  app.on("activate", () => {
    void app.whenReady().then(openWindow);
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app
    .whenReady()
    .then(async () => {
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
          { role: "fileMenu" },
          { role: "editMenu" },
          {
            label: "视图",
            submenu: [
              { role: "reload" },
              { role: "toggleDevTools" },
              { type: "separator" },
              { role: "resetZoom" },
              { role: "zoomIn" },
              { role: "zoomOut" },
              { role: "togglefullscreen" },
            ],
          },
          { role: "windowMenu" },
        ]),
      );
      powerMonitor.on("resume", () => {
        if (window != null && !window.isDestroyed()) void recover(window, window.webContents.getURL(), false);
      });
      await openWindow();
    })
    .catch(async (error: unknown) => {
      await showStartupError(error);
      app.quit();
    });
}
