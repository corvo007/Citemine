# 嵌入写入、内容存储、重新抽取与重建索引 审查报告

范围：`src/Services/Ingestion/{EmbedFlusher,EmbeddingWriter,EmbeddingProvenance,ContentStore,IngestionRepository,IngestionWriter,OCR,Reextraction,ReextractionCache,ReindexPipeline,WorkMaintenance}.ts`、`src/Lib/Vector/**`。基线 HEAD 76380914。只读审查，未运行任何服务。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 1 |
| P2 | 12 |
| P3 | 4 |

一句话评价：SQLite 与 LanceDB 的写入顺序（先向量后行、先 Lance 后 provenance、检查点在写入后保存）、取消透传与缓存失效整体做得扎实。最主要的缺口是「`ready` 状态按批而非按篇设置」，使回滚与启动清理的前提（`ready` 即向量完整）不成立，其余多为边界与规范问题。

## 发现

### [ING2-01] P1 · A · `embedding_status = 'ready'` 按批设置，部分写入的论文被当作完整论文保留

- 位置：`src/Services/Ingestion/EmbeddingWriter.ts:252-256`；依赖该前提的 `IngestionPipeline.ts:238-251`（`withdrawUnembeddedWorks`）、`IngestPapers.ts:126-131`、`OnlineSearch.ts:192`、`WorkMaintenance.ts:22`
- 证据：
  ```ts
  // EmbeddingWriter.ts
  const embeddedWorkIds = [...new Set(liveRecords.map((r) => r.workId))];
  if (embeddedWorkIds.length > 0) {
    db.update(works).set({ embeddingStatus: "ready" }).where(inArray(works.id, embeddedWorkIds)).run();
  }
  // IngestionPipeline.ts
  const pending = [...new Set(workIds)].filter((id) => getWorkEmbeddingStatus(id) === "pending");
  ```
- 分析：`batchEmbedChunk` 对本批里出现过的每个 `workId` 置 `ready`，不判断该论文的其余视图是否已写入。一篇论文的视图连续入队（`pushAllEmbeddings`），按 `flushSize`（默认 64）切批；实测库约 57 个向量/篇（178k/3.1k），所以多数论文跨批边界；`embedding.concurrency` 默认 4 个批并行，后一批可能先完成或单独失败。触发路径：
  1. 论文 A 的前 40 个视图在批 k，后 20 个在批 k+1。批 k 写成功，A 变 `ready`。
  2. 批 k+1 因服务商超时、余额不足或用户取消（`pushBatch` 提前返回，已入队部分仍被 flusher 写出）而失败。
  3. 运行结束时 `withdrawUnembeddedWorks` 只撤回仍为 `pending` 的论文，A 不在其中。A 以「`ready` 但缺 20 个向量」永久留库，FTS 可检、可被引用，并因 `findIndexedWorkByDoi` / `findReusableFullTextByDoi` 只认 `ready` 而被后续检索当作完整全文复用。
  4. 启动清理同样只处理 `pending`（`listStalePendingWorks`），库里没有任何缺向量的检测与修复。
  
  这与 `docs/plans/2026-11-09-pending-works-after-embedding-failure.md:15` 的断言「向量全部写完才改成 `ready`」以及 `IngestionPipeline.ts:166` 注释「each paper is either complete or rolled back」相矛盾（第一原则 #20 前提漂移；教训 #74 多步契约未走完）。另一个相反方向的缺口：一篇论文若没有任何可嵌入视图（全部被 `isSurelyNonEvidence` 排除，或文本全是空白与竖线被 `EmbeddingWriter.ts:68-70` 过滤），不会进入 `liveRecords`，状态永远是 `pending`，运行结束被当作「向量未写全」撤回。
