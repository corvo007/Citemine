# 遥测与故障上报设计

> 日期：2026-11-29
> 状态：已实施（分支 `feat/telemetry`，未合并 main），待用户审阅；正式发版前需建 Sentry / Mixpanel 项目、R2 + collector 并配 CI secrets（§8.5）
> **11-29 晚用户修正：§1 目标 3「不泄露科研内容」与 §2.5、§4.2 的收集范围已作废，现行设计见 §8**（只去掉凭证，内容全收）
> 调研类型：Directional（有目标「排障 + 了解用户习惯」，要选路径）
> 上游：`docs/plans/2026-06-30-backlog-design-notes.md`「遥测 + 用户反馈收集」（三层：Sentry / Mixpanel / 自建 Tracer）、`docs/plans/shelved.md`「遥测与日志埋点」、`docs/plans/2026-03-30-go-to-market-strategy.md` §二、`docs/research/2026-05-21-miosub-architecture-lessons-case-study.md` §3
> 参考实现：MioSub（`~/Documents/codelab/miosub`：`electron/main.ts` Sentry.init + `beforeSend`、`electron/services/analyticsService.ts` Amplitude + Mixpanel、`docs/analytics-events.md`）

## 1. 问题定义

CiteMine 目前零遥测：用户那边崩了什么、哪个 provider 在失败、快搜 / DR / 入库各用多少、配置成什么样，全都看不到。开源后用户在别人机器上跑，只能靠用户主动导出日志贴 Issue。目标：

1. **故障上报**：未捕获异常、500、任务失败、守护进程原生崩溃，自动带版本 / 平台 / 错误码上报，能按 release 聚合。
2. **使用统计**：功能使用（快搜四种模式、DR、追问、入库、导出）、耗时、结果、provider 成功率、配置分布、客户端形态（Web / 桌面 / CLI / MCP）。
3. **不泄露科研内容**：检索词、论文标题、文件名、路径、密钥一律不出本机。

成功标准：官方发行版默认上报、可关、可审计（事件清单公开）；自编译 / 开发版不上报；遥测失败绝不影响应用。

**值不值得做**：值得。MioSub 的经验（`docs/research/2026-03-31-miosub-gtm-methodology.md` §2.8：2.x 没接 Sentry 等于盲飞，3.0 接上后一个月发 20 个版本修 bug）直接适用；11-23 定了完全开源、桌面版即将发布，这是第一批非自己用户出现之前最后的窗口。已有的本地日志 / 诊断导出（`Lib/Server/Diagnostics.ts`）解决「用户愿意报」的情况，遥测解决「用户不会报」的情况，不重叠。

## 2. 调研发现

### 2.1 决策上下文

**硬约束**
- 运行形态：Node 守护进程（esbuild 单文件 ESM `dist/citemine.js` / CJS SEA）、CLI、MCP stdio（stdout 是 JSON-RPC，任何提示只能走 stderr）、Docker、Electron 壳（只开窗口，`desktop/CLAUDE.md`）。前端由守护进程在 127.0.0.1 提供。
- 代码完全开源（AGPL，11-23）：密钥写进代码 = 公开；fork 自编译的版本不能往官方项目发数据。
- 依赖方向 `Lib ← Providers ← Services ← Routes`；Zod 唯一类型来源；禁止空 catch / `catch { return default }`，降级必须 warn（CLAUDE.md）。
- 大量用户在中国大陆。
- 存储只用 SQLite + LanceDB，不加队列服务。

**假设（待检验）**
- 「照搬 MioSub：Amplitude + Mixpanel 双平台 + Sentry」——**被质疑**：双平台加倍网络请求与被拦截的域名，两份口径；Amplitude 免费版每请求 ≤10 事件、去 IP 要找客服（§2.2）。
- 「默认开启、关于页放开关」（用户 03-30 / 04-23 的表态）——成立，但要配 DO_NOT_TRACK、CI 自动关、首次提示先于第一条事件（§2.4）。（12-08 起环境变量只认 `CITEMINE_TELEMETRY_DISABLED`，见 §2.4。）
- 「中国用户的代理拦了 Mixpanel / Amplitude」（MioSub 3A 的观察）——**部分成立**：原因多半是代理客户端规则表（ACL4SSR BanAD、Loyalsoldier reject）把分析域名列为 REJECT，不是 GFW；GreatFire 测得 `api.mixpanel.com` 直连可达。守护进程用 Node `fetch`，默认不走 `HTTP(S)_PROXY`，只有 TUN / 全局模式会撞规则表（§2.3）。

**已观察的证据**（详见 §2.2 账本）
- `@sentry/node` 11.20.0 打进 esbuild 单文件、在真 SEA 里能捕获 handled / unhandled rejection / uncaught exception（子 agent 本机实测）；`defaultIntegrations: false` 时 init 3 ms，包体 +~500 KB。
- Sentry v11 去掉了 `sendDefaultPii`，改成 `dataCollection`，**默认收集**用户信息、请求体、MCP / GenAI 输入输出、局部变量、源码上下文；实测事件里有主机名、`/Users/<name>/` 绝对路径、原样错误信息（含 `?api_key=`）。
- Sentry 官方：不支持从中国大陆提交数据，连通性不保证；GreatFire：`*.ingest.us.sentry.io` 间歇，`*.ingest.de.sentry.io` 一次测试未被墙。
- Mixpanel `/track` 用项目 token（官方明说不是秘密）、每请求 2000 条；IP 仅用于地理解析后丢弃。

**用户决定**：「参考 MioSub」「调研完直接按最佳推荐方案实施」（11-29，睡前）。本文所有选择都是 agent 推荐，用户早上审阅。

**剩余不确定**
- 中国大陆用户的实际送达率：设计里埋了 `delivery_failures` 计数，上线后看数据再决定要不要自建中转。
- corvo007 Sentry org 的区域（US / DE）未知，只影响 DSN 主机；项目无法跨区迁移。
- Windows SEA 下 Sentry 未实测（只测了 macOS arm64）。

### 2.2 证据账本

