# 第 1 批审查修复交付记录：论文入库完整性（b1-ingestion）

工作区分支：`fix/b1-ingestion-integrity`（基于 `129ecd7d`）

## 1. 处理的条目

| 编号 | 根因 | 做法 | 改动的文件 |
| --- | --- | --- | --- |
| **ING1-02 / ING2-01 / DB-02** | `EmbeddingWriter.ts` 的 `batchEmbedChunk` 每写完一个批次就把批内出现的全部 `workId` 置为 `ready`，跨批论文在首批成功、后续批失败后仍保持 `ready` 并躲过撤回；同时零视图或纯空白/竖线视图的论文不进入 `liveRecords`，永远停留在 `pending` 并被误撤回。 | 移除 `batchEmbedChunk` 内的按批置 `ready` 逻辑；在 `EmbedFlusher.ts` 引入 `EmbedRun`（`startEmbedRun`），入队前按 `workId` 登记应写视图总数，每批写入成功后按入队项数扣减，归零后经 `markWorksEmbedded` 置 `ready`；零视图论文入队即置 `ready`，被写入端过滤的空白/不支持视觉视图随所属批次成功计入已处理；在 `WorkMaintenance.ts` 与 `Seed.ts` 增加启动延迟一致性检查与非破坏性缺失向量补写。 | `src/Services/Ingestion/EmbeddingWriter.ts`、`src/Services/Ingestion/EmbedFlusher.ts`、`src/Services/Ingestion/IngestionRepository.ts`、`src/Services/Ingestion/WorkMaintenance.ts`、`src/Services/Ingestion/ReindexPipeline.ts`、`src/DB/Seed.ts`、`scripts/test-fulltext-e2e.ts`、`docs/plans/2026-11-09-pending-works-after-embedding-failure.md` |
| **ING1-01** | 队列、刷新器与撤回装配在 `IngestionPipeline.ts`、`IngestPapers.ts`、`OnlineSearch.ts` 三处各写一份；`IngestPapers.ts` 仅检查成功列表、仅在 `!embed.ok` 时清理、忽略 `cleanupLanceDbForWorks` 的 `Result`，且缺少 `try/finally` 收尾。 | 在 `IngestionPipeline.ts` 提供统一收尾函数 `finishIngestionRun(embedRun, attemptedWorkIds)`，关闭队列、等待刷新器完成，并对本次入队与尝试过的全部非重复论文执行撤回，返回 `withdrawn`、`keptForStartup` 与合并后的 `incomplete` 列表；`runIngestionPipeline`、`IngestPapers.ts`、`OnlineSearch.ts` 全部改经 `startEmbedRun` 与 `finishIngestionRun`（置于 `try/finally` 内），`withdrawUnembeddedWorks` 收口为内部函数。 | `src/Services/Ingestion/IngestionPipeline.ts`、`src/Services/Ingestion/IngestPapers.ts`、`src/Services/Online/OnlineSearch.ts` |
| **ING2-02** | `Reextraction.ts` 在论文仍为 `ready` 时先删旧向量，再在事务中置为 `pending`；中途中断后，下次启动 `maintainWorksAtStartup` 将其视为崩溃遗留整篇删除（连同 PDF）。 | 新增文本状态值 `reextracting`（列类型为 `text`，无需表结构迁移）。重抽取在删除旧向量前先置 `reextracting`（向量删除失败时回退原状态），事务内保持 `reextracting`，全部新向量写入后再由 `EmbedRun` 或 `markWorksEmbedded` 置 `ready`；启动清理仅删除 `pending`，中断的重抽取由 `repairMissingVectors` 补写向量并恢复 `ready`。 | `src/Services/Ingestion/Reextraction.ts`、`scripts/reextract-works.ts`、`src/DB/Schema.ts` |

## 2. 回溯结果

1. **`docs/plans/2026-11-09-pending-works-after-embedding-failure.md`（提交 `8ffdfcc9`）**：用户明确选择「失败即撤回」，本次设计完整延续该语义，仅修正「向量完整」的判定粒度（由按批改为按篇），并在该文档末尾补充了 2026-12-18 修订说明以消除前提漂移。
2. **`docs/plans/abandoned.md`（10-26「存量回填与重处理」、10-29「旧向量库重建前入库回滚」）**：用户反对对存量正常论文做质量重处理，但本次启动补写针对的是「向量缺失」这一数据完整性缺陷（含正式库 5 篇历史遗留论文与中断的重抽取），不重新抽取文本、不重跑 OCR，仅对已有视图补齐缺失向量，且绝不删除 `ready` 或 `reextracting` 论文。
3. **`docs/plans/2026-10-31-schema-single-source.md` §1、§6 与 `docs/plans/shelved.md`**：发布前不编写数据库迁移脚本。`works.embedding_status` 为 `text` 列，未对枚举加 SQL 约束，新增 `reextracting` 值仅更新 `src/DB/Schema.ts` 注释，`node scripts/db-sql.mjs --check` 零差异通过，正式库无需结构迁移。
4. **`docs/reports/2026-10-23-bnct-reextraction.md`**：确立了重抽取「保留 `works` 行、库标签与元数据，仅替换证据块、视图与向量」的原则，本次通过独立 `reextracting` 状态确保中断后不再违背该原则。

