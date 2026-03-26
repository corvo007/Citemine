# CLAUDE.md

项目编码原则和约定。所有 agent 和开发者必须遵守。

## 项目概况

**CiteMine** — 学术多模态证据搜索引擎。TypeScript 重写阶段（Hono + Drizzle + SQLite + LanceDB）。
运行时：Node.js（tsx）+ Electron（桌面分发），业务代码共享。包管理器：**yarn**。

核心文档：
- 实施总计划：`docs/plans/2026-03-13-implementation-plan.md`（Phase 索引、文件清单）
- 初始设计：`docs/plans/2026-03-12-initial-design-document.md`
- 调研报告：`docs/research/INDEX.md`

## 当前进展

**阶段：Phase 8 Deep Research 框架完成，待端到端测试**

下一步：Phase 8 端到端测试 → Prompt 迭代优化 → DR 工具粒度细分（见计划状态追踪）

## 产品定位

**目标：做 Undermind 的开源竞品，后续商业化。走 Undermind 路线——专注 Deep Research 做深，不横向铺功能。**

**商业模式：Open Core + 托管 ML API**（OCR / Embedding / Reranker 云端服务），用户可自建 vLLM 也可买 API 额度。类比 GitLab / Supabase。

**两条产品线：**
- **桌面端**（主力）：Electron App，数据 100% 本地，ML 推理连 citemine.cloud API 或自建 vLLM
- **云托管版**（扩展）：浏览器访问，团队协作，同一套代码按需迁移 DB 驱动

**差异化：**
- 开源 + 本地部署（数据不出本机，学术机构/企业私有化部署）
- 全文段落级检索（OCR + HTML 提取，不只搜摘要）
- 多源聚合（Semantic Scholar + CrossRef + OpenAlex + Unpaywall + 出版商 API）
- 可定制 LLM（OpenAI / Anthropic / Gemini / 本地 vLLM，不锁定单一 provider）
- Deep Research 报告引用可溯源到原文段落

**用户画像：**
- **轻量用户**：OpenClaw Skill 导流，聊天里搜文献 → 体验后转化
- **桌面用户**（主力）：日常科研工具，完整 Web UI + Deep Research + Library 管理
- **团队用户**（未来）：云托管版，协作 Library + 分享报告
- **自建用户**：隐私敏感机构，完全本地部署

竞品分析详见 `docs/research/INDEX.md`。完整商业模式见 `docs/plans/2026-03-21-product-roadmap.md`。

**本地 PDF 版面解析参考**：`PDFMathTranslate-next/`（本仓库同级目录）— 可选的本地 PDF 版面解析 + OCR 方案，待评估是否替代或补充当前 vLLM OCR 管线。

## 短期聚焦（2026-03-24 确认）

**只打两个点：Deep Research + 快速搜索。**

**不做的事：**
- 功能层面：AI 单篇阅读、论文 Feed、学者画像、引用可视化（核心打出口碑再考虑）
- 产品层面：通用 RAG 平台、多用户 SaaS（近期）、论文写作助手、千万级规模
- 工程层面：不参考 Python 旧实现（God Class / Any 泛滥 / SimpleNamespace 嵌套），以 `docs/plans/` 文档为唯一权威来源

## 计划状态追踪

> 定期更新：已完成的删除，取消的标注原因，进行中的标注当前步骤。

### 进行中

| 计划 | 文档 | 状态 |
|------|------|------|
| Phase 8 Deep Research | `docs/plans/2026-03-16-phase-8-design-document.md` + `2026-03-16-phase-8-deep-research.md` | agent 优化已实施（prompt/压缩/重复检测/管线统一），**待 E2E 测试验证** |
| DR Context Management | `docs/research/2026-03-25-agent-context-management.md` | Phase 1 tool-aware 结构化压缩已实施（`Lib/ContextCompression.ts`），Phase 2-4 待实施 |
| Settings 重构 | `docs/plans/2026-03-26-settings-redesign.md` | Provider 合并 + per-page API 已实施，前端设置页面待开发 |
| Query Routing + Library Analysis | `docs/plans/2026-03-24-query-routing-and-library-analysis.md` | 设计讨论，待实施（前置：DR E2E 测试通过） |
| 前端技术选型 | `docs/plans/2026-03-18-frontend-preliminary.md` | 选型完成，设置页面 Cherry Studio 风格设计已确认，待开发 |

