# 入库管线编排（下载、全文、OCR 调度）审查报告

范围：`src/Services/Ingestion/{IngestionPipeline,AcquisitionPipeline,AcquisitionRace,DownloadDispatch,IngestPapers,Ingestion,MetadataOnly,LocalMetadata}.ts`、`Steps/**`、`src/Lib/Pipeline/{BaseStep,ProviderAttempt,ProgressReporter}.ts`。为判断调用链，还读了 `IngestionRepository.ts`、`IngestionWriter.ts`、`ContentStore.ts`、`EmbedFlusher.ts`、`EmbeddingWriter.ts`、`Semaphore.ts`、`BoundedQueue.ts`，并抽查 `OnlineSearch.ts`、`Zotero/Import.ts`、`Routes/Papers.ts`、`BrowserConnector/Imports.ts`。HEAD：76380914。未运行服务，所有结论来自读码与调用链追踪，少数用 better-sqlite3 内存库做了最小验证（已在对应条目注明）。

## 摘要

| 严重度 | 条数 |
|---|---|
| P0 | 0 |
| P1 | 2 |
| P2 | 6 |
| P3 | 7 |

整体评价：取消信号穿透、竞速输家的取消与暂存 PDF 清理、事务内无 await、级联降级的 warn 记录都做得扎实。主要问题集中在「向量写入失败即撤回」这套机制：它只在 `runIngestionPipeline` 里完整，DR 的 `ingestPapers` 里是缺口多的并行副本，而且「就绪」的判定粒度（批）与撤回所依赖的粒度（论文）不一致。其次是 DOI 唯一索引与去重查询的条件不一致，会让重复入库以原始 SQLite 报错失败。

## 发现

### [ING1-01] P1 · D（原则 3/5）· DR 的 `ingestPapers` 是撤回逻辑的残缺并行副本，向量写入失败后留下 pending 论文

位置：`src/Services/Ingestion/IngestPapers.ts:114-134`，对照 `IngestionPipeline.ts:238-252`（`withdrawUnembeddedWorks`）

证据：
```ts
// IngestPapers.ts
embedQueue.close();
const embed = await embedDone;
...
} else {
  ...
  const failedIds = ingested.filter((id) => getWorkEmbeddingStatus(id) !== "ready");
  if (failedIds.length > 0) {
    await cleanupLanceDbForWorks(failedIds);          // 返回 Result，未检查
    for (const id of failedIds) cleanupFailedWork(id);
  }
```

分析：`docs/plans/2026-11-09-pending-works-after-embedding-failure.md` 的修复范围是「批量入库与在线搜索两条路径」，DR 的 `ingestPapers`（`PaperTools.ts:172`、`CoCitedRecall.ts:79`）是第三条路径，仍用旧写法，有三处缺口：

1. 只处理 `ingested`（结果为已入库的论文）。向量队列被刷新器关闭后，`pushAllEmbeddings` 会抛出 `Stopped after queueing N of M vectors`（`IngestionPipeline.ts:492`）。该异常沿 `onAcquired` 传到 `acquirePapers` 的 catch（`AcquisitionPipeline.ts:113-119`），论文进 `failed` 列表，但 `works` 行（`embedding_status='pending'`）、证据对象与检索视图都留在库里。这些行可被全文检索命中，重启时被当作崩溃残留删除，正是 11-09 事故的现象。
2. 只在 `!embed.ok` 时清理。整批 5 分钟超时（`INGEST_TIMEOUT_MS`）或用户取消时，`pushAllEmbeddings` 同样抛错，`embed.ok` 可能为 true，pending 论文完全不被清理。
3. 忽略 `cleanupLanceDbForWorks` 的 `Result`：向量删除失败时仍删行，造成向量比行活得久（`withdrawUnembeddedWorks` 对此有专门处理并保留行到下次启动）。

根因：队列、刷新器、撤回的装配代码在 `IngestionPipeline.ts`、`IngestPapers.ts`、`OnlineSearch.ts` 三处各写一份，违反 CLAUDE.md「download + OCR + embed 管线只在 IngestionPipeline.ts，不在别处重建」与原则 5。

