# 新手引导重设计（参考 Agentero）

状态：12-06 全部实施并完成离线验证（Phase 1–3：双层热更新全局代理 + `network-probe` + `Download.ts` 中止续传 + 4 步首启与分家模型校验 + 空库破冰与 `AnnSearch` 空库短路）；剩余真机空库首搜计时验收与国内网络下载实测后归档。

## 定稿方案（12-06 讨论确认）

1. **终点**：让用户尽快抵达「第一次搜到带出处的证据」，不做重型多步气泡导览。
2. **首启 4 步**（每步一个核心决定，不做本地 vs 云端 OCR 选择题，也不占一步建库）：
   - **Step 1 欢迎**：一句话定位 + 底部低调一行显示当前数据目录（复用已实现的 `DataDirControl compact` 并在挂载/切换时监听 `pendingRestart`，点「更改」才改目录并提示重启）；不在此步启动模型下载，避免改目录后白下。
   - **Step 2 网络与连通性**（可跳过）：自动探测关键站点（HF 模型源、PubMed / OpenAlex / S2、SiliconFlow）+ **全局代理设置项**（HTTP / SOCKS5，默认关闭；接入 `HttpClient`、本地模型下载器与 LLM/Embedding/Reranker 客户端，热更新生效）。过此步后后台静默启动本地模型下载，进度条常驻卡片底部。
   - **Step 3 模型与 Key**（唯一必选）：保留现有 SiliconFlow 一键（国内/国际）与自定义 Provider + Key 校验。
   - **Step 4 接入工作流**（可跳过，单页两卡）：**Zotero 导入**（探测到本机库时高亮）+ **一键配置 MCP**（复用已实现的 `McpClientsPanel compact` 与 `onStatusChange`）。浏览器连接器与机构代理预设不进首启，留到主界面 / 遇付费墙时提示。
3. **引导后破冰（轻量版）**：空库搜索页提供 2–3 个可直接点击的示例问题（走在线搜索，直接展示证据卡与原文溯源），不做多步气泡导览。
4. **数据目录切换语义**：已有数据时更改数据目录，**只切换指向的新目录**（空目录则初始化，旧目录原样保留不动），提示重启生效；不做自动搬迁拷贝。

### 已完成底座（12-06 实施并经 RBD 深度审计加固）