| 结论 | 来源 + 类型 | 访问 | 实际支持 | 反证 | 适用性 | 质量 | 复核触发 |
|---|---|---|---|---|---|---|---|
| `@sentry/node` 最新 11.20.0，Node ≥ 20.19 / 22.12 | registry.npmjs.org/@sentry/node（registry）+ 本机 `npm view` | 11-29 | 版本与 engines | 无 | 本项目 Node 22 / 24 | High | 升级 SDK 时 |
| v11：node-core 并回 node、默认不建 OTel、无 import-in-the-middle、`sendDefaultPii` → `dataCollection`（默认宽松） | github.com/getsentry/sentry-javascript MIGRATION.md（官方） | 11-29 | 架构与默认值 | 无 | 决定了必须显式关每一类收集 | High | 升级 SDK 时 |
| 打包进 SEA 后错误捕获可用；init 3 ms；+500 KB | 子 agent 本机实验（`$TMPDIR/opencode/sentrytest`，一手） | 11-29 | 可行性与开销 | 官方 SEA 文档要求 deferred bootstrap（只对 tracing 必要） | 只测了 macOS arm64、无原生模块 | High（限平台） | Windows 冒烟 |
| `@sentry/server-runtime-injection` 应 external；打进包里只是 hook 不生效 | 包 README + `node/build/esm/sdk/client.js`（源码） | 11-29 | 可用 `enableRuntimeChannelInjection: false` 关掉 | — | 我们不要自动插桩 | High | — |
| `dataCollection` 各键与默认值 | `@sentry/core/build/types/types/datacollection.d.ts`（源码）+ docs.sentry.io configuration/options（官方） | 11-29 | 键名与类型 | 无 | init 里逐项关 | High | 升级 SDK 时 |
| 隧道：只转发自己的 DSN，`/api/{id}/envelope/` | docs.sentry.io …/tunneling（官方）+ `@sentry/core/utils/tunnelForward.js`（源码：精确匹配 DSN 否则 403、30 s 超时） | 11-29 | `handleTunnelRequest(request, { allowedDsns })` 直接接 Fetch Request，适配 Hono | 无 | 浏览器事件经守护进程出网 | High | — |
| Sentry 不官方支持中国大陆；建议 Relay | sentry.help 13965163（官方） | 11-29 | 政策 | — | 直接影响中国用户送达 | High | — |
| ingest.us 间歇、ingest.de 未被墙 | en.greatfire.org/domain/sentry.io（第三方测量） | 11-29 | 单点测试 | 样本 1–3 次 | 选 DSN 区域时参考 | Medium | 上线后看送达率 |
| Mixpanel 免费 1M 事件 / 月；`/track` 每请求 2000；token 非秘密 | mixpanel.com/pricing、developer.mixpanel.com/reference/track-event、docs.mixpanel.com/reference/project-token（官方，已打开） | 11-29 | 额度、接口、可公开 | 无 | 用户已有账号 | High | 量级超 1M 时 |
| Mixpanel IP 只用于地理解析、入库前丢弃 | docs.mixpanel.com/docs/tracking-best-practices/geolocation（官方，已打开） | 11-29 | 六步流程 | 城市 / 省份仍保留 | 可接受：要国家分布 | High | — |
| Amplitude 免费版每请求 ≤10 事件；去 IP 要找客服 | amplitude.com/docs/apis/analytics/http-v2（官方） | 11-29 | 限制 | 无 | 不选 Amplitude 的理由 | High | — |
| PostHog 有逐事件 `$geoip_disable`、项目级丢 IP、匿名事件 | posthog.com/docs/privacy/data-collection（官方） | 11-29 | 隐私控件更细 | `i.posthog.com` 在 blackmatrix7 Privacy 规则表里 | 备选 | High | 若换后端 |
| 中国代理规则表拦截分析域名 | ACL4SSR BanAD.list、Loyalsoldier reject.txt、blackmatrix7 Privacy/Advertising（一手数据，curl 拉取） | 11-29 | `mixpanel.com`、`api2.amplitude.com`、`i.posthog.com` 都在某张表里 | 用户是否启用这些表因人而异 | 三家都避不开；只有自有域名中转能绕 | High | 送达率差时 |
| Next.js / Prisma / Homebrew / Nuxt / Turborepo 的默认开、首次提示、DO_NOT_TRACK、debug 模式 | nextjs.org/telemetry + 源码 storage.ts、prisma.io/docs/cli/v8/telemetry、docs.brew.sh/Analytics、github.com/nuxt/telemetry、turborepo.com/docs/telemetry（官方，已打开） | 11-29 | 行业做法 | Nuxt 首次询问；Go 改 opt-in | 默认开有先例，需配套缓解 | High | — |
| DO_NOT_TRACK 约定现在在 donottrack.sh | donottrack.sh（社区规范） | 11-29 | 约定内容 | consoledonottrack.com 已沦为垃圾站 | 照做 | High | — |
| Go 2023 改为 opt-in；Audacity 2021 撤回遥测 | research.swtch.com/telemetry-opt-in（一手）、ghacks 2021-05-16（媒体） | 11-29 | 反面案例 | — | 我们的缓解：开源可审计 + 不收内容 + 先提示后发送 | High / Medium | — |
| 持久随机 ID 在 GDPR 下算假名化个人数据；PIPL 下去标识化仍是个人信息 | gdpr-info.eu Recital 30、PIPL 第 73 条（法规原文，片段） | 11-29 | 定义 | 是否「个人数据」看上下文 | 不发 IP 以外的身份字段、不建用户档案 | Medium | 有法务需求时 |

### 2.3 维度一：上报后端

**推荐**：Sentry（错误）+ **Mixpanel 单平台**（使用统计），都用 HTTP 直连、Mixpanel 不引 SDK。[Source quality: High]

- 双平台（MioSub 现状）否决：两倍请求、两倍被拦截面、口径分叉（第一原则 #5）。
- Mixpanel vs PostHog：PostHog 隐私控件更细，但用户已有 Mixpanel 账号与看板习惯（MioSub 的 `user-behavior-report` skill、Mixpanel MCP 都在用），1M / 月免费额度与 2 年保留都够；IP 处理（解析后丢弃）满足需求。按第一原则 #17「用用户已有条件」选 Mixpanel。
- 不用 `mixpanel` npm 包：只用 `/track` 一个接口，`fetch` 二十行，少一个依赖、无 people profile（不建用户档案）。
- **对抗检查**：「Mixpanel blocked China」→ `mixpanel.com` 在 ACL4SSR BanAD 默认表里，开 TUN 模式的用户会被拦。缓解：守护进程直连（Node fetch 不读代理环境变量）；`daemon_stopped` 带 `delivery_failures` 量化丢失率；数据差再考虑自有域名中转。

### 2.4 维度二：同意与默认值

**推荐**：官方发行版默认开；首次提示先于第一条事件；三种关法；自编译版天然不发。[Source quality: High]

- 默认开：用户 03-30 明确要求（「只要默认开启，关掉的用户总是少数」）；Next.js / Prisma / Homebrew / VS Code 都是默认开。
- **提示先于发送**（Homebrew 做法）：`installId` 在提示展示后才生成，之前一条事件都不发。Web / 桌面在顶部横条提示；CLI / MCP 首次连接守护进程时在 stderr 打一行（MCP 的 stdout 是协议）。
- 关闭：设置 → 关于页开关；`citemine telemetry disable`；环境变量 `CITEMINE_TELEMETRY_DISABLED=1`；`CI` 环境自动关。12-08 用户认为 `DO_NOT_TRACK` 与 `CITEMINE_TELEMETRY_DISABLED` 重复，决定只留自有名称，`DO_NOT_TRACK` 不再读取；同日端口与提交号也只留 `CITEMINE_PORT`、`CITEMINE_COMMIT_HASH`，不再读通用的 `PORT`、`COMMIT_HASH`。
- `CITEMINE_TELEMETRY_DEBUG=1`：事件与崩溃报告打到 stderr，不发送（Next.js 做法），方便审计。
- **密钥只在官方构建注入**（esbuild `define`，来自 CI secrets `CITEMINE_SENTRY_DSN` / `CITEMINE_MIXPANEL_TOKEN`）：源码里没有任何 token，fork 自编译、`yarn dev`、Docker 自建都不发——这同时解决「开源泄露 token」和「开发时污染数据」。
- **对抗检查**：Go / Audacity 案例说明总有人反对默认开。缓解：代码开源可审计、事件清单公开（用户文档 `telemetry.mdx`）、不收内容、DO_NOT_TRACK、debug 模式。CiteMine 用户是研究者，检索词可能暴露未发表工作——所以「不收什么」比「默认开不开」更要紧，靠 §2.5 的结构性约束保证。

### 2.5 维度三：收什么、不收什么

**推荐**：事件属性全部是枚举 / 数字 / 布尔，由 Zod `.strict()` schema 定义（`src/Types/Telemetry.ts`），自由文本没有字段可放。[Source quality: High（设计约束，非外部证据）]

不收：检索词、DR 主题、追问、prompt / 回答、论文标题 / DOI / 文件名 / 路径、库名、Zotero 数据、API key、base URL、主机名、用户名；分析事件里不放错误信息与堆栈（只放 ApiError code 或 ErrorClassifier 类别）。

Sentry 侧（错误信息难免带文本）四层防御：
1. `dataCollection` 逐项关（userInfo / cookies / headers / bodies / query params / GenAI / MCP / 局部变量 / 上下文行）；`includeServerName: false`；`defaultIntegrations: false` 只开 uncaught / unhandled / linkedErrors / dedupe；不开 tracing、不收 breadcrumb。
2. `beforeSend` 统一清洗（`Lib/Telemetry/Scrub.ts`）：路径里的家目录换成 `~`、栈帧路径改成相对 `app:///`、复用 `LogRedaction.ts` 的密钥规则 + 本机已配置密钥按值替换；删除 `request` / `user` / `extra` / `server_name` / `contexts.device|culture`。
3. 抛错点不把用户文本写进错误信息（代码不变量，靠 review）；已知会带文本的错误（`withErrorContext` 只加 `[QuickSearch/step]` 前缀）不受影响。
4. Sentry 项目设置里的服务端数据清洗（默认开）。

