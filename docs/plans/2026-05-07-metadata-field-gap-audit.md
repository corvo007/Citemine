# NormalizedPaper → DB 数据丢弃审计

> 日期：2026-05-07
> 状态：审计完成，待实施
> 原则依据：CLAUDE.md 第一原则 #13「外部数据先全收，再按需用——丢弃数据的隐性成本是额外的网络往返」

## 1. 问题定义

搜索 provider 返回的 `NormalizedPaper` 包含丰富的元数据字段，但大部分在 `buildMetadata()` → `writeProjectedToSqlite()` 链路中被丢弃。DB 中对应的列存在但始终为 NULL。每次下游需要这些字段时（前端展示、过滤器、DR 引用格式），要么额外发 API 请求恢复，要么功能缺失。

## 2. 三层数据丢失点

### Tier 1：`buildMetadata()` 丢弃（NormalizedPaper → IngestionMetadata）

`buildMetadata()` 位于 `src/Services/Ingestion/AcquisitionPipeline.ts:326`。
`IngestionMetadata` 由 `ingestionInputSchema.metadata` 定义（`src/Types/Retrieval.ts:135-167`）。

**已修复（2026-05-07）：** volume, issue, pages, paperType, isOpenAccess, publisher 已加入 `IngestionMetadata` schema 和 `buildMetadata()`。

**仍缺失：**

| NormalizedPaper 字段 | 来源 provider | 影响 |
|---|---|---|
| `pmid` | S2, PubMed, OpenAlex | PMC 全文获取需要额外 DOI→PMID 查询 |
| `pmcid` | S2, PubMed, OpenAlex | PMC 全文获取需要额外 DOI→PMCID 查询 |
| `arxivId` | S2, ArXiv | arXiv PDF/abstract 获取需要额外查询 |
| `primaryCategory` | S2, ArXiv | DB 有 `works.primaryCategory` 列但从不写入 |
| `quality.tier` | easyScholar 查询 | DB 有 `works.sourceQuality` 列但从不从此路径写入（仅 `journal_quality_cache` 有值）|
| `abstractFromProviders` | 去重/合并步骤 | 溯源信息丢失 |
| `fulltextUrlFromProviders` | 去重/合并步骤 | 溯源信息丢失 |

### Tier 2：`writeProjectedToSqlite()` 调用点丢弃（IngestionMetadata → workRow）

两个调用点（`src/Services/Ingestion/Ingestion.ts:162` PDF 路径和 `:280` fulltext 路径）构建 `workRow` 时遗漏了已在 IngestionMetadata 中存在的字段：

| 字段 | DB 列 | 状态 |
|---|---|---|
| `volume` | `works.volume` | IngestionMetadata 有，workRow 未传 |
| `issue` | `works.issue` | 同上 |
| `pages` | `works.pages` | 同上 |
| `paperType` | `works.paperType` | 同上 |
| `isOpenAccess` | `works.isOpenAccess` | 同上 |
| `publisher` | `works.publisher` | 同上 |
| `pmid` | `works.pmid` | IngestionMetadata 缺此字段 |
| `pmcid` | `works.pmcid` | IngestionMetadata 缺此字段 |
| `arxivId` | `works.arxivId` | IngestionMetadata 缺此字段 |
| `primaryCategory` | `works.primaryCategory` | IngestionMetadata 缺此字段 |

注：`writeProjectedToSqlite()` 的 `workRow` 参数类型本身声明了这些字段（`Ingestion.ts:370-405`），函数内部会正确写入——遗漏完全在调用侧。

### Tier 3：DB 列从未被任何路径填充

| 列 | 说明 |
|---|---|
| `works.sourceQuality` | `journalQuality.tier`（1-4）存在于 NormalizedPaper.quality 但不写入 works。`queryFilters.minSourceQuality` 过滤器引用此列，当前始终为空 |

## 3. 实施方案

### Step 1：扩展 IngestionMetadata schema（~10 行）

```typescript
// src/Types/Retrieval.ts — ingestionInputSchema.metadata 增加：
pmid: z.string().optional(),
pmcid: z.string().optional(),
arxivId: z.string().optional(),
primaryCategory: z.string().optional(),
```

### Step 2：扩展 buildMetadata()（~5 行）

```typescript
// src/Services/Ingestion/AcquisitionPipeline.ts — buildMetadata() 增加：
pmid: paper.pmid ?? undefined,
pmcid: paper.pmcid ?? undefined,
arxivId: paper.arxivId ?? undefined,
primaryCategory: paper.primaryCategory ?? undefined,
```

### Step 3：两个 writeProjectedToSqlite 调用点补全字段（~20 行 × 2）

在 `Ingestion.ts:162` 和 `:280` 的 workRow 对象中添加所有缺失字段。

### Step 4：sourceQuality 写入（~3 行）

在 writeProjectedToSqlite 的 workRow 中从 metadata 的 impactFactor/sciQuartile 推算 tier，或从 `journal_quality_cache` JOIN。

## 4. 影响评估

修复后的收益：
- **PMC 全文获取**：pmid/pmcid 已存，无需额外 DOI→PMID API 查询（每次省 ~500ms + 一次 API 调用）
- **arXiv 获取**：arxivId 已存，无需从 DOI 反查
- **前端期刊标签**：paperType/volume/issue/pages 可直接展示
- **搜索过滤器**：paperType + sourceQuality 过滤器可以生效（当前因字段为 NULL 无效）
- **DR 引用格式**：完整的 volume/issue/pages 信息
