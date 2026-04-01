# 2026-04-01 Codex Performance Review

## 范围与方法

本次复审做了两件事：

1. 逐条核对原报告前 10 条高优先级发现，检查报告中的 `file:line`、当前代码逻辑、以及影响量级是否成立。
2. 独立扫描 `src/`，重点关注 async/await、内存泄漏、并发控制、SQLite WAL、LanceDB、SSE 生命周期、启动时间、10K+ 论文规模扩展性、Provider 注册表、以及序列化/类型转换开销。

结论先给：

- 原始 31 条里，`25` 条可以确认。
- `5` 条只有部分成立，主要问题是量级判断或修复方案被高估。
- `1` 条本质上是 preset/config 选择，不是当前代码缺陷。

---

## 1. 前 10 条高优先级发现复核

| # | 原始结论 | 复核结果 | 复核说明 |
| --- | --- | --- | --- |
| 1 | easyScholar 串行查询 | 确认 | `src/Services/Online/JournalQuality.ts:41-46` 确实串行 `await resolveJournalSerial(...)`；而 `resolveJournalSerial()` 在 `src/Services/Online/JournalQuality.ts:212-227` 每次 easyScholar 成功或 miss 后都会 `await delay(550)`。问题真实，但修复不应是裸 `Promise.all`，而应是限流并发或 staggered queue。 |
| 2 | Unpaywall HEAD 验证串行 | 确认 | `src/Services/Online/PdfSourceDispatch.ts:88-99` 对候选 URL 逐个 `await validate(url)`，直到命中为止。串行 HEAD 明确存在。 |
| 3 | DOI HEAD 重定向无缓存 | 确认 | `src/Providers/FullText/FullTextExtractor.ts:17-33` 的 `resolveDoiUrl()` 每次都发 `HEAD`；`tryExtractFullText()` 在 `src/Providers/FullText/FullTextExtractor.ts:55-60` 每篇论文都可能再次走 DOI 解析，当前文件内没有 DOI 级缓存。 |
| 4 | Journal Quality N+1 查询 | 确认 | `src/Services/Library/PaperRepository.ts:99-109` 在 `batchGetPaperMetadata()` 的结果循环里对每篇论文单独查询 `journalQualityCache`，典型 N+1。 |
| 5 | Ingestion INSERT 逐条执行 | 确认 | `src/Services/Ingestion/Ingestion.ts:389-437` 对 `evidenceObjects` 和 `retrievalViews` 都在事务内逐条 `.insert().run()`，round trip/statement 数量与对象数线性增长。 |
| 6 | Early + Expanded Retrieval 重复 embed | 部分确认 | `src/Services/Query/QueryExecutor.ts:82-92` 的 early ANN 会 embed 原问题；`src/Services/Query/QueryExecutor.ts:118-123` expanded ANN 会 embed planner rewrites。确实有两轮 embedding 成本，但第二轮不是同一输入的机械重复，而且早检索与 query planning 是刻意 overlap。原报告把它当成纯浪费、并建议“合并成单次 embedBatch”，这会牺牲 overlap 带来的 latency hiding。 |
| 7 | Evidence DB 持久化阻塞 SSE 推送 | 确认 | `src/Services/Query/EvidenceBuilder.ts:67-161` 先执行 `insertContexts()`，然后 `src/Services/Query/EvidenceBuilder.ts:163-200` 才逐条 `write("evidence", ...)`。同步 SQLite 写明确阻塞首批 evidence SSE。 |
| 8 | DR `search_library` 无缓存，Evaluator 重复搜索 | 确认 | `src/Services/Query/DeepResearch/Tools.ts:556-579` 的 `executeSearchLibrary()` 每次都重新走 `localRetrieval()` 和 `batchGetPaperMetadata()`；当前 DR query cache 只覆盖 `search_online`，见 `src/Services/Query/DeepResearch/Tools.ts:422-430`。 |
| 9 | DR `batch_execute` 使用率仅 5% | 部分确认 | `src/Services/Query/DeepResearch/Prompts.ts:104-109` 只是在 prompt 中“鼓励” batch，并没有强制工作流或运行时校验。能确认“代码没有 batched-first enforcement”，但不能仅靠源码确认“5% 使用率 / 24-40K tokens / 45-60s”这些量化结论。 |
| 10 | Writer pre-fill 加载 200 chunks/paper | 部分确认 | 真正的根因在 `src/Services/Query/DeepResearch/Orchestrator.ts:39-54` 的 `collectEvaluatorEvidence()`；调用点在 `src/Services/Query/DeepResearch/Orchestrator.ts:235-255` 和 `src/Services/Query/DeepResearch/Orchestrator.ts:274-294`。代码确实 `readPaperChunks(ids, 200)`，但这是“所有候选 paper 合计最多 200 条 chunk”，不是“每篇 paper 200 条”。问题真实，原报告量级描述不准确。 |

