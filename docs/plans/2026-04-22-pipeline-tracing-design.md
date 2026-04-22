# Pipeline Tracing 设计文档

> 日期：2026-04-22
> 状态：设计完成，待实施
> 前置依赖：无（独立于前端开发）

## 1. 问题定义

CiteMine 的查询管线（尤其 online/hybrid 模式）耗时 60-240s 且不稳定，但缺乏结构化的诊断手段。现有 5 层 timing 数据散落在不同位置、互不连通、多数不暴露：

| 层 | 位置 | 数据 | 暴露 |
|---|---|---|---|
| 查询阶段 | `PipelineContext.timings` | planning / retrieval / reranking / answering 等 6 个阶段耗时 | 仅写入 DB `queries.timings`，SSE 不发 |
| 论文获取 | `AcquisitionPipeline.trace` | 每篇论文的 provider fallback 链 + 每步耗时 + 成功/失败 | 仅写入 DB `works.acquisition_trace`，无 API 暴露 |
| 入库 | `Ingestion.timings` | hash / ocr / projection / sqlite 分阶段耗时 | 返回值存在但被丢弃（IngestionPipeline 只取总 durationMs） |
| BaseStep | `StepResult.durationMs` | 含 semaphore 等待时间的总耗时 | 仅日志，不区分排队 vs 执行 |
| DR Agent | `AgentLoopStats.stepTimings` | 每步 LLM 调用耗时 + token 用量 | `dr_agent_done` SSE 但不持久化 |

**目标**：构建统一 tracing 系统，使开发者和 agent 都能诊断各步骤耗时、成功率、fallback 事件，用于性能瓶颈分析和优化决策。

**双消费者**：
1. **人**：瀑布图（Chrome Trace Event Format → Perfetto UI）
2. **Agent**：结构化 JSON（span 树 + 预计算统计摘要）→ 读取后直接分析瓶颈、给优化建议

## 2. 调研发现

### 2.1 LLM/RAG 管线 tracing 业界方案

| 方案 | 定位 | 数据模型 | 插桩方式 | 语言 |
|------|------|---------|---------|------|
| LangSmith | 商业 SaaS | Run Tree（嵌套 run） | `@traceable` 装饰器 + 环境变量 | Python |
| Langfuse | 开源可自建 | OTel Span → Observation（Span/Generation/Event） | `startActiveObservation()` + OTel | TS/Python |
| Arize Phoenix | 开源 | OpenInference（OTel 扩展，10 种 span kind） | `register(auto_instrument=True)` | Python |
| Haystack | 框架内置 | OTel Span + LoggingTracer | `Tracer.trace()` 上下文管理器 | Python |
| paper-qa | 竞品 | `[Profiling] name | elapsed | version` 日志 | 手动 `time.time()` | Python |
| OpenInference | 语义规范 | 10 种 span kind + 属性命名规范 | N/A（规范） | N/A |

**共性模式**：所有方案的核心抽象一致——Span 树 + Span Kind 分类 + 属性 KV + 环境变量开关。

