# 结构重构：编排层瘦身 + Provider Registry + 管线去重

日期：2026-03-17
状态：设计中

## 问题诊断

通过代码分析确认四个结构性问题：

### 1. 编排层混入业务逻辑和基础设施胶水

`QueryExecutor.executeQuery`（346 行）直接包含：
- DB 操作：8 处 `db.update/insert/select`（状态更新、filter 持久化、结果统计）
- SSE 写入 + progress 追踪
- Settings 解包 + abort 检查 + timing 统计
- 这些不是"查询编排"本身的逻辑

`OnlineSearch.onlineSearch`（493 行）同理：
- 搜索、去重、LLM 过滤、推荐、下载、OCR、embedding 全在一个函数

### 2. Provider 注册是隐式的（19 处动态 import）

分布：
- **条件分发**（11 处）：`DownloadDispatch`(2)、`OCR.ts`(2)、`SearchDispatch`(3)、`FullTextExtractor`(2)、`OnlineSearch`(2) 用 switch/case + `await import()` 加载 provider
- **Browser 懒加载**（4 处）：`Browser.ts`(patchright)、`SemanticScholarBrowser`、`ArXivBrowser`、`GoogleScholar` 各自 `await import("@/Lib/Browser")`
- **Node 内置模块懒加载**（3 处）：`node:fs`、`node:fs/promises`、`node:stream/promises`
- **条件特性**（1 处）：视觉 embedding

问题：依赖关系运行时才可见，静态分析追踪不了，IDE 跳转断裂。

### 3. 管线基础设施重复

`OnlineSearch` 和 `IngestionPipeline` 之间存在 4 块重复代码：
- Semaphore + stall detector（完全相同的 setInterval 逻辑）
- BoundedQueue + embed flusher（相同的 `runEmbedFlusher` 函数）
- Cleanup pattern（cleanupLanceDbForWorks + cleanupFailedWork）
- Embed failure handling（await embedDone + catch + flag）

### 4. DB 访问散落在编排层

38 处直接 `db.` 调用分布在 10 个文件中：
- `QueryExecutor`：8 处（状态更新、filter 写入、结果统计）
- `Library`：11 处（混合了 data-access 和编排）
- `EvidenceBuilder`：3 处
- `Routes/`：5 处（Media、Queries、Papers 直接查 DB）
- 没有统一的 data-access 层

## 设计方案

### 原则

- 不改目录大结构（避免 Windows 大小写 FS 上的大规模文件移动风险）
- 不引入新抽象层级（不加 Domain/Infrastructure/Application 分层）
- 针对性解决四个症状，每个改动可独立提交
- Phase 8 新代码直接受益

### 改动 1：Provider Registry — 消除动态 import

新增 `Lib/ProviderRegistry.ts`，提供类型安全的 provider 注册和查找。

```typescript
// 每种 provider 类别一个 registry
const searchRegistry = new Map<string, SearchProviderFactory>();
const downloadRegistry = new Map<string, DownloadProviderFactory>();
const ocrRegistry = new Map<string, OcrProviderFactory>();
const fullTextRegistry = new Map<string, FullTextProviderFactory>();
const pdfSourceRegistry = new Map<string, PdfSourceProviderFactory>();

// 启动时注册（静态 import，一次性）
export function registerProviders(): void {
  registerSearch("semantic_scholar", semanticScholarSearch);
  registerSearch("semantic_scholar_browser", s2BrowserSearch);
  registerSearch("openalex", openAlexSearch);
  // ... 所有 provider
}

// 运行时查找（替代 await import + switch/case）
export function getSearchProvider(name: string): SearchProviderFactory { ... }
export function getDownloadProvider(name: string): DownloadProviderFactory { ... }
```

**影响文件**：
- 新增：`Lib/ProviderRegistry.ts`
- 修改：`SearchDispatch.ts`、`DownloadDispatch.ts`、`OCR.ts`、`FullTextExtractor.ts`
- 修改：`Entry.ts`（启动时调用 `registerProviders()`）

**保留动态 import 的例外**：
- `patchright`（~50MB，只有浏览器搜索才需要）→ 保留懒加载，但封装在 `Browser.ts` 内部（已有）
- `Browser.ts` 的 3 个消费者（`SemanticScholarBrowser`、`ArXivBrowser`、`GoogleScholar`）→ 改为静态 import `@/Lib/Browser`（Browser.ts 内部已处理 patchright 懒加载，外部无需再动态 import）
- `node:fs`、`node:fs/promises`、`node:stream/promises` → 改为顶层静态 import（Node 内置模块无加载成本）

**消除的动态 import**：19 处 → 剩余 1 处（`Browser.ts` 内部的 patchright 懒加载）

### 改动 2：PipelineContext — 编排基础设施抽取

新增 `Lib/PipelineContext.ts`，封装编排函数的横切关注点。

**关于 Zod 规则的说明**：`PipelineContext` 是纯行为接口（包含 `SseWriter`、`checkAbort()` 等不可序列化成员），不是数据 schema，因此使用 `interface` 而非 Zod schema。项目的 Zod-only 规则适用于数据结构（API 请求/响应、DB 记录、配置），不适用于行为契约。

