/**
 * The desktop app (the Electron shell, `desktop/`), which has no browser around the page: no find
 * bar of its own. Electron names itself in the user agent.
 */
export function isDesktopApp(): boolean {
  return navigator.userAgent.includes("Electron/");
}

/**
 * A key the input method takes, not the page: any key while composing, and in Safari also the Enter
 * that confirms a candidate, which arrives just after compositionend (so not "composing") as keyCode 229.
 */
export function isImeKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

/** Apple systems, where shortcuts use ⌘ rather than Ctrl. */
export function isApplePlatform(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

export interface DesktopUpdateState {
  status: "idle" | "checking" | "available" | "downloading" | "downloaded" | "not-available" | "error" | "disabled";
  currentVersion: string;
  latestVersion: string | null;
  percent: number | null;
  releaseUrl: string;
  canAutoInstall: boolean;
  message: string | null;
}

export interface DesktopInstallResult {
  ok: boolean;
  busy?: boolean;
  message?: string;
}

declare global {
  interface Window {
    /** The desktop shell's bridge (desktop/src/preload.cts); absent in a browser. */
    citemineDesktop?: {
      languageChanged: (language: string) => void;
      pickDirectory?: (defaultPath?: string) => Promise<string | null>;
      restartApp?: () => Promise<void>;
      getUpdateState?: () => Promise<DesktopUpdateState | null>;
      checkForUpdates?: () => Promise<DesktopUpdateState | null>;
      installUpdate?: () => Promise<DesktopInstallResult>;
      onUpdateStateChanged?: (listener: (state: DesktopUpdateState) => void) => () => void;
    };
  }
}

/** Tells the desktop shell the page's language, so its native menus follow; a browser has none. */
export function notifyDesktopLanguage(language: string): void {
  window.citemineDesktop?.languageChanged(language);
}

/** Opens the native folder picker in the desktop app; returns null when cancelled or unavailable. */
export async function pickDesktopDirectory(defaultPath?: string): Promise<string | null> {
  const picker = window.citemineDesktop?.pickDirectory;
  if (picker == null) return null;
  return picker(defaultPath);
}

/** Relaunches the desktop app so a newly chosen data directory takes effect. */
export async function restartDesktopApp(): Promise<boolean> {
  const restart = window.citemineDesktop?.restartApp;
  if (restart == null) return false;
  await restart();
  return true;
}

/** Reads the desktop auto-updater state from the shell; returns null outside the desktop app. */
export async function getDesktopUpdateState(): Promise<DesktopUpdateState | null> {
  const fn = window.citemineDesktop?.getUpdateState;
  if (fn == null) return null;
  return fn();
}

/** Triggers an update check in the desktop shell; returns null outside the desktop app. */
export async function checkDesktopForUpdates(): Promise<DesktopUpdateState | null> {
  const fn = window.citemineDesktop?.checkForUpdates;
  if (fn == null) return null;
  return fn();
}

/** Requests the desktop shell to stop an idle daemon and install a downloaded update. */
export async function installDesktopUpdate(): Promise<DesktopInstallResult> {
  const fn = window.citemineDesktop?.installUpdate;
  if (fn == null) return { ok: false };
  return fn();
}

/** Subscribes to desktop auto-updater state transitions; returns an unsubscribe function. */
export function subscribeDesktopUpdateState(listener: (state: DesktopUpdateState) => void): () => void {
  const sub = window.citemineDesktop?.onUpdateStateChanged;
  if (sub == null) return () => {};
  return sub(listener);
}
