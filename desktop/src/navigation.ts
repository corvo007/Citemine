import { BrowserWindow, dialog, shell, type MessageBoxSyncOptions, type WebContents } from "electron";

export function guardNavigation(contents: WebContents, origin: string): void {
  const external = (url: string): void => {
    const parsed = URL.parse(url);
    if (parsed == null) return;
    if (!["http:", "https:"].includes(parsed.protocol)) return;
    void shell.openExternal(parsed.href).catch((error: unknown) => console.error("External link failed", error));
  };
  contents.setWindowOpenHandler(({ url }) => {
    if (URL.parse(url)?.origin === origin) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 1100,
          height: 800,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            webviewTag: false,
            plugins: true,
          },
        },
      };
    }
    external(url);
    return { action: "deny" };
  });
  contents.on("did-create-window", (child) => guardNavigation(child.webContents, origin));
  contents.on("will-navigate", (event, url) => {
    if (URL.parse(url)?.origin === origin) return;
    event.preventDefault();
    external(url);
  });
  contents.on("will-redirect", (event, url) => {
    if (URL.parse(url)?.origin !== origin) event.preventDefault();
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
  // A page that holds unsaved edits cancels its unload (the settings page's beforeunload). Electron
  // asks nothing itself and would just keep the window open or the page loaded, so ask here.
  contents.on("will-prevent-unload", (event) => {
    const options: MessageBoxSyncOptions = {
      type: "question",
      buttons: ["Discard Changes and Leave", "Stay"],
      defaultId: 1,
      cancelId: 1,
      message: "Unsaved changes",
      detail: "Closing or reloading this page will discard unsaved settings.",
    };
    const owner = BrowserWindow.fromWebContents(contents);
    const choice = owner == null ? dialog.showMessageBoxSync(options) : dialog.showMessageBoxSync(owner, options);
    if (choice === 0) event.preventDefault();
  });
}
