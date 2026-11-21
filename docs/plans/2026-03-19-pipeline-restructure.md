# 管线层级重构 — 设计与实施

**作者：** Claude + Oscar
**日期：** 2026-03-19
**状态：** 已实施（2026-03-20）。11-21 回看：流式获取→入库、单一获取入口（`acquirePapers`）、编排层不碰 db 三项沿用至今；第一层 `runWithFallback` 未被采用，3-26 作为死代码删除，级联统一另立待办 `docs/plans/2026-11-21-provider-cascade-unification.md`；§8.3「新增环节 = 新 BaseStep」后来没用上，至今仍是这 4 个 Step
**前置：** 论文元数据完善（`2026-03-19-paper-metadata-enhancement.md`）已部分实施
**后续：** 11-21 文件整理又拆了一次同类腐化（`Services/Library/Operations.ts` 混了搜索、排序、入库），以及本文分层哪些留下、哪些被换掉，见 [`2026-11-17-large-file-cleanup.md`](2026-11-17-large-file-cleanup.md) §6.6

---

## 1. Why — 问题

### 1.1 架构腐化

项目从"PDF → OCR → 入库"的简单管线起步，逐步叠加了 fulltext HTML 提取、多 provider 级联、cross-library 复用、Deep Research 多 agent、metadata fallback 等功能。每次加功能都在现有代码上打补丁，没有回头审视整体架构，导致层级混乱、职责不清。

### 1.2 具体问题

| # | 问题 | 影响 |
|---|------|------|
| 1 | **OnlineSearch.ts 职责混乱** — 搜索编排 + 论文获取 + 管线调度三合一，540 行，直接 `db.select(works)` 跨层访问 DB，5 个跨层 import | 无法独立修改搜索逻辑或获取逻辑 |
| 2 | **两阶段批处理瓶颈** — 获取阶段（fulltext/download）全部完成后才开始入库阶段（OCR/embed），Paper A 在 t=2s 拿到 fulltext 要等 Paper Z 在 t=30s 下载完 | OCR worker 空等，端到端延迟翻倍 |
| 3 | **BaseStep 抽象未贯彻** — PDF→OCR 路径走 BaseStep（有 semaphore/abort/timing/progress），fulltext 路径绕过（无 semaphore，50 篇并发打 HTML 无限流），download 路径在 OnlineSearch 手写并发控制 | 横切关注点三处各写一遍，行为不一致 |
| 4 | **try/catch 嵌套地狱** — provider 级联用手写 for + try/catch，step 间降级用嵌套 if/else + early return，错误轨迹散落在各处 console.warn | 难以追踪"为什么这篇论文最终走了 metadata fallback" |
| 5 | **重复代码** — `onlineSearch` 和 `searchAndIngestPapers` 有 ~120 行 × 2 的重复获取循环（metadata 构造、fulltext 尝试、cross-lib 检查、PDF 下载） | 改一处忘改另一处 |
| 6 | **错误处理不一致** — `searchAndIngestPapers` 用 bare `catch {}` 静默吞错，违反 CLAUDE.md | DR agent 工具的论文获取失败无日志 |
| 7 | **ProviderRegistry 混入业务函数** — 4 个 normalize 函数 + 工具函数不属于注册表，`normalizeS2Paper` 在 SearchDispatch 里还有一份重复 | 注册表职责不清 |
| 8 | **死代码** — `searchAcademicDatabases`（被流式改造替代）、`DownloadStep`/`ResolveUrlStep`（从未接入 pipeline）、`updateSettings`、`OcrRegion` | 误导阅读者 |

### 1.3 迁移 gap（本次发现并已修复）

| gap | 根因 | 修复 |
|-----|------|------|
| `onlineSearch` 缺 S2 batch enrichment + journal quality | 流式改造时从 `searchAcademicDatabases` 迁出不完整 | 提取 `enrichPapers()` 统一调用 |
| 用户过滤条件（minYear/minIF）对在线搜索无效 | `applyMetadataFiltersWithRelaxation` 未接入新流程 | 在 enrich 后接上 |
| 流式去重丢失质量（先到先得 vs 保留高引用） | `dedup()` 替代了 `deduplicateByDoi()` | 收集完后调 `deduplicateByDoi` |

