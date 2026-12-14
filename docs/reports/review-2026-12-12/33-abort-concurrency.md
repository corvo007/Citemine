# 取消信号端到端穿透与并发控制 审查报告

范围：`src/` 全量，横切检查原则 8、教训 #23–#26、#74、#76。审查基线：main，HEAD 76380914。

## 摘要

| 严重度 | 条数 |
|---|---|
| P0 | 0 |
| P1 | 1 |
| P2 | 7 |
| P3 | 5 |

整体评价：取消信号的主干链路（Routes → TaskRegistry → QueryExecutor / Orchestrator → OnlineSearch → SearchDispatch → Providers → HttpClient，以及 DR AgentLoop → Tools）基本完整，`withRetry` 的 44 处调用没有一处缺少 AbortError 排除。主要缺口集中在三处：

1. 批量入库的另一条入口 `IngestPapers` 没有跟上 11-09 的"撤回 pending 论文"修复。
2. OCR 提供方的辅助请求，以及 OCR race 模式的输家，没有接上取消信号。
3. 用"AbortError"表示"锁等待超时"，让超时与用户取消无法区分。

## 发现

### [X3-01] P1 · D（原则 2/20，#74）+ A · `IngestPapers` 在向量未写全时不撤回 `pending` 论文

位置：`src/Services/Ingestion/IngestPapers.ts:81-131`；对照 `src/Services/Ingestion/IngestionPipeline.ts:198`、`src/Services/Online/OnlineSearch.ts:192`。

证据：

```ts
// IngestPapers.ts:122-131
const embed = await embedDone;
...
} else {
  const failedIds = ingested.filter((id) => getWorkEmbeddingStatus(id) !== "ready");
  if (failedIds.length > 0) {
    await cleanupLanceDbForWorks(failedIds);
    for (const id of failedIds) cleanupFailedWork(id);
  }
```

分析：

- `ingestPaperCore` 先把论文行、证据对象和检索视图提交到 SQLite，`embeddingStatus` 为 `"pending"`（`IngestionWriter.ts:35`）。向量入队随后才发生（`IngestionPipeline.ts:490-492` 的 `pushAllEmbeddings`）。
- 入队被取消信号或已关闭的队列截断时，`pushAllEmbeddings` 抛 `Stopped after queueing k of n vectors`。该论文不会进入 `ingested`，而是在 `acquirePapers` 的通用 catch 里记成 `failed`。
- `IngestPapers` 只清理 `ingested` 里状态不是 `ready` 的论文，从不清理这批"入队失败"的论文。
- 对照 `docs/plans/2026-11-09-pending-works-after-embedding-failure.md`：同一缺陷已在 `runIngestionPipeline` 和 `onlineSearch` 里用 `withdrawUnembeddedWorks` 修复。`IngestPapers` 是第三个入口，被漏掉了。

触发路径（均可达）：

1. MCP `ingest_papers` → `POST /api/papers/ingest`。`Papers.ts:346` 把 `c.req.raw.signal` 传给 `ingestPapers`。MCP 客户端的工具超时或断开会 abort 该信号。
2. DR 的 `ingest_papers` 工具（`PaperTools.ts:172`）和 `CoCitedRecall.ts:79`，在 DR 被取消时触发。
3. 5 分钟总超时 `INGEST_TIMEOUT_MS`（`IngestPapers.ts:37`）到期，或 embedding 服务整体故障。

后果：论文的 FTS 行已落库并被打上库标签，但没有（或只有部分）向量。它们能被全文检索命中并被引用，下次启动时 `maintainWorksAtStartup` 把它们当作"stale pending works"删掉，引用过它们的证据卡失去论文。这正是 11-09 记录的现象。

建议：`ingestPapers` 在 `await embedDone` 之后调用 `withdrawUnembeddedWorks(attempted)`，其中 `attempted` 是本次尝试入库的全部 workId（含 `failed` 的）。这与 `OnlineSearch.ts:192` 一致，并删掉 `failedIds` 这段手写清理。

