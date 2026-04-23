# Lib/ 重组 + Type 文件整理 设计文档

> 日期：2026-04-23
> 状态：设计完成，执行中
> 分支：`refactor/lib-reorganization`

## 1. 问题定义

`src/Lib/` 49 个文件零子目录，横跨 8+ 不相关领域（PDF 处理、LLM 工具、HTTP 基建、日志、管线框架、检索逻辑、并发工具），导航困难，领域边界不可见。Type 文件分散：ambient `.d.ts` 混在 Lib/、Zod schema 放在 Lib/ 被 Types/ 反向引用、Provider type 文件命名不一致。

成功标准：
1. Lib/ 只留跨层基础设施，领域文件归属到对应 Provider/Service
2. Type 文件有清晰分类策略
3. 依赖方向 `Lib/ ← Providers/ ← Services/ ← Routes/` 零违规
4. `tsc --noEmit` 零错误

## 2. 调研发现

### 2.1 归属分析

对 49 个 Lib/ 文件按实际消费者分类（基于 307 条 `@/Lib/` import 的全量分析）：

- **跨层基建（真正属于 Lib/）**：~16 个（Logger 56 次引用、ApiError 26 次、HttpClient 26 次…）
- **搜索领域（Search providers 专用）**：QueryBuilder(5)、SearchHelpers(5)、DomainUtils(7)
- **检索领域（Query services 专用）**：Evidence(5)、CandidateFusion(1)、RRF(2)、OnlineFilter(1)
- **PDF/OCR 领域（OCR providers 专用）**：PdfTextExtractor(1)、PdfRenderPool(1)、ImagePreprocess(4)、OnnxSessionManager(1)、MarkdownToRegions(3)、OcrMetadataAnnotator(3)、PdfRenderWorker(worker entry)
- **HTML（FullText providers 专用）**：HtmlContentExtractor(1)
- **LLM 工具（DR 专用）**：LlmHelpers(1)、ContextCompression(1)
- **管线框架（Services 编排层）**：Tracer(26)、SSE(12)、BaseStep(10)、ProgressReporter(9)、TaskRegistry(6)、PipelineConstants(5)、PipelineContext(2)

发现：49 个文件里只有 ~16 个是真正跨层基建。其余 33 个有明确的领域归属。

### 2.2 方案对比

三种方案：A) 纯子目录、B) 领域外迁、C) 混合。选定 **C（混合）**：

| | A: 纯子目录 | B: 领域外迁 | **C: 混合** |
|---|------------|-----------|--------|
| 做法 | 全留 Lib/，加子目录 | 领域文件移到所属层 | 外迁领域文件 + Lib/ 加 Pipeline/ 子目录 |
| 改动量 | ~307 import 全改 | ~100 import | ~150 import |
| 符合原则 #4 | 不符合 | 完全符合 | 基本符合 |
| Lib/ 文件数 | 49（不变） | ~16 | 25 + Pipeline/(7) |

### 2.3 依赖验证

对每个拟迁移文件做了完整的依赖方向验证（own imports + importers），确认：
- 17 个文件 SAFE
- 1 个 UNSAFE（ChunkFilter，被 ObjectProjection 阻断）
- 发现 ContextCompression 当前在 Lib/ 却 import `@/Providers/LLM` → 已违规，迁移修正

Co-move 约束：
- Evidence + CandidateFusion 必须原子搬迁
- PdfTextExtractor + ImagePreprocess 必须原子搬迁
- PdfRenderPool + PdfRenderWorker 必须原子搬迁

### 2.4 Type 文件分析

| 类别 | 现状 | 问题 |
|------|------|------|
| Zod schemas (Types/) | 7 个文件 | ✅ 正确 |
| Provider types.ts | 8 个 co-located | ✅ 正确（LLM/Types.ts 大写不一致除外） |
| Ambient .d.ts | pino-roll.d.ts 在 Lib/ | ❌ 不该在 Lib/ |
| Zod schemas in Lib/ | ProgressReporter 3 个 exported schema | ❌ 被 Types/Query.ts 引用，造成反向依赖 |
| 实现耦合类型 | 33 个 export type/interface | ✅ TS 标准实践，import type tree-shakes |

## 3. 设计讨论过程

### 3.1 方案选择：混合 vs 纯子目录

用户认同方案 C（混合），理由：领域文件在 Lib/ 就是放错了地方，子目录只是把它从一个错误位置移到另一个错误位置。Lib/ 从 49 → ~25 后都是真正通用基础设施。