---

## 2. How — 设计

### 2.0 CLAUDE.md 原则更新（已完成）

现有"错误必须冒泡"和"零 Fallback"原则在 Result monad + 业务降级场景下过于绝对，已更新为：

- **错误传递**：两种合法方式——`throw`（致命错误）和 `Result<T>`（预期失败）。禁止的仍然是 `catch { return defaultValue }` 和空 `catch {}`
- **业务降级 vs 静默兜底**：provider 级联和 step 间降级是设计好的备选路径（允许，需日志可见）；`?? defaultValue` 掩盖 bug 是逃生舱（禁止）

### 2.1 三层抽象

```
┌─────────────────────────────────────────────────────────────┐
│ Layer 3: Step 间编排 (AcquisitionPipeline)                   │
│   线性 fallback 链：fulltext → crossLib → download → fallback │
│   流式推送：获取一篇就立刻交给入库                              │
└──────────────────────────┬──────────────────────────────────┘
                           │ 每个 step 是一个 BaseStep
┌──────────────────────────▼──────────────────────────────────┐
│ Layer 2: 单步执行 (BaseStep)                                 │
│   横切关注点：semaphore / abort / timing / progress / fallback │
│   业务代码只实现 execute()，框架管其余一切                      │
└──────────────────────────┬──────────────────────────────────┘
                           │ execute() 内部
┌──────────────────────────▼──────────────────────────────────┐
│ Layer 1: Provider 级联 (Result<T> + runWithFallback)          │
│   多 provider 依次尝试，错误自动收集                           │
│   Unpaywall → SciHub → WileyTDM / fetch → browser           │
└─────────────────────────────────────────────────────────────┘
```

**层级嵌套示例：**

```
AcquisitionPipeline (step 间编排)
  └─ FullTextStep.run()          ← BaseStep (semaphore/abort/timing)
       └─ tryExtractFullText()      ← 内部策略遍历（api → html）
  └─ DownloadStep.run()          ← BaseStep (semaphore/abort/timing)
       └─ runWithFallback([         ← provider 级联 (Result<T>)
            resolveFromDirect,
            resolveFromUnpaywall,
            resolveFromSciHub,
          ])
       └─ runWithFallback([         ← provider 级联 (Result<T>)
            downloadWithFetch,
            downloadWithBrowser,
          ])
```

### 2.2 Result Monad — 消灭 try/catch 嵌套

```typescript
// Lib/Result.ts — ~30 行
export type Result<T, E = Error> =
  | { ok: true; data: T }
  | { ok: false; error: E };

export function ok<T>(data: T): Result<T> { return { ok: true, data }; }
export function fail<T>(error: Error): Result<T> { return { ok: false, error }; }

export async function safeAwait<T>(promise: Promise<T>): Promise<Result<T>> {
  try { return ok(await promise); }
  catch (error) { return fail(error as Error); }
}

export async function runWithFallback<T>(
  tasks: Array<() => Promise<Result<T>>>,
  contextName: string,
): Promise<Result<T>> {
  const errors: Error[] = [];
  for (const task of tasks) {
    const result = await task();
    if (result.ok) return result;
    errors.push(result.error);
    console.warn(`[${contextName}] Fallback: ${result.error.message}`);
  }
  return fail(new Error(
    `All fallbacks failed for ${contextName}: ${errors.map(e => e.message).join(' | ')}`
  ));
}
```

**用在 BaseStep.execute() 内部**，不改 BaseStep 接口：

```typescript
class DownloadStep extends BaseStep<DownloadInput, { pdfPath: string } | null> {
  protected async execute(input, ctx) {
    const url = await runWithFallback([
      () => safeAwait(resolveFromDirect(input.paper)),
      () => safeAwait(resolveFromUnpaywall(input.paper.doi)),
      () => safeAwait(resolveFromSciHub(input.paper.doi)),
    ], 'resolve-url');
    if (!url.ok) return null;  // BaseStep 的 getFallback 处理

    const pdf = await runWithFallback([
      () => safeAwait(downloadWithFetch(url.data, input.savePath)),
      () => safeAwait(downloadWithBrowser(url.data, input.savePath)),
    ], 'download');
    if (!pdf.ok) return null;

    return { pdfPath: input.savePath };
  }
}
```