- 建议：由入库管线判定完整性。一种做法是 `PendingEmbedding` 携带该论文的待嵌入总数，写入端按 `workId` 累计已写数，达到总数才置 `ready`。另一种是 `batchEmbedChunk` 不再置 `ready`，改由管线在 flusher 成功结束且该论文所有 `pushBatch` 都完成后，对其集合统一置 `ready`；零向量论文在此一并处理。同时给启动清理补一条「`ready` 但向量数小于可嵌入视图数」的核对，或明确放弃该修复路径并写入文档。
- 置信度：高（代码路径逐行核对；未实机复现 API 失败）。

### [ING2-02] P2 · A/D · 重新抽取把用户论文置为 `pending`，被启动清理当作崩溃遗留整篇删除；向量先于标记被删

- 位置：`src/Services/Ingestion/Reextraction.ts:182-206`；`WorkMaintenance.ts:21-22`；`IngestionRepository.ts:252-258`
- 证据：
  ```ts
  const vectors = await cleanupLanceDbForWorks([workId]);      // 向量已删，works.embedding_status 仍是 ready
  ...
  tx.update(works).set({ embeddingStatus: "pending", ...sourceUpdate })   // 旧视图已删，新视图未嵌入
  ...
  await batchEmbedChunk(pending, undefined, opts.signal)       // 或 pushBatch；可被 SIGINT/嵌入失败中断
  ```
- 分析：两个相邻问题。
  1. 向量已删、事务尚未提交的间隙里，论文仍是 `ready`。此时进程崩溃，留下「`ready` 且视图在、向量缺」的状态，无任何修复路径（同 ING2-01）。
  2. 事务提交后到嵌入完成前，论文是 `pending`。`scripts/reextract-works.ts:285-289` 在 SIGINT 或嵌入失败时 `controller.abort()`，论文停留在 `pending`（脚本只打印「Missing vectors, rerun」）。下次守护进程启动，`maintainWorksAtStartup` 把所有 `pending` 当作崩溃遗留，整行删除并 `removeContentFiles` 删除 PDF；它被运行引用的 `contexts.work_id` 变 null（11-09 事故同一症状）。而 Reextraction 的文件头声明「works row、library tags and metadata stay」。这是 11-09 文档记录过的前提漂移的同类复发：「`pending` 只来自崩溃」。
- 建议：事务内先把状态置 `pending`（或新增显式的重抽取中状态）再删向量；启动清理只删「不被任何库标记、或没有视图」的 `pending`，或给重抽取的论文使用不同状态值，清理不碰它。
- 置信度：中高（入口是 dev 脚本，触发需要中断或嵌入失败后重启守护进程）。

### [ING2-03] P2 · D · 重新抽取替换了全部视图，却没有重新排队语篇标签

- 位置：`src/Services/Ingestion/Reextraction.ts:187-195`；对照 `Ingestion.ts:244`、`Ingestion.ts:419`（`requestDiscourseLabelling(workId)`）
- 证据：`retrievalViews` 被整体删除，`paper_discourse_spans.view_id` 为 `ON DELETE CASCADE`（`Schema.ts:160`），标签随之删除；`works.discourse_status` 保持 `ready`。`Reextraction.ts` 全文没有 `iscourse` 字样。`nextPendingWork()` 只取 `pending`。
- 分析：每个被重抽取的论文永久失去句子标签与 `discourse_mask`，且不会被回填。入库后触发在 `Ingestion.ts`，而重抽取复用的 `insertProjectedObjects` 不包含这一步（教训 #56：同一类型的所有构造路径要填满下游依赖）。
- 建议：在重抽取事务提交后调用 `requestDiscourseLabelling(workId)`（或在事务内把 `discourseStatus` 置 `pending`）。
- 置信度：高。

### [ING2-04] P2 · A · 写锁等待超时被表现为 `AbortError`，`cleanupLanceDbForWorks` 在锁超时时抛出而不是返回 `Result`

