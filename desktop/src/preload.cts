// The page's one channel to the shell (contextIsolation + sandbox: CommonJS, only `electron` to require).
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("citemineDesktop", {
  languageChanged: (language: unknown) => ipcRenderer.send("citemine:language-changed", language),
  pickDirectory: (defaultPath?: unknown): Promise<string | null> =>
    ipcRenderer.invoke("citemine:pick-directory", defaultPath),
  restartApp: (): Promise<unknown> => ipcRenderer.invoke("citemine:restart-app"),
  getUpdateState: (): Promise<unknown> => ipcRenderer.invoke("citemine:get-update-state"),
  checkForUpdates: (): Promise<unknown> => ipcRenderer.invoke("citemine:check-for-updates"),
  installUpdate: (): Promise<unknown> => ipcRenderer.invoke("citemine:install-update"),
  onUpdateStateChanged: (listener: (state: unknown) => void): (() => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, state: unknown): void => listener(state);
    ipcRenderer.on("citemine:update-state", wrapped);
    return () => ipcRenderer.removeListener("citemine:update-state", wrapped);
  },
});
