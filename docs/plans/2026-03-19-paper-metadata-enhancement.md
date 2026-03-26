# 论文元数据完善 — 设计与实施

**作者：** Claude + Oscar
**日期：** 2026-03-19
**状态：** 设计中
**前置：** Phase 8 Deep Research 框架已完成
**关联：** `2026-03-16-phase-8-design-document.md`

---

## 1. 问题

### 1.1 元数据在管线中丢失

搜索阶段（SearchDispatch）返回的 `NormalizedPaper` 有 13 个字段，但 OnlineSearch 构造 `metadata` 时只传递了 6 个，7 个字段在入库前被丢弃：

```
NormalizedPaper (搜索时)          →  metadata (入库时)         →  works 表
────────────────────────────────────────────────────────────────────────
title                            ✓  title                     ✓  title
doi                              ✓  doi                       ✓  doi
authors                          ✓  authors                   ✓  authors (JSON)
year                             ✓  year                      ✓  year
journal                          ✓  journal                   ✓  journal
pdfUrl                           ✓  pdfUrl                    ✓  pdf_url
citationCount                    ❌  丢弃                      ✗  citation_count (列存在但全是 NULL)
isRetracted                      ❌  丢弃                      ✗  is_retracted (列存在但全是 NULL)
abstract                         ❌  丢弃                      ✗  无此列
s2Id                             ❌  丢弃                      ✗  无此列
quality.impactFactor             ❌  丢弃                      ✗  无此列
quality.sciQuartile              ❌  丢弃                      ✗  无此列
landingPageUrl                   ❌  丢弃                      ✗  无此列
publisherDomain                  ❌  丢弃                      ✗  无此列
```

**根因：** `OnlineSearch.ts` ~line 139 手动构造 metadata 对象时只选了 6 个字段。`IngestionInput.metadata` 的 Zod schema 也只定义了这 6 个字段。

### 1.2 参考文献完全没有存储

论文的参考文献列表没有任何持久化：

- **S2 API**：搜索时返回 `referenceCount`（数量），但具体引用列表需要单独调 `/paper/{id}/references`
- **HTML 全文提取**：`ExtractedFullText.references[]` 有数据，但 `convertToContentRegions()` 跳过了它
- **OCR**：PDF 最后几页通常有参考文献，但作为普通 text region 存储，没有结构化

**影响：**
- Deep Research 的 `follow_citations` 工具每次都要调 S2 API，无法本地追溯
- 无法构建论文引用关系图谱
- `get_paper_details` 返回的 abstract 为 null，agent 无法评估论文相关性

### 1.3 实测数据

对库中 58 篇有 DOI 的论文测试 S2 覆盖率：

| 指标 | 数值 |
|------|------|
| S2 能找到 | 52/58 (89%) |
| S2 有参考文献索引 | 48/58 (82%) |
| 参考文献数量中位数 | ~60 |
| 找不到的 | 6 篇（全是 Preprints.org / Research Square） |

S2 覆盖率足够高，可以作为参考文献的主要来源。

---

## 2. 设计原则

1. **功能聚焦**：只存搜索引擎需要的元数据，不做文献管理（不加 volume/issue/pages/ISSN/PMID 等）
2. **不丢数据**：搜索时拿到的信息全部持久化，不在管线中间丢弃
3. **懒加载参考文献**：不引入后台任务，`follow_citations` 调用时才拉取 S2 API，缓存到本地表
4. **向后兼容**：SQLite ALTER TABLE ADD COLUMN，已有数据不受影响
5. **结构化存储**：参考文献逐条存储（不是一大块文本），为引用图谱打基础

---

## 3. Schema 变更

### 3.1 works 表新增字段

| 字段 | 类型 | Why |
|------|------|-----|
| `abstract` | TEXT | agent 评估论文相关性、Writer 引用摘要 |
| `s2_id` | TEXT | 直接调 S2 引用链 API，不需要 DOI→S2 ID 转换 |
| `landing_page_url` | TEXT | HTML 全文提取的入口 URL，跨库复用时需要 |
| `publisher_domain` | TEXT | 全文提取策略匹配（ieeexplore.ieee.org → ieee selectors） |
| `impact_factor` | REAL | agent 评估证据质量权重 |
| `sci_quartile` | TEXT | Q1-Q4 分区，同上 |

**不加的字段**（文献管理用，搜索引擎不需要）：volume, issue, pages, publisher, ISSN, PMID, PMCID, language, journalAbbreviation, series

**已有但需要修复填充的字段**：`citation_count`（列存在，管线没传）、`is_retracted`（同上）

### 3.2 新建 paper_references 表

```sql
CREATE TABLE paper_references (
  id              TEXT PRIMARY KEY,
  work_id         TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  ref_index       INTEGER,          -- 论文中的编号 [1], [2]...
  cited_doi       TEXT,             -- 被引论文 DOI
  cited_s2_id     TEXT,             -- 被引论文 S2 paper ID
  cited_title     TEXT NOT NULL,    -- 被引论文标题
  cited_authors   TEXT,             -- JSON array
  cited_year      INTEGER,
  cited_journal   TEXT,
  source          TEXT NOT NULL,    -- "s2_api" | "html_scrape" | "ocr_extract"
  fetched_at      TEXT DEFAULT (datetime('now'))
);

CREATE INDEX idx_refs_work ON paper_references(work_id);
CREATE INDEX idx_refs_cited_doi ON paper_references(cited_doi);
CREATE INDEX idx_refs_cited_s2 ON paper_references(cited_s2_id);
```

