# 重索引机制设计文档

> 日期：2026-04-22
> 状态：设计完成，待实施
> 前置依赖：现有 reindex 检测基础设施（`reindexRequired` flag、503 拦截、`embedded_with_model/dimensions`）

## 1. 问题定义

当用户切换 Embedding 模型（如 Qwen3-VL-Embedding-2B → Qwen3-Embedding-4B）后，已有的 LanceDB 向量与新模型不兼容——维度不同会导致 ANN 查询报错，维度相同但模型不同则语义空间错位。需要用新模型重新 embed 所有已有文本（文本已缓存在 `retrieval_views.content`，不需要重新 OCR）。

**成功标准：**
- 原子性：切换瞬间无新旧向量混合
- 可恢复：中途失败可从断点继续
- 不完全阻塞：重索引期间仍可查询（FTS 降级）
- 透明：CLI 和前端都能看到实时进度

## 2. 调研发现

### 2.1 LanceDB Table API 能力

LanceDB TS SDK v0.26.2 的表管理能力直接决定了实现方案的选择。

**可用 API：**
- `createEmptyTable(name, schema)` — 支持 Apache Arrow schema 显式指定向量维度
- `dropTable(name)` — 删除表
- `tableNames()` — 列出所有表名
- 多维度表共存 — 同一 DB 可同时存在 1024-dim 和 2560-dim 的表

**不可用：**
- `renameTable` — TS SDK 未暴露（Python/Rust/C# 有）
- 跨表事务 / 原子交换 — 不支持
- 表别名（alias）— 不支持

**磁盘结构：** 每张表是一个 `{name}.lance/` 目录，内部路径相对存储。文件系统 rename 理论可行但有风险（Windows 非空目录 rename 行为、需断开连接）。