不上报的错误（MioSub `beforeSend` 过滤的同类）：AbortError、4xx 的 ApiError（用户输入 / 配置问题）、AUTH_ERROR / RATE_LIMITED / TIMEOUT / PROVIDER_ERROR（上游问题，进 provider 统计而非 Sentry）。

## 3. 设计讨论

> 本次用户授权「直接按最佳推荐实施」，以下是 agent 的取舍记录，供用户审阅时逐条确认或推翻。

### 3.1 照搬 MioSub 双平台，还是单平台

MioSub 同时发 Amplitude 和 Mixpanel，原因是当时在比较两家看板。CiteMine 不需要比较：一条事件只该有一个真源。选 Mixpanel 是因为账号、MCP 工具和 `user-behavior-report` skill 都现成；PostHog 的隐私控件更好，若将来要更严格的匿名（不留城市），换后端只改 `Lib/Telemetry/Mixpanel.ts` 一个文件。

### 3.2 埋点放哪：每个调用点 vs 少数汇聚点

MioSub 有 46 个事件、散在 main / renderer 几十处，`scripts/extract-analytics.ts` 专门生成文档来追踪。CiteMine 的所有长任务都经 `TaskRegistry`，所有 provider 尝试都经 `attemptProvider`（下载 / PDF 源 / 全文）和 `streamSearchProviders`，所有 HTTP 请求都经 Hono 中间件——在这几个汇聚点埋，事件少（9 个）、覆盖全、新功能自动带上。路由按 Hono `matchedRoutes(c)` 里最后一个非 `*` 的匹配记模式（`/api/queries/:id`），不记具体路径（`routePath(c)` 在 `app.use("*")` 中间件里返回的是中间件自己的 `/*`，实测不可用）。

### 3.3 provider 统计：逐次事件 vs 聚合

一次在线搜索要试几十次 provider。逐次发会把 1M 免费额度很快用完，且 MioSub 也没逐次发。改为内存聚合（每阶段 × provider：成功数、失败数、失败类别、总耗时），随批次一起发；API 请求同理按（客户端 × 路由）聚合。

### 3.4 浏览器端错误：前端直连 Sentry vs 经守护进程隧道

前端直连会被广告拦截插件和代理规则拦、还要在前端知道 DSN 何时可用。改为前端 `@sentry/browser` 的 `tunnel` 指向 `/api/telemetry/sentry`，守护进程用 Sentry 官方 `handleTunnelRequest` 只转发自己的 DSN；前端的 DSN / release 由 `GET /api/telemetry` 下发，只在遥测启用时才初始化。这样「开关」只有守护进程一处。

实测发现官方隧道原样转发页面写的内容（页面里的 `/Users/<name>/` 路径照样出去），于是隧道改为：解析 envelope → 只留 error 事件 → 按 Zod 白名单（`pageEventSchema`）重建 → 走守护进程同一个 `scrubEvent` → 重新序列化再交给 `handleTunnelRequest`。页面原先自己也清洗一遍（`frontend/src/Features/Telemetry/Scrub.ts`），与隧道重复，12-03 删了。

### 3.5 原生崩溃

守护进程被原生库搞崩时 Node 来不及发任何东西。supervisor 已经把退出码和 stderr 尾巴写进 `daemon.last-exit.json`（`Lib/Server/DaemonExit.ts`）。下一个守护进程启动时把这条记录作为 Sentry 事件补报一次（`reportedExitAt` 防重），stderr 尾巴同样过清洗。不在 supervisor 里加 Sentry：supervisor 要保持最小。带调用栈的原生事件不经过这里，崩溃当时就由 docext 的 `sentry-crash` 发出（12-03，§10.4）。

### 3.6 不做的

- 不做 tracing / 性能监控（本地 `Tracer` 已有，且 p50/p95 由 `query_completed.duration_ms` 足以看分布）。
- 不做用户档案（Mixpanel people）、不做会话回放。
- 不做离线持久队列：失败的批次丢弃并计数，量化后再决定（第一原则 #0、#19）。
- 不上传 source map：本期 release 用 `sourcemap` 未开的 minifySyntax 构建，栈帧可读（未压缩标识符）；需要时再接 `@sentry/esbuild-plugin`。

## 4. 设计

### 4.1 模块

| 文件 | 职责 |
|---|---|
| `src/Types/Telemetry.ts` | 状态文件、API、全部事件的 Zod schema（事件清单的唯一真源） |
| `src/Lib/Telemetry/Config.ts` | 构建注入的 DSN / token、环境变量禁用判断、debug 判断 |
| `src/Lib/Telemetry/State.ts` | `<dataDir>/telemetry.json` 读写（installId、提示时间、开关、已报崩溃） |
| `src/Lib/Telemetry/Scrub.ts` | 文本与 Sentry 事件清洗（纯函数） |
| `src/Lib/Telemetry/Mixpanel.ts` | 事件队列、批量发送、聚合计数、失败计数 |
| `src/Lib/Telemetry/Sentry.ts` | Sentry init / capture / flush / 隧道转发 |
| `src/Lib/Telemetry/index.ts` | 对外门面：`initTelemetry` / `track` / `recordProviderAttempt` / `recordApiRequest` / `captureError` / `shutdownTelemetry` |
| `src/Services/Telemetry.ts` | 启动事件（读配置与库统计）、上次崩溃补报、任务结果事件 |
| `src/Routes/Telemetry.ts` | `GET /api/telemetry`、`POST /api/telemetry`（set / acknowledge / track）、`POST /api/telemetry/sentry`（隧道） |
| `src/CLI/Telemetry.ts` | `citemine telemetry status|enable|disable` |
| `frontend/src/Features/Telemetry/` | 首次提示横条、关于页开关、浏览器 Sentry、导出事件 |

### 4.2 事件（9 个）

| 事件 | 触发 | 属性 |
|---|---|---|
| `app_started` | 守护进程启动 | 库数、论文数分档、LLM 服务类型、embedding / reranker / OCR / 搜索源类型、Zotero 是否配置、是否远程访问、系统语言 |
| `daemon_stopped` | 优雅关闭 | 运行秒数、发送失败数 |
| `query_completed` | 快搜 / DR 结束（含重新生成、DR 续跑） | 模式、触发方式、结果、错误码、耗时、仅列证据、全库范围、文献偏好、@ 论文数、证据数、DR 费用 |
| `follow_up_completed` | 追问结束 | 结果、错误码、耗时 |
| `papers_ingested` | 上传 / Zotero 导入 / 同步结束 | 来源、结果、错误码、耗时、总数、成功、失败 |
| `provider_attempts` | 批量上报时汇总 | 阶段、provider、成功、失败、失败类别、总耗时 |
| `api_requests` | 批量上报时汇总 | 客户端、路由模式、次数、5xx 次数 |
| `export_completed` | 前端复制 / 导出 Word | 格式、位置、客户端 |

每条事件自动带：`distinct_id`（installId）、`$insert_id`、`time`、`app_version`、`build`、`commit`、`runtime_mode`、`os`、`os_release`、`arch`、`node_version`、`session_id`（每进程随机）。

### 4.3 数据流

```
Routes / TaskRegistry / attemptProvider / streamSearchProviders / Hono 中间件
   └─► Lib/Telemetry.track() / record*()        ← 同步、不 await、不抛
         └─► 内存队列（上限 500，满了丢最旧）+ 聚合表
               └─► 每 60 s 或满 50 条 POST api.mixpanel.com/track（5 s 超时，失败丢弃并计数）
未捕获异常 / 500 / 任务失败 / 上次原生崩溃
   └─► Lib/Telemetry.captureError() → beforeSend 清洗 → Sentry
浏览器 @sentry/browser → POST /api/telemetry/sentry → handleTunnelRequest → Sentry
```

### 4.4 开关与优先级

