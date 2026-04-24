# Pipeline Tracing & Observability 重设计

> 日期：2026-04-23
> 状态：**实施完成**（2026-04-24，13 commits，5 reviewer 审查通过）
> 前置依赖：无（可独立于前端开发推进）

## 1. 问题定义

CiteMine 的 pipeline tracing 系统（`Lib/Pipeline/Tracer.ts`）在 2026-04-22/23 的性能优化中发挥了关键作用（Local 搜索 58s → 7s），但随着使用深入，发现了两类问题：

1. **数据采集不完整**：LLM 调用的 token/cost/cache/TTFT 被丢弃，非 AI 管线阶段缺少关键属性（HTTP 状态码、文件大小、并发度等）
2. **分析层有结构性缺陷**：stageBreakdown 不处理并行/嵌套、`retrieval` span 语义错误、Local 模式输出空段落

**成功标准**：每条管线的每个阶段都有足够的 span 属性来定位瓶颈和归因问题，无需回到代码里加 console.log 调试。

## 2. 调研发现

### 2.1 CiteMine = 8 种标准应用类型的集合体

| 子系统 | 本质 | 对应的"标准"应用类型 |
|--------|------|-------------------|
| Search providers 扇出 | API 聚合器 | 比价网站 / 元搜索引擎 |
| Acquisition 级联 | 下载管理器 + 爬虫 | IDM / Scrapy / Zotero connector |
| OCR + Chunk + Embed | 文档处理管线 | Apache Tika / Unstructured.io |
| FTS + ANN + RRF + Rerank | 混合检索引擎 | Elasticsearch + vector plugin |
| Planning + Answering | RAG 问答 | LlamaIndex / LangChain |
| DR Agent Loop | 多步 LLM Agent | OpenAI Assistants / CrewAI |
| 导入 / Zotero | 数据同步 + ETL | Zotero / Mendeley backend |
| Reindex | 离线批处理 | Elasticsearch reindex / ETL job |

**结论**：没有任何单一遥测框架能全覆盖。自定义 Tracer 是正确选择，但需要为每种子系统设计该领域内合理的属性。

### 2.2 行业标准分层

| 层 | 代表 | 覆盖范围 | 对 CiteMine 的价值 |
|---|------|---------|-------------------|
| **OTel GenAI 语义约定** | OpenTelemetry 官方 | 5 种 AI span（inference, embeddings, retrieval, tool, agent），无 Reranker | LLM/Embedding 属性命名标准 |
| **OpenInference** | Arize Phoenix / LlamaIndex | 10 种 span kind，唯一有 Reranker 专属属性 | Reranker 属性参考 |
| **OTel HTTP/DB 语义约定** | OpenTelemetry 官方 | HTTP client span、DB client span | 搜索 provider、下载、SQLite 操作 |
| **Temporal/Airflow** | 任务编排系统 | schedule-to-start vs execution 拆分、slot utilization、backlog | 并发管线（acquisition、embed queue） |
| **Scrapy/aria2** | 下载管理器 | 进度、吞吐、重试、状态码分布、重定向链 | 下载管线 |
| **Envoy** | 服务代理 | per-provider 健康度、circuit breaker、cascade fallback | Acquisition 级联（Unpaywall→SciHub→fetch→browser） |
| **Tika/GROBID** | 文档处理 | parse time、page count、language detection、confidence | OCR + chunk 管线 |

### 2.3 LLM 可观测平台对比

调研了 LangFuse、LangSmith、Helicone、Arize Phoenix、Braintrust 五个平台。

**LLM inference span — 全行业共识属性：**

| 属性 | OTel 名称 | 5 平台支持情况 |
|------|-----------|---------------|
| model name | `gen_ai.request.model` / `gen_ai.response.model` | 5/5 |
| provider | `gen_ai.provider.name` | 5/5 |
| input tokens | `gen_ai.usage.input_tokens` | 5/5 |
| output tokens | `gen_ai.usage.output_tokens` | 5/5 |
| cache read tokens | `gen_ai.usage.cache_read.input_tokens` | 5/5 |
| cache creation tokens | `gen_ai.usage.cache_creation.input_tokens` | 4/5 |
| cost | 各家不同 | 5/5 |
| TTFT | `gen_ai.response.time_to_first_chunk` | 4/5（LangFuse, LangSmith, Helicone, Braintrust） |
| finish reason | `gen_ai.response.finish_reasons` | 2/5（Arize, OTel） |
| streaming flag | `gen_ai.request.stream` | 1/5（OTel） |

**Embedding span：**
- `gen_ai.request.model`, `gen_ai.usage.input_tokens`, `gen_ai.embeddings.dimension.count`

**Reranker span（仅 OpenInference 有专属属性）：**
- `reranker.model_name`, `reranker.query`, `reranker.top_k`, `reranker.input_documents`, `reranker.output_documents`

### 2.4 RAG 框架 tracing 对比

