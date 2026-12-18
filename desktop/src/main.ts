import { app, BrowserWindow, dialog, ipcMain, Menu, powerMonitor, session, shell } from "electron";
import { connectBackend, BackendStartupError } from "./backend.js";
import { guardNavigation } from "./navigation.js";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { applicationMenu, shellLanguage, type ShellLanguage } from "./menu.js";
import { loadingPage } from "./loading.js";
import { createDesktopUpdater, type DesktopUpdater } from "./updater.js";

app.setName("CiteMine");
const profile = app.commandLine.getSwitchValue("user-data-dir");
if (profile.length > 0) {
  mkdirSync(profile, { recursive: true });
  app.setPath("userData", profile);
} else {
  // Keep Chromium's userData separate from CiteMine's default data directory (`citemine`)
  // so case-insensitive APFS/NTFS filesystems never mix browser caches with app.db/lancedb.
  const shellUserData = join(app.getPath("appData"), "CiteMine-Shell");
  mkdirSync(shellUserData, { recursive: true });
  app.setPath("userData", shellUserData);
}
let window: BrowserWindow | null = null;
let windowOrigin = "";
let windowDataDir = "";
let currentLanguage: ShellLanguage = "en";
let updater: DesktopUpdater | null = null;
let opening: Promise<void> | undefined;
let recovering: Promise<void> | undefined;

function applyShellMenu(language: ShellLanguage): void {
  currentLanguage = language;
  Menu.setApplicationMenu(
    applicationMenu(language, {
      onCheckForUpdates: () => {
        void updater?.checkForUpdates({ origin: "menu" });
      },
    }),
  );
}

/** Chromium's ERR_ABORTED: a newer navigation replaced this one; not a backend failure. */
const ERR_ABORTED = -3;
const abortedLoadSchema = z.object({ code: z.literal("ERR_ABORTED") });

async function showStartupError(error: unknown): Promise<void> {
  console.error("CiteMine startup failed", error);
  const result = await dialog.showMessageBox({
    type: "error",
    title: "Unable to open CiteMine",
    message:
      error instanceof BackendStartupError
        ? error.message
        : "Unable to open CiteMine. Try again, or choose View Logs for details.",
    buttons: ["OK", "View Logs"],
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
 * again cannot loop; the user retries from View → Reload.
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
      windowDataDir = backend.dataDir;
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
  const next = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: "CiteMine",
    backgroundColor: "#fafaf9",
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      preload: join(import.meta.dirname, "preload.cjs"),
    },
  });
  window = next;
  next.on("closed", () => {
    if (window === next) window = null;
  });
  next.once("ready-to-show", () => next.show());
  // Menus in the page's language: the one it shows at each load (<html lang>), and each switch it reports (preload.cts).
  next.webContents.on("did-finish-load", () => {
    next.webContents
      .executeJavaScript("document.documentElement.lang")
      .then((language: unknown) => applyShellMenu(shellLanguage([language])))
      .catch((error: unknown) => console.warn("CiteMine could not read the page language", error));
  });
  // The window answers the click at once: the service takes seconds to start, about 20 s on a first launch.
  await next.loadURL(loadingPage(shellLanguage(app.getPreferredSystemLanguages())));
  const { origin, dataDir } = await connectBackend().catch((error: unknown) => {
    next.destroy();
    throw error;
  });
  if (next.isDestroyed()) return;
  windowOrigin = origin;
  windowDataDir = dataDir;
  const canWriteClipboard = (permission: string, url: string): boolean =>
    permission === "clipboard-sanitized-write" && URL.parse(url)?.origin === origin;
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(details.isMainFrame && canWriteClipboard(permission, details.requestingUrl));
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    canWriteClipboard(permission, requestingOrigin),
  );
  guardNavigation(next.webContents, origin);
  next.webContents.on("render-process-gone", (_event, details) => {
    console.error("CiteMine renderer exited", details);
    if (details.reason !== "clean-exit") {
      dialog.showErrorBox(
        "CiteMine page stopped",
        "Reopen the window to continue. Background tasks will keep running.",
      );
      next.close();
    }
  });
  await next.loadURL(origin);
  updater?.scheduleStartupCheck();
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
    if (updater?.isQuitting() === true) return;
    void app.whenReady().then(openWindow);
  });
  app.on("activate", () => {
    if (updater?.isQuitting() === true) return;
    void app.whenReady().then(openWindow);
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app
    .whenReady()
    .then(async () => {
      updater = createDesktopUpdater({
        getWindow: () => window,
        getDaemonLocation: () =>
          windowOrigin.length > 0 && windowDataDir.length > 0
            ? { origin: windowOrigin, portFile: join(windowDataDir, "daemon.port") }
            : null,
        getLanguage: () => currentLanguage,
        recoverBackend: async () => {
          if (window != null && !window.isDestroyed()) {
            await recover(window, window.webContents.getURL(), true);
          }
        },
      });
      applyShellMenu(shellLanguage(app.getPreferredSystemLanguages()));
      const isTrustedPageEvent = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean => {
        const fromMainFrame =
          window != null && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame;
        return fromMainFrame && URL.parse(event.senderFrame?.url ?? "")?.origin === windowOrigin;
      };
      ipcMain.on("citemine:language-changed", (event, language: unknown) => {
        if (!isTrustedPageEvent(event)) return;
        applyShellMenu(shellLanguage([language]));
      });
      ipcMain.handle("citemine:get-update-state", (event) => {
        if (!isTrustedPageEvent(event) || updater == null) return null;
        return updater.getState();
      });
      ipcMain.handle("citemine:check-for-updates", async (event) => {
        if (!isTrustedPageEvent(event) || updater == null) return null;
        return updater.checkForUpdates({ origin: "page" });
      });
      ipcMain.handle("citemine:install-update", async (event) => {
        if (!isTrustedPageEvent(event) || updater == null) return { ok: false };
        return updater.installUpdate();
      });
      app.on("before-quit", (event) => {
        updater?.handleBeforeQuit(event);
      });
      ipcMain.handle("citemine:pick-directory", async (event, defaultPath: unknown): Promise<string | null> => {
        if (!isTrustedPageEvent(event) || window == null) return null;
        const parsedPath = z.string().min(1).safeParse(defaultPath);
        const result = await dialog.showOpenDialog(window, {
          properties: ["openDirectory", "createDirectory"],
          ...(parsedPath.success ? { defaultPath: parsedPath.data } : {}),
        });
        if (result.canceled || result.filePaths.length === 0) return null;
        return result.filePaths[0] ?? null;
      });
      ipcMain.handle("citemine:restart-app", async (event): Promise<void> => {
        if (!isTrustedPageEvent(event)) return;
        // Ask the current daemon to shut down cleanly if idle so it flushes SQLite WAL and frees port 3000.
        if (windowOrigin.length > 0) {
          try {
            await fetch(`${windowOrigin}/shutdown/idle`, {
              method: "POST",
              signal: AbortSignal.timeout(2_500),
            });
          } catch {
            /* daemon may already be stopping or busy; proceed with relaunch */
          }
        }
        // Release the single-instance lock before relaunching so the new instance never exits on a race.
        app.releaseSingleInstanceLock();
        const appImage = process.platform === "linux" ? process.env["APPIMAGE"] : undefined;
        setImmediate(() => {
          if (appImage != null && appImage.length > 0) {
            app.relaunch({ execPath: appImage, args: process.argv.slice(1) });
          } else {
            app.relaunch();
          }
          app.exit(0);
        });
      });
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
