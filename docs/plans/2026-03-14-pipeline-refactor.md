# Pipeline Architecture Refactor — BaseStep + Semaphore + Backpressure

**日期**: 2026-03-14
**状态**: 计划中
**前置**: Phase 6 完成，质量修复完成，设置系统重构完成

## Context

对比 Gemini-Subtitle-Pro (`src/services/generation/pipeline/`) 的管线架构后，paper-qa-ui 的 online ingestion pipeline 有以下问题：

1. **无正式阶段抽象** — download/OCR/embed 都是内联代码，计时、错误处理、降级日志散装
2. **embed 累加器无反压** — worker 无限 push，embedding API 慢时可能 OOM
3. **worker 循环手写** — `nextIdx` + `workerPromises[]` + 二次 await，脆弱
4. **进度反馈粗粒度** — 整个下载阶段 2-3 条 SSE

### 保留不改

- **Stall detection** — 吞吐恢复机制（检测所有 worker 卡在慢 OCR 时增发 worker），Semaphore 不替代它
- **全阶段并行** — 多篇论文同时在不同阶段推进（A 在 OCR，B 在下载，C 在 resolve）
- Provider-agnostic fan-out、LLM filter、`withRetry`

## 并发模型

```
                    ┌─ resolveUrl ─┐    ┌─ download ─┐    ┌─ OCR+SQLite ─┐
ranked papers ──→  │  (无限制)     │→  │ downloadSem │→  │   ocrSem     │→ embedQueue.push()
  (all at once)    └──────────────┘    └─────────────┘    └──────────────┘
                                                                              ↓
                                                              embedFlusher (BoundedQueue.waitForDrain)
                                                                              ↓
                                                                      batchEmbedChunk()
```

- **所有论文同时进入管线**（`pMap(ranked, fn, { concurrency: high })`）
- 每篇论文独立推进三个 step，**不等其他论文**
- 每个 step 有独立 **Semaphore** 控制该阶段的并发上限
- **唯一跨论文等待点**：embed 批处理（`BoundedQueue` 攒够 N 条或管线结束时 flush）
- **Stall detection** 保留：检测到无进度时 `ocrSem.max++` 扩容

### 和现有设计的区别

| | 现在 | 重构后 |
|---|------|--------|
| 并发控制 | worker 数量（3→6） | per-step Semaphore（resolve 无限、download 3、OCR 3） |
| 任务分发 | `nextIdx++` 共享计数器 | `pMap` 自动分发 |
| embed 反压 | 无（accumulator 无上限） | `BoundedQueue`（满了 worker await） |
| embed flush 触发 | `setTimeout(100)` 轮询 | `waitForDrain()` 事件驱动 |
| 进度 | 2-3 条粗粒度 SSE | per-paper per-step SSE |
| 计时 | 手动 `Date.now()` 散装 | `BaseStep.run()` 统一采集 |
| 错误处理 | try/catch + skip | `BaseStep.getFallback()` 标准化 |

## 分层设计

### Layer 1: 基础设施 `src/Lib/`

- **`Semaphore.ts`**（~30 行）— `acquire()/release()`，`max` public（stall detector 可扩容）
- **`BoundedQueue.ts`**（~50 行）— `pushBatch()`（反压）、`waitForDrain()`（事件驱动）、`close()`
- **`BaseStep.ts`**（~70 行）— `execute()`（抽象）、`getSemaphore()`、`getFallback()`，`run()` 统一 semaphore/timing/progress/fallback

### Layer 2: Steps `src/Services/Ingestion/Steps/`

| Step | 输入 | 输出 | Semaphore |
|------|------|------|-----------|
| `ResolveUrlStep` | `NormalizedPaper` | `string (pdfUrl)` | 无 |
| `DownloadStep` | `{ paper, pdfUrl }` | `{ workId, filePath }` | `downloadSem`（默认 3） |
| `IngestStep` | `{ paper, workId, filePath }` | `PendingEmbedding[]` | `ocrSem`（默认 3，stall 可扩容） |

### Layer 3: `OnlineSearch.ts` 重写（324→~200 行）

- `pMap(ranked, fn, { concurrency: 50 })` 所有论文同时入管线
- 每篇论文内部 step 串行（resolve→download→OCR），但跨论文全并行
- Semaphore 在 step 内部自动 acquire/release，限制每阶段并发
- `BoundedQueue` 替代 `embedAccumulator` + `setTimeout(100)` 轮询
- Stall detection 保留：`ocrSem.max++` 扩容

## 文件清单

| 文件 | 操作 | 行数 |
|------|------|------|
| `src/Lib/Semaphore.ts` | 新建 | ~30 |
| `src/Lib/BoundedQueue.ts` | 新建 | ~50 |
| `src/Lib/BaseStep.ts` | 新建 | ~70 |
| `src/Services/Ingestion/Steps/ResolveUrlStep.ts` | 新建 | ~25 |
| `src/Services/Ingestion/Steps/DownloadStep.ts` | 新建 | ~30 |
| `src/Services/Ingestion/Steps/IngestStep.ts` | 新建 | ~35 |
| `src/Services/Online/OnlineSearch.ts` | 重写 | 324→~200 |
| `src/Services/Ingestion/Ingestion.ts` | 精简 | 保留核心函数 |
| `package.json` | +依赖 | `p-map` |

不改：`SearchDispatch.ts`、`OnlineFilter.ts`、`Retry.ts`
微调：`QueryExecutor.ts`（传 AbortSignal + 收 timings）

## 验证

```bash
yarn add p-map
npx tsc --noEmit
npx tsx scripts/test-e2e-query.ts
# 检查：per-paper SSE、console per-step timing、embed 不轮询、stall 扩容日志
```