置信度：中高。我读通了调用链，没有实际运行。

### [X3-02] P2 · D（#74）+ A · `IngestPapers` 超时/取消后以"成功形态"返回，未尝试的论文不在任何清单里

位置：`src/Services/Ingestion/IngestPapers.ts:36-39, 110-131`；`src/Services/Ingestion/AcquisitionPipeline.ts:105-115`。

证据：

```ts
// AcquisitionPipeline.ts:108-114
try {
  if (signal?.aborted === true) return;
  ...
} catch (err) {
  if (err instanceof Error && err.name === "AbortError") return;
```

分析：

- `effectiveSignal` 合并了调用方信号和 `AbortSignal.timeout(300_000)`。`acquirePapers` 对 AbortError 一律静默 return。
- `ingestPapers` 在 `await acquirePapers(...)` 之后不检查 `effectiveSignal`，也不为"未尝试"的论文生成 `failed` 条目，直接返回 `{ingested, skipped, abstractOnly, failed}`。
- 5 分钟超时到期时，没处理的论文既不在 `ingested` 也不在 `failed` 里。DR 的 `executeIngestPapers`（`PaperTools.ts:200`）只打印 `Ingested 3/10 papers`，Agent 不知道发生了超时，也看不到哪些候选没试。
- 用户取消时，上层随后会因信号抛 AbortError，没有这个问题。只有"内部超时"这条路径暴露。

建议：`ingestPapers` 在 `acquirePapers` 返回后，若 `effectiveSignal.aborted` 且调用方信号未 abort，则把未处理的论文并入 `failed`，原因写 `ingest timed out after 5 min`。调用方信号已 abort 时，`throwIfAborted()` 向上传播。

置信度：中高。

### [X3-03] P2 · D（原则 8）· OCR race 模式：`Promise.any` 的输家没有被取消

位置：`src/Services/Ingestion/OCR.ts:69-106`。

证据：

```ts
const promises = active.map(async (config) => {
  ...
  const regions = await callProvider(config, pdfPath, skipImages, signal, stageTarget(traceOpts, sp?.id));
  ...
});
try {
  const winner = await Promise.any(promises);
  return winner.regions;
```

分析：

- 每个 provider 只拿到调用方的 `signal`，没有"赢家产生后取消其余"的 AbortController。对照同样做竞速的 `SciHub.ts:116-141`、`OaDirect.ts:79-92`、`PdfSourceDispatch.ts:215-218`，它们都有 `raceController.abort()`。
- 触发条件：`ocr.ocrMode === "race"` 且启用了两个及以上 provider（设置页 `SectionsSources.tsx:464` 提供该选项，默认是 `fallback`）。
- 后果：输家（MinerU、GLM、Paddle 的云端任务，或本地提取）继续跑到超时，消耗 API 额度。本地提取通过 `LocalExtractorThread.runJob` 投到同一个 Worker 线程（`LocalExtractorThread.ts:226`），输家剩余页数会占住线程，推迟下一篇的提取（这一点是我对线程模型的推断，置信度中）。

建议：`race()` 内建一个 `AbortController`，用 `AbortSignal.any([signal, raceAc.signal])` 传给每个 provider，`Promise.any` 返回后 `raceAc.abort()`。

置信度：高（缺失本身）。

### [X3-04] P2 · A/D（原则 8）· 快搜回答失败后，后台"判读"任务继续跑

位置：`src/Services/Query/QueryExecutor.ts:731-741, 865-870, 884-905`；`src/Lib/Pipeline/TaskRegistry.ts:106-148`。

证据：

```ts
// QueryExecutor.ts:731-741
const judgeGraceAc = new AbortController();
const judging = rationale.explain(ctx, explainCount, { ..., graceSignal: judgeGraceAc.signal })
  .then(() => null, (err: unknown) => err);
```

分析：

