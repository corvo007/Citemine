# 守护进程、服务启动与安全、桌面 Electron 壳（含自动更新）审查报告

审查基线：main，HEAD 76380914。已逐行审查 `git show fc8a738f`。范围内文件已读完；所有声称可触发的路径都追到了调用方。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 1 |
| P2 | 8 |
| P3 | 6 |

评价：常规安全边界（Host / Origin / CSRF / Bearer、静态文件穿越、Electron 隔离、`openAllowedReleaseUrl` 前缀校验）没有发现可绕过的问题。问题集中在自动更新的退出与安装时序：只有「立即重启并更新」按钮有忙碌检查，「退出时安装」与 NSIS 的 `taskkill /F /T` 兜底会绕过它，并且等待守护进程退出的信号取得过早。

## 发现

### [SRV-01] P1 · 数据丢失 / 原则 12 · Windows「退出时安装」绕过忙碌检查，由 NSIS `taskkill /F /T` 强杀正在运行任务的守护进程

- 位置：`desktop/src/updater.ts:192-193, 369-373`；`desktop/src/main.ts:220-222`；`desktop/nsis/installer.nsh:3-8`
- 证据：
  ```ts
  autoUpdater.autoInstallOnAppQuit = !isMac;          // updater.ts:193
  prepareBeforeQuit: async () => {                    // updater.ts:369
    if (canAutoInstall && process.platform === "win32" && state.status === "downloaded") {
      await stopDaemonIfIdle();                       // 返回值 "busy" 被丢弃
  ...
  app.on("before-quit", () => { void updater?.prepareBeforeQuit(); });   // main.ts:220，未 await
  ```
  ```nsis
  !macro customInit
    nsExec::ExecToLog 'taskkill /IM "citemine.exe" /F /T'
  ```
- 触发路径：
  1. Windows 上更新已在后台下载完成（`status === "downloaded"`，默认 `autoDownload = true`，用户无需任何操作）。
  2. 用户关闭窗口。`window-all-closed` 触发 `app.quit()`。设计上关窗不应终止后台任务（`desktop/CLAUDE.md`、`main.ts` 的 render-process-gone 提示都写了「Background tasks will keep running」）。
  3. `before-quit` 里 `prepareBeforeQuit()` 没有被等待。Electron 不会等待这个 Promise，`/shutdown/idle` 请求可能尚未发出，进程就继续退出。
  4. 即使请求发出且守护进程返回 409（有任务在跑），`stopDaemonIfIdle()` 的结果也被丢弃。
  5. electron-updater 在 `quit` 事件里由 `autoInstallOnAppQuit` 静默运行安装程序（`BaseUpdater.addQuitHandler` → `install(true, false)`）。安装程序 `customInit` 执行 `taskkill /F /T`，直接杀掉守护进程。
- 后果：用户关窗后后台的深度研究、入库或 Zotero 同步被强杀，查询在下次启动时被当作孤儿取消（`cleanupOrphanQueriesOnStartup`）。设计文档承诺的「409 提示等待、不强杀」只对「立即重启并更新」按钮成立（`installUpdate`）。
- 建议：
  - 在 `before-quit` 中 `event.preventDefault()`，等待 `stopDaemonIfIdle()`，用一个标志位再次 `app.quit()`。
  - 结果为 `busy` 时设 `autoUpdater.autoInstallOnAppQuit = false`，本次退出不安装（`addQuitHandler` 在 `quit` 事件里会重新读取该标志）。
  - NSIS 的 `taskkill` 只作为最后兜底，且应只杀安装目录下的进程（见 SRV-03）。
- 置信度：高（逻辑已逐行核对）。未做 Windows 实机验证。

### [SRV-02] P2 · Bug / 原则 8、#74 · `waitForDaemonExit` 的退出信号取得过早，5 秒超时后静默继续，所有失败都被当作「已停止」

