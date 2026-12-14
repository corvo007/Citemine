# 数据库结构、迁移与仓储层查询 审查报告

审查对象：`src/DB/**`、全部 `*Repository.ts`（10 个）、仓储层之外的直接 `db.*` / `sqlite.*` 访问。HEAD 76380914。

方法：读代码；`node scripts/db-sql.mjs --check`（脚本先读过，只比对不写文件）；对 `data/app.db`（本机正式库，1.7 GB）以 `readonly` 打开做查询计划、行数和一致性核对；其余实验都在内存库或临时目录里做。

实验副作用说明：为跑 TypeScript 小实验，我曾在仓库根目录临时创建 `.tmp-params.ts` 和 `.tmp-settings-bench.ts`，两者已在同一步骤内删除，`git status` 复核无新增（根目录的 `DB`、`Registry`、`Types`、`check`、`svc` 五个未跟踪小文件的时间戳早于本次审查，不是我创建的）。另有一次 `CITEMINE_DATA_DIR` 指向临时目录的导入，在临时目录里生成了空库，已删除。

## 摘要

| 严重度 | 条数 |
|---|---|
| P0 | 0 |
| P1 | 2 |
| P2 | 6 |
| P3 | 6 |

结论：表结构、外键级联、迁移基础设施和批量参数分批整体扎实，`SchemaSql.ts` 与 `Schema.ts` 一致，没有发现事务内 async 或网络 I/O。问题集中在三处：`retrieval_views` 的全文索引触发器过宽（本机 FTS 数据比重建后大 2.6 倍）、`embedding_status` 的「全部写完才 ready」契约被批处理打破（本机已有 5 篇实例）、以及若干层次与类型规范违反。

## 发现

### [DB-01] P1 · 性能/Bug · `rv_fts_update` 触发器对任意 UPDATE 都重建全文索引条目，语篇掩码写入放大约 16 倍并使 FTS 膨胀 2.6 倍

位置：`src/DB/Seed.ts:90-95`；触发写入方 `src/Services/Discourse/DiscourseRepository.ts:118-121`（`saveLabels`）、`:148`（`recomputeDiscourseMasks`）。

证据：

```sql
CREATE TRIGGER IF NOT EXISTS rv_fts_update AFTER UPDATE ON retrieval_views BEGIN
  INSERT INTO retrieval_views_fts(retrieval_views_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
  INSERT INTO retrieval_views_fts(rowid, content) VALUES (new.rowid, new.content);
END
```

```ts
tx.update(retrievalViews).set({ discourseMask: 0 }).where(eq(retrievalViews.workId, workId)).run();   // 该论文每个视图
for (const [viewId, mask] of maskByView) { ... tx.update(retrievalViews).set({ discourseMask: mask }).where(eq(retrievalViews.id, viewId)).run(); }
```

触发条件：每篇论文打完语篇标签（`saveLabels`，后台持续运行）都先把该论文全部视图的 `discourse_mask` 置 0，再逐视图写掩码。这两类 UPDATE 都不改 `content`，触发器仍对每行执行一次 FTS 删除加一次插入。对比同仓库 `QueryHistoryFts.ts:17-18` 用了 `AFTER UPDATE OF title, question, answer ... WHEN old.x IS NOT new.x`，写法是对的。

实测：
- 同构内存库，2 万行，`UPDATE rv SET mask=3` 全表：任意 UPDATE 触发器 597 ms，`UPDATE OF content` 触发器 37 ms。
- 10 万行真实 `content`，`UPDATE rv SET mask=0` 全表：FTS 数据页 44 MB 增至 88 MB，耗时 2.1 s；再对半数行改掩码增至 110 MB。
- 本机正式库：`retrieval_views_fts_data` 206 MB；用同一批 191,715 行 `content` 重建并 `optimize` 后只有 78 MB。多出的约 128 MB 是 3,439 篇论文的标签写入和 11-14 清空掩码留下的墓碑与旧段。