### 搁置

| 计划 | 文档 | 原因 |
|------|------|------|
| Phase 7 OHR-Bench 评测 | `docs/plans/phase-7-ohr-bench.md` | 召回效果已满足当前需求，后续需要量化改进时再启动 |
| Electron 打包 | `docs/plans/2026-03-14-electron-architecture.md` | 功能开发优先，桌面分发延后 |
| API 文档 | `docs/plans/2026-03-14-api-documentation.md` | 前端开发前再写 |
| 期刊推荐 | `docs/plans/2026-03-24-journal-recommendation.md` | 数据已就绪（本地 23,442 本期刊），等 DR 核心打磨完后实施 |

### 已完成（仅保留参考文档路径）

- Phase 1-6：`docs/plans/phase-{1..6}-*.md`
- Pipeline / 结构重构：`docs/plans/2026-03-14-pipeline-refactor.md`、`2026-03-17-structural-refactor.md`、`2026-03-19-pipeline-restructure.md`、`2026-03-20-library-layer-consolidation.md`
- FullText 提取：`docs/plans/2026-03-17-fulltext-extraction-integration.md`
- Zotero 导入：`docs/plans/2026-03-14-zotero-integration.md`
- Multi-library：`docs/plans/2026-03-14-multi-library.md`
- Content-addressed storage：`docs/plans/2026-03-16-content-addressed-storage.md`
- 双语查询支持：`docs/plans/2026-03-23-bilingual-query-support.md`
- 论文元数据完善：`docs/plans/2026-03-19-paper-metadata-enhancement.md`
- Embedding/Reranker 多 Provider：`docs/plans/2026-03-18-embedding-reranker-provider-research.md`
- DR 工具粒度细分 + ask_user + batch_execute：`docs/plans/2026-03-24-tool-granularity-refinement.md`、`2026-03-24-ask-user-tool.md`、`2026-03-24-tool-composition.md`
- DR 工具改进合并：`docs/plans/2026-03-25-dr-tool-improvements.md`
- 端到端测试计划：`docs/plans/2026-03-25-e2e-test-plan.md`
- DR Agent 行为优化：`docs/research/2026-03-25-dr-agent-behavior-optimization.md`（P0-P2 + 管线统一已实施）
- LLM filter → reranker 替换 + classifier role 删除

## 架构约束

### 技术栈

- 运行时：Node.js（tsx），**不使用 Bun**；包管理器：**yarn**
- 存储：SQLite（better-sqlite3，元数据 + FTS5）+ LanceDB（向量）；**不引入 Redis/Postgres/消息队列**
- ML 推理全部通过 API：vLLM Embedding (:8080) + Reranker (:8081) + OCR + LLM API

### 检索管线

```
用户问题 → 多查询扩展 → FTS + ANN 双路召回 → RRF 融合 → Reranker 精排 → Evidence → 流式回答
```

### 依赖方向

```
Lib/ ← Providers/ ← Services/ ← Routes/
```

严禁反向。Provider 逻辑不入侵编排层，所有 provider 通过 `Lib/ProviderRegistry.ts` 注册，禁止 switch/case dispatch，禁止动态 import（除 `Lib/Browser.ts` 内 patchright 懒加载）。

### 编排层职责边界

- 编排层（QueryExecutor、OnlineSearch 等）不直接 `db.*`，通过 `Services/*/Repository.ts` 操作
- SSE/timing/abort 通过 `Lib/PipelineContext.ts` 集中管理
- download+OCR+embed 管线统一在 `IngestionPipeline.ts`，不在其他地方重建

### LLM / Embedding / Reranker 配置

Provider 模式（Cherry Studio 风格）：一个 Provider = 连接配置 + 内嵌 models[]。Embedding / Reranker 自包含（无 connectionId 间接引用）。

三层配置 + DB 运行时：

| 层 | 文件 | 内容 | 何时读取 |
|---|------|------|---------|
| 通用设置 | `presets/defaults.json` | retrieval 权重、journalQuality、OCR 模式 | 仅初始化 |
| Provider 设置 | `presets/providers.json` | LLM providers[]（含 models）、embedding、reranker、OCR、搜索、PDF 源 | 仅初始化 |
| 预设 | `presets/balanced.json` 等 | 质量调优（maxResults/topCandidates）+ 角色→模型 ID 映射 | 仅初始化（种入 DB） |