- 位置：`EmbeddingWriter.ts:184-186`、`EmbeddingWriter.ts:339-341`
- 证据：
  ```ts
  const lockSignal = AbortSignal.timeout(30_000);
  await lanceWriteLock.acquire(lockSignal);   // 在 try 之外
  try { ... return ok(undefined); } catch (err) { return fail(...); } finally { lanceWriteLock.release(); }
  ```
  `Semaphore.acquire` 超时时 reject 的是 `name = "AbortError"` 的普通 Error（`Semaphore.ts:33-37`）。
- 分析：
  1. 函数注释声明「A failure is returned (and logged) for the caller to keep the rows」，但锁超时直接抛出。调用方 `withdrawUnembeddedWorks`（`IngestionPipeline.ts:241`）、`OnlineSearch.ts:192`、`IngestPapers.ts:128`、`Reextraction.ts:184` 对 `ok:false` 有处理，对抛出没有：在线快搜会在入库结束后整体失败，而不是保留行留待下次启动。
  2. 超时被伪装成用户取消：`ReindexPipeline.ts:247` 与 `:334` 见到 `AbortError` 就重抛，外层 catch 打印「cancelled by user」并保留检查点，用户看到的是「已取消」而不是写锁拥塞。
  
  触发条件是写锁被占用超过 30 s，代码自己的注释（`EmbeddingWriter.ts:180-183`、`IngestPapers.ts:36-37`）认为 20+ 个 DR 代理并发时会发生。
- 建议：`acquire` 移入 `try`（失败返回 `fail`）；锁超时用 `TimeoutError`（ApiError，非 `AbortError`）包装，仅在 `signal` 本身已 abort 时抛 `AbortError`。
- 置信度：高（代码）；触发频率中低。

### [ING2-05] P2 · D（原则 9 / 教训 #22）· OCR 缓存键只有 contentHash 与版本号，缺 `skipImages` 与提取器设置

- 位置：`ContentStore.ts:186-208`（`getOcrCache`）、`:211-241`；调用方 `Ingestion.ts:117-137`、`Reextraction.ts:128-131`
- 证据：`skipImages` 在 OCR 时传给各 provider：`LocalExtractor.ts:679`（`if (!skipImages)` 才提取图片）、`GlmOcr.ts:84`、`PaddleOCR.ts:54`、`MinerU.ts:113`。`Ingestion.ts:178-180` 注释写「OCR cache retains full data so toggling the setting doesn't require re-OCR」。
- 分析：该注释只在「缓存时 `skipImages = false`」时成立。用户先开 `skipImages` 入库一篇 PDF，缓存里没有图片区域；之后关掉 `skipImages`，同一 PDF 再次入库、重抽取都命中缓存，永远没有图表区域与视觉嵌入，直到 `OCR_CACHE_VERSION` 变化。provider 选择（fallback 落到云端 provider）与 `enableTableRecognition` 等提取参数同样不在键中。`docs/plans/2026-10-20-extraction-audit-fixes.md:51` 记录了「缓存键未区分 skipImages 等提取设置，后续应将…纳入缓存身份」，但 `shelved.md`、`completed-archive.md` 与 CLAUDE.md 的追踪段均无对应条目（编辑纪律：禁止「后续实现」）。`ReextractionCache` 的键则覆盖完整（见「已检查」）。
- 建议：键加入 `skipImages` 与影响提取结果的 provider 设置的摘要（写进信封，读取时比对不一致则视为未命中）；或在 `skipImages` 为真时不写缓存；同时更正 `Ingestion.ts:178` 的注释。
- 置信度：高。

### [ING2-06] P2 · B · race 模式下落败的 OCR provider 不会被取消

- 位置：`OCR.ts:82-125`
- 证据：`active.map(async (config) => callProvider(config, pdfPath, skipImages, signal, ...))`，`await Promise.any(promises)` 之后没有对其余 provider 发取消信号；传入的 `signal` 只是调用方的。
- 分析：`ocrMode = "race"` 且有两个以上 provider 时，每篇 PDF 都会让所有 provider 跑完：付费云 OCR 全额计费，本地提取器的原生线程被落败任务占用，其结果被丢弃。`callProvider` 已经支持 `signal`，`recordOcr` 对 `AbortError` 直接返回，所以加取消没有副作用。教训 #8（取消信号端到端）的局部缺口。
- 建议：为每次 race 建一个 `AbortController`，与调用方 `signal` 合并后传给各 provider，`Promise.any` 得出胜者后 `abort()`。
- 置信度：高。

