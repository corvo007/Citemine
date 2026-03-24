# CLAUDE.md

项目编码原则和约定。所有 agent 和开发者必须遵守。

## 项目概况

学术多模态证据搜索引擎。TypeScript 重写阶段（Hono + Drizzle + SQLite + LanceDB）。
运行时：Node.js（tsx）+ Electron（桌面分发），业务代码共享。包管理器：**yarn**。

- 设计文档：`docs/plans/2026-03-12-initial-design-document.md`
- TS 重写计划：`docs/plans/2026-03-12-typescript-lightweight-rewrite.md`
- **实施总计划：`docs/plans/2026-03-13-implementation-plan.md`**（Phase 文件索引、文件清单、依赖关系）
- 原始设计：`functional-kindling-rabin.md`
- 架构决策：`docs/plans/` 目录下的日期文件

## 当前进展

**阶段：Phase 8 Deep Research 框架完成，待端到端测试**

已完成：
- Phase 1：项目骨架 + DB + Settings API + LanceDB 验证
- Phase 2：Ingestion 管线（OCR → 投影 → SQLite 写入 → Embedding → LanceDB）
- Phase 3：Local 检索管线（Query Planning → FTS5 + ANN → RRF 融合 → Reranker）
- Phase 4：Query 编排 + SSE 流式推送（完整查询生命周期：plan → retrieve → rerank → evidence → answer）
- Phase 5：Online 搜索（Semantic Scholar + CrossRef + OpenAlex + Unpaywall → PDF 下载 → 自动 ingestion）
- Phase 6：Answer 生成（三 Provider 原生 SDK：OpenAI/Anthropic/Gemini 流式回答 + evidence 引用）
- Content-addressed storage：SHA-256 dedup、OCR 缓存、跨库复用（`ContentStore.ts`）
- 流水线优化：
  - 动态并发（stall 检测 + worker 自动增发，3→6 动态扩容）
  - 异步重叠管线（planning || earlyRetrieval）、批量 embedding、并发 PDF 下载
  - Metadata fallback：top-5 失败论文的摘要作为 ephemeral evidence 注入（不入库，标注 `[Abstract only]`）
  - 跨存储一致性检查（SQLite reset 后自动清理 LanceDB 孤儿表）
  - Reranker 空内容防护
- 错误处理加固：`withRetry` 指数退避、ANN 降级、FTS 空短语修复
- 代码组织：services/ 和 providers/ 按功能分子目录（ingestion/query/online、search/download/ocr）
- 代码格式化：Prettier + lint-staged pre-commit hook
- 结构重构：
  - ProviderRegistry 统一 provider 注册（消除 19 处动态 import + 所有 switch/case dispatch）
  - PipelineContext 抽取编排横切关注点（SSE/timing/abort）
  - OnlineSearch 管线迁移到 IngestionPipeline（消除 ~150 行重复代码）
  - QueryRepository + IngestionRepository 封装 DB 操作（编排层不再直接 db.*）
- Phase 8 Deep Research 框架：
  - 多 Agent 编排（Coordinator → Research Agents ∥ → Evaluator → Writer）
  - 三 Provider native tool calling（`LLMTools.ts`：OpenAI/Anthropic/Gemini）
  - 通用 AgentLoop（4 角色共用，tool 错误反馈给 LLM 自主重试）
  - 9 个研究工具（search/retrieve/cite/similar/details/overview/add/remove/report）
  - DeepResearch LLM 组（coordinator/researcher/evaluator/writer 独立配置模型）
  - 流式 Writer 输出（tool-calling 检索 → streamChatWithHistory 流式报告）
  - Library-per-research（每个研究会话独立 library）
  - DeepResearchRepository 封装 DB 操作
  - 核心共用模块提取（searchAndIngestPapers、copyPaperToLibrary、S2 引用链 API）

下一步：Phase 8 端到端测试 + Prompt 迭代优化

## 计划状态追踪

> 定期更新：已完成的删除，取消的标注原因，进行中的标注当前步骤。

### 进行中