日志输出：`[resolve-url] Fallback: Unpaywall 404 | [download] Fallback: fetch timeout`。

---

## 3. 架构总览

### 3.1 入口与出口

```
入口 A: OnlineSearch.onlineSearch()
  搜索 → enrich → filter → acquirePapers(流式) → ingestSingleItem → embed
  输出：{ ingested: string[], metadataFallbacks: MetadataFallback[] }

入口 B: OnlineSearch.searchAndIngestPapers()  (Deep Research)
  搜索 → enrich → acquirePapers(流式) → ingestSingleItem → embed
  输出：{ ingested: string[], paperCount: number }

入口 C: Papers route (本地上传)
  用户上传 PDF → 构造 PipelineItem → runIngestionPipeline(批量)
  输出：PipelineResult[]

入口 D: Zotero route
  Zotero API → 下载 PDF → 构造 PipelineItem → runIngestionPipeline(批量)
  输出：PipelineResult[]
```

入口 A/B 走 AcquisitionPipeline（需要获取论文）+ 流式入库。
入口 C/D 直接走 IngestionPipeline（已有 PDF）+ 批量入库。

### 3.2 论文间并行

```
                    共享资源
                 ┌──────────────┐
Paper A ─────────┤ fulltextSem  │──→ FullTextStep
Paper B ─────────┤ downloadSem  │──→ DownloadStep
Paper C ─────────┤ ocrSem       │──→ IngestStep
Paper D ─────────┤ embedQueue   │──→ EmbedFlusher
                 │ stallDetector│
                 └──────────────┘

t=0s  Paper A: fulltext 提取中    Paper B: 下载中       Paper C: 等待下载
t=2s  Paper A: → OCR 入库中       Paper B: 下载中       Paper C: 下载中
t=5s  Paper A: → embedding        Paper B: → OCR 中     Paper C: 下载中
t=8s  Paper A: ✅ 完成            Paper B: → embedding   Paper C: → OCR 中
```

**关键：无批处理边界。** `acquirePapers` 的 `onAcquired` 回调在 pMap 内部触发，获取到一篇就立刻入库。

### 3.3 单篇论文处理（含所有 fallback）

```
dedup ─exists→ SKIP
└─new→ FullTextStep.run()                    ← BaseStep: semaphore(fulltext), abort, timing
        │  内部：tryExtractFullText
        │        DOI resolve → 策略遍历（api → html）→ 内容验证
        ├─success→ onAcquired → FullTextIngestStep.run() → embed
        └─fail(getFallback→null)
            → CrossLibCheck                   ← IngestionRepository.findCrossLibraryContent
               ├─found→ onAcquired → IngestStep.run(OCR) → embed
               └─miss→ DownloadStep.run()    ← BaseStep: semaphore(download), abort, timing
                        │  内部用 runWithFallback：
                        │  ① resolveUrl: runWithFallback([direct, unpaywall, scihub, wiley])
                        │  ② download:   runWithFallback([fetch, browser])
                        │  ③ 失败+有DOI → re-resolve(DOI only) → retry download
                        ├─success→ onAcquired → IngestStep.run(OCR) → embed
                        └─fail(getFallback→null)
                            → onFallback(paper)  // MetadataFallback: 摘要作为临时证据
```

**三层 fallback：**

| 层级 | 位置 | 机制 | 例子 |
|------|------|------|------|
| step 间 | AcquisitionPipeline | 线性 fallback 链 | fulltext 失败 → download |
| step 内 | DownloadStep.execute() | 内部 retry | download 失败 → DOI re-resolve → retry |
| provider 级联 | runWithFallback | 多 provider 依次尝试 | Unpaywall 404 → SciHub → WileyTDM |

### 3.4 层级与依赖方向

```
Routes/ ──→ Services/Online/ ──→ Services/Ingestion/ ──→ Lib/
                                       │                   ↑
                                       └──→ Providers/ ────┘
```

严禁反向。OnlineSearch 不 import DB/Client，不 import Ingestion 内部模块。

---

## 4. 文件清单

### 4.1 新建