初始化后 DB 是唯一数据源，运行时不读写文件。模型能力（context window / pricing）从 `presets/model_capabilities.json`（LiteLLM 数据）查询，启动时后台更新。

### API 设计原则

- **不用 REST 语义**：POST + body 处理一切，不用 URL params / PUT / PATCH / DELETE
- **前端全权负责编辑**：GET 拿完整对象 → 用户编辑 → POST 完整对象覆盖
- **Zod 验证一切**：`zValidator("json", schema)` 中间件，handler 里零 `as`

Settings API（per-page 保存，每个设置页面对应一个 POST）：
```
GET  /api/settings              完整配置（只读，前端一次加载）
POST /api/settings/providers    LLM 服务列表（Provider[] 完整覆盖，后端自动生成 ID）
POST /api/settings/embedding    嵌入模型配置
POST /api/settings/reranker     重排模型配置
POST /api/settings/search       搜索引擎 + PDF 源 + 下载 + 全文获取
POST /api/settings/retrieval    检索参数 + 期刊质量
POST /api/settings/ocr          OCR 配置
POST /api/settings/presets      预设 CRUD（body = { action, name?, data? }）
```

### 性能 SLO

首条证据 < 5s (p95)，Local 完成 ≤ 30s，Online 完成 ≤ 60s，证据展示不被回答生成阻塞。

### Electron 运行时约束

SSE 必须用 `streamSSE()` 或 `RESPONSE_ALREADY_SENT`；`@hono/node-server >= 1.19.10`；`better-sqlite3` 需 `@electron/rebuild`；`.node` 文件必须 `asarUnpack`；绑定 `127.0.0.1`，`requestSingleInstanceLock()`，`contextIsolation: true`。

## 编码原则

### 类型安全：Zod 是唯一类型来源

- `tsconfig.json` 必须 `strict: true`，禁止 `any` / `as any` / `@ts-ignore`
- ESLint 必须包含 `@typescript-eslint/no-explicit-any: error`
- 定义 Zod schema → `export type T = z.infer<typeof schema>` → 函数签名用 `T`
- 外部数据入口（JSON.parse / DB / 文件）：`schema.parse(data)` 一次验证，后续全程类型安全
- 对象合并/转换：先 spread，再 `schema.parse()` 验证结果
- Route 验证：`zValidator("json", importedSchema)` + `c.req.valid("json")`，handler 里零 `as`、零手动校验
- LLM 输出：`jsonrepair` → `JSON.parse` → lenient schema（全 `.optional()` + `.passthrough()`）→ 业务 schema

**禁止模式（发现必须修正）：**

1. `Record<string, unknown>` 代替真实类型
2. `as unknown as T` 双重转换
3. 手写 interface 重复 Zod schema
4. `JSON.parse(...) as T` 无验证
5. 手动 null 检查代替 schema 约束
6. Route 文件内重新定义 schema（应引用 `Types/` 目录导出的 schema）
7. `as Record<string, unknown>` 绕过类型窄化
8. 手动对象拼装不过 Zod parse

### 错误处理

**两种合法方式：** throw（不可恢复错误）或 `Result<T>`（预期失败、provider 降级）。

**禁止：** `catch { return defaultValue }`、空 `catch {}`——掩盖错误而非修复。唯一例外：顶层 HTTP handler 可以 catch 并返回 error response。

**业务降级（允许）**：Provider 级联（Unpaywall→SciHub→WileyTDM）、检索降级（ANN→FTS-only）等有明确策略优先级的备选路径。每次降级必须 `console.warn` 记录原因。

**Fail fast**：配置缺凭证 → 加载时 disable + warn；参数非法 → 入口 Zod 拒绝；依赖不可用 → preflight 报错。

**重试**：外部 API 调用用 `withRetry` 指数退避，耗尽后 throw 或返回 `Result.fail`。

### 文件与结构

- 单文件不超过 600 行，单一职责
- 无状态逻辑用纯函数；只有需要管理状态/生命周期才用 class
- 纯函数（无 I/O、无状态）属于 `Lib/`，不住在编排层 Service 文件中
- 必须使用 path alias（`@/`），禁止跨目录 `../../` 相对路径

### 不过度工程

不写当前不需要的抽象，不为假设的未来需求预留扩展点，不加 feature flag，不加 backward-compat shim。改动必须 surgical，复用优先，不造轮子。

### 验证策略