后果：`better-sqlite3` 同步执行，每篇论文的标签事务在事件循环上多做约 2×视图数次 FTS 写入；FTS 索引与磁盘持续膨胀，检索要读更多段。违反原则 1（表面写法掩盖根因：给无关列的更新付全文索引代价）。

建议：触发器改为 `AFTER UPDATE OF content ON retrieval_views WHEN old.content IS NOT new.content`，写法与 `QueryHistoryFts.ts` 一致。注意 `CREATE TRIGGER IF NOT EXISTS` 不会替换已存在的触发器：开发期按 `docs/plans/2026-10-31-schema-single-source.md` §5 对本机库用一次性脚本 `DROP TRIGGER` 再建，并执行 `INSERT INTO retrieval_views_fts(retrieval_views_fts) VALUES('optimize')`（或 `rebuild`）回收空间；发布后则必须作为 `MIGRATIONS` 的一步，因为 `bringSchemaUpToDate` 之后的 `createSchema()` 不会改写已存在的触发器。`saveLabels` 里先全置 0 再逐个改的写法也可顺手改成一次按掩码值分组更新，但触发器修好后不再有索引代价。

置信度：高（触发器文本、写入点、本机 FTS 体积和实验数字均已亲自核对）。

### [DB-02] P1 · Bug · `embedding_status` 在一篇论文的第一批向量写完就置 `ready`，后续批失败时该论文带着残缺向量保持 `ready`，11-09 的撤回逻辑拦不住

位置：`src/Services/Ingestion/EmbeddingWriter.ts:253-256`；批次来源 `src/Services/Ingestion/EmbedFlusher.ts:47-69`、`src/Services/Ingestion/IngestionPipeline.ts:100-104,490-493`；撤回判断 `IngestionPipeline.ts:239`。

证据：

```ts
// EmbeddingWriter.ts：batchEmbedChunk 末尾，批里出现过的论文一律 ready
const embeddedWorkIds = [...new Set(liveRecords.map((r) => r.workId))];
db.update(works).set({ embeddingStatus: "ready" }).where(inArray(works.id, embeddedWorkIds)).run();
// IngestionPipeline.ts:239：只撤回仍是 pending 的
const pending = [...new Set(workIds)].filter((id) => getWorkEmbeddingStatus(id) === "pending");
```

调用链：`pushAllEmbeddings` 把一篇论文的全部待嵌入视图（可多于 64 条）推入有界队列；`runEmbedFlusher` 每次取 `flushSize`（`embedding.batchSize ?? 64`）条交给 `batchEmbedChunk`，批次可含多篇论文、也可只含某篇论文的一部分，并发 `embedding.concurrency` 批。某批写完 LanceDB 后，批内出现的所有论文都被标 `ready`。之后任一批抛错，`flushEmbeddings` 关闭队列、剩余视图不再写入（`EmbedFlusher.ts:63-68`），而 `withdrawUnembeddedWorks` 只认 `pending`，这些论文被当作成功保留。`docs/plans/2026-11-09-pending-works-after-embedding-failure.md` 第 15 行写明契约是「向量全部写完才改成 `ready`」，此处不成立（教训 #74：多步契约在每条退出路径走完）。

本机实例（只读库 + LanceDB）：3,442 篇 `ready` 论文里 821 篇的可嵌入视图多于 64 条；有 5 篇 `ready` 论文的向量少于视图，例如 `online-1792831541388-1h-hshh` 195 个视图只有 26 个向量，`online-1792429871374-3j-cg5b` 33 个视图只有 10 个；缺的全是 `lexical_text`，没有空文本。这 5 篇创建于 10-19 至 10-24，早于 11-09 的修复，所以无法从数据判断它们由哪条路径产生，但上述代码路径说明现在仍可产生同类状态。

后果：FTS 能检索整篇，ANN 只覆盖部分段落，检索质量按论文静默下降；`findIndexedWorkByDoi` / `findReusableFullTextByDoi` 只看 `embedding_status='ready'`，会把残缺论文当作可复用，不再补抓。