`active = configured（构建带密钥）∧ ¬envDisabled（CITEMINE_TELEMETRY_DISABLED / CI）∧ enabled（用户选择，默认 true）∧ noticeShown`。用户在关于页关掉立即生效，此后不再采集。12-08 用户确认：关掉开关时，开着期间已经收集的不丢弃，照常发出（Mixpanel 队列与计数、Sentry 缓冲的日志当场发送，最多等 3 秒；页面先发出排队的页面事件再提交关闭；outbox 里的 run 文件照常发送）；正常退出时同样最多等 3 秒发完，run 文件留在 outbox 待下次启动发送。由环境变量关闭的进程不发 run 文件，也不删除，留待下次不带该变量启动时发出；反馈文件照常发送。`CITEMINE_TELEMETRY_DEBUG=1` 时 `configured` 视为真但只打印不发送，便于审计与本机验证。

## 5. 实施路线

### 5.1 本次已做（`feat/telemetry`）

按提交拆分：类型与 Lib → 后端接线（启动 / 关闭 / 路由 / 任务 / provider / 中间件）→ CLI / MCP → 前端（提示、开关、浏览器 Sentry、导出事件）→ 隧道清洗 → 构建注入（GitHub Actions 只在 tag 构建读 secrets；Dockerfile 加 build arg）→ 文档（README 新增 `#telemetry` 一节即公开事件清单；网站首页 FAQ 与「模型与设置」页删掉「零遥测」并加关闭步骤；`api-endpoints.md`）。公开事件清单放 README 而非单独的 `telemetry.mdx`，因为 CLI / 页面提示都要链一个稳定地址，而网站尚未部署。

验证（11-29，临时数据目录 + 端口 3917，未碰仓库 `data/`）：

- 后端 `tsc` / ESLint / Prettier 通过；前端 `tsc -b`、Vitest 79 个文件 317 条全过（新增 `Features/Telemetry/Telemetry.test.tsx` 7 条）、`vite build` 通过；网站 `types:check` 通过。
- `CITEMINE_TELEMETRY_DEBUG=1` 启动 `dist/citemine.js`：提示前 `active:false`、一条不发；acknowledge 后才生成 installId；`app_started` / `daemon_stopped` / `api_requests`（按 web / desktop / cli / mcp 区分，路由为 `GET /api/queries/:id` 这类模式）/ `export_completed` 均按 schema 输出；带多余字段 `query` 的页面事件被 422 拒绝；关掉开关后队列丢弃、不再发。
- 快搜（故意配一个连不上的 LLM）：`query_completed` 报 `outcome:error, error_kind:PROVIDER_ERROR`，问题文本 `KRAS G12C` 与假 key 在所有遥测输出里出现 0 次；PROVIDER_ERROR 属预期错误，没进 Sentry。
- 伪造一条 supervisor 崩溃记录（含家目录路径、`sk-` key、带 `?api_key=` 的出版商 URL）：下次启动补报一次 `DaemonCrash`，路径变 `~`、key 与 URL 路径脱敏，`reportedExitAt` 防重。
- 用本机假 Sentry（`CITEMINE_SENTRY_DSN=http://publickey123@127.0.0.1:3918/42` 构建）走真实传输：守护进程事件与浏览器页面错误（经应用内浏览器触发）都到达假服务器，页面事件里的路径 / key / URL 路径已清洗、`page` 标签为 `/search/:id`；隧道对非 envelope 回 400、对别的 DSN 回 403。
- CLI：首次命令后在 stderr 打印中英提示一次，第二次不再打印；`citemine telemetry disable` 生效；客户端自己带 `DO_NOT_TRACK=1` 时不打印提示。

未做：Windows SEA 冒烟、真实 Sentry / Mixpanel 项目接收（需用户建项目，§5.2）。

### 5.2 需要用户做

1. 在 Sentry（org `corvo007`）建项目 `citemine`（Platform: Node），拿 DSN；建议选 DE 区域（中国可达性略好，§2.2），若 org 已是 US 区就用 US。
2. 在 Mixpanel 建项目 `citemine`，拿 Project Token；项目设置里时区设为 UTC。
3. GitHub / CircleCI 加 secrets：`CITEMINE_SENTRY_DSN`、`CITEMINE_MIXPANEL_TOKEN`（工作流已读取，没配就构建出不发数据的版本）。

### 5.3 下一步（未排期）

- 上线两周后看 `daemon_stopped.delivery_failures` 与 Sentry 事件量，中国用户送达差再评估自有域名中转（Cloudflare Worker / 国内节点）。
- Windows SEA 冒烟时核对 Sentry 不影响原生模块加载。
- 需要时接 source map 上传（`@sentry/esbuild-plugin`，只在有 `SENTRY_AUTH_TOKEN` 时启用）。
- 参照 MioSub 建 Sentry 调查目录与 skill（`docs/sentry-investigations/`），等有真实 issue 再建。
- 12-01 用户定：数据目录允许用户更改，遥测目录（`telemetry.json`、`telemetry-outbox/`、`crash-reports/`）固定在系统应用数据目录下、不能改、卸载不删；现在这三样都在数据目录里，要搬出来。做法见 `docs/plans/2026-11-30-onboarding-redesign.md`「数据目录可改，遥测目录固定」。安装 ID 卸载后仍保留，法务定性一并按 §6 第 2 条问。

## 6. 开放问题

1. 中国大陆用户对 Sentry / Mixpanel 的实际送达率：只能上线后测（§5.3）。
2. 法务：持久随机 ID + 跨境传输在 GDPR / PIPL 下的定性，本文按「不收身份信息、可关、先提示」处理，未经法务审阅。

## 8. 11-29 晚修正：内容全收，只去凭证

### 8.1 为什么

用户审阅第一版：「太少了，怎么分析……盲人摸象」。只有枚举与计数时，`query_completed outcome:error` 说不出是哪个问题、哪篇论文、哪一步错的；DR 写作质量、检索质量这类本项目持续在做的事（CLAUDE.md「持续」）恰恰要读原文才能判断。规则改为（用户原话的要点，memory `m_df01b3e311b9`）：

- **只去掉真正会伤到用户的凭证**：配置的 API Key、Bearer / auth token、Zotero BBT token、`CITEMINE_AUTH_TOKEN`、URL 里的用户名密码与 `api_key=` 类参数。
- **其余全收**：问题、DR 题目、追问、论文标题 / DOI / 文件名 / 路径、库名、Zotero 数据、原始错误信息与调用栈、面包屑、source map、原生崩溃。
- 回答与 DR 报告作为**文件**进自建对象存储（Cloudflare Worker + R2，自定义域名，因 workers.dev 在大陆被污染）；每次快搜 / DR / 追问上传一份完整运行文件。
- 原生崩溃：sentry-native + crashpad 直接编进 docext。
- 环境变量：白名单，其余在 crashpad 启动前删除，别的程序的密钥（`OPENAI_API_KEY`、`AWS_*`）不进 minidump（12-03 删，见 §8.2）。
- 同意方式：默认开、首次提示、关于页 / CLI / 环境变量可关，`CI` 下恒关（提示的作用与文案后来改了，见 §9.1）。环境变量只对设了它的进程及其拉起的守护进程生效；12-08 起 MCP 拉起守护进程时不传 `CITEMINE_TELEMETRY_DISABLED`，守护进程是共享的，是否发送只看它自己的开关，不取决于哪个客户端先启动（用户决定）。以不同数据目录同时运行两个发行版守护进程时，二者共用开关文件与 outbox，在一个里关掉，另一个要重启后才停止发送；这种用法很少见，保持现状（12-08 用户决定）。

### 8.2 设计

