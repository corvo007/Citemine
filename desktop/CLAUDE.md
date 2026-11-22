# 桌面壳（Electron）

本目录专属约束，读到本目录文件时自动加载；跨目录规则在仓库根目录 `CLAUDE.md`。

桌面壳（10-26，`docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md`）：Electron 只做窗口，不加载任何原生模块、不跑后端；执行自带 SEA 的 `citemine serve --daemon` 复用 `ensureDaemon`，SEA 文件夹放 `extraResources`（不进 asar，无需 `@electron/rebuild`）；数据目录交给 SEA，不用 `app.getPath("userData")`；`requestSingleInstanceLock()`，`contextIsolation: true` + `sandbox: true`，唯一的 preload（`src/preload.cts`，CommonJS）只暴露 `citemineDesktop.languageChanged`，主进程只接受本窗口本源页面的消息；非本源链接交给系统浏览器；退出壳不杀守护进程。