建议：不要在 `batchEmbedChunk` 里按批置 `ready`。让入库端按论文计数：`pushAllEmbeddings` 时记下每篇论文待写向量数，每批写成功后递减，减到 0 才置 `ready`（`Reextraction` 的 `embedQueue` 路径同理）。或者在队列排空且 `embed.ok` 后，由流水线对确认推送完整的论文统一置 `ready`。已有的 5 篇可用「视图数 ≠ 向量数」的一次性脚本找出并补向量。

置信度：中高（机制由代码确认，本机 5 篇与机制吻合；它们产生于修复之前，所以「现在仍可复现」是推断，尚未实际制造一次后续批失败来验证）。

### [DB-03] P2 · 性能 · `retrieval_views` 上低选择性的 `idx_rv_type` 会在缺统计信息时被选中，使 `object_id IN (...) AND view_type='lexical_text'` 变成近全表扫描

位置：`src/DB/Schema.ts:144-147`（`idx_rv_type`）；受影响查询 `DiscourseRepository.ts:192-202`（`discourseMasksOfContexts`）、`:164-170`（`labelsOfPassage`）、`Services/Library/SectionKinds.ts`、`Reextraction.ts:220-224`（`storedObjects`），其中 `discourseMasksOfContexts` 由 `QueryRepository.getQueryWithContexts:559` 在每次打开一个运行时调用。

证据：本机库 `view_type` 分布为 `lexical_text` 186,302、`caption_text` 4,467、`keywords` 946，即 97% 同值。

- 本机库有 `sqlite_stat1`，计划选 `idx_rv_object`。
- 按 `SchemaSql.ts` 新建的库（6 万行，无 `ANALYZE`），`EXPLAIN QUERY PLAN` 对 `object_id IN ('o1','o2','o3') AND view_type='lexical_text'` 选 `idx_rv_type (view_type=?)`；执行 `ANALYZE` 后才改选 `idx_rv_object`。
- 在本机库上强制比较（30 个 id）：`INDEXED BY idx_rv_object` 0.02 ms，`INDEXED BY idx_rv_type` 70.9 ms。

触发条件：新装用户（桌面版新库）没有统计信息。`PRAGMA optimize` 只在 `Server.ts:489` 优雅关停时执行，启动时没有；守护进程被强杀或崩溃则永远不执行。

我没有核对 `PRAGMA optimize` 在首次关停时会不会对 `retrieval_views` 生成统计，所以新库「多久之后恢复正常」未确定。

后果：每次打开快搜结果，多一次约 70 ms 的扫描（库越大越慢）。`view_type` 单独做过滤条件的查询全仓不存在（逐一核对：都与 `work_id` / `object_id` 组合），这个索引没有可服务的查询，只增加每次入库的写入量。

建议：删除 `idx_rv_type`。`idx_eo_type` 同样低选择性，但我只核对了 `TableEvidence.ts` 里它与 `object_id` 联用，未逐个确认全部调用点，列为待核对。另在 `initializeDatabase` 末尾执行一次 `PRAGMA optimize=0x10002`，让没有统计的库在启动时补齐。

置信度：中（计划翻转用合成数据和真实库强制对照得到，新库的实际时长取决于数据分布）。

### [DB-04] P2 · Bug · Zotero 同步更新论文元数据时不更新 `title_fingerprint`，而去重按指纹匹配

位置：`src/Services/Zotero/Sync.ts:154-166`（`updateWorkMetadata`）；指纹使用方 `src/Services/Ingestion/IngestionRepository.ts:174-181`（`findExistingWork`）。

证据：

```ts
db.update(works).set({
  title: mapZoteroTitle(itemData), doi: ..., authors: JSON.stringify(mapZoteroCreators(itemData.creators)),
  year: mapZoteroYear(itemData.date), journal: extractJournal(itemData),
}).where(eq(works.zoteroItemKey, env.key)).run();
```