| 通道 | 内容 | 实现 |
| --- | --- | --- |
| Sentry（守护进程） | 错误 + 源码行（7 行上下文）+ 200 条面包屑（pino 第三路流 `LogBridge.ts`）+ warn/error 作 Sentry Logs；上游失败（`PROVIDER_ERROR` / `TIMEOUT` / 限流）也报；只有输入 / 配置类预期错误与 AbortError 不报；不收局部变量（12-08 撤掉：出错函数的变量会带上正文与提示词） | `Lib/Telemetry/Sentry.ts` |
| Sentry（页面） | 错误、React 组件栈、点击 / 跳转 / fetch 面包屑、5xx 请求；经 `/api/telemetry/sentry` 隧道，由守护进程清洗 | `frontend/src/Features/Telemetry/` |
| Sentry（原生） | 12-03 起：sentry-native `native` 后端在本机展开调用栈，崩溃当时由 `sentry-crash` 发出事件（帧、寄存器、模块、面包屑），不带 minidump；release / user / session 与 JS SDK 相同（`docs/plans/2026-12-03-native-crash-local-unwind.md`） | docext `crash_reporting.cpp`、`Lib/Native/CrashReporting.ts` |
| Mixpanel | `app_started`（provider / 模型 / 库）、`query_completed`（问题、阶段耗时、证据数、`run_file`）、`pipeline_step`、`llm_call`（模型、token、首 token 与总耗时、finish_reason）、`embedding_call`、`rerank_call`、`ocr_call`、每条持久化 DR 事件 `dr_event`、`settings_changed`（旧 → 新，凭证只记 set/changed/cleared）、`mcp_tool_called`（参数与返回）、`page_viewed`、`ui_clicked`、`error_shown`、`provider_attempts` / `api_requests` 聚合 | `fetch` 直连 `api.mixpanel.com/track`，属性扁平、字符串截 255 字节 |
| Run collector（R2） | 每次快搜 / DR / 追问结束一份 gzip JSON：存储的 query 行、证据与段落、回答 / 报告、内存里的 trace（`takeTrace`）、DR 事件日志与参考文献 | `Lib/Telemetry/RunUpload.ts`（磁盘 outbox，单文件 ≤8 MB、outbox ≤200 MB、10 分钟重试）→ `collector/`（Worker 校验 install ID、key 路径、压缩与解压后的大小，按地址 300/分钟与按安装 60/分钟限流，全体每天另有文件数与字节预算，同一键只写一次；12-08 起不再解析正文，见 `docs/reports/2026-12-08-telemetry-review.md` 第 6 项） |

凭证清洗在一处（`Lib/Telemetry/Scrub.ts`）：已配置的 key 原文、key 形状正则、凭证字段名、URL 凭证；作用于事件消息 / 异常值 / 面包屑 / 上下文 / Sentry Log 属性 / Mixpanel 属性 / 运行文件（源码行与 pre/post context 12-03 起不再清洗）。

**环境变量（12-03 起不处理）**：11-29 实测 minidump 会采到环境变量的值，`delete process.env.X` 只调 `unsetenv`、值的字节仍留在主线程栈顶的初始环境区（删除后崩溃的 dump 里仍有 `MARKER_SECRET=shouldNotTravel`）。当时加了白名单裁剪 + docext `scrubEnvironmentValues` 原地清零 + `envSecret()` 间接读取；12-03 用户判定为过度防御，全部删除（`Lib/Telemetry/Environment.ts`、docext 导出、启动时的裁剪步骤）。现状：从命令行启动守护进程时，shell 里别的程序的密钥（`OPENAI_API_KEY`、`AWS_*`）会随原生崩溃的 minidump 上传；macOS 桌面版由 Finder 启动，拿不到 shell 里 export 的变量，Windows 写进用户环境变量的密钥照样在（Windows dump 是否带环境块未验证）。根治是 §10.4（本机回溯、内存不出本机），不再加补丁。12-03 已实施（`native` 后端，不写 minidump，提交 `6d0de3b6`）：实测各标记 0 次，随下一次 docext 发版到用户手里；在那之前，用户装的 0.5.1 仍是 crashpad。

**source map**：`scripts/sourcemaps.mjs`，只在有 `SENTRY_AUTH_TOKEN`（tag 构建）时产出 map，`sentry-cli sourcemaps inject` 写 debug ID、上传、删除 map；SEA 在打 blob 之前做。没用 `@sentry/esbuild-plugin`：同一件事三处构建（daemon、SEA 三个入口、vite）共用一个脚本更简单。

**原生调试符号**：docext 带 `-g` / `/Zi` 编译；发布工作流拆出 dSYM / `.debug` / PDB 上传 Sentry（`--include-sources`），发出的二进制 strip。sentry-native 用 `SENTRY_TRANSPORT=none`（崩溃由 crashpad_handler 自己上传，SDK 传输用不到，省掉 libcurl 依赖）。12-03 换成 `native` 后端后，`sentry-crash` 用平台默认传输，libcurl 运行时才加载，`docext.node` 与 `sentry-crash` 都不链接它。

### 8.3 验证（11-29，临时数据目录，未碰仓库 `data/`）

- 快搜运行文件经本机 `wrangler dev`（本地 R2）入库 201，读回内容含问题、状态、回答、阶段耗时、15 个 trace span；假 provider key 出现 0 次。
- Sentry 探针：异常值、面包屑里的问题与路径保留；`zoteroBBT` token 原文（在源码行里）与 Sentry Log 属性里的 `api_key=` 第一轮漏了，已修（源码行与 Log 属性也过清洗），复测 0 次（源码行清洗 12-03 已删）。
- 页面：应用内浏览器触发页面错误，经隧道到假 Sentry，`sk-` key 脱敏、路径保留、user 为 installId、7 条 fetch 面包屑、无 Authorization 头；`ui_clicked`（按钮文字、所在 section）与 `page_viewed`（来源路由、上页停留毫秒）批量到达守护进程。
- 原生：真实 `dist/citemine.js serve` 启动 crashpad，`kill -SEGV` 后假 Sentry 收到 minidump（multipart，gzip 后 60 KB / 解压 0.98 MB），含 release、installId、session_id；shell 里的 `OPENAI_API_KEY` / `AWS_SECRET_ACCESS_KEY` 只剩变量名、值为 0 次（12-03 删掉环境变量处理后不再成立，见 §8.2）。关闭同意后崩溃只写本地 `completed/`、不上传。
- 构建：`tsc`、ESLint、前端 `tsc -b` 与 Vitest 79 文件 319 条、docext smoke test 通过；带假 token 构建时 debug ID 注入成功、上传失败即构建失败；无 token 时不产 map。

### 8.4 文案

首次提示、关于页、CLI / MCP stderr 提示、README（中英 `#telemetry` 与隐私 FAQ）、网站「模型与设置」与首页 FAQ 都改为照实列出会发送的内容，并删掉「匿名」：持久安装 ID + 问题原文不是匿名。

### 8.5 剩下的

需要用户做：

1. Sentry（org `corvo007`，建议 DE 区）建项目 `citemine`，拿 DSN；项目设置里关掉 **Store Native Crash Reports**（minidump 里有内存原文，只用于符号化即可，不必长期存；12-03 改用 `native` 后端后不再发 minidump，这条只对仍装着 docext 0.5.1 的用户有用）。建 auth token（`project:releases`、`project:write`）。
2. Mixpanel 建项目，拿 token。
3. Cloudflare：R2 建桶 `citemine-runs`，域名接入，按 `collector/README.md` 改路由并 `yarn deploy`；建 R2 生命周期规则（如 180 天）。
4. GitHub secrets：`CITEMINE_SENTRY_DSN`、`CITEMINE_MIXPANEL_TOKEN`、`CITEMINE_RUN_COLLECTOR_URL`、`SENTRY_AUTH_TOKEN`。

未做 / 未验证：

