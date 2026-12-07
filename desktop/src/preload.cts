// The page's one channel to the shell (contextIsolation + sandbox: CommonJS, only `electron` to require).
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("citemineDesktop", {
  languageChanged: (language: unknown) => ipcRenderer.send("citemine:language-changed", language),
  pickDirectory: (defaultPath?: unknown): Promise<string | null> =>
    ipcRenderer.invoke("citemine:pick-directory", defaultPath),
  restartApp: (): Promise<void> => ipcRenderer.invoke("citemine:restart-app"),
});
