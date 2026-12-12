import { app, dialog, shell, type BrowserWindow } from "electron";
import electronUpdater from "electron-updater";
import { z } from "zod";
import type { ShellLanguage } from "./menu.js";

const { autoUpdater } = electronUpdater;

const REPO_URL_PREFIX = "https://github.com/corvo007/Citemine/";
const RELEASES_URL = "https://github.com/corvo007/Citemine/releases";
const STARTUP_CHECK_DELAY_MS = 10_000;
const SHUTDOWN_TIMEOUT_MS = 3_000;
const DAEMON_EXIT_POLL_MS = 200;
const DAEMON_EXIT_WAIT_MS = 5_000;

export const desktopUpdateStateSchema = z.object({
  status: z.enum(["idle", "checking", "available", "downloading", "downloaded", "not-available", "error", "disabled"]),
  currentVersion: z.string().min(1),
  latestVersion: z.string().min(1).nullable(),
  percent: z.number().min(0).max(100).nullable(),
  releaseUrl: z.string().url(),
  canAutoInstall: z.boolean(),
  message: z.string().nullable(),
});
export type DesktopUpdateState = z.infer<typeof desktopUpdateStateSchema>;

export interface DesktopInstallResult {
  ok: boolean;
  busy?: boolean;
  message?: string;
}

const MESSAGES = {
  zh: {
    upToDateTitle: "当前已是最新版本",
    upToDateMessage: (version: string) => `CiteMine v${version} 已是最新版本。`,
    availableTitle: "发现新版本",
    availableMacMessage: (version: string) => `CiteMine v${version} 已发布。请前往 GitHub Releases 下载最新版本安装包。`,
    downloadPageBtn: "前往下载页",
    laterBtn: "稍后",
    downloadedTitle: "更新已准备就绪",
    downloadedMessage: (version: string) =>
      `CiteMine v${version} 已下载完成。可立即重启并安装更新，或在下次退出应用时自动安装。`,
    installNowBtn: "立即重启并更新",
    installLaterBtn: "退出时安装",
    busyTitle: "暂无法安装更新",
    busyMessage: "后台仍有研究或文献入库任务正在运行，请等待任务完成后再重启安装更新。",
    errorTitle: "检查更新失败",
    errorMessage: (detail: string) => `无法检查更新：${detail}`,
    disabledTitle: "当前构建不支持自动更新",
    disabledMessage: "开发或未打包模式不支持自动更新，请前往 GitHub Releases 查看最新版本。",
    okBtn: "确定",
  },
  en: {
    upToDateTitle: "You're up to date",
    upToDateMessage: (version: string) => `CiteMine v${version} is the latest version.`,
    availableTitle: "Update available",
    availableMacMessage: (version: string) =>
      `CiteMine v${version} is available. Open GitHub Releases to download the latest installer.`,
    downloadPageBtn: "Open Download Page",
    laterBtn: "Later",
    downloadedTitle: "Update ready to install",
    downloadedMessage: (version: string) =>
      `CiteMine v${version} has been downloaded. Restart now to install, or install automatically when you quit.`,
    installNowBtn: "Restart & Update",
    installLaterBtn: "Install on Quit",
    busyTitle: "Update postponed",
    busyMessage: "Background research or ingestion tasks are still running. Wait for them to finish before installing.",
    errorTitle: "Update check failed",
    errorMessage: (detail: string) => `Could not check for updates: ${detail}`,
    disabledTitle: "Auto-update unavailable",
    disabledMessage: "Auto-update is only active in packaged releases. Visit GitHub Releases to check manually.",
    okBtn: "OK",
  },
} as const;

function releaseUrlForVersion(version: string | null): string {
  if (version == null || version.length === 0) return RELEASES_URL;
  const tag = version.startsWith("v") ? version : `v${version}`;
  return `https://github.com/corvo007/Citemine/releases/tag/${encodeURIComponent(tag)}`;
}

async function openAllowedReleaseUrl(url: string): Promise<void> {
  const safeUrl = url.startsWith(REPO_URL_PREFIX) ? url : RELEASES_URL;
  await shell.openExternal(safeUrl);
}

async function waitForDaemonExit(origin: string): Promise<void> {
  const deadline = Date.now() + DAEMON_EXIT_WAIT_MS;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(500) });
      if (!res.ok) return;
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, DAEMON_EXIT_POLL_MS));
  }
}

