# 跨 Library 论文重复入库问题

> 日期：2026-04-30
> 状态：**Superseded** by `2026-04-30-library-as-tag-redesign.md`
> 优先级：~~P2~~ — tag 模型实施后核心问题（38% 重复 + 搜索噪声 + 两条复制路径）自动消失
> 发现于：2026-04-29 DR 报告质量分析中追踪 UUID ctx-ID 来源时
>
> **遗留 open item**：§3.6 三层可观测性（found→ingested→cited 持久化到 DB）— 独立功能需求，另案讨论

## 1. 问题定义

同一篇论文在不同 DR 查询中被反复入库，每次生成全新的 work ID、evidence_objects、retrieval_views 和 LanceDB 向量。content-addressed storage 只做了文件级去重（不重复下载 PDF），但 chunks 和 embeddings 每次全量重建。

**触发场景**：同一个 CRISPR delivery 话题跑了 11 次 DR 测试。论文 "Delivery of CRISPR-Cas tools for in vivo genome editing therapy"（DOI: 10.1016/j.jconrel.2022.01.013）在 11 个 DR library 中各存了一份，共 1178 个 evidence_objects、1474 个 retrieval_views、~1474 个 LanceDB 向量。全局：1792 个 works 但只有 1115 个独立 DOI——38% 是重复的。

**量化影响**：
- 存储：每份论文 ~134 个 chunks，11 份 = ~1474 个向量。280 篇论文有重复，估算 ~50K 多余向量
- 搜索噪声：`search_library` 搜全库时，同一篇论文的不同 copy 都会被召回，objectId 各不相同
- ~~引用一致性~~：objectId 格式已统一为 ctx- 前缀（2026-04-30 `9f9fdd1`），assembly regex 已修复

## 2. 设计回溯

### 2.1 原始设计意图

DR 设计文档（`docs/plans/2026-03-16-phase-8-design-document.md`）§6 定义了 **Library-per-Research** 模型：

- §6.1：每个 DR 创建独立 library，`retrieve` **只搜这个 library**
- §6.2：三层可观测性——library 是研究过程的完整记录（47 found → 32 ingested → 18 cited）
- §9：跨库去重用 content-addressed storage，**chunks/embeddings 仍 per-library 独立**（"删库干净"）

这三条是自洽的：如果只搜 DR library，那么 DR library 必须包含所有需要的论文（包括从其他 library 复制过来的），per-library chunks 是必要的代价。

### 2.2 实施偏离

**从第一个 DR commit（`a1f580f`, 2026-03-19）起，`search_library` 就搜全库（`allLibraryIds = listLibraries().map(l => l.id)`），从未只搜 DR library。**

这个偏离没有被记录，推测是实施时觉得"如果用户主库有相关论文，agent 应该能用到"，直接改了行为但没更新文档。

2026-03-26 发现搜 22 个库导致 36 秒延迟（N+1 LanceDB 查询），修复方案从"只搜主库+DR库"被用户否决（"不准头痛医头"），改成一次 `WHERE libraryId IN (...)` 查询。性能解决了，搜全库的行为保留。

2026-04-29 用户确认"其他 library 的论文如果相关可以引用"，搜全库是正确行为。

### 2.3 偏离的连锁效应

搜全库使得 §9 的"per-library chunks 独立"从"合理的隔离代价"变成"无意义的存储浪费"：

- 设计假设：只搜 DR library → 需要 copy 论文进来 → per-library chunks 是必要的
- 实际行为：搜全库 → 别的 library 的论文已经可达 → copy + 重建 chunks 没有意义

同时 §6.2 的三层可观测性也从未实现——library 只是入库成功论文的容器，不是研究过程的完整记录（"found"阶段的搜索结果未持久化）。

### 2.4 multi-library 的原始设计 vs DR 的挪用

multi-library（`docs/plans/2026-03-14-multi-library.md`）设计初衷是**用户按课题分库**（量子计算 vs 蛋白质设计），明确说"不做多 Library 同时查询"。DR 把这个抽象挪用为**每次查询的系统容器**，用法完全不同：