## 3. 调研证据

- **正式库实测（只读副本，`prod/data`，来源质量：高）**：共 3,780 篇论文、191,715 条文本检索视图、191,472 条 LanceDB 向量记录（191,450 个不重复 `id`）。缺失向量的 `ready` 论文共 5 篇、265 条 `lexical_text` 视图，5 篇均呈现连续尾部缺失（前段已有向量、后段整片缺失），与跨批写入失败的机理完全一致；且 265 条缺失视图均含有效科研正文，非空白/竖线过滤项。
- **LanceDB 与 SQLite 扫描开销实测（来源质量：高）**：
  - `table.query().select(["id"]).toArrow()` 读取 191,472 条向量 `id` 约 101 ms；内存中构建 `Set<string>` 与差集对比约 21 ms。
  - SQLite `EXPLAIN QUERY PLAN` 反向核验发现：
    - 若带 `JOIN works ... ORDER BY rv.rowid LIMIT 20000`，SQLite 选择 `idx_rv_type` 并产生 `USE TEMP B-TREE FOR ORDER BY`，每次分页都重排全表；
    - 若直接按 `retrieval_views.rowid` 扫描整表，因主表行包含大段 `content` 文本，读取整表数据页开销较大；
    - 改为先取 `ready`/`reextracting` 的 `workId` 列表，再按每批 200 篇 `WHERE work_id IN (...) AND view_type IN (...)` 走 `idx_rv_work_page` 索引并在批次间 `setImmediate` 让出事件循环，既避免临时 B-tree 排序，又避免单次同步调用阻塞守护进程。
- **`BoundedQueue.pushBatch` 源码核验（`src/Lib/Concurrency/BoundedQueue.ts:42-69`，来源质量：高）**：实测发现当队列未满时 `pushBatch` 不会检查 `signal.aborted`，导致已取消的信号仍把向量压入队列。已在 `EmbedRun.enqueue` 入口补上 `signal?.aborted === true` 早退抛错，保证已取消的论文不入队并被统一撤回。

## 4. 实现决定

1. **按篇计数而非运行结束统一置 `ready`**：
   - 备选方案：等整个运行结束且 `embed.ok` 为真时，把本次所有论文一次性置 `ready`。
   - 选择按篇计数（`EmbedRun`）的理由：批量导入（如 Zotero 导入数百篇）若等到末尾才置 `ready`，中途崩溃或末尾某篇失败会导致前面已完整写入向量的论文全部被撤回；按篇计数在每篇最后一条视图落盘后立即置 `ready`，既精确又避免扩大失败半径。
2. **重抽取引入独立状态 `reextracting` 而非保持 `ready`**：
   - 备选方案：重抽取期间保持 `ready`，靠启动检查补向量。
   - 选择 `reextracting` 的理由：`ready` 应严格保持「全部向量已写完」的不变量；若重抽取期间仍为 `ready`，并发的 DOI 复用查询会把缺失向量的论文当作完整全文复用。独立 `reextracting` 状态使 `listStalePendingWorks` 自然跳过它、DOI 复用不误认它，且启动检查能明确识别并恢复它。
3. **启动一致性检查采用非破坏性自动补写而非仅告警**：
   - 备选方案：仅打印告警日志，不自动补写。
   - 选择非破坏性补写的理由：仅告警无法自愈正式库既有的 5 篇缺向量论文，也无法自动恢复中断的重抽取任务；自动补写复用 `batchEmbedChunk`，天然受写表路由、向量身份一致性校验与活论文过滤保护，并在以下场景安全跳过且只记告警：需要重建索引（`isReindexRequired()`）、向量表缺失或为空但存在已索引论文（避免表丢失时静默重嵌全库）、嵌入服务不可用或无密钥。整个检查挂在 `Seed.ts` 启动 5 秒后的后台一致性任务末尾，不阻塞服务启动。
4. **复用 `fetchPendingEmbeddingsByViewIds`**：
   - 将 `ReindexPipeline.ts` 阶段 4 重试的内联 SQL 抽入 `IngestionRepository.ts`，供重建重试与启动补写共用，消除重复查询。

## 5. 验证

