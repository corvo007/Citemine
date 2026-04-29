# 跨 Library 论文重复入库问题

> 日期：2026-04-30
> 状态：问题定义完成，待 RDD 调研
> 优先级：P2（存储膨胀 + 搜索噪声，但不阻断功能）
> 发现于：2026-04-29 DR 报告质量分析中追踪 UUID ctx-ID 来源时

## 1. 问题定义

同一篇论文在不同 DR 查询中被反复入库，每次生成全新的 work ID、evidence_objects、retrieval_views 和 LanceDB 向量。content-addressed storage 只做了文件级去重（不重复下载 PDF），但 chunks 和 embeddings 每次全量重建。

**触发场景**：同一个 CRISPR delivery 话题跑了 11 次 DR 测试。论文 "Delivery of CRISPR-Cas tools for in vivo genome editing therapy"（DOI: 10.1016/j.jconrel.2022.01.013）在 11 个 DR library 中各存了一份，共 1178 个 evidence_objects、1474 个 retrieval_views、~1474 个 LanceDB 向量。全局：1792 个 works 但只有 1115 个独立 DOI——38% 是重复的。

**量化影响**：
- 存储：每份论文 ~134 个 chunks，11 份 = ~1474 个向量。280 篇论文有重复，估算 ~50K 多余向量
- 搜索噪声：`search_library` 搜全库时，同一篇论文的不同 copy 都会被召回，objectId 各不相同
- 引用一致性：revision agent 搜到旧 library 的 objectId（UUID 格式），和 section writer 用的 DR library objectId（`dr-copy-*` 格式）不同——assembly 阶段 regex 不匹配导致引用未映射（已通过 regex 修复缓解，但根因未解决）

## 2. 历史背景

### 2.1 设计时间线

| 日期 | Commit | 内容 | 设计意图 |
|------|--------|------|---------|
| 2026-03-18 | `208dfa2` | content-addressed storage + cross-library reuse | **文件级 dedup**："cross-library DOI lookup reuses existing content files, skipping redundant downloads" |
| 2026-03-20 | `afe3d1e` | AcquisitionPipeline 重构 | 将 cross-library 路径接入新管线。命中时用 `contentPath(hash)` 拿文件，但仍走 `ingestSingleItem`（完整 OCR → chunk → embed） |
| ~2026-03-26 | `3df5ca6` | copyPaperToLibrary | 为 DR `add_to_library` tool 写的行级复制。但 AcquisitionPipeline 的 cross-library 路径没更新成用它 |
| 2026-04-29 | — | 发现问题 | DR 报告中 UUID ctx-ID 追踪，发现同一论文 11 份 copy |

### 2.2 为什么当时没发现

content-addressed storage 设计时（3 月 18 日），DR 还在早期开发阶段，没有反复跑测试。设计只考虑了当时的瓶颈——"PDF 下载慢，跳过重复下载"。chunk/embed 重复的代价只在跑了 11 次 DR 后才量化可见。

### 2.3 对话记录

2026-03-14 讨论去重时，结论是"LLM filter 会在下载前筛掉重复的"——但这只适用于**单次查询内**的去重，不适用于**跨查询**的重复。

## 3. 当前架构

```
用户发起 DR 查询
  → Coordinator 分解子问题
  → Researchers 调 search_online → 返回候选论文
  → Agent 调 ingest_papers → AcquisitionPipeline
       → Step 1: Fulltext HTML API（跳过已有 content file）
       → Step 2: Cross-library reuse（findCrossLibraryContent by DOI）
            → 命中：用同一个 content file 路径
            → 但仍走 ingestSingleItem → 重新 OCR → 新 chunks → 新 embed → 新 SQLite 行 → 新 LanceDB 向量
       → Step 3: PDF 下载（如果上面都没命中）
  → 新 works 行写入 DR library（dr-{queryId}）
  → search_library 搜全库（allLibraryIds）→ 同一论文多个 copy 都可能被召回
```

**两条入库路径**：
1. `AcquisitionPipeline.cross_library`：重用文件，重建 chunks/vectors（当前行为）
2. `copyPaperToLibrary`：行级复制 SQLite + LanceDB（DR `add_to_library` tool 用）

两条路径都产生重复数据。区别只是第一条多了 OCR 开销。

## 4. objectId 格式不一致问题

同一篇论文在不同 library 有不同的 objectId 格式：

| 来源 | objectId 格式 | 示例 |
|------|-------------|------|
| 旧 online 查询入库 | UUID | `e8f4c661-4b3d-40ee-ad61-96d825ab27a4` |
| DR copy 入库 | `dr-copy-*-obj-*` | `dr-copy-1777282706014-sju2ds-obj-00692ced` |
| 新 online 查询入库 | `ctx-*` (short hex) | `ctx-6349c7d0e509` |

