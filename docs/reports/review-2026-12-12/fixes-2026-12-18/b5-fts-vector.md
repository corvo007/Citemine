# 第 5 批修复交付记录（`b5-fts-vector`：DB-01 与 ING2-09）

## 1. 处理的条目

| 编号 | 根因 | 做法 | 改动文件 |
|---|---|---|---|
| **DB-01** | `src/DB/Seed.ts` 中 `rv_fts_update` 触发器监听 `retrieval_views` 的全部 `UPDATE`，导致 `DiscourseRepository` 仅更新 `discourse_mask` 时仍对每行执行一次 FTS5 删除与重新插入，造成写入放大与索引膨胀。 | 将 `rv_fts_update` 改为 `AFTER UPDATE OF content ON retrieval_views WHEN old.content IS NOT new.content`（与 `QueryHistoryFts.ts` 保持一致）；启动初始化 `createFts5()` 时读取 `sqlite_master` 检查既有触发器定义，若仍为旧定义则在单个事务内原子 `DROP` 并重建，确保已有数据库自动升级而不改动 `PRAGMA user_version`。 | `src/DB/Seed.ts` |
| **ING2-09** | `src/Services/Ingestion/EmbeddingWriter.ts` 的 `doRebuildIndex()` 在表尚无向量索引时直接返回（`if (vectorIndex == null) return;`），导致新装机或重置后在单次运行会话内持续写入达到 256 行以上时，既不会建立 HNSW-SQ 向量索引，也不会建立 `workId` 的 BTree 标量索引，直到重启守护进程才由 `Seed.ts` 补建。 | 抽出共享函数 `ensureMissingTableIndexes()`，由 `doRebuildIndex()` 与 `Seed.ts` 共同复用（第一原则 5）：表缺少 `vector` 或 `workId` 索引且行数达到 256 时，分别以 `replace: true` 创建缺失索引并失效表句柄缓存；`Seed.ts` 启动建索引改用 `acquireIndexBuildLock()` / `releaseIndexBuildLock()` 与后台维护互斥；`batchEmbedChunk()` 仅在非重建索引（`reindex == null`）时触发后台维护，`doRebuildIndex()` 另校验 `getWriteTableName() === getReadTableName()`，防止重建期间提前操作影子表。 | `src/Services/Ingestion/EmbeddingWriter.ts`、`src/DB/Seed.ts` |

## 2. 回溯结果

1. **数据库迁移策略（`docs/plans/2026-10-31-schema-single-source.md` §1、§5、§6；提交 `a2bbfcf9`、`d96f976e`）**
   - 用户于 10-31 与 11-22 明确决定：正式发版前 `src/DB/Migrations.ts` 保持空数组（`user_version = 0`），不新增迁移步骤；FTS5 虚拟表与触发器不在 Drizzle `Schema.ts` 中表达，由 `Seed.ts` 独立维护。
   - **对本次做法的约束**：未向 `MIGRATIONS` 追加步骤，而是在 `createFts5()` 内按 `sqlite_master` 实际定义按需原子替换旧触发器；对已更新的数据库，后续启动不执行任何 DDL 写操作。
2. **同类 FTS5 触发器先例（`src/DB/QueryHistoryFts.ts`；提交 `cc9c62b9`）**
   - 仓库内 `query_history_fts_update` 已采用 `AFTER UPDATE OF title, question, answer ON queries WHEN old.title IS NOT new.title ...` 写法。本次直接对齐该约定。
3. **LanceDB 启动索引检查优化与 `b1-ingestion` 衔接（提交 `002bc08e`、`2f132100`、`f7043aef`、`d854fdeb`）**
   - 提交 `002bc08e` 确立：`vector` 与 `workId` 索引检查共享一次 `listIndices()` 调用（避免多次列举增量索引段造成约 250 ms 开销）。
   - 提交 `f7043aef`（刚合入的 `b1-ingestion`）在 `Seed.ts` 延迟一致性检查末尾追加 `repairMissingVectors()`，其补齐向量复用 `batchEmbedChunk()`（`reindex == null`）。本次将 `Seed.ts` 与 `EmbeddingWriter.ts` 统一到 `ensureMissingTableIndexes()` 并共享构建锁，保证两者行为一致且不会并发冲突。
   - 架构约束（`CLAUDE.md`）：LanceDB 固定 0.26.2，索引合并重建须用 `createIndex(..., { replace: true })`，不用 `optimize()` 合并增量索引。

