# 桌面壳（Electron）

本目录专属规范在读取本目录文件时自动加载；跨目录规范见仓库根目录 `CLAUDE.md`。

桌面壳架构约束（2026-10-26，详见 `docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md`）：Electron 仅承担窗口容器职责，不加载任何原生模块，亦不运行后端服务；通过调用随包分发的 SEA 可执行文件 `citemine serve --daemon` 复用 `ensureDaemon` 机制。SEA 目录置于 `extraResources`（不打包进 asar，无需 `@electron/rebuild`）；数据目录由 SEA 自行管理，不使用 `app.getPath("userData")`。窗口安全与生命周期要求：启用 `requestSingleInstanceLock()`、`contextIsolation: true` 与 `sandbox: true`；唯一的预加载脚本（`src/preload.cts`，CommonJS）仅暴露 `citemineDesktop`（`languageChanged`、`pickDirectory`、`restartApp`、`getUpdateState`、`checkForUpdates`、`installUpdate`、`onUpdateStateChanged`）；主进程仅受理本窗口同源页面的消息，外部链接交由系统默认浏览器打开；关闭窗口壳时不终止后台守护进程（仅在 Windows / Linux 执行自动更新安装前通过 `/shutdown/idle` 优雅停机并等待 `daemon.port` 消失，有后台任务时延后退出安装；Windows 安装与卸载由 `nsis/installer.nsh` 的 `customCheckAppRunning` 在用户确认后按 `$INSTDIR` 路径精确清理残留进程）。