建议：在 `IngestionPipeline.ts` 提供一个「入库运行」收尾函数（关闭队列、等待刷新器、对本次尝试过的全部 workId 调 `withdrawUnembeddedWorks`），`IngestPapers` 与 `OnlineSearch` 调同一个函数；`attempted` 集合在 `onAcquired` 回调里于入库前登记。

置信度：高

### [ING1-02] P1 · D（原则 20）· 论文在第一批向量写入后即标为 `ready`，部分失败的论文带着残缺向量被当作完整入库

位置：`src/Services/Ingestion/EmbeddingWriter.ts:253-256`（越出本范围，但它决定 `IngestionPipeline.ts:166-167,192-199` 的撤回是否有效）

证据：
```ts
// EmbeddingWriter.ts
const embeddedWorkIds = [...new Set(liveRecords.map((r) => r.workId))];
db.update(works).set({ embeddingStatus: "ready" }).where(inArray(works.id, embeddedWorkIds)).run();
```
```ts
// IngestionPipeline.ts:192-194
// Works already marked "ready" by earlier successful embed chunks survive; any other work ...
```
同一函数里 166-167 行的注释却写「each paper is either complete or rolled back」。

分析：刷新器按 `embedding.batchSize`（默认 64）从队列取批，一篇论文有上百个待嵌入视图，会跨 2 到 5 个批。只要论文的任一个批写入成功，该论文就被标为 `ready`。之后后续批因服务商超时失败：
- 该论文不再是 `pending`，`withdrawUnembeddedWorks` 不撤回它。
- 结果仍是 `ingested`（`pushAllEmbeddings` 已成功入队），只在整体阶段出现一条「Embedding failed」。
- `findIndexedWorkByDoi`、`findReusableFullTextByDoi` 只认 `ready`，此后这篇残缺论文被当作完整可复用，永远不会补齐向量；语义检索（ANN）缺后半部分段落，全文检索不受影响。

11-09 计划文档写的前提是「向量全部写完才改成 ready」，代码并非如此（前提漂移，原则 20）。该事故正是服务商超时，触发条件现实。

建议：保持 `pending`，直到该论文全部向量写完。最小做法：入库时记录每篇论文应写的向量数，刷新器按论文累计，达到总数才置 `ready`；或在运行收尾（`embed.ok` 为真）时统一把本次尝试的论文置 `ready`，失败时对所有仍是 `pending` 的论文撤回。`Reextraction.ts:191` 同样先置 `pending`，需一并核对。

置信度：中高（读码得出，未用真实超时复现）

### [ING1-03] P2 · A · DOI 唯一索引与去重查询条件不一致，重复入库以原始 SQLite 报错失败

位置：`IngestionRepository.ts:105-117`（`findIndexedWorkByDoi` 要求 `embeddingStatus='ready'`）、`MetadataOnly.ts:13-23`（`findStoredWork` 不含孤儿）、`Schema.ts:75`（`uniqueIndex("idx_works_doi")`）、`IngestionWriter.ts:96-103`

证据：
```ts
tx.insert(works).values(workValues)
  .onConflictDoUpdate({ target: works.id, set: workValues, setWhere: eq(works.fulltextSource, "abstract_only") })
```
冲突目标只有 `works.id`；`works.doi` 另有唯一索引。我用 better-sqlite3 内存库验证：`ON CONFLICT(id)` 的插入撞上 doi 唯一索引时抛 `UNIQUE constraint failed: works.doi`。

触发路径：
1. 同一次导入里两个条目 DOI 相同、PDF 字节不同（Zotero 常见的重复条目，或两个并发任务分别拿到 HTML 全文与 PDF）。第一篇写入后处于 `pending`（向量还在队列中，整个运行期间都是如此），第二篇的 `findIndexedWorkByDoi` 因不是 `ready` 而不命中，也没有同哈希，于是插入新行，撞 DOI 唯一索引，该条目以 `ingest_failed` 失败。
2. 孤儿的摘要记录：用户把论文从库中移除后，行保留到下次启动（`WorkMaintenance`）。再次获取同一论文时，`processPaper` 的去重含孤儿但排除 abstract-only，不命中；`ingestionWorkId` 与 `retainAbstractOnly` 经 `findStoredWork` 查找，不含孤儿，也不命中；新 workId 的插入撞上孤儿的 DOI。此后无论入库全文还是 `retainAbstractOnly` 保留摘要，都抛同一错误，直到重启。