| 计划 | 文档 | 状态 |
|------|------|------|
| Phase 8 Deep Research | `docs/plans/2026-03-16-phase-8-design-document.md` + `2026-03-16-phase-8-deep-research.md` | 框架完成，待端到端测试 |
| Embedding/Reranker 多 Provider | `docs/superpowers/specs/2026-03-18-embedding-reranker-provider-design.md` | 设计完成，待写实施计划 |

### 搁置

| 计划 | 文档 | 原因 |
|------|------|------|
| Phase 7 OHR-Bench 评测 | `docs/plans/phase-7-ohr-bench.md` | 召回效果已满足当前需求，后续需要量化改进时再启动 |
| Electron 打包 | `docs/plans/2026-03-14-electron-architecture.md` | 功能开发优先，桌面分发延后 |
| API 文档 | `docs/plans/2026-03-14-api-documentation.md` | 前端开发前再写 |

### 已完成（仅保留参考文档路径）

- Phase 1-6：`docs/plans/phase-{1..6}-*.md`
- Pipeline 重构：`docs/plans/2026-03-14-pipeline-refactor.md`
- 结构重构：`docs/plans/2026-03-17-structural-refactor.md`
- FullText 提取：`docs/plans/2026-03-17-fulltext-extraction-integration.md`
- Zotero 导入：`docs/plans/2026-03-14-zotero-integration.md`
- Multi-library：`docs/plans/2026-03-14-multi-library.md`
- 代码审计：`docs/plans/2026-03-14-code-audit-report.md`
- Content-addressed storage：`docs/plans/2026-03-16-content-addressed-storage.md`
- 管线层级重构：`docs/plans/2026-03-19-pipeline-restructure.md`
- Library 层整理：`docs/plans/2026-03-20-library-layer-consolidation.md`

## 编码原则

### 零 Any，严格类型

- `tsconfig.json` 必须 `strict: true`
- 禁止 `any`，禁止 `as any`，禁止 `@ts-ignore`
- 所有数据结构用 Zod schema 定义，类型通过 `z.infer<typeof schema>` 推导；禁止手写平行 `interface`
- 运行时校验用 Zod，数据库类型用 Drizzle 推导
- ESLint 使用最严格规则集，必须包含 `@typescript-eslint/no-explicit-any: error`

### Zod 是唯一类型来源

以下模式**一律禁止**，发现必须修正：

1. **禁止 `Record<string, unknown>` 代替真实类型**：函数返回值和局部变量必须用 Zod infer 类型（`z.infer<typeof schema>`），不准用 `Record<string, unknown>` 糊弄
2. **禁止 `as unknown as T` 双重转换**：外部数据（`JSON.parse`、文件读取、DB 查询）必须经 Zod `.parse()` 验证，不准 `as` 强转
3. **禁止手写 interface 重复 Zod schema**：类型只从 `z.infer<typeof xxxSchema>` 推导，不准手写平行 interface
4. **禁止 `JSON.parse(...) as T` 无验证**：从 DB / 文件读出的 JSON 必须经 Zod parse，不准裸 `as` 断言
5. **禁止手动 null 检查代替 schema 约束**：如果 `if (x == null) throw` 可以通过让上游 schema 要求该字段来消除，就消除它
6. **禁止 Route 里重复定义 schema**：Route 只引用 `Types/` 目录导出的 schema（`Settings.ts`、`Query.ts`、`Retrieval.ts`），不准在 route 文件里重新 `z.object({...})` 同样的字段
7. **禁止 `as Record<string, unknown>` 绕过类型窄化**：`"apiKey" in p` 之后 TS 已经窄化了类型，不需要再 `as` 转换
8. **禁止手动对象拼装不过 Zod**：`{ ...conn, model: m.model, ... }` 这种合并必须最终过 `schema.parse()` 验证

正确做法：
- 定义 Zod schema → `export type T = z.infer<typeof schema>` → 函数签名用 `T`
- 外部数据入口：`schema.parse(data)` 一次验证，后续代码全程类型安全
- 对象合并/转换：先 spread，再 `schema.parse()` 验证结果
- Route 验证：`zValidator("json", importedSchema)` + `c.req.valid("json")`，handler 里零 `as`