| 框架 | Span 类型 | Token 追踪 | TTFT | Reranker 支持 |
|------|-----------|-----------|------|--------------|
| **LlamaIndex** | LLM, Embedding, Retrieval, Reranker, Agent, Tool | 有（TokenCountingHandler） | 无内置（可从 InProgressEvent 推算） | 有（ReRankStartEvent: model_name, query, top_n） |
| **LangSmith** | llm, chain, tool, retriever, embedding, prompt, parser | 有（prompt_tokens, completion_tokens, first_token_time） | 有（first_token_time） | 无专属 run_type |
| **Haystack** | pipeline.run, component.run（按组件名区分） | 在组件输出 meta 里，非结构化 | 无 | 无 |
| **Paper-QA** | 无 OTel tracing（SimpleProfiler 计时 + PQASession 累积 cost/tokens） | 有（per-model token_counts） | 无 | 无 |
| **Ragas** | 评估框架，非 tracing | N/A | N/A | N/A |

### 2.5 非 AI 基础设施可观测性

**三个直接可借鉴的范式：**

**范式 1：schedule-to-start vs execution（Temporal/Airflow）**

所有成熟任务系统把时间拆成 queue wait + execution + end-to-end。直接解决 `retrieval` span 里 30.8s 等 early_ann 的问题。

Temporal 核心指标：`activity_schedule_to_start_latency`（排队等待）、`activity_execution_latency`（实际执行）、`activity_succeed_endtoend_latency`（端到端）、`worker_task_slots_available/used`（并发槽位）。

Airflow 对应：`task.scheduled_duration`、`task.queued_duration`、`task.duration`、`pool.open_slots/running_slots/starving_tasks`。

**范式 2：per-provider cascade（Envoy）**

Envoy 对每个上游独立追踪：`success/failure` counter、latency histogram、circuit breaker state、ejection count、retry count/success/overflow。关键设计：只有基础设施错误（5xx）进入 circuit 指标，用户错误（4xx）排除。

**范式 3：文档处理元数据（Tika/GROBID）**

Tika 追踪：`PARSE_TIME_MILLIS`、`TIKA_PARSED_BY`（哪个 parser）、`CONTENT_TYPE_MAGIC_DETECTED`（格式检测）、`TIKA_DETECTED_LANGUAGE` + `CONFIDENCE`、`WRITE_LIMIT_REACHED`（截断标记）。

GROBID 追踪：`documentLengthChar`、`byteSize`、`pages`、`bibDataSets` count、`lang`。

**OTel HTTP client span（搜索 provider / 下载适用）：**
- Required: `http.request.method`, `server.address`, `url.full`
- Cond. Required: `http.response.status_code`, `error.type`
- Recommended: `http.request.resend_count`, `http.response.body.size`

**OTel DB client span（SQLite 操作适用）：**
- Required: `db.system.name`
- Recommended: `db.operation.name`, `db.collection.name`, `db.response.returned_rows`

## 3. 设计讨论过程

### 3.1 优先级倒置：非 AI > AI

最初的讨论从 LLM token/cost 缺失开始，但分析 trace 数据后发现：Online 搜索 97s 里 85s 是 `online_search`，全是下载/OCR/获取——跟 LLM 无关。LLM/Embedding/Reranker 加起来只占总耗时 10-15%。

用户指出："对于 DR 来说，直接按业界标准采集就行了，对于基础设施和基础管线，显然是非 LLM 更重要。LLM 部分也可以采集，但很简单，主要是非 LLM 部分需要好好设计。"

**结论**：优先级为 非 AI 管线属性设计 > AI 属性采集（后者直接套标准）。

### 3.2 自定义 Tracer 是正确路径

讨论了 CiteMine 管线是否适合直接接入遥测框架（OTel SDK、LangFuse 等）。结论是不适合——CiteMine 是 8 种"标准"应用类型的集合体，没有任何单一框架能全覆盖。

正确路径：
1. 保持自定义 Tracer 作为核心（Perfetto 兼容输出）
2. AI 部分借用 OTel 属性命名（零成本对齐，未来接外部平台时零改造）
3. 非 AI 部分借鉴 OTel HTTP/DB semconv 的命名风格，但 span 结构按实际管线设计
4. 未来接遥测时从 Tracer 导出，不是把管线塞进框架

**属性命名规则**：Tracer span 属性键统一使用 snake_case；AI 属性（model, provider, tokens, cost）使用 OTel GenAI semconv 的短名称（`input_tokens` not `gen_ai.usage.input_tokens`，在 Tracer 层不加命名空间前缀）；HTTP 属性使用 OTel HTTP semconv 的点号格式（`http.status_code`）。

**span 安全规则**：所有包裹 async 操作的 `startSpan` 必须用 `try/finally { span.end() }` 保护，防止 abort/error 时 span 泄漏。这已是现有代码的惯例（见 `expanded_fts`/`fill_content`），新增 span 必须遵守。

**向后兼容**：新增 attrs 字段均为 optional，不影响已有 trace 文件读取。`mode` 字段缺失时 `buildAnalysis` 默认为 `"unknown"`。SUB_SPANS 变更只影响新 trace 的 breakdown 计算。

**span 准入原则**：只对涉及 I/O（网络、磁盘、外部 API、数据库）的操作创建 span。纯内存计算（数组排序、分数融合、字段投影等）不加入 tracing——这些不是重 CPU 计算，不可能成为瓶颈。例外：OCR 管线内的纯计算步骤（如 ParaSplit、TextAssembler）可保留，因为文档处理的 CPU 开销可能显著。