建议：让 `findStoredWork` 传 `includeOrphans: true`；入库前的 DOI 复用判断去掉 `ready` 限制（对 `pending` 的同 DOI 论文，等待其完成或直接复用）；或在写入处对 DOI 冲突先查后写，给出明确的「已存在」结果而不是裸 SQLite 错误。

置信度：中（路径由读码与 SQLite 行为验证得出，未跑端到端）

### [ING1-04] P2 · A（#74）· 入库失败时撤回用的是传入的 workId，摘要升级场景下实际写入的行被漏掉

位置：`IngestionPipeline.ts:195-199`、`159`；同类缺口在 `OnlineSearch.ts:144`（`attempted.set(item.input.workId, ...)`）与 `IngestPapers.ts:126`

证据：
```ts
let workId = ingestionWorkId(input);          // Ingestion.ts:59，摘要升级时返回已存库的 id
...
return { workId: item.input.workId, status, error: ... };   // IngestionPipeline.ts:159，失败结果带传入的 id
const failedSet = new Set(await withdrawUnembeddedWorks(results.filter(...).map((r) => r.workId)));
```

分析：论文此前有 abstract-only 记录时，`ingestionWorkId` 采用已有行的 id，`writeProjectedToSqlite` 把这行升级并置为 `pending`。随后若 `pushAllEmbeddings` 抛错，结果里的 `workId` 是传入的临时 id，`getWorkEmbeddingStatus(临时id)` 为 null，真正的行不被撤回。后果：该行已丢失 abstract-only 状态，带全文索引但无向量，重启时被当作崩溃残留删除，用户库里的这条记录连同库标签一并消失。触发需要「先有摘要记录」加「向量写入失败」，两者在服务商不稳时都常见。

建议：让入库步骤在抛错时带上实际使用的 workId（自定义错误字段），或让 `ingestPaperCore` 在写入后把实际 id 记到 `PipelineItem` 上；撤回按这个 id 查。

置信度：中

### [ING1-05] P2 · A / D（原则 8）· 同哈希的并发入库：等待方无法取消，且会被另一任务的失败或取消拖垮

位置：`Ingestion.ts:90-109`（`ingestPaperCore`）、`Ingestion.ts:319-336`（`ingestFromFullText`）

证据：
```ts
if (active != null) {
  active.pendingLibraries.add(libId);
  await active.done;                                  // 不带 signal
  const completed = db.select()...get();
  if (completed == null) throw new InternalError("Concurrent ingestion failed");
```

分析：
1. `await active.done` 不接受取消信号。等待方所在任务被取消时，它要等别的任务的 OCR 结束才会退出。
2. 先到者失败或被它自己的任务取消时，`finally` 的 `discardUnkeptContent` 会删除规范路径的 PDF。等待方的源文件在 `ensureContentAddressed`（第 66 行）里已因「规范文件已存在」被删，于是等待方抛 `Concurrent ingestion failed`，且文件已无法恢复，只能重新下载。DR 多个研究员并行入库同一论文时，一个研究员的取消或 5 分钟超时会让另一个无辜的入库失败。
3. 等待方已加入 `pendingLibraries` 的库标签随先到者失败而丢失。

建议：等待时用 `Promise.race` 加取消信号；先到者失败时，等待方改为自己接手处理（循环重试一次）而不是抛错。

置信度：中

### [ING1-06] P2 · A · 批量入库遇到超时或取消时，未处理的论文既不在成功也不在失败列表里

位置：`AcquisitionPipeline.ts:109,114`、`IngestPapers.ts:37-39,67-112`

证据：
```ts
if (signal?.aborted === true) return;                 // 109
...
if (err instanceof Error && err.name === "AbortError") return;   // 114，不调 onFallback
```

分析：`ingestPapers` 对整批设 300 秒超时。超时后 `acquirePapers` 对已中止的论文静默返回，`ingestPapers` 的返回值里这些论文既不在 `ingested`/`skipped`，也不在 `abstractOnly`/`failed`。`PaperTools.ts:186-250` 的摘要只列这四类，DR 代理看到「Ingested 3/10」却没有任何原因，也不知道有 7 篇被超时截断。