LLM JSON 输出的处理原则：
- LLM 输出不可信，必须走 `jsonrepair` → `JSON.parse` → Zod 两阶段验证
- 第一阶段：**lenient schema**（所有字段 `.optional()` + `.passthrough()`），安全提取 LLM 实际返回的内容
- 第二阶段：用业务 schema（如 `queryFiltersSchema.safeParse()`）验证具体字段，缺失则用业务默认值
- 禁止 `as Record<string, unknown>` 手动拆解 LLM 输出

### 错误传递必须显式，禁止静默丢弃

两种合法的错误传递方式：
1. **throw**：适用于不可恢复的致命错误（配置缺失、DB 写入失败、OCR 服务不可用）
2. **Result\<T\>**：适用于预期失败场景（provider 级联、step 间降级），`{ ok: false, error }` 是显式传递，不是静默吞错

禁止的模式（不变）：
- `catch { return defaultValue }` — 掩盖错误
- 空 `catch {}` — 静默丢弃
- `catch { /* ignore */ }` — 同上
- 唯一例外：顶层 HTTP handler 可以 catch 并返回 error response

### 业务降级与静默兜底

区分两类 fallback：

**业务降级（允许）：**
- Provider 级联：Unpaywall → SciHub → WileyTDM，fetch → browser
- Step 间降级：fulltext 提取 → cross-library 复用 → PDF 下载 → metadata fallback
- 检索降级：ANN 失败 → FTS-only
- 要求：每次降级必须日志可见（`console.warn` 记录原因），使用 `Result<T>` + `runWithFallback` 统一处理

**静默兜底（禁止）：**
- `catch { return defaultValue }` 掩盖 bug
- `?? defaultValue` 兜底本应存在的数据
- 不写"以防万一"的备选路径

**关键区分**：降级是设计好的备选路径（有明确的策略优先级），兜底是掩盖错误的逃生舱

**重试（允许）**：外部 API 调用应使用指数退避重试（`withRetry`），重试耗尽后必须抛出错误或返回 `Result.fail`

**Fail fast 原则**：能在早期阶段发现的问题，绝不拖到运行时才暴露。配置缺凭证 → 加载时 disable + warn；参数非法 → 入口处 Zod 校验拒绝；依赖服务不可用 → preflight 阶段报错

### 单一职责，文件不超过 600 行

- 一个文件做一件事
- 单文件超过 600 行必须拆分
- 无状态逻辑用纯函数 + 模块导出
- 只有需要管理状态/生命周期的才用 class

### 单进程优先，最小基础设施

- 运行时：Node.js（开发用 tsx，桌面分发用 Electron），**不使用 Bun**
- 包管理器：**yarn**（不使用 npm/pnpm）
- 应用层：SQLite（元数据 + FTS5）+ LanceDB（向量搜索），单进程，零外部数据库
- SQLite 驱动：better-sqlite3（Node.js + Electron 通用）
- ML 推理通过 API 调用：vLLM (embedding + reranker)、OCR 服务、LLM API
- TS 应用本身不运行任何模型
- 不引入 Redis、Postgres、消息队列等额外基础设施

### 依赖方向与 Provider 注册

- **依赖方向**：`Lib/ ← Providers/ ← Services/ ← Routes/`，严禁反向（Lib 不 import Services，Providers 不 import Services）
- **Provider 注册**：所有 provider（search/download/ocr/fulltext/pdfsource）通过 `Lib/ProviderRegistry.ts` 统一注册和查找。新增 provider 只需：(1) 在 `Providers/` 下创建文件，(2) 在 `ProviderRegistry.registerAllProviders()` 中加 3 行注册代码
- **禁止 switch/case dispatch**：不在编排层用 switch/case + 动态 import 分发 provider，一律走 registry lookup
- **禁止动态 import**：除 `Lib/Browser.ts` 内部的 `patchright`（50MB 重依赖懒加载）外，所有 import 必须是顶层静态 import
- **Provider 逻辑不入侵编排层**：API 调用、协议适配等 provider 逻辑必须在 `Providers/` 目录下的独立文件中，dispatch 文件只做路由

### 编排层职责边界