### 3.3 遥测三层架构

| 层 | 工具 | 关注什么 |
|---|------|---------|
| 错误上报 | Sentry | 崩溃、异常、失败的 provider、超时 |
| 产品分析 | Mixpanel | 用户行为——功能使用、搜索模式分布、DR 频率 |
| 管线性能 | 自定义 Tracer（本地） | 详细 span 属性、p50/p95、瓶颈定位 |

三者数据源不同，不重叠。Tracer 的属性设计不受外部平台 schema 限制。

**远期想法**：自建 tracer 收集系统，客户端上报 trace 到后端，用日志处理框架做聚合分析。

### 3.4 wall-clock 本身的结构性问题

讨论中发现 wall-clock timing 有三个结构性问题：

1. **`retrieval` timer 语义错误** — 包含了等 `early_ann` promise 的空转时间（xu5ceg trace 中 32.4s 里 30.8s 是等待）。应拆分为 wait + execution。
2. **timer / span 双轨不一致** — `startTimer` 同时创建 timing dict 条目和 tracer span，但直接 `tracer.startSpan` 只创建 span。两套数据源可能不一致。
3. **并行阶段归因** — planning 和 early_ann 并行但各自独立计时，total ≠ sum。

## 4. 设计方案

### 4.0 Span 精简：删除纯内存计算的 span

基于 29 条 trace 数据分析（5 条 Local + 2 条 Online 详细审查），以下 span 是纯内存计算，在所有观测到的 trace 中 p95 < 10ms，不可能成为瓶颈。**删除这些 span 的 tracing**（保留代码执行，只是不再记录 span），减少 trace 噪音。

| Span | 管线 | 最大观测耗时 | 现有属性（一并删除） | 理由 |
|------|------|-------------|---------------------|------|
| ~~`rrf_fuse`~~ | 检索 | 2ms | `listCount`, `outputCount` | 纯内存 RRF 融合 |
| ~~`candidate_fusion`~~ | 检索 | 1ms | `inputCount`, `outputCount` | 纯内存去重+diversity cap |
| ~~`blending`~~ | 检索 | 2ms | `inputCount`, `topN`, `outputCount`, `filteredByRerank` | 纯内存分数混合 |
| ~~`filter_short_chunks`~~ | 检索 | 10ms | `inputCount`, `outputCount` | 纯内存过滤 |
| ~~`convert`~~ | 导入 | 1ms | duration | 纯内存 chunk 转换 |
| ~~`projection`~~ | 导入 | 3ms | duration | 纯内存字段投影 |

**保留的边界 span**（虽快但涉及 I/O，未来可能连外部 DB）：
- `fill_content`（SQLite 批量读取，2-18ms）
- `entity_fts`（SQLite FTS 查询，0-7ms）
- `hash`（文件 I/O，0-467ms）
- `sqlite`（SQLite 写入，5-316ms）
- `lance_write`（LanceDB 写入，74-367ms）

### 4.1 已知问题（调研前发现）

| ID | 问题 | 类型 | 影响 |
|----|------|------|------|
| M3 | early_fts 在 Perfetto 里显示为 early_ann 的子 span（同 tid=1） | 显示 | Perfetto 误导 |
| M4 | search provider span 从 searchStart 统一起算，丢失实际请求起始时间 | 精度 | 无法定位 provider 级延迟 |
| M5 | stageBreakdown 并行阶段（planning‖early_ann）各自独立计百分比，>100%。注：子 span 过滤（SUB_SPANS）已生效，问题仅限并行 span | 分析 | analysis 数字无意义 |
| M6 | `retrieval` span 包含等待 early_ann 的空转时间 | 语义 | 瓶颈归因错误 |
| M7 | Local 模式输出空的 acquisition/ingestion/search 段落 | 格式 | 统计看着像 bug |
| M8 | LLM `stream()`/`streamHistory()` 路径（planning/answering）丢弃 token usage。注：`chatWithTools()` 路径（DR）已正确采集 | 数据采集 | 无法统计 planning/answering 的 token 消耗 |
| M9 | Embedding/Reranker API 返回的 usage 从未被读取（`.passthrough()` 解析了但没人取）。注：vLLM reranker 可能不返回 usage | 数据采集 | 无法统计嵌入/重排成本 |
| M10 | 所有 span 缺 model name | 数据采集 | 无法区分哪个模型跑的哪个阶段 |
| M11 | DR agent cache tokens 在 AgentLoopStats 里算了但没写进 `dr:{agentId}` span attrs。per-step `dr_llm_call` span 也缺 cache tokens | 数据采集 | 缓存命中率不可见 |
| M12 | 无 TTFT（time to first token）指标 | 数据采集 | 流式响应体感延迟不可测 |
| M13 | `dr_llm_call` 和 `dr_tool_call` 硬编码 `tid: 0`，Perfetto 里不同 agent 的 span 无法分开 | 显示 | DR trace 不可读 |
| M14 | `reranker_scoring` span（Online 论文排序，`Operations.ts`）也缺 model/tokens，文档只覆盖了 `rerank_api` | 数据采集 | Online 重排成本不可见 |

