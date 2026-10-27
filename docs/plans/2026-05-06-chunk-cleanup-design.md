# 存量 Chunk 清洗方案设计

> 日期：2026-05-06
> 状态：**放弃**（2026-10-27 用户决定，见 `CLAUDE.md`「放弃」）——原定细节依赖前端阅读页实现后倒推，阅读页同日放弃；存量与 10-26「存量不回填」同类处理
> 前置依赖：前端 PDF 阅读页实现（已放弃）

## 1. 问题定义

chunking/projection 算法会持续改进（切分策略、表格检测、噪声过滤）。现有 327 篇论文的 26,047 个 evidence objects 中有 48 个巨型 chunk（>10K chars rawPayload），其中 44 个来自 fulltext 路径。需要一个可重复执行的机制，在算法迭代后从缓存的中间产物重投影，无需重新下载或重新 OCR。

用户洞察（04-30）："清洗算法一定是会不断改进的，如何保证服务上线之后能逐步更新存量的 chunk？"——这是持续需求，不是一次性操作。

## 2. 调研发现

### 2.1 两条路径的中间缓存现状

| | PDF/OCR 路径 (118 篇) | Fulltext 路径 (209 篇) |
|---|---|---|
| Evidence objects | 7,818 | 18,229 |
| 巨型 chunk (>10K chars) | 4 | **44** |
| 中间缓存 | ✅ OCR cache (629 files, `data/ocr-cache/<hash>.json`) | ❌ 无，用完即弃 |
| 重投影成本 | 读 JSON + `projectRegions()` < 3ms | 需重新调 API 获取 fulltext |
| 缓存 key | PDF 文件 SHA-256 content hash | — |
| 版本控制 | `CACHE_VERSION = 4`，版本不匹配自动失效 | — |

**核心矛盾：92% 的巨型 chunk 来自 fulltext 路径，而这条路径恰恰没有中间缓存。**

OCR 缓存机制（`ContentStore.ts`）：
- 存储 `ContentRegion[]`（post-processing 后的最终区域）
- schema 设计了 `raw` 字段（原始检测结果）但当前未写入
- 版本升级时整个缓存失效，重新 OCR

### 2.2 rawPayload 数据丢失问题

`projectSingleRegion()` 将 `ContentRegion` 投影为 `evidence_objects` 时，只保留了 `{content, imagePath}`：

```
ContentRegion {
  content, type, pageNum,
  bbox: {x1, y1, x2, y2},      ← 区域级坐标（丢失）
  lines: [{text, bbox, font}],  ← 行级坐标+字体（丢失）
  layoutLabel                    ← 版面标签（丢失）
  caption                        ← 存入独立列（保留）
}
    ↓ projectSingleRegion()
evidence_objects {
  sourcePage                     ← 保留
  rawPayload: {content, imagePath} ← bbox/lines/layoutLabel 全丢
}
```

影响：
1. **无法从 rawPayload 逆向重建 ContentRegion[]**——重投影必须依赖外部缓存
2. **PDF 精确高亮做不了**——没有 bbox 数据，无法在 PDF 上画框
3. 违反第一原则 #13（外部数据先全收，再按需用）

### 2.3 objectId 引用链与重投影的冲突

`evidence_objects.id`（格式 `ctx-xxxxxxxxxxxx`）被多处引用：

- `retrieval_views.objectId` → FK, ON DELETE CASCADE
- `queries.candidate_trace` → JSON 数组中的 objectId
- `queries.answer` → `[ctx-xxx]` 引用标记
- DR 报告 → `[ctx-xxx]` 在 assembly 阶段转为 `[N]` 编号
- LanceDB embeddings

重投影会 `generateId()` 生成全新 ID（一个 30K chunk 拆成 10 个 3K chunk = 1 旧 ID 消失 + 10 新 ID 产生），导致历史查询中的引用悬空。

**影响评估**：answer 文本本身完整可读，`[ctx-xxx]` 只是可选的溯源链接。论文级引用（workId）不受影响。当前 34 条查询、自用阶段，可接受。

### 2.4 业界做法

- **LlamaIndex IngestionPipeline**：缓存 node+transformation pair，document hash 去重。Transformation 变更时清 cache 强制重处理。
- **业界共识**：version embeddings + dual-index migration，不 in-place 更新。re-chunking 后需重新 embedding。
- **关键原则**：缓存中间状态，使 transformation 变更不需要 re-download。

## 3. 设计讨论过程

### 3.1 Fulltext 路径缓存什么？（已确认）

**选项：**
- L1: 缓存 `ContentRegion[]`（转换后）— 30-50 KB/篇，能应对 projection 变更，不能应对 conversion 变更
- L2: 缓存原始 HTML/XML（API 返回的原文）— 50-100 KB/篇，能应对 projection + conversion 变更
- L3: 不缓存 — 重新调 API

**结论：L2，缓存原始 HTML/XML。** 用户确认："确实 L2，缓存原始 HTML 或原始 XML（如果是从 API 来的）"。