- **编排层只编排**：`QueryExecutor`、`OnlineSearch` 等编排函数不直接操作 DB（`db.update/insert/select`），通过 `Services/*/Repository.ts` 的 repository 函数操作
- **横切关注点集中**：SSE 写入、timing、abort 检查通过 `Lib/PipelineContext.ts` 统一管理，不在编排函数中内联
- **管线不重复**：download+OCR+embed 管线统一在 `IngestionPipeline.ts`，OnlineSearch 通过 `runIngestionPipeline()` 调用，不自建管线

### 不过度工程

- 不写当前不需要的抽象
- 不为假设的未来需求预留扩展点
- 三行重复代码优于一个过早抽象
- 不加 feature flag、不加 backward-compat shim
- 改动必须 surgical：小功能不做大重构，只改必要的部分
- 复用优先：先找现有组件/逻辑，组合 > 新建
- 不造轮子：成熟三方库能解决的不自己写

### 架构演进教训（2026-03-19 管线重构复盘）

> 详见 `docs/plans/2026-03-19-pipeline-restructure.md`

**教训 1：抽象必须贯彻，否则比没有更糟**
- `BaseStep` 设计了 semaphore/abort/timing/progress/fallback 五个横切关注点，但只有 PDF→OCR 路径接入了它
- fulltext 路径绕过 BaseStep 直接调底层函数，download 路径在 OnlineSearch 里手写并发控制
- 结果：同样的横切关注点在三个地方各写一遍，行为不一致，fulltext 路径无 semaphore（50 篇并发打 HTML 无限流）
- **规则：引入抽象后，所有同类路径必须接入。如果某条路径"暂时不需要"，要么现在就接入（成本低），要么不引入这个抽象**

**教训 2：流式改造必须完整迁移**
- `searchAcademicDatabases` 是串行版的一体化搜索函数（search + dedup + S2 enrich + journal quality + filter）
- 改成流式 `streamSearchProviders` 后，enrichment 和 filter 步骤没有同步迁移，`searchAcademicDatabases` 变成死代码
- 结果：`onlineSearch` 缺 S2 batch enrichment + journal quality，用户过滤条件完全失效，去重质量下降
- **规则：重构旧函数时，逐条核对旧函数的每个步骤是否在新流程中有对应。删除旧函数前，确认所有功能已迁移**

**教训 3：编排层不能跨层访问底层**
- `OnlineSearch.ts` 直接 `db.select(works)` 做 cross-library 复用检查，直接调 `IngestionRepository`、`ContentStore`、`Ingestion` 的内部函数
- 结果：OnlineSearch 540 行，5 个跨层 import，改任何一层都可能破坏它
- **规则：编排层只调同层或下一层的公开接口。需要底层数据时，通过 Repository 函数获取，不直接 `db.*`**

**教训 4：两阶段批处理是性能陷阱**
- 获取阶段（fulltext/download）全部完成后才开始入库阶段（OCR/embed）
- Paper A 在 t=2s 拿到 fulltext，要等 Paper Z 在 t=30s 下载完才能开始入库
- **规则：多阶段管线应该流式连接（获取一篇就立刻入库），不要在阶段之间设置批处理边界**

**教训 5：注册表只做注册，不做业务**
- `ProviderRegistry.ts` 混入了 4 个 normalize 函数 + 工具函数，每加一个 search provider 都要改注册表
- **规则：注册表只负责 name → factory 映射。数据转换（normalize）、工具函数（extractDomain）属于各自的 Provider 文件**

### 架构演进教训（2026-03-20 Library 层整理复盘）

> 详见 `docs/plans/2026-03-20-library-layer-consolidation.md`

**教训 6：代码应该住在它的抽象所属的位置，而不是第一个调用者所在的位置**
- `DeepResearchRepository.ts` 包含 8 个函数，全部是通用库操作（getPaperMetadata、listLibraryPapers 等），与 Deep Research 无关
- 原因：DR 是第一个需要这些操作的功能，"就近创建"导致通用逻辑被锁在专用路径下
- 结果：前端、CLI、评测框架都需要这些操作，但必须 import `Services/Query/DeepResearch/` 路径
- **规则：新建函数前先问「这个操作属于哪个领域？」，而不是「谁先用到它？」。通用库操作属于 `Services/Library/`，不属于第一个消费者**