### 4.2 管线 1：导入（Zotero / 本地 PDF）

#### 入库管线 span 属性

> 标注"扩展"表示 span 已存在，只需增加属性；标注"新增"表示 span 不存在。

| Span | 状态 | 现有属性 | 新增属性 | 来源 |
|------|------|---------|---------|------|
| **hash** | 扩展 | duration | `file.size_bytes`, `content_type` | Tika |
| **ocr** | 见下方 OCR 子管线设计 | duration | — | — |
| ~~**convert**~~ | ~~删除~~ | duration | ~~`chunk_count`, `avg_chunk_chars`~~ | ~~纯内存 p95<1ms~~ |
| ~~**projection**~~ | ~~删除~~ | duration | — | ~~纯内存 p95<3ms~~ |
| **sqlite** | 扩展 | duration | `rows_written`, `chunk_count`, `avg_chunk_chars` | OTel DB |
| **embed_enqueue** | 扩展 | duration | `batch_count`, `total_texts`, `queue_depth` | Temporal backlog |
| **embed_flush** | 扩展 | duration | `batch_size`, `flush_reason`(full/timeout/final) | 自定义 |
| **embed_api** | 扩展 | duration | `model`, `input_tokens`, `batch_size` | OTel GenAI embeddings |
| **lance_write** | 扩展 | duration | `vectors_written`, `index_rebuilt`(bool) | 自定义 |

> **convert** 和 **projection** 是纯内存计算，p95 < 3ms，不可能成为瓶颈。删除这两个 span 的 tracing（保留代码执行，只是不再记录 span）。convert 的 `chunk_count`/`avg_chunk_chars` 属性移到 **sqlite** span 上（入库时一起记）。

#### OCR 子管线设计

OCR 管线有 4 个 provider（mineru, paddleocr, glm_ocr, local_docling），两种调度模式（fallback 顺序尝试 / race 并行竞速）。

**调度层（`Services/Ingestion/OCR.ts`）：**

| Span | 状态 | 现有属性 | 新增属性 | 说明 |
|------|------|---------|---------|------|
| **ocr**（父 span，`emitIngestionPhaseSpans` 重建） | 扩展 | duration | `ocr_mode`(fallback/race), `providers_enabled`(数组), `provider_succeeded` | 记录调度模式和最终成功的 provider |

**每个 provider 的 span（`OCR.ts` 已有）：**

| Span | 状态 | 现有属性 | 新增属性 | 说明 |
|------|------|---------|---------|------|
| **ocr:{provider}** | 扩展 | duration, regionCount | `page_count`, `output_chars`, `error.type`(失败时) | 4 个 provider 通用属性 |

race 模式下多个 `ocr:{provider}` span 会并行出现；fallback 模式下是顺序的（前一个失败后才开始下一个）。现有的 try/finally + setStatus("error") 已正确处理。

**在线 OCR provider（mineru/paddleocr/glm_ocr）——不拆子 span：**

在线 OCR 99%+ 时间是网络等待（API 上传+处理+下载），拆子 span 没有额外信息量。只在父 span 上加属性。

MinerU 特有属性：

| 属性 | 说明 |
|------|------|
| `poll_iterations` | 轮询次数（区分"API 慢"vs"文件大"） |

**本地 OCR provider（local_docling）——按 I/O 和重 CPU 拆子 span：**

本地 OCR 有多个耗时显著的步骤（ONNX 推理 ~50ms/页、表格识别 ~100ms/表、渲染 ~60ms/页），在长文档上累积可达数秒。

| Span | 类型 | 预估耗时 | 属性 |
|------|------|---------|------|
| **local:render_pages** | CPU + Worker 线程 | 60ms × 页数 | `page_count` |
| **local:layout_detection** | CPU/ONNX | 50ms × 页数 | `page_count`, `detection_count` |
| **local:table_recognition** | CPU/ONNX | 100ms × 表数 | `table_count`, `model`(slanet/tatr), `fallback_count` |
| **local:image_extraction** | CPU + Disk I/O | 取决于图数 | `figure_count`, `images_saved` |
| ~~local:para_split~~ | ~~纯内存~~ | — | ~~span 准入原则：不跟踪~~ |
| ~~local:text_assembly~~ | ~~纯内存~~ | — | ~~span 准入原则：不跟踪~~ |
| ~~local:post_process~~ | ~~纯内存~~ | — | ~~span 准入原则：不跟踪~~ |

#### Zotero 导入专属

| Span | 新增属性 |
|------|---------|
| **zotero_fetch** | `collection_id`, `items_total`, `items_fetched`, `api_calls_count` |
| **zotero_match** | `matched_count`, `new_count`, `skipped_count` |

### 4.3 管线 2：检索（local / online / hybrid）

#### Planning LLM（修 M8, M10, M12）