`titleFingerprint` 由标题加第一作者姓氏生成（`WorkIdentity.computeTitleFingerprint`），其他改写标题或作者的路径都会同步它（`IngestionRepository.buildMissingWorkMetadataPatch:61-67`）。这里改了 `title` 与 `authors` 却没动指纹。

触发条件：用户在 Zotero 修正了标题或第一作者，下一次同步走 `toUpdate` 分支。之后同一篇论文从在线检索再次出现时，按新标题算出的指纹与库里旧指纹不同，`findExistingWork` 不命中，会重复入库一份（无 DOI 的论文尤其明显）。另外 `doi` 从 Zotero 直接写入，与唯一索引 `idx_works_doi` 冲突时抛错，被外层 `catch` 计入 `updateFailed`（该处是有意的批量继续，已 warn，不算问题）。

建议：更新时同时重算 `titleFingerprint`（沿用 `computeTitleFingerprint`），并复用「已有 DOI 用 `COLLATE NOCASE` 比较」的约定，避免覆盖出大小写变体。

置信度：中（指纹不同步由代码确认；重复入库的具体后果依赖无 DOI 的论文流程，未实测）。

### [DB-05] P2 · Bug · 重新抽取论文（`reextractWork`）会清掉语篇标签，且不重置 `discourse_status`

位置：`src/Services/Ingestion/Reextraction.ts:187-195`；队列语义 `src/Services/Discourse/DiscourseRepository.ts:22-31`（`nextPendingWork` 只取 `pending`）。

证据：

```ts
const pending = db.transaction((tx) => {
  tx.delete(retrievalViews).where(eq(retrievalViews.workId, workId)).run();   // 级联删 paper_discourse_spans
  tx.delete(evidenceObjects)...;
  tx.update(works).set({ embeddingStatus: "pending", ...sourceUpdate })...;  // 未动 discourseStatus
  return insertProjectedObjects(tx, workId, row.sourceMode, projected);
});
```

`Reextraction.ts` 与 `MetadataOnly.ts` 中没有任何 `discourse` 引用（`grep` 为空）；只有 `Ingestion.ts:244,419` 在首次入库后调用 `requestDiscourseLabelling`。重新抽取后新视图的 `discourse_mask` 为默认 0，旧标签随级联删除，但论文仍是 `ready`，不会再排队。调用方目前只有 `scripts/reextract-works.ts`，所以是脚本触发而非用户界面触发。

后果：被重新抽取的论文永久失去语篇标签；`functionMask` 过滤（`FtsSearch.ts` 的 `discourse_mask & ?`）对它们不再命中。这是教训 #20 一类的前提漂移：加入语篇标签时只改了入库路径。

建议：事务内同时 `set({ discourseStatus: "pending" })`，事务后调用 `requestDiscourseLabelling(workId)`。`demoteToAbstractOnly` 同理应置 `skipped`。

置信度：中高（缺失由全文检索确认；本机尚无受影响实例）。

### [DB-06] P2 · Bug · 启动后 5 秒的一致性维护在无写锁下建索引和 `optimize`，与入库写入并发

位置：`src/DB/Seed.ts:41-46`（定时器）、`:175-181`、`:190-219`（`ensureIndexes`）、`:222-234`（`compactTable`）；锁定义 `src/Services/Ingestion/EmbeddingWriter.ts:32`，说明见 `:338`。

证据：`EmbeddingWriter.ts` 的 `lanceWriteLock` 是模块私有常量，注释写明「concurrent delete + mergeInsert corrupts the native index」；`batchEmbedChunk` 与 `cleanupLanceDbForWorks` 都先取锁。而 `ensureCrossStoreConsistency` 里 `table.createIndex("vector"|"workId")` 与 `table.optimize({ cleanupOlderThan: new Date() })` 没有取锁，也没有 `acquireIndexBuildLock`（只有 `sweepVectorsOfDeletedWorks` 间接经 `cleanupLanceDbForWorks` 持锁）。