理由：刚发生过 conversion 变更（表格检测修复），L1 无法应对。209 篇 × ~80KB ≈ 16MB，磁盘成本可忽略。最上游缓存，conversion 逻辑改了也能从缓存重建。

### 3.2 版本号几层？（已确认）

**结论：单 `projection_version` 管 projection + conversion 两层变更。** 因为缓存的是最上游的原始 HTML/XML，重处理路径一样（读缓存 → convert → project），不需要区分。OCR 路径的 `CACHE_VERSION` 继续独立管 OCR 特有变更（已有机制不变）。

### 3.3 执行模式（已确认方向）

04-30 提出三方案，本次带新信息重新评估：

| | A: 后台渐进 | B: reproject 命令 | C: 惰性 |
|---|---|---|---|
| 用户体验 | 无感 | 用户主动触发 | 无感 |
| 复杂度 | 高（调度、优先级、中断恢复） | 低 | 低-中 |
| 维护成本 | 零（自动） | 需记得跑 | 零（自动） |

**结论：C（惰性）。** 用户："C 吧，其实处理文本更是不需要花费什么时间。" 文本处理 < 10ms/篇，延迟无感。

**未确认**：惰性触发点放在哪——检索命中时（有 chunk ID 失效问题）还是 daemon 启动时（一次性扫描）。依赖前端实现后确认。

### 3.4 objectId 断裂处理（待讨论）

重投影会生成全新 objectId，历史查询中的 `[ctx-xxx]` 引用变成悬空。影响范围：当前 34 条查询中 10 条 answer 含引用。

**待讨论的选项：**
- A: 接受断裂——answer 文本完整，论文级引用（workId）不断，只有段落级溯源丢失
- B: answer 生成时存引用 chunk 文本快照到 queries 表——重投影不影响历史展示
- C: 稳定 ID（确定性派生）——同内容同 ID，但 chunk 边界变了 ID 还是会变
- D: 其他方案

**依赖前端实现后确认**：引用在前端怎么展示（点击跳转？inline 展开？）决定断裂的实际影响有多大。

### 3.5 rawPayload 该存什么？（搁置）

发现 rawPayload 丢失了 bbox/lines/layoutLabel，导致：
- 无法从 DB 重建 ContentRegion[]（必须依赖外部缓存）
- 无法做 PDF 精确高亮

用户洞察："这个还需要进一步讨论，而且可能得先把前端做出来了才能一步步倒退回去该用什么样的方案。"

**正确顺序**：前端 PDF 阅读页 → 确定高亮方案（bbox 精确框 vs PDF.js 文本搜索 vs 页码跳转 + 侧栏） → 倒推 rawPayload 该存什么 → 倒推重投影能否从 DB 重建 → 确定完整清洗方案。

## 4. 已确认的设计方向

1. **Fulltext 缓存层**：入库时缓存原始 HTML/XML 到磁盘（对称于 OCR cache）
2. **版本追踪**：works 表加 `projection_version` 字段，单版本号
3. **执行模式**：惰性重投影（具体触发点待定）
4. **历史引用**：待讨论（依赖前端引用展示方案）

## 5. 开放问题（依赖前端）

1. **PDF 高亮方案**：bbox 精确框 vs PDF.js findController 文本搜索 vs 纯页码跳转？决定 rawPayload 需要存什么
2. **rawPayload 扩充范围**：如果存了完整 ContentRegion（含 bbox/lines），重投影可从 DB 重建，不需要外部缓存——简化整体架构。但额外存储 ~10-15MB
3. **惰性触发点**：daemon 启动时全量扫描 vs 检索命中时按需处理？后者有 chunk ID 失效问题
4. **re-embed 时机**：重投影后 chunk 文本变了，旧 embedding 失效。同步 re-embed（+1-3s/篇 API 延迟）vs 异步（FTS 立即可用，ANN 暂时缺失）？
5. **Fulltext 缓存 key**：workId（简单）vs DOI hash（跨 work 去重）vs content hash（与 OCR cache 对称）？
6. **objectId 断裂处理**：接受断裂 vs chunk 文本快照 vs 稳定 ID vs 其他？依赖前端引用展示方案
7. **HTML 提取的论文前端展示**：PDF viewer + fallback Markdown 渲染？（关联 `docs/plans/2026-05-06-html-content-display-notes.md`）

## 6. 信息来源

**项目内部：**
- `src/Services/Ingestion/ContentStore.ts` — OCR 缓存实现
- `src/Lib/ObjectProjection.ts:71-84` — rawPayload 投影逻辑
- `docs/plans/2026-04-30-session-handoff.md` §1 — 原始三方案提出

**外部：**
- [LlamaIndex IngestionPipeline — Document Management](https://docs.llamaindex.ai/en/stable/module_guides/loading/ingestion_pipeline/) — node+transformation 缓存 + document hash 去重
- [Decompressed — Embedding Migration Post-Mortem](https://decompressed.io/learn/rag-observability-postmortem) — embedding 版本迁移经验
- [Prem AI — RAG Chunking 2026 Benchmark](https://blog.premai.io/rag-chunking-strategies-the-2026-benchmark-guide/) — re-chunking 迁移流程
