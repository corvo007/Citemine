# 桌面版（Electron 薄壳）与后端托管前端设计

> 日期：2026-10-26
> 状态：阶段 0–2、三平台首次安装实测与阶段 3 自动更新（2026-12-11：`electron-updater` + NSIS 停旧进程脚本 + 后端只读 `/api/daemon/update-check` + CI `latest*.yml` 发布）均已实施；§8.4 其余待定项已于 12-11 定案收口（保留 SEA zip、保持 NSIS 差分与 AppImage 默认压缩、Tauri 原型与裁剪 LanceDB 移入 `shelved.md`）；剩余发正式双版本 tag 时的 Windows / Linux 真实跨版本自动升级验收
> 研究类型：验证型（"时机是否成熟"）+ 比较型（Electron / Tauri / 不加壳）
> 前置：`docs/plans/2026-03-14-electron-architecture.md`（本文件取代其进程内方案）、`docs/plans/2026-04-09-distribution-design.md`（单守护进程 + 瘦客户端；§6.2 数据目录）、`docs/research/2026-04-01-single-executable-packaging.md`（SEA Session 3–5）、`docs/plans/2026-04-24-deployment-forms-and-defaults.md`

## 1. 问题定义

CiteMine 的 Web 界面目前只能从源码跑（后端 `yarn dev` + 前端 Vite `:5173`），发布物只有 SEA 命令行。药学 / 生医用户不碰终端，界面是他们唯一能用的入口。要解决的是：**什么时候、用什么形态，让不碰终端的用户双击就能用上 Web 界面**。

成功标准：同学下载、解压 / 安装、双击 CiteMine 图标，出现应用窗口，在引导页填一个 SiliconFlow key 就能快搜和跑 DR；全程不见终端窗口、不装 Node；CLI / MCP / 浏览器连接器与桌面版共用同一个守护进程和同一份数据；Windows / Linux 能自动更新。

结论（用户 10-26 确认）：**现在就做**。守护进程托管前端，Electron 做一层薄壳，窗口加载守护进程托管的页面；壳拉起自带的现成 SEA，不在进程内跑后端。

## 2. 调研发现

### 2.1 决策依据

**硬约束**

- 只有一个守护进程，CLI、MCP、前端、连接器都是它的 HTTP 瘦客户端（04-09 决定：多进程同时写 SQLite / LanceDB 会冲突）
- 只绑 `127.0.0.1`；浏览器连接器默认连 `http://127.0.0.1:3000`
- 三平台：win-x64 / darwin-arm64 / linux-x64；零 Python
- 0 用户、单人开发；不过度工程（CLAUDE.md 编码原则）
- 没有 Apple Developer 账号；Windows 签名服务（Artifact Signing）个人资格只限美国 / 加拿大

**假设与核对结果**

| # | 假设 | 结果 |
| --- | --- | --- |
| A1 | Electron 和后端托管是二选一 | **推翻**。Electron 窗口加载的就是守护进程托管的页面，托管是 Electron 的第一步 |
| A2 | 03-14 方案：Hono 跑在 Electron 主进程里 | **推翻**。better-sqlite3 用 V8 C++ API，要按 Electron ABI 重编；主进程跑 OCR / DR 会冻住 UI；用户已用 CLI 拉起守护进程时两个进程写库；动态端口让连接器连不上 |
| A3 | 托管前端要等"前端成熟"（06-18 Docker 兜底条目） | **前提漂移**。条件是前端刚做完 MVP 时定的；现在未配置时自动进 `/onboarding`（SiliconFlow 一键配置），快搜、DR、论文库、设置、导出齐全，首次使用全流程不碰终端；托管工作量与前端功能多少无关 |
| A4 | 一键 PDF 导出需要 Electron | **部分推翻，且已不是决策因素**。守护进程可驱动用户已装的 Chrome / Edge headless 打印（第一原则 #17），Electron `printToPDF` 只是三平台唯一一致的 API。更重要的是同日导出设计里用户已去掉 PDF：「那就word 想要pdf的自己编辑好之后用word去导出」（`docs/plans/2026-10-26-answer-copy-and-export.md` §3.3） |
| A5 | 没有开发者账号就不该发桌面版 | **用户推翻**（见 §3.4）。调研对抗检查也找到大量开源 Mac 应用不公证、在 README 写放行步骤 |
| A6 | 自行分发、没签名就做不了自动更新 | **部分成立**。Windows / Linux 可以（见 §2.6）；macOS 的 Squirrel.Mac 必须签名 |

**观察到的事实（仓库）**

- 前端 `frontend/src/Lib/Api/Base.ts` 同源时 API base 为 `""`，由守护进程托管时前端零改动
- `@hono/node-server` 1.19.11 自带 `serveStatic`；其实现用 `path.join(root, …)`，绝对路径可用（类型注释说不支持，以实现为准）
- `frontend/dist` 824 KB；本机 SEA 发布目录 515 MB（含模型）
- 守护进程空闲 10 分钟退出（`src/Server.ts:262`），`lastActivity` 只在请求进来时更新：开着的页面不发请求，守护进程照样退出
- 裸跑 `citemine` 打印帮助，没有"启动并打开界面"的入口
- **数据目录从未按 04-09 §6.2 实现**：决定是 `env-paths` 系统应用数据目录（打了 ✅），实际 6 处各写 `?? "data"`，相对当前工作目录（`src/Server.ts:62`、`src/CLI.ts:28`、`src/Lib/Logger.ts:52`、`src/Lib/DaemonClient.ts:31`、`src/DB/Client.ts:13`、`src/Services/Ingestion/Ingestion.ts:506`）。后果：SEA 用户在不同目录运行得到不同数据库；Claude Code 拉起 MCP 时在用户项目里建 `data/`；从 `/Applications` 启动时工作目录是 `/`，写不进去
- `/health` 只返回 `{ status: "ok" }`，无法确认端口上是不是 CiteMine、是哪个版本
- **本地安全缺口（与托管无关，已存在）**：Host / Origin 检查只在 `src/Routes/BrowserConnector.ts:30`；`GET /api/settings`（`src/Routes/Settings.ts:88`）返回完整设置含 API key 明文，只靠 CORS，挡不住 DNS rebinding；Hono 4.12.7 `validator("json")` 遇到非 JSON Content-Type 不报错、按 `{}` 校验（`node_modules/hono/dist/validator/validator.js:14`），跨站 `text/plain` POST 不触发预检；论文上传是 `multipart/form-data`（`src/Routes/Papers.ts:436`），也属简单请求

**用户决定**：见 §3。

**剩余不确定**

- 未签名 .app 经 Safari 下载、归档实用工具解压后，macOS 26/27 实际弹几次、文案是"无法验证开发者"还是"已损坏"——只能实测（Phase 2 验收项）
- Windows 的 Mark of the Web 是否传到解压 / 安装后的 `.node`，SmartScreen / 智能应用控制是否拦 `LoadLibrary`——同上
- 独立 CLI 版与桌面版装了不同版本时谁的守护进程在跑：桌面壳按版本重启（§4.4），CLI 不重启，用旧 CLI 时可能来回切换；0 用户阶段接受
- 3000 端口被别的程序占用：壳报错引导，暂不做自动换端口（连接器默认 3000）

### 2.2 证据账本