触发条件：CLAUDE.md 与 `docs/reports/2026-11-01-backend-performance-audit.md` 都写明守护进程空闲退出、CLI / MCP 频繁冷启动，所以「刚启动就发起一次入库或 DR」是常态；`createIndex` 在 19 万向量上要数十秒，窗口足够长。

附带一点：`compactTable` 每次启动都调用 `table.optimize`，而 CLAUDE.md「数据模型」与 `docs/architecture.md:24` 记录了 `optimize()` 追加的增量索引永不合并。我没有在文档里找到把启动期 `optimize` 列为例外的记录，是否仍需保留请原作者确认。

建议：把 `lanceWriteLock` 导出（或提供 `withLanceWriteLock(fn)`），启动期建索引与 compaction 都包在其中，并使用已有的 `acquireIndexBuildLock` 防止与 `maybeRebuildIndex` 重叠。

置信度：中（缺锁由代码确认；索引损坏的实际可触发性取决于 LanceDB 行为，未实测）。

### [DB-07] P2 · 规范 · `DrEventRepository.ts` 使用 `as unknown as`、`as Record<string, unknown>` 与 `Record<string, unknown>` 代替真实类型

位置：`src/Services/Query/DeepResearch/DrEventRepository.ts:248,254,292`，以及 `:253`、`:257` 的返回类型。

证据：

```ts
return stats as unknown as AgentLoopStats;                         // :292
return { ...(data as Record<string, unknown>), seq, at };          // :248
```

这是 CLAUDE.md「禁止模式」逐字列出的三种写法。同一文件顶部已有 `drCumulativeStatsSchema`，说明对统计形状有 Zod 来源。`extractStats` 的入参来自 `emitDrEvent(eventType, data: unknown)`，应在 `dr_agent_done` 分支用 Zod 解析 `stats`，失败时按 #74 记录而不是强转（强转后 `addCumulativeStats` 对缺字段会产生 `NaN`，累计统计静默变坏）。

建议：为 `AgentLoopStats` 建 Zod schema（`AgentLoopTypes.ts` 里的 interface 改为 `z.infer`），`extractStats` 用 `safeParse`；`getRecord` 可返回 `z.record(z.string(), z.unknown())` 解析结果，去掉两处 `as`。

置信度：高。

### [DB-08] P2 · 规范 · 编排层与路由直接访问 `db.*`，且 `DB/Seed.ts` 反向依赖 Services

位置与证据（`rg` 的等价 `grep` 结果，排除各 `*Repository.ts`）：

- 编排或流水线：`Services/Ingestion/Ingestion.ts`（`:71,98,174,240,313,325,360,415,444,470-476` 共 11 处，含 `cleanupFailedWork` 里的 `db.transaction`；`db.insert(libraryWorks)...onConflictDoNothing()` 重复 7 次）、`AcquisitionPipeline.ts:154`、`Reextraction.ts:111,187,219`、`ReindexPipeline.ts`（9 处）、`EmbeddingWriter.ts:168,240-255`、`MetadataOnly.ts`、`Query/EvidenceBuilder.ts:162,170-285`（`QueryExecutor` 的持久化步骤）、`Zotero/Sync.ts:157,198`、`Zotero/Export.ts:132`、`Zotero/Import.ts:103,242,270`。
- 路由：`Routes/Media.ts:52` 直接 `db.select().from(media)`（路由不应访问 `db`）。
- 依赖方向：`DB/Seed.ts:9-16` 导入 `Services/Ingestion/EmbeddingWriter`、`WorkMaintenance`、`Query/DeepResearch/RunEvidenceRepository`，并在 `:243-273` 直接做 `db.select`；`DB/` 层向上依赖 Services。

