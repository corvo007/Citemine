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
    citemineDesktop?: { languageChanged: (language: string) => void };
  }
}

/** Tells the desktop shell the page's language, so its native menus follow; a browser has none. */
export function notifyDesktopLanguage(language: string): void {
  window.citemineDesktop?.languageChanged(language);
}