| 文件 | 职责 | 行数估算 |
|------|------|---------|
| `Lib/Result.ts` | Result\<T\> + safeAwait + runWithFallback | ~30 |
| `Services/Ingestion/AcquisitionPipeline.ts` | NormalizedPaper[] → 流式 PipelineItem | ~150 |
| `Services/Ingestion/Steps/FullTextStep.ts` | BaseStep: tryExtractFullText | ~30 |
| `Services/Ingestion/Steps/FullTextIngestStep.ts` | BaseStep: ingestFromFullText | ~30 |
| `Services/Ingestion/CopyRepository.ts` | copyPaperToLibrary 的 DB 事务 | ~80 |

### 4.2 修改

| 文件 | 改动 |
|------|------|
| `CLAUDE.md` | 错误传递 + 业务降级原则更新（已完成） |
| `Providers/Search/SemanticScholar.ts` | +normalizeS2Paper（从 ProviderRegistry 移入） |
| `Providers/Search/ArXiv.ts` | +normalizeArxivEntry |
| `Providers/Search/PubMed.ts` | +normalizeEuropePmcEntry |
| `Providers/Search/GoogleScholar.ts` | +normalizeGoogleScholarEntry |
| `Lib/ProviderRegistry.ts` | 删 4 个 normalize + extractDomain + parseYear，从各 Provider import |
| `Services/Online/SearchDispatch.ts` | 删重复 normalizeS2Paper，从 SemanticScholar import |
| `Services/Ingestion/IngestionRepository.ts` | +findCrossLibraryContent(doi) |
| `Services/Ingestion/Steps/DownloadStep.ts` | 重写：resolveUrl + download + DOI retry，内部用 runWithFallback |
| `Services/Ingestion/Steps/IngestStep.ts` | 输入类型改为 IngestionInput，删 dummyNormalizedPaper |
| `Services/Ingestion/IngestionPipeline.ts` | fulltext 路径走 FullTextIngestStep，导出 ingestSingleItem |
| `Services/Ingestion/ContentStore.ts` | 移出 DB 操作到 CopyRepository |
| `Services/Online/OnlineSearch.ts` | 大幅瘦身：删跨层 import，调 acquirePapers + ingestSingleItem |

### 4.3 删除

| 文件/代码 | 原因 |
|-----------|------|
| `Steps/ResolveUrlStep.ts` | 合并进 DownloadStep |
| `SearchDispatch.ts` 的 `searchAcademicDatabases` | 已删（本次元数据增强时处理） |
| `Settings.ts` 的 `updateSettings()` | 无调用方 |
| `Types/Retrieval.ts` 的 `OcrRegion` | 无调用方 |
| `Tools.ts` 的 `// TODO — filled in Step 6` | 过时注释 |

### 4.4 不改

| 文件 | 原因 |
|------|------|
| `Lib/BaseStep.ts` | 接口不变，所有路径接入 |
| `Lib/Semaphore.ts`, `Lib/BoundedQueue.ts` | 保留 |
| `Ingestion.ts` 核心函数 | ingestPaperCore, ingestFromFullText, batchEmbedChunk 保留 |
| `DownloadDispatch.ts`, `PdfSourceDispatch.ts` | provider 级联逻辑保留（后续可选改 runWithFallback） |
| `FullTextExtractor.ts` | 策略遍历逻辑保留 |

---

## 5. 流式连接详细设计

### 5.1 AcquisitionPipeline 接口

```typescript
export interface AcquisitionConfig {
  fullText: FullTextConfig;
  fullTextProviders: FullTextProviderConfig[];
  pdfSourceProviders: PdfSourceProviderConfig[];
  downloadProviders: DownloadProviderConfig[];
  concurrency: number;        // pMap 并发上限
  fulltextConcurrency: number; // fulltext semaphore
  downloadConcurrency: number; // download semaphore
  onlineDir: string;          // PDF 保存目录
}

export interface AcquisitionStats {
  acquired: number;
  skipped: number;   // dedup
  fallback: number;  // metadata fallback
}

export async function acquirePapers(
  papers: NormalizedPaper[],
  libraryId: string,
  config: AcquisitionConfig,
  onAcquired: (item: PipelineItem) => void | Promise<void>,
  onFallback?: (paper: NormalizedPaper) => void,
  signal?: AbortSignal,
): Promise<AcquisitionStats>
```