规则：CLAUDE.md「编排层职责边界」和原则 4（编排层不直接访问 `db.*`）。其中 `libraryWorks` 打标签一项完全重复，是原则 5（复用而非复制）的典型：`IngestionRepository` 里加一个 `tagWorkWithLibrary(libraryId, workId)` 即可替掉 8 处。

注意：`Services/Settings.ts`、`Libraries.ts`、`CorpusStats.ts` 本身就是各自领域的数据访问层，不计入。`DATA_DIR` 常量被 `Lib/Pipeline/Tracer.ts` 等 8 个文件从 `DB/Client` 引入，`Client.ts` 注释写明这是有意的单一来源，不报。

建议：按次序处理：先抽 `tagWorkWithLibrary`；`EvidenceBuilder` 的 `contexts` 与 `media` 写入搬进 `QueryRepository`；`Routes/Media.ts` 的查询搬到 `Services/Library` 或 `QueryRepository`；`Seed.ts` 中跨存储一致性检查整体迁到 `Services/Ingestion/WorkMaintenance.ts`，`DB/Seed.ts` 只保留建表与默认数据。

置信度：高（逐文件核对）；严重度按规范违反给 P2，其中 `Seed.ts` 反向依赖和 `Routes/Media.ts` 属 P3 级。

### [DB-09] P3 · 规范 · `db.select().from(table)` 无列投影（SELECT *）

位置：`Services/Ingestion/Ingestion.ts:71,98,313,325`（后两处和 `:98` 只用 `fulltextSource`）、`Ingestion/Reextraction.ts:111`、`Ingestion/IngestionRepository.ts:79,108`（`findIndexedWorkByDoi` 返回整行含 `abstract` 与 `acquisition_trace`，调用方 `Ingestion.ts` 只需要少数列）、`Routes/Media.ts:52`、`Library/Libraries.ts:12,20`、`Settings.ts:74,122`（`getSettings()` 每次调用都读整行，本机 payload 11.5 KB，解析加 Zod 实测 0.125 ms，可接受）、`FollowUpRepository.ts:47,60,81`、`HistoryRepository.ts:12`。

`QueryRepository.ts:519-520` 的 `contexts` 全列读取有注释说明原因（每列都转发给客户端），不报。

后果：单行读取代价很小，主要是规范一致性；`Ingestion.ts` 里按整行复制 `works`（含 `abstract` 与 `acquisition_trace`）进入内存的路径可以收窄。

建议：按调用点列出需要的列；`Routes/Media.ts` 随 DB-08 一起改。

置信度：高。严重度 P3。

### [DB-10] P3 · 规范 · 运行状态与检索模式在仓储签名里是 `string`，`works.embedding_status` 的取值与注释不符

位置：`QueryRepository.ts:26`（`updateQueryStatus(queryId, status: string)`）、`:182-185`（`finalizeQuery` 的 `status: string`）、`:274-283`（`insertQuery` 的 `searchMode: string`）、`:347`（`ACTIVE_STATUSES: string[]`）、`:350`（`STALE_THRESHOLDS: Record<string, number>`）；`DB/Schema.ts:43` 注释写 `'pending' | 'ready' | 'failed'`，而 `MetadataOnly.ts:71,104` 写入 `"not_required"`，本机库也有 338 行该值。

`Types/Query.ts:21` 已有 `queryStatusSchema` 与 `searchModeSchema`；同一个 `Schema.ts` 里 `discourseStatus`、`origin`、`libraryScope` 都用了 `{ enum: [...] }`，只有 `status`、`searchMode`、`embeddingStatus`、`sourceMode` 没有。规则：Zod 是唯一类型来源，函数签名用 `T`。

建议：Schema 列加 `enum`（`embeddingStatus` 补上 `not_required`），仓储签名换成 `QueryStatus` / `SearchMode`，`ACTIVE_STATUSES` 用 `as const` 元组。

置信度：高。

### [DB-11] P3 · 规范 · 入库批量插入的批大小是硬编码并且参数数算错