| 主张 | 来源 + 类型 | 访问 | 实际支持 | 反证 | 适用性 | 质量 | 何时复查 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ComfyUI 为非技术用户加 Electron 壳 | [官方博客](https://blog.comfy.org/p/comfyui-v1-release)（官方） | 10-26 | 原话 "make sure non-technical users can enjoy the smoothest experience"；"a simple wrapper around the existing ComfyUI web application" | 便携版仍被大量使用 | 同类受众 | High | Comfy-Desktop 发新架构说明时 |
| 桌面壳成为 ComfyUI 主要故障面 | [Desktop 反馈区](https://forum.comfy.org/c/v1-feedback/6)（官方论坛） | 10-26 | 最近 30 帖约 20 帖"启动不了" | 论坛只见失败，无分母 | 提示支持负担 | Medium | 出现失败率数据时 |
| Ollama app 把 `ollama serve` 当子进程监管、处理端口冲突 | [server.go](https://raw.githubusercontent.com/ollama/ollama/main/app/server/server.go)（源码） | 10-26 | pid 文件、1 s 重启、退出码 1 视为端口冲突 | — | 同为守护进程模型 | High | app/server 重写时 |
| Stirling-PDF 用 Tauri 拉起内置 JRE + jar | [仓库](https://github.com/Stirling-Tools/Stirling-PDF)（源码） | 10-26 | `-Dserver.port=0`，读日志拿端口 | — | 子进程模式先例 | High | — |
| 只有服务器 + 浏览器的工具要用户管终端窗口 | [Jupyter](https://docs.jupyter.org/en/stable/running.html)、[Syncthing](https://docs.syncthing.net/users/contrib.html)（官方） | 10-26 | 关浏览器不停服务，需关终端；Windows 推第三方托盘 | 这些工具用户基数大 | 不加壳形态的代价 | High | — |
| better-sqlite3 需按 Electron ABI 编；docext / lancedb / impit 是 Node-API | 本地源码 + [Electron 原生模块文档](https://www.electronjs.org/docs/latest/tutorial/using-native-node-modules)、[Node-API](https://nodejs.org/api/n-api.html) | 10-26 | better-sqlite3 含 `node.h`；docext 只导出 `napi_register_module_v1` | Electron 文档未给 Node-API 豁免 | 只影响进程内方案 | High / Medium | 若改进程内需实测加载 |
| Electron 主进程阻塞会冻结整个应用 | [Electron 性能文档](https://www.electronjs.org/docs/latest/tutorial/performance)（官方） | 10-26 | "Under no circumstances should you block this process" | — | 否决进程内跑 OCR / DR | Medium | — |
| Electron 增加约 115 / 150 / 118 MB（mac / win / linux 压缩包） | GitHub release API（Electron v45.0.0，10-21） | 10-26 | 实测资产大小 | — | 桌面版体积约 +40% | High | 每个 Electron 大版本 |
| Tauri 三套 WebView 行为不一致、macOS iframe 打印仍坏 | [Tauri webview 版本](https://v2.tauri.app/reference/webview-versions/)、[#13451](https://github.com/tauri-apps/tauri/issues/13451)、[六个月复盘](https://hackernoon.com/six-months-with-tauri-the-benefits-and-the-bill) | 10-26 | 引擎随系统；WebKitGTK GPU 问题；打印需私有 API | HN 有人认为差异"seldom a problem" | 否决 Tauri | High | #13451 修复时 |
| pdf.js 在 WebKit 上只是"Mostly" | [pdf.js FAQ](https://github.com/mozilla/pdf.js/wiki/Frequently-Asked-Questions)（官方） | 10-26 | 现代构建只列 Firefox / Chrome | — | Tauri（mac / linux）与 Safari 用户 | Medium | pdfjs-dist 大版本 |
| Sequoia 起只能在设置里"仍要打开" | [Apple 开发者新闻](https://developer.apple.com/news/?id=saqachfa)、[Apple 支持](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac)（官方） | 10-26 | Control-click 绕过已移除 | — | 所有 mac 形态 | High | 新 macOS 发布 |
| 公证需 $99/年 Developer Program | [Developer ID](https://developer.apple.com/developer-id/)（官方） | 10-26 | 只有 Account Holder 能建证书 | — | mac 真正的解法 | High | 价格变化 |
| SmartScreen 对未签名文件从零积累信誉，EV 不再直接绕过 | [MS Learn](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)（08-17 更新） | 10-26 | 原文 | — | Windows | High | 每年 |
| Artifact Signing 个人开发者只限美国 / 加拿大 | [MS Learn quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart)（10-08 更新） | 10-26 | 原文 | — | Windows 签名暂不可行 | High | 地区列表变化 |
| 只绑 localhost 挡不住 DNS rebinding，标准修法是 Host 白名单 | [Vite GHSA](https://github.com/vitejs/vite/security/advisories/GHSA-vg6x-rcgg-rjx6)、Ollama `server/routes.go`、[GitHub 安全博客](https://github.blog/security/application-security/dns-rebinding-attacks-explained-the-lookup-is-coming-from-inside-the-house/) | 10-26 | 三方一致 | "攻击不可靠"说法被同文反驳 | 守护进程 :3000 | High | — |
| 只保护部分路由是 2026 年本类漏洞的主要形态 | jupyter-mcp-server CVE-2026-77359、Glances CVE-2026-32632 复盘 + 本仓库代码 | 10-26 | 两例都是部分路由漏检；本仓库只有连接器路由有检查 | — | 必须全局中间件 | High | 中间件上线后 |
| Chrome 142 本地网络访问提示不覆盖顶层导航 | [Chrome 博客](https://developer.chrome.com/blog/local-network-access)、WICG explainer | 10-26 | 原文 | 各浏览器覆盖不同 | 浏览器防线不够 | Medium | Chrome / Safari 变化 |
| electron-updater：macOS 必须签名；Windows NSIS、Linux AppImage 支持；GitHub Releases 开箱即用 | [electron-builder 自动更新文档](https://www.electron.build/docs/features/auto-update)（官方） | 10-26 | "macOS application must be signed in order for auto updating to work" | — | 自动更新分平台 | High | electron-builder 大版本 |
| electron-updater 在未签名 Windows 构建上跳过签名校验 | `electron-updater@6.6.2/out/NsisUpdater.js:84-99`（源码） | 10-26 | `publisherName == null` 时 `verifySignature` 直接返回 `null` | — | Windows 未签名可自动更新（完整性靠 `latest.yml` 的 sha512） | High | electron-updater 大版本 |
| Sparkle 可用于 ad-hoc 签名的 Electron 应用 | [Innei 博客](https://innei.in/en/posts/tinkering/electron-sparkle-updater-extraction)（实践者）、[Sparkle 文档](https://sparkle-project.org/documentation/)（官方） | 10-26 | 实践者称"Sparkle supports ad-hoc signing"；官方只说 Developer ID "if possible"，未明说 ad-hoc | 官方提到 ad-hoc 本地运行可能被 Library Validation 拦 | macOS 自动安装的候选，需 N-API 桥 | Low | 需要时实测 |

### 2.3 维度 1：同类工具怎么发 UI

**推荐**：先做服务器 + 页面，桌面壳作为一层，只负责监管已有后端子进程 [Source quality: Medium–High]

- ComfyUI 在服务器 + 浏览器之上加 Electron，明说为了非技术用户、签名（打开不报警）和自动更新；便携版保留到桌面版稳定。代价：Desktop 反馈区以"启动不了"为主
- Ollama 2025 年的 app（Go + 系统 WebView）、Stirling-PDF（Tauri）、AnythingLLM 桌面版都在壳里跑一个本地 HTTP 后端；前两者把后端当子进程监管，并为端口冲突专门写了处理
- Jupyter、SillyTavern、Syncthing 只有服务器 + 浏览器，用户基数大，但都要用户管一个终端窗口；Syncthing 官方把 Windows 用户指向第三方托盘包装
- 对抗检查：反方证据存在——面向非技术用户的工具几乎最后都加了壳。它说明壳是终态；是否"现在"做由 §3.4 用户决定

### 2.4 维度 2：如果加壳，选哪种

**推荐**：Electron 薄壳 + 拉起自带 SEA 子进程，复用 SEA 自己的守护进程逻辑 [排除进程内：High；子进程方案：Medium]

| 能力 | Electron 进程内 | **Electron + SEA 子进程** | Tauri + SEA 子进程 | 不加壳（浏览器） |
| --- | --- | --- | --- | --- |
| 复用已在跑的守护进程 | ✗ 两个进程写库 | ✓ | ✓ | ✓ |
| 不用重编原生模块 | ✗ better-sqlite3 | ✓ | ✓ | ✓ |
| 一键 PDF | ✓ | ✓ `printToPDF` 加载的就是 :3000 页面 | ✗ 无 API，macOS iframe 打印坏 | 打印对话框，或驱动用户的 Chrome |
| 三平台渲染一致 | ✓ | ✓ | ✗ | 取决于用户浏览器 |
| 无终端窗口 | ✓ | ✓ | ✓ | ✗ |
| 增加体积（mac arm64） | 约 +115 MB | 约 +115 MB（+40%） | 几 MB（Linux AppImage +90 MB） | 0 |
| 自动更新 | electron-updater | electron-updater | updater 插件 | 自写 |

"一键 PDF"一行是调研时的比较维度；PDF 导出已由用户去掉（A4），不计入选择理由。

- 对抗检查：子进程崩溃留孤儿进程占端口；Windows 关机时 `before-quit` 不触发（本设计不在退出时杀守护进程，二者影响都小）。Paseo（同样是 Node 守护进程）离开 Tauri："I was building Electron with extra steps"

### 2.5 维度 3：系统信任门槛

**推荐**：壳去不掉"无法验证开发者"；macOS 对整个应用包做 ad-hoc 签名 + README 带截图的首次启动放行说明；Windows 用户点一次"仍要运行" [Source quality: High]

| 平台 | 未签名 .app / .exe 双击 | 未签名 CLI | 绕过 | 根治成本 |
| --- | --- | --- | --- | --- |
| macOS 15–27 | 被拦，设置里"仍要打开" + 密码 | 被杀进程；sidecar 里每个 `.node` 可能各弹一次 | `xattr -dr com.apple.quarantine` | $99/年公证 |
| Windows | SmartScreen →"仍要运行"；开了智能应用控制则无法放行 | 从 cmd 启动通常不弹 | "仍要运行" | 签名服务个人只限美加，且签了也要积累信誉 |
| Linux | 无 | 无 | — | 0 |

- 签名缺失或损坏的 Apple Silicon 程序，提示是"已损坏"，比"无法验证开发者"更吓人，所以 ad-hoc 签名要覆盖整个包（壳、SEA、每个 `.node` / `.dylib`）
- 一个 .app 可能把 CLI 形态的多次弹窗减成一次——壳的小优点
- Homebrew 5.0 已弃用 `--no-quarantine` 并要求 cask 签名，不再是绕路

### 2.6 维度 4：托管与自动更新的落地细节

- **空闲退出**：页面开着但没请求，10 分钟后守护进程退出 → 页面心跳（§3.2）
- **安全**：托管不新增攻击面（:3000 早就开着），但给别人用之前必须补全局中间件（§4.1）。上传是 multipart，Content-Type 检查保护不了它，主防线是 Origin / `Sec-Fetch-Site`
- **自动更新**：electron-updater + GitHub Releases。Windows NSIS 未签名可装（源码核对见账本）；Linux AppImage 可装；macOS Squirrel.Mac 必须签名 → v1 只检查并提示，打开下载页
- **版本错配**：自动更新后旧版本守护进程可能还在跑；`/health` 带版本，壳发现错配时重启守护进程（§4.4）

## 3. 设计讨论

### 3.1 决定 1：托管前端——从"打开用户的浏览器"到"Electron 窗口的内容来源"

我最初的推荐是先只做托管加一键启动：同学双击 `citemine`，守护进程起来，系统浏览器自动打开页面；Electron 推迟到公开发布并买了 Apple 开发者账号之后。理由是这一步约一天、是 Docker 兜底和将来 Electron 的共同前提，而且壳的独占能力（一键 PDF、托盘、关标签后的通知、Linux 渲染一致）当前都是锦上添花。我同时指出一个代价：macOS 从 Finder 双击 Unix 可执行文件会先弹 Terminal 窗口，Windows 会闪控制台。

用户的回答把方向转了："electron不是自带一个浏览器吗 为什么要在用户的浏览器上打开"。也就是说，终端窗口和"在用户浏览器里开一个标签"本身就是用户不想要的体验，Electron 自带 Chromium 正好消掉这两点。

于是托管的角色变了：它不再是"给用户浏览器看的页面"，而是 **Electron 窗口加载的内容来源**。窗口 `loadURL("http://127.0.0.1:3000/")` 而不是加载壳里打包的一份前端，有三个理由：同源（前端零改动）；前后端都来自同一个 SEA，版本永远一致；只有一份构建。浏览器访问成了副产品——用户自己开发、CLI 用户、将来 Docker 都直接访问这个地址，所以"打开浏览器"的启动命令从范围里删掉。

### 3.2 决定 2：守护进程生命周期——心跳，兼作预加载

我给了两个选项：页面定期发心跳、关掉 10 分钟后守护进程退出；或者 UI 拉起的守护进程永不退出。用户选心跳，并补了一个我没提到的好处："守护进程生命周期 发心跳呗 这样下次打开如果不超过10分钟还能秒开 相当于preload"。

这让心跳不只是"别让开着的页面死掉"的补丁，而是一个产品属性：关窗后 10 分钟内重开，守护进程、数据库连接、CoreML 会话都还热着，窗口秒开；超过 10 分钟没人用就释放内存。DR 在跑时空闲退出本来就不触发（`getRunningTaskIds()` 非空）。这也决定了 §3.6 的退出语义：退出壳不杀守护进程，只是停止心跳。

### 3.3 决定 3：安全中间件作为第 0 步

调研子 agent 指出、我随后亲自核对的三处代码缺口（§2.1）与托管无关：:3000 本来就开着，任何网页都能借 DNS rebinding 变成同源读走 `/api/settings` 里的 key，或者用简单请求触发写操作。我建议作为托管的第 0 步一起做，用户同意。修法按 2026 年两起"只保护部分路由"的 CVE 教训，做成一个挂在所有路由之前的全局中间件，而不是逐路由补。

### 3.4 决定 4：Electron 现在就做，SEA 子进程薄壳

我推荐推迟 Electron，触发条件写成"公开发布 + Apple 开发者账号"，到时做 SEA 子进程薄壳，并在 03-14 文档标注进程内方案作废。用户同意薄壳形态和作废标注，但推翻了触发条件："electron可以现在就做 一大把开发者没有开发者账号的"。

这个判断有证据支持：调研对抗检查找到大量开源 Mac 应用不做公证、在 README 写 `xattr` 或"仍要打开"步骤，有维护者直说"is not signed and won't be"。§2.5 也说明加不加壳都绕不开这道门槛——不加壳的 CLI 一样被拦，甚至可能每个 `.node` 各弹一次；所以"没有账号"不是推迟壳的理由，它影响的是首次启动说明怎么写。

形态上，子进程薄壳胜出的关键是和单守护进程架构一致：壳只是又一个瘦客户端。进一步，壳连守护进程逻辑都不用写——直接执行自带 SEA 的 `citemine serve --daemon`，健康检查、端口文件、数据目录、拉起守护进程全由 SEA 里已有的 `ensureDaemon` 负责（第一原则 #5）。壳里不加载任何原生模块，05-07 担心的"cmake-js + @electron/rebuild 乘法式复杂度"不出现。

### 3.5 决定 5：数据目录——补上 04-09 的决定

核对壳从 `/Applications` 启动的前提时发现，04-09 §6.2 打了 ✅ 的 `env-paths` 数据目录从未实现，6 处各写 `?? "data"`。这是第一原则 #20 的前提漂移：决定被记成已完成，下游（SEA、MCP、即将到来的桌面壳）都默认它成立。它不只是桌面版的阻断——现在的 SEA 和 MCP 用户就会在不同工作目录得到不同数据库。我建议打包版默认用系统应用数据目录、源码开发继续用仓库 `data/`、`CITEMINE_DATA_DIR` 覆盖一切、6 处收敛到 `Lib/Paths.ts` 一个函数；0 用户不写迁移。用户确认。

### 3.6 决定 6–8：发布物、签名、关窗退出

- **发布物**：桌面版（mac dmg + zip、Windows NSIS、Linux AppImage，内含 SEA）与独立 CLI 版（现有 SEA 压缩包，给 MCP / CLI / 无图形界面的 Linux）都发，CI 里 SEA 只构建一次。用户确认
- **签名**：macOS 整包 ad-hoc 签名 + 首次启动说明；Windows 不签名。用户确认
- **关窗与退出**：macOS 关窗口应用留在 Dock（系统惯例），点 Dock 图标重开窗口；退出壳不杀守护进程，心跳停后 10 分钟自然退出、DR 在跑就跑完；暂不做托盘。用户确认
- `/health` 加 `service` / `version`，壳和 `ensureDaemon` 据此确认端口上是 CiteMine。用户确认

### 3.7 决定 9：自动更新——自行分发能做，但 macOS 例外

我原本建议 v1 不做自动更新，理由是 macOS 自动更新要求 Developer ID 签名。用户反驳："自动更新 好像也能做 毕竟我们是自行分发的"。

补充核对后，用户的判断在 Windows 和 Linux 上成立：electron-builder 文档列出 Windows NSIS、Linux AppImage 支持自动更新、GitHub Releases 开箱即用；electron-updater 源码（`NsisUpdater.js:84-99`）在构建没有 `publisherName`（即未签名）时直接跳过签名校验，完整性靠 `latest.yml` 里的 sha512。macOS 上不成立：文档原话 "macOS application must be signed in order for auto updating to work"。有个候选是 Sparkle——一位实践者报告它支持 ad-hoc 签名，但 Sparkle 官方文档没有明说，而且要在壳里加一个 N-API 原生桥，正好破坏"壳内零原生模块"的设计。

所以落地是：同一个 electron-updater，Windows / Linux 自动下载、退出时安装；macOS 设 `autoDownload = false`，检测到新版就提示并打开 Release 下载页。macOS 自动安装留作开放问题（§6）。

### 3.8 被否决的方案

| 方案 | 否决理由 | 谁否决 |
| --- | --- | --- |
| 03-14：Hono 跑在 Electron 主进程 | better-sqlite3 要重编；主进程阻塞冻结 UI；和 CLI 拉起的守护进程抢库；动态端口断连接器 | 调研 + 用户确认作废 |
| Tauri + SEA 子进程 | 三套 WebView；pdf.js 在 WebKit 上"Mostly"；macOS 打印 / 导出缺口；子进程打包"成了单独一个项目" | 调研 |
| 不加壳：双击启动 + 打开系统浏览器 | 终端窗口、开在用户浏览器标签里 | 用户（§3.1） |
| Electron 推迟到有 Apple 开发者账号 | 加不加壳都绕不开签名门槛；大量开源应用不公证照样发 | 用户（§3.4） |
| v1 不做自动更新 | Windows / Linux 未签名可做 | 用户（§3.7），核对后部分成立 |
| UI 拉起的守护进程永不退出 | 闲置时白占内存；心跳已能兼顾秒开 | 用户（§3.2） |
| 打开浏览器的启动命令 | 有了 Electron 窗口，浏览器用户直接访问地址即可 | 随 §3.1 删除 |

## 4. 设计

### 4.1 安全中间件（第 0 步）

`src/App.ts` 在所有路由之前挂一个全局中间件：

- **Host 白名单**：`Host` 必须是 `127.0.0.1:<port>` 或 `localhost:<port>`，否则 403。白名单从设置 / 环境变量可扩展（将来 Docker 绑 `0.0.0.0` 时需要）
- **跨站写操作**：非 GET / HEAD 请求，`Sec-Fetch-Site` 为 `cross-site` 时拒绝；带 `Origin` 时必须是 `http(s)://localhost|127.0.0.1(:port)` 或 `chrome-extension://…`（连接器路由另有 token + Origin 认证，保持不变）。这是 multipart 上传的主防线
- **JSON 路由拒绝非 JSON**：在 `src/Lib/Validator.ts` 的 `zValidator` 包装里，`json` 目标遇到非 `application/json` 的 Content-Type 直接 415，不再按 `{}` 校验

### 4.2 数据目录

- `src/Lib/Paths.ts` 新增 `resolveDataDir()`：`CITEMINE_DATA_DIR` → 正式发行版（`__CITEMINE_RELEASE__`：便携包 / Docker / SEA / 桌面版）用 `env-paths("citemine", { suffix: "" }).data` → 开发（tsx 源码与仓库 `dist/` bundle，MCP 运行的就是后者）用仓库 `data/`。10-31 修正：原先按 `__CITEMINE_PACKAGED__` 判断，仓库 `dist/` 也被当成打包版，MCP 因数据目录不一致而启动失败（见 `docs/plans/2026-10-27-docker-distribution-and-runtime-settings.md`）
- 6 处 `?? "data"` 全部改为调用它；`DB/Client.ts` 在导入时读取，函数必须无副作用
- 桌面壳不自选目录（不用 Electron `app.getPath("userData")`），完全交给 SEA，保证 CLI、MCP、桌面版同一份数据

### 4.3 后端托管前端

- 构建：`scripts/build.mjs` 与 `scripts/build-sea.mjs` 把 `frontend/dist` 复制到 `resources/frontend`；CI 在 SEA 构建前跑 `yarn --cwd frontend build`
- 守护进程：`resolveResource("frontend")` 存在时，在 API 路由之后挂 `serveStatic`；非 `/api/*` 的 GET 未命中文件时回退 `index.html`（SPA 路由）；`/api/*` 未命中仍走现有 JSON 404。源码开发时目录不存在，照旧用 Vite `:5173`
- 缓存：带哈希的 `assets/*` 长缓存，`index.html` 不缓存——更新后页面立刻用新资源
- 心跳：前端在页面打开期间每 2 分钟 `GET /health`（后台标签计时器被节流到至少每分钟一次，仍在 10 分钟之内）
- `/health` 返回 `{ status, service: "citemine", version }`；`ensureDaemon` 要求 `service === "citemine"` 才算已在运行

### 4.4 Electron 薄壳

**位置**：仓库根 `desktop/`（与 `frontend/` 平级，独立 `package.json`：`electron`、`electron-builder`；`electron-updater` 留阶段 3），根依赖不变。

**启动流程**：

```
双击 CiteMine
  → requestSingleInstanceLock()（第二个实例只聚焦已有窗口）
  → execFile(<resources>/citemine/citemine, ["serve", "--daemon", "--json"], { windowsHide })
       └ SEA 内 ensureDaemon：校验服务 / 数据目录 / 版本 → 未运行则拉起 → 输出 {port, version, dataDir}
       └ 双方都是发布版 SEA 且构建身份（版本 + 可执行文件哈希）不同时 POST /shutdown/idle；忙碌则报错，无任务时等待退出并重启。开发版或无构建 ID 的旧守护进程只在版本相同时复用，从不被停止（§8）
  → BrowserWindow.loadURL("http://127.0.0.1:<port>/")
       contextIsolation: true, sandbox: true, nodeIntegration: false；v1 无 preload
```

- `citemine serve --daemon --json`：CLI 新增 `--json`，输出一行结构化结果供壳读取（不解析人读文本，教训 #12）
- 外链：`setWindowOpenHandler` / `will-navigate` 把非本源的 http(s) 链接（DOI、出版社页面）交给 `shell.openExternal`；本源 PDF / 文档在独立的隔离子窗口打开，保留主窗口。所有子窗口复用导航防护，不允许任意协议或 webview
- 失败：SEA 退出码非 0 或端口被非 CiteMine 程序占用 → 原生对话框说明原因与日志位置（`<数据目录>/logs`）
- 关窗：macOS 关窗留 Dock，`activate` 时重跑启动流程（守护进程可能已空闲退出）；Windows / Linux 关最后一个窗口即退出壳
- 后端中途退出：本源主框架加载失败（`did-fail-load`）与系统唤醒（`powerMonitor` `resume`）时重跑启动流程；页面加载失败或守护进程是新拉起的才重新加载（§8.2）
- 退出：不杀守护进程

**打包（electron-builder）**：

- `extraResources`：SEA 与 `node_modules` → `citemine/`，资源 → `citemine/assets`，由壳传 `CITEMINE_RESOURCES_DIR`；都在 asar 外，无需 `@electron/rebuild`。显式复制原生依赖，保留包内相对链接；`assets` 避免 macOS 的 `resources` bundle 识别问题
- 目标：mac `dmg` + `zip`（zip 用于生成 `latest-mac.yml`）、win `nsis`、linux `AppImage`
- macOS：整包 ad-hoc 签名（壳、SEA、每个 `.node` / `.dylib`）；不公证
- 发布：与独立 CLI 版同一个 Release，附带 `latest*.yml`

**自动更新（electron-updater，GitHub Releases provider）**：

- Windows / Linux：启动后检查，后台下载，退出时安装
- macOS：`autoDownload = false`，有新版时提示并 `shell.openExternal` 打开 Release 页
- Docker 与独立命令行版（12-07 用户要求列入待办）：目前没有任何更新提醒，设置 → 关于只有发布页链接，镜像也不发布到镜像仓库，用户只能自己 `git pull` 后重新构建。随阶段 3 一起做：设置 → 关于对照 GitHub Releases 的最新版本，有新版时提示，Docker 下同时给出升级命令（`git pull` 后 `docker compose up -d --build`，数据卷保留，表结构启动时自动迁移）

### 4.5 CLAUDE.md「Electron 运行时约束」随之修订

原条目（better-sqlite3 需 `@electron/rebuild`、`.node` 文件 `asarUnpack`）基于进程内方案，改为：壳不加载原生模块，SEA 文件夹放 `extraResources`；窗口 `contextIsolation` + `sandbox`、单实例锁、退出不杀守护进程。守护进程侧的 SSE 约束不变。

## 5. 实施路线

| 阶段 | 范围 | 估算 | 验收 |
| --- | --- | --- | --- |
| **0 前置** | §4.1 安全中间件；§4.2 数据目录收敛；`/health` 加 `service` / `version`，`ensureDaemon` 校验 | 约半天 | 伪造 `Host: evil.com` 的请求 403；跨站 `text/plain` POST 与 multipart 上传被拒；连接器配对 / 上传仍正常；在两个不同目录运行 SEA 命令行指向同一库；Claude Code 拉起 MCP 不再在项目里建 `data/`；源码开发仍用仓库 `data/` |
| **1 托管** | §4.3：构建复制、`serveStatic` + SPA 回退 + 缓存头、心跳、CI 前端构建、README 改为"浏览器访问 http://127.0.0.1:3000" | 约半天 | SEA 版访问 `/`、`/search`、`/dr/:id` 刷新都能打开；`/api/不存在` 仍返回 JSON 404；页面闲置 15 分钟守护进程不退出，关页 10 分钟后退出 |
| **2 桌面壳** | §4.4：`desktop/`、`serve --daemon --json`、启动 / 版本错配 / 关窗 / 外链 / 失败对话框、electron-builder、ad-hoc 签名、CI 产物、README 首次启动说明（带截图） | 约 1–1.5 天 | 三平台双击出窗口、无终端窗口；先用 CLI 拉起守护进程再开桌面版不会起第二个；退出壳后 CLI 仍可用；DOI 链接在系统浏览器打开；**macOS 实测**：Safari 下载 + 归档实用工具解压后的提示文案与次数；**Windows 实测**：SmartScreen 一次后 `.node` 正常加载；装在含中文的路径下（中文用户名的默认按用户安装目录、或手选的中文目录）本地 PDF 提取可用（§8.3） |
| **3 自动更新** | §4.4 自动更新 | 约半天 | 发两个测试版本：Windows / Linux 从旧版自动升级成功；macOS 弹出提示并打开 Release 页；升级后版本错配逻辑重启守护进程 |
| **4 以后** | 托盘；Docker 兜底（Host 白名单可配置）；macOS 自动安装（§6）。不含 PDF 导出（用户已去掉，见 A4） | — | 各自立项 |

## 6. 开放问题

1. **macOS 自动安装更新走哪条路**：Sparkle（实践者报告 ad-hoc 可用，但壳要多一个 N-API 原生桥）还是买 Developer ID（$99/年，同时解决公证与 Squirrel.Mac）。v1 只提示；等有 macOS 外部用户时再定。

## 7. 来源

**同类产品**：[ComfyUI v1 发布](https://blog.comfy.org/p/comfyui-v1-release)、[Comfy Desktop 反馈区](https://forum.comfy.org/c/v1-feedback/6)、[Comfy-Org/desktop](https://github.com/Comfy-Org/desktop)、[Ollama 新 app](https://ollama.com/blog/new-app)、[Ollama app/server/server.go](https://raw.githubusercontent.com/ollama/ollama/main/app/server/server.go)、[Stirling-PDF](https://github.com/Stirling-Tools/Stirling-PDF)、[AnythingLLM 桌面版](https://docs.anythingllm.com/installation-desktop/overview)、[Open WebUI 快速开始](https://docs.openwebui.com/getting-started/quick-start/)、[Open WebUI Alternatives](https://docs.openwebui.com/alternatives/)、[LM Studio 0.4.0](https://www.lmstudio.ai/blog/0.4.0)、[Jan changelog](https://jan.ai/changelog/2025-07-31-llamacpp-tutorials)、[Jupyter 运行文档](https://docs.jupyter.org/en/stable/running.html)、[SillyTavern Windows 安装](https://docs.sillytavern.app/installation/windows/)、[Syncthing 社区包装](https://docs.syncthing.net/users/contrib.html)、[Zotero 连接器不可用](https://www.zotero.org/support/kb/connector_zotero_unavailable)

**技术文档**：[Electron 原生模块](https://www.electronjs.org/docs/latest/tutorial/using-native-node-modules)、[Electron 性能](https://www.electronjs.org/docs/latest/tutorial/performance)、[Electron V8 memory cage](https://www.electronjs.org/blog/v8-memory-cage)、[Electron webContents](https://www.electronjs.org/docs/latest/api/web-contents)、[Electron 代码签名](https://www.electronjs.org/docs/latest/tutorial/code-signing)、[electron-builder 自动更新](https://www.electron.build/docs/features/auto-update)、[Node-API](https://nodejs.org/api/n-api.html)、[Tauri sidecar](https://v2.tauri.app/develop/sidecar/)、[Tauri Node.js sidecar](https://v2.tauri.app/learn/sidecar-nodejs/)、[Tauri webview 版本](https://v2.tauri.app/reference/webview-versions/)、[Tauri #13451](https://github.com/tauri-apps/tauri/issues/13451)、[Six months with Tauri](https://hackernoon.com/six-months-with-tauri-the-benefits-and-the-bill)、[pdf.js FAQ](https://github.com/mozilla/pdf.js/wiki/Frequently-Asked-Questions)、[Sparkle 文档](https://sparkle-project.org/documentation/)、[Innei：electron-sparkle-updater](https://innei.in/en/posts/tinkering/electron-sparkle-updater-extraction)、[Recall.ai 非 Electron 集成](https://docs.recall.ai/docs/integrating-with-non-electron-apps)

**系统信任**：[Apple Gatekeeper 变更](https://developer.apple.com/news/?id=saqachfa)、[Apple 打开未知开发者应用](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac)、[Apple Developer ID](https://developer.apple.com/developer-id/)、[Eclectic Light：运行未公证代码（2026）](https://eclecticlight.co/2026/08/11/how-can-you-run-code-that-hasnt-been-notarised/)、[Eclectic Light：隔离标记](https://eclecticlight.co/2020/10/29/quarantine-and-the-quarantine-flag/)、[Homebrew 5.0](https://brew.sh/2025/11/12/homebrew-5.0.0/)、[SmartScreen 信誉](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)、[智能应用控制](https://support.microsoft.com/en-us/topic/what-is-smart-app-control-285ea03d-fa88-4d56-882e-6698afdb7003)、[Artifact Signing quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart)

**本地安全**：[Vite DNS rebinding 公告](https://github.com/vitejs/vite/security/advisories/GHSA-vg6x-rcgg-rjx6)、[GitHub：DNS rebinding](https://github.blog/security/application-security/dns-rebinding-attacks-explained-the-lookup-is-coming-from-inside-the-house/)、[Chrome 本地网络访问](https://developer.chrome.com/blog/local-network-access)、[MCP transports 规范](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)、[jupyter-mcp-server 漏洞复盘](https://pluto.security/blog/notebook-backdoor-jupyter-mcp-server/)、[Glances CVE-2026-32632](https://www.miggo.io/vulnerability-database/cve/CVE-2026-32632)

**代码库**：`src/Server.ts`、`src/App.ts`、`src/CLI.ts`、`src/Lib/DaemonClient.ts`、`src/Lib/Paths.ts`、`src/Lib/Validator.ts`、`src/Routes/Settings.ts`、`src/Routes/BrowserConnector.ts`、`src/Routes/Papers.ts`、`frontend/src/Lib/Api/Base.ts`、`frontend/src/Pages/OnboardingPage.tsx`、`scripts/build-sea.mjs`、`node_modules/hono/dist/validator/validator.js`、`node_modules/@hono/node-server/dist/serve-static.mjs`、`electron-updater@6.6.2/out/NsisUpdater.js`

**历史讨论**：03-14 Electron 方案；04-09 分发设计；05-07 构建链复杂度会话；06-18 SEA Session 3–5 与 Docker 兜底决定

**用户判断（10-26，原话）**：

- "electron不是自带一个浏览器吗 为什么要在用户的浏览器上打开"
- "守护进程生命周期 发心跳呗 这样下次打开如果不超过10分钟还能秒开 相当于preload"
- "electron可以现在就做 一大把开发者没有开发者账号的"
- "自动更新 好像也能做 毕竟我们是自行分发的"

## 8. 2026-10-31 修订（代码审查）

### 8.1 版本身份

问题：`Lib/Version.ts` 写死 0.1.0，桌面 `package.json` 也是 0.1.0。桌面更新后，仍在运行的旧守护进程（退出壳不杀它）照样通过相等比较被复用、继续托管旧前端，§4.4 的按版本重启从未触发。

- **semver 唯一来源是根 `package.json`**：tsconfig 别名 `@root/package.json` + JSON import，tsx 与 esbuild（ESM 与 SEA 的 CJS）都直接解析，不加 build.mjs define。OpenAPI 文档版本同源。桌面 `package.json` 的版本只供 electron-builder 与 `app.getVersion()`，preflight 校验它等于根版本、也等于 SEA `--version`。
- **发布版构建 ID = SEA 可执行文件 SHA-256 前 12 位**：`node:sea` 的 `isSea()` 判定发布版；守护进程在监听前算好，更新替换磁盘文件后旧进程仍报告它启动时的构建。本机 122 MB 测试 SEA 启动连哈希约 0.1 s。tsx 开发版和仓库 `dist` / 便携包没有构建 ID（`/health` 的 `build: null`）。
- **为什么这样选**：不能改 `build-sea.mjs` / `build.mjs`（数据目录改动并行进行）。构建期写戳文件，要么排在 build-sea 的 `--zip` 归档之后（归档里缺文件），要么写进仓库 `resources/`（开发版也会读到，把自己当成发布版）；只同步桌面版本号又区分不了同一 semver 的两次构建。哈希可执行文件不依赖构建脚本、不会忘记更新，并与实际运行的二进制一一对应。代价：桌面包内经 electron-builder 重新签名的 SEA 与独立 CLI 包哈希不同，同一构建的两份安装互相视为不同构建；只有桌面壳的 `serve --daemon --json` 会触发替换，且只在旧进程空闲时替换一次，不会来回切换。
- **复用规则**（`Lib/Version.ts` `planDaemonReuse`，`DaemonClient.connectDaemon`）：双方都是发布版且身份不同 → `POST /shutdown/idle`，等健康检查失败且端口文件删除（数据库已关闭）后再拉起自带版本；有任务时 409，报错让用户先结束任务。任一方是开发版 → 只在版本相同时复用，从不停止开发版守护进程（原行为）。10-31 之前的守护进程没有 `build` 字段 → 发布版客户端既不复用也不停止，报错提示 `citemine stop`；这是从 10-28 版本升级时的一次性手动步骤。
- **更旧的守护进程**：10-27 之前的 `/health` 只返回 `{status:"ok"}`，原先报"没有 CiteMine 身份"会误导用户；现在说明它很可能是旧版 CiteMine，并给出 `citemine stop`、`curl -X POST …/shutdown` 或结束进程三种停止方式。
- `serve --daemon --json` 输出增加 `build` 与 `started`（本次调用是否拉起了守护进程）。
- 11-01（验收 #31）：输出再加 `frontend`（取自 `/health`，守护进程是否托管界面）。同版本、同数据目录的 tsx 开发版守护进程会被复用，但它不托管界面，窗口只显示 `{"error":"Route not found"}`；现在壳在 `frontend: false` 时弹窗说明原因与停止方法后退出，不停止、不替换该守护进程（它可能有任务在跑）。
- 未做：Windows 上运行中的 `citemine.exe` 被锁定，阶段 3 自动更新安装前需要先让旧守护进程退出，届时一起处理。

### 8.2 窗口在后端退出后自动恢复

问题：守护进程退出（空闲退出、崩溃、睡眠）后，壳没有 `did-fail-load` 处理、没有存活检查、不会重启，用户一直看到"无法访问"，只能退出重开。

- `desktop/src/main.ts`：首次加载成功后，本源主框架的 `did-fail-load`（忽略 `ERR_ABORTED` 这类被新导航取代的加载）与 `powerMonitor` 的 `resume` 都重跑 `connectBackend()`（即 SEA 的 `serve --daemon --json`，需要时拉起或替换守护进程）。
- 何时刷新：加载失败时重新加载失败的地址；唤醒时只有守护进程是本次新拉起的（`started`）才刷新，后端还在就不刷新，保留页面状态（流式进度由前端自己的挂起恢复处理）。守护进程换了端口时重建窗口，导航防护随之换源。
- 并发触发合并成一次恢复，恢复中再次加载失败不会循环；失败弹窗提示「视图 → 重新加载」重试，不退出壳。首次启动失败仍按原逻辑弹窗退出。
- 约束不变：壳不加载原生模块，退出壳不杀守护进程，单实例锁。没有另加轮询式存活检查：页面的 2 分钟心跳 + 上述两个事件已覆盖"窗口开着、后端没了"的场景。
- 同批修复的守护进程侧根因见 `docs/plans/2026-10-27-docker-distribution-and-runtime-settings.md`「2026-10-31」：睡眠醒来后空闲检查不再立即退出；缺失资源的 404 不再带长缓存头。
- 验证：desktop typecheck / lint 通过；未打包运行真实应用（`yarn test:desktop` 需要先构建 SEA 与安装包），睡眠唤醒与杀掉后端后的恢复待本机实测。

### 8.3 2026-11-16 Windows 非 ASCII 路径下加载 docext

问题：路径从 JS 以 UTF-8 传进 docext；Windows 的窄字符 API 按系统代码页（中文系统是 CP936）解读字符串，路径里有非 ASCII 字符就打不开。NSIS 配置是 `oneClick: false`、允许改安装目录，默认按用户装在 `C:\Users\<用户名>\AppData\Local\Programs\` 下，中文用户名或手选的中文目录都会碰上。和 MioSub 的 MIOSUB-A 同一类（`docs/research/2026-05-21-miosub-architecture-lessons-case-study.md` §4.2），这次是在读那批 Sentry 调查时对照出来的。

逐个核对 docext 原生层的路径入口：

| 入口 | 修复前 | 处理 |
| --- | --- | --- |
| ORT 模型（版面、字形分类器） | 已转宽字符 | 不变 |
| 写图片 | `u8path` + `_wfopen` | 不变 |
| PDF 与字体（MuPDF 1.27.0） | `fz_open_file` → `fz_fopen_utf8` → `_wfopen`（读 1.27.0 源码 `stream-open.c`、`time.c`、`stream-read.c`；`fz_is_directory` 未读） | 不变 |
| ORT 动态库 | `SetDllDirectoryA` + `LoadLibraryA`：版面初始化失败 | 改用 `SetDllDirectoryW` + `LoadLibraryW` |
| TATR（ncnn） | `load_param` / `load_model(const char*)`，内部是 `fopen`：表格模型初始化失败 | 改用 ncnn 的 `wchar_t*` 重载 |

两处失败都在 `init()` 里，所以任何一处失败，整个本地 PDF 提取都用不了。UTF-8 转宽字符的函数原来在 `layout.cpp`、`glyph_model.cpp` 各有一份，现在提到 `packages/docext/native/src/utf8_path.h`。`scripts/smoke-test.mjs` 增加了一项检查：在非 ASCII 临时目录里打开 PDF、加载一个最小的 ncnn 网络，Windows 上还会从这个目录加载 ORT 动态库。这项检查不需要模型文件，`docext-build` 与 `package.yml` 的 Windows 任务都会跑；那里的代码页是 1252，旧代码在 ncnn 这一步会失败。

验证：macOS 构建通过，在中文目录下三个模型都能加载，冒烟测试通过。打包工作流会从源码编译 docext，所以下一次打包就带上这个修复，不需要先发 docext 新版本。

修复前后实测（11-16，Windows 11 ARM64 虚拟机，系统 zh-CN、代码页 936，x64 Node 22.23.5 在模拟下运行）：同一份模型分别放进三组目录，每个目录单独起一个进程（脚本在会话临时目录，没进仓库）。

- 修复前用已发布的 `@citemine/docext-win32-x64@0.5.0`。它的原生源码和修复前一致，导入的是 `LoadLibraryA` 与 `SetDllDirectoryA`。
- 修复后用 CircleCI 第 4 条流水线（提交 `5b68cdf`）编出的 `docext.node`，sha256 前缀 `23f3f3d0`。它导入的是 `LoadLibraryW` 与 `SetDllDirectoryW`，还带有 ncnn 宽字符加载路径的报错字符串 `_wfopen %ls failed`。ORT 的三个 DLL 用 0.5.0 里同版本（1.22.0）的那几个。

| 目录 | 版本 | PDF | TATR | 版面（ORT 动态库） | 字形模型 |
| --- | --- | --- | --- | --- | --- |
| ASCII | 0.5.0 / 修复后 | 成功 / 成功 | 成功 / 成功 | 成功 / 成功 | 成功 / 成功 |
| `中文路径\模型` | 0.5.0 | 成功 | `Failed to load TATR param` | `Failed to load ORT library` | 跟着失败（要先初始化版面模型） |
| `中文路径\模型` | 修复后 | 成功 | 成功 | 成功，从这个目录加载了 `onnxruntime.dll` | 成功 |
| `한국어\모델`（字符不在 CP936 里） | 0.5.0 | 成功 | 失败，同上 | 失败，同上 | 跟着失败 |
| `한국어\모델` | 修复后 | 成功 | 成功 | 成功，从这个目录加载了 `onnxruntime.dll` | 成功 |

测这类问题时有两个坑：

- **残留目录会造成假通过。** 窄字符 API 把 UTF-8 字节按 CP936 解读，落到乱码路径上（「中文路径」读成「涓枃璺緞」）。如果那个乱码目录里正好有一份残留副本，就会加载它、显得一切正常。第一轮就是这样：中文目录看上去全部通过，实际加载的是乱码目录里的 DLL。测试前要先删掉乱码路径。冒烟测试每次用 `mkdtemp` 新建随机目录，不会遇到这个问题。
- **Node 22 的 `fs.cpSync` 本身有同类问题。** 在 Windows 上复制到非 ASCII 目标路径时，它会写进乱码目录；单个文件用 `copyFileSync` 复制则正常。运行时代码（`src/`、`desktop/src`、`packages/docext/src`）没有用到 `cpSync`，只有构建脚本在用，跑在 CI 和开发机的 ASCII 路径上。

Windows 编译：GitHub Actions 因为账户付款或支出上限的问题，任务全部起不来（11-16），所以另加了 `.circleci/config.yml`。它只编 Windows、只在这个分支上跑，用 CircleCI 免费版，CircleCI 项目已经在 `github/corvo007` 组织下建好。第 4 条流水线全部通过，冒烟测试里中文路径那一项也是在 Windows runner 上通过的。前三条流水线踩了几个坑：

- CircleCI 的 Windows 镜像里同时有 VS2026 Build Tools（没装 C++ 编译器）、VS 2022 Build Tools 和 VS 2022 Community。cmake-js 自己选会挑最新的那个，然后报找不到编译器，所以配置里固定了 `-G "Visual Studio 17 2022" -A x64`；`cmake.exe` 从第一个带它的 VS 实例里取。GitHub 的 `windows-latest` 镜像以后装上 VS2026 时，`docext-build.yml` 也会遇到同样的问题。
- Windows 上加载过 ORT 的进程，在退出之前都删不掉那个 DLL（报 `EPERM`），所以冒烟测试改成在子进程里加载 ORT。

还要做的：这份 CircleCI 配置只在这个分支上触发。合并进 main 之后，要不要改成在 main 上也跑，等 GitHub Actions 能用了再定。

### 8.4 2026-11-29 待办：Windows 运行库与安装体积（未排期，用户定「先加待办、先不做」）

**VC++ 运行库随包带上。** Electron 45 的 Windows 包和 Node 都不带 VC++ 运行库。没装过 VC++ Redistributable 的 Windows 上本地提取多半加载失败；11-22 的虚拟机首装测试没暴露，大概是那台系统里本来就有。**12-02 按 docext 0.5.1 Windows 平台包的 PE 导入表（`objdump -p`）重列**（统一运行时之后已无 NCNN 与 OpenMP，`VCOMP140` 不再需要）：

| 文件 | 依赖的 VC++ 运行库 |
|---|---|
| `docext.node` | `MSVCP140`、`VCRUNTIME140`、`VCRUNTIME140_1` |
| `onnxruntime.dll`（1.31.1） | `MSVCP140`、`MSVCP140_1`、`MSVCP140_ATOMIC_WAIT`、`VCRUNTIME140`、`VCRUNTIME140_1` |
| `crashpad_handler.exe` | `MSVCP140`、`VCRUNTIME140`、`VCRUNTIME140_1` |
| `crashpad_wer.dll` | `VCRUNTIME140` |
| `DirectML.dll`、`dxcompiler.dll` | 无 |

合计五个：`msvcp140.dll`、`msvcp140_1.dll`、`msvcp140_atomic_wait.dll`、`vcruntime140.dll`、`vcruntime140_1.dll`。其中 `MSVCP140_ATOMIC_WAIT` 是 ORT 1.31 新增的（11-29 列清单时未查 ORT），缺它时 `LoadLibraryW` 在选后端之前就失败，强制 CPU 也跑不了（`docs/reports/2026-12-02-unified-ort-review.md` §2 第 4 条）。做法：docext 发布流程把这五个 DLL 从 CI 编译机的 `VC\Redist\MSVC\<版本>\x64\Microsoft.VC14x.CRT\` 复制进 Windows 平台包，与 `docext.node` 同目录（微软允许随应用分发），清单按发布二进制的导入表核对，不手写。验证：在没装过 VC++ 运行库的干净 Windows 上用最终安装包跑一次本地提取。**12-09 已实施**：`corvo007/docext` 已新增 `scripts/bundle-vcruntime.mjs` 经 `dumpbin /dependents` 自动检出并打包上述 5 个 DLL，随 `@citemine/docext-win32-x64@0.5.3` 发布，主仓 `scripts/stage-docext.mjs` 已接入透传，待干净 Windows 实机核验。

**Linux 沙箱（12-02 另记，未核实、未排期）。**Linux 上桌面壳可能以 `--no-sandbox` 运行而 CI 报沙箱通过。Playwright 1.64 在 Linux 自动加 `--no-sandbox`，electron-builder 26.18 的 AppImage `AppRun` 在 `unshare -Ur true` 失败时也加；冒烟只读 `webPreferences.sandbox`。核实做法：普通用户从 AppImage 启动，看实际启动参数与 Chromium 沙箱状态；见 `docs/reports/2026-12-02-unified-ort-review.md` §4。

**安装体积。** Windows 装好后约 1.1 GB（NSIS「所需空间」，不是下载大小；下载大小待 CI 打一次安装包量）。按组成估算：Electron 外壳约 260 MB、本地模型约 300 MB、lancedb 原生模块约 150 MB、两份 ONNX Runtime + DirectML 约 130 MB（docext 一份、语篇标签用的 `onnxruntime-node` 一份）、docext 约 50 MB、Node SEA 约 100 MB。可减的，按收益排：

1. 合并两份 ORT。**12-01 并入 `2026-12-01-unified-inference-runtime.md`**（连同 TATR 从 NCNN 搬到 ORT、Intel Mac 停发）；下面 Windows 一条「1.24 回归」的说法查回原始记录很可能记错了原因，见该文 §4。两份的来历：docext（C++）按路径 `dlopen` 自带的 `libonnxruntime`，跑版面模型和字形 CNN；语篇标签（`Providers/Discourse/DiscourseInference.ts`）用 npm 的 `onnxruntime-node`。两份分别在提取线程和语篇线程里加载进同一个进程，至今没出事，但同进程两份不同版本的 ORT 有符号冲突的隐患，合并后也一并消除。做法：docext 改为加载 `onnxruntime-node` 包里那份库（`resolveOrtDllPath` 已是按路径加载），自己不再带。
   - macOS arm64、Linux x64：两边都是 1.31，可直接合并，约 -30 至 -45 MB。
   - Windows：docext 停在 1.22 DirectML 版（onnxruntime.dll 16 MB + DirectML.dll 18 MB），`onnxruntime-node` 是 1.31（onnxruntime.dll 30 MB + DirectML.dll 18 MB + dxcompiler.dll 17 MB）。1.22 是有意留的：1.24 起 DirectML 的 FusedMatMulActivation 回归让版面模型出错（`setup-deps.mjs` 注释）。前提：先验证 1.31 的 DirectML 跑 PP-DocLayoutV3 与 CPU 逐框一致（教训 #71），通过才合并，约 -35 MB 外加去掉重复的 DirectML.dll 18 MB。
2. 模型首次使用时从 Hugging Face 下载（安装包约 -300 MB）：已定权重放 Hugging Face；代价是第一次本地提取先下载，离线环境要另出带模型的版本。
   - **11-30 用户想法：首次打开、走引导页配置时就在后台开始下载。** 用户在引导页填 API Key、选模型的那一两分钟里，版面模型（124 MB）等就在下，进入主界面时多半已就绪，第一次本地提取不用等。要点：
     - 触发点：引导页（`frontend/src/Pages/OnboardingPage.tsx`）一挂载就请后端开始下载，不等用户点完；后端起一个长任务（`Lib/Pipeline/TaskRegistry.ts`），断点续传、校验 sha256、先写临时文件再改名，下完再触发现有的 `prewarmLocalExtractor` 预热（CoreML 编译约 12 s）。
     - 顺序：先版面模型（PDF 提取必需）和表格模型（55 MB），再字形模型（5 MB），语篇模型（106 MB，入库后的后台标注才用）放最后。
     - 界面：引导页底部一行进度（不打断配置）；没下完就进了主界面，设置页与首次上传处显示进度。下载失败（网络、Hugging Face 在大陆不可达）给出重试和镜像地址（`HF_ENDPOINT` / hf-mirror）选项，不阻塞在线检索与问答。
     - 本库检索、在线检索与回答都不需要这些模型，只有本地 PDF 提取和语篇标签要，所以下载期间应用全部可用，只是上传 PDF 时提示「本地提取模型下载中」或先用在线 OCR（若已配置）。
     - 离线安装包（带模型的版本）跳过这一步。
3. lancedb（11-29 查过）：**没有调试符号**，已 strip（macOS 版 100 MB 里只剩 324 个符号），strip 省不了。大小来自代码本身：机器码 80 MB、异常展开表约 11 MB（`__eh_frame` 6.8 MB + `__gcc_except_tab` 4.7 MB）、常量数据约 6 MB；Windows 150 MB、Linux 139 MB。里面编进了约 250 个 Rust crate，大头之一是 npm 预编译包默认开的云存储特性（`nodejs/Cargo.toml` 的 `default = ["remote", "lancedb/aws", "lancedb/gcs", "lancedb/azure", "lancedb/dynamodb", "lancedb/oss", "lancedb/huggingface"]`）：整套 AWS SDK（含 DynamoDB、STS、SSO）、opendal、reqsign、两套 hyper / h2 / rustls。CiteMine 只连本地目录（`DB/Client.ts`），这些都用不到。DataFusion（过滤与查询引擎）、Arrow、tantivy（全文索引）是核心，去不掉。可做的：自己用 `--no-default-features` 编 lancedb 的 Node 绑定，再开 `lto` / `codegen-units = 1`（上游没有自定义 `[profile.release]`，用的是默认配置）。代价：每个平台、每次升级都要自己编 Rust（编译目录要十几 GB 磁盘），且 LanceDB 目前停在 0.26.2（见 CLAUDE.md），升级本身另有门槛。能省多少要实际编一次才知道。**11-29 用户定裁剪 lancedb 进待办（未排期）**。

   **11-30 实测后降为最低优先级（用户同意）：收益只有约 15–25 MB。** 方法：npm 的 Linux 版 lancedb 0.26.2 带完整符号表（96,674 个函数），按函数名把 92.5 MB `.text` 归到各 crate。去得掉的只有云存储（AWS SDK、opendal、reqsign、DynamoDB，4.4 MB）和远程连接（REST 命名空间、reqwest、hyper / h2 / rustls，3.3 MB），共约 7.7 MB 机器码，连同对应的异常表、常量与展开表约 10–12 MB 文件体积；LTO 与 `codegen-units = 1` 按经验再减约 10%（上游发布只用 `--release --strip`，未实测）。合计 Linux 139 → 约 115–125 MB，macOS / Windows 各约 -15～20 MB。去不掉的大头：SQL 解析 + DataFusion 21.8 MB、Rust 标准库与泛型展开 20.1 MB、Lance 本体 + 向量索引 + tantivy 13.8 MB、Arrow 11.8 MB、tokio / moka / serde 等 10.6 MB；地理空间（geoarrow / geodatafusion / lance-geo）6.7 MB 是 lance 2.0 与 lance-index 写死的必需依赖，从外面关不掉，要改 lance 源码等于维护 fork。为 15–25 MB 自编三平台 Rust 不划算，排在合并 ORT、模型首次下载、去掉不加载文件之后；那几项做完仍需减体积时再做。

   届时的步骤：(1) 在 lancedb v0.26.2 的 `nodejs/` 下 `napi build --release --no-default-features`，profile 加 `lto = "fat"`、`codegen-units = 1`、`strip = true`，先在 macOS arm64 上编一次量体积，省得不多就停；(2) 跑一次 `connect` / 建表 / ANN + FTS 查询 / `optimize` / `createIndex(replace: true)` 的回归（CiteMine 用到的那几个 API），与 npm 版逐项对比结果；(3) 通过后再给 Windows / Linux 各编一份，走 docext 那样的自有 CI，发成私有 npm 包或随 SEA 打包时替换 `@lancedb/lancedb-<平台>`；(4) 以后每升一次 LanceDB 都要重编，写进 CLAUDE.md 的 LanceDB 约束。
4. **12-05 已做**（`scripts/resource-filter.mjs` 的 `shipsPackageFile`，`build-sea.mjs` 与 `package.mjs` 复制 `node_modules` 时过滤）：去掉 `.map`、`.d.ts`、README / CHANGELOG / HISTORY 文档与 better-sqlite3 的 `deps/`、`src/`，保留 LICENSE。本机 macOS 实测装好后的 `node_modules` 245 → 218 MB，dmg 186 → 182 MB，SEA 压缩包 139 → 133 MB；原估「下载约 -10 MB」偏高，这些文本压缩率高，只省约 4–6 MB。第一版规则把 jsdom 的 `lib/generated/idl/History.js`（代码，名字像更新日志）当文档删了，冒烟测试当场报找不到模块；改为文档名只匹配无扩展名或 `.md` / `.markdown` / `.txt`。验证：`scripts/smoke.mjs`、`yarn test:desktop` 通过，better-sqlite3（FTS5）、lancedb（建表与向量检索）、impit（HTTPS 请求）、jsdom（Mermaid 用到的 SVG 序列化与 XML 解析）、docext（读 PDF 一页）逐个从裁剪后的 `node_modules` 加载使用一次。原记录：不打包运行时用不到的文件（约 -25 MB，下载约 -10 MB）：打进 SEA 旁 `node_modules` 的 122 个包里，better-sqlite3 的 SQLite C 源码 `deps/` 9.7 MB、`.map` 8.0 MB、`.d.ts` 6.6 MB（`@types/node` 也被依赖链带进来）、README / CHANGELOG 1.3 MB。在 `build-sea.mjs` / `package.mjs` 复制 `node_modules` 时加过滤排除（原 `scripts/native-copy.mjs` 只过滤 `onnxruntime-node` 的多平台二进制，12-01 随 `onnxruntime-node` 一起删了）；改后跑一次 SEA 冒烟（`scripts/smoke.mjs`）确认没有包在运行时读这些文件。
4b. **12-05 查过、不做：换 docext 内置的 MuPDF 中文字体**（思源宋体换成 Droid Sans Fallback，编译 MuPDF 时定义 `TOFU_CJK_LANG`；`docext.node` 41.9 → 23.3 MB，安装包里约 -13 MB）。抽出的文字逐字相同，但知网论文常用未嵌入的中文字体，换字体后版面模型看到的页面变了：用户硬盘里 158 个此类 PDF 中 93 个共 806 个版面框换了类型（正文与页脚、标题互换，正文判成参考文献），好坏无法评估。见 `docs/reports/2026-12-05-chinese-pdf-extraction.md` 第一节。
5. 两套 Node.js（约 -100 MB）：后端 SEA 一份、Electron 自带一份。合并要让后端跑在 Electron 的 `utilityProcess` 里，代价是后端跟着 Electron 的 Node 版本走、better-sqlite3 / lancedb / docext 都要按 Electron ABI 重编、CLI 与 MCP 仍要自己的 Node；与 §4.4「Electron 薄壳 + 独立后端」的取舍相反。**记录在案，不建议做。**

其余查过、没有重复：五个模型各用一次（分词器测试样本 7 MB 已不打包）；`onnxruntime-node` 的多平台二进制（约 290 MB）打包时只留本平台；macOS 两份同名 libonnxruntime 已去掉一份；Electron 220 种语言包合计约 9 MB，裁剪收益小；Electron 自带的 SwiftShader（macOS 约 16 MB）与 docext 的 Vulkan 不算重复（本机 Mac 版 docext 未链 Vulkan）。

**下载大小估算**（按各部分大小与常见压缩比，未实际打包）：Windows `.exe` 约 500–600 MB、macOS `.dmg` 约 450–550 MB、Linux `.AppImage` 约 500–600 MB；模型改为首次下载后约 250 MB。

**分开发布**（待用户定）：构建本就两步（`build-sea.mjs` 打后端单文件，`desktop/` 再包 Electron），可把 SEA 的 zip 作为「命令行 / 服务版」单独上传到 Release（不含 Electron，少约 110–150 MB），与桌面版、Docker 镜像并列。

**12-05 安装包压缩格式**（用户问「能不能切换安装包的压缩方式」）。同一份 252 MB 的 UDZO dmg，本机 macOS arm64 实测：

| 格式 | 大小 | 挂载并拷出 .app |
| --- | --- | --- |
| UDZO（electron-builder 默认，zlib） | 252 MB | 5 s |
| ULFO（lzfse） | 246 MB | 4 s |
| UDBZ（bzip2，顶层 `compression: maximum` 时的默认） | 229 MB | 31 s |
| ULMO（lzma，需 macOS 10.15，应用本身要求 13.0） | 186 MB | 21 s |

同一个 .app 打成 `tar.xz -9e` 是 163 MB，`tar.zst -19` 是 180 MB，只作压缩率上限的参照，dmg 用不了这两种。

- **macOS dmg 改用 ULMO**：electron-builder 26.18 的 `dmg.format` 还不支持 ULMO（27 alpha 才有，查 `app-builder-lib/scheme.json`），所以用 `afterAllArtifactBuild` 钩子 `desktop/scripts/dmg-ulmo.mjs` 在打包后 `hdiutil convert`。转换不改动 dmg 里的 .app（转换后 `codesign --verify --deep --strict` 通过，SEA 能运行）；dmg 的 blockmap 是按原 UDZO 镜像算的，转换后对不上，钩子把它删掉（macOS 的更新读 zip，不读 dmg）。升到 electron-builder 27 后改为 `dmg.format: "ULMO"`，删掉钩子。
- **macOS zip 不变**：Squirrel.Mac 只认 zip，阶段 3 自动更新要用它，保持 Deflate。
- **Windows NSIS 未改**：electron-builder 把应用打成 7z（LZMA2、BCJ 过滤器）放进安装包；默认 `differentialPackage: true`，用 1 MB 字典、不做 solid 压缩，换来自动更新时的差分下载。改成 `false` 会更小，但阶段 3 的 Windows 自动更新每次都要下完整包。本机没有 Windows 构建，没有实测，待定。
- **Linux AppImage 未改**：现用的旧版 toolset 默认 gzip；`appImage.compression: "xz"` 更小，但 AppImage 每次启动都从 squashfs 现读现解压，xz 解压最慢；新版 toolset（1.0.x，标为 beta）默认 zstd。本机没有 mksquashfs，没有实测，待定。

**12-05 第 2 条已实施**：模型改为首次使用时下载，见 `docs/plans/2026-12-05-local-models-first-use-download.md`。本机 macOS arm64 实测 dmg 从 506 MB 降到 252 MB，SEA 压缩包从 393 MB 降到 138 MB。12-04 还调研了把壳换成 Tauri（新文档 §6 记了结论与下一步），用户定先做这一条。

**12-11 §8.4 收口与阶段 3 实施**：
- **§8.4 定案**：保留独立 SEA zip 随 Release 一起发布（`.github/workflows/package.yml` 已包含，零额外构建成本）；保持 NSIS 默认 `differentialPackage: true`（支撑阶段 3 差分升级）与 AppImage 默认压缩不折腾；将 **Tauri 壳原型**与 **裁剪 LanceDB** 正式移入 `docs/plans/shelved.md` 搁置。
- **阶段 3 自动更新已实施**：
  - `desktop/src/updater.ts` 接入 `electron-updater`（GitHub Releases `corvo007/Citemine`）：Win / Linux 启动延迟 10 s 静默检查并直接后台下载（`autoDownload = true`），下载完弹窗询问立即重启安装或退出时安装；macOS 设 `autoDownload = false`，发现新版弹窗引导打开 Release 下载页；菜单栏与设置 →「关于」页提供手动检查更新。
  - Windows 文件锁双保险：壳内点击立即更新先 `POST /shutdown/idle`（返回 `409` 任务运行中提示等待、不强杀；返回 `200` 轮询至退出再 `quitAndInstall`）+ `desktop/nsis/installer.nsh` 在 `customInit` / `customUnInstall` 兜底 `taskkill /IM "citemine.exe" /F /T`。
  - Docker / 独立 CLI / Web 只读更新检查：新增 `GET /api/daemon/update-check`（30 分钟内存缓存、`?force=true` 强刷，只检查不自动更新），设置 →「关于」页在 Docker 模式下附带一键复制升级命令 `git pull && docker compose up -d --build`。
  - `.github/workflows/package.yml`：仅带 `-` 的预发布 tag 传 `--prerelease`，并同步上传 `release-desktop/latest*.yml` 与 `*.blockmap`。
  - **12-18 发布流程改为单次公开**（复核 BLD-01～05、07）：三个平台的构建作业只读权限，各自把本平台的安装包、独立 SEA 压缩包与 `latest*.yml` 按文件名拷进同一目录并上传为工件；之后由唯一的 `release` 作业（仅 tag 触发、唯一有写权限）下载全部工件，核对三个平台的文件齐全且每个 `latest*.yml` 的版本等于 tag，先以草稿创建 Release、上传、最后 `gh release edit --draft=false` 公开。草稿不会被 `releases/latest` 返回，所以 electron-updater 与 `/api/daemon/update-check` 不会看到缺平台文件的版本。原做法由首个完成的平台公开 Release，其余平台的更新文件尚未上传时更新检查会报找不到；`.blockmap` 同时匹配两个通配符，一次上传里出现同名两次。tag 必须等于 `v` 加 `package.json` 与 `desktop/package.json` 的版本（`scripts/check-release-tag.mjs`）。分支触发由已不存在的 `codex/core-frontend` 改为 `main`；新增 `check.yml` 在拉取请求与推送 `main` 时运行类型检查与 lint。`postject` 锁入根 `devDependencies`，不再每次构建用 `npx --yes` 取最新版。尚未在真实 tag 上运行，验收清单见 12-18 交付记录。
- **12-11 阿里云 Windows Server 2022 实机验收通过**（`ap-northeast-1c` `ecs.e-c1m2.xlarge` 抢占式，测后已强制释放、零残留）：`yarn --cwd desktop package` 产出 `CiteMine-0.1.0-win-x64.exe`（238.9 MB）、`CiteMine-0.1.0-win-x64.exe.blockmap`（251 KB）与 `latest.yml`（349 B，含完整 sha512/size）；安装后启动安装目录内 `citemine.exe`（2 个进程：supervisor + daemon 锁定文件），静默覆盖升级（`PROCS_BEFORE_UPGRADE=2 → UPGRADE_EXIT=0, PROCS_AFTER_UPGRADE=0`）与静默卸载（`PROCS_BEFORE_UNINSTALL=2 → UNINSTALL_EXIT=0, PROCS_AFTER_UNINSTALL=0, EXE_AFTER_UNINSTALL=False`）全通过，实测验证 `desktop/nsis/installer.nsh` 解除文件锁有效；`GET /api/daemon/update-check?force=true` 实网调用返回规范 JSON。
- **12-10 引导页 UI 轻微项已修**：`frontend/src/Features/Onboarding/StepModels.tsx` 自定义服务 Embedding / Reranker 模型输入框由 `grid-cols-2` 改为单栏纵向排列，避免长模型名末尾溢出。