- **三平台固定目录与容器分流**（`src/Lib/Paths.ts`、`src/Lib/Telemetry/State.ts`、`RunUpload.ts`、`CrashReporting.ts`、`Dockerfile`）：
  - macOS 发布版固定于 `~/Library/Application Support/citemine-install/`（不碰 `Preferences/`，不放 `Caches/`），Electron `userData` 独立为 `CiteMine-Shell/` 消除 APFS 大小写碰撞；
  - Windows 发布版固定于 `%LOCALAPPDATA%\citemine\Install\`（避开 Roaming 配额）；
  - Linux 发布版指针放 `$XDG_CONFIG_HOME/citemine/`，遥测放 `$XDG_STATE_HOME/citemine/telemetry/`；
  - 容器环境（`CITEMINE_IN_CONTAINER=1` / `/.dockerenv`）遥测自动落入持久化卷 `<dataDir>/.telemetry/`，升级重建容器不丢 `installId` 与关闭开关；`$HOME` 只读时 `warn` 降级不炸启动。
- **数据目录切换 API、桌面 IPC 与设置页入口**（`src/Routes/Daemon.ts`、`desktop/src/main.ts`、`preload.cts`、`frontend/src/Features/Settings/DataDirControl.tsx`、`SectionsAbout.tsx`）：
  - `GET/POST /api/daemon/data-dir`（远程/容器/环境变量锁定返回 409）；`writeCustomDataDir()` 实测可写 probe，拒绝普通文件、根目录、主目录根、临时目录、安装包内部、UNC 网络盘与内部遥测目录，并返回同步盘检测告警。
  - Electron `citemine:pick-directory` 与 `citemine:restart-app`（重启前 `POST /shutdown/idle` 优雅停旧守护进程、释放单实例锁、兼容 Linux `APPIMAGE`）；`DaemonClient.ts` 改用内部 `CITEMINE_RESOLVED_DATA_DIR` 透传并修复提前退出 60 s 空等；`desktop/scripts/smoke.mjs` 隔离 `CITEMINE_INSTALL_DIR`。
  - 验证：`yarn typecheck` / `yarn typecheck:desktop`、`yarn lint` / `yarn lint:desktop`、`yarn test:frontend`（338/338）、`yarn test:desktop` 冒烟全部通过。

---

## 参考背景与调研（11-30 原记）

## 为什么

- **现在的引导只有一步**：`frontend/src/Pages/OnboardingPage.tsx` 只问「SiliconFlow 一键 / 自定义 Provider」，填 key、验证、保存，进主界面就结束。之后新用户面对空库，不知道在线搜索、浏览器连接器、本地提取和 Zotero 导入。
- **首装实测里的问题多数在第一次使用时才暴露**：key 填错、Semantic Scholar 429、网络不通（`docs/reports/2026-11-22-desktop-first-install-oobe.md`）。key 校验已经挪进引导，网络与数据源还没有。
- **竞品复查已提过入门路径**：定一条「第一次搜到带出处的证据」的最短路径，写明前提（`docs/research/2026-11-18-agentero-coolpapers-competitor-scan.md` §8.2）。

## Agentero 的引导（0.19.x，macOS，用户 11-30 截图）

截图在 `docs/reports/assets/2026-11-30-agentero-onboarding/`。

| 步 | 截图 | 内容 |
|---|---|---|
| 1 欢迎 | `1-welcome.webp` | 图标 + 一句话讲清这里做什么，「接下来几步，帮你把工作台调成顺手的样子」，只有「开始配置」一个按钮 |
| 2 主题色 | `2-theme.webp` | 二十多款主题的迷你界面预览，右上角跟随系统 / 浅色 / 深色；写明「之后随时可以在设置里改」 |
| 3 网络访问 | `3-network.webp` | 代理地址 + 开关 + 「探测」；下方逐站连通性（百度、谷歌、谷歌学术、GitHub、arXiv、Semantic Scholar…）带延迟，汇总「0 个问题」 |
| 4 AI 助手 | `4-agent.webp` | 扫描本机已装的 CLI agent（Claude、Codex、Antigravity 等十几个），已装亮绿点、未装给下载图标，「默认」角标，可「重新扫描」；「不用额外申请 API，选中一个就能用」 |
| 5 翻译 | `5-translation.webp` | 内置免费翻译（推荐）/ 自己的 DeepL 等 API |
| 6 公式与图表解析 | `6-layout-parsing.webp` | 云端（推荐：Paddle、MinerU 或兼容 OpenAI 的 key）/ 本地免费模型（离线可用，但占性能、慢）；底部说明自建 MinerU 走哪个设置项。截图里「下一步」是灰的，看起来要先选一项 |
| 7 文献库 | `7-vault.webp` | 新建 Vault：说明它就是本机的普通文件夹，创建后可选从 Zotero 导入；「完成设置」 |
| 引导后 | `8-tour-main.webp` | 主界面气泡导览「文献库与 Vault」1/8，指向侧栏，可上一步 / 下一步 / 关闭；新库里预置三篇说明笔记（论文导入与管理、Agent 与 Skill、Markdown），Agent 面板给四个建议提问 |
| 首次进阅读页 | `9-tour-reader.webp` | 该页自己的导览「阅读论文」1/7 |

## 值得学的做法

1. **每步只做一个决定**：推荐项预选并标「推荐」/「默认」，写明之后能在设置里改；进度点 + 上一步。
2. **先探测用户已有的，再让用户选**：本机已装的 agent、代理、各站连通性。与第一原则 #17（优先用用户已有条件）一致。
3. **网络问题在引导里暴露**：代理 + 逐站探测，不等第一次搜索失败。
4. **本地 / 云端二选一时把代价写在卡片上**：离线可用 vs 占性能、慢。
5. **引导结束不是空界面**：预置说明内容、建议提问、按区域的气泡导览（首次进入该页才出现，可跳过、可回退）。

## 对到 CiteMine（初判，设计时重议）

| 环节 | CiteMine 现状 | 初判 |
|---|---|---|
| 欢迎页 | 没有，直接进「配置研究引擎」 | 可加，成本低 |
| 模型与 key | 已有：SiliconFlow 一键（国内版 / 国际版）或自定义，保存前验证 key | 保留，是唯一必选的一步 |
| 网络与连通性 | 后端已有 `POST /api/settings/healthcheck`（LLM、Embedding、Reranker、各搜索源，带耗时），引导页没用；没有全局代理设置项，只有 Semantic Scholar Internal 的 `proxyUrl` | 值得做：国内用户访问 PubMed、S2、Hugging Face 不通是常见情况。要不要加全局代理另议 |
| 正文提取（本地 / 云端） | 默认本地 docext；云端有 MinerU、PaddleOCR、GLM-OCR | 候选。与「引导时后台下载版面等模型」放在一起设计（`docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md` §8.4 第 2 条） |
| 文献库与 Zotero 导入 | 有建库与 Zotero 导入（`src/Routes/Zotero.ts`） | 候选：建第一个库，可选从 Zotero 导入 |
| 浏览器连接器 / 机构访问 | 扩展配对；机构访问只能手填 EZproxy | 候选，也可以放到引导后的导览里；学校预设见 `docs/plans/2026-11-30-institution-proxy-presets.md` |
| AI 助手 | Agentero 调用本机 agent；CiteMine 方向相反，是给 agent 提供 MCP / skill | 待定：可以探测本机已装的 Claude Code、Codex、Cursor，一键写入 CiteMine 的 MCP 配置（12-05 单列待办：`docs/plans/2026-12-05-one-click-mcp-setup.md`）。用本机 agent 当 LLM：12-05 评估建议不做，订阅只评估 ChatGPT 与 Copilot SDK（`docs/plans/2026-10-27-chatgpt-sign-in-evaluation.md`） |
| 引导后导览 | 没有 | 候选：首次快搜时讲证据卡（出处段落怎么看、怎么回到原文）、首次 DR；给空库的建议问题 |
| 主题色 | 浅色 / 深色两套 | 不做：只有两套，单独一步收益小 |
| 翻译 | 不做单篇阅读（CLAUDE.md「不做」） | 不做 |
| 遥测 | 11-30 定为只在设置 → 关于保留开关（`docs/plans/2026-11-29-telemetry-and-crash-reporting.md` §9.5） | 不进引导 |

## 数据目录可改，遥测目录固定（12-01 用户定）

**决定**：用户可以更改数据目录；遥测数据所在的目录不跟着移动、用户不能改，卸载时也不删。

**现状**：
- 数据目录只能用环境变量 `CITEMINE_DATA_DIR` 改（`src/Lib/Paths.ts` 的 `resolveDataDir()`），界面里没有入口；发布版默认用系统应用数据目录。
- 遥测相关的三样都在数据目录里，换目录会跟着走：`telemetry.json`（安装 ID 与开关，`src/Lib/Telemetry/State.ts`）、`telemetry-outbox/`（待上传的运行概要，`src/Lib/Telemetry/RunUpload.ts`）、`crash-reports/`（crashpad 崩溃库，`src/Lib/Native/CrashReporting.ts`）。
- 卸载：Windows NSIS 安装包（`desktop/package.json`）没有开 `deleteAppDataOnUninstall`，卸载本来就不删应用数据；macOS、Linux 没有卸载程序。

**实施时要改的**：
1. 这三样改为固定放在系统应用数据目录下的单独子目录，不读 `CITEMINE_DATA_DIR`，也不读用户设置。遥测尚未上线，不用迁移旧文件；开发构建放哪里实施时再定（开发构建不注入密钥，不上报）。
2. 用户选的数据目录要记在数据目录之外：设置存在数据目录里的库中，读不到自己的位置。用固定位置的一个小文件记下（可以与遥测放在同一个固定目录），`resolveDataDir()` 先读它，优先级为 `CITEMINE_DATA_DIR` > 用户选的目录 > 默认。守护进程、CLI、MCP 都经 `resolveDataDir()` 找库和 `daemon.port`，改这一处就都跟上。
3. 卸载：以后如果给卸载程序加「同时删除数据」，只删数据目录，不碰遥测目录。
4. 界面：引导的「建库」一步与设置 → 关于的数据目录一行提供更改入口；选目录处带上「数据目录勿放网络文件夹、网盘或同步盘」的提示（`docs/plans/2026-11-23-multi-device-sync-design.md` §4.1.2 第 5 条）。已有数据时换目录，是先停后端再整目录搬过去，还是只指向新目录（空目录就新建），设计时定。

**效果**：换数据目录或重装后，安装 ID 与遥测开关都不变，用户关掉遥测后重装仍是关的；把数据目录拷到另一台机器，不会带走这台机器的安装 ID（`State.ts` 注释里原本的意图）。

## 设计时先回答

1. **终点是什么**：建议定为「第一次搜到带出处的证据」，每一步都问它是否挡在这条路上；不挡的移到引导后的导览或设置里。每多一步都可能有人在这一步放弃。
2. **哪些步能跳过**，跳过后用什么默认值。
3. **引导期间后台做什么**：模型下载、连通性探测，它们的失败在哪里显示。
4. **什么时候做**：0 用户阶段，实验室同学试用前（用户画像第二阶段）做完即可；设计前用 research-driven-design 再看一轮同类产品的首启。

## 下一步

用户排期后：定终点与必选步 → 画草图（每步一个决定）→ 与用户确认 → 实施。

---

## RBD 技术设计（Session 2，2026-12-06）

> 状态：设计完成，待实施
> 研究类型：Directional
> 前置底座：已完成（见上文「已完成底座」与 `docs/plans/completed-archive.md` 中的一键配置 MCP）

### 1. 问题定义

在不影响本机回环与内网服务（Zotero `:23119`、本地 vLLM、CLI 与守护进程本机通信）的前提下，为 CiteMine 补齐覆盖全出站链路且支持热更新的全局 HTTP/SOCKS5 代理、Step 2 轻量连通性探测与静默模型下载协同机制，以及 4 步首启状态机与空库破冰体验。成功标准为：新用户经 4 步引导完成网络与模型配置后，进入空库即可借高开放获取命中率的示例问题在常规时延内首次获得带原文出处的证据。

### 2. 调研发现

#### 2.1 决策上下文

- **硬约束：**
  - 生产构建（`Dockerfile`、`.github/workflows/package.yml`、`scripts/build.mjs`）均以 **Node 22** 为目标运行时（而非本机开发环境的 Node 24），不可依赖 Node 24.14+ 新增的 `http.setGlobalProxyFromEnv()`。
  - 全局代理默认关闭，且不得劫持 `localhost`、`127.0.0.1`、`[::1]`、`host.docker.internal` 与私网网段；既有单源 `semantic_scholar_internal.proxyUrl` 须保留高于全局代理的优先级。
  - 须直接复用已验收底座：`DataDirControl compact`、`McpClientsPanel compact`、`LocalModelsProgress`、`useZoteroTask`。
- **假设与核验结果：**
  - **已证伪**：「把 `HttpClient` 的 `impit` 实例传给 LLM SDK 或直接替换 `setGlobalDispatcher` 即可统一代理」。实测 `impit@0.12.0` 的 `timeout` 覆盖整个响应体，会中途掐断 LLM 流式输出（SSE）；且仓库安装的 `@google/genai@1.45.0` 不支持自定义 `fetch` 或 `dispatcher`，只能走 `globalThis.fetch`。
  - **已证伪**：「`impit` 传入 `proxyUrl` 后会自动跳过 `127.0.0.1` 与 `localhost`」。实测显式传入 `proxyUrl` 时，`impit@0.12.0` 会忽略环境变量 `NO_PROXY`，强制把回环请求送入代理。
  - **已证伪**：「Step 2 探测直接复用 `POST /api/settings/healthcheck`」。现有接口强依赖已保存凭据与非空 `baseUrl`，且会调用完整搜索探测并触发 OpenAlex 5 分钟 429 冷却锁，亦不支持测试表单中未保存的候选代理。
  - **已证伪**：「`hybrid` 模式在空库时没有本地向量检索开销」。`QueryExecutor.ts` 与 `AnnSearch.ts` 会先发起 2 次远程 `embedBatch` 请求，随后才发现 LanceDB 表不存在并返回空集。
  - **待国内网络核验**：「`hf-mirror.com` 308 回跳 Hugging Face」。用户指出 12-05 的实测位于海外，308 重定向很可能是镜像站按地理位置自动分流所致，故维持现状并在国内实测环节再核验。
- **已观察证据：** 见 §2.2 证据台账。
- **用户决定：** 见 §3.1 至 §3.4。
- **剩余不确定性：**
  - `undici@^7.30.1` 的 `Socks5ProxyAgent` 在 Node 22 SEA（esbuild CJS 打包）中的打包产物与 `ExperimentalWarning` 行为需在实施首步做冒烟确认。
  - 3 个候选空库示例问题需在干净空库下跑一次实机在线搜索，验证首条证据耗时与开放获取全文命中率。

#### 2.2 证据台账

| 主张 | 来源与类型 | 核查日期 | 实际支撑 | 反证或局限 | 适用性 | 来源质量 | 复核触发条件 |
|---|---|---|---|---|---|---|---|
| 生产包目标为 Node 22，不可用 Node 24 代理 API | `Dockerfile:2`、`.github/workflows/package.yml:56`、`scripts/build.mjs:69`（仓库代码） | 2026-12-06 | 明确指定 Node 22 | 本机开发环境为 Node 24.22.0 | 直接约束 | High | 升级 CI 与 Docker 至 Node 24 时 |
| `impit@0.12.0` 设 `proxyUrl` 后忽略 `NO_PROXY`，且 `timeout` 会掐断 SSE | `node_modules/impit/index.d.ts:290-375` 及本机 `node -e` 实测（直接测量） | 2026-12-06 | 实测 `127.0.0.1` 被送入代理；300ms 超时掐断 600ms OpenAI SSE | 仅当 `proxyUrl` 未传时读取 env `NO_PROXY` | 直接约束 | High | 升级 `impit` 主版本时 |
| `@google/genai@1.45.0` 无 `httpOptions.fetch`，直接调用 `globalThis.fetch` | `node_modules/@google/genai/dist/node/node.d.ts:5696-5714`、`index.mjs:12513`（仓库依赖源码） | 2026-12-06 | 直接检查类型与实现 | 推翻网络摘要声称 1.45 已支持的说法 | 直接约束 | High | 升级 `@google/genai` 后 |
| `POST /api/settings/healthcheck` 依赖已保存配置且会触发 429 冷却锁 | `src/Routes/Settings.ts:305-410`、`src/Providers/Clients/OpenAlex.ts:8-62`（仓库代码） | 2026-12-06 | 直接检查代码 | 无 | 直接约束 | High | 重构健康检查时 |
| `PubMed.ts` 与 `BioRxiv.ts` 均走 Europe PMC (`ebi.ac.uk`) | `src/Providers/Clients/EuropePmc.ts:173`（仓库代码） | 2026-12-06 | 直接检查代码 | 无 | 决定 Step 2 探测目标 | High | 更换检索源时 |
| `LocalModels/Download.ts` 支持 `.part` 续传与 SHA-256，但无任务级 `AbortController` | `src/Lib/LocalModels/Download.ts:56,77-105,159-348`（仓库代码） | 2026-12-06 | 直接检查代码 | 仅靠单次 30s 停滞超时，切换代理无法立即重连 | 直接约束 | High | 本次实施补齐后 |
| `OnboardingPage.tsx:54` 会在 Step 3 保存后立即把用户重定向出引导页 | `frontend/src/Pages/OnboardingPage.tsx:52-55,136-142`（仓库代码） | 2026-12-06 | 直接检查代码 | 返回 Step 3 改 Key 也会被踢出 | 直接约束 | High | 本次实施修复后 |
| `hybrid` 空库检索会先调用 2 次 `embedBatch` 再发现无向量表 | `src/Services/Query/QueryExecutor.ts:181-199`、`src/Services/Query/AnnSearch.ts:48-102`（仓库代码） | 2026-12-06 | 直接检查代码 | 仅 `online` 模式或 `ftsOnly` 跳过 | 直接影响冷启动体验 | High | 本次实施修复后 |
| Zotero 7+ 经本地 HTTP API `:23119` 通信且默认关闭 | `src/Providers/Zotero/Client.ts:29-101`、`Connection.ts:8-18`（仓库代码） | 2026-12-06 | 直接检查代码（≤3s 超时，不读 SQLite） | 端口 `:23119` 与 Agentero 存在占用冲突 | 决定 Step 4 卡片文案 | High | Zotero 主版本变更时 |
| `GET` 加状态码与非 HTML 校验优于 `HEAD` 或任意响应即判通 | Android NCSI / `googlesource.com` / `gfw.report` 与 Agentero `network/mod.rs:121-129`（官方文档与源码） | 2026-12-06 | 校园网认证页常返回 200 HTML 且忽略 `HEAD` | 企业代理自签证书仍需 `NODE_EXTRA_CA_CERTS` | 决定探测校验规则 | High | 长期有效 |
| 超过 5 步的引导完成率大幅下跌，3 至 5 步配跳过表现最佳 | Chameleon / Userpilot 行业基准（从业者数据） | 2026-12-06 | 平均 33.5%，超过 5 步跌至 21.6% | SaaS 基准与本地科研软件存在场景差异 | 佐证 4 步上限 | Medium | 遥测上线后以实测为准 |

#### 2.3 维度 1：全局代理双链路架构

**建议：** 采用统一 `isBypassed(url)` 与双层热切换架构（`HttpClient` 维护直连与代理双 `Impit` 实例；守护进程以 `undici` 的 `ProxyAgent` 与 `Socks5ProxyAgent` 包装 `globalThis.fetch`）。 `[Source quality: High]`
**对抗核查：** 已核查 `impit` 超时掐流、`@google/genai` 缺自定义 `fetch`、`NODE_EXTRA_CA_CERTS` 绕过 `impit`、`undici` 早期版本 CVE（仓库 `yarn.lock` 已位于 `7.30.1`）以及凭据脱敏误伤本机 URL 的风险。`@sentry/node@11.20.0` 仅在启动时读取环境变量且底层 `HttpsProxyAgent` 不支持 SOCKS5，记为已知边界（遥测失败静默降级）。

#### 2.4 维度 2：Step 2 连通性探测与静默模型下载协同

**建议：** 新增 `POST /api/settings/network-probe`，支持传入未保存的候选代理，并行 `GET`（6 至 8 秒超时、0 重试）探测模型源、Europe PMC、OpenAlex、Semantic Scholar 及 SiliconFlow 国内/国际网关，并校验状态码与非 HTML 响应；将模型下载启动时机延后至离开 Step 2，同时为 `Download.ts` 增加任务级 `AbortController` 以支持保存代理后立即中断并基于 `.part` 续传。 `[Source quality: High]`
**对抗核查：** 规避了 Agentero 先落盘再探测、任意 `Ok(response)` 均判连通的两项反模式；同时避开复用 `healthcheck` 触发 OpenAlex 429 冷却锁的问题。

#### 2.5 维度 3：4 步首启状态机与空库破冰

**建议：** 以 `step: 1 | 2 | 3 | 4` 配合 `enteredFreshRef` 守卫修复 Step 3 保存后的误重定向；Step 4 非阻塞探测 Zotero `:23119` 并复用 `McpClientsPanel compact`；空库时提供 3 个高开放获取与 PMC XML 命中率的药学/生物医学示例问题，并修复 `AnnSearch` 空库无表时白打 2 次 `embedBatch` 的问题。 `[Source quality: High（代码机制）/ Medium（UX 基准）]`
**对抗核查：** 核查了多步流失率、冷启动 S2 无 Key 429 噪声以及模型未下完时 PDF 回退阻塞的风险；选用高 PMC XML 命中率示例题可直接走 `fullTextStep` 跳过本地 ONNX 等待，并在 `SearchPage` 条件显示 `<LocalModelsProgress />` 消除等待黑盒感。

---

### 3. 设计讨论记录

#### 3.1 决策 1：全局代理双链路架构与关闭语义

调研揭示单一传输层无法同时覆盖 `impit`、三大 LLM SDK（尤其 `@google/genai@1.45.0`）与 `NODE_EXTRA_CA_CERTS`。讨论聚焦于「全局代理开关关闭」时应强制直连还是恢复原样（沿用进程环境变量）。用户确认采纳双链路热切换方案，并明确选择**选项 A（恢复原样）**：「选择a 即恢复原样」。即开关关闭时不覆盖进程已有的 `HTTP_PROXY` / `HTTPS_PROXY` 环境变量，未设环境变量时即为直连。

#### 3.2 决策 2：全局代理的输入方式

备选方案包括「仅手动填写地址」与「手动填写加桌面端主动读取系统代理按钮」。鉴于 macOS `scutil --proxy` 与 Windows 注册表存在 PAC 脚本解析、Clash TUN 模式下系统代理为空以及代理异常退出后注册表残留键等顽疾，用户确认选择**仅手动填写地址**（支持 `http://`、`https://`、`socks5://`、`socks5h://`），不在后端或桌面端读取系统代理或扫描本机端口。

