# CLAUDE.md

本文件在每个会话启动时加载，面向在本仓库写代码的贡献者与协作代理，`AGENTS.md` 是它的软链接。内容只有约束与模块入口：按这些规则提交的改动才便于审阅与合入。

## 项目概况

CiteMine 是面向药学与生物医学研究者的跨源证据检索引擎，本地优先、可自托管，能力分三块：未知文献发现（跨库检索、全文获取、质量筛选）、既有文献的段落级语义检索与证据溯源、学术论文与临床试验及监管数据的交叉验证。产品介绍见 `README.md`，使用文档见 `website/content/docs/`。

技术栈为 TypeScript：后端 Hono、Drizzle、SQLite、LanceDB，前端 React 与 Vite，桌面壳 Electron，运行时 Node.js 24，包管理器 **yarn 1**。许可证 AGPL-3.0-only。

### 设计原则

- 事实性陈述须可溯源至原文段落；领域常识与分析性综合不强制标注引用。
- 论文仅作为存储介质，不做单篇阅读器。
- 向用户提供语言、深度、检索范围与模型的可控性，而非黑盒输出。
- 优先复用用户既有条件（文献订阅、浏览器会话、API 密钥、本地算力），其次才启用系统侧兜底；本地运行存在账号或 IP 封禁风险的功能一律显式开启并提供安全兜底路径。
- 检索基础设施保持模块化，新增数据源不应改动管线。

### 不接受的方向

单篇论文的人工智能精读、论文信息流、学者画像、引用关系可视化。这些不在产品范围内，相关 PR 不会合入；动手之前请先开 issue 讨论。

## 开发环境

| 你要改什么 | 需要什么 |
|---|---|
| TypeScript、前端、提示词、提供方 | Node.js 24 与 yarn 1；原生依赖全部走 npm 预编译包（better-sqlite3、LanceDB、`@citemine/docext-{darwin-arm64,linux-x64,win32-x64}`） |
| `@citemine/docext` 原生 C++ 代码 | 源码在独立仓库 `https://github.com/corvo007/docext`，CiteMine 仅经 npm 预编译包引入（只需 Node.js 与 yarn） |

darwin-x64、linux-arm64 与 win32-arm64 没有预编译包，只能从源码编译。本地模型权重不随仓库分发：应用按 `resources/local-models.json` 在首次使用时下载，开发环境下载到 `data/models/`，`yarn setup` 不需要取模型。

```bash
yarn setup            # 安装前后端依赖
yarn dev              # 同时启动后端（127.0.0.1:3000）与前端（localhost:5173）
```

## 验证

```bash
yarn typecheck        # 后端 tsc --noEmit、schema 与迁移一致性、前端类型检查
yarn lint             # ESLint
yarn build            # 构建前后端，输出 dist/
yarn test:frontend    # 前端单元测试
```

- **不做 TDD，后端不写单元测试**：以端到端实际效果与类型安全（strict TypeScript、Zod、Drizzle）为保障。提 PR 前至少跑通 `yarn typecheck` 与 `yarn lint`。
- 后端改动须 `yarn build` 并重启 `dist/citemine.js` 才生效，前端由 Vite 热更新。
- 改过 `src/DB/Schema.ts` 后执行 `yarn db:sql` 与 `yarn db:push`。

## 架构约束

### 技术栈边界

- Node.js（以 tsx 运行 TypeScript），**不使用 Bun**；包管理器 yarn 1。
- 存储只用 SQLite（better-sqlite3，元数据与 FTS5）与 LanceDB（向量），**不引入 Redis、Postgres、消息队列、Elasticsearch**。
- Embedding、Reranker 与大语言模型一律走 API；本地 PDF 提取用 `@citemine/docext`（独立仓库 `https://github.com/corvo007/docext`，经 npm 预编译包引入）。
- 本地模型（版面、表格、字形、语篇）一律经 docext 内置的 ONNX Runtime 运行，不另引推理运行时。
- LanceDB 版本停在 0.26.2；`table.optimize()` 追加的增量索引不会与主索引合并，需要合并时用 `createIndex({ replace: true })` 重建。

### 数据模型