建议：`ingestPapers` 在返回前，把 `papers` 中没有出现在任一列表里的论文记入 `failed`（原因写明超时或取消）。

置信度：高

### [ING1-07] P2 · C · 编排层与入库核心直接访问 `db.*`

位置：`AcquisitionPipeline.ts:11-12,154`；`Ingestion.ts:71,98,174,240,313,325,360,415,444,470-477`

证据：
```ts
// AcquisitionPipeline.ts:154
db.insert(libraryWorks).values({ libraryId, workId: match.id }).onConflictDoNothing().run();
```

分析：CLAUDE.md「编排层不直接 `db.*`，经 `Services/*/*Repository.ts`」。`AcquisitionPipeline.ts` 是编排层，却自己 import `db` 与 `libraryWorks`。`Ingestion.ts` 同样在编排逻辑里直接查询与写入，`IngestionRepository.ts` 已存在却未被使用。同样的「给论文打库标签」语句在 `Ingestion.ts`（5 处）、`MetadataOnly.ts`（2 处）、`AcquisitionPipeline.ts`（1 处）重复 8 次。

建议：在 `IngestionRepository.ts` 增加 `tagWorkIntoLibrary(workId, libraryId)`、`getWorkByContentHash`、`getWorkById` 等，调用方改用。

置信度：高

### [ING1-08] P2 · A · 异常退出时定时器与向量队列不会释放

位置：`AcquisitionPipeline.ts:87-103,126`、`IngestionPipeline.ts:112-122,165-168`、`IngestPapers.ts:46-47,67,114`

证据：
```ts
const downloadStallDetector = setInterval(...);                       // AcquisitionPipeline.ts:87
const toAcquire = onSkipped != null ... papers.filter((paper) => !reuseIndexedWork(...))  // 100-103，同步访问 DB，无 try
...
clearInterval(downloadStallDetector);                                 // 126，不在 finally 中
```

分析：`setInterval` 未 `unref`，也不在 `finally` 里清理。`reuseIndexedWork` 在每论文的 try/catch 之外同步执行，一条 DB 异常就让 `acquirePapers` 抛出，定时器每 5 秒永远触发并保持进程存活。`runIngestionPipeline` 的 `pMap` 在输入迭代器抛错时同样绕过 `clearInterval(stallDetector)` 与 `embedQueue.close()`；`ingestPapers` 在 `acquirePapers` 抛错时不关闭队列，刷新器永远卡在 `waitForDrain`，已写入的 pending 论文也没有撤回。迭代器不抛错是文档约定，但 DB 异常不在约定内。

建议：三处都用 `try/finally`：定时器清理放 finally；队列在 finally 里关闭并走统一的收尾撤回（同 ING1-01）。

置信度：中（触发要求异常，概率低）

### [ING1-09] P3 · C · 入库管线配置与上下文里有大量未使用字段

位置：`IngestionPipeline.ts:38,69-74,76-77,258,296`

证据：
- `PipelineItem.onProgress`：全仓无读取。
- `PipelineConfig.downloadConcurrency` 与 `ItemContext.downloadSem`：创建 `Semaphore` 后从未被任何步骤使用（`runSingleItem` 的 `ctx.downloadSem` 无读取，`ingestSingleItem` 固定传 `null`）。
- `PipelineConfig.onIngested`、`onMetadataFallback`：全仓无调用方传入。
- `PipelineConfig.tracer`：只用于一条 stall 事件；`runSingleItem` 的上下文没有传 `tracer`，`runEmbedFlusher(embedQueue, embedBatchSize)` 也没传，批量路径（上传、Zotero、连接器）因此没有任何入库 span。
- `PipelineResult.status` 的 `"skipped"` 无任何构造点。

分析：这些是死代码或半成品接线，`tracer` 那条是功能缺失，`downloadSem` 是遗留。违反「编辑后立即清理未使用代码」。

建议：删去未使用字段；若要保留批量路径的追踪，把 `config.tracer` 传进 `runSingleItem` 与 `runEmbedFlusher`。

置信度：高