#### 3.3 决策 3：`hf-mirror.com` 308 重定向与 ModelScope 镜像

针对 12-05 实测 `hf-mirror.com` 对 `Corvo007/citemine-models` 返回 308 回跳 `huggingface.co` 的现象，调研原本提出「是否同步在 ModelScope 建一份镜像」。用户提出关键判断（**User Insight**）：「或许是因为我们在海外所以自动分流了」。据此决定**本次不在 ModelScope 另建镜像**，维持现有 `huggingface.co` → `hf-mirror.com` 回退链，保留国内网络实测验证项，Step 2 探测同步展示模型源连通状态并在保存代理后支持断点重启续传。

#### 3.4 决策 4：空库示例问题点击行为与 `AnnSearch` 空库优化

针对空库示例问题的交互，对比了「点击即切在线模式并自动发问」、「点击填入并切在线模式」与「仅填入输入框」三种方案。用户确认选择**仅填入输入框**（保持现有 `SearchPage` 点击行为，避免误触直接发起网络检索与消耗模型额度），同时采纳**顺手修复 `AnnSearch` 空库无表时白打 2 次 `embedBatch`** 的优化。

#### 3.5 决策 5：Step 3 自定义模式支持 LLM 与嵌入/重排分家及三项联合校验

用户补充指出「嵌入和重排也是必须要配的吧」「万一他们想用别的呢」（例如 LLM 用 OpenAI、Anthropic、DeepSeek 或 Gemini，但这些厂商不提供 Reranker 甚至不提供 Embedding）。据此确认将 Step 3 自定义表单升级为支持 LLM 协议选择（OpenAI 兼容 / Anthropic / Gemini）以及嵌入与重排三选一（SiliconFlow 托管、与 LLM 同源、各自独立配置），并在保存前对 LLM、Embedding、Reranker 三项一并做未落盘校验。