- `judging` 启动后与回答流并行。回答流（`streamChat`，`QueryExecutor.ts:787`）若因非取消原因抛错（供应商 5xx 耗尽重试、`ANSWER_TIMEOUT_MS` 5 分钟到期），控制流直接跳到 `catch (err)`。
- `judgeGraceAc` 是 try 块内的局部变量，catch 够不到它。`TaskRegistry` 在 executor 抛错后也不 abort 该任务的 `AbortController`，只有 `cancelTask` 会。
- 因此判读（`explainEvidence`，每批最多 3 次 LLM 调用，每次 120 s 超时，见 `EvidenceRationale.ts:40,123-157`）在 run 已标记 error 之后继续消耗 LLM 额度，并通过 `saveEvidenceRationales`（`EvidenceRationale.ts:~485`）往一个已失败的查询里写判读结果。
- 通用根因：`startBackgroundTask` 没有"任务结束后让由它派生的后台工作失效"的机制。

建议：把判读用的 AbortController 提到 try 之外，在 catch/finally 中非取消路径 `abort()`。注意 `RunRationale.ts:140` 的 grace 分支会在 grace 信号触发时发"超时"提示，应使用独立的"run 已失败"信号，不要复用 `judgeGraceAc`。

置信度：中高。

### [X3-05] P2 · A · `cleanupLanceDbForWorks` 的锁等待超时以 AbortError 抛出，不是 `Result.fail`，也与用户取消无法区分

位置：`src/Services/Ingestion/EmbeddingWriter.ts:335-341, 184-186`；调用方 `IngestionPipeline.ts:241`、`Reextraction.ts:184,309`、`WorkMaintenance.ts:40`；`ReindexPipeline.ts:247,334`；`src/Lib/Concurrency/Semaphore.ts:13-16,33-37`。

证据：

```ts
// EmbeddingWriter.ts:338-341
const lockSignal = AbortSignal.timeout(30_000);
await lanceWriteLock.acquire(lockSignal);   // 在 try 之外
try { ...
```

分析：

- 函数签名承诺返回 `Result<void>`，文档注释写"A failure is returned (and logged)"。`acquire` 位于 `try` 之外，30 s 超时时 `Semaphore` 抛出 `name === "AbortError"`（消息 `Semaphore acquire aborted`）的普通 Error，直接 reject。
- `withdrawUnembeddedWorks`（`IngestionPipeline.ts:241`）对其没有 try/catch。在 `onlineSearch` 里它位于 `await embedDone` 之后（`OnlineSearch.ts:192`），异常会穿出 `onlineSearch`。
- `QueryExecutor` 的 catch 用 `err instanceof AbortError`（类）或 `signal.aborted` 判断取消，都不成立，于是走 `setQueryError` 后 `throw`。`withErrorContext` 对 `name === "AbortError"` 的错误原样返回，`TaskRegistry.ts:117` 又因为 `err.name === "AbortError"` 而**不发 `error` 事件**。结果：数据库里查询是 error，前端收到的是一个没有答案的 `done`，既无错误提示也无取消提示。
- 同类的 `batchEmbedChunk` 加锁（`EmbeddingWriter.ts:186`）超时，会让 `ReindexPipeline.ts:247` 的 `err.name === "AbortError"` 分支把它当成用户取消，打印 "cancelled by user" 并回滚（`ReindexPipeline.ts:450-453`）。因为 reindex 期间常规入库被拒绝，此路径概率低。
- 触发条件：`lanceWriteLock` 被占用超过 30 s。`EmbeddingWriter.ts:181-183` 的注释承认高并发 DR 下这会发生。

建议：把 `cleanupLanceDbForWorks` 的 `acquire` 移进 `try`，并在超时时返回 `fail(new TimeoutError(...))`。更根本的做法是让 `Semaphore.acquire` 在 `signal.reason` 是 TimeoutError 时抛 `TimeoutError`，不再统一冒充 AbortError。

置信度：中（调用链已读通，30 s 争用是否频繁取决于负载）。