### 5.2 OnlineSearch 调用方式

```typescript
// onlineSearch 核心逻辑（伪代码）
const ocrSem = new Semaphore(concurrency);
const embedQueue = new BoundedQueue<PendingEmbedding>(192);
const embedDone = runEmbedFlusher(embedQueue, embeddingConfig);
let ingestedCount = 0;

await acquirePapers(ranked, libraryId, acqConfig,
  async (item) => {
    if (ingestedCount >= targetIngested) return; // quota
    const result = await ingestSingleItem(item, { ocrSem, embedQueue, signal });
    if (result.status === 'ingested') {
      ingestedCount++;
      write('status', { step: 'ingested', detail: result.workId });
    }
  },
  (paper) => metadataFallbacks.push({ title: paper.title, abstract: paper.abstract }),
  signal,
);

embedQueue.close();
await embedDone;
// cleanup...
```

### 5.3 Papers/Zotero 入口

不经过 AcquisitionPipeline，直接调 `runIngestionPipeline(items)`（现有批量接口保留不变）。

---

## 6. 执行顺序

| # | 步骤 | 依赖 | 风险 |
|---|------|------|------|
| 1 | CLAUDE.md 原则更新 | 无 | 已完成 |
| 2 | `Lib/Result.ts` 新建 | 无 | 零风险，纯新增 |
| 3 | normalize 函数迁移 | 无 | 低风险，纯移动 |
| 4 | Repository 层补全 | 无 | 低风险，纯新增 |
| 5 | 4 个 BaseStep 子类 | Step 2 (Result.ts) | 中风险，DownloadStep 逻辑最复杂 |
| 6 | AcquisitionPipeline | Step 4, 5 | 中风险，核心新代码 |
| 7 | IngestionPipeline 改造 | Step 5 | 中风险，改现有代码 |
| 8 | OnlineSearch 瘦身 | Step 6, 7 | 高风险，改动最大 |
| 9 | 清理死代码 | Step 8 | 低风险 |
| 10 | tsc + 端到端验证 | 全部 | — |

---

## 7. 错误处理与状态一致性审计

### 7.1 已发现的数据一致性 gap

| # | 位置 | 问题 | 严重度 | 修复方案 |
|---|------|------|--------|---------|
| 1 | `Ingestion.ts` batchEmbedChunk | LanceDB `table.add()` 非原子——重试时可能写入重复向量 | 高 | 写入前按 viewId 去重（`table.delete` 再 `table.add`），或改用 `table.mergeInsert` |
| 2 | `ContentStore.ts` copyPaperToLibrary | LanceDB 复制失败后 work 留在 `embeddingStatus: "pending"`，无重新 embedding 触发机制 | 高 | 失败时回滚 SQLite 事务，或增加 pending work 重试队列 |
| 3 | `Ingestion.ts` cleanupFailedWork | 三表删除非事务——crash 可留孤儿行 | 中 | 改为单个 `db.transaction()` |
| 4 | `Ingestion.ts` visual embedding | fallback 静默吞错——view 行存在但无 LanceDB 向量，永远不会被 re-embed | 中 | 记录 warn 日志 + 标记 view 为 embed_failed |
| 5 | `IngestionPipeline.ts` onIngested | 回调抛错导致已入库的 work 被误清理 | 中 | 回调包 try/catch，错误不影响入库状态 |
| 6 | `LLM.ts` streaming | 流式 LLM 调用无超时——挂起的流会永久阻塞 | 低 | 加 `AbortSignal.timeout()` |
| 7 | `PaddleOCR.ts` saveImages | 单张图片下载失败导致整篇论文 OCR 失败 | 低 | 图片下载失败时跳过该图，不中断整篇 |

### 7.2 重构中必须保持的错误处理不变量

