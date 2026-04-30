# Library = Tag 数据模型重设计

> 日期：2026-04-30
> 状态：设计完成，待实施
> 前置依赖：无
> 关联：`2026-04-30-cross-library-dedup-gap.md`（跨库重复问题）、`2026-03-16-content-addressed-storage.md`（§9 原始去重方案）

## 1. 问题定义

当前 library 模型是**物理隔离**的：每个 library 独立存储 works、chunks（evidence_objects + retrieval_views）和 LanceDB 向量。同一篇论文在 N 个 library 中存在 N 份完整拷贝。

实际使用中，`search_library` 搜全库（`allLibraryIds`），library 的隔离性已经不存在。library 实际上是"论文的分组标签"，但数据模型仍按"物理隔离容器"设计——导致 38% 存储重复（详见 `2026-04-30-cross-library-dedup-gap.md`）。

**需要将 library 从"物理隔离容器"改为"标签/集合"——论文全局唯一，library 是论文的多对多标签。**

## 2. 调研发现

### 2.1 文献管理工具：Zotero / Mendeley

**来源**：Zotero 源码 `zotero/zotero` 仓库 `resource/schema/userdata.sql`

Zotero 和 Mendeley 都用 **junction table 多对多模型**：

```sql
-- Zotero 实际 schema（从源码验证）
CREATE TABLE collectionItems (
    collectionID INT NOT NULL,
    itemID INT NOT NULL,
    orderIndex INT NOT NULL DEFAULT 0,
    PRIMARY KEY (collectionID, itemID),
    FOREIGN KEY (collectionID) REFERENCES collections(collectionID) ON DELETE CASCADE,
    FOREIGN KEY (itemID) REFERENCES items(itemID) ON DELETE CASCADE
);
```

核心模型：
- `items` 表 — 论文全局唯一，一行一篇，属于一个 `library`（ground truth）
- `collections` — library 内的组织视图，可嵌套（`parentCollectionID`）
- `collectionItems` — junction table，多对多：一篇论文可以在多个 collection
- **删除 collection → CASCADE 删 junction 行，items 不受影响**
- **删除 item → CASCADE 删所有 collection 关联**

Mendeley 结构相同：`Documents` + `Folders` + `DocumentFolders`（junction）。

**设计含义**：CiteMine 的 library 对应 Zotero 的 collection（标签/分组），不对应 Zotero 的 library（ground truth 存储层）。

### 2.2 向量数据库：Qdrant / Weaviate / Chroma

**来源**：Qdrant 官方 multitenancy guide、Weaviate multi-tenancy docs、Chroma collection docs

**行业共识：单 collection + payload filtering，不是 per-collection 隔离。**

| 系统 | 推荐模式 | 跨 collection 查询 |
|------|---------|-------------------|
| **Qdrant** | 单 collection + `group_id` payload filter。多 collection 是"resource overhead"，仅限少量用户+强隔离需求 | ❌ 不支持原生跨 collection 查询 |
| **Weaviate** | per-shard tenant 隔离（轻量分片） | ❌ 不支持跨 tenant |
| **Chroma** | 完全隔离的 collection | ❌ 不支持跨 collection |

**没有任何向量数据库原生支持"一份向量属于多个 collection"**——这是应用层的责任。

**标准做法**：
1. 关系数据库：全局 `documents` + `chunks` 表 + `collection_membership` junction table
2. 向量存储：单 collection，payload 里存 `collection_ids: [...]` 数组
3. 查询时：`WHERE collection_id IN (...)`（payload filter）

**对 CiteMine 的映射**：我们的 LanceDB 已经是单表 `embeddings`，已经用 `libraryId` 做 payload 过滤——架构上已在做 Qdrant 推荐的模式。问题只在 SQLite 层面 works/chunks 按 library 复制了多份，以及 LanceDB 里同一论文向量也存了多份。

### 2.3 与 §9 原始决策的对比

§9（`2026-03-16-content-addressed-storage.md`）否决"引用式存储"（共享 chunks）的理由：