---

## 2. 原报告遗漏的性能问题

### A. LanceDB 查询路径没有显式向量索引/标量索引，10K+ 论文会线性变慢

- file:line: `src/Services/Query/LocalRetrieval.ts:221-231`, `src/Services/Ingestion/EmbeddingWriter.ts:156-170`
- 当前行为: 查询侧直接 `openTable("embeddings")` 后执行 `table.search(vector).where(filter).limit(limit).toArray()`；写入侧只有 `createTable()` / `mergeInsert()`。仓库内未发现任何 `createIndex` / `optimize` / IVF / HNSW 建索调用。
- 影响评估: 对 10K+ 论文、数十万向量的库，ANN 检索延迟会随表大小明显增长，`libraryId` / `workId` 过滤也无法利用显式标量索引。写入越来越多后，查询抖动会更明显。
- 具体修复建议: 在首次建表或 bulk ingest 完成后创建持久向量索引；对 `libraryId`、`workId` 建标量索引；记录索引状态并在 embedding 维度或模型变更后重建。

### B. 启动阶段会做全量跨存储一致性扫描，冷启动成本随库大小线性增长

- file:line: `src/DB/Seed.ts:376-448`
- 当前行为: `initializeDatabase()` 启动时必定执行 `ensureCrossStoreConsistency()`；该函数会拉取 LanceDB 全部 embedding id、SQLite 全部 `retrieval_views.id`，构建两个 JS `Set` 后再做差集清理。
- 影响评估: 冷启动是 `O(total_vectors + total_views)` 的时间和内存成本。10K+ 论文、10^5 级别向量时，这会直接推迟服务 ready 时间，并造成启动尖峰内存。
- 具体修复建议: 把 orphan cleanup 改到后台任务；仅在 dirty shutdown / schema change 后触发；或维护增量 tombstone / watermark，避免每次启动都做全表 materialize。

### C. 在线搜索超时只 race，不取消底层 provider 工作

- file:line: `src/Services/Online/SearchDispatch.ts:121-135`
- 当前行为: `searchProvider()` 用 `Promise.race()` 包一个超时 Promise，但 provider 本身继续执行；同时 `SearchProviderFactory` 签名 `src/Lib/ProviderRegistry.ts:53-58` 也没有 `AbortSignal` 参数。
- 影响评估: 超时 provider 仍会继续占用 socket、浏览器、API quota 和 CPU；多次搜索叠加时，会出现“前台超时了，后台还在干活”的隐性资源泄漏。
- 具体修复建议: 给 provider 接口统一加 `AbortSignal`；超时使用 `AbortController` 真正取消底层请求；清理定时器，避免 timeout 之后的悬挂任务。

### D. SSE 写队列没有上限，慢客户端会积压未发送事件

- file:line: `src/Lib/SSE.ts:25-40`
- 当前行为: `createSseResponse()` 里把所有写操作串到一个 `writeQueue` Promise 链上；调用方不等待写入完成，也没有队列长度/字节数上限。
- 影响评估: 如果前端消费慢、网络抖动、或单个 query 产生大量 `answer_delta` / DR thinking event，服务端会持续积压序列化后的事件字符串，导致内存上涨和 GC 压力。
- 具体修复建议: 增加 `maxQueuedBytes` / `maxQueuedEvents`；对 `answer_delta` 和 thinking 类事件做合并/丢弃策略；超过阈值时主动 abort 生产者而不是无限堆积。

### E. SQLite 开了 WAL，但没有任何 checkpoint 策略

- file:line: `src/DB/Client.ts:20-25`
- 当前行为: 只设置了 `journal_mode=WAL`、`busy_timeout`、`synchronous=NORMAL`；仓库内没有 `wal_autocheckpoint` / `wal_checkpoint(...)` 调用。`src/Entry.ts:28-33` 关闭时只有 `PRAGMA optimize`。
- 影响评估: 连续 ingestion / DR event 写入时，`app.db-wal` 可能长期增长，把 checkpoint 成本推迟成偶发大尖峰；这会放大磁盘抖动、恢复时间和重启成本。
- 具体修复建议: 配置 `PRAGMA wal_autocheckpoint`；在大批量 ingest/embedding 结束后做 `wal_checkpoint(PASSIVE)`；优雅停机时补一次 `wal_checkpoint(TRUNCATE)`。

