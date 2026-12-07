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

declare global {
  interface Window {
    /** The desktop shell's bridge (desktop/src/preload.cts); absent in a browser. */
    citemineDesktop?: {
      languageChanged: (language: string) => void;
      pickDirectory?: (defaultPath?: string) => Promise<string | null>;
      restartApp?: () => Promise<void>;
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