| 当时的论点 | 现在的情况 |
|-----------|----------|
| "删库需要引用计数 + GC" | tag 模型不需要引用计数——删 library = 删 junction 行。孤儿 works 启动时批量清理 |
| "~500 行 + schema migration" | junction table 模式比引用计数简单得多 |
| "存储开销可接受（桌面应用）" | 38% 重复暴露了实际代价：50K+ 多余向量 |
| "chunk/embedding 只要 ~3s" | 11 次 DR × 每次 ~3s/篇 × 数十篇 = 分钟级浪费 |
| "前提：只搜 DR library" | 实际从第一天起就搜全库，per-library chunks 毫无意义 |

**结论**：§9 的推理链在当时是合理的，但前提（只搜 DR library）从未成立。tag 模型同时解决了存储重复和删库复杂度。

## 3. 设计方案

### 3.1 数据模型变更

```
当前模型（物理隔离）：
  libraries (id, display_name, ...)
  works (id, library_id, ...)           ← 一对一，同一论文 N 个 library = N 行
  evidence_objects (work_id, ...)       ← 跟着 work 复制 N 份
  retrieval_views (work_id, ...)        ← 跟着 work 复制 N 份
  LanceDB: embeddings (workId, libraryId, ...) ← N 份向量

Tag 模型（论文全局唯一）：
  libraries (id, display_name, ...)     ← 不变
  works (id, ...)                       ← 全局唯一，去掉 library_id
  library_works (library_id, work_id)   ← 新增 junction table，多对多
  evidence_objects (work_id, ...)       ← 只有一份
  retrieval_views (work_id, ...)        ← 只有一份
  LanceDB: embeddings (workId, ...)     ← 去掉 libraryId，一份向量
```

### 3.2 Schema 变更

```sql
-- 新增 junction table
CREATE TABLE library_works (
    library_id TEXT NOT NULL,
    work_id TEXT NOT NULL,
    added_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (library_id, work_id),
    FOREIGN KEY (library_id) REFERENCES libraries(id) ON DELETE CASCADE,
    FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE
);
CREATE INDEX idx_library_works_work ON library_works(work_id);

-- works 表：去掉 library_id 列
-- unique 索引变更：
--   idx_works_doi_library (doi, library_id)     → unique(doi)    — NULL DOI 不受影响（SQLite UNIQUE 允许多个 NULL）
--   idx_works_hash_library (contentHash, library_id) → unique(contentHash) — 全局唯一
--   idx_works_library (library_id)              → 删除（不再需要）
--   idx_works_zotero_key (library_id, zoteroItemKey) → 改为 (zoteroItemKey)
--   idx_works_title_fp (titleFingerprint, library_id) → 改为 (titleFingerprint)  — 保持非 unique（模糊匹配用）
--   idx_works_embed_status (library_id, embeddingStatus) → 改为 (embeddingStatus)

-- queries.library_id 保留不变 — 查询属于一个 library 是真正的一对一关系
```

### 3.2.1 去重策略（tag 模型下三层全局去重）

works 全局唯一后，去重从 per-library 变为全局。三层链式去重机制本身不变，只把 library 过滤去掉：

```
搜索阶段：SearchDispatch 按 DOI 合并多 provider 结果 → 一篇论文一个 candidate（不变）
入库前：  findExistingWork 按 DOI / titleFP 全局查 → 已存在则加标签、不建新 work
入库时：  ingestPaperCore / ingestFromFullText 按 contentHash 全局查 → 同内容则跳过
```

注意：PDF 路径和 FT 路径的 contentHash 算法不同（文件 hash vs 文本 hash），同一论文走两条路径入库时 contentHash 不同——靠 DOI 在 `findExistingWork` 阶段拦住。

### 3.3 Migration 策略

**开发阶段决策：直接删库重建。** 当前无用户数据、无保留价值，不需要写 migration 脚本。

- 修改 `Schema.ts`：works 表去掉 `library_id`，新增 `library_works` 表
- 修改 `Seed.ts`：适配新 schema
- 删除 `data/app.db` + `data/lancedb/`，启动时自动重建
- 省去 ~130 行 migration + 去重脚本

**未来正式发布后**：如果需要 migration，策略是 (1) 从 `works.library_id` 生成 junction 行 (2) 同 DOI 多 works 合并为一个（保留最早入库、embedding_status=ready 的）(3) `ALTER TABLE works DROP COLUMN library_id`（SQLite 3.51.2 支持）。

### 3.5 查询层变更

