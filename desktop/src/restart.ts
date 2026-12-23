import { app, dialog, type BrowserWindow } from "electron";
import { stopDaemonIfIdle, type DaemonLocation } from "./daemonStop.js";
import type { ShellLanguage } from "./menu.js";

export interface DesktopRestartResult {
  ok: boolean;
  busy?: boolean;
  message?: string;
}

const MESSAGES = {
  zh: {
    busyTitle: "暂无法重启应用",
    busyMessage: "后台仍有研究、文献入库或模型下载任务正在运行，请等待任务完成后再重启以使数据目录生效。",
    stopFailedTitle: "暂无法重启应用",
    stopFailedMessage:
      "无法确认 CiteMine 后台服务已完全停止，已取消本次重启（否则新窗口会继续连接旧服务）。请稍后重试或手动退出后重新打开。",
    okBtn: "确定",
  },
  en: {
    busyTitle: "Restart postponed",
    busyMessage:
      "Background research, ingestion, or model download tasks are still running. Wait for them to finish before restarting so the new data directory takes effect.",
    stopFailedTitle: "Restart postponed",
    stopFailedMessage:
      "Could not confirm that the CiteMine background service has stopped. Restart was postponed so the new window does not reconnect to the old service; try again shortly or quit and reopen manually.",
    okBtn: "OK",
  },
} as const;

export interface AppRestarter {
  restartApp: () => Promise<DesktopRestartResult>;
}

/**
 * Stops the daemon cleanly only when idle (waiting for `daemon.port` to disappear) before
 * relaunching the desktop shell, so a data-directory switch never reconnects to the old daemon.
 */
export function createAppRestarter(deps: {
  getWindow: () => BrowserWindow | null;
  getDaemonLocation: () => DaemonLocation | null;
  getLanguage: () => ShellLanguage;
  isQuitting: () => boolean;
}): AppRestarter {
  let restarting = false;

  const showMessageBox = async (options: Electron.MessageBoxOptions): Promise<Electron.MessageBoxReturnValue> => {
    const win = deps.getWindow();
    if (win != null && !win.isDestroyed()) {
      return dialog.showMessageBox(win, options);
    }
    return dialog.showMessageBox(options);
  };

  const restartApp = async (): Promise<DesktopRestartResult> => {
    if (restarting || deps.isQuitting()) {
      return { ok: false, message: "Restart is already in progress." };
    }
    restarting = true;
    let relaunching = false;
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
        console.warn("CiteMine restart postponed: daemon stop failed:", stopOutcome.reason);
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

      // Daemon has exited and removed daemon.port: release the single-instance lock before relaunching.
      relaunching = true;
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
      return { ok: true };
    } finally {
      if (!relaunching) restarting = false;
    }
  };

  return { restartApp };
}