**教训 7：逐字搬迁会保留旧 bug**
- `DeepResearchRepository.ts` 中的 `getCachedReferences` 使用 `JSON.parse(r.citedAuthors) as string[]`（违反 Zod anti-pattern #4）
- 搬迁到 `PaperRepository.ts` 时原样复制，代码审查才发现
- **规则：搬迁代码时不要复制粘贴，逐函数过一遍项目编码规则（Zod 验证、错误处理、类型安全）。搬迁是修正旧债的最佳时机**

**教训 8：纯工具函数不应住在 Service 文件中**
- `dedup()`（无状态纯函数）和 `sleep()` 定义在 `OnlineSearch.ts`（一个 Service 编排文件）中
- 把 `searchAndIngestPapers` 搬到 `Library/Operations.ts` 时，需要 `import { dedup } from "@/Services/Online/OnlineSearch"` — 产生侧向跨服务依赖
- **规则：纯函数（无 I/O、无状态）属于 `Lib/` 或同领域的 Dispatch 文件，不要混在编排层 Service 中。否则搬迁消费者时会拖出不必要的依赖链**

**教训 9：提取共享常量时必须全局搜索所有副本**
- 创建 `Lib/PipelineConstants.ts` 提取了 `EMBED_FLUSH_SIZE` 等常量，`OnlineSearch.ts` 和 `Operations.ts` 都改用共享版
- 但 `IngestionPipeline.ts` 里还有一份独立的 `const EMBED_FLUSH_SIZE = 64`，没被发现
- **规则：提取常量后，立刻 `grep -r "常量名"` 搜索全项目，确保所有副本都已替换。遗漏的副本日后改值时会产生无声分歧**

### 编辑纪律

- 编辑任何文件前必须先完整读取，不凭记忆改代码
- 单次修改控制在 50 行以内，超过就拆成多步
- 不随意改动或删除请求范围之外的代码
- 编辑后立即清理：删除未使用的 import、变量、死代码
- 不留注释墓碑（`// removed`、`// deprecated`），删就删干净

### Git 安全纪律

**Why：** 本项目在 Windows（大小写不敏感文件系统）上进行文件名大小写 rename（`src/db/` → `src/DB/`），git 同时跟踪新旧两个路径但磁盘上是同一个文件。`git stash`/`git checkout -- <旧路径>` 会把旧版本内容写入当前文件，覆盖未提交的工作，且无法通过 reflog 恢复（只有 stash 对象可能残留在 git 对象库里）。

**How：**
1. **做完一批修改并通过 tsc/lint 验证后，立即提交**——不要攒多批未提交的改动，commit 是唯一可靠的恢复点
2. **禁止在有未提交更改时执行 `git stash`**——Windows 大小写 rename 场景下 stash/pop 会污染 git index，导致新旧路径冲突
3. **对比历史版本用 `git diff` 或 `git show <ref>:<path>` 输出到临时目录**——绝对不要操作原始仓库的工作区，只读取 git 对象
4. **禁止 `git checkout`，使用语义明确的新命令**——`git checkout` 同时承担切换分支和恢复文件两个职责，容易误操作。用 `git switch` 切换分支，`git restore` 恢复文件（2019 年 git 2.23 引入）
5. **禁止对旧路径执行任何写操作**（如 `git restore -s HEAD -- src/db/`）——在大小写不敏感 FS 上旧路径和新路径是同一个物理文件，恢复旧路径 = 覆盖新文件内容
6. **破坏性命令黑名单**——`git reset --hard`、`git clean -f`、`git rm --cached`（对大小写冲突路径）同样会导致不可逆损失，一律禁止
7. **git 命令出错后禁止连锁操作**——一个 git 命令造成异常状态后，不要连续跑更多写操作试图修复（越修越坏）。立即停下来，用只读命令（`git status`、`git diff`、`git log`）分析状态，告知用户后再决定下一步
8. **恢复优先级**——如果已经出事，用 `git reflog` / `git fsck --unreachable` 查找丢失的 commit/stash 对象，用 `git show <hash>:<path>` 只读提取文件内容到临时目录，不要用写操作"修复"
9. **原子提交，按主题分组**——每个 commit 只包含一个逻辑主题（如"修复 config 注入"、"重构管线流程"、"改进 prompt"）。禁止把不相关的改动塞进同一个 commit。如果一次改动涉及多个主题，拆成多个 commit 分别提交