| Span | 现有属性 | 新增属性 | 来源 |
|------|---------|---------|------|
| **planning** | duration | `model`, `provider`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_creation_tokens`, `cost_usd` | OTel GenAI inference |

实施要点：`stream()` / `chatComplete` 需要通过 `onUsage` callback 返回 usage（见 §4.7 接口设计决策）。

#### 本地检索

| Span | 现有属性 | 新增属性 | 来源 |
|------|---------|---------|------|
| **early_ann** | duration, resultCount | `index_type`(hnsw/brute), `top_k` | OTel retrieval |
| **early_fts** | duration, resultCount | `query_mode`(AND/OR) | 自定义 |
| **expanded_fts** | duration, queryCount, resultCount | — | 自定义 |
| **expanded_ann** | duration, queryCount, resultCount | — | 自定义 |
| **entity_fts** | duration, resultCount | `entity_count` | 自定义 |
| **ann_embed** | duration, queryCount | `model`, `input_tokens` | OTel GenAI embeddings |
| **ann_lance** | duration, queryCount, resultCount | `index_type` | 自定义 |

**修 M6 — retrieval span 语义拆分：**

当前 `retrieval` span 从 planning 结束到所有检索完成，包含等 early_ann 的空转时间。修法：

```
retrieval (总 span，保留用于端到端计时)
  ├── wait_for_early_ann (新增：等待 promise 的时间)
  ├── expanded_fts
  ├── expanded_ann
  └── entity_fts
```

> 以下 span 是纯内存计算（p95 < 10ms），从 retrieval 子 span 中删除 tracing：
> - ~~rrf_fuse~~（现有属性 `listCount`, `outputCount` 一并删除）
> - ~~filter_short_chunks~~（现有属性 `inputCount`, `outputCount` 一并删除）
> - ~~candidate_fusion~~（现有属性 `inputCount`, `outputCount` 一并删除）
> - ~~blending~~（现有属性 `inputCount`, `topN`, `outputCount`, `filteredByRerank` 一并删除）
>
> 保留 `fill_content`（涉及 SQLite I/O，2-18ms，未来可能连外部 DB）。

在 `await earlyAnnPromise` 前后记录 wait 时间，作为 `retrieval` 的子 span。

#### 搜索 provider 扇出（修 M4）

**调度层（新增父 span）：**

| Span | 状态 | 属性 | 来源 |
|------|------|------|------|
| **search_dispatch** | 新增 | `providers_enabled`(数组), `providers_responded`(数量), `deadline_ms`, `timed_out_providers`(数组) | Envoy cascade |

**每个 provider 的 span（已有）：**

| Span | 现有属性 | 新增属性 | 来源 |
|------|---------|---------|------|
| **search:{provider}** | duration, resultCount | `http.status_code`, `error.type`, `actual_request_start_ms` | OTel HTTP |

实施要点：`streamSearchProviders` 需要在每个 provider 实际发出请求时记录 startTime，而非从 searchStart 统一起算。

#### Acquisition 级联

**每篇论文的 download 父 span：**

| Span | 现有属性 | 新增属性 | 来源 |
|------|---------|---------|------|
| **download** | duration, paper | `providers_attempted`(数组), `provider_succeeded`, `total_retries` | Envoy cascade |

**resolve 子 span：**

| Span | 现有属性 | 新增属性 | 来源 |
|------|---------|---------|------|
| **resolve:unpaywall** | duration | `http.status_code`, `resolved_url`, `oa_status` | OTel HTTP |
| **resolve:scihub** | duration | `http.status_code`, `resolved_url`, `mirror_used` | OTel HTTP |
| **resolve:wiley_tdm** | duration | `http.status_code` | OTel HTTP |

**download 子 span：**

| Span | 现有属性 | 新增属性 | 来源 |
|------|---------|---------|------|
| **dl:fetch** | duration | `http.status_code`, `http.response.body_size`, `content_type`, `resend_count`, `error.type` | OTel HTTP + Scrapy |
| **dl:browser** | duration | `http.status_code`, `page_url`, `download_detected`(bool), `pdf_link_found`(bool), `timeout_applied_ms` | 自定义 |

**fulltext extraction 调度层 + 子 span：**

| Span | 现有属性 | 新增属性 | 来源 |
|------|---------|---------|------|
| **fulltext**（调度层，已有） | duration, success, source | `providers_attempted`(数组), `http.status_code`(最终) | Envoy cascade |
| **ft:api:{provider}** | duration | `http.status_code`, `output_chars`, `content_type` | OTel HTTP |
| **ft:html:http** | duration | `http.status_code`, `output_chars` | OTel HTTP |
| **ft:html:browser** | duration | `output_chars`, `selectors_matched` | 自定义 |
| **ft:pmc** | duration | `http.status_code`, `pmcid`, `output_chars` | OTel HTTP |

**并发编排指标：**

| 指标 | 位置 | 说明 | 来源 |
|------|------|------|------|
| `semaphore_wait_ms` | 每篇论文 span attr | 等信号量的时间 vs 实际下载时间 | Temporal schedule-to-start |
| `slots_used_at_start` | 每篇论文 span attr | 开始下载时的并发占用数 | Airflow pool.running_slots |
| `stall_event` | tracer event | stall 检测触发时记录 | 已有（扩展 attrs） |

#### Reranker（修 M9, M10, M14）

| Span | 现有属性 | 新增属性 | 来源 |
|------|---------|---------|------|
| **rerank_api** | duration, candidateCount, scoreMin/Max/Median | `model`, `top_k`, `input_tokens`(如 API 返回), `cost_usd` | OpenInference reranker |
| **reranker_scoring**（Online 论文排序，`Operations.ts`） | duration | `model`, `candidateCount`, `input_tokens` | OpenInference reranker |

#### Answering LLM（修 M8, M10, M12）

| Span | 现有属性 | 新增属性 | 来源 |
|------|---------|---------|------|
| **answering** | duration | `model`, `provider`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_creation_tokens`, `cost_usd`, `ttft_ms`, `finish_reason` | OTel GenAI inference |