**不做 TDD，不写单元测试。** 质量验证以端到端实际效果为准。类型安全（strict TS + Zod + Drizzle）承担正确性保障。

## 架构演进教训

> 完整复盘见 `docs/plans/2026-03-19-pipeline-restructure.md` 和 `2026-03-20-library-layer-consolidation.md`

**1. 抽象必须贯彻，否则比没有更糟**
`BaseStep` 设计了 semaphore/abort/timing/progress/fallback 五个横切关注点，但只有 PDF→OCR 路径接入；fulltext 路径绕过 BaseStep 直接调底层，download 路径在 OnlineSearch 里手写并发控制。结果：同样的横切关注点三处各写一遍，行为不一致，fulltext 路径无 semaphore（50 篇并发打 HTML 无限流）。
**规则：引入抽象后所有同类路径必须接入。"暂时不需要"要么现在接（成本低），要么不引入这个抽象。**

**2. 流式改造必须完整迁移**
`searchAcademicDatabases`（search + dedup + S2 enrich + journal quality + filter 一体化）改成流式 `streamSearchProviders` 后，enrichment 和 filter 步骤没有同步迁移，旧函数变成死代码。结果：`onlineSearch` 缺 S2 batch enrichment + journal quality，用户过滤条件完全失效，去重质量下降。
**规则：重构旧函数时逐条核对每个步骤是否在新流程中有对应，删旧函数前确认所有功能已迁移。**

**3. 编排层不能跨层访问底层**
`OnlineSearch.ts` 直接 `db.select(works)` 做 cross-library 复用检查，直接调 `IngestionRepository`、`ContentStore`、`Ingestion` 的内部函数。结果：540 行，5 个跨层 import，改任何一层都可能破坏它。
**规则：编排层只调同层或下一层的公开接口，需要底层数据通过 Repository，不直接 `db.*`。**

**4. 两阶段批处理是性能陷阱**
获取阶段（fulltext/download）全部完成后才开始入库阶段（OCR/embed）。Paper A 在 t=2s 拿到 fulltext，要等 Paper Z 在 t=30s 下载完才能开始入库。
**规则：多阶段管线流式连接（获取一篇立刻入库），不在阶段之间设批处理边界。**

**5. 注册表只做注册，不做业务**
`ProviderRegistry.ts` 混入了 4 个 normalize 函数 + 工具函数，每加一个 search provider 都要改注册表。
**规则：注册表只负责 name → factory 映射，数据转换（normalize）、工具函数属于各自的 Provider 文件。**

**6. 代码住在抽象所属位置，不是第一个调用者处**
`DeepResearchRepository.ts` 包含 8 个通用库操作函数（getPaperMetadata、listLibraryPapers 等），因为 DR 是第一个需要它们的功能就放在 DR 路径下。结果：前端、CLI、评测框架都必须 import `Services/Query/DeepResearch/`。
**规则：新建函数前先问「这个操作属于哪个领域？」，通用库操作属于 `Services/Library/`，不属于第一个消费者。**

**7. 搬迁代码不复制粘贴**
`getCachedReferences` 搬迁时原样复制了 `JSON.parse(r.citedAuthors) as string[]`（违反 Zod 规则 #4），代码审查才发现。
**规则：搬迁是修正旧债的最佳时机，逐函数过一遍编码规则（Zod 验证、错误处理、类型安全）。**

**8. 纯函数不住在 Service 文件**
`dedup()`（无状态纯函数）定义在 `OnlineSearch.ts`（编排层），把 `searchAndIngestPapers` 搬到 `Library/Operations.ts` 时产生侧向跨服务依赖。
**规则：纯函数（无 I/O、无状态）属于 `Lib/`，不混在编排层 Service 中。**

**9. 提取常量后全局搜索所有副本**
提取 `EMBED_FLUSH_SIZE` 到 `Lib/PipelineConstants.ts` 后，`IngestionPipeline.ts` 里还有一份独立的 `const EMBED_FLUSH_SIZE = 64` 没被发现，日后改值产生无声分歧。
**规则：提取常量后立刻 `grep -r "常量名"` 全项目搜索，确保所有副本已替换。**

> 以下来自 2026-03-26 数据库专项审计