### [ING2-07] P2 · C · Service 层按 provider 名字分支

- 位置：`OCR.ts:226`
- 证据：`if (config.provider === "local_docling" && error != null) { ... captureError(error, { area: "native:local_docling", tags: { ocr_provider: "local_docling" ...` 
- 分析：CLAUDE.md「provider 自包含」要求核心代码不按 provider 名字分支（唯一例外是 `browser_extension`，已在文档列明；此处不在例外内）。该分支把本地提取器的错误上报策略写进了通用的 `Services/Ingestion/OCR.ts`。
- 建议：把「是否把该错误当作原生崩溃上报」放到 provider 自己（适配器暴露一个可选的错误分类/上报钩子，经 `ProviderRegistry` 读取）。
- 置信度：高。

### [ING2-08] P2 · B · 视觉嵌入没有并发上限，也不走请求限流器

- 位置：`EmbeddingWriter.ts:133-157`；`Providers/Embedding/VLLMMessages.ts:73-92`
- 证据：`await Promise.allSettled(visualEmbeddings.map(async (emb) => ... provider.embedVisual!(...)))`。`embedBatch` 通过 `embeddingRequestLimiter` 受 `concurrency` 限制，`embedVisual` 没有。
- 分析：一个批里的所有图像同时发起请求，每个请求 `readFile` 整张图并 base64。flusher 最多 `concurrency`（默认 4）个批并行、每批最多 64 项，最坏同时 256 个请求与 256 份 base64 图像字符串。这会绕开用户为该端点配置的并发（`RequestLimiter.ts` 头注释记录过 32 并发引起超时的事故）。仅在 vLLM 多模态提供方且 `skipImages = false` 时触发。
- 建议：`embedVisual` 使用与 `embedBatch` 相同的限流器，或在 `batchEmbedChunk` 中用 `pMap(..., { concurrency })` 取代 `map + allSettled`（保留 `signal.throwIfAborted()` 与首个错误重抛）。
- 置信度：中高（未实测内存峰值）。

### [ING2-09] P2 · A/B · 后台索引重建在表还没有向量索引时直接返回，运行中的新装机永远不会建索引

- 位置：`EmbeddingWriter.ts:300-315`
- 证据：`const vectorIndex = indices.find(...); if (vectorIndex == null) return;`。建索引的另一处是启动 5 s 后的 `ensureIndexes`（`Seed.ts:196-216`，行数 ≥256 才建）。
- 分析：新装机或重置后，表由 `createTable` 创建，没有任何索引。用户在一次会话中把库从 0 灌到几千篇（约 10 万向量、4096 维），`doRebuildIndex` 每次都在这一行返回，ANN 一直是暴力扫描，`workId` 的 BTree 也不存在（按 `workId` 删除与预过滤退化为全表）。只有重启守护进程才补建。重建逻辑已有，缺的是「没有索引且行数足够时创建」分支。
- 建议：`vectorIndex == null` 时若 `countRows() >= 256` 则按 `ensureIndexes` 的方式创建向量索引与 `workId` 索引（且同样 `createIndex(..., { replace: true })`），并复用同一个构建锁。
- 置信度：中（桌面应用常重启，实际影响取决于使用方式）。

### [ING2-10] P2 · A · 向量索引重建与写入、删除并发：`createIndex` 没有持有 `lanceWriteLock`