- 位置：`desktop/src/updater.ts:87-98, 149-165`
- 证据：
  ```ts
  const res = await fetch(`${origin}/health`, ...);
  if (!res.ok) return;      // 抛错也 return
  ...
  } catch { return; }       // stopDaemonIfIdle：超时、401、503、网络错误全部 return "stopped"
  ```
- 分析：
  - `Server.ts:473-475` 的 `shutdown()` 先 `server.close()`，之后才依次执行 `cancelAllTasksAndWait`（最多 2.5 s）、`stopLocalExtractor`、`shutdownTelemetry`（最多 3 s）、`wal_checkpoint`，最后删除 `daemon.port`。`/health` 在第一步结束后就不可达，所以 `waitForDaemonExit` 在守护进程还在写库、关遥测时就返回。
  - `DaemonClient.connectDaemon` 对同一个问题的做法是等 `daemon.port` 被删除，并注明「The port file is removed last in shutdown, after the database is closed」（`DaemonClient.ts:235-245`）。更新流程没有复用这个契约。
  - `quitAndInstall` 随后立刻启动安装程序，`customInit` 的 `taskkill /F /T` 会在 `shutdownTelemetry` 或 checkpoint 中途杀掉守护进程。SQLite WAL 可恢复，但遥测、`wal_checkpoint(TRUNCATE)` 和 `daemon.port` 清理会丢失。
  - `stopDaemonIfIdle` 的 `catch { return "stopped" }` 违反「禁止 `catch { return defaultValue }`」，且没有 warn。超时、401（远程模式）、503 都会被当成「已停止」，然后继续安装。
- 建议：
  - 等待 `daemon.port` 消失，或让 `/shutdown/idle` 的响应携带一个可查询的状态。
  - 只对 ECONNREFUSED 等明确的「已不在」返回 `stopped`，其余情况按失败处理并记录日志。
  - 等待超时后应报错并取消安装，不要静默继续。
- 置信度：高。

### [SRV-03] P2 · Bug / 安全 · NSIS `taskkill /IM "citemine.exe" /F /T` 按名字全系统杀进程，且大小写不敏感地匹配到 Electron 壳 `CiteMine.exe`

- 位置：`desktop/nsis/installer.nsh:3-15`
- 证据：`taskkill /IM "citemine.exe" /F /T`。冒烟测试 `desktop/scripts/smoke.mjs:16` 显示壳的可执行文件是 `CiteMine.exe`。
- 分析：
  1. `/IM` 对映像名不区分大小写，会匹配壳进程及其渲染进程、GPU 进程。
  2. 它也会杀掉同名的其他进程。MCP 配置指向安装目录里的 `citemine.exe`（`citemine mcp`，由各 IDE 助手启动），独立 SEA zip 版的守护进程和使用其他数据目录的实例也会被杀。
  3. `customInit` 在 `.onInit` 里执行，早于用户确认安装、选择目录，也早于 electron-builder 自带的 `CHECK_APP_RUNNING` 提示。用户取消安装后，进程已经被杀。
  4. `/T` 杀进程树。`quitAndInstall` 的安装程序是壳进程的子进程（detached 但父 PID 仍是壳）。如果壳在安装程序运行 `customInit` 时仍在退出过程中，安装程序有可能杀掉自己。这条依赖时序，只是怀疑。
  5. 12-11 的实机验收只覆盖「安装目录下直接启动 `citemine.exe`，无壳」，没有覆盖壳正在运行时经 `quitAndInstall` 升级。
- 建议：先尝试 `POST /shutdown/idle`，或者只按安装目录路径过滤（PowerShell `Get-CimInstance Win32_Process | ? ExecutablePath -like "$INSTDIR\*"`）；去掉 `/T`；不要匹配壳自身。
- 置信度：映像名大小写匹配与跨实例误杀为高；自杀竞态为低，需要在 Windows 上实测（壳运行时点「立即重启并更新」）。

### [SRV-04] P2 · Bug · 「空闲」只统计 `TaskRegistry`，不含请求内入库、浏览器导入和模型下载