### 导入与路径

- 必须使用 path alias（`@/`），禁止跨目录的 `../../` 相对路径
- 组件专属的 utils 和当前组件放在一起（co-location）

### 验证策略：Benchmark + 端到端，不写单测

- **不做 TDD，不写单元测试**
- 质量验证以 OHR-Bench 基准测试和端到端实际效果为准
- 先让功能跑通，看实际效果和性能数据，再针对性优化
- Python 版的教训：单测配合 `Any` + `SimpleNamespace` mock，测了一堆假对象，代码照样烂
- 类型安全（strict TS + Zod + Drizzle）替代单测承担正确性保障的大部分职责
- 如果某个纯算法函数确实复杂且容易出错，可以写测试，但不是默认要求

## 架构约束

### 检索管线

```
用户问题 → 多查询扩展 → FTS + ANN 双路召回 → RRF 融合 → Reranker 精排 → Evidence → 流式回答
```

### 外部服务（全部通过 API）

| 服务 | 端口 | 用途 |
|------|------|------|
| vLLM Embedding (Qwen3-VL-Embedding-2B) | 8080 | 向量化 |
| vLLM Reranker (Qwen3-Reranker-0.6B) | 8081 | 精排 |
| OCR 服务 | — | PDF 解析 |
| LLM API (Gemini/OpenAI/Claude) | — | 回答生成、查询扩展 |

### 性能 SLO

- 首条证据：< 5s (p95)
- Local 完成：≤ 30s (p95)
- Online 完成：≤ 60s (p95)
- 证据展示不被回答生成阻塞

### Electron 构建与运行时约束

- SSE 流式：`@hono/node-server` 有 buffering 问题，必须使用 `streamSSE()` 或 `RESPONSE_ALREADY_SENT` + 手动写 `ServerResponse`
- `@hono/node-server >= 1.19.10`（CVE-2026-29087 修复）
- `better-sqlite3` 在 Electron 中需要 `@electron/rebuild`；LanceDB 不需要（预编译 N-API）
- `.node` 原生文件必须 `asarUnpack`，不能打包进 ASAR
- Renderer: `contextIsolation: true` + `sandbox: true`，禁止 `nodeIntegration`
- HTTP 绑定 `127.0.0.1`，禁止 `0.0.0.0`；使用 `app.requestSingleInstanceLock()` 防多实例

## LLM 多 Provider 适配

统一 OpenAI / Anthropic / Gemini 三家 chat completion API。用现有 TS 库或自己写薄适配层，不引入重量级框架。

LLM 配置采用 **connection + model 注册表**：
- `llmConnections`：连接 ID → `{ provider, baseUrl, apiKey }`
- `llmModels`：模型 ID → `{ connectionId, model, maxTokens, temperature }`
- 预设只引用模型 ID，切换预设不丢失连接配置

## 设置架构

三层配置 + DB 运行时：

| 层 | 文件 | 内容 | 何时读取 |
|---|------|------|---------|
| 通用设置 | `presets/defaults.json` | retrieval 权重、journalQuality、OCR 模式 | 仅初始化 |
| Provider 设置 | `presets/providers.json` | 连接 + 模型参数（URL/key/model/maxTokens） | 仅初始化 |
| 预设 | `presets/balanced.json` 等 | 质量调优（topN/maxResults）+ 角色→模型 ID 映射 | 仅初始化（种入 DB） |

初始化后 DB 是唯一数据源，运行时不读写文件。

### API 设计原则

- **不用 REST 语义**：不用 URL params / PUT / PATCH / DELETE，POST + body 处理一切
- **前端全权负责编辑**：GET 拿完整对象 → 用户编辑 → POST 完整对象覆盖，后端只做 validate + store
- **Zod 验证一切**：Route 用 `zValidator("json", schema)` 中间件，handler 里零 `as`、零手动校验

```
GET  /api/settings              完整配置（只读）
GET  /api/settings/providers    provider + model 配置
POST /api/settings/providers    保存 provider（body = 完整对象）
GET  /api/settings/globals      通用设置
POST /api/settings/globals      保存通用设置（body = 完整对象）
POST /api/settings/presets      预设 CRUD（body = { action, name?, data? }）
```