- 位置：`EmbeddingWriter.ts:321-324`（`doRebuildIndex`，每次 flush 后在后台触发）；`ReindexPipeline.ts:397-406`（Phase 6）
- 证据：`lanceWriteLock` 的注释与提交 `3c0652c5`（「concurrent delete + mergeInsert … segfault」）确立「所有写路径串行」的不变量；`doRebuildIndex` 与 Phase 6 的 `createIndex(replace: true)` 都不取锁，只用独立的 `_indexRebuildInProgress` 标志。
- 分析：HNSW 重建耗时约 20-35 s（`2026-04-30-lancedb-storage-compression.md` S2.1 实测 21.6 s、多设备文档 33 s），窗口内后续 flush 的 `mergeInsert` 与 `cleanupLanceDbForWorks` 的 `delete` 照常执行。LanceDB 的乐观并发在原理上可以处理，但本项目已有一次同类段错误的先例，且 0.26.2 已被冻结。另外 `Promise.race` 超时（5 分钟）只释放标志、不取消 `createIndex`，之后可再启动第二个重建；Phase 6 的 `acquireIndexBuildLock()` 返回值被忽略，随后的 `releaseIndexBuildLock()` 会释放后台重建持有的标志。
- 建议：要么在 `createIndex` 前后用同一把写锁（代价是重建期间阻塞写入 20-35 s），要么记录为已接受的风险并在文档中写明依据；至少检查 Phase 6 的 `acquireIndexBuildLock()` 返回值。
- 置信度：低到中（需要在 0.26.2 上做并发实测才能确认会损坏；这里按项目自己的不变量报告）。

### [ING2-11] P2 · D · 重建索引的并发闸只识别三类任务，MCP 入库与浏览器导入既不被拦也不会被拒

- 位置：`ReindexPipeline.ts:128-131`；`Routes/Papers.ts:334`；`Services/BrowserConnector/Imports.ts:68-72`
- 证据：闸为 `id.startsWith("upload") || "q-" || "zotero"`。MCP 入库的 `taskId = "mcp-ingest:..."` 只用于 `initRunMetrics` 与日志上下文，没有进入 `TaskRegistry`；浏览器导入同样（`void runWithLogContext(...)`）。`getRunningTaskIds()` 只含 `startBackgroundTask` 登记的任务。
- 分析：重建期间 `getWriteTableName() !== getReadTableName()`，`batchEmbedChunk` 对非重建调用抛 `Embedding rebuild is active`。一篇用户从浏览器扩展导入的论文会先完成下载与 OCR，在嵌入时失败，被 `withdrawUnembeddedWorks` 连行带 PDF 一起撤回，用户只看到「入库失败」。重建历时可达数十分钟到数小时（17.8 万向量）。反方向：这些入库在途时开始重建，同样被撤回。没有任何路由在重建期间提前拒绝入库。
- 建议：把写入路径（上传、MCP 入库、浏览器导入、Zotero、在线入库）统一在入口检查「重建进行中」并返回明确的 409；闸改用统一的任务登记而不是字符串前缀。
- 置信度：中。

### [ING2-12] P2 · C · 静默 `catch { return null }`，损坏的 provenance 变成不带原因的「需要重建索引」

- 位置：`EmbeddingProvenance.ts:19-28`；次要：`ContentStore.ts:110-123`
- 证据：
  ```ts
  const row = provenanceRowSchema.safeParse(raw);
  if (!row.success) return null;
  try { ... } catch { return null; }
  ```
- 分析：JSON 解析失败、schema 不符、指纹不一致三种情况都返回 `null`，之后 `getEmbeddingCompatibility` 报告「provenance is missing or unverified; run citemine reindex」，并让所有检索降级为 FTS-only。重建要为整库重新付嵌入费用，而日志里没有任何一行说明原因（规范：禁止空 catch 与不 warn 的降级）。`ContentStore.ts:112` 的 `catch {}` 吞掉 `renameSync` 的所有错误（不仅是跨卷 `EXDEV`），直接转 `copyFileSync`，同样不记录。
- 建议：三个失败分支各打一条 `warn`，说明是哪一种；`ContentStore` 只对 `EXDEV` 走复制回退，其余错误上抛或 warn。
- 置信度：高。

