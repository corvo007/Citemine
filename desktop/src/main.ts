import { app, BrowserWindow, dialog, Menu, session } from "electron";
import { connectBackend } from "./backend.js";
import { guardNavigation } from "./navigation.js";
import { mkdirSync } from "node:fs";

app.setName("CiteMine");
const profile = app.commandLine.getSwitchValue("user-data-dir");
if (profile.length > 0) {
  mkdirSync(profile, { recursive: true });
  app.setPath("userData", profile);
}
let window: BrowserWindow | null = null;
let opening: Promise<void> | undefined;

async function openWindow(): Promise<void> {
  if (window != null) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return;
  }
  if (opening != null) return opening;
  opening = createWindow()
    .catch((error: unknown) => {
      dialog.showErrorBox("CiteMine 启动失败", error instanceof Error ? error.message : String(error));
      app.quit();
    })
    .finally(() => {
      opening = undefined;
    });
  return opening;
}

async function createWindow(): Promise<void> {
  const origin = await connectBackend();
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
    window = null;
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
      await openWindow();
    })
    .catch((error: unknown) => {
      dialog.showErrorBox("CiteMine 启动失败", String(error));
      app.quit();
    });
}
