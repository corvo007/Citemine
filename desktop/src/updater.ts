import { app, dialog, shell, type BrowserWindow } from "electron";
import electronUpdater from "electron-updater";
import { z } from "zod";
import { stopDaemonIfIdle, type DaemonLocation } from "./daemonStop.js";
import type { ShellLanguage } from "./menu.js";

const { autoUpdater } = electronUpdater;

const REPO_URL_PREFIX = "https://github.com/corvo007/Citemine/";
const RELEASES_URL = "https://github.com/corvo007/Citemine/releases";
const STARTUP_CHECK_DELAY_MS = 10_000;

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

export type UpdateCheckOrigin = "startup" | "menu" | "page";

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
    availableMacMessage: (version: string) =>
      `CiteMine v${version} 已发布。请前往 GitHub Releases 下载最新版本安装包。`,
    downloadPageBtn: "前往下载页",
    laterBtn: "稍后",
    downloadedTitle: "更新已准备就绪",
    downloadedMessage: (version: string) =>
      `CiteMine v${version} 已下载完成。可立即重启并安装更新，或在下次无后台任务时退出应用自动安装。`,
    installNowBtn: "立即重启并更新",
    installLaterBtn: "退出时安装",
    busyTitle: "暂无法安装更新",
    busyMessage: "后台仍有研究或文献入库任务正在运行，请等待任务完成后再重启安装更新。",
    stopFailedTitle: "暂无法安装更新",
    stopFailedMessage: "无法确认 CiteMine 后台服务已完全停止，已取消本次安装。请稍后重试或手动退出后安装。",
    installFailedTitle: "启动更新安装失败",
    installFailedMessage: (detail: string) => `无法启动更新安装程序：${detail}`,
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
      `CiteMine v${version} has been downloaded. Restart now to install, or install automatically when you quit with no background tasks running.`,
    installNowBtn: "Restart & Update",
    installLaterBtn: "Install on Quit",
    busyTitle: "Update postponed",
    busyMessage: "Background research or ingestion tasks are still running. Wait for them to finish before installing.",
    stopFailedTitle: "Update postponed",
    stopFailedMessage:
      "Could not confirm that the CiteMine background service has stopped. The update was postponed; try again shortly.",
    installFailedTitle: "Update failed to start",
    installFailedMessage: (detail: string) => `Could not launch the update installer: ${detail}`,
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

export interface DesktopUpdater {
  scheduleStartupCheck: () => void;
  checkForUpdates: (opts?: { origin?: UpdateCheckOrigin }) => Promise<DesktopUpdateState>;
  getState: () => DesktopUpdateState;
  installUpdate: () => Promise<DesktopInstallResult>;
  handleBeforeQuit: (event: Electron.Event) => void;
  isQuitting: () => boolean;
}