### [ING2-13] P2 · C · 纯函数留在 Service 文件；多处编排代码直接 `db.*` / `sqlite.prepare`

- 位置：`EmbeddingWriter.ts:359-455`（`chunkText`、`splitSentences`、`ABBREV_RE` 等，约 95 行，无 I/O 无状态）；`EmbeddingWriter.ts:167-174, 255`、`:240-244`（原始 SQL 写 `settings`）；`ReindexPipeline.ts:50-70, 92-125, 311-325`；`Reextraction.ts:111, 187-195, 218-243, 318-322`；`EmbeddingProvenance.ts`（`sqlite.prepare`）
- 分析：「纯函数（无 I/O、无状态）属于 `Lib/`」，且 `Lib/Models/EmbeddingIdentity.ts` 的 `documentChunking: "intl-en-sentence-academic-merge-v1"` 描述的正是这段代码，两者分处两层，改分块算法时容易忘记提升版本（教训 #20 的风险点）。`ReindexPipeline` 与 `Reextraction` 属于多存储编排，按「编排层不直接 `db.*`，经 `Services/*/*Repository.ts`」应经仓储访问。
- 建议：`chunkText` 与句子切分移到 `Lib/Embedding/`（或 `Lib/Models/`）并在其旁边放置版本常量；检查点读写、批次查询、重抽取所需的行查询并入 `IngestionRepository` 或新的 `ReindexRepository`。
- 置信度：高（纯函数部分）；中（编排层边界按条文解释）。

### [ING2-14] P3 · A/D · 重建索引的取消、失败与中止都以正常返回结束，遥测记为 `ok`；早退路径不结束根 span

- 位置：`ReindexPipeline.ts:266-267`、`:355-356`、`:441-455`；`Routes/Reindex.ts:45`（`onSettled: reindexSettled`）
- 证据：「3 次连续失败」与「切换前仍有未解决项」两条路径 `write("error")` 后 `return`；取消路径在 `catch` 里 `write("status", ...cancelled)` 后不重抛。`taskOutcome(error)` 仅在 `error != null` 时为 `error`，AbortError 才是 `cancelled`。前两条 `return` 也没有 `rootSpan.end()` / `writeTraceFiles`。
- 分析：失败与取消的重建在遥测中全是成功；根 span 泄漏。教训 #74（每条退出路径走完契约）。
- 建议：失败路径抛出带信息的错误，取消路径重抛 `AbortError`（任务注册表已处理），早退前结束 span。
- 置信度：高。

### [ING2-15] P3 · C · 批量写入常数与列数不符，`SELECT *`，错位的 JSDoc

- 位置：`IngestionWriter.ts:174-179`；`IngestionRepository.ts:79, 108`、`IngestionWriter.ts:29`、`Reextraction.ts:111`；`IngestionRepository.ts:228-232`
- 分析：`retrieval_views` 有 9 列（含 `discourse_mask`，Drizzle 对未给值的列绑定默认值参数，`dialect.js:326-330`），注释却写「8 cols → 112 rows」，规则是 `floor(900/9) = 100`。当前 better-sqlite3 编译上限为 32766，不会出错，但常数与注释与规则不符。`db.select()` 不带列投影的四处违反「使用 `.select({ col })`」。`listOrphanWorks` 的文档注释被放在 `listHeldContentHashes` 的注释之上，两段注释连在一起。
- 建议：改为按列数计算的常量；列投影只取用到的字段；移回注释。
- 置信度：高。

### [ING2-16] P3 · A · 超长视图的多个子块共用同一个 `viewId`，写入键为 `id`

