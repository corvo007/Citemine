# 批次 6 交付记录：桌面自动更新退出保护（`b6-desktop-update`）

分支：`fix/b6-desktop-update`（基于 `129ecd7d`）
工作树：`.worktrees/b6-desktop-update`

## 1. 处理的条目

| 编号 | 根因 | 做法 | 改动文件 |
| --- | --- | --- | --- |
| SRV-01（P1） | `main.ts` 在 `before-quit` 中未等待 `prepareBeforeQuit()`，`updater.ts` 丢弃 `busy` 结果并开启 `autoInstallOnAppQuit`，导致有后台任务时关窗仍由 `electron-updater` 静默启动安装器并强杀守护进程。 | 显式关闭 `autoUpdater.autoInstallOnAppQuit = false`，在 `before-quit` 经 `event.preventDefault()` 与重入锁异步等待 `stopDaemonIfIdle()`；仅在确认守护进程已退出时调用 `quitAndInstall(true, false)`，忙碌或停机失败时静默延后本次安装并正常退出；同时在 `second-instance` 与 `activate` 检查 `isQuitting()`。 | `desktop/src/updater.ts`、`desktop/src/main.ts`、`desktop/CLAUDE.md` |
| SRV-02（P2） | 原 `waitForDaemonExit` 仅轮询 `/health`（`server.close()` 后即不可达，早于任务取消、遥测刷盘、SQLite checkpoint 与删 `daemon.port`），且 `stopDaemonIfIdle` 将 5xx、超时等异常一律当作 `stopped`。 | `connectBackend()` 返回 `dataDir`；独立出 `desktop/src/daemonStop.ts`，复用 `DaemonClient.ts` 的「`daemon.port` 删除且 `/health` 不可达」退出契约（10 秒超时）；非 2xx、超时或仅连接失败但端口文件仍存在时均返回 `failed` 并记录告警，取消本次安装。 | `desktop/src/backend.ts`、`desktop/src/daemonStop.ts`、`desktop/src/main.ts`、`desktop/src/updater.ts` |
| SRV-03 / BLD-17（P2） | `desktop/nsis/installer.nsh` 在 `customInit` 与 `customUnInstall` 无条件执行 `taskkill /IM "citemine.exe" /F /T`，早于用户确认、大小写不敏感匹配壳 `CiteMine.exe`、跨安装目录误杀其他实例，且 `/T` 存在杀进程树风险。 | 删除 `customInit` 与 `customUnInstall`，改为覆写 `customCheckAppRunning`：在用户确认后（`/S` 静默模式自动确认）经 PowerShell 仅终止 `ExecutablePath` 严格位于 `$INSTDIR\` 下且排除自身 PID 的进程；使用 `@(...)` 规避 PowerShell 5.1 单对象 `.Count` 缺陷，通过环境变量传入路径与 PID 避免引号转义问题，所有 `nsExec::Exec` 均加 `/TIMEOUT=10000`，无 PowerShell 回退路径不使用 `/T` 并排除自身 PID。 | `desktop/nsis/installer.nsh` |
| SRV-11（P3） | `installUpdate()` 释放单实例锁并停掉守护进程后以 `setImmediate` 异步触发 `quitAndInstall(false, true)`，同步失败时窗口停留在已死后端且锁已释放；非静默模式忽略 `isForceRunAfter` 且与 12-11 验收的 `/S` 路径不一致。 | 改为 `quitAndInstall(true, true)`（静默升级并自动重启，与按钮文案及 12-11 验收路径一致）；同步捕获 `autoUpdater` 的 `error` 事件，失败时重置状态为 `downloaded`、重新申请单实例锁、调用 `recoverBackend()` 重拉后端与页面并弹窗提示。 | `desktop/src/updater.ts`、`desktop/src/main.ts` |
| FE3-04（P2） | 后端将 GitHub 检查失败包装为 HTTP 200 的 `{ error }`，前端被动检查未过滤而直接红字展示；桌面端启动 10 秒被动检查失败也将共享状态置为 `error`。 | 前端被动 `checkDaemonUpdate(false)` 遇到 `res.error != null` 时仅 `console.warn` 不写入展示状态，手动点击仍展示错误；桌面端按 `origin: "startup" \| "menu" \| "page"` 区分来源，被动启动失败回退至 `idle`，仅页面或菜单触发的检查展示错误。 | `frontend/src/Pages/Settings/SectionsAbout.tsx`、`desktop/src/updater.ts`、`desktop/src/main.ts`、`frontend/src/Pages/Settings/SectionsAbout.test.tsx` |
| FE3-05（P2） | `DOCKER_UPGRADE_CMD` 缺少 `CITEMINE_COMMIT_HASH=$(git rev-parse --short HEAD)`，导致 Docker 升级后「关于」页提交哈希丢失；提示未说明需在仓库目录执行。 | 补齐 `CITEMINE_COMMIT_HASH=$(git rev-parse --short HEAD)` 与 README 保持一致，并更新中英文提示文案说明在仓库目录执行，同步更新前端测试断言。 | `frontend/src/Pages/Settings/SectionsAbout.tsx`、`frontend/src/Lib/I18n/SettingsSystem.ts`、`frontend/src/Pages/Settings/SectionsAbout.test.tsx` |

## 2. 回溯结果

1. **既往设计与验收记录**（`docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md` §8.4 及 12-11 记录）：
   - 阶段 3 自动更新明确要求「有任务运行时 409 提示等待、不强杀」，并已在 12-11 于 Windows Server 2022 验收静默覆盖升级（`/S`）与静默卸载解除 `citemine.exe` 文件锁。本次修复保留该解除文件锁能力，但不允许绕过忙碌检查或在用户确认前杀进程。
   - 桌面壳职责边界（`desktop/CLAUDE.md`）：壳不加载原生模块，关闭窗口时不终止后台守护进程，仅在 Windows / Linux 更新安装前通过 `/shutdown/idle` 优雅停机。
2. **引入提交**（`git show fc8a738f`）：上述 6 个条目全部源自本地尚未推送的 `fc8a738f`，因此不存在已发布旧版卸载器残留旧 `taskkill` 宏的问题。
3. **历史对话检索**（`claude-history` 搜索「自动更新 taskkill NSIS」「electron-updater 退出安装 守护进程 停机 busy」）：确认 2026-10-26 用户明确选定「Electron 薄壳 + 独立 SEA 守护进程，关窗不杀后台任务」方案。

## 3. 调研证据

| 结论 | 来源 | 来源质量 |
| --- | --- | --- |
| `BaseUpdater.quitAndInstall()` 同步执行 `this.install()`，成功时才通过 `setImmediate(() => this.app.quit())` 触发退出；失败时同步 `dispatchError()` 而不退出；`addQuitHandler()` 在 `quit` 事件里重新检查 `this.autoInstallOnAppQuit`。 | `desktop/node_modules/electron-updater/out/BaseUpdater.js`（L13-90） | 高（本机安装源码） |
| `NsisUpdater.doInstall()` 在 `isSilent=true` 时传 `--updated /S`，`isForceRunAfter=true` 时传 `--force-run`；非 oneClick 安装器仅在 `${isForceRun}` 且 `${Silent}` 时自动拉起应用。 | `desktop/node_modules/electron-updater/out/NsisUpdater.js`（L101-149）、`desktop/node_modules/app-builder-lib/templates/nsis/installSection.nsh`（L105-109） | 高（本机安装源码） |
| `electron-builder` 26.18.0 的 `CHECK_APP_RUNNING` 在安装节用户确认后及卸载器中调用，若定义了 `customCheckAppRunning` 则完全替换默认 `_CHECK_APP_RUNNING`；`NsisTarget.js` 默认传 `-WX`（将所有警告视为错误）。 | `desktop/node_modules/app-builder-lib/templates/nsis/include/allowOnlyOneInstallerInstance.nsh`（L5-43）、`uninstaller.nsh`（L1-29, L145-158）、`NsisTarget.js`（L623） | 高（本机安装源码） |
| `DaemonClient.connectDaemon` 等待 `daemon.port` 删除且探测失败（10 秒上限）；`Server.ts` 的 `shutdown()` 先 `server.close()`，最后才 `unlinkSync(portFilePath)`。 | `src/Lib/Server/DaemonClient.ts`（L235-245）、`src/Server.ts`（L473-501） | 高（仓库源码） |
| **反向检索 1**（`electron-updater quitAndInstall before-quit async preventDefault pitfalls`）：Electron 的 `before-quit` 为同步事件，不会等待 Promise；必须调用 `event.preventDefault()`，加状态锁防止再次 `app.quit()` 时死循环，且在 `installUpdate()` 已发起安装时直接放行。 | Electron 文档与社区问题汇总（web search） | 中高（与源码核对一致） |
| **反向检索 2**（`electron-builder NSIS customCheckAppRunning FIND_PROCESS PowerShell Count pitfalls`）：Windows PowerShell 5.1 对单个 `CimInstance` 对象求 `.Count` 返回 `$null`（`$null -gt 0` 为假），会导致 `electron-builder` 26.18.0 漏检单个残留进程并引发卸载/替换失败；必须用 `@(...)` 强制包装为数组，并为 `nsExec::Exec` 设置 `/TIMEOUT` 防止 WMI 挂死。 | electron-builder 议题与模板源码对照 | 高（直接对应本机 26.18.0 模板 L66） |

## 4. 实现决定

1. **退出时安装控制方式**：选择关闭 `autoUpdater.autoInstallOnAppQuit = false` 并在 `before-quit` 中完全托管（而非保留 `autoInstallOnAppQuit = true` 仅在忙碌时翻转为 `false`）。理由：防止 `citemine:restart-app` 等调用 `app.exit(0)` 的路径在守护进程忙碌时意外触发 `BaseUpdater.addQuitHandler()`；同时统一覆盖 Windows 与 Linux（与 `desktop/CLAUDE.md` 一致）。
2. **退出时遇忙碌的处理**：选择静默延后本次安装并记录告警、正常退出应用（不弹出阻塞确认框）。理由：关闭窗口时已无主窗口可附着对话框，弹出系统框会打断退出并在 Windows 上留下挂起进程；已下载的安装包保留在缓存中，下次空闲退出或启动后仍可安装。
3. **守护进程退出确认位置**：在桌面壳内新增无 Electron 依赖的 `desktop/src/daemonStop.ts`，复用 `daemon.port` 删除 + `/health` 不可达契约（而不新增 CLI 子命令 `citemine stop --if-idle`）。理由：退出路径无需冷启动 SEA 进程（Windows 首次冷启动可能耗时数秒），且保持改动在既定范围内。
4. **NSIS 清理挂钩位置**：选择覆写 `customCheckAppRunning` 并删除 `customInit` / `customUnInstall`。理由：单一宏同时覆盖安装器（用户确认后、卸载旧版与解压文件之前）与卸载器（用户确认后、删除文件之前），避免提前杀进程，且能一次性修掉 `electron-builder` 26.18.0 的单进程 `.Count` 缺陷、路径引号转义与 WMI 无超时风险。
5. **点击「立即重启并更新」的安装模式**：改为 `quitAndInstall(true, true)`（静默安装 + 强制重启）。理由：非静默模式在非 oneClick 安装器下会忽略 `isForceRunAfter` 且未经过 12-11 实机验收，静默安装加自动重启符合按钮语义且走已验收路径。

## 5. 验证

### 静态检查与测试
- `yarn typecheck`：通过（后端 `tsc --noEmit` + `db-sql --check` + 前端 `tsc -b`）。
- `yarn lint`：通过（0 errors）。
- `yarn typecheck:desktop`：通过。
- `yarn lint:desktop`：通过。
- `yarn test:frontend`：
  - `SectionsAbout.test.tsx`：8/8 通过（含新增 FE3-04 被动错误静默/手动展示与 FE3-05 Docker 升级命令测试）。
  - 全量 `yarn --cwd frontend vitest run --maxWorkers=2`：81/82 通过，单条计时用例 `src/I18n.switching.test.tsx` 在并发负载下偶发抖动，单独复跑 `2/2` 通过（合计 82 个测试文件、359 项全部通过）。
- `yarn test:desktop`：按预期提示 `Build the desktop app first: yarn build:desktop:dir`（本 worktree 未打包 Electron 产物，未在本机执行 GUI 冒烟）。
- `yarn format:check`：仅报 main 基线既有的 `src/Providers/CLAUDE.md`，无新增格式问题；所有改动文件均已执行 `npx prettier --write`。

### 问题复现（修复前 vs 修复后）
使用独立 Node 模拟脚本（通过 `module.registerHooks` 拦截 `electron` 与 `electron-updater`，模拟 `win32` 平台与本机 HTTP 守护进程）直接加载编译后的 `desktop/dist/updater.js` 与 `desktop/dist/daemonStop.js`：
- **修复前**（`repro-before.mjs`）：
  - SRV-01：守护进程返回 409 忙碌，触发 `app.quit()` 后 `installCalls` 仍记录 `[{"via":"autoInstallOnAppQuit","isSilent":true,"isForceRunAfter":false}]`。
  - SRV-02：`/shutdown/idle` 返回 HTTP 503，`installUpdate()` 仍返回 `{"ok":true}` 并调用 `quitAndInstall(false, true)`。
  - SRV-11：`quitAndInstall` 同步触发 `error` 时，`installUpdate()` 返回 `{"ok":true}`，单实例锁释放未恢复（`lockReleased delta: 1, lockAcquired: 0`）。
- **修复后**（`repro-after.mjs`，6 项断言全部通过）：
  - PASS 1（SRV-01 忙碌退出）：`autoInstallOnAppQuit === false`，409 忙碌时延后安装（`installCalls.length === 0`）并正常完成退出。
  - PASS 2（SRV-02 异常拒绝）：HTTP 503 返回 `ok: false` 且不触发安装。
  - PASS 3（SRV-02 退出信号）：连接拒绝且 `daemon.port` 不存在返回 `stopped`；连接拒绝但 `daemon.port` 仍存在返回 `failed`。
  - PASS 4（SRV-01/02 空闲退出与重入锁）：守护进程关闭 HTTP 后延迟 600 ms 删除 `daemon.port`，`before-quit` 实际等待 902 ms（期间 `isQuitting() === true` 且忽略重复 `quit`），随后调用 `quitAndInstall(true, false)`。
  - PASS 5（SRV-11 同步失败恢复）：`quitAndInstall` 同步报错时返回 `ok: false`、重新申请单实例锁、调用 `recoverBackend()` 并将状态恢复为 `downloaded`。
  - PASS 6（FE3-04 桌面检查错误可见性）：`startup` 失败回退为 `idle` 且无弹窗；`page` 失败置 `error` 无原生弹窗；`menu` 失败置 `error` 并弹原生错误框。

## 6. 提交

- `8eeac489`：`fix(desktop): guard quit-time auto-update with daemon exit confirmation and install recovery`
- `329c71d9`：`fix(desktop): scope NSIS process cleanup to install directory after user confirmation`
- `acec996f`：`fix(frontend): silence passive update errors and pass commit hash in Docker upgrade command`

## 7. 未处理与风险

### 范围外但相关的问题
- **SRV-08（`desktop/src/main.ts` `citemine:restart-app`）**：数据目录变更后的「立即重启」仍忽略 `/shutdown/idle` 的 409 状态且未等待 `daemon.port` 消失，属本批次外条目，未顺手改动。
- **SRV-04（空闲判定口径）**：`/shutdown/idle` 目前仅统计 `TaskRegistry`，不含请求内入库或浏览器导入，由后续服务端批次处理。
- **FE3-06（跨进程类型校验）**：`frontend/src/Lib/Platform.ts` 与 `desktop/src/updater.ts` 的 `DesktopUpdateState` / `DesktopInstallResult` 仍分处两处定义，留待前端规范批次统一。

### 需在 Windows 实机验收的检查单（发版前必测）
本机为 macOS 且无 `makensis`，NSIS 宏编译（含 `-WX` 零警告）与真实安装行为须在 Windows 构建机或测试机上验证：
1. **NSIS 编译通过**：在 Windows CI / 实机执行 `yarn --cwd desktop package`，确认 `desktop/nsis/installer.nsh` 在 `-WX` 模式下零警告编译通过，正常产出安装包与卸载器。
2. **有运行中任务时关窗（SRV-01）**：安装旧版并准备好已下载更新，启动深度研究或文献入库任务后关闭窗口；确认应用正常退出、后台任务继续运行完成、不触发安装器强杀。
3. **无后台任务时关窗（SRV-01 + SRV-02）**：等待任务结束后关闭窗口；确认守护进程优雅退出（`daemon.port` 删除、无异常退出记录），随后静默完成覆盖升级。
4. **应用内点击「立即重启并更新」（SRV-11）**：
   - 有任务运行时点击：弹窗提示忙碌，不中断任务。
   - 空闲时点击：守护进程优雅退出，静默升级完成后自动重新拉起新版窗口。
5. **手动运行安装器与卸载器（SRV-03）**：
   - 启动本安装目录下的 `CiteMine.exe` / `citemine.exe` 以及另一目录的独立 SEA `citemine.exe`，双击新版安装器并在提示关闭前点击「取消」：确认两个目录的进程均未被杀。
   - 再次运行并确认安装（以及测试 `/S` 静默升级与静默卸载，含仅剩单个 `citemine.exe` 进程占用文件的场景）：确认仅本安装目录下进程被清理、无文件占用报错，且另一目录的独立 `citemine.exe` 保持运行。
6. **正式库同步**：本次未修改 `src/DB/Schema.ts`，正式库无需迁移。
