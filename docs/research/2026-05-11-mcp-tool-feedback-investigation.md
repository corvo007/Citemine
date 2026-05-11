# MCP 工具反馈根因分析

Date: 2026-05-11
Context: Agent 在药学纳米医学综述写作中使用 CiteMine MCP 工具（~50 篇论文），反馈 5 个可复现 issue。
原始反馈: `docs/research/citemine_feedback.md`

## 总体归因：第一原则 #20 前提漂移

5 个 issue 的共同根因是**前提漂移**：底层函数（`localRetrieval`、`searchOnly`、`ingestPapers`）设计时的隐式前提是"调用者是完整管线编排层"——Planner 会 rewrite query、全局 limit 够用因为不做 per-paper 过滤、多 query 由编排层拆步骤处理、失败由编排层上报。MCP 工具上线后，这些函数被直接暴露给外部调用者，原有前提被废除，但下游函数没有同步更新。

这不是 MCP 特有的问题，而是**底层函数本身应该对直接调用者也正确**——不应假设上层编排存在。修复方向以 B（修底层函数本身）为主，MCP 和完整管线同时受益。

---

## Issue 1: `ingest_papers` 静默失败

**严重性: High** — 用户无法知道为什么论文没有入库。

### 根因：5 层链路全部断裂

| 层 | 文件 | 问题 |
|---|------|------|
| `AcquisitionPipeline.processPaper` | `Services/Ingestion/AcquisitionPipeline.ts:345-361` | 获取失败调 `onFallback?.(paper)` + `stats.fallback++` |
| `Operations.ingestPapers` | `Services/Library/Operations.ts:482` | **传 `onFallback = undefined`**；`acquirePapers` 返回值被丢弃 |
| `ingestPapers` 返回类型 | 同上 | 无 `failed[]` 字段，只有 `ingested[]` 和 `skipped[]` |
| Route handler | `Routes/Papers.ts:323` | **硬编码 `failed: []`** |
| MCP formatter | `MCP.ts:615` | 有 `failed[]` 展示逻辑但永远收到空数组 |

### 违反原则

编码原则「错误处理」：**禁止 `catch { return defaultValue }`——掩盖错误而非修复。** `onFallback = undefined` + 硬编码 `failed: []` 是教科书级的错误掩盖。

### 修复方向

1. `Operations.ingestPapers`：传真正的 `onFallback` 回调收集失败论文 + candidateId + 失败原因，返回类型加 `failed: Array<{ candidateId: string; reason: string }>`
2. `Routes/Papers.ts`：透传 `result.failed`
3. `MCP.ts`：已就绪，无需改动

工作量：~30 行，2 文件。

---

## Issue 2: `search_library` 语义搜索漏检（per-paper 搜索结构性 bug）

**严重性: High** — `paperIds` 过滤在全局 `limit` 之后应用，导致 per-paper 搜索大面积漏检。

### 根因：`paperIds` post-hoc 过滤

```
ANN: 全库搜索 limit=topK(默认10) → 返回全库 top-10（可能 0 条属于目标论文）
FTS: 全库搜索 limit=topK(默认10) → 同上
RRF 融合 → filterShortChunks → 才到 paperIds 过滤 → 0 条
```

代码路径 (`LocalRetrieval.ts`):
1. `annSearchWithVectors(sharedVectors, limit, getWorkIdsForLibraries(libraryIds))` — 用 library 全量 workIds 做 ANN，limit=topK
2. `ftsSearchMulti([query], limit, [libraryId])` — FTS 同理，全局 limit
3. RRF 融合 + `filterShortChunks` (可静默删除 chunks)
4. **最后才** `results.filter(c => idSet.has(c.workId))` — paperIds 过滤

如果库里有 20+ 篇论文，ANN 返回全库 top-10，目标论文的 chunks 可能一条都排不进去。FTS 同理——如果 "FDA" 出现在多篇论文中，目标论文的 chunk 可能不在 BM25 top-10。

### 次要因素

- **MCP 路径无 query rewriting**：`search_library` 构造的 `QueryPlan` 只有 `rewrites: [query]` + `keyphrases: [query]`，无 LLM planner、无 entity 提取、无跨语言变体
- **FTS 纯 OR 查询**：每个词独立 OR，"premature release" 和 "short cycle times" 无任何语义桥接
- **`filterShortChunks` 在 paperIds 之前执行**：heading/noise 启发式可能误杀相关 chunks