- （12-03 起换成 `native` 后端，守护进程三个平台都以 `--disable-wasm-trap-handler` 启动；Windows 与 Linux 复测见 `docs/plans/2026-12-03-native-crash-local-unwind.md` §4.2。下面是 crashpad 时的记录。）Windows 与 Linux 上的 crashpad：未构建未实测。Linux 上 crashpad 与 Node 的 WebAssembly trap handler 冲突（electron#56047），需要 SEA 以 `--disable-wasm-trap-handler` 启动（Node SEA 配置的 `execArgv`，要求 Node ≥ 25 / 24.x 的支持情况待查），或在 Linux 上先不启用原生崩溃上报。macOS 上实测 crashpad 后 WASM 越界仍正常抛错。
- docext 要发 0.5.1 才带 crashpad；CircleCI 用的已发布 0.5.0 运行时没有这些导出，守护进程会记一条 warn 并跳过。
- 法务（§6.2）在内容全收后更重要：问题原文与论文标题跨境传到 Sentry / Mixpanel / R2，PIPL / GDPR 下需要更明确的告知，发版前请用户定。（**2026-12-11 用户决定不做，已移出待办**；且 12-09 隐私收口后默认已不再上传问题原文与论文标题。）
- 送达率（§5.3）照旧上线后看；run collector 走自有域名，Sentry / Mixpanel 仍直连。

## 9. 11-29 夜第二次修正：回答随反馈走，文案弱化

### 9.1 用户的决定

- **回答、综述、证据段落原文不默认上传**：「收集问题就可以了（用户是如何提问的）」；看回答靠反馈。证据段落原文「单独上传也没用」，也只随反馈走（另有付费全文版权风险）。
- **反馈**：拇指 + 原因标签或自定义文本框；只有点了提交才上传；**与遥测开关独立**（关了遥测也能反馈）；**总带安装 ID**（没有就生成一个，不算展示了提示）。
- **trace 用 run ID 关联**：trace 仍在运行结束时进 run 文件，反馈文件带 `runId`，两者在 collector 里按同一 run ID 对上；不在反馈时重建 trace。（12-08 补：重新生成与 DR 续跑沿用同一 run ID，run 文件名因此在 run ID 后加上该次执行的开始时间，每次执行各一份；重新生成会清掉原评价，所以反馈对应的是提交前最后开始的那次执行，见 `docs/reports/2026-12-08-telemetry-review.md` 第 7 项。）
- **标签**：👎 引用不支持论断 / 漏了关键论文 / 答非所问 / 事实或数字错误 / 太长或啰嗦 / 语言不对 / 其他；👍 准确 / 引用可靠 / 省了时间 / 其他。
- **文案**：所有对外文案统一为「本应用会收集匿名诊断数据及错误报告，以帮助我们持续改进产品稳定性。」（首次提示、关于页、CLI / MCP 提示、README、网站）。反馈面板另写明「发送后，本次的问题、证据与回答会随反馈一起发给 CiteMine 开发者」。
- **未定、暂不动**：检索问题是否默认收（现状：收）；首次提示的形式（现状：顶部横条）。

- **默认开启，不等提示**（用户随后补充）：「遥测默认开启，不需要等到 tooltip；tooltip 只是告知会收集数据、可以关闭」。§2.4 的「提示先于发送」作废：`active` 不再要求 `noticeShownAt`，installId 在服务首次启动时生成（`ensureInstallId`），提示被点「知道了」或「关闭」后只记 `noticeShownAt`，不再展示；`acknowledge` 不启动也不停止任何东西。

### 9.2 VS Code 先例的更正

§2.4 把 VS Code 与 Next.js / Homebrew 并列为「默认开」，这是对的（`telemetry.telemetryLevel` 默认 `all`），但不能当「默认收用户输入」的先例：VS Code 文档写明不收代码、文件内容与项目名，栈去掉用户路径；首次提示只是欢迎页页脚一行「VS Code collects usage data. Read our privacy statement and learn how to opt out.」（`gettingStarted.ts` `buildTelemetryFooter`），官网只在下载按钮下一句「By using VS Code, you agree to its license and privacy statement」。2018 年 GDPR 前后曾弹通知（microsoft/vscode#47284），社区长期批评默认开 + 弱提示。

### 9.3 实现

- `Services/Telemetry/RunRecord.ts`：`runOutline`（run 文件）去掉 `answer` / `rawAnswer` / 段落原文，只留长度；证据保留论文元数据、排名、各级分数、`readByAnswer`、章节、抽取问题；DR 事件日志里产出文字的事件（agent 笔记 / 思考、报告流、写作材料、向用户提问）只留长度，其余（工具调用、分解、评估分数、大纲、审稿意见）原样。`runInFull`（反馈文件）是完整运行。追问同理（`followUpOutline` / `followUpInFull`）。
- `Lib/Telemetry/RunUpload.ts`：outbox 文件名即 `<排队时间>_<编码后的 key>`，key 的第一级目录区分反馈；installId 由 `ensureInstallId()` 统一给出；outbox 发送不再看遥测开关，守护进程启动即开始；关掉遥测时丢掉排队中的 run 文件、保留反馈文件；发送中途排进来的文件立刻再走一轮。
- `feedback` 表（`DB/Schema.ts`，主键为被评结果的 ID：追问的或运行的），`Services/Feedback/`，`Routes/Feedback.ts`；collector 接受 `feedback/` 目录。
- 前端 `Features/Feedback/`：`FeedbackButtons`（拇指 → 对话框：标签、文本框、说明、发送）、`useFeedback`（重开运行时回显）；挂在快搜回答操作栏、DR 综述标题旁、每条追问操作栏。
- 修了一个旧 bug：`isTelemetryActive()` 原来是「Mixpanel 或 Sentry 有一个在跑」，只配了 collector 的构建永远不算开，run 文件一条都不发；改为 `startTelemetry` 成功即为开。

### 9.4 验证（11-29，临时数据目录，本地 wrangler + 假 LLM）

- 遥测未开（未展示提示）时提交反馈：生成 installId（`noticeShownAt` 仍为 null），反馈文件到达 collector（201），内含评价、`runId`、完整运行（回答 92 字）；评论里夹的 `sk-…` key 变成 `<redacted-key>`；标签与评价不符 422；不存在的运行 404；再评覆盖旧评价、GET 只回最新一条。
- 遥测开启后一次快搜：run 文件进 `local/…`，`query` 里无 `answer` / `rawAnswer` 字段，有 `answerChars`，trace 15 个 span；同一运行的反馈文件 `runId` 与之相同。
- 关掉遥测：outbox 里排队的 run 文件被删、反馈文件保留；关着时再提交反馈照样入队。（12-08 起关掉时 run 文件不再删除，照常发出，见 §4.4。）
- 后端 tsc / ESLint、前端 tsc / Vitest 80 文件 321 条（新增 `FeedbackButtons.test.tsx` 2 条）通过。

### 9.5 11-30 第三次修正：极简静默与去口语化

用户决定对外与界面隐私文案向大厂标准收口、不再直白展开，并去除全站口语化表达（保留原主口号）：

- **移除首次提示**：删除应用内顶部横条（`TelemetryNotice.tsx`）与 CLI/MCP 首次 stderr 提示（`Lib/Server/TelemetryNotice.ts`），清理后端 `noticeShown` / `acknowledge` 字段与路由分支；页面级遥测与浏览器 Sentry 初始化迁至 `usePageTelemetry` 挂载时执行。
- **对外文档不提遥测**：删除中英文 README 的 `#telemetry` 章节、首页与 README 中防御性「隐私 / 不用于模型训练」FAQ 及官网「模型与设置」文档里的遥测与关闭小节；文档仅客观说明本地数据目录位置与离线模型配置。
- **应用内柔和收口**：关于页开关改为「协助改进 CiteMine」（Help improve CiteMine）及柔和说明，移除外链；👍/👎 反馈弹窗披露改为「提交反馈将附带本次会话内容，仅用于排查问题与持续优化回答质量」，标签同步书面化；`citemine telemetry` 帮助与状态输出去掉死链与内部密钥字眼。

## 10. 11-29 原生崩溃改为本机回溯（可行性验证，未实施）

### 10.1 为什么

minidump 带栈内存，§8 的「只去凭证」管不到二进制内存，于是 11-29 打了环境变量原生清零（12-03 已删）、Sentry 里关「Store Native Crash Reports」两道补丁。按第一原则 #14 追溯：第一个决策是「把原始内存发出去」。改为用户本机回溯、只发调用栈，内存不出本机，后端是谁也无所谓（自建 GlitchTip / Bugsink 的 minidump 处理都还粗糙，见 §11.1）。用户 11-29 提出「先统一提交到 Worker 再分发」，本机回溯后崩溃就是一条普通事件，和其他通道走同一个 Worker。