```typescript
// 当前：search_library 用 libraryId 过滤
WHERE works.library_id IN ('default', 'dr-xxx')

// 改为：通过 junction table JOIN
WHERE works.id IN (
  SELECT work_id FROM library_works 
  WHERE library_id IN ('default', 'dr-xxx')
)

// 或者搜全库时：不加 library 过滤（所有 works 都可搜）
```

LanceDB 侧（当前代码 `LocalRetrieval.ts:376-380`）：
```typescript
// 当前：annSearchWithVectors 用 libraryId payload filter
const filter = libraryIds.length === 1
  ? `libraryId = '${libraryIds[0]}'`
  : `libraryId IN (${libraryIds.map(id => `'${id}'`).join(",")})`;

// Tag 模型 — 两种策略：
// A. 搜全库（不过滤）：去掉 .where(filter)，所有向量都可搜
// B. 按 library 过滤：SQLite 侧先查 workIds = SELECT work_id FROM library_works WHERE library_id IN (...)
//    然后 LanceDB 用 .where(`workId IN (${workIds})`)
// 快搜用策略 B（只搜当前 library，QueryExecutor 传单个 libraryId）
// DR 用策略 A（搜全库，Orchestrator 传 allLibraryIds）
// 两者行为与当前一致，只是过滤维度从 libraryId 改为 workId IN (...)
```

EmbeddingWriter（`EmbeddingWriter.ts:98-99`）：当前每条 embedding record 含 `libraryId` 字段（`embeddingRecordSchema`，`Retrieval.ts:188`）。Tag 模型下该字段移除，LanceDB 写入时不再需要 `libraryId`。per-library write lock（`getLanceWriteLock(libraryId)`）也可简化为全局单锁。

### 3.6 工具语义变更

| 工具 | 当前 | Tag 模型 |
|------|------|---------|
| `ingest_papers` | 入库到 DR library（创建新 work + chunks + vectors） | 全局入库（DOI/contentHash 已存在则跳过 chunks/vectors，只加 library 标签） |
| `add_to_library` | `copyPaperToLibrary`（物理复制 work + chunks + vectors） | `INSERT INTO library_works`（加标签，零数据复制） |
| `remove_paper` | 从 DR library 删除 work + chunks + vectors | `DELETE FROM library_works WHERE ...`（移除标签，数据不动） |
| `get_corpus_overview` | 统计 DR library 的 works 数 | 统计打了 DR library 标签的 works 数（JOIN library_works） |
| `search_library` | `WHERE libraryId IN (...)` | `WHERE workId IN (SELECT work_id FROM library_works WHERE ...)` 或不过滤 |

### 3.6.1 ResearchAgent / Evaluator 是否搜全库

**现状**：Orchestrator 只把 `allLibraryIds` 传给 Coordinator 和 Writer，ResearchAgent 和 Evaluator 的 `ctx.allLibraryIds` 为 `undefined`，fallback 到 `[ctx.libraryId]`（只搜 DR library）。

**设计意图**：Coordinator 先搜全库种子 → `add_to_library` 复制到 DR library → ResearchAgent 搜 DR library 就能看到种子。

**tag 模型下**：`add_to_library` 变成加标签（零成本），Coordinator 种子后 ResearchAgent 搜 DR library 标签的论文就包含了种子。机制仍然成立。

**但更好的做法**：tag 模型下让所有角色都搜全库。理由：(1) Coordinator 种子不完美，可能漏掉 ResearchAgent 的精确子问题能找到的论文；(2) Writer 已经搜全库且效果好（reranker 过滤噪声）；(3) 搜全库性能问题已修复（单次 `WHERE IN` 查询）。**建议统一传 `allLibraryIds`。**

### 3.7 Zotero 集成

`Zotero.ts` 有 4 处 `eq(works.libraryId, ...)` 查询需要改为 JOIN `library_works`：
- L118: 按 library + workIds 导出 → JOIN library_works
- L123: 按 library 导出所有无 zoteroItemKey 的 works → JOIN library_works
- L353: `getExistingZoteroKeys` 按 library 查 → JOIN library_works
- L374: `updateWorkMetadata` 按 library + zoteroItemKey 查 → JOIN library_works

### 3.8 ReindexPipeline