### 违反原则

教训 #58：**Pass-through 层不能手拼字段子集。** 搜索层拿到 `paperIds` 却不下推到召回阶段，而是先全局 limit 再 post-hoc filter。中间层"替下游决定"哪些结果值得保留。

### 修复方向

**P0：`paperIds` 下推到 ANN/FTS 召回层**
- ANN：`table.search(vector).where('workId IN (paper1, paper2)')` — 在 LanceDB 内做 pre-filter
- FTS：SQL `WHERE work_id IN (...)` 加入 FTS 查询
- 当 `paperIds` 指定时，用更大的内部 limit（如 `topK * 5`）确保单论文内有足够候选

**P1：MCP 路径加基础 query expansion**
- FTS 除了 OR 查询外，增加原始 query 的 phrase match（`"premature release"` 作为整体短语）
- 对精确术语/缩写（"FDA"、"SERCA"）增加 exact match 加权

工作量：~50 行核心改动。

---

## Issue 3: `search_online` 结果噪音大

**严重性: Medium** — 预期行为 + 已知限制的叠加。

### 根因分析

MCP `search_online` 直接透传用户 query 到外部数据库（PubMed/S2/CrossRef/OpenAlex/ArXiv），无 Planner rewrite。这是**预期行为**——完整管线的 Planner 会做 entity 提取和领域限定词补充。

但调查发现了额外问题（与 Issue 4 共享根因）：

**大多数 provider 只使用 `queries[0]`：**
```typescript
// SearchDispatch.ts
const plain = plan.rewrites[0] ?? plan.originalQuestion;
```
即使传了多条 query，S2/OpenAlex/CrossRef/CORE 只搜第一条。剩余 query 被静默丢弃。

### 不做额外修复

MCP 工具是底层原子操作，噪音由外部数据库决定。完整管线（快搜/DR）通过 Planner 解决此问题。但 Issue 4 的 "只用 queries[0]" 问题需要修。

---

## Issue 4: 批量 `search_online` 返回空结果

**严重性: High** — 7 条 query + `minCitationCount: 5` → 零结果，拆小批 + 去 filter 则有结果。

### 根因：三重叠加

**Factor 1 — 只有 `queries[0]` 被发送到大多数 provider**

所有 query 折叠成一个 `QueryPlan`，`plain = plan.rewrites[0]`。7 条 query 中的 6 条对 S2/OpenAlex/CrossRef/CORE 完全无效。

**Factor 2 — PubMed/ArXiv 结构化查询变成不可能的 AND**

`keyphrases` = 全部 7 条 query，结构化搜索取前 3 条做 AND：
```
TITLE_ABS:"calcicoptosis calcium overload..." AND TITLE_ABS:"nanoparticle premature drug release..." AND TITLE_ABS:"inorganic nanoparticle limited cellular uptake..."
```
三条完全不同主题的长 query 做 AND = 接近零匹配。

**Factor 3 — `minCitationCount` 永不放松**

`applyMetadataFiltersWithRelaxation()` 中，`minCitationCount` 被分类为"结构性过滤"，不在 relaxation 范围内：
```typescript
// SearchDispatch.ts:333-369
if (!hasQualityFilter) return result; // ← minCitationCount 不是 quality filter，直接返回 []
```
- ArXiv 论文 `citationCount` 恒为 `null` → 100% 被过滤
- 新论文 citationCount < 5 → 被过滤
- 没有"过滤前 N 条，过滤后 0 条"的诊断信息

### 违反原则

第一原则 #13：**外部数据先全收，再按需用——丢弃数据的隐性成本是额外的网络往返。** `plain = plan.rewrites[0]` 静默丢弃 6 条 query，用户被迫拆批重试。

### 修复方向

**P0：每条 query 独立搜索**
- 多条 query 应该独立发送到各 provider（而非折叠成一个 QueryPlan）
- 结果池合并后去重 → 过滤 → 排序 → 截断

**P1：`minCitationCount` 纳入 relaxation**
- 如果硬过滤后 0 条，退化为 soft ranking signal（高 citationCount 排前面，但不删除低引用论文）
- 返回诊断信息："N results found before filtering, 0 after minCitationCount >= 5"