---

### 4. 技术设计

#### 4.1 设置模型与凭据脱敏

- 在 `src/Types/Settings.ts` 新增 `network` 配置节（并在 `src/Lib/DefaultSettings.ts` 提供默认值）：
  ```ts
  export const networkProxySchema = z.object({
    enabled: z.boolean().default(false),
    url: optionalProxyUrlSchema.default(""), // 允许空字符串或 http/https/socks4/socks5/socks5h URL
    bypass: z.array(z.string().trim().min(1)).default([]), // 附加绕过域名，回环与私网始终内置绕过
  });
  ```
- `src/Services/Settings.ts` 与 `src/Lib/Telemetry/Scrub.ts`：
  - 将 `network.proxy.url` 纳入 `CREDENTIAL_FIELD`（避免遥测 diff 泄露含账密的地址）；
  - `configuredSecrets()` **仅提取** `new URL(proxy.url).password`（若非空），不将裸 `http://127.0.0.1:7890` 加入脱敏词表；
  - `Scrub.ts` 的 `CREDENTIAL_KEY` 补充 `proxyUrl` 与 `proxyPassword`；
  - `Settings` 保存成功后立即触发 `applyGlobalProxy(settings.network.proxy)` 并通知 `LocalModels/Download.ts`。

#### 4.2 双层热更新代理与绕过规则