### [ING1-10] P3 · A · 「可疑 PDF」判定把页数为 0 当作 1 页桩

位置：`Steps/DownloadStep.ts:192-210`

证据：
```ts
const pageMatches = content.match(/\/Type\s*\/Page(?!\s*s)/g);
const pageCount = pageMatches?.length ?? 0;
if (pageCount <= 1) return true;
```

分析：PDF 1.5 以上使用对象流（`/ObjStm`）时，页面对象被压缩，原始字节里搜不到 `/Type /Page`。我检查了 `data/papers` 里两个小于 50 KB 的已入库 PDF（`097c9640…`、`10c3e7c5…`），原始文本中页面匹配数为 0，包含 `/ObjStm`，解压后才出现页面对象。对这类小于 50 KB 的 PDF，结果为 0，被判为可疑并删除，转而尝试别的来源；若是真正的多页短文，会被错误丢弃。这两个文件本身是否为多页我没有核实，所以实际误判率未知。

建议：对计数为 0 的情况视为「无法判断」，不拒绝（这与注释「读不出时不拦」的意图一致）；或用已有的 docext 取页数。

置信度：低（需用一个真实的 <50 KB 多页对象流 PDF 复核）

### [ING1-11] P3 · D（原则 12）· 用错误消息字符串判断「永久失败」

位置：`DownloadDispatch.ts:70,79-81`

证据：
```ts
function isPermanentFailure(err: Error): boolean {
  return err.message.includes(": 404");
}
```

分析：控制流依赖 `FetchDownload` 抛出的消息格式（`PDF download failed: 404 from …`）。消息改动或其他下载提供方的措辞不同时，404 的短路会静默失效；反之，URL 或页面标题里恰好含 `: 404` 的错误会被误判为永久失败而跳过后续镜像。`DownloadMeta` 已有 `httpStatus`，可以经结构化通道传递。

建议：下载提供方抛出带 `status` 字段的错误类型，这里读字段。

置信度：中

### [ING1-12] P3 · A · 入库超时的原因是 `TimeoutError`，竞速路径里被当成「意外错误」

位置：`AcquisitionRace.ts:143,168,178,191,205`、`AcquisitionPipeline.ts:113-119`、`IngestPapers.ts:38-39`

证据：`AcquisitionRace` 直接调用 `signal?.throwIfAborted()`；`ingestPapers` 的 `effectiveSignal = AbortSignal.any([signal, AbortSignal.timeout(...)])`。超时触发时 `throwIfAborted` 抛出 `DOMException`，`name === "TimeoutError"`。`BaseStep` 里的检查会转成 `StepCancelledError`（`name = "AbortError"`），但竞速函数里这几处不经过 `BaseStep`。

分析：`acquirePapers` 的 catch 只认 `AbortError`，因此超时落在竞速等待期间时，日志写 `log.error "Unexpected error"`，论文走 `onFallback` 记为失败并 `stats.fallback++`。默认 `acquisitionMode` 是 `race`，所以 DR 批量入库超时时多半走这条。后果只是日志噪音与归类不准。

建议：竞速函数在抛出前统一包装成 `AbortError`（如 `BaseStep` 的做法），或 `acquirePapers` 以 `signal.aborted` 判断而不是错误名。

置信度：中

### [ING1-13] P3 · B · 本地上传在持有 OCR 并发名额期间做网络元数据查询

位置：`Ingestion.ts:143-146`，调用方 `Steps/IngestStep.ts:29-37`，名额由 `BaseStep.run`（`BaseStep.ts:80-127`）在整个 `execute` 期间持有

证据：`resolveLocalMetadata` 内顺序调用最多两个 DOI 查询（各为 Crossref 加 OpenAlex，超时 15 s）以及标题检索，全部发生在 `ingestStep` 持有 `ocrSem` 时。

分析：OCR 名额默认 6。上传 50 个没有元数据的 PDF 时，每篇可能占用名额数十秒做纯网络等待，CPU 密集的 OCR 被它们挡住。

建议：把元数据解析移到名额之外（OCR 返回 regions 后释放名额再查询），或缩短其整体时限。

置信度：中

### [ING1-14] P3 · C（原则 5）· 入库核心与复用判断有并行副本