- 位置：`src/App.ts:207-212`；`src/Server.ts:444`；`src/Routes/Papers.ts:344-346`；`src/Services/BrowserConnector/Imports.ts:50-72`
- 证据：`/shutdown/idle` 与 `IdleClock.check(busy)` 都只看 `getRunningTaskIds().size > 0`。
  `/api/papers/ingest`（MCP `resolve_and_ingest`）在请求内 `await ingestPapers(...)`，不进 `TaskRegistry`。浏览器扩展导入（`startBrowserImport`）用 `void runWithLogContext(...)` 跑，不进 `TaskRegistry`。`startLocalModelDownload` 是 daemon 级后台任务，也不进。
- 触发：
  - 桌面更新（`/shutdown/idle`）或「重启应用」时，上述工作被视为空闲：返回 200，`closeAllConnections()` 中止请求，入库和导入被取消。
  - 只用 MCP 且没有页面心跳时，请求内入库超过空闲超时（默认 10 分钟）会被空闲关闭终止。概率低，但本地 OCR 批量入库有可能。
- 建议：让这些工作也登记为任务（`startBackgroundTask`），或给 `/shutdown/idle` 与 `IdleClock` 增加「在途请求计数」。
- 置信度：中高。`/api/papers/ingest` 与 `Imports.ts` 已核实；模型下载被强停后可续传，影响小。

### [SRV-05] P2 · Bug · `shutdown()` 没有总期限，原生线程卡住时守护进程半死

- 位置：`src/Server.ts:461-504`，重点是 `:480`
- 证据：`await Promise.allSettled([stopLocalExtractor(), stopDiscourseLabelling()])` 无超时。`stopLocalExtractor` 最终 `await running.terminate()`（`LocalExtractorThread.ts:221`），`stopDiscourseThread` 同理（`DiscourseThread.ts:152`）。
- 分析：`Worker.terminate()` 无法中断正在执行的原生调用（ONNX 推理、MuPDF）。此时 HTTP 已关闭，但进程还活着，数据库锁和 `daemon.port` 都还在。下一个客户端的 `/health` 失败，`daemon.port` 存在，新 supervisor 拿不到 `daemon.lock`，出现 `DATA_DIRECTORY_IN_USE`，`connectDaemon` 对这个错误 `continue`，一直等到 60 秒后 `START_TIMEOUT`。
- 建议：在 `shutdown` 外加硬期限（例如 10 秒后 `process.exit`，仍先尝试 checkpoint），或让各步各自带超时。
- 置信度：中。依赖原生线程在 `terminate()` 时确实不可中断，没有实测。

### [SRV-06] P2 · 安全 / Fail fast · 监听非回环地址且无令牌时没有任何告警或拒绝

- 位置：`src/Lib/Server/LocalServerSecurity.ts:69-84`；`src/Server.ts:114-117, 142, 396`
- 证据：`checkRemoteExposure()` 无参数，只看 `CITEMINE_ALLOWED_HOSTS` / `CITEMINE_ALLOWED_ORIGINS` 与令牌，不看 `hostname`。`CITEMINE_HOST=0.0.0.0`（或任意外网网卡）且无令牌、无 allowed hosts 时，不告警也不拒绝。
- 后果：`docs/plans/2026-10-27-docker-distribution-and-runtime-settings.md:64` 已写明，局域网内的直接请求可以伪造 `Host: localhost`，读取 `/api/settings` 里明文的 API key。Docker 靠 `compose.yaml` 的 `127.0.0.1:3000:3000` 保护，但 `docker run -p 3000:3000` 或手动设置 `CITEMINE_HOST` 的用户没有任何运行时提示。
- 建议：把 `hostname` 传给 `checkRemoteExposure`。非回环且无令牌时至少 `warn`，或者像对 `*` 那样拒绝启动（容器内的 `0.0.0.0` 可以通过 `isRunningInContainer()` 豁免并只记 warn）。
- 置信度：高（代码事实）；是否升级为拒绝启动属产品决策。

### [SRV-07] P2 · Bug · supervisor 以 `"w"` 打开 `daemon-stderr.log`，会截断正在运行的守护进程的 stderr 文件