**设计决策：**

- **逐条存储**（不是 JSON blob）：每条引用一行，可以按 DOI/S2 ID 索引，支持反向查询（"谁引用了这篇论文"）
- **cited_doi + cited_s2_id 双标识**：S2 API 返回两者，DOI 用于跨库关联，S2 ID 用于后续 API 调用
- **source 字段**：记录数据来源，便于质量评估（S2 API > HTML 爬取 > OCR 提取）
- **ON DELETE CASCADE**：删除论文时自动清理引用关系
- **懒加载**：表初始为空，`follow_citations` 首次调用时填充

### 3.3 不改动的表

- `evidence_objects` — 纯内容区域，不存元数据
- `retrieval_views` — 搜索视图，不存元数据
- `journal_quality_cache` — 保留，但 works 表直接存 IF/quartile 后，agent 工具不再需要 JOIN 这张表

---

## 4. 管线改动

### 4.1 IngestionInput.metadata 扩展

`src/Types/Retrieval.ts` — 新增 8 个可选字段：

```typescript
metadata: z.object({
  // 现有 6 个
  title, doi, authors, year, journal, pdfUrl,
  // 新增 8 个
  abstract:        z.string().optional(),
  citationCount:   z.number().optional(),
  isRetracted:     z.boolean().optional(),
  s2Id:            z.string().optional(),
  landingPageUrl:  z.string().optional(),
  publisherDomain: z.string().optional(),
  impactFactor:    z.number().optional(),
  sciQuartile:     z.string().optional(),
})
```

### 4.2 OnlineSearch metadata 构造

`src/Services/Online/OnlineSearch.ts` — `onlineSearch()` 和 `searchAndIngestPapers()` 两处，从 NormalizedPaper 传递全部字段：

```typescript
const metadata = {
  title: paper.title,
  doi: paper.doi ?? undefined,
  authors: paper.authors,
  year: paper.year ?? undefined,
  journal: paper.journal ?? undefined,
  // 以下为新增
  abstract: paper.abstract ?? undefined,
  citationCount: paper.citationCount ?? undefined,
  isRetracted: paper.isRetracted || undefined,
  s2Id: paper.s2Id,
  landingPageUrl: paper.landingPageUrl ?? undefined,
  publisherDomain: paper.publisherDomain ?? undefined,
  impactFactor: paper.quality?.impactFactor ?? undefined,
  sciQuartile: paper.quality?.sciQuartile ?? undefined,
};
```

### 4.3 writeProjectedToSqlite 扩展

`src/Services/Ingestion/Ingestion.ts` — workRow 类型新增字段，INSERT 语句写入新列。

### 4.4 参考文献懒加载

`src/Services/Query/DeepResearch/Tools.ts` — `executeFollowCitations` 改为：

```
1. 查 paper_references 表（work_id = params.paperId）
2. 有缓存 → 直接返回
3. 无缓存 → 用 works.s2_id 调 S2 /paper/{id}/references
4. 写入 paper_references 表
5. 返回结果
```

Repository 函数：
- `getCachedReferences(workId)` → `paper_references[]`
- `cacheReferences(workId, refs[], source)` → INSERT

---

## 5. 无需 Migration

早期开发阶段，直接修改 `Schema.ts` 定义，删库重建（`rm data/app.db`）。不写 ALTER TABLE migration 逻辑。

---

## 6. 文件清单

### 修改

| 文件 | 改动 | 行数估算 |
|------|------|---------|
| `src/DB/Schema.ts` | works +6 列定义, 新建 paper_references 表定义 | ~30 |
| `src/Types/Retrieval.ts` | ingestionInputSchema.metadata +8 字段 | ~10 |
| `src/Services/Online/OnlineSearch.ts` | metadata 构造传递完整字段 (2 处) | ~20 |
| `src/Services/Ingestion/Ingestion.ts` | writeProjectedToSqlite 扩展 workRow 类型 + INSERT | ~20 |
| `src/Services/Query/DeepResearch/DeepResearchRepository.ts` | +getCachedReferences, +cacheReferences | ~40 |
| `src/Services/Query/DeepResearch/Tools.ts` | follow_citations 用缓存, getPaperDetails 用新字段 | ~30 |

### 不改动

- `src/Providers/Search/SemanticScholar.ts` — 已有 `getS2References`/`getS2Citations`
- `src/Services/Ingestion/ContentStore.ts` — 不涉及
- `src/Services/Query/LocalRetrieval.ts` — 不涉及
- `src/Providers/FullText/` — HTML 提取的 references 暂不处理（后续可作为 `html_scrape` source）

---

## 7. 未来扩展（不在本次范围）

| 方向 | 说明 | 何时做 |
|------|------|--------|
| HTML 参考文献提取 | `ExtractedFullText.references[]` 写入 paper_references（source="html_scrape"） | 前端引用图谱需要时 |
| OCR 参考文献提取 | 从 PDF 最后几页的 text regions 解析结构化引用 | 需要 LLM 辅助解析 |
| 引用关系图谱 | 基于 paper_references 的 cited_doi/cited_s2_id 关联 works 表 | 前端开发时 |
| Zotero 字段对齐 | 导入/导出时映射 abstract、s2Id 等新字段 | Zotero 集成完善时 |
| 反向引用查询 | "谁引用了这篇论文" — 需要 S2 /paper/{id}/citations | Deep Research 评估阶段 |