来源：[LanceDB JS SDK Connection 类文档](https://lancedb.github.io/lancedb/js/classes/Connection/)、本地 `node_modules/@lancedb/lancedb/dist/connection.d.ts` 类型定义验证

### 2.2 写入路由模式

**Node.js 单线程安全性：** module-level 变量 + `const tableName = activeTable`（await 之前捕获）无竞态风险。这是 Node.js 中 pt-online-schema-change "trigger" 的等价实现。

**Write-to-new-only > dual-write：**
- 旧表只读（服务降级查询），新写入只进 shadow 表
- 避免 dual-write 的部分失败风险（一表成功另一表失败需要 reconciliation）
- backfill 从 SQLite `retrieval_views` 枚举（source of truth），新入库的论文自然被扫到

**边界情况处理：** 重索引启动前先 drain embed queue（等 in-flight batch 写完），再切换路由。消除"旧模型 embed 写入旧表，切换后丢失"的竞态。

来源：[Node.js Race Conditions](https://nodejsdesignpatterns.com/blog/node-js-race-conditions/)、[pt-osc vs gh-ost](https://www.bytebase.com/blog/gh-ost-vs-pt-online-schema-change/)

### 2.3 同类系统的重索引实现

**行业共识：create-new-then-swap（蓝绿切换）。** 无一例外。

| 系统 | 内建重索引 | 原子切换 | 重索引期间查询 | 断点恢复 |
|------|-----------|---------|--------------|---------|
| Weaviate | alias + 官方教程 | ✓ (v1.32+) | alias 无中断 | 无 |
| Milvus | alias (MEP-10) | ✓ (alter_alias) | alias 无中断 | 无 |
| Qdrant | migrate() helper | 手动 | 旧集合可用 | 无 |
| Chroma | 无 | 无 | 旧集合可用 | 无 |
| LlamaIndex | 无 | N/A | N/A | 无 |
| pgvector | 手动 parallel-column | 列 rename | 无中断 | tqdm |

**没有任何系统提供内建的断点恢复机制——都视为用户责任。** CiteMine 的 checkpoint 设计优于行业现状。

**CiteMine 的检测机制（`reindexRequired` + `embedded_with_model/dimensions` + 503 拦截 + 多入口警告）已经比大多数系统更完善。** 只有 OpenViking 有类似的自动检测（`embedding_meta.json`），但没有 A→B→A 的正确处理。

来源：[Weaviate Vectorizer Migration](https://docs.weaviate.io/weaviate/tutorials/vectorizer-migration)、[Milvus Alias](https://milvus.io/docs/manage-aliases.md)、[Chroma Cookbook FAQ](https://cookbook.chromadb.dev/faq/)、[DEV: Zero-Downtime Embedding Migration (pgvector)](https://dev.to/humzakt/zero-downtime-embedding-migration-switching-from-text-embedding-004-to-text-embedding-3-large-in-1292)

## 3. 设计讨论过程

### 3.1 表切换机制

**选项：**
- A. 文件系统 rename：关闭 LanceDB 连接 → `fs.renameSync` → 重连。表名始终 `embeddings`，代码改动小，但需要断连（短暂不可用）且 Windows 非空目录 rename 行为需验证。
- B. 交替表名：`embeddings` ↔ `embeddings_shadow`，活动表名存 SQLite settings。零停机，最安全。所有读写处统一走 router（8 处改动）。
- C. cloneTable + drop：用 LanceDB 原生 API shallow clone。两步非原子，clone 可靠性待验证。

**结论：方案 B（交替表名）。** 理由：(1) 零停机，不需要断开 LanceDB 连接；(2) 最安全，旧表在切换完成前完全不动；(3) 8 处改动无论哪个方案都要做（方案 A 也需要在 rename 期间暂停读写）；(4) 避免依赖 Windows `fs.rename` 非空目录的行为。

### 3.2 重索引期间的查询策略

**选项：**
- A. 旧表继续查 + 警告（维度相同时可行，维度不同时 crash）
- B. FTS-only 降级 + 警告（一律可用）
- C. 继续 503 拒绝

**结论：方案 B（FTS-only 降级），一律适用，不分维度相同/不同。** 用户观点："质量 > 可用性"——与其给可能不准确的旧模型结果，不如用诚实的 FTS-only。实现也更简单，不需要分支判断维度是否匹配。

### 3.3 进度持久化与断点恢复

在 SQLite `settings` 表加 `reindex_checkpoint` TEXT 列（JSON），记录 shadow 表名、`lastProcessedRowId`、总数、已处理数、失败 IDs、启动时间。

恢复逻辑：启动时检查 checkpoint → 有 checkpoint + shadow 表存在 → 提示恢复 → 用 `WHERE rowid > lastProcessedRowId` 继续。

**结论：采用此方案。** 行业内无系统提供内建断点恢复，这是 CiteMine 的差异化。

### 3.4 作用域与命令设计

Embedding 模型是全局配置，不是 per-library 的。`--library <id>` 选项增加复杂度（shadow 表里部分新向量部分旧向量），没有真实需求。

**结论：全局重索引，不提供 per-library 选项。** CLI `reindex` / `--status` / `--cancel`；API 复用 TaskRegistry SSE 模式。

## 4. 设计方案

### 4.1 整体架构

```
                          ┌─────────────────┐
                          │  EmbeddingTable  │
                          │     Router       │
                          │  (module-level)  │
                          └──┬──────────┬───┘
                   getWrite  │          │  getRead
                     Table   │          │  Table
                ┌────────────┘          └────────────┐
                ▼                                    ▼
        ┌───────────────┐                   ┌───────────────┐
        │ EmbeddingWriter│                  │ LocalRetrieval │
        │ (ingestion)    │                  │ (query ANN)    │
        └───────────────┘                   └───────────────┘
                │                                    │
        ┌───────┴────────────────────────────────────┴───────┐
        │                    LanceDB                          │
        │  ┌──────────────┐    ┌───────────────────┐         │
        │  │  embeddings   │    │ embeddings_shadow  │        │
        │  │  (active)     │    │ (backfilling...)   │        │
        │  └──────────────┘    └───────────────────┘         │
        └────────────────────────────────────────────────────┘
```

### 4.2 EmbeddingTableRouter 模块

新文件 `src/Lib/EmbeddingTableRouter.ts`：

```typescript
// 活动表名（从 SQLite settings 启动时加载）
let _writeTable: string = "embeddings";
let _readTable: string = "embeddings";

export function getWriteTableName(): string { return _writeTable; }
export function getReadTableName(): string { return _readTable; }

// 重索引启动时调用
export function switchWriteToShadow(shadowName: string): void {
  _writeTable = shadowName;
}

// 重索引完成时调用
export function completeSwap(shadowName: string): void {
  _readTable = shadowName;
  _writeTable = shadowName;
}

// 回滚时调用
export function rollbackToActive(activeName: string): void {
  _writeTable = activeName;
  _readTable = activeName;
}

// 启动时从 settings 加载
export function initFromSettings(activeTableName: string): void {
  _writeTable = activeTableName;
  _readTable = activeTableName;
}
```

### 4.3 需要修改的现有文件（8 处 "embeddings" 硬编码）

| 文件 | 当前 | 改为 |
|------|------|------|
| `Services/Ingestion/EmbeddingWriter.ts` | `"embeddings"` (写入) | `getWriteTableName()` |
| `Services/Query/LocalRetrieval.ts` | `"embeddings"` (ANN 查询) | `getReadTableName()` |
| `Services/Library/Management.ts` | `"embeddings"` (删除 library) | `getReadTableName()` |
| `Services/Library/Operations.ts` | `"embeddings"` (删除 paper) | `getReadTableName()` |
| `Services/Library/PaperRepository.ts` | `"embeddings"` (查询) | `getReadTableName()` |
| `DB/Seed.ts` | `"embeddings"` (orphan cleanup) | `getReadTableName()` |
| 其余调用点 | grep 确认 | 统一路由 |

### 4.4 重索引管线（5 阶段）

```
Phase 1: PREPARE
  ├─ Drain embed queue（等 in-flight 写完）
  ├─ 确定 shadow 表名（当前活动表是 "embeddings" → shadow 是 "embeddings_shadow"，反之亦然）
  ├─ 用 createEmptyTable + Arrow schema 创建 shadow 表（新维度）
  ├─ 快照 retrieval_views 总行数
  └─ 写入初始 checkpoint 到 settings

Phase 2: SWITCH WRITES
  ├─ switchWriteToShadow(shadowName)
  ├─ invalidateProviders()（让 EmbeddingWriter 用新模型）
  └─ 此后新入库论文用新模型 embed → 写入 shadow 表

Phase 3: BACKFILL
  ├─ SELECT id, content, objectId, workId, libraryId, viewType, objectType, pageNum, caption, sourceMode
  │   FROM retrieval_views WHERE rowid > lastProcessedRowId ORDER BY rowid LIMIT batchSize
  ├─ 批量 embed（复用 EmbeddingWriter.batchEmbedChunk 的 embed 逻辑）
  ├─ 写入 shadow 表
  ├─ 更新 checkpoint（lastProcessedRowId, processedCount）
  ├─ 单条失败 → 记录 failedIds，不 abort 全局
  ├─ 支持 AbortSignal 取消
  └─ SSE 推送进度（已处理/总数、速度、预估剩余时间）

Phase 4: RECONCILIATION
  ├─ 查 shadow 表所有 distinct workId
  ├─ 对比 SQLite works WHERE embeddingStatus = 'ready'
  ├─ 缺失的 workId → 补 embed（Phase 2 期间入库但 backfill 游标已过的论文）
  └─ 重试 failedIds（最多一轮）

Phase 5: CUTOVER
  ├─ completeSwap(shadowName)（读也切到 shadow）
  ├─ 更新 settings：activeEmbeddingTable = shadowName
  ├─ clearReindexFlag(newModel, newDimensions)
  ├─ dropTable(旧表)
  ├─ 清除 checkpoint
  └─ SSE 推送 "done"
```

**回滚（任意阶段）：**
- `rollbackToActive(旧表名)`
- `dropTable(shadow 表)`（如果存在）
- 清除 checkpoint
- `reindexRequired` 保持为 1

### 4.5 QueryExecutor 适配

重索引期间的查询降级逻辑：

```typescript
// 当前：reindexRequired → throw 503
// 改为：
if (isReindexRequired()) {
  // FTS-only 降级：跳过 ANN 路径，仅关键词检索
  // SSE 推送警告："重索引进行中，当前仅关键词检索，结果可能不完整"
  return executeFtsOnlyQuery(query, settings, ctx);
}
```

### 4.6 数据库变更

`settings` 表新增列：

| 列 | 类型 | 用途 |
|---|------|------|
| `active_embedding_table` | TEXT DEFAULT 'embeddings' | 当前活动的 LanceDB 表名 |
| `reindex_checkpoint` | TEXT | JSON checkpoint（重索引进行中才有值） |

### 4.7 CLI 命令

```bash
citemine reindex              # 启动重索引（后台任务 + SSE 进度输出）
citemine reindex --status     # 查看进度
citemine reindex --cancel     # 取消
```

启动时自动检测 checkpoint：
- 有 checkpoint + shadow 表存在 → "发现未完成的重索引（已处理 12345/18000），是否从断点恢复？[Y/n]"
- 有 checkpoint + shadow 表不存在 → 清理脏状态，提示重新开始

### 4.8 API 端点

```
POST /api/reindex           → 启动重索引任务，返回 SSE 进度流
GET  /api/reindex/stream    → 重连到运行中的任务（复用 TaskRegistry attachObserver）
POST /api/reindex/cancel    → 取消（复用 TaskRegistry cancelTask）
```

复用 `TaskRegistry.startBackgroundTask()` + `createObserverSseResponse()`，和查询/上传/Zotero 的后台任务模式完全一致。

### 4.9 SSE 事件

```typescript
// 进度
{ event: "progress", data: { phase: "backfill", processed: 5000, total: 18000, speed: "120 chunks/s", eta: "1m 48s" } }

// 阶段切换
{ event: "phase", data: { phase: "reconciliation", message: "检查遗漏..." } }

// 警告（失败的 chunk）
{ event: "warning", data: { viewId: "view-abc", error: "embed API timeout" } }

// 完成
{ event: "done", data: { processed: 18000, failed: 3, duration: "3m 22s", newTable: "embeddings_shadow" } }
```

## 5. 实施路线图

### Stage 1：EmbeddingTableRouter + 8 处表名统一（~80 行改动）

- 新建 `src/Lib/EmbeddingTableRouter.ts`
- 替换 8 处硬编码 `"embeddings"` → `getWriteTableName()` / `getReadTableName()`
- DB 迁移：`settings` 表加 `active_embedding_table` + `reindex_checkpoint` 列
- 启动时从 settings 加载活动表名
- 验证：现有功能不受影响（ingestion、query、delete 全路径）

### Stage 2：ReindexPipeline 核心逻辑（~200 行）

- 新建 `src/Services/Ingestion/ReindexPipeline.ts`
- 实现 Phase 1-5（PREPARE → SWITCH → BACKFILL → RECONCILIATION → CUTOVER）
- 复用 `EmbeddingWriter` 的 embed 逻辑（提取共享函数）
- checkpoint 持久化 + 断点恢复
- AbortSignal 穿透

### Stage 3：QueryExecutor FTS-only 降级（~30 行改动）

- `QueryExecutor.ts`：`isReindexRequired()` → FTS-only 路径 + 警告
- 提取/复用现有 FTS 查询逻辑

### Stage 4：CLI + API 端点（~100 行）

- `CLI.ts`：`reindex` / `--status` / `--cancel` 子命令
- `Routes/Reindex.ts`：POST `/api/reindex`、GET `/stream`、POST `/cancel`
- 复用 TaskRegistry 后台任务模式

### Stage 5：E2E 验证

- 测试库（~200 篇）完整重索引
- 中途取消 + 恢复
- 重索引期间上传新论文 → 验证 reconciliation
- 重索引期间查询 → 验证 FTS-only 降级
- 重索引完成后查询 → 验证新向量生效

## 6. 开放问题

### 已关闭

1. ~~**LanceDB `createEmptyTable` 的 Arrow schema 构造**~~：已确认 10 字段 Arrow schema（id/vector/objectId/workId/libraryId/viewType/objectType/pageNum/caption/sourceMode），vector 用 `FixedSizeList(newDimensions, Float32)`，pageNum/caption nullable。与现有 `mergeInsert` 写入的 record shape 一致。
2. ~~**Backfill 并发度**~~：复用现有 `EMBED_BATCH_SIZE = 64`（API 子批次）+ embedding provider 的 `concurrency` 配置。backfill SQL 批次用 500 行/批，内部自动按 64 分子批调 API。实现细节，不需要设计决策。
3. ~~**`embeddingStatus` 回填**~~：不需要重置。reindex 场景下所有 works 已经是 `ready`，backfill 只是重新 embed 写入 shadow 表，不改变 works 状态。reconciliation 阶段发现缺失的 works 补 embed 即可，不动 status。

### 待定

4. **前端 reindex 触发**：Settings 页面保存 embedding 配置时 API 返回 `{ reindexRequired: true }`，前端如何呈现（弹窗直接触发 vs 显示警告让用户手动执行）待前端设计时决定。CLI 已有 `settings show` 黄色警告 + `reindex` 命令作为参考。

## 7. 信息来源

**LanceDB API：**
- [LanceDB JS SDK Connection 文档](https://lancedb.github.io/lancedb/js/classes/Connection/) — 确认无 `renameTable`
- [LanceDB Create Tables](https://docs.lancedb.com/tables/create) — `createEmptyTable` + Arrow schema
- [Lance Table Format Layout](https://lance.org/format/table/layout/) — 磁盘结构，相对路径

**写入路由：**
- [Node.js Race Conditions](https://nodejsdesignpatterns.com/blog/node-js-race-conditions/) — module-level 变量安全性
- [pt-osc vs gh-ost (Bytebase)](https://www.bytebase.com/blog/gh-ost-vs-pt-online-schema-change/) — shadow table pattern 对比
- [Shadow Table Strategy](https://coffeebytes.dev/en/databases/zero-downtime-migrations-shadow-table-strategy-explained/) — 蓝绿切换通用模式

**同类系统：**
- [Weaviate Vectorizer Migration Tutorial](https://docs.weaviate.io/weaviate/tutorials/vectorizer-migration) — alias 机制（行业最佳）
- [Milvus Alias (MEP-10)](https://milvus.io/docs/manage-aliases.md) — 专为周期性全量替换设计
- [Chroma Cookbook FAQ](https://cookbook.chromadb.dev/faq/) — 无内建支持，手动重建
- [Qdrant Data Migration](https://qdrant.tech/documentation/database-tutorials/migration/) — migrate() helper
- [DEV: Zero-Downtime Embedding Migration (pgvector)](https://dev.to/humzakt/zero-downtime-embedding-migration-switching-from-text-embedding-004-to-text-embedding-3-large-in-1292) — golden queries 验证

**学术论文：**
- [Drift-Adapter (EMNLP 2025)](https://www.arxiv.org/pdf/2509.23471) — 轻量级对齐替代全量 re-embed（未来大规模场景参考）
- [Integrating Vector Databases across Embedding Models (ACM SIGMOD)](https://dl.acm.org/doi/10.1145/3769803)

**代码库：**
- `src/Services/Settings.ts:30-102` — reindex flag 检测 + `embedded_with_model/dimensions`
- `src/Services/Query/QueryExecutor.ts:65-71` — 503 拦截
- `src/Services/Ingestion/EmbeddingWriter.ts:154-185` — LanceDB 写入（mergeInsert upsert）
- `src/Services/Query/LocalRetrieval.ts:326-367` — ANN 查询
- `src/Lib/TaskRegistry.ts:41-98` — 后台任务管理
- `src/Lib/PipelineConstants.ts:7` — `EMBED_FLUSH_SIZE = 64`