`ReindexPipeline.ts:83` 当前读 `w.library_id AS libraryId` 写入 LanceDB record。tag 模型下两种策略：
- **去掉 LanceDB 的 `libraryId` 字段**：ReindexPipeline 不再读 `library_id`，ANN 搜索改用 `workId IN (...)` 过滤。需要修改 `embeddingRecordSchema`（`Retrieval.ts:188`）和 Arrow schema（`ReindexPipeline.ts:66`）。
- **保留但 denormalize**：不可行——一个 work 可能属于多个 library，无法存单个 `libraryId`。

**结论：必须去掉 LanceDB 的 `libraryId` 字段。** ANN 过滤改为：
- 快搜：SQLite 先查 `SELECT work_id FROM library_works WHERE library_id = ?` → LanceDB `WHERE workId IN (...)`
- DR 搜全库：LanceDB 不加过滤

### 3.9 孤儿清理

删除 library 后，某些 works 可能不再属于任何 library。启动时批量清理：

```sql
-- 找到不属于任何 library 的 works
DELETE FROM works WHERE id NOT IN (SELECT work_id FROM library_works);
-- evidence_objects / retrieval_views 跟着 ON DELETE CASCADE 自动清理
```

LanceDB 侧：

```typescript
// 启动时：删除 SQLite 中不存在的 workId 对应的向量
const validWorkIds = db.select({ id: works.id }).from(works).all().map(w => w.id);
// LanceDB: DELETE WHERE workId NOT IN validWorkIds
```

简单、确定性高、启动时跑一次即可。不需要引用计数，不需要实时 GC。

### 3.8 对前端的影响

**正面影响**：
- 论文来源标签：`SELECT library_id FROM library_works WHERE work_id = ?` → "来自：主库 / DR: CRISPR (2026-04-15) / ..."
- 一篇论文出现在多个研究中自然可见
- 删除 DR 查询不会丢失论文数据

**需要前端配合的**：
- library 列表页显示"包含 N 篇论文"需要 JOIN 查询
- 论文详情页显示"属于 N 个库"

## 4. 实施路线图

**开发阶段简化：删库重建，无 migration。**

| 阶段 | 范围 | 改动量 | 风险 |
|------|------|--------|------|
| 1 | Schema + Seed: works 去 `library_id` + 6 个索引重建，新增 `library_works` junction table | ~40 行 | 低 |
| 2 | Ingestion: `findExistingWork` / `ingestPaperCore` / `ingestFromFullText` 去 library 过滤 + 入库后 INSERT junction | ~40 行 | 低 |
| 3 | 查询层: `PaperRepository`（8 处）/ `LocalRetrieval` FTS（2 处）改用 JOIN library_works | ~60 行 | 中 |
| 4 | LanceDB: `embeddingRecordSchema` + `pendingEmbeddingSchema` 去 `libraryId`，`EmbeddingWriter` 简化锁，`ReindexPipeline` Arrow schema 更新 | ~30 行 | 中 |
| 5 | 工具层: `add_to_library` → INSERT junction / `remove_paper` → DELETE junction / `copyPaperToLibrary` 重写或删除 | ~40 行 | 低 |
| 6 | Zotero: 4 处 `eq(works.libraryId, ...)` 改 JOIN | ~15 行 | 低 |
| 7 | Library Management: `deleteLibrary` 改为删 junction 行 + LanceDB 按 workId 清理 | ~20 行 | 低 |
| 8 | 孤儿清理: 启动时批量清理不属于任何 library 的 works + LanceDB 向量 | ~15 行 | 低 |
| 9 | 删库重建 + E2E 验证: 删 `data/app.db` + `data/lancedb/`，验证入库 + 检索 + DR | 0 行 | 低 |

**总估算：~260 行改动。删库重建，不需要 migration 脚本。**

### 完整受影响文件清单

**必须修改（SQL/LanceDB 逻辑变更）**：