| 不变量 | 说明 |
|--------|------|
| SQLite 写入原子性 | `writeProjectedToSqlite` 的 works + evidenceObjects + retrievalViews 必须在同一个 `db.transaction()` 内 |
| Semaphore 必释放 | 所有 `sem.acquire()` 必须有对应的 `finally { sem.release() }`——BaseStep 已保证 |
| activeHashes 必清理 | `ingestPaperCore` 的 `finally` 块必须删除 hash——防止进程内永久阻塞 |
| embedQueue 必关闭 | `embedQueue.close()` 必须在所有 push 完成后调用——否则 flusher 永远等待 |
| 失败清理顺序 | LanceDB 清理必须在 SQLite 清理之前（需要 viewId 查找向量） |
| abort 信号传播 | 每个 BaseStep 在 semaphore acquire 后检查 abort，每个 provider 调用前检查 abort |

### 7.3 重构中需要修复的问题

本次重构同步修复 #3（cleanupFailedWork 改事务）和 #5（onIngested 回调包 try/catch）。其余问题记录为后续 issue，不阻塞重构。

---

## 8. 可扩展性审计

### 8.1 新增 provider 的成本

| 类别 | 需要修改的文件数 | 说明 |
|------|-----------------|------|
| Search provider | 3 | 实现文件 + Settings.ts Zod union + ProviderRegistry 注册 |
| Download provider | 3 | 同上 |
| OCR provider | 3 | 同上 |
| PDF source provider | 3-4 | 同上 + 如需跳过 HEAD 验证则改 `skipValidation` |
| FullText HTML publisher | 2 | selectors 文件 + PublisherStrategies.ts |
| FullText API publisher | 5 | 实现 + Settings.ts + types.ts union + PublisherStrategies + ProviderRegistry |

### 8.2 需要改进的扩展性问题

| # | 问题 | 影响 | 修复方案 | 时机 |
|---|------|------|---------|------|
| 1 | `ApiStrategy.providerType` 是闭合 union（`"elsevier_api" \| "springer_api" \| "wiley_tdm"`） | 新增 API fulltext provider 需改 types.ts | 改为从 `FullTextProviderConfig["provider"]` 推导 | 本次重构 |
| 2 | `PdfSourceDispatch.skipValidation` 硬编码 `wiley_tdm` 和 `unpaywall` | 新增需跳过 HEAD 的 provider 需改此函数 | 在 provider config 中加 `skipHeadValidation: boolean` 字段 | 本次重构 |
| 3 | `providersFileSchema` 用 `z.record(z.string(), z.unknown())` | 配置文件错误不会在加载时被捕获 | 改用 typed discriminated union | 后续 |
| 4 | normalize 函数在 ProviderRegistry 中（449 行） | 每加一个 search provider 都要改注册表 | 本次重构迁移到各 Provider 文件 | 本次重构 |

### 8.3 新增处理环节的成本

重构后新增一个处理环节（如"PDF 预处理"或"内容过滤"）：

1. 创建 `Steps/NewStep.ts`（BaseStep 子类）——~30 行
2. 在 `AcquisitionPipeline` 或 `IngestionPipeline` 的 per-paper 流程中插入调用——~5 行
3. 如需 semaphore，在 config 中加一个 `newStepConcurrency` 字段

不需要改 BaseStep、Result.ts、OnlineSearch 或任何 Route。

---

## 9. 验证

- `yarn tsc --noEmit` 零错误
- 手动 online search query：确认 fulltext + PDF 两条路径正常
- 观察日志：Paper A 入库时 Paper B 仍在下载（流式重叠生效）
- 观察日志：`[resolve-url] Fallback: ...` 和 `[download] Fallback: ...` 错误轨迹
- Deep Research `searchAndIngestPapers` 正常
- Papers route 本地上传正常
- Zotero 导入正常
- cleanupFailedWork 事务化验证：模拟 embed 失败，确认三表原子清理
- onIngested 回调异常验证：模拟回调抛错，确认 work 不被误清理

---

## 10. 未来扩展（不在本次范围）

| 方向 | 说明 | 何时做 |
|------|------|--------|
| 现有 Dispatch 改 runWithFallback | PdfSourceDispatch / DownloadDispatch / FullTextExtractor 内部的 for+try/catch 替换为 runWithFallback | 本次重构稳定后 |
| Embed 管线独立 | 从 IngestionPipeline 拆出 EmbedPipeline，支持独立重跑 | 需要 re-embed 功能时 |
| 进度可观测性 | BaseStep timing 数据聚合为 per-paper 瀑布图 | 前端开发时 |