### 3.2 ChunkFilter 处置

ChunkFilter 被 ObjectProjection（Lib/）import，移到 Services/Query/ 会违反依赖方向。讨论两种方案：(a) 留 Lib/，(b) 连同 ObjectProjection 一起搬。用户选择 (a) 留 Lib/——纯函数零 I/O 零状态，放 Lib/ 合理。

### 3.3 Pipeline/ 子目录

Lib/ 剩 32 个文件中，管线框架 7 个文件形成最大的内聚组（~70 import）。用户确认建 Pipeline/ 子目录。Logger 不入 Pipeline/（被全项目依赖，属于更基础的层）。

### 3.4 Type 策略

用户指出 pino-roll.d.ts 就是 type 文件不该在 Lib/。分析后确认 3 处 type 问题：

1. `pino-roll.d.ts` → `Types/pino-roll.d.ts`（.ts vs .d.ts 扩展名自然区分）
2. ProgressReporter Zod schemas → 提取到 `Types/Progress.ts`，消除 Types/ → Lib/ 反向依赖
3. `Providers/LLM/Types.ts` → `types.ts`（Windows 两步 rename）

实现耦合类型（Tracer interface、SseWriter type 等）留原处——co-location 是 TS 标准实践，import type 已处理 tree-shaking。

## 4. 设计方案

### 4.1 文件迁移表

| # | 文件 | 来源 | 目标 | 约束 |
|---|------|------|------|------|
| 1 | QueryBuilder.ts | Lib/ | Providers/Search/ | — |
| 2 | SearchHelpers.ts | Lib/ | Providers/Search/ | — |
| 3 | DomainUtils.ts | Lib/ | Providers/Search/ | — |
| 4 | Evidence.ts | Lib/ | Services/Query/ | 与 #5 原子搬 |
| 5 | CandidateFusion.ts | Lib/ | Services/Query/ | 与 #4 原子搬 |
| 6 | RRF.ts | Lib/ | Services/Query/ | — |
| 7 | OnlineFilter.ts | Lib/ | Services/Online/ | — |
| 8 | PdfTextExtractor.ts | Lib/ | Providers/OCR/ | 与 #9 原子搬；修 ./PipelineConstants → @/Lib/Pipeline/PipelineConstants |
| 9 | ImagePreprocess.ts | Lib/ | Providers/OCR/ | 与 #8 原子搬 |
| 10 | PdfRenderPool.ts | Lib/ | Providers/OCR/ | 与 #11 原子搬 |
| 11 | PdfRenderWorker.ts | Lib/ | Providers/OCR/ | Worker entry，与 #10 原子搬 |
| 12 | OnnxSessionManager.ts | Lib/ | Providers/OCR/ | — |
| 13 | MarkdownToRegions.ts | Lib/ | Providers/OCR/ | — |
| 14 | OcrMetadataAnnotator.ts | Lib/ | Providers/OCR/ | — |
| 15 | HtmlContentExtractor.ts | Lib/ | Providers/FullText/ | — |
| 16 | LlmHelpers.ts | Lib/ | Services/Query/DeepResearch/ | — |
| 17 | ContextCompression.ts | Lib/ | Services/Query/DeepResearch/ | 修复现有 Lib/→Providers/ 违规 |
| 18 | Tracer.ts | Lib/ | Lib/Pipeline/ | — |
| 19 | SSE.ts | Lib/ | Lib/Pipeline/ | — |
| 20 | BaseStep.ts | Lib/ | Lib/Pipeline/ | — |
| 21 | ProgressReporter.ts | Lib/ | Lib/Pipeline/ | 提取 Zod schemas 到 Types/Progress.ts；修 ./Logger → @/Lib/Logger |
| 22 | TaskRegistry.ts | Lib/ | Lib/Pipeline/ | — |
| 23 | PipelineConstants.ts | Lib/ | Lib/Pipeline/ | — |
| 24 | PipelineContext.ts | Lib/ | Lib/Pipeline/ | — |
| 25 | pino-roll.d.ts | Lib/ | Types/ | Ambient 声明 |
| 26 | Types.ts | Providers/LLM/ | → types.ts | 大小写 rename（Windows 两步） |

### 4.2 最终目录结构