### [X3-06] P2 · B/D（原则 8、7）· 取消后，embed flusher 在途批次不可取消，`onlineSearch`/`IngestPapers` 要等它们跑完

位置：`src/Services/Ingestion/EmbedFlusher.ts:58`；`src/Services/Ingestion/IngestionPipeline.ts:166-171`；`src/Services/Online/OnlineSearch.ts:187-188`；`src/Services/Ingestion/IngestPapers.ts:114-115`。

证据：

```ts
// EmbedFlusher.ts:58
const task = batchEmbedChunk(batch, tracer)    // 没有 signal 参数
```

分析：

- `IngestionPipeline.ts:166-168` 的注释说明这是有意设计："A stop ends the run here too ... the vectors already queued are still written, so each paper is either complete or rolled back below"。这个设计解决的是一致性。
- 一致性并不要求取消时仍等待网络调用：`withdrawUnembeddedWorks` 已经能撤回向量不全的论文。目前取消后的延迟等于 embedding 请求的最坏耗时。`embedBatch` 内每个请求 `withRetry` 3 次，每次 `timeoutMs`（默认 30 s），再加退避和 429 地板（10 s 起）。
- 对快搜：`QueryExecutor` 只有在 `onlineSearch` 返回后才写 `cancelled` 状态（`QueryExecutor.ts:896-903`），所以用户点取消后，页面可能在 embedding 慢或限流时长时间停留，而不是立即结束。

建议：给 `runEmbedFlusher` 传入 run 的 signal，flusher 内 `batchEmbedChunk(batch, tracer, signal)`。被打断的论文由现有的 `withdrawUnembeddedWorks` 撤回，与 `pushAllEmbeddings` 截断后的处理一致。

置信度：中（延迟上界取决于供应商表现，没有实测）。

### [X3-07] P2 · D（#26）· OCR 提供方的辅助请求没有接 `signal`

位置：`src/Providers/OCR/PaddleOCR.ts:57,191-221`；`src/Providers/OCR/GlmOcr.ts:93,190-211`；`src/Providers/OCR/MinerU.ts:89,127-146,184-188,212`；`src/Providers/Download/FetchDownload.ts:30-45`。

证据：

```ts
// PaddleOCR.ts:57  parsePdfWithPaddleOcr 有 signal，却没传给 saveImages
const localImages = await saveImages(page.images, mediaDir, pageNum);
// PaddleOCR.ts:209-217
await withRetry(async () => { const imgResponse = await http.fetch(value, { timeout: 15_000 }); ... },
  { label: `image download ${refPath}`, attempts: 3, baseDelayMs: 1000 });
```

分析：

- Paddle 和 GLM 逐张顺序下载图片，每张 `withRetry` 2–3 次，每次 15 s 超时。外层 `catch` 吞掉所有错误并 warn。取消信号在这个循环里完全不可见，OCR 在取消后仍把所有图片下完，然后正常返回。
- 返回之后，`ingestPaperCore` 在 OCR 与 SQLite 写入之间没有任何 abort 检查（`Ingestion.ts` 只在 `:134,:145` 使用 signal），取消后仍会写一篇论文。`pushBatch` 只在队列满时才检查信号（`BoundedQueue.ts:45-48`），所以通常整篇仍完整入库。
- MinerU：`requestUploadUrl`（`:135`）和轮询请求（`:184`）没传 `signal`，轮询间隔用的是不可中断的 `sleep`（`:212, 375-377`）。取消延迟最多 3 s 加 15 s。
- `headCheckPdfUrl`（`FetchDownload.ts:39`）的签名是 `(url, timeoutMs)`，`PdfSourceDispatch` 的 `validate` 回调类型 `(url) => Promise<boolean>` 没有 signal 参数。DOI 竞速（`PdfSourceDispatch.ts:215`）里输家的 HEAD 请求在 `raceController.abort()` 后仍跑完，最多 5 s。
- 触发条件：启用云端 OCR 提供方且 `skipImages=false`（`DefaultSettings.ts:67` 默认为 true，用户关掉才会下载图片）。MinerU 的缺口不依赖该设置。