位置：`src/Services/Ingestion/IngestionWriter.ts:167-178`（`OBJ_BATCH = 112`、`VIEW_BATCH = 112`，注释「8 cols」）。

证据：用 Drizzle 对 112 行 `retrieval_views` 调 `toSQL()`，参数数为 1008，因为 `discourse_mask` 的默认值被当作绑定参数，实际每行 9 个。999 变量上限的守卫在注释里「算对了」、数值上超了。目前不会失败只因为内置 SQLite 编译为 `MAX_VARIABLE_NUMBER=32766`（better-sqlite3 12.6.2 / SQLite 3.51.2，实测 `pragma compile_options`）。

规则：CLAUDE.md DB 规范 `BATCH = Math.floor(900 / 列数)`；同目录其它仓储（`DiscourseRepository.SPAN_BATCH`、`RunEvidenceRepository.INSERT_BATCH`、`ReferenceRepository`）都是按列数计算。

建议：`Math.floor(900 / 9)` 并在注释里写明默认值也占参数。

置信度：高。

### [DB-12] P3 · 规范 · 存储里的死列与重复列

位置：
- `queries.raw_answer`（`Schema.ts:210`）：全仓唯一引用是 `QueryRepository.ts:256` 的 `rawAnswer: null`，本机 654 行全为 NULL。
- `contexts.doc_citation`（`Schema.ts:282`）：无任何读写，本机 24,499 行全为 NULL。
- `contexts.summary` 与 `contexts.source_text`：`EvidenceBuilder.ts:180-183` 写入同一个 `body`，本机 24,499 行 `summary = source_text` 全部相同，各约 37 MB，读取和 SSE 回放时同一段正文发送两遍。
- `journal_quality_cache.raw_data`：有写无读（`JournalQuality.ts:233,244`），约 1 MB。

规则：原则 3（半成品迁移不留旧物）与原则 5（并行副本）。`summary` 与 `source_text` 都被 `Replay.ts`、`FollowUpExecutor.ts` 读取，合并需要同步改前端（`frontend/src/Components/SourceInspector.tsx` 等），所以只在此记录，不建议顺手改。

建议：先删 `raw_answer`、`doc_citation`、`raw_data`（`yarn db:sql` + `db:push`）；`summary` / `source_text` 另立条目评估。

置信度：高。

### [DB-13] P3 · 性能 · 冗余与无服务对象的索引

位置：`Schema.ts`。

- 被更长索引覆盖的前缀索引：`idx_queries_created`（⊂ `idx_queries_created_id`）、`idx_queries_library` 与 `idx_queries_library_created`（⊂ `idx_queries_library_created_id`）、`idx_rv_work`（⊂ `idx_rv_work_page`，6.7 MB）、`idx_eo_work`（⊂ `idx_eo_work_page`，7.1 MB）、`idx_jqc_journal_fetched`（以主键 `journal_name` 为前缀）。
- 全仓没有用它做过滤的索引：`idx_works_year`、`idx_works_citations`（只有 `GROUP BY year` 与 JS 内排序）、`idx_refs_cited_doi`、`idx_refs_cited_s2`、`idx_jqc_tier`。
- `feedback.followup_id` 有 `ON DELETE CASCADE` 但没有索引，删除一轮追问时扫 `feedback`（表极小，仅记录）。

后果：`retrieval_views` / `evidence_objects` 是批量入库的主表，每个多余索引都在每次写入时维护；合计可回收十余 MB 并减少写放大。无功能影响。

建议：随下一次改表结构一并删除；动之前先对 `explain query plan` 复核各查询仍走预期索引（高频查询我已核对：历史列表走 `idx_queries_created_id` / `idx_queries_library_created_id`，DR 事件回放与 `dr_run_evidence` 按 `query_id` 都走唯一索引前缀，孤儿论文用 `idx_library_works_work`）。

置信度：中（引用核对基于 grep，动态拼接的 SQL 字符串未逐个确认）。

### [DB-14] P3 · Bug · 历史列表游标把 `created_at IS NULL` 的行并入每一页