### 10.2 验证（11-29，macOS arm64，`$TMPDIR/opencode/minidump-poc`）

工具：rust-minidump `minidump-stackwalk` 0.27.0、mozilla `dump_syms` 2.3.9（MIT / Apache，官方预编译四平台）。做法：本机 `docext.node` 起 crashpad、`setCrashConsent(false)`，主线程循环 MuPDF `extractPage`，堆上放问题与 `sk-` 标记串，外部 `kill -SEGV`。

- 关掉同意后 dump 照写 `crash-reports/completed/*.dmp`（376 KB），不上传；同目录 `attachments/<id>/__sentry-event` 有 release / user / tags，可原样并入本机生成的事件。
- **原始 dump 里**：堆上的问题与 key 标记 0 次（栈内存只采崩溃附近），但有完整初始环境：`HOME`、`USER`、`PATH`、`OLDPWD`（用户名与工作目录）——即 §8.2 清零的那块，只清了密钥值。
- **发布形态（`strip -x` 后的 docext.node）本机回溯**：`--use-local-debuginfo` 读本机模块的 unwind 信息，崩溃线程 47 帧中 46 帧为 CFI（其余为上下文帧）、无扫栈；docext 帧只有 `fun_<偏移>`，Node 帧带导出名（`v8impl::FunctionCallbackWrapper::Invoke`、`Builtins_JSEntry`…）。不带本机 debuginfo 时靠帧指针也有 45/48 帧，链相同。
- **只发调用栈**：从回溯 JSON 抽出崩溃原因、系统、9 个线程的「模块 + debug ID + 偏移」、引用到的 6 个模块，18 KB（gzip 2 KB，原始 dump gzip 42 KB）；问题、key、用户名、`HOME=`、`PATH=` 全部 0 次。
- **服务端符号化（不需要 dump）**：用未 strip 二进制的 `.sym`（`dump_syms` 直接读 Mach-O：PUBLIC 18,693、CFI 14,045，3.3 MB）把上面的帧还原为 `scale_row_to_temp1 ← fz_scale_pixmap_cached ← fz_transform_pixmap ← … ← ExtractPage ← checked_callback`；用 dSYM 的 `.sym` 另有行号（`pdf_page.cpp:223`、`mupdf_context.h:45`、`napi-inl.h:170`），与 `atos` 一致。符号化脚本 60 行 Python（按 debug ID 找 `.sym`、二分查函数、返回地址减一）。

### 10.3 踩到的坑

- `dump_syms` 要指向 dSYM 里的 DWARF 文件（`Contents/Resources/DWARF/docext.node`），指向 `.dSYM` 目录时模块名成了 `docext.node.dSYM`、与 dump 对不上（内容相同）。
- dSYM 的 `.sym` 只有 2,509 个 FUNC（带行号）、159 个源文件，其中 MuPDF 只有 2 个：`-g` 只作用于 docext 自己的源文件，MuPDF / ORT 等依赖按 Release 无调试信息编入，这些帧只有 PUBLIC 名、无行号。直接读 Mach-O 的 `.sym` 则 FUNC 为 0、PUBLIC 18,693、CFI 14,045。CI 构建同样如此（`setup-deps.mjs` 的 MuPDF `make` 与 NCNN `-DCMAKE_BUILD_TYPE=Release` 都不带 `-g`）。
- **MuPDF 加 `-g` 实测**（`make XCFLAGS=-g`，70 s；docext 重建到临时目录）：`.sym` FUNC 2,509 → 12,891、源文件 159 → 782，三次崩溃的 MuPDF 帧全部带行号（`draw-scale-simple.c:1091 / 1861`、`draw-device.c:1715 / 1927`、`list-device.c:2013`、`util.c:135`），与源码逐行核对一致；第三次崩溃落在 `fz_scale_pixmap_cached` 的 1865 行（输出行缩放）而非 1861 行（输入行缩放），只有行号分得出。代价：`__text` 大小不变（10,583,644 vs 10,583,688 字节，`-g` 不改代码），strip 后的发布二进制大小相同；dSYM 11 → 38 MB、`.sym` 3.3 → 5.2 MB，只在 CI 产物与符号存储里。
- ONNX Runtime：本机旧的 GitHub 发布包带 dSYM（52 MB，FUNC 4,669），但 **`microsoft/onnxruntime` 自 11-17 起 404**（微软在供应链事件调查中把仓库设为私有），发布包下载全挂，CI 一重建依赖就失败。11-29 改为全平台从 NuGet 取、按 sha256 钉住（`2ab510ce`）：NuGet 的 macOS arm64 1.31.0 dylib 去掉代码签名后与 GitHub 包逐字节相同；macOS arm64 与 Linux x64（Docker）跑通，用它编的 docext 在 CPU / CoreML 上版面检测结果相同、冒烟测试通过。NuGet 不带 dSYM / PDB，发布工作流改为上传 ORT 库本身（导出名 65,346 个 + CFI 37,601 条），ORT 帧有函数名、无行号。
- **崩溃面包屑**（`32e8bf3f`）：每次推理 / 渲染前记一条 sentry-native 面包屑（crashpad 落盘，进程死后随报告走）：版面模型 + ORT 后端与版本 + 页尺寸、TATR + Vulkan/CPU + 裁图尺寸、glyph CNN + 批大小、MuPDF 页码 + 缩放；不含路径与内容。实测：CoreML 跑完一页后由测试 addon 真实解引用 0x8，minidump 的面包屑有「MuPDF page 0 at zoom 2」「PP-DocLayoutV3 on CoreML, ORT 1.31.0, page 1190x1684」，无路径。另：加载 CoreML 后外部 `kill -SEGV` 不再产生 dump（进程也不退出），真实段错误照常捕获——外部信号测试在 CoreML 下不可靠。
- 11-29 已改（`f135f163`）：`setup-deps.mjs` 给 MuPDF（`XCFLAGS` 加 `-g`）与 NCNN（`CMAKE_C/CXX_FLAGS=-g`，不改 `-O`）加调试信息，三个工作流的依赖缓存 key 升到 v3；本机按新命令编 MuPDF 得 412 个带 DWARF 的编译单元。Windows 的 MuPDF 工程 Release|x64 本就是 `/Zi`，但编译期 PDB 在临时目录里随源码删除，链接时可能报 LNK4099 而丢行号，见 §11.3。
- MuPDF 自己的帧：本机回溯后第 0 帧名字两次不同（`scale_row_from_temp` / `scale_row_to_temp1`），是两次崩溃在不同的指令上，不是错。

### 10.4 方案（待用户定）

> 12-03：没有采用下面的原方案，改为把 sentry-native 换成 `native` 后端：崩溃时在本机展开调用栈、当时就发、不写 minidump。macOS 上验证通过后已实施（提交 `6d0de3b6`），见 `docs/plans/2026-12-03-native-crash-local-unwind.md`。下面的原方案留作退路。

1. `crashpad` 不变，上传同意固定关；`minidump-stackwalk` 作第三个随包可执行文件（预编译约 11 MB，xz 后 3.2 MB；要更小可用 `minidump-processor` crate 编进 docext 或单独的小工具）。
2. 守护进程下次启动（§3.5 的 DaemonCrash 补报处）：`--json --use-local-debuginfo` 回溯 → 抽成只有栈的事件，合并 `__sentry-event` 与 `daemon.last-exit.json` → 走 Worker；原 dump 删除。用户可在反馈表单里勾选附带原始 dump。
3. CI：`dump_syms` 把 dSYM / PDB / `.debug` 转成 `.sym` 上传到 R2 或服务器；Worker / 服务器按 debug ID 符号化后交给 GlitchTip（或任何后端）。
4. 未验证：Windows x64（`.pdata` unwind 应同样可读）、Linux（`eh_frame`）、Node 自身无符号帧的价值、栈溢出类崩溃。

## 11. 11-29 讨论的后续方向（未实施，待用户定）