**10. 每张子表都必须有 FK CASCADE，无例外**
`media` 表的 `query_id` 没有 `REFERENCES queries(id) ON DELETE CASCADE`，导致 `deleteLibrary` 不能依赖 CASCADE 级联删除，被迫先查询所有 queryId 再循环逐条 DELETE media — 经典 N+1。一个 500 篇论文 + 100 条查询的库产生 ~1300 条 SQL。
**规则：新建表时，所有指向父表的外键必须带 `ON DELETE CASCADE`（或明确的 `ON DELETE SET NULL` / `RESTRICT`，但不能留空）。Schema.ts 和 Seed.ts 必须同步。写完表后 review checklist：每个 NOT NULL 外键列是否有 REFERENCES + ON DELETE？**

**11. 禁止 `db.select().from(table)`（SELECT *），必须列投影**
`getCorpusOverview` 用 `db.select().from(works)` 拉取全表 20+ 列到内存再 `.filter().length` 聚合；`listLibraryPapers` 同样 SELECT * 但只用 10 列；`applyFilters` SELECT * 但只用 6 列。大库（千篇以上）序列化成本显著。
**规则：所有 Drizzle 查询必须 `.select({ col1: table.col1, ... })` 显式列出所需列。聚合用 SQL `COUNT` / `GROUP BY`，不拉行到 JS 计数。唯一例外：`getPaperMetadata` 等返回单行完整对象的场景。**

**12. 组合查询必须有复合索引**
`WHERE library_id = ? ORDER BY created_at DESC LIMIT 50` 只有单列索引 `idx_queries_library` 和 `idx_queries_created`，SQLite 不会自动合并两个单列索引，导致 filesort。类似的还有 `(status, library_id)`、`(work_id, page_num)`、`(journal_name, fetched_at)` 等组合查询。
**规则：写完查询后检查 WHERE + ORDER BY + JOIN 涉及的列组合，确保有覆盖的复合索引。在 Schema.ts（Drizzle 元数据）和 Seed.ts（实际 DDL）两处同步添加。DESC 排序的列在 Seed.ts 的 raw SQL 中标注。**

**13. 批量 INSERT/UPDATE 必须尊重 SQLITE_MAX_VARIABLE_NUMBER（999）**
Drizzle `.values([...])` 生成 `INSERT INTO ... VALUES (?,?,...), (?,?,...)` 每个值一个参数。如果 10 列 × 100 行 = 1000 参数就会超限。`cacheReferences`（10 列）、`contexts`（16 列）、`media`（8 列）、`evidenceObjects`（7 列）都需要按 `列数 × 行数 < 999` 分批。
**规则：批量写入使用 `const BATCH = Math.floor(900 / 列数)` 计算安全批大小，循环 `.slice(i, i + BATCH)`。事务内逐条 INSERT 不受此限但性能差——优先用 `.values([...])` 多行插入。**

**14. 网络 I/O 不得在 DB 事务/写入循环内执行**
Zotero Export 在 `for` 循环内交替执行 `executeBBT()`（HTTP 请求）和 `db.update()`，每次网络往返都触发一次独立的 DB 写操作。网络延迟 × N 次放大了整体耗时，且每个 UPDATE 各自提交一次 WAL。
**规则：先收集所有外部调用结果到数组，再用单个 `db.transaction()` 批量写入。transaction 内只做纯 DB 操作，零网络 I/O。**

> 以下来自 2026-03-26 DR 优化 + Settings 重构

**15. 配置 schema 跟用户心智模型对齐，不跟实现对齐**
`llmConnections` + `llmModels` 分离存储是"后端复用优化"（多模型共享一个连接），但用户心智是"一个 LLM 服务"。结果：前端需要理解 connectionId 引用关系，新增 provider 要发两条请求，ID 生成需要前后端协调。Cherry Studio 的 Provider = 连接 + models[] 一体化设计更简单。
**规则：数据模型先问"用户怎么理解这个概念？"，再考虑存储优化。如果用户认为是一个东西，不要拆成两个。**

**16. 不要在理解 UI 之前设计 API**
先实现了 `POST /connections` + `POST /models` 单条 CRUD 端点，随后调研 Cherry Studio 才发现应该是 Provider 合并 + per-page 保存。CRUD 端点全部回滚重写。
**规则：API 设计先画 UI 草图（哪个页面、什么操作、一次请求发什么），再定端点。不要从数据模型正向推导 API。**