- **论文全局唯一，Library 是标签**：`works` 一篇一行，`library_works` 多对多，证据对象与向量各存一份（向量不带 libraryId）。
- 没有全局「当前库」概念：读取默认覆盖全库，写入必须显式给出目标库。快速搜索按用户选定范围检索，深度研究检索全库；`origin = deep_research` 的隐藏库不在选库处列出。
- 表结构仅在 `src/DB/Schema.ts` 定义。子表外键须设 `ON DELETE CASCADE`；查询用 `.select({ col })` 做列投影；`WHERE + ORDER BY + JOIN` 的组合建复合索引；批量写入按 `BATCH = Math.floor(900 / 列数)` 分批。
- 设置解析失败时启动直接报错，`CITEMINE_RESET_SETTINGS=1` 重置为默认值。

### 检索管线

问题 → Planner → FTS 与 ANN 并行检索 → RRF 融合 → 正文质量过滤与去重 → Reranker → 证据列表 → 回答流式生成与后台判读并行；在线与混合模式在此之前经 OnlineSearch 获取入库。

- 数据库事务内严禁网络 I/O：先收集完外部结果，再经单一 `db.transaction()` 写入。
- 管线流式衔接，不设人为批处理边界：取到单篇文献即刻入库，不等整批结束。
- 有限名额（证据条数、并发配额）按排名分配，不按到达顺序。
- 取消信号端到端穿透：`withRetry` 须传入 `shouldRetry` 以排除 `AbortError`；`Promise.allSettled` 之后须重新抛出 `AbortError`；并发配额先 `count++` 预约再 `await`，失败时归还。新增异步签名时逐层核查调用方是否传入 `signal`、被调用方是否接收、中间层是否透传。
- 缓存键与聚合键须涵盖全部区分维度，存疑的入参一律纳入。存储聚合代表项时同时保存选择依据，后续比较以所存依据为准。

### 依赖方向

```
@citemine/docext (npm) ← Lib/ ← Providers/ ← Services/ ← Routes/
```

- 严禁反向依赖。原生插件只经 `src/Lib/Native/Docext.ts` 加载，只在 `src/Providers/OCR/`（抽取）与 `src/Providers/Discourse/`（语篇模型的 ONNX 会话）内使用。
- provider 一律经 `src/Lib/ProviderRouting/ProviderRegistry.ts` 注册，禁止 switch/case 分派。例外是大语言模型、Embedding、Reranker 三个 factory，它们按类型穷举，未知类型直接 throw。
- **provider 自包含**：provider 之间不互相 import，共用的外部服务客户端放 `src/Providers/Clients/`，跨类别的能力由注册表传入。provider 的默认值、凭证（`.meta({ secret })`）、必填项（`.meta({ required })`）与显示名（`.meta({ title })`）只写在它的 schema 上（`src/Types/ProviderSettings.ts`），核心代码经 `src/Lib/ProviderRouting/ProviderFields.ts` 读取，不按 provider 名字分支。
- 动态 import 只用于启动入口分流、SEA 下加载 ESM 原生包，以及不在核心路径上的懒加载。
- 代码按领域归属组织，不按首个调用方放置：通用逻辑置于 `src/Lib/`（按领域分子目录，顶层只留各层都用的基础件），领域操作置于对应的 `src/Services/`。纯函数不驻留于 Service 文件，注册表不承载业务逻辑。
- 编排层（QueryExecutor、OnlineSearch 等）不直接访问 `db.*`，经 `src/Services/*/*Repository.ts`；SSE、计时与 abort 经 `src/Lib/Pipeline/PipelineContext.ts` 集中管理；下载、OCR 与向量化管线只在 `src/Services/Ingestion/IngestionPipeline.ts`，不在别处重建。

### 模型配置

- 8 个模型角色各自选型、不互相兜底（规划、回答、判读、压缩，加深度研究的四个；判读与压缩可以不配置）。
- 运行参数一律经 `getSettings()` 读取，运行时代码不直接读 JSON 配置文件。
- **思考与生成参数默认不配置**：用户没有显式设置就不补参数，用服务端默认值。
- `CITEMINE_API_KEY` 是模型服务商的一键配置，不是 HTTP 鉴权 token，不要用于路由鉴权。

### API 设计