```
src/
├── Lib/                              # 跨层基础设施（25 文件 + 1 子目录）
│   ├── Pipeline/                     # 管线执行框架（7）
│   │   ├── Tracer.ts
│   │   ├── SSE.ts
│   │   ├── BaseStep.ts
│   │   ├── ProgressReporter.ts
│   │   ├── TaskRegistry.ts
│   │   ├── PipelineConstants.ts
│   │   └── PipelineContext.ts
│   ├── Logger.ts, SplitTransport.ts  # 日志
│   ├── ApiError.ts, Result.ts        # 错误
│   ├── HttpClient.ts, Browser.ts, UrlValidation.ts, RequestLogger.ts  # 网络
│   ├── Retry.ts, Semaphore.ts, BoundedQueue.ts, Concurrency.ts       # 并发
│   ├── Validator.ts, HtmlParser.ts, ObjectProjection.ts               # 工具
│   ├── ChunkFilter.ts, LanguageDetect.ts
│   ├── ProviderRegistry.ts, EmbeddingTableRouter.ts                   # 注册
│   ├── PresetLoader.ts, ModelCapabilities.ts, DomainProviderMatrix.ts # 配置
│   └── Daemon.ts, DaemonClient.ts                                     # Daemon
├── Providers/
│   ├── Search/
│   │   ├── QueryBuilder.ts           # ← from Lib/
│   │   ├── SearchHelpers.ts          # ← from Lib/
│   │   ├── DomainUtils.ts            # ← from Lib/
│   │   └── ... (existing providers)
│   ├── OCR/
│   │   ├── PdfTextExtractor.ts       # ← from Lib/
│   │   ├── PdfRenderPool.ts          # ← from Lib/
│   │   ├── PdfRenderWorker.ts        # ← from Lib/
│   │   ├── ImagePreprocess.ts        # ← from Lib/
│   │   ├── OnnxSessionManager.ts     # ← from Lib/
│   │   ├── MarkdownToRegions.ts      # ← from Lib/
│   │   ├── OcrMetadataAnnotator.ts   # ← from Lib/
│   │   └── ... (existing providers)
│   ├── FullText/
│   │   ├── HtmlContentExtractor.ts   # ← from Lib/
│   │   └── ... (existing)
│   └── LLM/
│       ├── types.ts                  # ← renamed from Types.ts
│       └── ...
├── Services/
│   ├── Query/
│   │   ├── Evidence.ts               # ← from Lib/
│   │   ├── CandidateFusion.ts        # ← from Lib/
│   │   ├── RRF.ts                    # ← from Lib/
│   │   ├── DeepResearch/
│   │   │   ├── LlmHelpers.ts         # ← from Lib/
│   │   │   ├── ContextCompression.ts  # ← from Lib/
│   │   │   └── ... (existing)
│   │   └── ... (existing)
│   └── Online/
│       ├── OnlineFilter.ts           # ← from Lib/
│       └── ... (existing)
├── Types/
│   ├── pino-roll.d.ts                # ← from Lib/
│   ├── Progress.ts                   # NEW: Zod schemas from ProgressReporter
│   └── ... (existing 7 files)
└── DB/
```

### 4.3 Type 策略

| 类别 | 策略 | 理由 |
|------|------|------|
| Zod schemas | 必须在 Types/ | CLAUDE.md 原则 |
| Ambient .d.ts | Types/ | 扩展名区分，不值得建 @types/ |
| Provider 契约类型 | co-located types.ts | 标准实践 |
| 实现耦合类型 | 留在实现文件 | import type tree-shakes |

## 5. 实施路线图

### Phase 1: 文件物理搬迁（~26 git mv）
安全快照：commit BEFORE 更新 import，确保仓库可回滚。

### Phase 2: Import 路径更新（~150 条替换）
- 外迁文件：`@/Lib/X` → `@/Providers/Y/X` 或 `@/Services/Y/X`
- Pipeline 文件：`@/Lib/X` → `@/Lib/Pipeline/X`
- 修复搬迁文件内部的相对路径
- 创建 `Types/Progress.ts`，更新 ProgressReporter + Types/Query.ts 的引用

### Phase 3: 验证
- `tsc --noEmit` 零错误
- grep 确认无残留旧路径

## 6. 开放问题

1. ChunkFilter + ObjectProjection 暂留 Lib/。如果后续需要搬，ObjectProjection → Services/Ingestion/ 是自然归属，此时 ChunkFilter 可跟随或留 Lib/（被两个 Service 引用）。

## 7. 信息来源

**代码库**：全量 import grep（307 条 `@/Lib/` 引用）+ 逐文件依赖方向验证
**历史决策**：2026-03-17 结构重构（"不改目录结构"限定于该次重构 scope）；2026-03-18 前端选型（Types/ 为唯一类型来源）