**17. 新功能复用已有管线，不重建**
DR 的 `search_online` 手动调 `searchOnly()` + 缓存，和主 pipeline 的 `searchAndRank()` 做同样的事。DR 的 `search_library` 手动拼 `ftsSearch` + `annSearch` + `rrfFuse`，和 `localRetrieval()` 做同样的事。两套并行实现一模一样的逻辑。
**规则：新功能需要已有能力时，给已有函数加 options 参数（如 `maxResults`、`libraryIds`），不复制一份改。统一入口 + options 模式 > 两个独立函数。**

**18. 就地修改消息历史以保护 LLM 前缀缓存**
Agent loop 每步创建新的压缩后数组发给 LLM。压缩窗口向后滑动时，之前发过的消息内容变了（未压缩→压缩），导致前缀分叉 → 每步都 cache miss。OpenAI 50% / Anthropic 90% 的前缀缓存折扣全部浪费。
**规则：context 压缩就地修改 `messages[]`，不创建新数组。一旦消息被压缩就永远保持压缩状态，保证前缀稳定。**

**19. 用专用模型替代通用 LLM 做检索任务**
论文级别的相关性排序用 `chatComplete` 做 LLM filter（$0.01/次、3-5s、JSON 解析可能失败需要 keyword fallback），而 reranker（Qwen3-Reranker-0.6B）做同样的事：$0、1-2s、返回数值分数不需要解析。
**规则：如果任务本质是信息检索（排序、打分、匹配），优先用 reranker/embedding 等专用模型，不用通用 LLM。LLM 用于需要推理和生成的任务。**

> 以下来自 2026-03-26 全面代码审计（9 轨道、53 处修复）

**20. 存"代表"时必须同时存选择依据，比较时用存的依据**
`RRF.ts` 对每个 viewId 保留一个"代表 candidate"（最佳来源），但比较新来者时用 `1 / (k + existing.rank)` — 这是 weight=1 的默认值，而原始 incumbent 可能是 weight=0.5 存进去的。ftsWeight ≠ annWeight 时选错代表，`strategy`/`rank` 元数据失真，影响下游 Reranker 切片和 UI 展示。
**规则：scoreMap 等聚合结构存入 candidate 时，必须同时存入选择该 candidate 的量化依据（如 `incumbentIncrement`），后续比较用该依据，不重新计算。**

**21. prompt 里的示例 ID 必须与运行时生成的 ID 格式一致**
`AnswerPrompt.ts` 示例写 `[meta-0]`，但 `metaId(0)` 返回 `meta-1`（1-indexed）。LLM 学了示例后生成 `[meta-0]`，DB 无此行，前端引用 lookup 失败——用户看到 broken citation。三处示例只改了两处，第三处在 `FORMAT_INSTRUCTIONS.comparison` 里漏掉。
**规则：prompt 里任何 ID/格式示例必须由代码常量生成或引用（如 `metaId(0)` 的实际值），不手写字面量。修改 ID 生成逻辑后 `grep` 全部 prompt 文件。**

**22. cache key 必须包含所有区分维度**
`get_references` 按 `paperId` 缓存结果，但 references（被引）和 citations（引用）共用同一个 cache key。先查 references 缓存后，查 citations 命中同一条缓存返回错误数据。
**规则：缓存 key 必须包含影响结果的全部参数。写 cache 时列出所有入参，逐个确认"如果这个参数变了，缓存还有效吗？"不确定就加进 key。**

**23. `Promise.allSettled` 后必须显式传播 AbortError**
`batch_execute` 用 `Promise.allSettled` 并发执行多个 tool call，AbortError 被收集为 `rejected` 但不传播。用户取消后 agent loop 继续运行，浪费 token 和 API 调用。
**规则：`Promise.allSettled` 之后立刻遍历结果，发现 `AbortError` 立即 re-throw。对于非 abort 的 rejected 结果可以降级处理。**

**24. 并发 quota 控制：check-and-increment 之间不能有 await**
`ingestedCount >= TARGET` 检查（L102）和 `ingestedCount++` 递增（L123）之间隔了一个 `await runSingleItem()`。虽然 JS 单线程，但 await 让出控制权后其他 pMap worker 也通过检查，导致超额。`OnlineSearch` 有同样问题。
**规则：并发 quota 用"先预约再执行"模式——`count++` 在 await 之前（预约名额），失败后 `count--`（归还名额）。用 try/finally 确保异常时也归还。**