- **只用两个动词**：读取用 GET，资源标识放路径（`/:id`、`/:id/stream`）；一切写入与动作用 POST 加 body（`/:id/cancel`、`{ action: "list" }`）。不用 PUT、PATCH、DELETE。
- 前端全权负责编辑：GET 取完整对象，编辑后 POST 完整对象覆盖。
- Zod 验证一切：`zValidator("json", schema)` 搭配 `c.req.valid("json")`，handler 里零 `as`、零手动校验。
- 长任务经 `src/Lib/Pipeline/TaskRegistry.ts` 运行，SSE 只是观察者，断开连接不取消任务；`cancelTask(taskId)` 是唯一的取消方式。
- 新增端点：handler 写在 `src/Routes/`，校验模式置于 `src/Types/`，挂载于 `src/App.ts`，并用 `describeRoute` 补充说明，使其出现在 `/api/doc`（Swagger UI 在 `/api/ui`）。
- 守护进程绑定 `127.0.0.1`；SSE 用 `streamSSE()` 或 `RESPONSE_ALREADY_SENT`。

### 性能目标

保持等重排完成后一次性推送最终证据列表，证据展示不被回答生成阻塞。首条证据 5 秒内返回（p95）为本地低延迟模型目标；使用远程 Embedding 与 Reranker API 时，本地检索首条证据 p95 实测约 12 至 14 秒。本地检索 30 秒内完成，在线检索 60 秒内完成。

### 核心模块入口

以下为非直观的功能入口，其余目录结构可直接查阅源码树。

- 文献搜索源与领域数据库：`src/Providers/Search/`、`src/Providers/Domain/`，统一注册于 `src/Lib/ProviderRouting/ProviderRegistry.ts`；出版商正文抽取在 `src/Providers/FullText/`；跨提供方复用的外部服务客户端在 `src/Providers/Clients/`。
- 快速搜索、追问与深度研究的提示词：`src/Services/Query/`（`LanguageStyleRules.ts`、`PlannerPrompt.ts`、`AnswerPrompt.ts`、`EvidenceRationale.ts`、`FollowUp/`、`DeepResearch/`）。
- 新增设置项：`src/Types/Settings.ts`（提供方配置在 `src/Types/ProviderSettings.ts`）→ `src/Lib/DefaultSettings.ts` → `src/Routes/Settings.ts` → `frontend/src/Pages/Settings/`。
- 前端国际化文案与 SSE 事件：`frontend/src/Lib/I18n/`（中英文键值保持一致）、`frontend/src/Lib/Sse/EventRegistry.ts`。
- 语篇标签：`src/Lib/Discourse/`、`src/Providers/Discourse/`、`src/Services/Discourse/`、`frontend/src/Features/Discourse/`。
- 日志与追踪：`src/Lib/Logger.ts`、`src/Lib/Pipeline/Tracer.ts`（`TRACE=1` 打开阶段耗时）。

## 编码原则

### 类型安全：Zod 是唯一类型来源

- `strict: true`，禁止 `any`、`as any`、`@ts-ignore`；ESLint 将 `@typescript-eslint/no-explicit-any` 设为 error。
- 定义 Zod schema → `export type T = z.infer<typeof schema>` → 函数签名用 `T`。
- 外部数据入口（`JSON.parse`、数据库、文件）用 `schema.parse(data)` 验证一次；对象合并先 spread 再 parse。
- 大语言模型输出：`jsonrepair` → `JSON.parse` → 宽松 schema（全 `.optional()` 加 `.passthrough()`）→ 业务 schema。

**以下模式发现即需修正**：用 `Record<string, unknown>` 代替真实类型、`as unknown as T`、手写 interface 重复 Zod schema、`JSON.parse(...) as T`、手动 null 检查代替 schema 约束、在 Route 文件内重新定义 schema（应引用 `src/Types/`）、用 `as Record<string, unknown>` 绕过窄化、手动拼装对象而不过 Zod parse。

### 错误处理