实施要点：TTFT 在 QueryExecutor 的 `for await` 循环里测量——第一个非空 delta 时记录 `ttft_ms = Date.now() - answerStartMs`。不需要改 streamChat 接口。

### 4.4 管线 3：重索引

Reindex 当前完全没有 Tracer 基础设施（`ReindexPipeline.ts` 无 Tracer import）。Phase 4 需先创建独立 Tracer，写入 `data/traces/reindex-{timestamp}.trace.json`。注意 `batchEmbedChunk` 已有 tracer 参数（当前传 `undefined`），接入后 embed_api/lance_write span 自动生效。

| Span | 状态 | 现有属性 | 新增属性 | 来源 |
|------|------|---------|---------|------|
| **reindex（根 span）** | 新增 | — | `total_papers`, `total_chunks_new`, `mode`(full) | Airflow DAG |
| **rechunk** | 新增 | — | `papers_processed`, `chunks_generated`, `checkpoint_paper_id` | Airflow task |
| **re_embed** | 新增 | — | `batches_sent`, `total_vectors`, `early_stop`(bool), `early_stop_reason` | 自定义 |
| **table_swap** | 新增 | — | `old_table`, `new_table`, `row_count` | OTel DB |
| **hnsw_rebuild** | 新增 | — | `vector_count`, `build_time_ms` | 自定义 |

### 4.5 管线 4：DR（Deep Research）

DR 的 LLM 部分直接按 OTel GenAI 标准采集。

#### LLM 调用（修 M11）

| Span | 现有属性 | 新增属性 | 来源 |
|------|---------|---------|------|
| **dr_llm_call** | duration, inputTokens, outputTokens, role, step | `model`, `provider`, `cache_read_tokens`, `cache_creation_tokens`, `cost_usd`, `ttft_ms`, `finish_reason`, `tools_available`(count) | OTel GenAI inference |

#### Tool 调用（修 M13）

| Span | 现有属性 | 新增属性 | 来源 |
|------|---------|---------|------|
| **dr_tool_call** | duration | `tool.name`, `tool.type`(search/acquire/evaluate/etc) | OTel GenAI tool |

实施要点：`dr_llm_call` 和 `dr_tool_call` 当前硬编码 `tid: 0`，需改为使用 `allocateTid` 分配的 per-agent TID。

#### Agent 总 span

| Span | 现有属性 | 新增属性 | 来源 |
|------|---------|---------|------|
| **dr:{agentId}** | steps, toolCalls, totalInputTokens, estimatedCost | `totalOutputTokens`, `cacheReadTokens`, `cacheCreationTokens`, `model` | 已有 stats 但未写入 span |

#### Compaction（扩展现有 span）

`ContextCompression.ts` 已有 `compaction` span（`PID.DR_AGENTS`），当前仅记录 `beforeMessages` 和 `summaryChars`。

| Span | 现有属性 | 新增属性 | 来源 |
|------|---------|---------|------|
| **compaction** | duration, beforeMessages, summaryChars | `output_messages`, `input_tokens`, `output_tokens`, `model` | 自定义 |

### 4.6 分析层修复（buildAnalysis）

| ID | 问题 | 修法 |
|----|------|------|
| M3 | early_fts Perfetto 视觉嵌套 | 给并行 span 分配不同 tid：planning 用 tid=1，early_ann 用 tid=2，early_fts 用 tid=3 |
| M5 | stageBreakdown >100% | 用关键路径分析替代逐 stage 独立计算：识别并行组，取 max 而非 sum |
| M7 | Local 模式空段落 | 加 `mode: "local" | "online" | "hybrid"` 字段，Local 模式省略 acquisition/ingestion/search 段落 |
| — | SUB_SPANS 过滤 | 验证当前 daemon 是否使用了最新代码；重启后确认 ann_embed/ann_lance/rerank_api 不再出现在 stageBreakdown |

### 4.7 LLM stream 层改造（数据采集前提）

所有 LLM 属性采集的前提是 stream 层能返回 usage。当前 `stream()` / `streamHistory()` 只 yield 文本 delta，丢弃 usage。注：`chatWithTools()` 路径（DR 用）已正确采集 usage。

**接口设计决策**：使用 `onUsage?: (u: LlmUsage) => void` callback，不改 AsyncGenerator 返回类型。理由：(1) `for await` 循环天然丢弃 generator return value；(2) `chatComplete` 是 `streamChat` 的 wrapper，return value 方案需要同步改两层；(3) callback 零爆炸半径——不改 `LlmAdapter` 接口签名，现有调用方无需任何修改。

**TTFT 测量决策**：在 QueryExecutor 的 `for await` 循环里测量（第一个非空 delta 时 `Date.now() - answerStartMs`），不在 adapter 内部。精度足够（~2ms 误差），零接口改动。