- 位置：`EmbeddingWriter.ts:66-71, 108-120, 217-220`
- 证据：`for (const text of chunkText(emb.text, maxChars)) expanded.push({ emb, text })`，记录 `id: item.emb.viewId`；`mergeInsert("id")`。
- 分析：`docs/plans/2026-11-23-multi-device-sync-design.md:46,542` 已记录有 22 条超长块共享 `viewId`，但仅作为打包方案的注意事项，未列入追踪。后果：向量表同一 `id` 出现多行，ANN 返回重复的候选；若同一批在已有目标行的情况下重放（如 `withRetry` 重试或重建的第二轮重试），Lance 2.0 会以「Ambiguous merge insert」失败。当前默认 `maxInputChars = 8000` 而投影最大 3000 字，仅在极少视图上发生。
- 建议：子块取不同的行键（`viewId#n`）并在读取处按 `viewId` 聚合；或让投影保证视图长度不超过 `maxInputChars`，对超长视图报错。
- 置信度：低（只验证了写入端；读取端去重情况未核对）。

### [ING2-17] P3 · B/D · 入库热路径上的同步文件 I/O；从错误信息文本判定「永久失败」

- 位置：`ContentStore.ts:191, 222, 238`；`OCR.ts:282-284`
- 分析：`setOcrCache` 在事件循环线程上逐张 `existsSync` + `copyFileSync` 图像（一篇带图 PDF 可达数百张），`getOcrCache` 同步读取并解析整个缓存 JSON，守护进程同时服务其他请求。慢盘或网络盘上（数据目录在 OneDrive 同步路径下的用户）会出现数百毫秒到数秒的停顿。`isPermanentFailure` 用 `err.message.includes("failed: 400")` 判断，是从自然语言文本反解析（第一原则 12），应由 provider 抛出带类型的错误。
- 建议：缓存读写改用 `fs/promises`；provider 对 4xx 抛出 `BadRequestError` 之类带类型的错误。
- 置信度：中低（未测量停顿时长）。

## 已检查未发现问题的方面

- 事务内无 await 与网络 I/O：所有 `db.transaction` / `sqlite.transaction` 回调均同步（`IngestionWriter`、`IngestionRepository.deleteWorks`、`Reextraction`、`EmbeddingWriter` 的 provenance 提交）。
- 双写顺序：先 Lance 后 provenance（崩溃留下「未知 provenance」，需重建，已在注释说明）；先删向量后删行（`WorkMaintenance`、`withdrawUnembeddedWorks`）；检查点在 Lance 写入之后保存，续跑幂等。
- 取消与重试：`withRetry` 默认 `shouldRetry` 排除 `AbortError`；视觉嵌入 `allSettled` 后 `signal?.throwIfAborted()` 并重抛；flusher 先取并发名额再取批；`ReindexPipeline` 全程透传 `signal`。
- LanceDB：写入、删除、建索引、删表后均调用 `invalidateLanceTableCache`；重建使用 `createIndex(replace: true)`，符合「不用 `optimize()` 合并增量索引」的约束；版本 0.26.2。
- 维度与完整性校验：嵌入数量、维度、非有限值在写入前检查；写入前确认论文行仍在；`assertEmbeddingConfigUnchanged` 在锁内复检；切换模型后旧向量不会被新向量混写（`ConflictError`）。
- 内存：重建每批 500 行（`SQL_BATCH_SIZE`），没有整库或整篇一次性加载；flusher 队列容量为 `batchSize × 3`。
- `WorkMaintenance`：孤儿定义为「无 `library_works` 行」，与「删库只删联结表」一致；`contentHash` 有唯一索引，删除文件不会误伤他人；`evidence_objects`、`paper_discourse_spans`、`library_works` 外键均为 `ON DELETE CASCADE`；`retrieval_views` 经 `object_id` 级联。
- `ReextractionCache` 键：包含代码版本、作品标识字段、元数据、`minWords`、全文设置与提供方列表；写入只存成功的获取。
- 文件长度：最长的 `ReindexPipeline.ts` 458 行、`EmbeddingWriter.ts` 455 行，均未超 600。
- 未发现 `any`、`as unknown as`、`JSON.parse(...) as T`、无追踪条目的 TODO。