- 新增纯函数模块 `src/Lib/Proxy.ts`：
  - `isBypassedUrl(url: string, extraBypass?: readonly string[]): boolean`：始终绕过 `localhost`、`127.0.0.0/8`、`[::1]`、`0.0.0.0`、`host.docker.internal`、RFC1918 私网（`10/8`、`172.16/12`、`192.168/16`）、链路本地（`169.254/16`）、`*.local` 以及用户配置的 `extraBypass`。
  - `normalizeProxyUrl(raw: string)`：校验协议并规范化。
- **Layer 1（`src/Lib/HttpClient.ts`）**：
  - 维护 `_directImpit` 与可变 `_proxyImpit: Impit | null`（共享 `CookieJar`）。
  - `setGlobalProxy(proxy)`：关闭或空 URL 时将 `_proxyImpit` 置为 `null`（恢复原样，遵循进程环境变量）；开启时重建 `_proxyImpit = new Impit({ proxyUrl, timeout: DEFAULT_TIMEOUT_MS, cookieJar: jar })`。
  - `http.fetch(url, opts)`：若 `_proxyImpit != null && !isBypassedUrl(url, bypass)` 走 `_proxyImpit`，否则走 `_directImpit`；当 `hasCustomNodeCaBundle()` 为真时，走 `fetchWithNodeTls`（复用 Layer 2 代理包装后的 `globalThis.fetch`）。
  - 单源优先级：`SemanticScholarWeb.ts` 与 `SemanticScholarBrowserProfile.ts` 的有效代理为 `options.proxyUrl ?? getActiveGlobalProxyUrl()`。