**P2：`citationCount: null` 处理**
- ArXiv 等不返回 citationCount 的源，过滤时视为"未知"而非"< threshold"
- 或在 S2 enrichment 步骤确保填充 citationCount

工作量：P0 ~80 行（重构 query 分发逻辑），P1 ~10 行，P2 ~5 行。

---

## Issue 5: Table chunk 霸占搜索结果

**严重性: Medium** — 搜索叙事性内容时，表格 chunk 排挤正文段落。

### 根因：View 数量不对称 + BM25 短文档偏好

**数量不对称：**
| Region type | 生成的 view 数 |
|---|---|
| 正文段落 | 1 (`lexical_text`) |
| 20 行的表格 | 22+ (`lexical_text` + `structure_summary` + 20 × `table_row`) |

一个表格在 FTS 中有 22 个独立条目参与排名，正文只有 1 个。

**BM25 短文档偏好：**
FTS5 BM25 长度归一化使短文档得分更高。`table_row` view 通常 50-200 字符，正文段落 500-2000 字符。query 中 7 个 term 命中 80 字符的 `table_row` 比命中 1500 字符的正文得分高很多。

**ANN 也有同样问题：**
表格生成 `lexical_text` + `structure_summary` 两种 embedding，加上 `table_row` 的 keyword embedding。同一个表格在 LanceDB 中有多个向量。

**`objectType` 存在但未使用：**
- `evidence_objects.object_type`、`retrieval_views.object_type`、LanceDB `objectType` 三处都有
- 搜索时完全没有利用：无 type 过滤、无 type boosting、无 diversity cap
- `filterShortChunks` 对 table 反而更宽松（`MIN_TABLE_CHARS=20` vs `MIN_TEXT_BODY_CHARS=30`）

### 违反原则

教训 #44：**归一化公式代入实际数据 min/max 验证。** 一个 table 22 views vs 正文 1 view 的不对称从未用真实数据验证过对排序的影响。

### 修复方向（需设计讨论）

方案 A：**搜索时 type-aware diversity**
- 限制同一 `objectType` 占据结果的比例（如 table 最多 30%）
- 或 per-objectType 独立 topK，再合并

方案 B：**View 归一化**
- table 只 embed `lexical_text`（stripped HTML）和 `caption_text`，不 embed `table_row` 和 `structure_summary`
- 减少 table 在 FTS 和 ANN 中的条目数

方案 C：**MCP 工具加 `chunkTypes` 参数**
- `search_library(query=..., chunkTypes=["text"])` 排除表格
- 利用已有的 `objectType` 字段

方案 D：**Scoring penalty**
- 对 `table_row` view 的 BM25/ANN score 乘以 discount factor（如 0.5）
- 简单但可能过于粗暴

建议：短期 C（加参数，零副作用），中期 A（diversity cap）。

---

## 修复优先级汇总

| 优先级 | Issue | 根因 | 工作量 | 违反原则 |
|--------|-------|------|--------|----------|
| **P0** | #2 paperIds post-hoc | 全局 limit 后才过滤 | ~50 行 | 教训 #58 |
| **P1** | #1 ingest 静默失败 | 5 层链路断裂 | ~30 行 | 错误处理 |
| **P1** | #4 只用 queries[0] | QueryPlan 折叠丢弃 query | ~80 行 | 第一原则 #13 |
| **P2** | #4 minCitationCount 不放松 | relaxation 逻辑分类错误 | ~10 行 | — |
| **P2** | #5 table chunk 霸占 | view 数量不对称 + BM25 偏好 | 需设计 | 教训 #44 |
| — | #3 search_online 噪音 | 预期行为（无 Planner） | 不修 | — |

## 与已有计划的关系

- Issue #2 修复后，语义搜索 recall 问题会大幅改善，但 FTS synonym gap（"premature release" vs "short cycle times"）仍存在——这是 embedding 模型能力边界，不是代码 bug
- Issue #4 的 P0 修复与 `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §5 的 online 搜索速度优化相关——每条 query 独立搜索会增加 API 调用，需要考虑并发控制
- Issue #5 的修复方向与 `docs/plans/2026-05-07-writer-context-bloat-analysis.md` 中的 chunk 异常（table/lexical_text 无长度上限）相关——table chunk 问题是同一根源的两个症状