### F. BaseStep 等待 semaphore 时没有传递 abort signal

- file:line: `src/Lib/BaseStep.ts:56-59`
- 当前行为: `Semaphore.acquire()` 明明支持 `signal`，但 `BaseStep.run()` 调用的是 `await sem.acquire()`，没有把 `ctx.signal` 传进去。
- 影响评估: 被取消的 query 如果正卡在 fulltext/download/OCR semaphore 上，会继续留在等待队列里，拿到 permit 后还可能继续执行，浪费稀缺并发槽位。
- 具体修复建议: 改成 `await sem.acquire(ctx.signal)`；把 `AbortError` 视为正常取消分支，不要继续进入 step 执行。

### G. Embed backpressure 等待路径同样没有传递 abort signal

- file:line: `src/Lib/BoundedQueue.ts:42-49`, `src/Services/Ingestion/IngestionPipeline.ts:349`, `src/Services/Ingestion/IngestionPipeline.ts:394`
- 当前行为: `BoundedQueue.push()` 支持 `signal`，但 `pushBatch()` 没有；两条 ingestion 路径在把 `pendingEmbeddings` 推入队列时都直接 `await ctx.embedQueue.pushBatch(...)`。
- 影响评估: 当 embed flusher 变慢或客户端已取消时，OCR/fulltext worker 仍可能继续阻塞在 embed 队列上，延长资源占用时间并放大取消尾延迟。
- 具体修复建议: 给 `pushBatch(items, signal)` 加信号参数；在 `IngestionPipeline` 里传入 `ctx.signal`；若已取消则立即停止继续向 embed 队列施压。

### H. DR 事件序号缓存按 queryId 永久增长

- file:line: `src/Services/Query/DeepResearch/DrEventRepository.ts:9-24`
- 当前行为: `seqCounters` 是全局 `Map<string, number>`，每个 DR query 都会占一个 entry；当前模块没有对应的清理 API。
- 影响评估: 这是一个缓慢但确定的内存泄漏。服务运行越久、DR query 越多，`seqCounters` 越大。
- 具体修复建议: 增加 `clearDrEventState(queryId)`；在 query done/error/cancel 之后清掉对应计数；必要时加 LRU 上限。

### I. PDF render worker 崩溃后，挂起请求不会被 reject

- file:line: `src/Lib/PdfRenderPool.ts:68-71`, `src/Lib/PdfRenderPool.ts:82-85`
- 当前行为: worker `error` 事件只是 `console.error()`；`this.pending` 里等待该 worker 返回的 Promise 不会自动 reject，也没有自动重建 worker。
- 影响评估: 一旦 render worker 崩溃，调用方会长时间悬挂，`pending` Map 也会继续持有 resolver/rejector，属于并发控制漏洞和内存泄漏风险。
- 具体修复建议: 为每个 worker 跟踪 outstanding request id；在 `error` / `exit` 时批量 reject；必要时自动重建 worker 并恢复服务。

### J. 启动阶段会急切导入所有 provider，实现了 typed registry，但牺牲了冷启动

- file:line: `src/Entry.ts:12-13`, `src/Lib/ProviderRegistry.ts:22-49`, `src/Lib/ProviderRegistry.ts:153-158`
- 当前行为: 进程启动后立即 `registerAllProviders()`；ProviderRegistry 通过静态 import 把 Search/Download/OCR/FullText/PdfSource 全量拉进来，即使当前 preset 根本没启用大部分 provider。
- 影响评估: 冷启动更慢，常驻 RSS 更高；对于只做本地检索或只启用少数 provider 的场景，预热成本明显高于实际需要。
- 具体修复建议: 改成按配置注册，或保留 typed facade 但把重模块延迟到首次使用时再 import；对 browser/OCR/provider 这类重依赖优先做懒加载。

### K. 热路径上的 `getSettings()` 每次都同步查库并完整 JSON 反序列化