- **Layer 2（守护进程 `globalThis.fetch` 包装，`src/Lib/GlobalFetchProxy.ts`）**：
  - 将 `undici`（`^7.30.1`）写入 `package.json` 显式依赖。
  - 仅在守护进程入口（`src/Server.ts`，不在 CLI 客户端进程）安装一次 `globalThis.fetch` 包装，持有热可替换的 `undici` `ProxyAgent`（HTTP/HTTPS）或 `Socks5ProxyAgent`（SOCKS5/SOCKS5H）。
  - 每次 `fetch(input, init)` 经 `isBypassedUrl` 判断：绕过目标直走原生 `fetch`；未绕过且已启用代理且调用方未自带 `dispatcher` 时注入当前 agent。自动覆盖 `OpenAI`、`Anthropic`、`GoogleGenAI`、`Settings.ts:62`、`Mixpanel`、`RunUpload` 与 `NODE_EXTRA_CA_CERTS` 路径。

#### 4.3 Step 2 连通性探测与静默模型下载协同

- **新增端点 `POST /api/settings/network-probe`**（`src/Routes/Settings.ts`，Schema 放 `src/Types/Settings.ts`，同步更新 `docs/api-endpoints.md`）：
  - 入参：`{ proxy?: { enabled: boolean; url: string; bypass?: string[] } }`（缺省读取已保存配置；传入时不修改数据库）。
  - 实现：每次调用新建临时 `Impit`（超时 7 s，0 重试），并行 `GET` 以下 6 个目标并检查状态码与 `content-type` 非 `text/html`：
    1. `huggingface`：`https://huggingface.co/api/models/Corvo007/citemine-models`（期望 200 JSON）
    2. `hf_mirror`：`https://hf-mirror.com/api/models/Corvo007/citemine-models`（期望 200 JSON，记录是否发生跨主机重定向）
    3. `europe_pmc`：`https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=aspirin&format=json&pageSize=1`（期望 200 JSON，覆盖 PubMed 与 bioRxiv）
    4. `openalex`：`https://api.openalex.org/works?per-page=1&select=id`（期望 200 JSON）
    5. `semantic_scholar`：`https://api.semanticscholar.org/graph/v1/paper/ARXIV:1706.03762?fields=title`（期望 200 或 429 JSON，429 标记为连通但限流）
    6. `siliconflow_cn` / `siliconflow_global`：`https://api.siliconflow.cn/v1/models` 与 `https://api.siliconflow.com/v1/models`（期望 200 或 401 JSON）
  - 返回：`{ items: Array<{ id, label, status: "reachable" | "rate_limited" | "timeout" | "tls_error" | "proxy_error" | "captive_portal" | "unreachable", latencyMs, detail? }> }`。