- 位置：`src/Supervisor.ts:14-18`；`src/Lib/Server/DaemonClient.ts:312-316`
- 证据：`const stderr = openSync(stderrPath, "w");` 每个被拉起的 supervisor 都执行，没有先拿 `daemon.lock`。
- 触发：两个客户端同时启动（桌面壳 + CLI/MCP），或者 `/health` 暂时探测不到仍在运行的守护进程时，后到的 supervisor 在 `DATA_DIRECTORY_IN_USE` 失败之前已经截断了赢家正在写的 stderr 文件，并把自己的失败信息写进去。赢家随后按自己的偏移写入，文件出现空洞或乱序。`DaemonClient.ts:315` 明确预期了这种并发启动。
- 后果：supervisor 的设计目标是「原生崩溃的守护进程什么也不记，由 supervisor 记录它最后的 stderr」（`Supervisor.ts:1-6`），并发启动时这份记录不可靠。
- 建议：每次运行用独立文件名（带 pid 或 uuid），或以 `"a"` 追加，由已拿到锁的守护进程负责轮转。
- 置信度：中高。

### [SRV-08] P2 · Bug · 「重启应用」忽略 409，数据目录变更不会生效

- 位置：`desktop/src/main.ts:233-257`（`fetch` 在 `:238-245`）
- 证据：`await fetch(.../shutdown/idle, ...)` 的响应状态没有检查，随后无条件 `app.releaseSingleInstanceLock()` → `app.relaunch()` → `app.exit(0)`。
- 触发：有任务运行时用户点击「立即重启」。守护进程返回 409 并继续运行。新的壳实例通过 `connectBackend` 发现同版本同构建的守护进程，直接复用（`planDaemonReuse` 返回 `reuse`）。结果是：数据目录仍是旧的，界面却已经「重启」，且没有任何提示。
- 另外：即使守护进程返回 200，这里也不等它退出就重启，存在新实例复用将要退出的旧守护进程的窗口。
- 建议：409 时向页面返回 `{ ok: false, busy: true }`，不重启；200 时按 SRV-02 的方式等待 `daemon.port` 消失。
- 置信度：高。这条不是新提交引入，但在审查范围内。

### [SRV-09] P2 · 规范 C · `as` 断言与未校验的外部数据

- 位置与证据：
  - `src/Lib/Server/DaemonClient.ts:375`：`return (await res.json()) as T;`。48 处调用点按调用方给的 `T` 信任响应，违反「外部数据入口 `schema.parse`」「禁止 `JSON.parse(...) as T`」。
  - `src/CLI.ts:167-168`：`JSON.parse(err.body) as Record<string, unknown>`，随后 `(body.error ?? body.message) as string`。
  - `src/Server.ts:361, 433`：`(err as Error).message`，应使用 `errorText(err)`。
  - `src/App.ts:76, 253`：`c.get("requestId") as string | undefined`，`Variables` 已经声明了类型，断言多余。
- 建议：`daemonFetch` 增加 `schema` 参数并 `parse`；CLI 用 Zod 解析错误体；`catch` 里用 `errorText`。
- 置信度：高。

### [SRV-10] P3 · 规范 C · 空 `catch` 与降级不 warn

- 位置：
  - `src/Server.ts:491-495`：`PRAGMA optimize` / `wal_checkpoint` 失败被 `catch { /* best-effort */ }` 吞掉，应 `log.warn`。
  - `desktop/src/main.ts:242`：`/shutdown/idle` 失败被注释掉（见 SRV-08）。
  - `src/Server.ts:335-363`：`--config` 文件不存在或解析失败只 `log.error`，守护进程继续用未应用的配置启动。入口参数非法按规范应当 fail fast。
- 置信度：高。

### [SRV-11] P3 · Bug · `installUpdate` 在 `quitAndInstall` 失败时留下死窗口，且 `isSilent` 参数与文档不符