建议：把 `signal` 传进 `saveImages`/`downloadImage` 及其 `withRetry` 和 `http.fetch`，并让循环在 AbortError 时重抛（目前的"跳过失败图片"catch 应只吞非取消错误）。MinerU 的两个请求补 `signal`，`sleep` 换成 `abortableSleep`。`validate` 回调增加 `signal` 参数。

置信度：高。

### [X3-08] P2 · B · 视觉嵌入无界并发，并绕过了嵌入端点的请求限流器

位置：`src/Services/Ingestion/EmbeddingWriter.ts:133-160`；`src/Providers/Embedding/VLLMMessages.ts:73-96`；对照 `src/Providers/Embedding/RequestLimiter.ts:3-12`。

证据：

```ts
// EmbeddingWriter.ts:134
const visualResults = await Promise.allSettled(
  visualEmbeddings.map(async (emb) => { ... await provider.embedVisual!(emb.text, imagePath, signal) ...
```

分析：

- `RequestLimiter.ts` 的注释写明 `concurrency` 约束的是发往该端点的在途请求数。`embedBatch` 通过 `embeddingRequestLimiter` 遵守，`embedVisual` 的 `withRetry(...)`（`VLLMMessages.ts:78-87`）没有 `limiter.acquire`，外层 `Promise.allSettled(map)` 也没有并发上限。
- 一篇有 N 张图的论文会同时发出 N 个 `/embeddings` 请求（带 base64 图片），叠加 `embedBatch` 的请求，会让端点超出配置的并发。注释记录过 8 路并行入库曾因此在 10-24 超时。
- 触发条件：`vllm_messages` 类 embedding provider（唯一 `supportsVisual = true`）且 `skipImages=false`。仅此一种配置，所以定 P2。
- `allSettled` 之后已经有 `signal?.throwIfAborted()` 和对 rejected 的重抛，取消语义正确。

建议：用 `embeddingRequestLimiter` 的同一个信号量包住 `embedVisual`，或在 `EmbeddingWriter` 里用 `pMap(..., { concurrency: config.concurrency })` 替换 `allSettled(map)`。

置信度：高（代码层面）。

### [X3-09] P3 · B/D（原则 8）· `embedBatch`/重排器的 `pMap` 在首个批次失败后，其余在途批次继续重试

位置：`src/Providers/Embedding/OpenAICompatible.ts:60-84`；`src/Providers/Embedding/VLLMMessages.ts:51-67`；`src/Providers/Reranker/Batched.ts:67-80`。

分析：`pMap(..., { stopOnError: true })` 在首个失败时 reject，并停止启动新任务，但已在途的批次各自带着 `withRetry`（3 次，429 时地板 10–20 s）继续运行，直到自己成功或耗尽。它们传入的 `signal` 只是调用方的信号，没有"兄弟失败即取消"的内部控制器。受 `concurrency` 约束（4/16），所以最多是"整体已失败后，仍有至多 concurrency 个批次在后台重试"，仅在失败路径上多耗额度和占用限流槽。

建议：在 `embedBatch` 内建一个 `AbortController`，用 `AbortSignal.any` 合并后传给各批次，首个失败时 `abort()`。

置信度：中。

### [X3-10] P3 · D（原则 8，"race 输家是否 abort"）· DR 工具 15 分钟 `stepTimeout` 的输家不取消

位置：`src/Services/Query/DeepResearch/AgentLoop.ts:605-625`。

证据：

```ts
const outcome = await Promise.race([executeTool(call, ctx), stepTimeout]);
if (outcome === "timeout") { ... return { result: formatToolError(call, timeoutError), ... }; }
```