## 3. 调研证据

| 结论 | 来源 | 质量 | 反向检索结果 |
|---|---|---|---|
| `retrieval_views` 全仓仅在 `DiscourseRepository.ts`（第 118、120、148 行）存在 `UPDATE` 语句，全部仅修改 `discourse_mask`，不存在修改 `rowid` 或 `content` 之外被索引列的情况。 | `git grep` 检索结果与 `src/Services/Discourse/DiscourseRepository.ts`、`src/DB/Schema.ts` | 高 | 针对 SQLite FTS5 `AFTER UPDATE OF ... WHEN ...` 做了反向检索（pitfalls/problems）：确认两大陷阱为（1）`rowid` 被修改时不触发；（2）`WHEN` 中使用 `!=` / `<>` 遇到 `NULL` 会静默跳过。本表无 `rowid` 更新，且 `content` 为 `NOT NULL` 并使用 NULL 安全的 `IS NOT`，两项陷阱均已规避。 |
| `@lancedb/lancedb` 0.26.2 的 `Index.hnswSq` 与 `createIndex` 支持 `replace: true`（默认即为 `true`），且 `IndexConfig`、`Table` 均从顶层导出。 | `node_modules/@lancedb/lancedb/dist/indices.d.ts`、`table.d.ts`、`native.d.ts` | 高 | 针对 LanceDB `createIndex` + `hnswSq` + 256 行阈值与 `replace: true` 做了反向检索：确认 IVF-HNSW-SQ 训练在样本不足（低于分区聚类需求，仓库既有阈值为 256 行）时会失败，且不应在每次小批写入时无条件 `replace: true`。本次沿用 256 行下限，且仅在索引缺失时首次创建、或未索引比例达到 20% 时后台重建，避免高频全量重建。 |

## 4. 实现决定

1. **已有数据库触发器升级方式（DB-01）**
   - **备选方案 A**：仅修改 `CREATE TRIGGER IF NOT EXISTS` 语句，要求人工对正式库运行一次性 `DROP TRIGGER` 脚本。
   - **备选方案 B**：向 `src/DB/Migrations.ts` 新增版本 1 迁移。
   - **最终选择（方案 C）**：在 `createFts5()` 中查询 `sqlite_master`（经 Zod 校验），仅当现有 `rv_fts_update` 定义不包含 `AFTER UPDATE OF content` 与 `WHEN old.content IS NOT new.content` 时，在事务内原子 `DROP` 并重建触发器。
   - **理由**：方案 A 无法自动覆盖复核报告明确指出的「已有数据库不替换旧触发器」问题；方案 B 违反发版前 `MIGRATIONS` 保持为空的既往决定；方案 C 无需变更 `user_version`，既能零干预治愈现有库，又不影响后续启动开销。
2. **复用索引构建函数与锁协同（ING2-09）**
   - **备选方案 A**：仅在 `EmbeddingWriter.ts` 的 `doRebuildIndex()` 中复制一份建索引代码。
   - **最终选择（方案 B）**：抽取 `ensureMissingTableIndexes(table, tableName, moduleName)` 放到 `EmbeddingWriter.ts` 并由 `Seed.ts` 复用；`Seed.ts` 通过 `acquireIndexBuildLock()` / `releaseIndexBuildLock()` 协调启动建索引与后台维护；`batchEmbedChunk()` 在 `reindex != null` 时不触发 `maybeRebuildIndex()`，`doRebuildIndex()` 亦校验 `getWriteTableName() === getReadTableName()`。
   - **理由**：消除 `Seed.ts` 与 `EmbeddingWriter.ts` 两套建索引逻辑分叉（第一原则 5），防止启动 5 秒定时任务与即时入库同时建索引竞态，并防止重建索引写入 `embeddings_shadow` 时被误触发提前建索引。

## 5. 验证