**关键来源**：
- [LangSmith Observability Docs](https://docs.langchain.com/langsmith/observability)
- [Langfuse TypeScript SDK Guide](https://langfuse.com/docs/sdk/typescript/guide)
- [Haystack Tracing Docs](https://docs.haystack.deepset.ai/docs/tracing)
- [OpenInference Semantic Conventions](https://arize-ai.github.io/openinference/spec/semantic_conventions.html)
- [Arize Phoenix GitHub](https://github.com/Arize-ai/phoenix)

### 2.2 CiteMine 管线的特殊性

| 特性 | 业界假设 | CiteMine 实际 |
|------|---------|--------------|
| 并行模式 | 串行 chain（LLM→retrieval→LLM） | per-paper 扇出并行（50 篇同时处理，每篇独立路径） |
| 失败模式 | 报错 | fallback 链（unpaywall→scihub→download→cross_library） |
| 耗时分布 | LLM 调用主导 | 外部 I/O 主导（PDF 下载 1-60s，OCR 5-120s） |
| 运行时间 | 秒级 | 分钟级（online 60-240s，DR 30-60min） |
| 进程模型 | 多服务分布式 | 单进程（不需要 trace context 跨服务传播） |

**结论**：业界方案的瀑布图是串行链条，CiteMine 需要扇出并行 + fallback 的可视化——更像 Chrome Network waterfall 而非 Jaeger trace。

### 2.3 可视化方案选型

Chrome Trace Event Format + Perfetto UI 是最佳选择：

- **格式极简**：`{ph:"X", name, ts, dur, pid, tid, args}`，完整规范见 [Trace Event Format Spec](https://docs.google.com/document/d/1CvAClvFfyA5R-PhYUmn5OOQtYMH4h6I0nSsKchNAySU/preview)
- **二级分组**：`pid` = 阶段分组（可折叠），`tid` = 并行单元（每行一个）→ 天然适合 per-paper 并行
- **零安装**：拖 JSON 文件进 [ui.perfetto.dev](https://ui.perfetto.dev) 即可
- **内置 SQL**：`SELECT name, dur FROM slice WHERE dur > 5000000 ORDER BY dur DESC` → agent 也可以用
- **元事件命名**：`ph:"M"` + `process_name`/`thread_name` 给 pid/tid 起可读名字

来源：[Perfetto External Formats Docs](https://perfetto.dev/docs/getting-started/other-formats)

### 2.4 OTel SDK vs 自建的 trade-off

选择**自建**，理由：

1. **AsyncLocalStorage 冲突**：OTel 的 context propagation 基于 ALS，CiteMine 已有自己的 ALS（`runWithLogContext`），两套 ALS 并存有冲突风险
2. **包依赖**：OTel 最少 5 个 npm 包（sdk-node, api, sdk-trace-node, exporter-*, resources），dev-only 工具不值得
3. **格式适配**：OTel 没有 Chrome Trace Format 原生 exporter，需要自写转换层
4. **tid 映射**：OTel span 模型没有 tid 概念（全靠 parent-child 嵌套），我们需要显式 tid 控制 per-paper 行布局
5. **单进程**：OTel 的核心价值是跨服务 trace propagation，单进程场景 90% 的能力用不上

自建成本低（~200 行），与现有 PipelineContext 无缝集成，直接输出两种目标格式。

## 3. 设计讨论过程

### 3.1 工具选型：OTel vs 自建

用户明确"这是调试用的工具，用户不会看到，如果有成熟工具可以引入"。调研后发现业界成熟工具（LangSmith、Langfuse、Phoenix）全部面向 Python + SaaS/自建服务，唯一有 TypeScript SDK 的 Langfuse 需要 PostgreSQL + ClickHouse。OTel SDK 本身有 TS 支持但存在 ALS 冲突和格式适配问题。

用户确认："自建"。

### 3.2 输出格式

用户补充需求："除了人看，希望 agent 也能读取 timing 数据分析瓶颈然后进行优化"。

结论：输出两份 JSON——
1. `<queryId>.trace.json`：Chrome Trace Event Format，拖进 Perfetto 看瀑布图
2. `<queryId>.trace-analysis.json`：结构化统计摘要，agent 读取后直接分析

### 3.3 可视化方式

用户确认 Perfetto UI 瀑布图效果。用 `pid` 分组管线阶段、`tid` 分组并行单元（每篇论文一行）。通过 `process_name`/`thread_name` 元事件给 pid/tid 起可读名字。

### 3.4 启用方式

用户确认：环境变量（或读 `.env`），如 `TRACE=1`。

## 4. 设计方案

### 4.1 Span 数据模型

```typescript
interface TraceSpan {
  id: string;                    // 唯一标识（uuid 短格式）
  parentId: string | null;       // 父 span（null = root）
  name: string;                  // 操作名
  kind: SpanKind;                // 分类
  startMs: number;               // 相对 trace 起点的毫秒数
  endMs: number | null;          // null = 仍在进行
  status: "ok" | "error" | "degraded";  // degraded = fallback 成功
  attrs: Record<string, unknown>; // 自由 KV 元数据

  // Perfetto 映射
  pid: number;                   // 阶段分组 ID
  tid: number;                   // 并行单元 ID
}

type SpanKind = "chain" | "llm" | "retriever" | "reranker" | "embedding" | "tool";
```

### 4.2 Tracer 核心 API

```typescript
// Lib/Tracer.ts  ~150 行

interface Tracer {
  /** 开始一个 span，返回 SpanHandle 用于结束和添加属性 */
  startSpan(name: string, opts: {
    kind: SpanKind;
    parentId?: string;
    pid?: number;
    tid?: number;
    attrs?: Record<string, unknown>;
  }): SpanHandle;

  /** 获取所有 span（用于导出） */
  getSpans(): TraceSpan[];

  /** 导出为 Perfetto JSON */
  exportPerfetto(): object[];

  /** 导出为分析摘要 JSON */
  exportAnalysis(): TraceAnalysis;
}

interface SpanHandle {
  readonly id: string;
  setAttr(key: string, value: unknown): void;
  setStatus(status: "ok" | "error" | "degraded"): void;
  end(): void;
}

/** 环境变量检查 */
function isTracingEnabled(): boolean;

/** 全局 trace 实例（TRACE=1 时真实，否则 no-op） */
function getTracer(traceId: string): Tracer;

/** No-op tracer（TRACE 未启用时零开销） */
const nullTracer: Tracer;
```

**No-op 模式**：`TRACE` 未启用时所有 API 返回空操作对象，零运行时开销。

### 4.3 pid/tid 分配方案

```typescript
// 固定 pid 分配（管线阶段）
const PID = {
  PIPELINE: 1,      // 顶层阶段序列：planning → retrieval → reranking → answering
  SEARCH: 2,        // 搜索 provider 并行：PubMed / S2 / CrossRef / OpenAlex
  ACQUISITION: 3,   // 论文获取：per-paper 并行，每篇含 fallback 链
  INGESTION: 4,     // 入库处理：per-paper 并行，hash → ocr → projection → sqlite → embed
  DR_AGENTS: 5,     // Deep Research：per-agent 并行
} as const;

// tid 动态分配
// - PID.PIPELINE: tid=1（单行，所有阶段顺序排列）
// - PID.SEARCH: tid 按 provider 分配（1=PubMed, 2=S2, ...）
// - PID.ACQUISITION: tid 按 paper 动态递增（每篇论文占一行）
// - PID.INGESTION: tid 复用 acquisition 的 paper → tid 映射
// - PID.DR_AGENTS: tid 按 agent 角色分配（1=Coordinator, 2=Researcher, ...）
```

### 4.4 完整事件清单（逐代码确认）

以下逐文件对照源码列出**所有 span**。每个 span 标注：数据来源（✅ 已有 / 🆕 新增）、代码位置、采集的 attrs。

---

#### PID=1 PIPELINE — 查询主线程（tid=1，顺序排列）

**来源**：`QueryExecutor.ts` L88-307 的 `ctx.startTimer/stopTimer` 调用。
**插桩方式**：扩展 `PipelineContext.startTimer/stopTimer` 内部同时操作 span，**调用方零改动**。

| # | span name | kind | 数据来源 | 代码位置 | attrs |
|---|-----------|------|---------|---------|-------|
| 1 | `planning` | llm | ✅ `ctx.startTimer("planning")` L88 | QueryExecutor L88-118 | model, plannerTokens, rewriteCount, coreEntities |
| 2 | `early_fts` | retriever | 🆕 | QueryExecutor L108-113 | queryCount:1, resultCount |
| 3 | `early_ann` | retriever | 🆕 | QueryExecutor L101-106 | queryCount:1, resultCount, degraded?(catch→true) |
| 4 | `retrieval` | chain | ✅ `ctx.startTimer("retrieval")` L130 | QueryExecutor L130-176 | — (容器 span，子 span 拆开) |
| 4a | `expanded_fts` | retriever | 🆕 | QueryExecutor L139 | queryCount(keyphrases.length), resultCount, hasCoreEntities |
| 4b | `expanded_ann` | retriever | 🆕 | QueryExecutor L145 | queryCount(rewrites.length), resultCount, degraded? |
| 4c | `entity_fts` | retriever | 🆕 | QueryExecutor L159 | entities, resultCount |
| 4d | `rrf_fuse` | chain | 🆕 | QueryExecutor L167 | inputListCount, weights, outputCount |
| 4e | `fill_content` | tool | 🆕 | QueryExecutor L168 | candidateCount |
| 4f | `filter_short_chunks` | chain | 🆕 | QueryExecutor L169 | inputCount, outputCount, droppedCount |
| 4g | `apply_filters` | chain | 🆕 | QueryExecutor L171 | inputCount, outputCount, relaxed?(bool) |
| 5 | `online_search` | chain | ✅ `ctx.startTimer("online_search")` L184 | QueryExecutor L182-188 | — (容器 span，内部由 PID=2/3/4 细分) |
| 6 | `retrieval_expanded` | chain | ✅ `ctx.startTimer("retrieval_expanded")` L193 | QueryExecutor L193-200 | candidateCount |
| 7 | `candidate_fusion` | chain | 🆕 | QueryExecutor L225 | inputCount, outputCount |
| 8 | `reranking` | reranker | ✅ `ctx.startTimer("reranking")` L236 | QueryExecutor L236-249 | inputCount, outputCount, degraded?(catch→true), model |
| 9 | `blending` | chain | 🆕 | QueryExecutor L256 | inputCount, topN |
| 10 | `evidence_build` | chain | 🆕 | QueryExecutor L262-268 | evidenceCount, fallbackCount |
| 11 | `answering` | llm | ✅ `ctx.startTimer("answering")` L278 | QueryExecutor L278-306 | model, answerLength, streamDuration |

**事件（非 duration span）**：

| # | event name | 触发条件 | attrs |
|---|-----------|---------|-------|
| E1 | `fts_only_degradation` | `isReindexRequired()` L64 | reason:"reindex_in_progress" |
| E2 | `reranker_degradation` | rerank catch L240 | reason, error |
| E3 | `no_evidence` | localCandidates.length===0 L206 | searchMode |
| E4 | `abort` | signal.aborted | elapsedMs |

---

#### PID=2 SEARCH — 在线搜索 provider 并行

**来源**：`Operations.ts` L54-100 的 `streamSearchProviders` + `enrichPapers` + `rerankerScoring`。
**插桩方式**：在 `streamSearchProviders` 的 per-provider callback 和 `searchOnly` 的各阶段加 span。

| # | span name | kind | tid | 数据来源 | 代码位置 | attrs |
|---|-----------|------|-----|---------|---------|-------|
| 1 | `search:{providerName}` | retriever | 按 provider 递增 | 🆕 callback in streamSearchProviders | Operations L68-71 | query(plan.keyphrases), resultCount, novelCount |
| 2 | `search:s2_recommendations` | retriever | 独立 tid | 🆕 | Operations L82-100 | seedCount, resultCount |
| 3 | `enrich` | tool | tid=99（共享行） | 🆕 | Operations L102-110 | inputCount, enrichedCount |
| 4 | `reranker_scoring` | reranker | tid=99 | 🆕 | Operations L112-130 | inputCount, model, durationMs, minScore, medianScore, maxScore |
| 5 | `search_deadline` | event | — | 🆕 | Operations L74 | deadline_ms, resolved_count, total_count |

**事件**：

| # | event name | 触发条件 | attrs |
|---|-----------|---------|-------|
| E5 | `search_timeout` | Promise.race deadline L74 | resolvedProviders, totalProviders, deadlineMs |
| E6 | `s2_recommendations_skip` | seedPapers 不足 | reason |

---

#### PID=3 ACQUISITION — 论文获取（per-paper 并行，每篇一行）

**来源**：`AcquisitionPipeline.ts` L98-196 的 `processPaper` + 现有 `trace: AcquisitionTraceEntry[]`。
**插桩方式**：在 `processPaper` 内，每个 fallback 步骤前后加 span。现有 `trace[]` 数据可直接转为 span 属性。

每篇 paper 分配唯一 `tid`（从 1 递增），**同一 paper 的 fallback 尝试在同一 tid 上顺序排列**。

| # | span name | kind | 数据来源 | 代码位置 | attrs |
|---|-----------|------|---------|---------|-------|
| 1 | `dedup_check` | tool | 🆕 | AcquisitionPipeline L109-113 | doi, fingerprint, result:("skip"\|"new") |
| 2 | `fulltext:{source}` | tool | ✅ trace[].provider L134 | AcquisitionPipeline L126-145 | paperId, paperTitle(前50字), success, error?, durationMs |
| 3 | `cross_library` | tool | ✅ trace[].provider L155 | AcquisitionPipeline L149-163 | doi, contentHash, success |
| 4 | `download` | tool | ✅ trace[].provider L176/190 | AcquisitionPipeline L169-191 | paperId, success, error?, durationMs |
| — | `sem_wait:fulltext` | tool | 🆕 | BaseStep.run (fullTextStep) L57-59 | waitMs（acquire 到 execute 的间隔） |
| — | `sem_wait:download` | tool | 🆕 | BaseStep.run (downloadStep) L57-59 | waitMs |

**事件**：

| # | event name | 触发条件 | attrs |
|---|-----------|---------|-------|
| E7 | `paper_skipped_dedup` | findExistingWork 命中 L110 | doi, fingerprint |
| E8 | `paper_fallback_metadata` | 所有获取方式失败 L192 | paperId, paperTitle, triedProviders[] |
| E9 | `stall_detected` | downloadStallDetector interval L64-68 | newConcurrency, stalledSeconds |

---

#### PID=4 INGESTION — 入库处理（per-paper 并行，tid 复用 acquisition 的映射）

**来源**：
- `Ingestion.ts` L62-164 的 `ingestPaperCore` timings（hash/ocr/projection/sqlite）— ✅ **已有但被丢弃**
- `Ingestion.ts` L171-275 的 `ingestFromFullText` timings（hash/convert/projection/sqlite）— ✅ **已有但被丢弃**
- `IngestionPipeline.ts` L308-363 `runFullTextPath` / L365-408 `runPdfOcrPath` — BaseStep.durationMs
- `IngestionPipeline.ts` L245-262 `runEmbedFlusher` — embed 批次

**插桩方式**：将 `ingestCoreResult.timings` 和 `ingestFromFullText.timings` 传播到 `PipelineResult`（当前只传 `ingestMs`），转为子 span。

| # | span name | kind | 路径 | 数据来源 | attrs |
|---|-----------|------|------|---------|-------|
| 1 | `hash` | tool | PDF+fulltext | ✅ timings["hash"] | contentHash, isDuplicate, durationMs |
| 2 | `ocr` | tool | PDF only | ✅ timings["ocr"] | pages(regions.length), cacheHit(bool), ocrProvider, durationMs |
| 3 | `convert` | tool | fulltext only | ✅ timings["convert"] | regionCount, durationMs |
| 4 | `projection` | tool | PDF+fulltext | ✅ timings["projection"] | objectCount, viewCount, durationMs |
| 5 | `sqlite` | tool | PDF+fulltext | ✅ timings["sqlite"] | rowCount(objects+views), durationMs |
| 6 | `embed_enqueue` | tool | 两路径 | 🆕 | pendingCount, queueLength |
| 7 | `embed_flush` | embedding | embedFlusher | 🆕 | batchSize, batchIndex, durationMs |

**事件**：

| # | event name | 触发条件 | attrs |
|---|-----------|---------|-------|
| E10 | `duplicate_skipped` | contentHash 命中 L82/L209 | workId, contentHash |
| E11 | `inflight_duplicate` | activeHashes 命中 L89/L218 | workId, activeWorkId |
| E12 | `ocr_cache_hit` | getOcrCache 命中 L99 | contentHash, regionCount |
| E13 | `embed_flusher_error` | batchEmbedChunk 失败 L252 | error |
| E14 | `stall_ocr` | IngestionPipeline stallDetector L104 | newConcurrency |
| E15 | `zero_regions` | projected.length===0 L125/L236 | workId, pdfPath |
| E16 | `quota_reached` | ingestedCount >= targetIngested L116 | target, current |

---

#### PID=5 DR_AGENTS — Deep Research（per-agent 并行）

**来源**：`AgentLoop.ts` 的 `AgentLoopStats.stepTimings[]`。
**插桩方式**：在 `AgentLoop.run()` 的 step 循环中，每步 LLM 调用生成 span。

| # | span name | kind | tid | 数据来源 | attrs |
|---|-----------|------|-----|---------|-------|
| 1 | `dr:{role}` | chain | 按角色 | ✅ stats.totalDurationMs | role, totalSteps, totalInputTokens, totalOutputTokens, cachedTokens, estimatedCost, peakUtilization |
| 2 | `dr:{role}:step_{N}` | llm | 同上 | ✅ stepTimings[N] | step, tool(调用的工具名), inputTokens, outputTokens, durationMs |
| 3 | `dr:{role}:compaction` | llm | 同上 | 🆕 | triggerUtilization, beforeTokens, afterTokens, durationMs |

**事件**：

| # | event name | 触发条件 | attrs |
|---|-----------|---------|-------|
| E17 | `dr_tool_call` | agent 调用工具 | role, tool, args_summary |
| E18 | `dr_compaction_triggered` | context 超阈值 | utilization, threshold |
| E19 | `dr_round_N` | Evaluator 触发新一轮 | round, reason(insufficient/retry) |

---

#### 汇总统计

| 类别 | span 数量 | 事件数量 | 数据来源 |
|------|----------|---------|---------|
| PIPELINE 主线程 | 11 span | 4 event | 6 个已有 timer + 5 个新增 |
| SEARCH 并行 | 5 span | 2 event | 全部新增 |
| ACQUISITION per-paper | 4-6 span/paper | 4 event 类型 | 3 个已有 trace entry + 3 个新增 |
| INGESTION per-paper | 6-7 span/paper | 7 event 类型 | 5 个已有 timings（当前被丢弃）+ 2 个新增 |
| DR per-agent | 2+N span/agent | 3 event 类型 | stepTimings 已有 + 3 个新增 |

**典型 online query（搜到 20 篇，获取成功 8 篇）的 span 总量**：
- PIPELINE: 11
- SEARCH: 5（4 providers + enrichment）
- ACQUISITION: ~20×3 = 60（每篇 dedup+fulltext+download）
- INGESTION: ~8×6 = 48（成功的 8 篇各 6 步）
- **总计 ~124 span + ~15 event**

Perfetto 处理这个量级毫无压力（设计支持百万级 span）。

### 4.5 输出格式

#### 4.5.1 Perfetto JSON（`<queryId>.trace.json`）

Chrome Trace Event Format，完整规范见 [spec](https://docs.google.com/document/d/1CvAClvFfyA5R-PhYUmn5OOQtYMH4h6I0nSsKchNAySU/preview)：

```json
{
  "traceEvents": [
    {"ph":"M","pid":1,"name":"process_name","args":{"name":"Pipeline Stages"}},
    {"ph":"M","pid":3,"name":"process_name","args":{"name":"Acquisition (12 papers)"}},
    {"ph":"M","pid":3,"tid":2,"name":"thread_name","args":{"name":"Paper B: Drug X meta-analysis (10.1234/xxx)"}},

    {"ph":"X","pid":1,"tid":1,"name":"planning","cat":"llm","ts":0,"dur":1200000,
     "args":{"model":"deepseek-r1","kind":"llm"}},

    {"ph":"X","pid":3,"tid":2,"name":"unpaywall","cat":"acquisition","ts":1500000,"dur":1200000,
     "args":{"paperId":"w-abc","status":"error","error":"403 Cloudflare","kind":"tool"}},
    {"ph":"X","pid":3,"tid":2,"name":"scihub","cat":"acquisition","ts":2700000,"dur":2300000,
     "args":{"paperId":"w-abc","status":"ok","kind":"tool"}},

    {"ph":"X","pid":4,"tid":2,"name":"ocr","cat":"ingestion","ts":5000000,"dur":12000000,
     "args":{"paperId":"w-abc","pages":12,"provider":"glm-ocr","kind":"tool"}}
  ]
}
```

注意：
- `ts` 单位**微秒**（从 trace 起点计）
- `dur` 单位**微秒**
- `ph:"M"` 是元事件，给 pid/tid 起可读名字
- `ph:"X"` 是 complete event（包含 start + duration）
- `cat` 用于 Perfetto 里的分类过滤
- `args` 里放所有业务元数据

#### 4.5.2 分析摘要 JSON（`<queryId>.trace-analysis.json`）

给 agent 读取的结构化分析数据：

```json
{
  "queryId": "q-123",
  "question": "What are the effects of Drug X on liver function?",
  "searchMode": "online",
  "totalDurationMs": 145000,
  "generatedAt": "2026-04-22T10:30:00Z",

  "stageBreakdown": [
    {"stage": "planning",         "durationMs": 1200,  "pct": 0.8},
    {"stage": "online_search",    "durationMs": 85000, "pct": 58.6},
    {"stage": "retrieval_expanded","durationMs": 800,   "pct": 0.6},
    {"stage": "reranking",        "durationMs": 300,    "pct": 0.2},
    {"stage": "answering",        "durationMs": 3500,   "pct": 2.4}
  ],

  "slowestSpans": [
    {"name": "ocr",        "pid": 4, "tid": 5, "durationMs": 25000, "paper": "Paper E: ..."},
    {"name": "download",   "pid": 3, "tid": 8, "durationMs": 18000, "paper": "Paper H: ..."},
    {"name": "ocr",        "pid": 4, "tid": 3, "durationMs": 15000, "paper": "Paper C: ..."}
  ],

  "acquisitionSummary": {
    "totalPapers": 12,
    "successCount": 9,
    "failureCount": 3,
    "byProvider": [
      {"provider": "fulltext:pmc",     "attempts": 12, "successes": 5, "avgMs": 800},
      {"provider": "fulltext:unpaywall","attempts": 7,  "successes": 2, "avgMs": 1500},
      {"provider": "download:scihub",   "attempts": 5,  "successes": 2, "avgMs": 3200},
      {"provider": "cross_library",     "attempts": 3,  "successes": 3, "avgMs": 10}
    ],
    "fallbackEvents": [
      {"paper": "Paper B", "chain": ["unpaywall:❌ 403", "scihub:✅ 2.3s"]},
      {"paper": "Paper D", "chain": ["unpaywall:❌ timeout", "scihub:❌ 404", "FAILED"]}
    ]
  },

  "ingestionSummary": {
    "totalPapers": 9,
    "avgOcrMs": 12000,
    "avgEmbedMs": 1500,
    "byPhase": [
      {"phase": "hash",       "avgMs": 5,    "totalMs": 45},
      {"phase": "ocr",        "avgMs": 12000, "totalMs": 108000},
      {"phase": "projection", "avgMs": 250,   "totalMs": 2250},
      {"phase": "sqlite",     "avgMs": 100,   "totalMs": 900},
      {"phase": "embed",      "avgMs": 1500,  "totalMs": 13500}
    ]
  },

  "searchSummary": {
    "providers": [
      {"name": "PubMed",   "durationMs": 2100, "resultCount": 45},
      {"name": "S2",       "durationMs": 3400, "resultCount": 120},
      {"name": "CrossRef", "durationMs": 1800, "resultCount": 30}
    ]
  },

  "concurrency": {
    "maxParallelAcquisitions": 8,
    "maxParallelIngestions": 4,
    "acquisitionQueueWaitMs": {"p50": 200, "p90": 1500, "max": 4000}
  },

  "bottleneckAnalysis": {
    "primaryBottleneck": "ocr",
    "reason": "OCR accounts for 74% of ingestion wall time (108s / 145s total). 3 papers took >15s each.",
    "secondaryBottleneck": "acquisition:download",
    "reason2": "3 papers failed all providers. 2 papers required fallback chains adding 3-5s each."
  }
}
```

### 4.6 文件输出位置

```
data/traces/
  <queryId>.trace.json           ← Perfetto 瀑布图
  <queryId>.trace-analysis.json  ← Agent 分析摘要
```

`data/traces/` 目录加入 `.gitignore`。

### 4.7 启用方式

环境变量 `TRACE=1`（或 `.env` 中 `TRACE=1`）：

```typescript
// Lib/Tracer.ts
function isTracingEnabled(): boolean {
  return process.env["TRACE"] === "1";
}
```

未启用时所有 API 返回 no-op 对象，零开销——不需要条件判断散布在业务代码中。

### 4.8 与现有代码的集成方式

**核心策略：扩展 PipelineContext，不改调用方**。

```typescript
// 改造 createPipelineContext：
export function createPipelineContext(opts: { ... }): PipelineContext {
  const tracer = isTracingEnabled() ? createTracer(opts.queryId) : nullTracer;
  // ...
  return {
    // ... 现有字段不变 ...
    tracer, // 新增

    startTimer(name: string) {
      timerStarts[name] = Date.now();
      // 新增：同时开始 span
      tracer.startSpan(name, { kind: inferKind(name), pid: PID.PIPELINE, tid: 1 });
    },

    stopTimer(name: string): number {
      const elapsed = Date.now() - timerStarts[name]!;
      timings[name] = elapsed;
      // 新增：同时结束 span
      tracer.endSpanByName(name);
      return elapsed;
    },
  };
}
```

`QueryExecutor.ts` 的 `ctx.startTimer("planning")` / `ctx.stopTimer("planning")` **零代码改动**。

其他插桩点（Acquisition、Ingestion、Search Providers）需要在对应函数内添加 `ctx.tracer.startSpan()` / `span.end()` 调用，但改动量小（每个插桩点 2-4 行）。

### 4.9 Tracer 传递方式

- **QueryExecutor → OnlineSearch → AcquisitionPipeline → Ingestion**：通过 `PipelineContext.tracer` 沿调用链传递（和 signal、write 一样）
- **LocalRetrieval**：通过 `PipelineContext.tracer` 传递
- **DR AgentLoop**：通过 DR 的 context 对象传递

不引入新的全局状态或 ALS。Tracer 实例跟随 PipelineContext 的生命周期。

## 5. 实施路线图

### 关键架构决策（来自代码分析）

**Tracer 传递链**：
```
createPipelineContext() → ctx.tracer
  ↓
QueryExecutor: ctx.startTimer/stopTimer 自动挂 span（PID=1）
  ↓
onlineSearch(..., tracer?: Tracer)   ← 新增可选参数
  ↓
AcquisitionConfig.tracer + .paperTidMap   ← 新增两个可选字段
  ↓
processPaper: tid = tracer.allocateTid(PID.ACQUISITION); paperTidMap.set(workId, tid)
  ↓
ingestSingleItem: ItemContext.tracer + .paperTidMap   ← 新增两个可选字段
  ↓
runFullTextPath / runPdfOcrPath: tid = paperTidMap.get(workId)
```

**endSpanByName 机制**：activeSpans Map keyed by `"${pid}:${tid}:${name}"`。仅 PipelineContext timer hook 使用（PID=1/tid=1，不会重名）。Per-paper span 用 `SpanHandle.end()` 直接关闭。

**nullTracer 模式**：遵循 `nullReporter`（`Lib/ProgressReporter.ts:192`）——frozen const，`startSpan()` 返回同一个 frozen `nullSpanHandle`，零堆分配。

**paperTidMap 共享**：Acquisition 和 Ingestion 共用同一个 `Map<workId, tid>`，确保同一篇论文在 PID=3 和 PID=4 中占据相同 tid 行号。

---

### Stage 1: 核心 Tracer + Pipeline 阶段级 span

**新建文件**：`src/Lib/Tracer.ts`（~220 行）

```
模块结构：
|-- Types: TraceSpan, SpanKind, SpanHandle, Tracer, TraceAnalysis, PID
|-- Internal: TracerState, makeHandle(), computeMaxParallel()
|-- Real tracer: createTracer(traceId, question?, searchMode?) → Tracer
|   |-- startSpan(name, opts) → SpanHandle
|   |-- endSpanByName(name, pid?, tid?)
|   |-- event(name, attrs?, pid?, tid?)
|   |-- allocateTid(pid, label?) -> number
|   |-- nameTid(pid, tid, label)
|   |-- exportPerfetto() -> { traceEvents: ChromeTraceEvent[] }
|   +-- exportAnalysis() -> TraceAnalysis
|-- Null tracer: nullTracer (frozen const, 零分配)
|-- Factory: isTracingEnabled(), createTracer()
+-- I/O: writeTraceFiles(queryId, tracer) → data/traces/*.json
```

关键实现细节：
- `startSpan`：创建 TraceSpan（id=`sp-${randomBytes(6).hex()}`, startMs=Date.now()-epochMs），push 到 spans[]，注册到 activeSpans Map
- `endSpanByName`：查 activeSpans `"${pid}:${tid}:${name}"` → 设 endMs/durationMs → 从 Map 删除。未找到则静默返回
- `SpanHandle.end()`：闭包捕获 span 引用，`ended` 布尔防重复关闭
- `exportPerfetto`：先输出 `ph:"M"` 命名事件 → `ph:"X"` 完成 span → `ph:"B"` 未完成 span → `ph:"i"` 瞬时事件。ts 单位微秒
- `exportAnalysis`：分 pid 聚合 → stageBreakdown(PID=1) / slowest10 / acquisitionSummary(PID=3) / ingestionSummary(PID=4) / concurrency(event-sweep O(n log n)) / bottleneck(max duration stage)
- `writeTraceFiles`：`mkdirSync("data/traces", {recursive:true})` → `writeFileSync` 两个 JSON。try/catch 包裹，失败只 `log.warn`，绝不影响查询结果
- 未完成 span（查询被 abort）输出 `ph:"B"` begin-only 事件——Perfetto 渲染为延伸到 trace 末尾的开放条

**修改文件**：`src/Lib/PipelineContext.ts`（+8 行）

```typescript
// PipelineContext interface 加：
readonly tracer: Tracer;

// createPipelineContext 内：
const tracer = isTracingEnabled() ? createTracer(opts.queryId) : nullTracer;

// startTimer 内加一行：
tracer.startSpan(name, { kind: inferPipelineKind(name), pid: PID.PIPELINE, tid: 1 });

// stopTimer 内加一行：
tracer.endSpanByName(name, PID.PIPELINE, 1);

// inferPipelineKind: planning/answering→"llm", reranking→"reranker", retrieval/fts/ann→"retriever", else→"chain"
```

**修改文件**：`src/Services/Query/QueryExecutor.ts`（+3 行）

```typescript
// import { writeTraceFiles } from "@/Lib/Tracer";
// 在 finalizeQuery 之后（success path）：
writeTraceFiles(queryId, ctx.tracer);
// 在 catch AbortError 分支（partial trace 也有诊断价值）：
writeTraceFiles(queryId, ctx.tracer);
```

**新增**：`.gitignore` 添加 `data/traces/`

**验证**：`TRACE=1` 跑 local query → `data/traces/<queryId>.trace.json` → 拖进 ui.perfetto.dev → 看到 PID=1 "Pipeline Stages" 行上 planning → retrieval → reranking → answering 四个 span

---

### Stage 2: Search Provider 并行 + Acquisition fallback span

**修改文件**：`src/Services/Online/OnlineSearch.ts`（+5 行）

```typescript
// onlineSearch 签名加：tracer?: Tracer
// 创建 paperTidMap = new Map<string, number>()
// acqConfig 加：tracer, paperTidMap
// searchOnly 调用前后加 span（PID=SEARCH）
```

**修改文件**：`src/Services/Ingestion/AcquisitionPipeline.ts`（+25 行）

```typescript
// AcquisitionConfig 加：tracer?: Tracer; paperTidMap?: Map<string, number>
// processPaper 内：
//   const tid = config.tracer?.allocateTid(PID.ACQUISITION, paper.title.slice(0,60)) ?? 0
//   config.paperTidMap?.set(workId, tid)
//   每个 fallback 步骤（fulltext/cross_library/download）包裹 span：
//     const span = config.tracer?.startSpan("fulltext:pmc", { kind:"tool", pid:PID.ACQUISITION, tid })
//     ... 执行 ...
//     span?.setStatus(success ? "ok" : "error"); span?.end()
//   metadata fallback 路径加 event
```

**修改文件**：`src/Services/Query/QueryExecutor.ts`（+1 行改动）

```typescript
// onlineSearch 调用加 ctx.tracer 参数
```

**验证**：`TRACE=1` 跑 online query → Perfetto 中：
- PID=2 "Search Providers" 多行并行（PubMed/S2/CrossRef 各一行）
- PID=3 "Acquisition" 每篇论文一行，fallback 链顺序排列，失败 span 红色（status=error）

---

### Stage 3: Ingestion 子阶段 span

**修改文件**：`src/Services/Ingestion/IngestionPipeline.ts`（+20 行）

```typescript
// ItemContext 加：tracer?: Tracer; paperTidMap?: Map<string, number>
// ingestSingleItem: 接收并透传 tracer + paperTidMap 到 ItemContext
// runFullTextPath / runPdfOcrPath:
//   const tid = ctx.paperTidMap?.get(input.workId) ?? 0
//   result.output.timings 已有 hash/ocr/projection/sqlite（目前被丢弃）
//   遍历 timings 各 key，为每个阶段创建 span：
//     let offset = 0;
//     for (const [phase, ms] of Object.entries(result.output.timings)) {
//       const span = ctx.tracer?.startSpan(phase, {kind:"tool", pid:PID.INGESTION, tid, attrs:{durationMs:ms}})
//       span?.end()  // 用 timings 中的 durationMs 回填（需要 span 支持 endWithDuration）
//     }
```

**注意**：Ingestion timings 是事后数据（已有 durationMs 但无 startMs），需要在 Tracer 中支持 **retroactive span**——`addCompletedSpan(name, startMs, durationMs, opts)` 方法，直接插入已完成的 span 而非 start/end 对。这比用 startSpan+end 更准确，因为 ingestion 各阶段的 startMs 需要从 durationMs 倒推：`hash.start = ingestStart`, `ocr.start = hash.start + hash.dur`, 以此类推顺序排列。

```typescript
// Tracer 新增方法：
addCompletedSpan(name: string, startMs: number, durationMs: number, opts: SpanOpts): void
```

**修改文件**：`src/Services/Online/OnlineSearch.ts`（+2 行）

```typescript
// ingestSingleItem 调用时传入 tracer + paperTidMap
```

**验证**：Perfetto 中 PID=4 "Ingestion" 每篇论文一行，hash → ocr → projection → sqlite 子 span 顺序排列，ocr 明显最长

---

### Stage 4: 分析摘要完善

此阶段不涉及新的插桩，只完善 `exportAnalysis()` 的输出质量：

- stageBreakdown：从 PID=1 span 计算各阶段占比
- slowestSpans：全局 top-10 by durationMs
- acquisitionSummary：按 provider name 分组 PID=3 span → attempts/successes/avgMs；重构 fallback 链（同一 tid 上按时间排序的 span 序列）
- ingestionSummary：按 phase name 分组 PID=4 span → avgMs/totalMs
- concurrency：event-sweep 算法计算 PID=3 和 PID=4 的最大并行度
- bottleneckAnalysis：最慢阶段 + 最低成功率 provider + 原因字符串

**验证**：agent 读取 `.trace-analysis.json`，能输出如"OCR 占总耗时 74%，建议提升 OCR 并发度或使用更快的 provider"

---

### Stage 5: Deep Research tracing

**修改文件**：`src/Services/Query/DeepResearch/AgentLoop.ts`（+15 行）

```typescript
// AgentLoop opts 加：tracer?: Tracer
// loop 结束后：if (tracer) {
//   const tid = tracer.allocateTid(PID.DR_AGENTS, role)
//   // 父 span：dr:{role}
//   tracer.addCompletedSpan(`dr:${role}`, 0, stats.totalDurationMs, {kind:"chain", pid:PID.DR_AGENTS, tid})
//   // 子 span：从 stepTimings[] 逐条转换
//   for (const st of stats.stepTimings) {
//     tracer.addCompletedSpan(`dr:${role}:step_${st.step}`, ..., {kind:"llm", pid:PID.DR_AGENTS, tid, attrs:{tool:st.tool, tokens:...}})
//   }
// }
```

**修改文件**：`src/Services/Query/DeepResearch/Orchestrator.ts`（+3 行）

```typescript
// createTracer 在 DR 入口创建（如果 QueryExecutor 没有创建的话）
// runDeepResearch 结束后：writeTraceFiles(queryId, tracer)
```

**验证**：DR 运行 30-60min 的完整时间线可视化，每个 agent 角色独占一行

---

### 文件改动汇总

| 阶段 | 新建 | 修改 | 预估行数 |
|------|------|------|---------|
| Stage 1 | `Lib/Tracer.ts` | `PipelineContext.ts`, `QueryExecutor.ts`, `.gitignore` | ~230 行 |
| Stage 2 | — | `OnlineSearch.ts`, `AcquisitionPipeline.ts`, `QueryExecutor.ts` | ~35 行 |
| Stage 3 | — | `IngestionPipeline.ts`, `OnlineSearch.ts`, `Tracer.ts`(+addCompletedSpan) | ~30 行 |
| Stage 4 | — | `Tracer.ts`(完善 exportAnalysis) | ~50 行 |
| Stage 5 | — | `AgentLoop.ts`, `Orchestrator.ts` | ~20 行 |
| **合计** | **1 新文件** | **7 个修改文件** | **~365 行** |

### 依赖关系

```
Stage 1 ---> Stage 2 ---> Stage 3
                |
                +---> Stage 4 (可与 Stage 3 并行，仅依赖 Stage 2 的 span 数据)
Stage 1 ---> Stage 5 (独立于 Stage 2-4)
```

### 内存与性能影响

- 典型 online query：~124 span × ~200B ≈ **25KB**
- DR 极端情况：~2000 span ≈ **400KB**
- `TRACE=0`（默认）：nullTracer 的方法调用被 V8 内联优化为 no-op，**零额外开销**
- `writeTraceFiles` 同步写入（`writeFileSync`），典型 50-200KB JSON，< 5ms

## 6. 已决策问题（原开放问题）

1. **BaseStep 排队 vs 执行分离** → **拆两个 span**（`sem_wait:{name}` + `{name}`）。排队时间是性能瓶颈诊断的关键信号——"OCR 慢还是排队慢？"需要在瀑布图上一眼看到。同一 tid 上 `[===wait===][====ocr====]` 紧挨排列，视觉清晰。
2. **DR tool call 子管线归属** → **独立挂在各自 pid 下**，通过 `attrs.triggeredBy: "dr:researcher:step_3"` 关联。保持 pid 分组一致性（所有 search 都在 PID=2），DR 30-60min 时间轴上子管线活动散布各处，独立分行更清晰。Agent 分析时用 `triggeredBy` 做因果关联。
3. **trace 文件保留** → **不做自动清理**。典型 trace ~50-200KB，积攒 100 个也就 20MB。手动 `rm data/traces/*` 够用。后续需要再加。
4. **Perfetto SQL 预写查询** → **延后到 Stage 1 实施后**。SQL 依赖 Perfetto 的 `slice` 表 + `EXTRACT_ARG` 函数，需要实际 trace 文件验证语法。先跑通再补。

## 7. 信息来源

**LLM/RAG Tracing 方案：**
- [LangSmith Observability Docs](https://docs.langchain.com/langsmith/observability)
- [LangSmith Tracing Deep Dive](https://medium.com/@aviadr1/langsmith-tracing-deep-dive-beyond-the-docs-75016c91f747)
- [LangSmith End-to-End OpenTelemetry](https://blog.langchain.com/end-to-end-opentelemetry-langsmith/)
- [Langfuse TypeScript SDK Guide](https://langfuse.com/docs/sdk/typescript/guide)
- [Langfuse Get Started with Tracing](https://langfuse.com/docs/observability/get-started)
- [Haystack Tracing Docs](https://docs.haystack.deepset.ai/docs/tracing)
- [Arize Phoenix GitHub](https://github.com/Arize-ai/phoenix)
- [Arize Phoenix LLM Tracing](https://phoenix.arize.com/llm-tracing-and-observability-with-arize-phoenix/)

**语义规范：**
- [OpenInference Semantic Conventions](https://arize-ai.github.io/openinference/spec/semantic_conventions.html)
- [OpenInference Specification](https://arize-ai.github.io/openinference/spec/)
- [OpenLLMetry GitHub](https://github.com/traceloop/openllmetry)

**Chrome Trace Format + Perfetto：**
- [Trace Event Format Spec (Google Docs)](https://docs.google.com/document/d/1CvAClvFfyA5R-PhYUmn5OOQtYMH4h6I0nSsKchNAySU/preview)
- [Perfetto: Visualizing External Formats](https://perfetto.dev/docs/getting-started/other-formats)
- [Perfetto UI](https://ui.perfetto.dev)
- [Introduction to Chrome Tracing](https://markdewing.github.io/blog/posts/2024/introduction-to-chrome-tracing/)

**OpenTelemetry Node.js：**
- [OTel JS Instrumentation Docs](https://opentelemetry.io/docs/languages/js/instrumentation/)
- [OTel JS Exporters](https://opentelemetry.io/docs/languages/js/exporters/)
- [OTel Traces & Spans Explained](https://oneuptime.com/blog/post/2025-08-27-traces-and-spans-in-opentelemetry/view)

**轻量级本地查看器：**
- [otel-desktop-viewer GitHub](https://github.com/CtrlSpice/otel-desktop-viewer)
- [otel-tui GitHub](https://github.com/ymtdzzz/otel-tui)

**竞品：**
- [paper-qa GitHub](https://github.com/future-house/paper-qa)

**代码库：**
- `src/Lib/PipelineContext.ts` — 现有 timer 机制
- `src/Lib/BaseStep.ts` — 现有 step timing
- `src/Lib/ProgressReporter.ts` — 现有进度报告
- `src/Services/Query/QueryExecutor.ts` — 查询编排层
- `src/Services/Ingestion/AcquisitionPipeline.ts` — 获取管线 trace
- `src/Services/Ingestion/Ingestion.ts` — 入库分阶段 timing
- `src/Services/Query/DeepResearch/AgentLoop.ts` — DR agent step timing