- file:line: `src/Services/Settings.ts:23-26`
- 当前行为: 每次 `getSettings()` 都执行同步 SQLite 读取、`JSON.parse(row.payload)` 和 schema parse。全仓库有 18 个调用点，覆盖检索、在线搜索、journal quality、provider 实例化等热路径。
- 影响评估: 单次成本不大，但这是稳定存在的同步 I/O + 反序列化开销，查询链路里会被重复支付，属于典型“看起来小、叠起来明显”的热路径损耗。
- 具体修复建议: 引入进程内 `{version, settings}` cache；`replaceSettings()` 成功后原地刷新缓存；只有 version 变化时才重新 parse。

---

## 3. 对原始 31 条发现的准确性评价

### 总结

- 确认: `25 / 31`
- 部分确认: `5 / 31`
- 有误或本质上属于配置选择: `1 / 31`

### 明细

| # | 评价 | 备注 |
| --- | --- | --- |
| 1 | 确认 | 串行 + 固定 delay 存在；但修复不应是裸并行。 |
| 2 | 确认 | Unpaywall location 的 HEAD 验证是串行的。 |
| 3 | 确认 | DOI redirect 解析无跨论文缓存。 |
| 4 | 确认 | `batchGetPaperMetadata()` 内部存在 N+1 journal quality lookup。 |
| 5 | 确认 | SQLite insert statement 数量与 object/view 数线性增长。 |
| 6 | 部分确认 | 有两轮 ANN embedding，但不是同一输入的纯重复；原修复会破坏 planning overlap。 |
| 7 | 确认 | evidence 先落库后 SSE。 |
| 8 | 确认 | `search_library` 无 query cache；原 token 量级取决于 agent 行为，但方向正确。 |
| 9 | 部分确认 | prompt 只“建议” batch；5% 使用率和 token/runtime 数字无法从源码验证。 |
| 10 | 部分确认 | overfetch 真实存在，但 `200` 是所有 paper 合计上限，不是每篇 200 chunk。 |
| 11 | 确认 | 每步确实会注入多条 SYSTEM 风格提醒；严格说是 `user` role 消息，不是 `system` role。 |
| 12 | 部分确认 | `0.6` 阈值存在，但“过早触发”是经验判断，不是代码可直接证实的事实。 |
| 13 | 确认 | coherence review 默认总是运行。 |
| 14 | 部分确认 | prompt 体量问题存在，但“108-200K tokens”需要运行时遥测支撑。 |
| 15 | 有误 / 配置项 | 代码支持 coordinator/researcher/evaluator/writer 分别配置模型；“都用贵模型”是当前 preset 选择，不是实现缺陷。 |
| 16 | 确认 | HEAD 结果没有缓存。 |
| 17 | 确认 | DOI→PMCID 查询没有缓存。 |
| 18 | 确认 | `Management.ts` 多处 `select()` 未做列投影；影响是真的，但量级偏低。 |
| 19 | 确认 | top journals 先 `GROUP BY` 再 JS `sort/slice`。 |
| 20 | 确认 | `findCrossLibraryContent()` 按 DOI 单列查，没命中 `(doi, library_id)` 复合索引的最佳形态。 |
| 21 | 确认 | works + journalQuality 目前是两次查询再 Map merge；但 JOIN 收益可能小于原报告表述。 |
| 22 | 确认 | AcquisitionPipeline 确实没有 stall detection；该机制只出现在 IngestionPipeline。 |
| 23 | 确认 | `pMapConcurrency=50` 与下载/全文 semaphore 并发不一致，属于调度效率问题。 |
| 24 | 确认 | RRF 里两处 object spread 都存在。 |
| 25 | 确认 | QueryPlanner 总是先 `jsonrepair()` 再 `JSON.parse()`。 |
| 26 | 确认 | HTML table row 解析里 `cellRegex` 在循环中重复创建。 |
| 27 | 确认 | `work.journal.toLowerCase().trim()` 在 filter loop 内重复。 |
| 28 | 确认 | evidence block 元数据较重，确实放大 token。 |
| 29 | 确认 | `FORMAT_INSTRUCTIONS` 明显偏长。 |
| 30 | 确认 | `Schema.ts` 与 `Seed.ts` 的索引定义不一致。 |
| 31 | 确认 | visual embedding 逐条串行。 |

### 额外判断

- 被高估的主要是: `#6`, `#9`, `#10`, `#12`, `#14`
- 被低估或原报告没有展开的主要是:
  - LanceDB 没有显式索引
  - 启动阶段全量 cross-store consistency scan
  - 搜索超时不取消底层 provider
  - SSE 无上限背压
  - WAL 没有 checkpoint 策略

