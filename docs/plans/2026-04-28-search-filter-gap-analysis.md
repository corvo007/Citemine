# Search & Filter Gap Analysis

> 日期：2026-04-28
> 状态：审计完成，待实施
> 范围：全模式（快搜 / DR / CLI）通用

## 1. 现状总览

CiteMine 有两条搜索路径：`search_online`（跨 7 个学术数据库的在线搜索）和 `search_library`（本地库语义检索）。两者的过滤能力严重不对称。

### 1.1 Online 搜索过滤（`search_online` → `applyMetadataFilters`）

| 过滤维度 | 状态 | 说明 |
|---------|------|------|
| `minYear` / `maxYear` | ✅ 已实现 | |
| `minCitationCount` | ✅ 已实现 | |
| `excludeRetracted` | ✅ 已实现 | |
| `minSourceQuality`（粗粒度 tier 1-4） | ✅ 已实现 | 需要 quality enrichment 先跑 |
| `minImpactFactor`（easyScholar） | ✅ 已实现 | 带 tier 降级 fallback |
| `maxSciQuartile` | ✅ 已实现 | 带 tier 降级 fallback |
| `excludeWarned`（中科院预警） | ✅ 已实现 | |
| **`paperType` 过滤** | ❌ 缺失 | 字段存在但 queryFiltersSchema 没定义 |
| **`language` 过滤** | ❌ 缺失 | 字段存在但 queryFiltersSchema 没定义 |
| **`isOpenAccess` 过滤** | ❌ 缺失 | 字段存在但 queryFiltersSchema 没定义 |

### 1.2 本地库搜索过滤（`search_library`）

| 过滤维度 | 状态 | 说明 |
|---------|------|------|
| 语义查询 | ✅ | `query` 参数 |
| 论文范围限定 | ✅ | `paperIds` 参数 |
| 结果数量 | ✅ | `topK` 参数 |
| **年份过滤** | ❌ 缺失 | |
| **期刊质量过滤** | ❌ 缺失 | |
| **paperType 过滤** | ❌ 缺失 | |
| **语言过滤** | ❌ 缺失 | |

### 1.3 DR Agent 工具参数

| 工具 | 可用过滤 | 缺失 |
|------|---------|------|
| `search_online` | `filters: QueryFilters`（年份/引用/质量） | paperType / language / OA |
| `search_library` | `paperIds`（范围限定） | 年份 / 质量 / paperType / language |
| `get_references` | `direction` / `limit` | 无过滤 |
| `find_similar` | `limit` | 无过滤 |

### 1.4 `search_online` 的幽灵参数

两个参数在 schema 中定义但执行时完全忽略：
- `databases: string[]` — 定义了但 `executeSearchOnline` 不读它（provider 选择走 `filterProvidersByDomain`）
- `maxResultsPerQuery: number` — 定义了但硬编码为 `DR_MAX_SEARCH_RESULTS = 40`

LLM 看到这些参数以为可以控制，实际无效。

## 2. `paperType` 字段现状

### 2.1 各 Provider 的值（未归一化）

| Provider | 来源字段 | 输出示例 | 格式 |
|---------|---------|---------|------|
| ArXiv | 硬编码 | `"preprint"` | 固定 |
| Semantic Scholar | `publicationTypes[0]` | `"JournalArticle"` / `"Review"` / `"Conference"` | PascalCase |
| OpenAlex | `type` | `"article"` / `"review"` / `"preprint"` / `"dataset"` | lowercase |
| PubMed (Europe PMC) | `pubType` | `"Journal Article"` / `"Review"` / `"Clinical Trial"` | MEDLINE 词汇，带空格 |
| CrossRef | `type` | `"journal-article"` / `"proceedings-article"` / `"posted-content"` | 连字符 |
| CORE | — | `undefined`（未设置） | — |

**同一概念，5 种写法**：期刊论文 = `"JournalArticle"` (S2) / `"article"` (OA) / `"Journal Article"` (PubMed) / `"journal-article"` (CrossRef)。没有归一化层。

### 2.2 paperType 目前的使用

- `paperQualityScore()`：`paperType === "preprint"` 时 quality score 下限 0.3 → **唯一的代码消费者**
- `formatCandidateList()`：显示标签（如 `[preprint]`）→ 只用于展示
- `applyMetadataFilters()`：**完全不用**
- `works.paper_type` 列：入库时写入，之后不读