- **本地模型下载协同（`src/Lib/LocalModels/Download.ts`）**：
  - 增加任务级 `currentAbort: AbortController | null` 与 `restartLocalModelDownload()`；
  - 全局代理配置变更时，若当前状态为 `downloading` 或 `failed`，自动中止旧任务并重新拉起下载（自动复用 `.part` 断点）；
  - 前端 `OnboardingPage` 在 Step 1、Step 2 不传 `start`，离开 Step 2 进入 Step 3 后触发下载并将 `<LocalModelsProgress />` 常驻卡片底部。

#### 4.4 4 步首启状态机与空库破冰

- **状态机（`frontend/src/Pages/OnboardingPage.tsx`）**：
  - `step: 1 | 2 | 3 | 4`，首次 `settings` 加载完成后记录 `enteredFreshRef.current ??= needsOnboarding(settings)`；仅当 `enteredFreshRef.current === false && !needsOnboarding(settings)` 时重定向至 `/search`，从而允许 Step 3 保存 Key 后正常进入 Step 4，且从 Step 4 点「上一步」回 Step 3 不会被踢出。
  - **Step 1（欢迎与数据目录）**：一句话产品定位 + 底部低调嵌入 `<DataDirControl compact />`。更改目录并重启后因新目录为空自动回到 Step 1 并展示新路径。
  - **Step 2（网络与连通性，可跳过）**：代理开关 + 手动地址输入 + 「探测连通性」按钮（测试当前输入，不提前落盘）+ 逐站结果列表 + 「保存并继续」/「跳过」。离开此步时触发静默模型下载。
  - **Step 3（模型与 Key，唯一必选）**：保留 SiliconFlow 一键（国内/国际）作为默认推荐；自定义模式支持同屏两段式配置：
    - LLM 服务：协议类型（`openai` / `anthropic` / `gemini`）+ `API Host` + `API Key` + 模型名；
    - 嵌入与重排（Embedding & Reranker）：三选一切换（SiliconFlow 国内/国际托管、与上方 LLM 同源、各自独立配置且默认 Reranker 复用 Embedding 的地址与 Key，可勾选拆分）；
    - 保存前校验：在现有 `/api/settings/test-model` 基础上新增未落盘的 Embedding 与 Reranker 最小请求校验，保存前联合验证三项；401/403/模型不存在精确指出出错项，网络超时仍保留 `canSaveUnverified` 兜底；保存后 `await load()` 并进入 Step 4。
  - **Step 4（接入工作流，可跳过，单页两卡）**：
    - Zotero 卡：进入 Step 4 时非阻塞调用 `useZoteroStatus(step === 4)`，连通时高亮并提供一键导入至默认库（复用 `useZoteroTask`）；未连通时仅给一行平静说明（保持 Zotero 7+ 运行并在设置中开启本地 API）。
    - MCP 卡：复用 `<McpClientsPanel compact />`。