### 11.1 收集端：Worker 统一入口 + 自建后端

用户 11-29：「开个便宜的服务器放数据，先统一提交到 Worker 再分发」。

- **官方自建 Sentry 不划算**：最低 4 核 / 16 GB + 16 GB swap / 20 GB（推荐 32 GB），x86 需 AVX2，十几个容器（Kafka / ClickHouse / Snuba…），官方定位低流量与概念验证；无 Seer 与反馈 AI 汇总；FSL 许可（develop.sentry.dev/self-hosted）。机器钱已接近 SaaS Team（$26/月）。
- **兼容 Sentry SDK 的轻量实现**（换 DSN 即可）：GlitchTip（MIT，Postgres + 一个应用，约 300–512 MB；6.0.5 起收 `feedback` 条目，6.0.8 起收 minidump 但 7.0 自称「仍然基础」）、Bugsink（单容器 + SQLite；源码可见非开源；只做错误，无 Logs；minidump 2.6.2 起要手动开、只完整测过 Linux x64）。倾向 GlitchTip。
- **待实测**（本机 Docker，买服务器前）：守护进程错误、页面经隧道、Sentry Logs、User Feedback、source map 能否进 GlitchTip / Bugsink。§10 的本机回溯落地后 minidump 不再发，后端的 minidump 能力不再是选型条件。
- **架构**：DSN 主机写 Worker 域名（`https://<key>@collect.<域名>/<projectId>`），Node SDK / 页面隧道 / 本机回溯后的崩溃事件都经 Worker；Worker 把原始 envelope 存一份 R2（换后端可重放），再经 Cloudflare Tunnel 转给服务器（服务器不开公网端口）；Mixpanel 也可经 Worker 转发（绕过代理规则表拦截 `mixpanel.com`，§2.3）。服务器放香港 / 日本 / 新加坡（大陆要备案、回源差）。Worker 免费额度每天 10 万请求。
- **Sentry SaaS 价格**（11-29，sentry.io/pricing）：Developer 免费（1 人、5k 错误 / 月、1 GB 附件、30 天、仅邮件告警）；Team $26/月（年付；不限人、50k 错误、90 天、Slack 等集成）；Business $80/月。免费版 5k 错误按 §8.2「上游失败也报」会很快用满。

### 11.2 用户反馈

现有：👍/👎 + 标签 + 评论 → `feedback` 表 + R2 反馈文件（完整运行）+ Mixpanel `feedback_submitted`（§9）；「反馈问题」按钮跳 GitHub New Issue（`frontend/src/Features/Backend/Feedback.ts`）。缺的是看与处理的地方。按投入从小到大：

1. Mixpanel 看板：`feedback_submitted` 按模式 / 标签 / 版本拆差评率。
2. 读 R2 反馈文件的 skill（参照 MioSub `user-behavior-report`）：S3 接口拉新反馈 → agent 逐条判原因、核对原文 → 写进 `docs/plans/2026-10-24-dr-fix-tracker.md`。
3. collector Worker 写 `feedback/` 时发 webhook（飞书 / Telegram / 邮件）。不自动在公开仓库建 Issue（反馈带问题原文）。
4. Langfuse 等 LLM 评测平台：等反馈多到读不过来再接，由 Worker 服务端转发。
5. **「反馈问题」按钮换成应用内表单**（Sentry User Feedback 协议）：留言 + 选填邮箱 + 选填截图 + 默认勾选附带诊断文件，经守护进程新端点用 `@sentry/node` `captureFeedback` 发出（不受遥测开关限制，清洗只在守护进程一处，无 4 MB 隧道上限），表单底部保留「在 GitHub 公开提交」；`LastExitNotice` 上挂崩溃反馈，关联那次崩溃事件。注意：`forwardSentryEnvelope` 现只清洗 `type === "event"`，走隧道的 `feedback` 条目会原样发出；截图无法清洗，表单上提示。

### 11.3 下一步（按依赖排序）

- **CI 首跑核对**（v3 缓存 + NuGet 版 ORT + `-g`）：四平台 `setup-deps.mjs` 跑通；Windows DirectML 两个 nupkg 的 sha256 校验通过（未在 Windows 上实跑）；Windows MuPDF 链接有无 LNK4099、docext PDB 里 MuPDF 帧是否有行号；Linux 产物 `.debug` 里是否有 MuPDF / NCNN 的 DWARF。
- **docext 发 0.5.1**：面包屑（`32e8bf3f`）、crashpad、`-g` 依赖都要随新版才到用户手里。
- 用户定 §10.4（本机回溯）是否实施；定了先在 Windows 虚拟机用真实段错误（不是外部信号，见 §10.3）复测 x64 回溯。
- 用户定 §11.1 后端：本机 Docker 实测 GlitchTip / Bugsink 后再买服务器。
- 用户定 §11.2 先做哪几项（建议 1 + 2 + 3，再做 5）。

## 7. 来源

**技术文档**：docs.sentry.io（options、tunneling、Node install / bundler / SEA、data-collected）、github.com/getsentry/sentry-javascript MIGRATION.md、sentry.help/en/articles/13965163、developer.mixpanel.com/reference/track-event、docs.mixpanel.com（geolocation、project-token、pricing）、amplitude.com/docs/apis/analytics/http-v2、posthog.com/docs/privacy/data-collection
**同类做法**：nextjs.org/telemetry（及源码 storage.ts）、prisma.io/docs/cli/v8/telemetry、docs.brew.sh/Analytics、github.com/nuxt/telemetry、turborepo.com/docs/telemetry、code.visualstudio.com/docs/configure/telemetry、storybook.js.org/docs/configure/telemetry、gatsbyjs.com/docs/telemetry、go.dev/doc/telemetry、research.swtch.com/telemetry-opt-in、donottrack.sh
**可达性**：en.greatfire.org（sentry.io、mixpanel、amplitude、posthog 各域名）、ACL4SSR BanAD.list、Loyalsoldier reject.txt、blackmatrix7 Privacy / Advertising 规则表
**代码**：MioSub `electron/main.ts`、`electron/services/analyticsService.ts`、`src/index.tsx`、`docs/analytics-events.md`；`@sentry/node` / `@sentry/core` 11.20.0 源码
**用户领域知识**：「默认 opt-in 用户体验计划，不想遥测自己关，说明白了就行」（03-30）；「sentry 做错误上报，其他系统（比如 mixpanel）做遥测」（04-23）；「先收集，后面真有人提再加 opt-out」（04-23）；「参考 miosub」（11-29）

## 12. 12-09 调整：遥测开关与 Sentry 解耦

- **背景**：用户需要将「关闭遥测」范围收窄为仅停止使用统计数据（Mixpanel 事件、run 文件及仅用于 run 文件的 pipeline span 记录），保留 Sentry 错误与原生崩溃上报以便持续排障。
- **规则**：
  - 设置页「协助改进 CiteMine」开关、`citemine telemetry disable` 与 `CITEMINE_TELEMETRY_DISABLED=1` 均只关闭使用遥测（Mixpanel + run 文件），不再关闭 Sentry（JS 守护进程 SDK、页面 `@sentry/browser` 与隧道、原生 `sentry-crash`、`reportPreviousCrash`、`Runs.ts` 失败上报与 `SystemInfo.ts` Sentry/原生 tag 均保持开启）。
  - Sentry 仅在 `CI` 环境变量为真或未注入 Sentry DSN 的自编译/开发构建中关闭（`CITEMINE_TELEMETRY_DEBUG=1` 下照常仅打印不发送）。
  - 设置页开关文案与环境变量文档同步改为仅描述使用与运行诊断数据，不再提及错误/崩溃报告。
  - **后续架构与隐私收口设计**：上述 §8、§9 中 Mixpanel 高频事件、路径隐私边界与 R2 默认 run 文件的进一步收口重构（已于 12-09 实施并合入 `main`，待真机与线上看板观察）见 [2026-12-09-telemetry-schema-and-privacy-redesign.md](./2026-12-09-telemetry-schema-and-privacy-redesign.md)。