export function createDesktopUpdater(deps: {
  getWindow: () => BrowserWindow | null;
  getDaemonLocation: () => DaemonLocation | null;
  getLanguage: () => ShellLanguage;
  recoverBackend: () => Promise<void>;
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

  let activeCheckOrigin: UpdateCheckOrigin | null = null;
  let startupScheduled = false;
  let promptedMacVersion: string | null = null;
  let promptedDownloadedVersion: string | null = null;
  let lastProgressBroadcast = 0;
  let installingNow = false;
  let installStarted = false;
  let quitPrepState: "idle" | "running" | "done" = "idle";

  const getState = (): DesktopUpdateState => state;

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

  const launchQuitAndInstall = (
    isSilent: boolean,
    isForceRunAfter: boolean,
  ): { ok: true } | { ok: false; detail: string } => {
    let syncError: unknown = null;
    const onSyncError = (err: unknown): void => {
      syncError = err;
    };
    autoUpdater.once("error", onSyncError);
    try {
      autoUpdater.quitAndInstall(isSilent, isForceRunAfter);
    } catch (err) {
      syncError = err;
    } finally {
      autoUpdater.removeListener("error", onSyncError);
    }
    if (syncError != null) {
      const detail = syncError instanceof Error ? syncError.message : String(syncError);
      return { ok: false, detail };
    }
    return { ok: true };
  };

  const installUpdate = async (): Promise<DesktopInstallResult> => {
    if (!canAutoInstall || state.status !== "downloaded") {
      return { ok: false, message: "No downloaded update is ready to install." };
    }
    if (installingNow || installStarted || quitPrepState === "running") {
      return { ok: false, message: "Update installation is already in progress." };
    }
    installingNow = true;
    try {
      const stopOutcome = await stopDaemonIfIdle(deps.getDaemonLocation());
      const copy = MESSAGES[deps.getLanguage()];
      if (stopOutcome.kind === "busy") {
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
      if (stopOutcome.kind === "failed") {
        console.warn("CiteMine auto-updater: daemon stop failed before install:", stopOutcome.reason);
        await showMessageBox({
          type: "warning",
          title: copy.stopFailedTitle,
          message: copy.stopFailedMessage,
          buttons: [copy.okBtn],
          defaultId: 0,
          cancelId: 0,
        });
        return { ok: false, message: copy.stopFailedMessage };
      }

      installStarted = true;
      app.releaseSingleInstanceLock();
      // Silent upgrade + force relaunch matches the "Restart & Update" button and the verified /S NSIS path.
      // BaseUpdater.quitAndInstall runs install() synchronously and schedules app.quit() via setImmediate().
      const launched = launchQuitAndInstall(true, true);
      if (!launched.ok) {
        installStarted = false;
        console.warn("CiteMine auto-updater: quitAndInstall failed synchronously:", launched.detail);
        if (!app.requestSingleInstanceLock()) {
          app.quit();
          return { ok: false, message: launched.detail };
        }
        setState({ status: "downloaded", percent: 100, message: null });
        void deps.recoverBackend();
        const res = await showMessageBox({
          type: "error",
          title: copy.installFailedTitle,
          message: copy.installFailedMessage(launched.detail),
          buttons: [copy.okBtn, copy.downloadPageBtn],
          defaultId: 0,
          cancelId: 0,
        });
        if (res.response === 1) await openAllowedReleaseUrl(state.releaseUrl);
        return { ok: false, message: copy.installFailedMessage(launched.detail) };
      }
      return { ok: true };
    } finally {
      installingNow = false;
    }
  };

  const handleBeforeQuit = (event: Electron.Event): void => {
    if (!canAutoInstall || state.status !== "downloaded" || installStarted || quitPrepState === "done") {
      return;
    }
    event.preventDefault();
    if (quitPrepState === "running") {
      return;
    }
    quitPrepState = "running";
    void (async () => {
      try {
        const outcome = await stopDaemonIfIdle(deps.getDaemonLocation());
        if (outcome.kind === "stopped") {
          quitPrepState = "done";
          installStarted = true;
          const launched = launchQuitAndInstall(true, false);
          if (!launched.ok) {
            console.warn("CiteMine auto-updater: install on quit failed, exiting normally:", launched.detail);
            setImmediate(() => app.quit());
          }
          return;
        }
        if (outcome.kind === "busy") {
          console.warn("CiteMine auto-updater: postponing install on quit because background tasks are running");
        } else {
          console.warn(`CiteMine auto-updater: postponing install on quit (${outcome.reason})`);
        }
      } catch (err) {
        console.warn("CiteMine auto-updater: unexpected error while preparing quit install:", err);
      }
      quitPrepState = "done";
      setImmediate(() => app.quit());
    })();
  };

  if (!disabled) {
    autoUpdater.autoDownload = !isMac;
    // Controlled explicitly in handleBeforeQuit after confirming the daemon is idle and stopped.
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowPrerelease = false;

    autoUpdater.on("checking-for-update", () => {
      setState({ status: "checking", percent: null, message: null });
    });

    autoUpdater.on("update-available", (info) => {
      const version = info.version;
      const releaseUrl = releaseUrlForVersion(version);
      const origin = activeCheckOrigin;
      if (isMac) activeCheckOrigin = null;
      setState({
        status: isMac ? "available" : "downloading",
        latestVersion: version,
        percent: isMac ? null : 0,
        releaseUrl,
        message: null,
      });
      if (isMac && (origin === "menu" || promptedMacVersion !== version)) {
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
      const origin = activeCheckOrigin;
      activeCheckOrigin = null;
      setState({
        status: "not-available",
        latestVersion: info.version ?? app.getVersion(),
        percent: null,
        message: null,
      });
      if (origin === "menu") {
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
      activeCheckOrigin = null;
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
      // Synchronous quitAndInstall errors are handled directly by launchQuitAndInstall.
      if (installStarted) return;
      const origin = activeCheckOrigin;
      activeCheckOrigin = null;
      console.warn("CiteMine auto-updater error:", detail);
      if (origin === "menu" || origin === "page") {
        setState({ status: "error", percent: null, message: detail });
      } else {
        setState({ status: "idle", percent: null, message: null });
      }
      if (origin === "menu") {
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

  const checkForUpdates = async (opts: { origin?: UpdateCheckOrigin } = {}): Promise<DesktopUpdateState> => {
    const origin = opts.origin ?? "startup";
    if (disabled) {
      if (origin === "menu") {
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
      if (origin !== "startup") activeCheckOrigin = origin;
      return state;
    }
    if (state.status === "downloaded") {
      if (origin === "menu" && state.latestVersion != null) {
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

    activeCheckOrigin = origin;
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.warn("CiteMine auto-updater check rejected:", detail);
      const currentStatus = getState().status;
      if (origin === "menu" || origin === "page") {
        if (currentStatus !== "error") {
          setState({ status: "error", percent: null, message: detail });
        }
      } else if (currentStatus === "checking") {
        setState({ status: "idle", percent: null, message: null });
      }
      activeCheckOrigin = null;
    }
    return state;
  };

  return {
    scheduleStartupCheck: () => {
      if (disabled || startupScheduled) return;
      startupScheduled = true;
      const timer = setTimeout(() => {
        void checkForUpdates({ origin: "startup" });
      }, STARTUP_CHECK_DELAY_MS);
      timer.unref();
    },
    checkForUpdates,
    getState,
    installUpdate,
    handleBeforeQuit,
    isQuitting: () => quitPrepState === "running" || installStarted,
  };
}