分析：超时后 `executeTool` 继续在后台运行，用的是整个 Agent 的 `ctx.signal`。Agent 已拿到"工具超时"的结果并进入下一步，但那次工具调用（可能是 `ingest_papers` 等有副作用的调用）仍在写库。注释说"各工具有自己更紧的超时"，ingest 有 5 分钟，所以实际上很难触及 15 分钟，仅作为兜底失效。

建议：每次工具调用建一个子 `AbortController`，与 `ctx.signal` 合并后放进 `{...ctx, signal: callSignal}`，超时时 `abort()`。

置信度：中（兜底路径，概率低）。

### [X3-11] P3 · D（#23）· 取消路径上的等待：错误名不对、监听器未移除、已取消时不检查

位置：`src/Services/Query/DeepResearch/UserInteraction.ts:27-52`；`src/Services/Query/DeepResearch/AgentLoopSupport.ts:74-84`；`src/Services/Query/DeepResearch/UserCheckpoint.ts:60-65`；`src/Services/Query/DeepResearch/Tools.ts:489`。

证据：

```ts
// UserInteraction.ts:40-47
signal?.addEventListener("abort", () => {
  clearTimeout(timer); this.pending.delete(interactionId);
  reject(new Error("Agent aborted while waiting for user response"));   // name 为 "Error"
}, { once: true });
```

分析：

- `waitForResponse` 和 `callWithGateRetry` 的等待都以普通 `Error` reject，`name !== "AbortError"`。`UserCheckpoint.ts:62-65` 的注释写"AbortError must propagate (教训 #23)"，但因为名字不对，这个分支永远进不去，取消时落入 `return opts.defaultResponse`（视为用户选"proceed"）。`Tools.ts:489` 对 `batch_execute` 里的 `ask_user` 也认不出取消。
- 目前没有造成实际损害：Orchestrator 在下一轮循环顶部（`Orchestrator.ts:247-250`）检查 `signal.aborted` 并抛错，`AgentLoop` 也有 `isAborted()` 兜底。风险是代码依赖这些兜底。
- 另外两点：信号已经 abort 时直接 `addEventListener` 不会触发，会等满 60–300 s 的超时；正常 resolve 后监听器不摘除，长期存活的信号上会累积闭包。

建议：构造 `name = "AbortError"` 的错误（复用 `AbortError` 类），入口先 `signal?.throwIfAborted()`，resolve 时 `removeEventListener`。

置信度：高（缺陷本身）；影响低。

### [X3-12] P3 · D（原则 8，"预约后失败要归还"）· 速率槽位在取消时不归还

位置：`src/Services/Online/JournalQuality.ts:104-111`；`src/Providers/Domain/DatabaseShared.ts:18-26`。

证据：

```ts
// DatabaseShared.ts:23-25
const now = Date.now(), start = Math.max(now, nextRequestAt.get(host) ?? 0);
nextRequestAt.set(host, start + interval);          // 先预约
if (start > now) await delay(start - now, undefined, { signal });   // 取消时不归还
```

分析：先 `nextStartAt = startAt + spacing`（预约），再 `sleep(..., {signal})`。被取消的等待者留下的槽位不会归还，后续请求要多等 spacing 的整数倍。`paceRequest` 的 interval 是 250–1000 ms，一个 DR 被取消时，若有 10 个并行数据库请求排队，下一次对同一 host 的请求会多等约 10 s。JournalQuality 有 8 个许可的限制，影响更小（约几秒）。

建议：取消时回退（`nextRequestAt.set(host, Math.min(current, start))` 当它仍等于 `start + interval` 时），或让等待者在睡眠前不预约、醒来后再检查。

置信度：中。影响小。

### [X3-13] P3 · D（#26）· `runToolCallGroup` 的 `slots.acquire()` 不带 `signal`

位置：`src/Services/Query/DeepResearch/ToolCallSchedule.ts:66, 84`。

分析：`MAX_CONCURRENT_TOOL_CALLS = 10`，函数没有 `signal` 参数。同组超过 10 个并发安全调用时，排队的调用在取消后仍会拿到槽位并启动 `run(call)`，随后在各工具内部因 `throwIfAborted` 或 fetch 失败而结束。损害很小。