- 位置：`desktop/src/updater.ts:167-189`
- 证据：守护进程已被停止、`releaseSingleInstanceLock()` 已调用，然后 `setImmediate(() => autoUpdater.quitAndInstall(false, true))` 并立刻返回 `{ ok: true }`。
- 分析：
  - `quitAndInstall` 内部 `install()` 返回 false 时只触发 `error` 事件（例如安装包缺失、spawn 失败）。此时应用仍在运行，页面指向已死的后端，单实例锁已释放，第二个实例可以启动。
  - `quitAndInstall(false, true)` 是非静默安装，`isForceRunAfter` 在非静默下被忽略（`BaseUpdater.quitAndInstall`）。12-11 的验收用的是 `/S` 静默安装，所以「应用内点按钮」展示的完整 NSIS 向导没有被验证。
- 建议：处理 `error` 事件时重新拉起后端（复用 `recover`）；明确想要静默还是向导，并按实际路径验收。
- 置信度：中。

### [SRV-12] P3 · 安全 · `/health` 无令牌时暴露数据目录绝对路径

- 位置：`src/App.ts:188-197`；`LocalServerSecurity.ts:123-131`（`isProtectedPath` 不含 `/health`）
- 证据：`dataDir: resolveDataDir()`。远程模式启用 `CITEMINE_AUTH_TOKEN` 后，`/health` 仍然免鉴权，并返回用户主目录路径和构建 id。`docs/reports/2026-12-10-remote-phase1-and-dr-validation.md` 记录了「`/health` 免鉴权」是有意的（客户端需要用它判断 `authRequired`），但 `dataDir` 不是客户端判断所必需的。
- 建议：无令牌时只返回客户端需要的字段，`dataDir` 仅在已认证请求中返回。`connectDaemon` 的 `usesDataDirectory` 走本机回环，可以不受影响。
- 置信度：中。需要确认 `dataDir` 对远程客户端是否有用途。

### [SRV-13] P3 · 安全 · 任意 `localhost` / `127.0.0.1` 端口的页面都被当作可信来源

- 位置：`src/Lib/Server/LocalServerSecurity.ts:27-29, 91, 97-117`
- 证据：`allowedHosts` 默认项不带端口，`entry.port` 为空时匹配任意端口；`isAllowedCorsOrigin` → `isAllowedOrigin` → `isAllowedHost(url.host)`。因此本机上其他端口的任何网页（例如开发服务器、Jupyter、用户在本机打开的不可信 HTML）可以跨源读取 `GET /api/settings`（含明文 API key）并调用写接口。
- 备注：这可能是为了支持 Vite 开发（5173）与桌面壳随机端口的有意折中。我没有在文档中找到明确记录，所以按低置信度报告。
- 建议：打包版（`__CITEMINE_RELEASE__`）只放行守护进程自己的端口，开发模式才放宽。
- 置信度：低，需要确认是否有意。

### [SRV-14] P3 · 性能 / 规范 · 更新检查无并发去重与失败缓存；`html_url` 未校验

- 位置：`src/Lib/Server/UpdateCheck.ts:126-233`
- 证据：
  - 缓存只存成功结果（`:161, :214`）。失败（HTTP 403/429、超时）不缓存，并发调用也没有共享同一个 Promise，GitHub 未认证限额每小时 60 次，限流时每次打开「关于」页都会再请求一次。
  - `releaseUrl: z.string().url()` 接受任意协议（我验证了 `javascript:` 与 `file:` 都通过），而前端直接渲染 `<a href={daemonUpdate.releaseUrl}>`。数据来自 `api.github.com`，风险仅限于被代理或中间人篡改，但桌面侧已经做了 `github.com/corvo007/Citemine/` 前缀校验，这里没有对应校验。
- 建议：缓存一个 in-flight Promise，失败结果短期缓存（如 1 分钟）；`releaseUrl` 限定 `https:` 且同仓库前缀。
- 置信度：中。

### [SRV-15] P3 · 原则 5 / 4 · `Server.ts` 内联 SiliconFlow 预设，并与前端常量重复