| 维度 | multi-library 设计 | DR 实际用法 |
|------|-------------------|------------|
| 创建者 | 用户主动 | 系统自动 |
| 生命周期 | 长期存在 | 每次查询产生 |
| 搜索范围 | 只搜当前 library | 搜全库 |
| 删除 | 用户手动 | 目前不删 |

### 2.5 两条入库路径

| 路径 | 触发场景 | 行为 | 问题 |
|------|---------|------|------|
| `AcquisitionPipeline.cross_library` | 新入库论文的 DOI 在别的 library 已存在 | 重用 PDF 文件，但完整走 OCR→chunk→embed | 每次 DR 都重建 chunks |
| `copyPaperToLibrary` | DR agent 调用 `add_to_library` 工具 | 复制 SQLite 行 + LanceDB 向量，新 ID | 跳过 OCR 但仍创建重复数据 |

两条路径都产生重复数据。区别只是第一条多了 OCR 开销（content-addressed OCR cache 可跳过）。

## 3. 设计讨论过程

### 3.1 "Library 隔离性有多重要？"

**结论：不重要。**

`search_library` 已经搜全库。DR library 的实际作用只是"新入库论文的落脚点"。已有论文不需要复制。

"删旧 library 导致 DR 搜不到"是理论上的边界场景——目前没有删除 library 功能，前端上了也不太会有人删（library 是查询自动产生的）。不值得为此付 38% 存储膨胀。

### 3.2 "search_library 搜全库 vs 只搜 DR library？"

**结论：搜全库是正确行为。** 2026-04-29 用户确认。代码里已经是这样做的。

### 3.3 "方案 B（虚拟引用 source_work_id）的影响？"

**结论：不需要。** 选方案 A 后，FTS 和 LanceDB 已经跨 library 搜索，不需要在 DR library 建虚拟行。

### 3.4 "惰性复制？"

**结论：不需要。** 源 library 被删是极端边界场景。

### 3.5 "add_to_library 工具怎么处理？"

**结论：改为轻量标记或移除。** search_library 搜全库，agent 不需要"添加论文到 DR library"——它已经能搜到。`add_to_library` 当前调用 `copyPaperToLibrary` 做物理复制，是重复数据的第二条来源。

**用户洞察**："前端展示的时候可以加一个标签：来自 xxx 库。" 论文在哪个 library 就展示哪个 library 的标签，不需要物理复制。

### 3.6 "§6.2 三层可观测性怎么办？"

**结论：另案讨论。** 三层可观测性（found→ingested→cited）是好设计但从未实现。当前 found 阶段的搜索结果只活在 agent context messages 里，provenance 数据在 trace 文件里不在 DB 里。这是独立的问题，不在本次 dedup 修复范围内。

## 4. 设计方案

**方案 A + D：跳过 cross-library 入库 + 同 library 内 DOI 去重。**

### 4.1 AcquisitionPipeline：cross-library 命中时跳过（~5 行）

```typescript
// AcquisitionPipeline.ts — cross-library 路径
if (paper.doi != null) {
  const crossLib = findCrossLibraryContent(paper.doi);
  if (crossLib != null) {
    // 论文已在别的 library 里，search_library 搜全库能找到。跳过入库。
    log.debug({ module: "Acquisition" }, `Skip cross-library: DOI=${paper.doi} already available`);
    trace.push({ provider: "cross_library_skip", success: true });
    config.funnel?.recordAcquisition(paper, "skip_cross_library");
    stats.skipped++;
    continue; // 不调 onAcquired
  }
}
```

**变化**：原来 cross-library 命中时仍走 `onAcquired`（完整 ingest），现在直接 skip。

### 4.2 同 library 内 DOI 去重（~3 行）

```typescript
// AcquisitionPipeline.ts 或 ingestSingleItem 入口
if (doi != null && workExistsInLibrary(doi, libraryId)) {
  return { status: "duplicate" };
}
```

防止同一 DR 查询内多个 Research Agent 搜到同一篇论文反复入库。

### 4.3 `add_to_library` 工具：改为 no-op（~5 行）