### 静态检查
- `yarn typecheck`（后端 `tsc --noEmit` + `node scripts/db-sql.mjs --check` + 前端 `tsc -b`）：通过。
- `yarn lint`（`eslint src/ frontend/src/`）：通过。
- `yarn format:check`：仅余 main 基线既有的 `src/Providers/CLAUDE.md` 一处告警，本次修改的 13 个 `.ts` 文件全部通过 Prettier 检查。

### 复现与功能实测
脚本均位于临时目录 `/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/b1-ingestion/`：

1. **ING1-02 修复前基线复现（`repro-before.ts`，未改动代码）**：
   - 65 条视图，本机模拟嵌入服务第 1 批（64 条）成功、第 2 批（1 条）返回 HTTP 400。
   - 结果：`embedOk: false`，`withdrawn: []`，`workStatus: "ready"`，`vectorCount: 64`（确定性复现残缺 `ready`）。
2. **综合隔离验证（`verify-all.ts`，修复后）**：
   - **Test 1（ING1-02 跨批失败 + 同批正常论文）**：论文 A（30 条）与论文 B（65 条，第 65 条失败）同队列运行。结果：仅论文 B 被撤回（`withdrawn: ["test-bad-65"]`，SQLite 行已删，LanceDB 向量数 0）；论文 A 正常置 `ready` 且保留 30 条向量。
   - **Test 2（零视图与纯空白/竖线视图）**：0 视图论文与仅含 `"   | --- |   "` 视图的论文均置 `ready`，未被误撤回。
   - **Test 3a/3b/3c（ING1-01 取消与统一收尾）**：已取消信号下 `enqueue` 抛错，`embed.ok === true` 时仍由 `finishIngestionRun` 撤回 `pending` 论文；`runIngestionPipeline` 与 `ingestSingleItem + finishIngestionRun` 在嵌入失败时均完成撤回并将结果翻转为 `failed`。
   - **Test 4（ING2-02 重抽取中断与恢复）**：模拟重抽取置 `reextracting` 并删旧向量后崩溃，同时构造一篇真正崩溃的 `pending` 论文（均带存储 PDF）。运行 `maintainWorksAtStartup()` 后：`pending` 论文及其 PDF 被清理；`reextracting` 论文行与 PDF 完好保留。随后运行 `repairMissingVectors()`：补写 10/10 向量并自动恢复为 `ready`。
3. **正式库副本实测（`verify-prod.ts`，基于 `prod/data` 3,780 篇、191,715 视图）**：
   - 模拟嵌入服务离线（返回 400）：识别全部 5 篇遗留论文、265 条缺失视图，打印告警后安全暂停，0 篇论文被删。
   - 启用本机模拟嵌入服务：自动补写 265/265 条缺失视图，0 篇论文被删，其余 3,775 篇不受影响。
   - 补写后二次扫描：扫描 191,715 条视图，缺失 0 条。

## 6. 提交

- `d854fdeb` `fix(ingestion): track per-work embedding completion and unify run finalization`
- `793f03f5` `fix(ingestion): use reextracting status so interrupted re-extractions survive startup`
- `f7043aef` `fix(ingestion): add non-destructive startup repair for missing vectors`

## 7. 未处理与风险

- **正式库同步**：`src/DB/Schema.ts` 仅更新注释，无表结构变更，正式库无需执行 `yarn db:push` 或任何迁移。下次重启正式守护进程时，延迟 5 秒的 `repairMissingVectors()` 会自动检测并补写 5 篇历史遗留论文的 265 条缺失向量（约 265 条文本嵌入调用，费用极低；若当时嵌入服务未配置或不可用则仅记录告警，不影响启动）。
- **范围外已记录项**：
  - **ING2-03**（重抽取替换视图后未重新排队语篇标签）：不在本批范围，后续在重抽取事务提交后补调 `requestDiscourseLabelling(workId)` 即可。
  - **ING1-04 / 抽象记录升级撤回**：`EmbedRun` 已记录实际入队的 `workId`（覆盖摘要升级后的已存 `workId`），但若写入 SQLite 后、入队前同步抛错且 `workId` 与输入不同，仍需靠下次启动清理；且摘要升级失败撤回会连带删除原摘要记录，属既有语义。
  - **ING2-04**（`cleanupLanceDbForWorks` 的写锁超时抛错而非返回 `Result`）：不在本批范围，需在后续批次将 `lanceWriteLock.acquire` 移入 `try` 块。
  - **并发脚本与守护进程同时写 LanceDB**：`scripts/reextract-works.ts` 作为独立进程与守护进程共享数据目录时，若守护进程启动补写与重抽取脚本同时运行，两者写入同一 `viewId` 为幂等 `mergeInsert`，但跨进程并发写 LanceDB 本身属既有前提风险。