export interface DesktopUpdater {
  scheduleStartupCheck: () => void;
  checkForUpdates: (opts?: { manual?: boolean }) => Promise<DesktopUpdateState>;
  getState: () => DesktopUpdateState;
  installUpdate: () => Promise<DesktopInstallResult>;
  prepareBeforeQuit: () => Promise<void>;
}

export function createDesktopUpdater(deps: {
  getWindow: () => BrowserWindow | null;
  getWindowOrigin: () => string;
  getLanguage: () => ShellLanguage;
}): DesktopUpdater {
  const isMac = process.platform === "darwin";
  const disabled = !app.isPackaged || process.env["CITEMINE_DISABLE_AUTO_UPDATE"] === "1";
  const canAutoInstall = !isMac && !disabled;

  let state: DesktopUpdateState = desktopUpdateStateSchema.parse({
    status: disabled ? "disabled" : "idle",
    currentVersion: app.getVersion(),
    latestVersion: null,
    percent: null,
    releaseUrl: RELEASES_URL,
    canAutoInstall,
    message: null,
  });

  let manualRequest = false;
  let startupScheduled = false;
  let promptedMacVersion: string | null = null;
  let promptedDownloadedVersion: string | null = null;
  let lastProgressBroadcast = 0;

  const setState = (patch: Partial<DesktopUpdateState>): void => {
    state = desktopUpdateStateSchema.parse({ ...state, ...patch });
    const win = deps.getWindow();
    if (win != null && !win.isDestroyed()) {
      win.webContents.send("citemine:update-state", state);
    }
  };

  const showMessageBox = async (options: Electron.MessageBoxOptions): Promise<Electron.MessageBoxReturnValue> => {
    const win = deps.getWindow();
    if (win != null && !win.isDestroyed()) {
      return dialog.showMessageBox(win, options);
    }
    return dialog.showMessageBox(options);
  };

  const stopDaemonIfIdle = async (): Promise<"stopped" | "busy"> => {
    const origin = deps.getWindowOrigin();
    if (origin.length === 0) return "stopped";
    try {
      const res = await fetch(`${origin}/shutdown/idle`, {
        method: "POST",
        signal: AbortSignal.timeout(SHUTDOWN_TIMEOUT_MS),
      });
      if (res.status === 409) return "busy";
      if (res.ok) {
        await waitForDaemonExit(origin);
      }
      return "stopped";
    } catch {
      return "stopped";
    }
  };

  const installUpdate = async (): Promise<DesktopInstallResult> => {
    if (!canAutoInstall || state.status !== "downloaded") {
      return { ok: false, message: "No downloaded update is ready to install." };
    }
    const stopOutcome = await stopDaemonIfIdle();
    if (stopOutcome === "busy") {
      const copy = MESSAGES[deps.getLanguage()];
      await showMessageBox({
        type: "warning",
        title: copy.busyTitle,
        message: copy.busyMessage,
        buttons: [copy.okBtn],
        defaultId: 0,
        cancelId: 0,
      });
      return { ok: false, busy: true, message: copy.busyMessage };
    }
    app.releaseSingleInstanceLock();
    setImmediate(() => {
      autoUpdater.quitAndInstall(false, true);
    });
    return { ok: true };
  };

  if (!disabled) {
    autoUpdater.autoDownload = !isMac;
    autoUpdater.autoInstallOnAppQuit = !isMac;
    autoUpdater.allowPrerelease = false;

    autoUpdater.on("checking-for-update", () => {
      setState({ status: "checking", percent: null, message: null });
    });

    autoUpdater.on("update-available", (info) => {
      const version = info.version;
      const releaseUrl = releaseUrlForVersion(version);
      const wasManual = manualRequest;
      manualRequest = false;
      setState({
        status: isMac ? "available" : "downloading",
        latestVersion: version,
        percent: isMac ? null : 0,
        releaseUrl,
        message: null,
      });
      if (isMac && (wasManual || promptedMacVersion !== version)) {
        promptedMacVersion = version;
        const copy = MESSAGES[deps.getLanguage()];
        void showMessageBox({
          type: "info",
          title: copy.availableTitle,
          message: copy.availableMacMessage(version),
          buttons: [copy.downloadPageBtn, copy.laterBtn],
          defaultId: 0,
          cancelId: 1,
        }).then((res) => {
          if (res.response === 0) void openAllowedReleaseUrl(releaseUrl);
        });
      }
    });

    autoUpdater.on("update-not-available", (info) => {
      const wasManual = manualRequest;
      manualRequest = false;
      setState({
        status: "not-available",
        latestVersion: info.version ?? app.getVersion(),
        percent: null,
        message: null,
      });
      if (wasManual) {
        const copy = MESSAGES[deps.getLanguage()];
        void showMessageBox({
          type: "info",
          title: copy.upToDateTitle,
          message: copy.upToDateMessage(app.getVersion()),
          buttons: [copy.okBtn],
          defaultId: 0,
          cancelId: 0,
        });
      }
    });

    autoUpdater.on("download-progress", (progress) => {
      const now = Date.now();
      const rounded = Math.max(0, Math.min(100, Math.round(progress.percent)));
      if (now - lastProgressBroadcast < 400 && rounded < 100) return;
      lastProgressBroadcast = now;
      setState({ status: "downloading", percent: rounded });
    });

    autoUpdater.on("update-downloaded", (info) => {
      const version = info.version;
      const releaseUrl = releaseUrlForVersion(version);
      manualRequest = false;
      setState({
        status: "downloaded",
        latestVersion: version,
        percent: 100,
        releaseUrl,
        message: null,
      });
      if (promptedDownloadedVersion !== version) {
        promptedDownloadedVersion = version;
        const copy = MESSAGES[deps.getLanguage()];
        void showMessageBox({
          type: "info",
          title: copy.downloadedTitle,
          message: copy.downloadedMessage(version),
          buttons: [copy.installNowBtn, copy.installLaterBtn],
          defaultId: 0,
          cancelId: 1,
        }).then((res) => {
          if (res.response === 0) void installUpdate();
        });
      }
    });

    autoUpdater.on("error", (err) => {
      const detail = err instanceof Error ? err.message : String(err);
      const wasManual = manualRequest;
      manualRequest = false;
      console.warn("CiteMine auto-updater error:", detail);
      setState({ status: "error", percent: null, message: detail });
      if (wasManual) {
        const copy = MESSAGES[deps.getLanguage()];
        void showMessageBox({
          type: "error",
          title: copy.errorTitle,
          message: copy.errorMessage(detail),
          buttons: [copy.okBtn, copy.downloadPageBtn],
          defaultId: 0,
          cancelId: 0,
        }).then((res) => {
          if (res.response === 1) void openAllowedReleaseUrl(RELEASES_URL);
        });
      }
    });
  }

  const checkForUpdates = async (opts: { manual?: boolean } = {}): Promise<DesktopUpdateState> => {
    const manual = opts.manual === true;
    if (disabled) {
      if (manual) {
        const copy = MESSAGES[deps.getLanguage()];
        const res = await showMessageBox({
          type: "info",
          title: copy.disabledTitle,
          message: copy.disabledMessage,
          buttons: [copy.okBtn, copy.downloadPageBtn],
          defaultId: 0,
          cancelId: 0,
        });
        if (res.response === 1) await openAllowedReleaseUrl(RELEASES_URL);
      }
      return state;
    }

    if (state.status === "checking" || state.status === "downloading") {
      return state;
    }
    if (state.status === "downloaded") {
      if (manual && state.latestVersion != null) {
        const copy = MESSAGES[deps.getLanguage()];
        const res = await showMessageBox({
          type: "info",
          title: copy.downloadedTitle,
          message: copy.downloadedMessage(state.latestVersion),
          buttons: [copy.installNowBtn, copy.installLaterBtn],
          defaultId: 0,
          cancelId: 1,
        });
        if (res.response === 0) await installUpdate();
      }
      return state;
    }

    manualRequest = manual;
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      if (state.status !== "error") {
        setState({ status: "error", percent: null, message: detail });
      }
      manualRequest = false;
    }
    return state;
  };

  return {
    scheduleStartupCheck: () => {
      if (disabled || startupScheduled) return;
      startupScheduled = true;
      const timer = setTimeout(() => {
        void checkForUpdates({ manual: false });
      }, STARTUP_CHECK_DELAY_MS);
      timer.unref();
    },
    checkForUpdates,
    getState: () => state,
    installUpdate,
    prepareBeforeQuit: async () => {
      if (canAutoInstall && process.platform === "win32" && state.status === "downloaded") {
        await stopDaemonIfIdle();
      }
    },
  };
}