```typescript
async function executeAddToLibrary(params, ctx) {
  // search_library 已搜全库，论文在源 library 可直接检索。
  // 不做物理复制，只记录 agent 意图。
  log.info({ module: "DR" }, `add_to_library skipped: ${params.sourceWorkId} already searchable across libraries`);
  return "Paper is already searchable across all libraries. No copy needed.";
}
```

或者直接从 `COORDINATOR_TOOLS` 中移除 `TOOL_ADD_TO_LIBRARY`。Coordinator prompt 里相关说明一并清理。

### 4.4 前端展示：来源标签

evidence 返回时附带 `libraryId`（已有字段），前端按 library 展示来源：
- `default` → "主库"
- `dr-{queryId}` → "本次研究（新入库）" 或 "DR: xxx（历史研究）"

不需要新增字段，利用现有 `works.library_id`。

### 4.5 已有重复数据清理（可选，不急）

```sql
-- 统计重复
SELECT doi, COUNT(*) as copies FROM works
WHERE doi IS NOT NULL GROUP BY doi HAVING copies > 1;

-- 保留每个 DOI 最早入库的一份，删除其余（需配合 LanceDB 清理）
-- 建议在 reindex 时自动处理：跳过重复 DOI 的 embedding 重建
```

## 5. 实施路线图

| 阶段 | 范围 | 改动量 | 验证 |
|------|------|--------|------|
| 1 | AcquisitionPipeline skip cross-library | ~5 行 | 跑一次 DR，确认旧 library 的论文不被重复入库 |
| 2 | 同 library DOI 去重 | ~3 行 | 同上 |
| 3 | `add_to_library` no-op + prompt 清理 | ~10 行 | 确认 Coordinator 不再尝试复制论文 |
| 4 | 前端来源标签 | 前端代码 | 随前端开发一并实施 |
| 5 | 历史数据清理 | 脚本 | 可选，reindex 时顺带 |

**总改动：阶段 1-3 约 ~20 行代码。**

## 6. 开放问题

1. **§6.2 三层可观测性持久化** — found 阶段搜索结果 + provenance 数据需要持久化到 DB 才能前端展示。另案讨论。
2. **历史 DR library 清理** — 35 个 DR library 各有重复数据，是否提供清理脚本？优先级低，reindex 可顺带处理。
3. **`get_corpus_overview` 统计** — 跳过 cross-library 后，DR library 的 paper count 只反映"本次新入库"，不含"来自其他库的可检索论文"。前端需要展示两个数字：DR 库论文数 + 全库可检索论文数。

## 7. 信息来源

**设计文档**：
- `docs/plans/2026-03-16-phase-8-design-document.md` §3.1（Blackboard Architecture）、§6（Library-per-Research）、§9（跨库去重）
- `docs/plans/2026-03-14-multi-library.md`（multi-library 原始设计）

**Commits**：
- `208dfa2` (2026-03-18) — content-addressed storage 引入
- `afe3d1e` (2026-03-20) — AcquisitionPipeline 重构
- `a1f580f` (2026-03-19) — DR 第一个 commit，`allLibraryIds = listLibraries()` 搜全库
- `3df5ca6` (~2026-03-26) — copyPaperToLibrary for DR
- `9f9fdd1` (2026-04-30) — objectId 格式统一为 ctx- 前缀

**对话记录**：
- 2026-03-14：讨论去重——"LLM filter 会筛掉重复的"（只适用于单次查询内）
- 2026-03-26：search_library N+1 性能问题，用户否决"只搜主库+DR库"，改为一次查询搜全库
- 2026-04-29 session 3fc8a60f turn 78-85：发现 38% 重复，追溯 3 个 commit 时间线，写初版问题文档
- 2026-04-29 session bd2d34fd turn 134：用户确认"其他 library 的论文如果相关可以引用"，搜全库是正确行为
- 2026-04-30：用户指出原始动机是"想在同一个库里面看到每一篇论文的流转"——provenance tracking 已覆盖此需求
- 2026-04-30：完整设计回溯，确认 §6 是唯一真正的设计偏离，其他 §3/§4/§5/§7/§8 变化是增强不是偏离
- 2026-04-30：用户洞察——"前端展示时加一个标签：来自 xxx 库"，不需要物理复制实现可观测性