### 2.3 建议的归一化 Taxonomy

| 归一化值 | 来源映射 |
|---------|---------|
| `article` | S2 "JournalArticle", OA "article", PubMed "Journal Article", CrossRef "journal-article" |
| `review` | S2 "Review", OA "review", PubMed "Review" |
| `preprint` | ArXiv (all), S2 "Preprint", OA "preprint", CrossRef "posted-content" |
| `conference` | S2 "Conference", OA "proceedings-article", CrossRef "proceedings-article" |
| `book-chapter` | OA "book-chapter", CrossRef "book-chapter" |
| `dataset` | OA "dataset", CrossRef "dataset" |
| `clinical-trial` | PubMed "Clinical Trial" |
| `editorial` | PubMed "Editorial", OA "editorial" |
| `letter` | PubMed "Letter", OA "letter" |
| `other` | 无法映射的 |

归一化函数放 `Lib/PaperTypeNormalize.ts`，在各 provider normalizer 中调用。

## 3. `language` 字段现状

- 已有 `Lib/LanguageNormalize.ts`（ISO 639-2/locale → ISO 639-1），2026-04-25 清理批实现
- PubMed / OpenAlex / CrossRef / CORE 都在 normalize 时调用 `resolveLanguage()`
- `works.language` 列有值
- **但没有过滤器使用它**

## 4. 排名管线中的质量信号

| 信号 | Online 排名 | 本地 Reranker | RRF 融合 |
|------|------------|-------------|---------|
| `sciQuartile` | ✅ 50% 权重 | ❌ 纯语义 | ❌ 纯排名 |
| `impactFactor` | ✅ 20% 权重 | ❌ | ❌ |
| `citationCount` | ✅ 30% 权重 | ❌ | ❌ |
| `paperType` | ⚠️ preprint floor 0.3 | ❌ | ❌ |
| `language` | ❌ | ❌ | ❌ |
| `isOpenAccess` | ❌ | ❌ | ❌ |

## 5. Gap 清单

### P0：paperType 归一化 + 过滤（影响 DR 报告质量）

1. 新建 `Lib/PaperTypeNormalize.ts`，定义归一化映射
2. 各 provider normalizer 调用归一化函数
3. `queryFiltersSchema` 新增 `includePaperTypes: string[]` / `excludePaperTypes: string[]`
4. `applyMetadataFilters` 读取并过滤
5. 默认值：全包含（不排除任何类型），UI 提供 toggle

### P1：search_library 增加过滤参数

1. `searchLibraryParamsSchema` 新增 `minYear` / `maxYear` / `excludePaperTypes` / `minCitationCount`
2. `executeSearchLibrary` 在语义检索结果上应用元数据过滤
3. DR Writer section agent 可以在搜索时过滤预印本或只搜 review articles

### P2：清理幽灵参数

1. `databases` 参数要么接入 `filterProvidersByDomain`，要么从 schema 删除
2. `maxResultsPerQuery` 要么传入 `searchOnly`，要么从 schema 删除
3. 避免 LLM 浪费 token 设置无效参数

### P3：language 过滤

1. `queryFiltersSchema` 新增 `languages: string[]`（ISO 639-1 codes）
2. `applyMetadataFilters` 读取 `p.language` 并过滤
3. 用例：用户只要英文论文，或排除中文论文

### P4（可选）：search_library 质量排序

本地 reranker 是纯语义的。可以在 rerank 后加一个轻量的 quality boost（乘以 quality score），让高质量论文在相同语义相关性下排更前。但这改变了本地检索的语义纯粹性，需要评估。

## 6. 实施建议

**P0（paperType 归一化 + 过滤）随前端一并实施**——前端需要 paperType toggle（"排除预印本"/"只看 review"），后端必须先归一化。

**P1（search_library 过滤）可以提前做**——DR Writer 的 section agent 如果能在搜索时指定 `excludePaperTypes: ["preprint"]`，报告质量会提升。但优先级低于 Writer Pipeline 的 E2E 验证。

**P2（幽灵参数清理）可以随时做**——纯删除或简单接线，不影响其他功能。

**P3（language 过滤）随前端实施**——后端代码已经就绪（language 字段已归一化和存储），只需加过滤器。