建议：给 `runToolCallGroup` 加 `signal` 并传给 `slots.acquire(signal)`。

置信度：高；影响很小。

## 已检查未发现问题的方面

- **`withRetry` 全部 44 个调用点**：自定义 `shouldRetry` 的 8 处（GlmOcr、PaddleOCR、FetchDownload、Unpaywall、EuropePmc、EvidenceRationale、QueryPlanner、LocalModels/Download）都排除了 AbortError，其余走 `defaultShouldRetry`（`Retry.ts:6-14`，已排除）。传入 `signal` 的覆盖完整，只有 X3-07 里的两处图片下载没传。
- **`Promise.allSettled` 全部 14 处**：`SearchDispatch.ts:88`、`LocalRetrieval.ts:121`、`LocalMetadata.ts:78,132`、`EvidenceRationale.ts:474,503`、`ToolCallSchedule.ts:68`、`Tools.ts:461`、`EmbeddingWriter.ts:134` 都在其后重抛 AbortError 或 `throwIfAborted()`。其余是遥测与关停代码。
- **`Promise.race`/`raceFirstSuccess`**：`SearchDispatch.searchOneQuery` 的超时分支会 `ac.abort()`；`SciHub`、`OaDirect`、`PdfSourceDispatch` 竞速后均 `abort()` 输家；`AcquisitionRace` 的每个分支有独立控制器，catch 中统一 `cancelWithAbortError`。例外见 X3-03、X3-10。
- **Semaphore/并发配额**：`Semaphore.acquire` 先递减再等待，取消时移出队列；`RankedQuota` 按排名分配名额（教训 #76），取消时 `close()`；`BoundedQueue` 的 push/drain 对信号响应正确；`chatWithTools` 的 gate 在 `acquire` 成功之后才进入 `try/finally release`。
- **`TaskRegistry`**：取消只通过 `cancelTask`（以及同 id 重启、关停时的 `cancelAllTasksAndWait`）；SSE 断开只 `detachObserver`，不取消任务；`write` 在任务完成后为空操作，取消后不会再向前端推事件。
- **sleep/退避**：`withRetry` 的退避、`waitHostCooldown`、`DatabaseShared.paceRequest`、`JournalQuality.nextStart`、`WriterSubsections`/`Orchestrator` 的 stagger 都用可中断的 `delay`/`abortableSleep`；`AcquisitionRace.waitTimer` 在 abort 时清理定时器；`SearchDispatch` 与 `CandidateSearch` 的 `setTimeout` 在 `finally` 清理。
- **HttpClient**：`fetchWithNodeTls` 与 Impit 路径都组合了 `signal` 与超时，`abortAwareBody` 补上了 impit 在读取响应体阶段抛出的非标准 abort 错误。
- **LLM 适配层**：`cutShort` 区分取消与超时，`streamWithPreTokenRetry` 在已有输出、已取消、非重试错误时不再重试，`chatWithTools` 的半截回复在取消后不会被当作答案。
- **DR**：`Orchestrator` 的 `roundSignal` 联动、`WriterSubsections` 的 `chapterAbort`、`EvidenceRationale` 批次与补问的 gate 释放顺序都正确。
- **ReindexPipeline**：用户取消路径（循环顶部检查、`batchEmbedChunk` 传 signal、catch 中回滚并保留 checkpoint）完整。
- **本次未列入的有意设计**：`JournalQuality.refreshInBackground`（过期缓存的后台刷新，文档化的 stale-while-revalidate）、`SemanticScholarBrowserProfile.refreshProfile`（注释说明刻意不绑定单个调用方的取消）、`maybeRebuildIndex` 的后台 HNSW 重建（有 5 分钟上限和锁）。

## 附注

- 审查过程中我在报告目录下创建了一个临时扫描脚本 `scan.py`，已不再需要，不属于交付物。仓库内没有任何文件被修改。
