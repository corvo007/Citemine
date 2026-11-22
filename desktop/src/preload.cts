// The page's one channel to the shell (contextIsolation + sandbox: CommonJS, only `electron` to require).
// The page tells the shell its language when it switches, so the native menus follow at once.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("citemineDesktop", {
  languageChanged: (language: unknown) => ipcRenderer.send("citemine:language-changed", language),
});