- 位置：`src/Server.ts:232-331`
- 证据：`CITEMINE_API_KEY` 分支约 100 行，在 `startServer` 内定义 `prov_siliconflow`、`sf_deepseek_v41_flash*`、`https://api.siliconflow.cn/v1`。`frontend/src/Features/Onboarding/SiliconFlow.ts:18-26` 另有一份同样的常量。两份会各自漂移。
- 建议：抽到 `Services/Settings` 的「应用 SiliconFlow 预设」函数，前端与启动共用同一份常量来源（或由后端提供）。
- 置信度：高（重复事实）；严重度低。

### [SRV-16] P3 · 规范 / 低概率 Bug · `Papers.ts` PDF 路径检查与 `Media.ts` 不一致

- 位置：`src/Routes/Papers.ts:232-235`，对比 `src/Routes/Media.ts` 的 `isAbsolute(rel)` 检查
- 证据：`rel.startsWith("..") || rel.includes("..")` 没有 `isAbsolute(rel)`。Windows 上跨盘符时 `relative("C:\\data", "D:\\x.pdf")` 返回 `D:\x.pdf`，两个条件都不命中，会放行数据目录之外的绝对路径。
- 现实风险：`file_location` 只由入库流程写入，攻击者无法直接控制，所以只是防御纵深不一致。另一方面 `includes("..")` 会误拒文件名里含 `..` 的合法路径。
- 建议：复用 `Media.ts` 的判断。
- 置信度：低。

## 已检查未发现问题的方面

- **Host / Origin / CSRF**：`localServerSecurity` 在所有路由之前执行；`Host` 缺失或带凭据会被拒；`*` 通配仅在有令牌时生效；`checkRemoteExposure` 拒绝无令牌的通配。令牌比较使用 `timingSafeEqual`。
- **静态文件**：`serveStatic`（@hono/node-server 1.19.11）对解码后的 `..` 和反斜杠做了拒绝；`/assets/` 缺失文件不回退到 SPA；`frontendMiddleware` 只处理 GET/HEAD 且跳过 `/api`。
- **`FileResponse`**：流式、带 ETag，取消时 `file.destroy()`；调用点各自校验了数据目录边界（见 SRV-16）。
- **Electron**：`contextIsolation`、`sandbox`、`nodeIntegration: false`、`webviewTag: false`；IPC 校验 `sender`、主框架与同源；`will-navigate`、`will-redirect`、`setWindowOpenHandler` 只放行同源，外部链接只开 http/https。`desktop/CLAUDE.md` 列出的 preload 暴露面与代码一致。
- **`openAllowedReleaseUrl`**：前缀含末尾斜杠（`https://github.com/corvo007/Citemine/`），`Citemine.evil.com`、`@` 注入、`..` 路径均无法让主机变成非 github.com；版本号经 `encodeURIComponent`。没有发现绕过。
- **版本比较**：`parseSemver` / `compareSemver` 覆盖 `v` 前缀、`+build`、预发布段的数字与字母比较；`/releases/latest` 不返回预发布与草稿，与 `allowPrerelease = false` 一致；响应经 Zod 解析。
- **macOS**：`autoDownload = false`、`autoInstallOnAppQuit = false`，`canAutoInstall` 为 false，`prepareBeforeQuit` 与 `installUpdate` 都不会触发。
- **supervisor**：没有重启循环（只记录退出并以守护进程的退出码退出），信号转发正确；`DaemonExit` 用 fd 读取尾部避免 TOCTOU。
- **单实例与端口**：`daemon.lock` 的 SQLite 独占事务可在崩溃后自动释放；`EADDRINUSE` 时 `autoPort` 回退到随机端口并记录 warn。
- **`NetworkProbe` / `Preflight`**：探测中的 `AbortError` 通过 `signal?.throwIfAborted()` 重新抛出；Preflight 没有外部 I/O。
- **`UpdateCheck` 的 `deploymentKind`**：`desktop_or_sea` 同时覆盖壳与独立 SEA，名称如实，前端按此分支显示 Docker 升级命令。