| 文件 | 改动点数 | 说明 |
|------|---------|------|
| `src/DB/Schema.ts` | 8 | works 去 library_id + 6 索引 + 新增 libraryWorks 表 |
| `src/DB/Seed.ts` | 8 | 同上 raw SQL |
| `src/Services/Library/PaperRepository.ts` | 8 | 所有 `eq(works.libraryId, ...)` → JOIN library_works |
| `src/Services/Ingestion/IngestionRepository.ts` | 2 | `findExistingWork` 去 libraryId 参数 |
| `src/Services/Ingestion/Ingestion.ts` | 3 | contentHash dedup 去 libraryId + INSERT junction |
| `src/Services/Query/LocalRetrieval.ts` | 3 | FTS `w.library_id IN` → JOIN + ANN 去 libraryId filter |
| `src/Services/Ingestion/EmbeddingWriter.ts` | 3 | 去 libraryId 字段 + 简化 per-library lock |
| `src/Services/Ingestion/ReindexPipeline.ts` | 2 | Arrow schema 去 libraryId + SQL 去 w.library_id |
| `src/Services/Library/Operations.ts` | 1 | `copyPaperToLibrary` 重写为 INSERT junction |
| `src/Services/Library/Management.ts` | 2 | `deleteLibrary` 改逻辑 + LanceDB 清理 |
| `src/Services/Query/DeepResearch/Tools.ts` | 2 | `add_to_library` + `remove_paper` 语义变更 |
| `src/Services/Zotero.ts` | 4 | 4 处 libraryId 查询改 JOIN |
| `src/Types/Retrieval.ts` | 2 | `embeddingRecordSchema` + `pendingEmbeddingSchema` 去 libraryId |

**不需要修改（传递 libraryId 参数但不涉及 SQL）**：
`AcquisitionPipeline.ts`, `IngestionPipeline.ts`, `OnlineSearch.ts`, `QueryExecutor.ts`, `Orchestrator.ts`, `AgentLoop.ts`, `PipelineContext.ts`, `BaseStep.ts`, Routes, CLI — 这些传递 `libraryId` 作为"当前 library 标识"，语义不变（用于决定 INSERT junction 到哪个 library）。

## 5. 开放问题

1. ~~**Migration 顺序**~~ — 开发阶段直接删库重建，不需要 migration。
2. ~~**Reindex 策略**~~ — 删库重建，无需 reindex。
3. ~~**FTS5 表**~~ — 删库重建时 Seed.ts 重建 FTS5 表。
4. ~~**快搜的 library**~~ — 已确认：快搜不创建 library。只有 DR 创建。
5. **与跨库重复问题的关系** — 本文档是根本性解决方案，实施后 `2026-04-30-cross-library-dedup-gap.md` 的问题自动消失。不需要先做方案 A 止血。
6. **ANN 过滤性能** — 快搜改用 `workId IN (...)` 过滤 LanceDB（从 SQLite 先查 junction table 得到 workIds）。如果 library 内论文数百甚至上千，`IN (...)` 列表可能很长。需要实测是否有性能退化。备选：LanceDB 保留 `workId` 字段做 prefilter（已有），直接传 workIds 列表。
7. **ResearchAgent/Evaluator 搜全库** — §3.6.1 建议统一传 `allLibraryIds`，但需要实测是否引入噪声。可以先不改，tag 模型下 Coordinator 种子是零成本的（加标签），现有机制仍有效。

## 6. 信息来源

**外部调研**：
- Zotero 源码：`zotero/zotero` 仓库 `resource/schema/userdata.sql` — `collectionItems` junction table 验证
- Mendeley：`DocumentFolders` junction table（结构等价）
- Qdrant 官方 multitenancy guide：推荐单 collection + payload filtering
- Weaviate multi-tenancy docs：per-shard 隔离，无跨 tenant 查询
- Chroma：完全隔离 collection，无跨 collection 查询

**内部文档**：
- `docs/plans/2026-03-14-multi-library.md` — multi-library 原始设计（用户按课题分库）
- `docs/plans/2026-03-16-phase-8-design-document.md` §6 — Library-per-Research 模型
- `docs/plans/2026-03-16-content-addressed-storage.md` §9 — 否决"引用式存储"的原始决策
- `docs/plans/2026-04-30-cross-library-dedup-gap.md` — 38% 重复问题定义 + 设计回溯

**对话记录**：
- 2026-04-30：用户提出"一篇文章可以在多个库内，相当于 tag"——触发本次重设计
- 2026-04-30：用户指出"孤儿向量启动时清理即可，不需要引用计数"
- 2026-04-30：回溯 §9 原始决策——当时否决共享 chunks 的前提（只搜 DR library）从未成立