位置：`src/Services/Query/QueryRepository.ts:489-497`。

```ts
or(lt(queries.createdAt, beforeCreatedAt),
   and(eq(queries.createdAt, beforeCreatedAt), lt(queries.id, beforeId)),
   isNull(queries.createdAt))
```

`created_at` 是可空列（有默认值但无 `NOT NULL`）。若存在空值行，`DESC` 排序把它们排在最后，而游标条件对每个后续页都包含它们，翻页时重复出现。本机 654 行没有空值，所以目前不可触发，只在导入或脚本写入空值时出现。

建议：`createdAt` 加 `.notNull()`，或把游标条件改成与排序一致的三段比较。

置信度：中（逻辑成立，当前数据不触发）。

## 已检查未发现问题的方面

- 外键与级联：逐表核对 `Schema.ts` 与 `SchemaSql.ts` 的 `FOREIGN KEY`。`library_works`、`evidence_objects`、`retrieval_views.object_id`、`paper_discourse_spans`（view_id 与 work_id）、`paper_references`、`media`、`dr_events`、`dr_run_evidence`、`dr_checkpoints`、`followups`、`feedback`（两个父表）、`query_filters`、`query_group_members` 均为 `ON DELETE CASCADE`；`queries.library_id` 与 `contexts.work_id` 为 `SET NULL`，与 `docs/architecture.md` 一致。`retrieval_views.work_id` 无外键属于反规范冗余，本机 `rv.work_id != eo.work_id` 为 0，孤儿视图为 0，`foreign_key_check` 无违规。
- Schema 单一来源：`node scripts/db-sql.mjs --check` 退出码 0；本机库与新建库逐表比对，仅有 `ALTER ADD COLUMN` 造成的列顺序差异（`followups`、`queries`、`works`），类型、非空、默认值、外键、索引集合一致。
- 事务：全仓 25 处 `transaction(` 回调逐一读过，没有 `async`、`await`、`Promise` 或网络 I/O；嵌套（`saveDrCheckpoint` → `storeRunEvidence`）由 Drizzle 的 savepoint 处理。
- 批量与 `IN` 列表：`DiscourseRepository`（128×7）、`RunEvidenceRepository`（225×4）、`ReferenceRepository`（90×10）、`deleteWorks` 与各 `inArray` 读取均按 900 分批；`EvidenceBuilder` 的 `CTX_BATCH` 按首行键数计算，余量足够。
- FTS：外部内容表触发器在级联删除下保持一致（内存库实测，`integrity-check` 通过）；`VACUUM` 不改变 rowid（3.51.2 实测），外部内容索引不会错位；`query_history_fts` 用 `UPDATE OF ... WHEN`，写法正确。
- 迁移基础设施：`MigrationRunner` 空库建表加版本号在同一事务；旧库先 `VACUUM INTO` 备份，每步 `BEGIN IMMEDIATE`、重读版本、`foreign_key_check`、`finally` 恢复外键；版本高于代码时抛 `DATA_NEWER_THAN_APP`。`MIGRATIONS` 目前为空，与文档一致。
- 连接设置：WAL、`foreign_keys=ON`、`busy_timeout=5000`、`synchronous=NORMAL`、`wal_autocheckpoint`、关停时 `wal_checkpoint(TRUNCATE)`。
- 启动清理成本：孤儿论文用 `NOT EXISTS` 加 `idx_library_works_work`，`pending` 论文用 `idx_works_embed_status`，检查点清理走主键；`sweepVectorsOfDeletedWorks` 的耗时已有注释实测。
- 取消与计数：`DrEventRepository` 的 `seqCounters` 在 `finally` 里释放，resume 从 `max(seq)` 读回；`nextSeq` 同步，无竞态。
- 文件长度：`QueryRepository.ts` 为 598 行，距 600 行上限只差 2 行，下一次改动会超限；其余仓储均在 500 行以内。