**25. `withRetry` 必须传 `shouldRetry` 排除不可重试错误**
`chatWithTools` 的 `withRetry` 没传 `shouldRetry`，AbortError 被重试 3 次。用户取消后等 3 × backoff 才真正停止。
**规则：所有 `withRetry` 调用必须传 `shouldRetry: (err) => err.name !== "AbortError"`，并传 `signal` 以便退避期间也能中断。**

**26. abort signal 必须端到端穿透，不能断在中间层**
`IngestStep` 有 signal 但没传给 `parsePdf`，`DownloadDispatch` 没传给 download provider。用户取消查询后，OCR 继续跑完整个 PDF（120s+），下载继续到完成。
**规则：signal 沿调用链每层都传。新增函数签名时 checklist：调用者有 signal 吗？被调用者接受 signal 吗？中间层透传了吗？**

**27. 高开销工具结果不能标记 identity（不压缩）**
`ContextCompression` 把 `read_paper` 标记为 `identity`（不压缩），但 `read_paper` 返回 ~2K token/页的全文。10 页论文的结果永远保留在 context 里，token 爆炸。设计文档明确要求压缩此工具。
**规则：新增工具后必须在 `TOOL_COMPRESSOR` 注册表中指定压缩策略。默认应该是压缩，`identity` 只用于结果本身就很小的工具（如 `overview`、`report_status`）。**

**28. prompt 里引用的工具名必须与工具定义同步**
`Evaluator.ts` prompt 写 `Use retrieve for each sub-question`，但工具重命名为 `search_library` 后 prompt 没更新。LLM 尝试调用不存在的 `retrieve` → `executeTool` throw `Unknown tool` → agent 浪费一步。
**规则：工具重命名/删除后，`grep -rn "旧工具名" src/` 搜索所有 prompt 文件，包括多行字符串和模板字面量。工具名在 prompt 中应引用常量而非硬编码字符串。**

**29. 死代码不会自动消失，必须定期清扫**
本次审计发现 7 个 exported 但从未 import 的函数/类（`getProgress`、`createBackgroundContext`、`withContext`、`runWithFallback`、`QuotaExceededError`、`invalidateModelCapabilities`、`getSupportedDomains`），合计 ~130 行。它们通过 tsc 编译、通过 lint，静静占据代码库增加认知负担。
**规则：每次重构/功能完成后，`grep -rn "export.*function\|export class\|export const" src/Lib/ src/Services/` 抽查导出是否有消费者。考虑加入 CI 的 `knip` 或 `ts-prune` 检查 unused exports。**

## 编辑纪律

- 编辑任何文件前必须先完整读取，不凭记忆改代码
- 单次修改控制在 50 行以内，超过就拆成多步
- 不随意改动请求范围之外的代码
- 编辑后立即清理：删除未使用的 import、变量、死代码
- 不留注释墓碑（`// removed`、`// deprecated`）

## Git 安全纪律

本项目在 Windows 大小写不敏感文件系统上进行过文件名大小写 rename，`git stash`/`git checkout -- <旧路径>` 会覆盖未提交的工作且难以恢复。

**规则：**
1. 做完一批修改通过 tsc/lint 后立即提交，不攒多批未提交改动
2. 禁止在有未提交更改时执行 `git stash`
3. 对比历史版本用 `git diff` 或 `git show <ref>:<path>`，不操作工作区
4. 禁止 `git checkout`，用 `git switch`（切分支）/ `git restore`（恢复文件）
5. 禁止对旧路径执行任何写操作（大小写不敏感 FS 上旧路径=新文件）
6. 破坏性命令黑名单：`git reset --hard`、`git clean -f`、`git rm --cached`（大小写冲突路径）
7. git 命令出错后禁止连锁操作，立即用只读命令（`git status`、`git log`）分析状态
8. 恢复用 `git reflog` / `git fsck --unreachable` 查找对象，`git show <hash>:<path>` 只读提取
9. 原子提交，每个 commit 只包含一个逻辑主题
10. **绝对禁止提交 .gitignore 中的文件，包括使用 `git add -f`**。如果 `git add` 提示文件被 ignore，说明该文件不应提交——检查是否路径错误或需要修改 `.gitignore`，而不是强制添加

## 文档纪律

- 架构决策写入 `docs/plans/`，调研报告写入 `docs/research/`，不留在聊天记录里
- 每个决策文档包含 why + how + 当前状态 + 下一步
- 用户的中途修正也要持久化到文件