当 `search_library` 跨 library 召回时，section writer 可能用 `ctx-*` 格式引用，revision agent 可能搜到 UUID 格式的同一篇论文。Assembly 的 regex 原本只匹配 `[ctx-[a-f0-9]+]`，不匹配 UUID 中的连字符——已修复为 `[a-f0-9-]+`，但根因（同一论文多个 objectId）未解决。

## 5. 可能的解决方向

### 方案 A：跳过入库（最小改动）

cross-library 命中时，不入库、不复制。论文已在源 library 可被 `search_library` 搜到。

```ts
// AcquisitionPipeline cross-library 路径
if (findCrossLibraryContent(doi)) {
  // 不调 onAcquired / ingestSingleItem
  // 论文在源 library 里已可检索
  stats.skipped++;
  return;
}
```

**优点**：零存储增长，零 embed 成本，~5 行改动
**缺点**：
- DR library 失去隔离性——论文属于源 library，如果源 library 被删，DR 的 search_library 找不到了
- `get_corpus_overview` 对 DR library 报告的论文数减少（不含跨 library 引用的论文）
- 需要确保 `search_library` 的 `allLibraryIds` 一定包含所有可能的源 library

### 方案 B：虚拟引用（中等改动）

DR library 存一条 `works` 行，但不复制 evidence_objects 和 retrieval_views。`works` 行记录 `source_work_id` 指向源论文。检索时用源论文的 chunks。

```sql
-- works 表新增字段
ALTER TABLE works ADD COLUMN source_work_id TEXT;

-- DR library 的"虚拟"论文
INSERT INTO works (id, library_id, doi, source_work_id, ...)
VALUES ('dr-ref-xxx', 'dr-{queryId}', '10.1016/...', 'online-1774750894700-e32i3p', ...);
```

**优点**：DR library 保持论文记录（`get_corpus_overview` 正常），不复制 chunks/vectors
**缺点**：
- `search_library` 的 FTS/ANN 查询需要改——检索时要展开 `source_work_id` 拿源 chunks
- 源论文删除时需要级联处理
- 数据模型变复杂

### 方案 C：全局 chunks 共享（大改动）

evidence_objects 和 retrieval_views 不属于 library，属于 content_hash。不同 library 共享同一份 chunks。`works` 表只记录 library membership。

**优点**：彻底解决重复
**缺点**：数据模型大改，FTS5 表需要重建，LanceDB 索引结构变化

### 方案 D：入库时 DOI 去重（折中）

入库前检查：目标 library 里是否已有同 DOI 的论文。如果有，跳过。跨 library 不管——每个 library 最多一份。

```ts
// ingestSingleItem 入口
if (doi != null && workExistsInLibrary(doi, libraryId)) {
  return { status: "duplicate" };
}
```

**优点**：~3 行，防止同一 library 内重复（如 DR 的 search_online 搜到已入库论文）
**缺点**：不解决跨 library 重复（每个 DR library 仍然各存一份）

## 6. 推荐

**短期（本次不做）**：方案 A 最简单，但牺牲 DR library 隔离性。需要评估：删除旧 library 的场景是否真实存在（目前没有前端，没有删 library 功能）。

**需要 RDD 调研的问题**：
1. DR library 的隔离性有多重要？前端上线后用户会删旧 library 吗？
2. `search_library` 搜全库 vs 只搜 DR library——哪个是正确行为？（历史上在两者间反复切换过）
3. 方案 B 的 `source_work_id` 模型对 FTS5/LanceDB 查询的影响有多大？
4. 能否用"惰性复制"——平时引用源 library，源 library 被删时再复制到 DR library？

## 7. 临时缓解措施（已实施）

- ctx-ID regex 修复：`[a-f0-9]+` → `[a-f0-9-]+`，UUID 格式的 objectId 能正确被 assembly 映射
- Abstract citation strip：abstract 生成后 strip 所有 `[ctx-xxx]` 和 `[N]` 标签

## 8. 信息来源

**Commits**：
- `208dfa2` (2026-03-18) — content-addressed storage 引入
- `afe3d1e` (2026-03-20) — AcquisitionPipeline 重构
- `3df5ca6` (~2026-03-26) — copyPaperToLibrary for DR

**对话记录**：
- 2026-03-14：讨论去重——"LLM filter 会筛掉重复的"（只适用于单次查询内）
- 2026-03-26：`search_library` 从搜全库改为只搜主库 + DR 库
- 2026-04-29 turn 134：确认"其他 library 的论文如果相关可以引用"，`search_library` 搜全库是正确行为

**数据**：
- 1792 works, 1115 unique DOIs (38% 重复)
- 最严重：15 份 copy（DOI 10.1016/j.ejpb.2024.114207）
- 一篇论文 11 份 = 1474 个 retrieval_views / 向量