- **空库破冰与 `AnnSearch` 修复**：
  - `src/Services/Query/AnnSearch.ts`：在调用 `provider.embedBatch()` 前先检查 LanceDB 向量表是否存在（空库直接返回 `[]`，消除无谓的 2 次网络 Embedding 调用）。
  - `frontend/src/Pages/Search/ComposerOptions.ts` 与 `SearchPage.tsx`：将示例题更新为 3 个高 OA / PMC JATS XML 命中率的药学/生物医学问题（中英双语），空库时点击仍仅填入输入框；同时在 `SearchPage` 仅当本地模型状态为 `downloading` 或 `failed` 时条件渲染 `<LocalModelsProgress />`。
    - 示例 1（GLP-1）：`GLP-1 受体激动剂除降糖外如何降低心血管风险？` / `How do GLP-1 receptor agonists reduce cardiovascular risk beyond glycemic control?`
    - 示例 2（PROTAC）：`PROTAC 蛋白降解剂产生获得性耐药的主要机制是什么？` / `What mechanisms drive acquired resistance to PROTAC protein degraders?`
    - 示例 3（mRNA-LNP）：`可电离脂质结构如何影响 mRNA-LNP 的递送效率与稳定性？` / `How do ionizable lipid structures affect mRNA-LNP delivery efficiency and stability?`

### 5. 实施路线图

| 阶段 | 范围 | 预计改动量 | 验收标准 |
|---|---|---|---|
| Phase 1 | 全局代理底座（`Proxy.ts`、`HttpClient.ts`、`GlobalFetchProxy.ts`、`Types/Settings.ts`、`Services/Settings.ts`、`Scrub.ts`、设置页网络小节） | 中（~8 文件） | HTTP/SOCKS5 代理热更新生效；`127.0.0.1`/Zotero 强制绕过；关闭恢复原样；Node 22 SEA 打包冒烟通过 |
| Phase 2 | `POST /api/settings/network-probe` + `Download.ts` 任务级中止重启 + `AnnSearch` 空库短路 | 小至中（~5 文件） | 未保存代理可独立探测且不改库；Captive Portal HTML 被判异常；切换代理立即中止并续传 `.part`；空库 `hybrid` 0 次 `embedBatch` |
| Phase 3 | 4 步 `OnboardingPage` 重构（含 Step 3 自定义分家配置与 Embedding/Reranker 未落盘校验）+ 空库 3 示例题 + `SearchPage` 条件模型进度条 + i18n 与单测 | 中（~9 文件） | Step 1 至 4 前进/返回/跳过无误跳转；Step 1 不提前下模型；LLM/Embedding/Reranker 均可独立校验；`yarn typecheck`、`yarn lint`、`yarn test:frontend` 全绿 |

### 6. 开放问题

1. **`undici` `Socks5ProxyAgent` 在 Node 22 SEA 中的打包与告警行为**：实施 Phase 1 时须用 `yarn build:sea` 实测确认是否会向 stderr 输出 `ExperimentalWarning` 或触发动态加载缺包。
2. **`hf-mirror.com` 在中国大陆网络下的真实行为**：海外实测出现 308 回跳，需留待国内网络环境实测下载验证，再决定是否另建 ModelScope 镜像。

### 7. 参考来源

- **代码库与依赖源码：** `src/Lib/HttpClient.ts`、`src/Lib/LocalModels/Download.ts`、`src/Lib/LocalModels/Manifest.ts`、`src/Routes/Settings.ts`、`src/Services/Settings.ts`、`src/Services/Query/QueryExecutor.ts`、`src/Services/Query/AnnSearch.ts`、`src/Providers/Zotero/Client.ts`、`frontend/src/Pages/OnboardingPage.tsx`、`node_modules/impit/index.d.ts`、`node_modules/@google/genai/dist/node/node.d.ts`、`node_modules/openai/client.d.ts`、`node_modules/@anthropic-ai/sdk/client.d.ts`、`node_modules/@sentry/node/build/cjs/transports/http.js`、`Dockerfile`、`scripts/build.mjs`
- **竞品与参考项目：** `poco-ai/Agentero`（`proxy-step.tsx`、`network/mod.rs`、`agentero-core/src/http.rs`）、`docs/reports/2026-11-22-desktop-first-install-oobe.md`
- **技术文档与行业资料：** Node.js `undici` 文档、Android NCSI Captive Portal 探测规范、Chameleon / Userpilot 引导完成率基准
- **用户领域判断：** 关闭全局代理应恢复原样（沿用进程环境变量）；`hf-mirror.com` 308 重定向可能源于海外 IP 自动分流；空库示例题点击保持仅填入输入框