```typescript
// 纯行为接口，非数据 schema，不走 Zod
export interface PipelineContext {
  readonly queryId: string;
  readonly libraryId: string;
  readonly settings: Readonly<AppSettings>;
  readonly signal?: AbortSignal;

  // SSE + progress
  write: SseWriter;
  updateStep(step: string, detail: string): void;

  // Timing
  startTimer(name: string): void;
  stopTimer(name: string): number;
  getTimings(): Record<string, number>;

  // Abort guard
  checkAbort(): void; // throws AbortError if aborted
}
```

**影响文件**：
- 新增：`Lib/PipelineContext.ts`
- 修改：`QueryExecutor.ts`（从 346 行瘦身到 ~200 行）
- 修改：`OnlineSearch.ts`（从 493 行瘦身到 ~300 行）

**不做的事**：不引入 middleware chain 或 pipeline DSL，PipelineContext 只是一个数据容器 + 几个便利方法。

### 改动 3：管线去重 — OnlineSearch 迁移到 IngestionPipeline

当前 `OnlineSearch` 内部有一套完整的 download+OCR+embed 管线（~150 行），与 `IngestionPipeline` 高度重复。

**策略：复用优先，不新建第三个文件。**

将 `OnlineSearch` 的 download+ingest 阶段迁移到 `IngestionPipeline.runIngestionPipeline()`，OnlineSearch 只负责：
1. 搜索 → 去重 → LLM 过滤 → 产出 `NormalizedPaper[]`
2. 将 paper 列表转换为 `PipelineItem[]`（含 fulltext 预提取）
3. 调用 `runIngestionPipeline(items, config)` 完成 download+OCR+embed

共享基础设施（stall detector、embed flusher、cleanup）保留在 `IngestionPipeline.ts` 内部，不额外抽取到 `Lib/`。

**影响文件**：
- 修改：`OnlineSearch.ts`（从 493 行瘦身到 ~250 行，删除 ~150 行重复管线代码）
- 修改：`IngestionPipeline.ts`（扩展 `PipelineItem` 支持 fulltext 输入 + quota 控制）
- 修改：`Ingestion.ts`（`runEmbedFlusher` 和 `cleanupFailedWork` 保持原位，被 Pipeline 内部调用）

### 改动 4：DB 操作下沉 — Repository 函数

在现有 Services 文件中抽取 repository 函数（不新建目录），编排层通过函数调用操作 DB：

```typescript
// Services/Query/QueryRepository.ts（新增）
export function updateQueryStatus(queryId: string, status: string): void;
export function insertQueryFilters(queryId: string, filters: QueryFilters): void;
export function getQueryResultCount(queryId: string): number;
export function finalizeQuery(queryId: string, timings: Record<string, number>, answerTokens: number): void;

// Services/Ingestion/IngestionRepository.ts（新增）
export function findExistingWork(doi: string | null, fingerprint: string | null, libraryId: string): string | null;
export function markWorkEmbedded(workId: string): void;
export function getWorkEmbeddingStatus(workId: string): string | null;
```

**影响文件**：
- 新增：`Services/Query/QueryRepository.ts`、`Services/Ingestion/IngestionRepository.ts`
- 修改：`QueryExecutor.ts`（8 处 `db.` → repository 函数调用）
- 修改：`OnlineSearch.ts`（DB dedup → `findExistingWork()`）
- 修改：`EvidenceBuilder.ts`（3 处 `db.insert` → repository 函数）
- Routes 中的简单查询保持不变（1-2 行的 `db.select` 不值得抽取）

## Phase 8 受益分析

| 改动 | Phase 8 受益 |
|------|-------------|
| Provider Registry | Agent tools 的 `search`/`cite`/`similar` 直接通过 registry 获取 provider，不需要在 agent loop 里硬编码 import |
| PipelineContext | Deep Research 的 Coordinator/Research Agent 复用同一套 progress + abort + timing 基础设施 |
| 管线去重 | DR 的 per-research library ingestion 直接复用 `IngestionInfra` |
| DB Repository | Agent tools 的 `retrieve`/`details` 通过 repository 函数访问数据，不直接操作 db |

## 实施顺序

1. **Provider Registry**（独立，无前置依赖）
2. **管线基础设施去重**（独立，无前置依赖）
3. **DB Repository**（独立，无前置依赖）
4. **PipelineContext + 编排层瘦身**（依赖 1-3 完成后效果最大，但也可独立做）

每步独立提交，可验证，不影响功能。

## 不做的事

- 不改目录结构（不引入 Domain/Infrastructure/Application 分层）
- 不引入 DI 容器（项目规模不需要）
- 不引入 middleware chain 或 pipeline DSL
- 不重构 Types/ 目录（当前 Zod schema 集中在 Types/ 是合理的）
- 不动 Routes 层的简单 DB 查询（1-2 行不值得抽取）