- 只有两种合法方式：throw（不可恢复）或返回 `Result<T>`（预期失败、provider 降级）。
- 禁止 `catch { return defaultValue }` 与空 `catch {}`；唯一例外是顶层 HTTP handler 返回错误响应。
- 业务降级允许（provider 级联、ANN 退回 FTS 等有明确优先级的备选），每次降级必须 warn 记录原因。
- Fail fast：缺凭证时加载阶段 disable 并 warn；参数非法在入口由 Zod 拒绝；依赖不可用在 preflight 报错。
- 外部 API 一律经 `withRetry` 指数退避，重试耗尽后 throw 或返回 `Result.fail`。

### 文件与结构

- 单文件不超过 600 行，单一职责。
- 无状态逻辑用纯函数，只有需要管理状态或生命周期才用 class。
- 用 path alias（后端 `@/`，前端引用后端的 `src/Lib` 用 `@backend/Lib`），禁止跨目录 `../../`。前端自己的类型在 `frontend/src/Lib/Api/Types.ts`，`@/Types` 留给后端。
- 文件与目录名一律 PascalCase（`src/` 与 `frontend/src/`），按惯例保留 `index.*`、`main.*`、`use` 开头的 hook 与 `*.d.ts`；`scripts/` 与 `desktop/` 保持现名。
- macOS 与 Windows 文件系统大小写不敏感：只改大小写的重命名用两步 `git mv`（先改成临时名）。

### 不过度工程

不写当前不需要的抽象，不为假设的未来预留扩展点，不加 feature flag，不加向后兼容垫片。改动保持最小范围，复用优先于新增。

## 提示词与给模型的材料

- **改动提示词或给模型的材料的 PR，须附同一批问题的前后配对输出，由维护者审。** 只改措辞也适用。
- 提示词中的示例标识符与工具名由代码常量生成或与之同步，改动后全局检索旧名称。
- 组件之间通过结构化通道传递数据，不从自然语言输出中以正则反解析。
- 二值违规（格式、资源上限、空数据、工具权限）由代码强制校验；需要语义判断的维度（文风、证据充分性、领域解读、矛盾综合）由提示词引导并辅以代码兜底。
- 非核心输出字段一律 `optional` 并给 transform，承载数据的 schema 必为 required。流式调用须核查 `finish_reason`。
- 只向模型提供原文与可核对的事实，外部判断须标明出处。
- 提示词与面向用户的文案采用自然克制的书面语域，不使用工程黑话与 `—`；通用语言规则集中在 `src/Services/Query/LanguageStyleRules.ts`。代码注释不受此限。

## 工作方式

- **根治问题，不作表层掩盖**：先说明根因再提方案；不靠截断数量、静默吞错或硬编码特例掩盖缺陷。
- **修改一处，全局检索**：完成重命名、提取或删除后立即全局检索旧名称、旧值与旧格式，以检索结果而非推测为据。
- **重构须完整迁移**：先列出全部受影响路径并逐项核对，全部迁移完成后才删除旧代码；做不到就不要启动。
- **复用既有能力**：通过为既有函数扩展配置项满足新需求，不另起并行实现。
- **编辑纪律**：编辑任何文件前先完整读取；单次修改控制在 50 行以内；不改请求范围之外的代码；编辑后立即清理未使用的 import、变量与死代码，不留注释墓碑（`// removed`、`// deprecated`）。
- 发现缺口而 10 分钟内能修的立刻修，否则开 issue；代码里的 TODO 必须有对应的 issue 编号。

## Git 纪律

1. 一批修改通过类型检查与 lint 后立即提交，不积攒多批未提交改动。
2. 原子提交，每个 commit 只包含一个逻辑主题；提交信息用英文。
3. 对比历史版本用 `git diff` 或 `git show <ref>:<path>`，不操作工作区。
4. 用 `git switch` 切分支、`git restore` 恢复文件。大小写不敏感的文件系统上，对旧路径的写操作会落到新文件上。
5. git 命令出错后不要连锁操作，先用 `git status`、`git log` 等只读命令确认状态。
6. **不提交 `.gitignore` 中的文件，包括 `git add -f`**：被 ignore 说明不该提交，应检查路径或修改 `.gitignore`。

## 目录专属规范

读取对应目录的文件时自动加载：`desktop/`（Electron 壳）、`website/`（宣传页与用户文档站）、`src/Services/Query/`（代理循环与前缀缓存）、`src/Providers/`（提供方扩展）、`src/Providers/Domain/`（领域数据库）、`scripts/`（构建脚本）。