### 基础检查
- `npx prettier --write src/DB/Seed.ts src/Services/Ingestion/EmbeddingWriter.ts`：通过（unchanged）。
- `yarn typecheck`（后端 `tsc --noEmit`、`node scripts/db-sql.mjs --check`、前端 `tsc -b`）：通过。
- `yarn lint`（`eslint src/ frontend/src/`）：通过。
- `yarn format:check`：仅报主分支基线既有的 `src/Providers/CLAUDE.md`，未新增任何格式问题。

### 隔离环境修复前后对照实测
所有脚本均运行于隔离临时目录 `/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/b5-fts-vector/`，未触碰正式 `data/` 与 `:3000`。

1. **DB-01（`repro-db01.ts`）**：在新库写入 4,000 条 `retrieval_views` 并全量执行 `UPDATE retrieval_views SET discourse_mask = 5`；随后验证 `content` 实际修改时 FTS 同步；最后写入旧版触发器并重新调用 `initializeDatabase()` 验证旧库自动升级。
   - **修复前**：4,000 行 `discourse_mask` 更新耗时 `261.19 ms`，`total_changes()` 增量 `20,544`（约为更新行数的 5.1 倍，含 FTS5 影子表写入）；旧触发器在重新执行 `initializeDatabase()` 后未被替换。
   - **修复后**：4,000 行 `discourse_mask` 更新耗时 `11.89 ms`（提速约 22 倍），`total_changes()` 增量精确为 `4,000`（零 FTS 写入），`retrieval_views_fts_data` 体积增长 `0` 字节；修改 `content` 后旧词命中 `0`、新词命中 `1`；旧触发器在重新执行 `initializeDatabase()` 后自动替换为新定义。
2. **ING2-09（`repro-ing2-09.ts`）**：本地启动模拟 OpenAI 嵌入服务（64 维确定性单位向量），在 `initializeDatabase()` 5 秒启动一致性检查完成于空库之后（模拟新装机运行中的守护进程），先经 `batchEmbedChunk()` 写入 100 条向量（低于 256），再写入 200 条向量（累计 300 条）。
   - **修复前**：100 条后 `indices: []`；300 条后等待 8 秒仍为 `indices: []`（无 `vector_idx`，无 `workId_idx`）。
   - **修复后**：100 条后 `indices: []`；300 条后后台自动创建 `vector_idx`（`IvfHnswSq`）与 `workId_idx`（`BTree`），分别耗时约 43 ms 与 18 ms。

## 6. 提交

- 提交哈希：`11384402`（分支 `fix/b5-fts-vector`）
- 提交标题：`fix(db): scope rv_fts_update trigger to content and build missing LanceDB indexes`

## 7. 未处理与风险

1. **本机正式库的历史 FTS 膨胀回收（不涉及本次自动写入）**：
   - 新代码在下次守护进程启动时会自动替换正式库 `data/app.db` 的 `rv_fts_update` 触发器，阻止后续语篇标注继续放大 FTS 体积；但不会自动压缩历史上已累积的墓碑与旧段（审查报告记录正式库 `retrieval_views_fts_data` 约 206 MB，压缩后约 78 MB）。
   - 若主会话或用户希望回收磁盘空间，可在停止 `:3000` 守护进程并备份 `data/app.db` 后，对正式库一次性执行：
     `INSERT INTO retrieval_views_fts(retrieval_views_fts) VALUES('optimize');`
2. **范围外相关条目（未顺手改动）**：
   - **ING2-10**：`doRebuildIndex()` 与 `ReindexPipeline.ts` Phase 6 的 `createIndex(replace: true)` 仍未持有 `lanceWriteLock`，且 Phase 6 忽略了 `acquireIndexBuildLock()` 返回值；属于独立评审条目，未纳入本次修改。
   - **DB-03**：`retrieval_views` 上的低选择性索引 `idx_rv_type` 与启动 `PRAGMA optimize` 属于另一独立条目，未在本次改动。
   - **DiscourseRepository.ts `saveLabels` 写入模式**：审查报告提及可顺手按掩码值分组更新，但触发器修复后对 FTS 已无写入代价，按最小改动原则保持未动。
