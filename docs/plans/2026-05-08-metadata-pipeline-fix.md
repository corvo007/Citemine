# Metadata Pipeline 统一修复

> 日期：2026-05-08
> 状态：已实施
> 前置依赖：2026-05-07 metadata-field-gap-audit.md

## 1. 问题定义

NormalizedPaper 到 works 表的数据流经 4 个窄点（审计文档只记录了 3 个），每个窄点丢弃字段。同时，acquisitionTrace 的 provider 名称存储为原始 URL 而非归一化名称，download trace 不记录 winning provider。这三个 CLAUDE.md 已知问题本质是同一条管线的不同泄漏点。

## 2. 调研发现

### 2.1 管线泄漏全景（代码探索）

```
NormalizedPaper (全量字段)
    │
    ▼ ① buildMetadata()  ← 丢 pmid/pmcid/arxivId/primaryCategory
IngestionMetadata
    │
    ├─ PDF path ──────▶ ② writeProjectedToSqlite call site 1 (Ingestion.ts:162)
    │                     ← 丢 10 字段
    │
    └─ Fulltext path ─▶ ③ runFullTextPath (IngestionPipeline.ts:371) ← 审计文档漏掉
                          ← 只传 7 字段，丢其他全部 (~15 字段)
                          │
                          ▼ ④ writeProjectedToSqlite call site 2 (Ingestion.ts:280)
                             ← 同 ②，但输入已被 ③ 截断
```

### 2.2 lookupCachedQuality 丢弃 IF/quartile

`lookupCachedQuality()` 已在写入时查询 `journal_quality_cache` 并返回 `{ tier, impactFactor, sciQuartile }`，但 `writeProjectedToSqlite` 只用了 `cachedQ.tier → sourceQuality`，`impactFactor`/`sciQuartile` 丢弃。

### 2.3 acquisitionTrace provider 命名

- fulltext 成功时 trace 存 `fulltext:https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12345/`（原始 URL）
- download 成功时 trace 存 `provider: "download"`（无 winning provider 信息）
- `resolvePdfUrl`/`resolvePdfUrlRace` 返回 `string | null`，provider 信息在函数内部丢弃

## 3. 设计决策

### 3.1 IF/quartile：写入时 cachedQ fallback vs 读取时 JOIN

之前决定（2026-04-25）是 JOIN at read time。代码探索发现 `lookupCachedQuality()` 已在写入时查了 cache 但丢弃了数据，只需 2 行改动即可用上。

**选择方案 A（写入时 cachedQ fallback）**，理由：
- `sourceQuality: cachedQ.tier` 已在用完全相同的模式
- IF/quartile 每年变一次（JCR 年度发布），写入时快照够用
- 2 行改动 vs 改所有读路径 + 测试 JOIN 性能
- 如需"easyScholar 刷新后 backfill"，两者不冲突

### 3.2 acquisitionTrace provider 归一化

**方案**：URL hostname 提取 + `resolvePdfUrl` 返回类型扩展。

- fulltext：`new URL(sourceUrl).hostname.replace(/^www\./, "")` → `fulltext:ncbi.nlm.nih.gov`
- download：`resolvePdfUrl`/`resolvePdfUrlRace` 返回 `ResolvedPdf { url, provider }` → 端到端传递至 `DownloadOutput.provider` → trace 存 `download:scihub`

### 3.3 ingestFromFullText 的 inline metadata type

替换为 `IngestionMetadata & { sourceUrl?: string }`，消除与 Zod schema 的重复定义。

## 4. 实施方案

### 修改清单（6 文件，+77 -56 行）

| # | 文件 | 修改 |
|---|------|------|
| 1 | `Types/Retrieval.ts` | IngestionMetadata +4 字段：pmid/pmcid/arxivId/primaryCategory |
| 2 | `AcquisitionPipeline.ts` | buildMetadata() +4 字段 + normalizeProviderUrl helper + trace 归一化 |
| 3 | `Ingestion.ts` | 两个 call site +10 字段 + cachedQ fallback (2行) + import IngestionMetadata + inline type 替换 |
| 4 | `IngestionPipeline.ts` | runFullTextPath: `{ ...input.metadata, sourceUrl }` 替代手工 7 字段 |
| 5 | `PdfSourceDispatch.ts` | `ResolvedPdf { url, provider }` 返回类型 + 所有 return 点更新 |
| 6 | `DownloadStep.ts` | `DownloadOutput.provider` + tryDownload 返回 `{ provider } | null` |

### acquisitionTrace 示例（修复前 vs 修复后）

```
// Before
[{ provider: "fulltext:https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12345/", success: true }]
[{ provider: "download", success: true }]

// After
[{ provider: "fulltext:ncbi.nlm.nih.gov", success: true }]
[{ provider: "download:unpaywall", success: true }]
```

## 5. 未修复项

- **Fallback 模式 PDF 下载级联 per-provider trace**：Fallback 模式的 `resolvePdfUrl` 依次尝试每个 provider，但失败的中间 provider 不会出现在 `acquisitionTrace` 中（只在日志里）。需要在 `resolvePdfUrl` 内部构建 trace 条目，改动较大，单独处理。
- **存量数据 backfill**：现有 works 表中 IF/quartile/metadata 字段仍为 null。需要 backfill job 或等 re-ingestion。
- **paperType 归一化**：不同 provider 使用不同命名法（article/review/journal-article/JournalArticle），需归一化层。已在 search-filter-gap-analysis 中追踪。

## 6. 信息来源

- **代码库**：`src/Services/Ingestion/Ingestion.ts`（writeProjectedToSqlite + lookupCachedQuality）、`src/Services/Ingestion/AcquisitionPipeline.ts`（buildMetadata + trace）、`src/Services/Online/PdfSourceDispatch.ts`（resolve 函数）
- **审计文档**：`docs/plans/2026-05-07-metadata-field-gap-audit.md`
- **历史决策**：2026-04-25 session — IF/quartile JOIN at read time（本次改为 write-time fallback）