位置：`Ingestion.ts:49-260` 与 `289-426`；`AcquisitionPipeline.ts:169-189` 与 `222-233`

分析：`ingestPaperCore` 与 `ingestFromFullText` 各自复制了「在途哈希守卫、抽象文本评估、`writeProjectedToSqlite` 的约 30 个字段映射、刷新待打标签库」。两份字段映射已出现细微分歧（`pdfUrl`：PDF 路径写 `metadata?.pdfUrl`，全文路径固定写 `null`；`title` 回退也不同），是有意还是遗漏不可考。`AcquisitionPipeline` 的 `reuseIndexedWork` 与 `processPaper` 中的复用分支（`isUrl || reusableText`）也是同一判断写了两遍。

建议：抽出共享的「写入工作行」与「在途哈希守卫」，让两条路径只保留各自的差异。

置信度：中

### [ING1-15] P3 · C · 检索视图批量插入未按规则的 BATCH 公式，注释已过期

位置：`IngestionWriter.ts:167-179`

证据：
```ts
const VIEW_BATCH = 112; // 8 cols → 112 rows/batch
```

分析：`retrieval_views` 现有 9 列（`discourse_mask` 带默认值，drizzle 会把它作为绑定参数），每批实际是 112×9=1008 个变量，超过规则里的 `floor(900/列数)=100`。better-sqlite3 自带的 SQLite 变量上限是 32766，我用 1008 个变量实测可以执行，所以眼下不会失败；但注释已与实际不符，属前提漂移。

建议：按列数计算 `Math.floor(900 / 9)`，并改注释。

置信度：高

## 已检查未发现问题的方面

- **管线是否在别处重建**：`ingestPaperCore`/`ingestFromFullText` 只由 `Steps/` 调用；`runIngestionPipeline` 只被上传、Zotero、连接器使用；`parsePdf` 另被 `Reextraction.ts` 用于重新抽取，`batchEmbedChunk` 另被重建索引使用，均属专用路径。队列加刷新器的装配重复见 ING1-01。
- **事务内无 await**：所有 `db.transaction` 回调（`writeProjectedToSqlite`、`retainAbstractOnly`、`cleanupFailedWork`、`enrichMissingWorkMetadata`、`demoteToAbstractOnly`、`deleteWorks`）均为同步，事务内无网络 I/O。
- **竞速输家**：`AcquisitionRace` 中输掉的一方都被 `AbortController` 取消，PDF 输家的暂存文件在 `finally` 里清理，`ftTagged`/`pdfTagged` 均已进入过 `Promise.race`，不会产生未处理拒绝；`waitTimer` 的计时器与监听器在两种结局下都被清除。
- **取消穿透**：`withRetry` 在 `FetchDownload` 里带 `shouldRetry` 并排除 `AbortError`；`LocalMetadata` 的 `Promise.allSettled` 之后重抛 `AbortError`；`downloadPdf` 逐个提供方检查取消；`Semaphore` 与 `BoundedQueue` 的等待者都响应信号。
- **并发名额**：`Semaphore` 先扣减再执行；`BaseStep` 仅在 `acquired` 为真时释放。
- **级联降级的 warn**：`attemptProvider` 默认对每次失败 warn 并记录尝试；`DownloadStep` 的普通获取失败、浏览器连接器失败均 warn；`BaseStep` 回退时 warn。
- **失败清理**：`runIngestionPipeline` 对结果为失败或取消的论文，按 `pending` 状态撤回并删除向量，再删行与文件；暂存 PDF 在末尾统一丢弃。
- **同哈希竞态的检查与登记**：`ingestPaperCore`/`ingestFromFullText` 里「查 `byHash` → 查 `activeHashes` → 登记」之间没有 await，不会让两个任务同时通过。
- **内存与流式**：哈希用流式读取；Zotero 的迭代器输入被 `pMap` 并发 50 限制；`BoundedQueue` 提供向量背压。
- **类型安全**：范围内没有 `any`、`as any`、`as unknown as`、`JSON.parse(...) as T`；外部数据 `ContentStore` 用 Zod 解析。文件均不超过 600 行（最大 `Ingestion.ts` 528 行）。
- **TODO**：范围内没有无追踪条目的 TODO。