**cost 计算决策**：通过 `getModelCapabilities(modelId)` 查询 `inputCostPer1k`/`outputCostPer1k` 计算，与 `AgentLoop.finalizeStats` 一致。Reranker/Embedding API 不返回 cost，这两类 span 的 cost_usd 需专门处理。

**需要改造的文件：**

| 文件 | 改动 |
|------|------|
| `Providers/LLM/types.ts` → `LlmAdapter` | `stream()` / `streamHistory()` 签名加 `onUsage?: (u: LlmUsage) => void` 可选参数 |
| `Providers/LLM/OpenAI.ts` → `stream()` | 设置 `stream_options: { include_usage: true }`，读最后一个 chunk 的 usage，调用 `onUsage` |
| `Providers/LLM/Anthropic.ts` → `stream()` | 读 `message_delta` event 的 usage 字段，调用 `onUsage` |
| `Providers/LLM/Gemini.ts` → `stream()` | 读 `usageMetadata`，调用 `onUsage` |
| `Providers/LLM/index.ts` → `streamChat` / `streamChatWithHistory` | 透传 `onUsage` 参数到 adapter |
| `Providers/LLM/index.ts` → `chatComplete` | 透传 `onUsage` 参数（Planner 用此路径） |
| `Providers/Embedding/OpenAICompatible.ts` | 从 response 读 `usage.prompt_tokens` |
| `Providers/Embedding/VLLMMessages.ts` | 同上 |
| `Providers/Reranker/OpenAICompatible.ts` | 从 response 读 `usage.prompt_tokens`（如 API 返回） |
| `Providers/Reranker/VLLMScore.ts` | 同上（需验证 vLLM `/v1/score` 是否返回 usage） |
| `Services/Online/SearchDispatch.ts` | M4 修复：per-provider `requestStart` 通过 callback 传出 |
| `Services/Query/DeepResearch/ContextCompression.ts` | 扩展 `compaction` span 属性（model, tokens） |
| `Services/Library/Operations.ts` | 扩展 `reranker_scoring` span 属性（model, tokens） |

## 5. 实施路线图

> **状态**：2026-04-24 全部 4 Phase 实施完成。13 commits，33 文件，+600/-210 行。所有 M3-M14 已修。

### Phase 1：分析层修复 + Span 精简 ✅

- [x] 删除 6 个纯内存 span：`rrf_fuse`, `candidate_fusion`, `blending`, `filter_short_chunks`, `convert`, `projection`
- [x] M3: 给并行 span 分配不同 tid（planning tid=1, early_ann tid=2, early_fts tid=3）
- [x] M5: stageBreakdown 并行组检测（sweep-line overlap → 取 max）+ 零时长 span 边界修复（`<=`）
- [x] M7: analysis 加 mode 字段，空段落条件省略 + pipeline_mode 事件（不靠 span 推断）
- [x] M6: retrieval span 拆分 wait_for_early_ann + actual_retrieval
- [x] SUB_SPANS 过滤验证通过

### Phase 2：非 AI 管线属性采集 ✅（核心项完成，低价值项跳过）

- [x] M4: 搜索 provider span 用 per-provider 实际 requestStart（`SearchDispatch.ts` callback 改造）
- [x] Acquisition 级联：providers_attempted, provider_succeeded, output_chars
- [x] Acquisition：http.status_code, body_size（DownloadMeta 返回值）
- [x] OCR span：output_chars, error.type
- [x] sqlite span：rows_written, chunk_count, avg_chunk_chars（通过 `phaseAttrs` 机制）
- [x] semaphore_wait_ms（Semaphore.acquire 返回等待时间）
- [x] M13: DR span tid 分配（dr_llm_call/dr_tool_call 改用 allocateTid）
- [x] M14: reranker_scoring + rerank_api span 加 model
- [x] embed_api span 加 model, batch_size, input_tokens
- [x] lance_write span 改用 vectors_written
- [x] dl:{provider} span 加 error.type, success
- [x] resolve:{provider} span 加 resolved_url
- 跳过（低价值）：resend_count, dl:browser 三属性, page_count/input_bytes, db.operation/db.collection, queue_depth

### Phase 3：LLM stream 层改造 + AI 属性采集 ✅

- [x] LlmAdapter.stream()/streamHistory() 加 onUsage callback（M8）——OpenAI/Anthropic/Gemini
- [x] streamChat / streamChatWithHistory / chatComplete 透传 onUsage
- [x] Embedding/Reranker provider 采集 usage（M9）——OpenAICompatible + vLLM 均已实现
- [x] Planning span：model, input_tokens, output_tokens, cache tokens（通过 SpanHandle.setAttr）
- [x] Answering span：model, input_tokens, output_tokens, cache tokens, ttft_ms（M12）
- [x] Reranker span：model, input_tokens（M10）
- [x] DR dr_llm_call span：model, cache_read_tokens, cache_creation_tokens（M11）
- [x] DR dr:{agentId} span：totalOutputTokens, cacheReadTokens, cacheCreationTokens（M11）
- [x] Compaction span：model, input_tokens, output_tokens
- 跳过（另行实现）：cost（应在分析层后处理，不在 span 采集）、finish_reason（error span 已足够）