## 文档纪律

- 架构决策写入 `docs/plans/`，不留在聊天记录里
- 每个决策文档包含 why + how + 当前状态 + 下一步
- 用户的中途修正也要持久化到文件

## 产品定位与竞品分析

**目标：做 Undermind 的开源竞品，后续商业化。**

### 竞品对比矩阵

| 产品 | 文献真实性/相关度 | 文献质量 | 文献数量 | 回答速度 | 回答详细度 | 使用额度 |
|------|------------------|---------|---------|---------|-----------|---------|
| **Undermind** | 真实 | 高 | 高（含付费阅读文献） | 几十至100+ | 5-8分钟 | 非常详细 | 免费 5次/月 |
| ChatGPT Deep Research | 偶尔编造 | 较高 | 较高 | 几十至100+ | 10-20分钟 | 较详细 | 免费0 / Plus 10次/月 / Pro 120次/月 |
| Gemini 2.0 Deep Research | 真实 | 较高 | 一般 | 几十至100+ | 5分钟 | 较详细 | 免费 几次/月 |
| Grok 3 Deep Search | 偶尔编造 | 较高 | 较高 | ≤10 | 2分钟内 | 一般 | 免费 5次/天 |
| Perplexity Deep Search | 真实 | 较高 | 一般 | 几十 | 3分钟 | 一般 | 免费 5次/天 |
| DeepSeek-R1 | 偶尔编造 | 较高 | 一般 | ≤10 | 不稳定 | 一般 | 免费无限量 |
| ScienceDirect AI | 真实 | 一般 | 高（含付费阅读文献） | ≤5 | 0.5分钟内 | 一般 | 免费无限量 |
| Elicit | 真实 | 较高 | 较高 | 免费4/付费8 | 5-8分钟 | 一般 | 免费无限量 |
| Consensus | 真实 | 较高 | 较高 | 几十至100+ | 0.5分钟内 | 一般 | 免费无限量 |
| 秘塔AI | 真实 | 较高 | 一般 | 几十至100+ | 3分钟 | 较详细 | 免费无限量 |
| Storm AI | 真实 | 较高 | 一般 | ≤15 | 3分钟 | 较详细 | 免费无限量 |

### 重点调研对象

调研时关注：UI/UX 设计、交互流程、结果展示方式、引用溯源体验、进度反馈机制。

1. **Undermind**（头号竞品）— 文献真实性+质量+详细度三项最强，付费阅读文献是壁垒
2. **Elicit** — 学术专用工具，文献管理+筛选+提取流程成熟
3. **Consensus** — 学术搜索引擎，文献量大、速度快，轻量交互
4. **秘塔AI** — 中文学术搜索标杆，报告详细度高
5. **ChatGPT Deep Research** — 报告最详细但速度最慢，通用型 deep research 标杆
6. **Gemini 2.0 Deep Research** — 速度/质量平衡好，免费额度少

### CiteMine 差异化方向

- **开源 + 本地部署**：数据不出本机，学术机构/企业可私有化部署
- **全文检索**：不只搜摘要，OCR+HTML 全文提取后做段落级证据定位
- **多源聚合**：Semantic Scholar + CrossRef + OpenAlex + Unpaywall + 出版商 API/HTML
- **可定制 LLM**：用户自选模型（本地 vLLM / 云端 API），不锁定单一 provider
- **Deep Research 报告**：多 Agent 协作生成结构化研究报告，引用可溯源到原文段落

### 本地 PDF 版面解析参考

- **PDFMathTranslate-next**：`PDFMathTranslate-next/`（本仓库同级目录）
  - 可选的本地 PDF 版面解析 + OCR / 内容提取方案，待评估是否替代或补充当前 vLLM OCR 管线

## 不做的事

- 不做通用 RAG 平台
- 不做多用户 SaaS
- 不做论文写作助手
- 不追求千万级规模
- **不参考 Python 旧实现**：架构、数据模型、管线设计已在 `docs/plans/` 中完整定义，以这些文档为唯一权威来源。Python 代码存在 God Class、Any 泛滥、SimpleNamespace 嵌套等严重问题，参考它只会把坏模式带入新代码