### Phase 4：重索引 tracing ✅

- [x] 创建独立 Tracer in `runReindex`，写入 `data/traces/reindex-{timestamp}.trace.json`
- [x] 传 tracer 到 `batchEmbedChunk`（原传 undefined），embed_api/lance_write span 自动生效
- [x] reindex 根 span + re_embed span（try/finally 保护）+ hnsw_rebuild span
- 跳过：rechunk（当前 pipeline 无此阶段）、table_swap（同步 < 1ms）

### Review 修复（2026-04-24，5 reviewer 交叉审查后）

- [x] early_ann span 泄漏：声明提到 try 外，catch 里 end()
- [x] re_embed span 泄漏：backfill 循环包裹 try/finally
- [x] planning/answering 改用 startSpan + SpanHandle.setAttr（不再 getSpans() 直接 mutate）
- [x] Anthropic 移除 `as unknown as` 双重转换，用 SDK 类型化 event.usage + 提取 emitStreamUsage helper
- [x] computeStageBreakdown overlap `<` → `<=`（零时长 span 边界）
- [x] vLLM embedding/reranker 实际读取 usage（原静默忽略）
- [x] VLLMScore.withRetry 补 shouldRetry 排除 AbortError
- [x] mode 检测改用 pipeline_mode 事件（planning span 在所有模式存在，不能用于推断 mode）

## 6. 开放问题

### 已关闭

1. ~~**stream() 返回 usage 的接口设计**~~ → 用 `onUsage?: (u: LlmUsage) => void` callback，不改 AsyncGenerator 返回类型。见 §4.7。
2. ~~**cost 计算**~~ → 从 `model_capabilities.json` 查 `inputCostPer1k`/`outputCostPer1k` 计算，与 `AgentLoop.finalizeStats` 一致。API 不返回 cost。Reranker/Embedding 按请求计价需专门处理。
3. ~~**TTFT 测量点**~~ → QueryExecutor 的 `for await` 循环里，零接口改动。见 §4.7。
5. ~~**Reindex 是否已接入 Tracer**~~ → 确认未接入。`ReindexPipeline.ts` 无 Tracer import，`batchEmbedChunk` 传 `undefined`。Phase 4 需从零搭建。

### 未关闭

4. **trace 文件大小** — 加了属性后 Online trace 预计从 ~42KB 增到 ~130KB。当前规模可接受，不需要压缩。
6. **自建 tracer 收集系统** — 远期方向。客户端上报 trace 到后端，用日志处理框架做跨用户聚合分析。不在当前 scope。

## 7. 信息来源

**标准规范：**
- [OpenTelemetry GenAI Semantic Conventions](https://opentelemetry.io/docs/specs/semconv/gen-ai/)
- [OpenTelemetry HTTP Client Semantic Conventions](https://opentelemetry.io/docs/specs/semconv/http/)
- [OpenTelemetry Database Semantic Conventions](https://opentelemetry.io/docs/specs/semconv/database/)
- [OpenInference Semantic Conventions (Arize)](https://github.com/Arize-ai/openinference/blob/main/spec/semantic_conventions.md)
- [W3C PerformanceResourceTiming](https://w3c.github.io/resource-timing/)

**LLM 可观测平台：**
- [LangFuse Data Model & Token Tracking](https://langfuse.com/docs/observability/data-model)
- [LangSmith Run Schema](https://github.com/langchain-ai/langsmith-sdk/blob/main/python/langsmith/schemas.py)
- [Helicone Request API](https://docs.helicone.ai/rest/request/post-v1requestquery)
- [Arize Phoenix OpenInference](https://arize.com/docs/ax/observe/tracing-concepts/openinference-semantic-conventions)
- [Braintrust Trace Customization](https://www.braintrust.dev/docs/guides/traces/customize)

**RAG 框架：**
- [LlamaIndex Observability](https://developers.llamaindex.ai/python/llamaagents/workflows/observability/)
- [Paper-QA Source (Future-House)](https://github.com/Future-House/paper-qa)
- [Ragas Available Metrics](https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/)

**基础设施可观测：**
- [Temporal SDK Metrics](https://docs.temporal.io/develop/worker-performance)
- [Airflow Metrics Reference](https://airflow.apache.org/docs/apache-airflow/stable/logging-monitoring/metrics.html)
- [Scrapy Stats Collector](https://docs.scrapy.org/en/latest/topics/stats.html)
- [Envoy Cluster Stats](https://www.envoyproxy.io/docs/envoy/latest/configuration/upstream/cluster_manager/cluster_stats)
- [Apache Tika Core Properties](https://tika.apache.org/)
- [GROBID Documentation](https://grobid.readthedocs.io/)

**用户领域知识：**
- "对于 DR 来说，直接按业界标准采集就行了，基础设施和基础管线非 LLM 更重要" — 优先级倒置决策
- "CiteMine 是 8 种标准应用类型的集合体，没有任何单一遥测框架能全覆盖" — 架构认知
- "Sentry 做错误上报，Mixpanel 做遥测" — 三层遥测架构
- "自建 tracer 收集系统，客户端上报 trace 到后端" — 远期方向
