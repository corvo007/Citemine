# Chunk 质量修复设计文档

> 日期：2026-04-18
> 状态：**Stage 1+2 已实施（2026-04-22），Stage 3 待 reindex**
> 前置依赖：无（可独立实施）

## 1. 问题定义

CiteMine 的 retrieval_views（chunks）中存在大量垃圾内容，影响检索质量。Reranker 给垃圾 chunk 打中等分（因为包含相关关键词），挤掉真正的 evidence。此外，部分有价值的内容（图片、表格）因格式不匹配被错误地塞入 text chunk，丢失了结构化信息。

**成功标准**：垃圾 chunk 不出现在检索结果中，图片/表格走正确的处理管线。

## 2. 调研发现

### 2.1 数据库全量扫描

对 54,013 个 `lexical_text` chunks（551 篇论文）做了全量扫描，发现约 **24% 有不同程度的质量问题**，分为三类：

**Category A — 应删除（整块无价值）：~9,000 chunks / 16.7%**

| 类型 | 数量 | 体积 | 来源路径 |
|------|------|------|---------|
| Nature/Springer "Rights and permissions" 参考文献链接块（`[Article][CAS][PubMed][Google Scholar]`） | ~4,700 | 200-800 chars each | HTML |
| PDF OCR References section（`References:` 开头的完整引用列表） | 数十个 | 最大 **148KB** 单 chunk | PDF OCR |
| CSS/JS/Paywall 订阅 UI（Springer+ 定价、CSS 样式表、`dataLayer.push`） | ~50 | 45-117KB each | HTML paywall |
| 极短无内容 chunk（<50 chars，页码、学位论文元数据） | ~2,956 | <50 chars | PDF OCR |
| 重复 ≥5 次的 page headers/footers（"浙江大学硕士学位论文" ×74） | 864 | varies | PDF OCR + Online OCR |
| Publisher 推广（"How do we build trust in science?"） | 77 | <500 chars | HTML |
| 短 figure caption 重复为 text | 334 | <300 chars | PDF OCR |

**Category B — 非证据元数据（可检索但无 evidence 价值）：~1,200 chunks / 2.2%**

| 类型 | 数量 | 现有 filter 覆盖？ |
|------|------|------------------|
| Declarations / COI | 389 | 部分（标题匹配，混入正文的不匹配） |
| Author contributions (CRediT) | 179 | 部分 |
| Ethics / Informed consent | 145 | 否 |
| Funding / Acknowledgments | 129 | 部分 |
| Data availability | 116 | 否 |
| Author affiliations（短块） | 83 | 部分（仅 PubMed 格式） |
| Supplementary material listings | 87 | 否 |
| Abbreviation lists | 54 | 否 |

**Category C — 应走正确管线（有真实内容但格式错误）：~2,700 chunks / 5.0%**

| 类型 | 数量 | 根因 |
|------|------|------|
| 内嵌 `<div style>` HTML 标签 | 1,284 | OCR 输出 HTML 格式而非 Markdown |
| 内嵌 `<img src>` 图片引用 | 941 | 图片没下载，URL 混入 text chunk |
| 内嵌 `<table>` HTML 表格 | 497 | 表格没被识别为 table region |
| OCR 水印 URL（UCloud CDN 临时链接） | 290 | GLM-OCR 传空 imageMap |

### 2.2 已有过滤能力

当前过滤在两层运行，但覆盖不足：

**Ingestion 层（ObjectProjection.ts:34-36）**：
- `isLikelyHeading()` — 过滤 heading-only text chunk
- `isNonEvidenceSection()` — 过滤以 "References:"、"Keywords:"、"Acknowledgments:" 等标题开头的 chunk
- **缺口**：不匹配 Ethics、Data availability、Supplementary、个人简历等；不匹配参考文献条目（单条引用而非 section 标题）；无长度下限

**Retrieval 层（LocalRetrieval.ts:579-603）**：
- `filterShortChunks()` — 过滤 <30 chars 的 text chunk、空表格、heading
- **缺口**：同上

**PostProcessor（仅 LocalExtractor 路径）**：
- 跨页重复检测（>40% 页面出现 → 水印/header/footer）
- 同页 dedup
- **缺口**：Online OCR 路径（MinerU/PaddleOCR/GLM-OCR）完全不走 PostProcessor；40% 阈值过高漏掉章节页眉

### 2.3 业界方案

- **Grobid/S2ORC**：Layout-aware ML 模型在 PDF 行级别分离 `<listBibl>` 区域（F1 ~0.87-0.90）。CiteMine 不用 Grobid，无法直接借鉴
- **paper-qa**：依赖 Grobid 上游排除参考文献 + reranker 下游过滤低分 chunk。不做显式参考文献检测
- **Marker**：无 "Reference" 块类型，消费者自己过滤
- **实用结论**：无 layout 特征时，**density-based heuristic** 最可靠——单个 reference-like 行可能是正文引用，但一个 chunk 内 3+ 条 reference pattern → 强信号是参考文献列表

### 2.4 已有修复的覆盖确认

- **`MAX_PER_WORK = 2`**（`CandidateFusion.ts:4`）**已实施**——CLAUDE.md 中"建议 per-paper 上限 2 条"的描述过时，已从追踪列表移除
- **PostProcessor 跨页水印检测**（`PostProcessor.ts:172`）**已实施但仅覆盖 LocalExtractor 路径**——Online OCR 路径（MinerU/PaddleOCR/GLM-OCR）完全跳过

### 2.5 OCR Provider 路径追踪

追查 OCR provider 的数据流，发现三个关键 gap：

**三个 Online OCR provider 的 page 信息处理：**

| Provider | 有 per-page 数据？ | 传给 markdownToRegions 时 |
|----------|------------------|-------------------------|
| **PaddleOCR** | ✅ `pages[]` 数组 | `pages.map(p => p.markdownText).join("\n\n")` — page 边界丢失 |
| **GLM-OCR** | ✅ `result.pages` | `result.markdown` 是一整块 — page 边界丢失 |
| **MinerU** | ❌ ZIP 里是一个 markdown 文件 | 一整块，无 page 信息 |

**`MarkdownToRegions.ts` 的 pageNum 硬编码为 0**（line 22），从不递增。所有 region 都标记为 page 0。PostProcessor 的水印检测依赖 pageNum 分组统计，当所有 region 都是 page 0 时，40% 阈值永远不触发。

**GLM-OCR imageMap 为空**：`GlmOcr.ts:71` 传 `new Map()` 给 `markdownToRegions()`，但 GLM-OCR 的 fallback 路径（`convertToRegions`）已有 `downloadImage()` 函数（line 230），只是 markdown 优先路径没用。

> **2026-04-22 实施修正**：
> - **GLM-OCR `reference_content`**：2026-04-21 API 实测发现 `layout_details` 中 `native_label === "reference_content"` 标签**存在且有效**（Page 4 有 25 条、Page 5 有 22 条）。原结论"服务端 abandon 不返回"是针对 fallback 路径的 `SKIP_NATIVE_LABELS` 行为，不影响 markdown 路径读取 `layout_details`。
> - **MinerU `reference_list`**：2026-04-21 API 实测发现 `content_list_v2.json` 的 list 元素有 `list_type: "reference_list"` 标记。原结论"无参考文献类型标记"是基于 v1 格式和 markdown-only 分析。
> - **文本锚点分页可行**：两个 provider 的每页首元素文本在 markdown 中 `indexOf` 匹配率 100%（7/7 页），位置单调递增。

### 2.6 本地管线实测验证

对两篇中文学位论文分别用 MuPDF 和 LocalExtractor 进行验证：

**MuPDF 文字提取质量测试：**

| 论文 | 年份 | 页数 | Avg chars/page | LocalExtractor preflight（阈值 500） |
|------|------|------|---------------|-----------------------------------|
| 米尔贝肟咀嚼片 | 2021 | 86 | **494** | ❌ FAIL（差 6 chars） → 降级 Online OCR |
| 聚丙烯酸树脂水分散体 | 2006 | 91 | **183**（SimSun 未嵌入） | ❌ FAIL → 降级 Online OCR |

**关键发现：所有本地中文学位论文都因 preflight 阈值（500 chars/page）被拒，降级到 Online OCR → 跳过 PostProcessor → 产生大量重复 chunk。** 米尔贝肟那篇仅差 6 个字符就通过了，属于边界误拒。

**临时降低 preflight 阈值后的 LocalExtractor 处理结果：**

| 论文 | 总 regions | 重复 text regions | 短 chunk (<50) | PostProcessor 效果 |
|------|-----------|-----------------|---------------|-------------------|
| 聚丙烯酸树脂（2006） | 812（721 text / 48 img / 43 table） | 4 个 2x 重复 | 450 | ✅ 水印检测有效 |
| 米尔贝肟（2021） | 568（485 text / 20 img / 63 table） | 15x 第四章 + 3x 第五章 | 169 | ⚠ 部分有效 |

**PostProcessor 水印检测的漏洞**：MuPDF 把页眉和章节标题合并成一行（如 `"浙江大学硕士学位论文第四章关键质量指标建立及检测方法验证"`），这个组合只在第四章的页面出现（15/85 = 17.6%），低于 40% 阈值。纯页眉（"浙江大学硕士学位论文" 单独一行）被正确过滤。

## 3. 设计讨论过程

### 3.1 初始假设 vs 数据驱动修正

初始假设是"问题集中在 PDF OCR 路径"（参考文献条目、版权声明混入 evidence）。数据库全量扫描后发现 **HTML 提取路径才是最大垃圾来源**：
- Nature "Rights and permissions" 参考文献链接：~4,700 chunks（4.4%）
- CSS/JS 污染：单个 chunk 最大 117KB
- PDF OCR 参考文献条目反而只有 88 个

这颠倒了修复优先级。

### 3.2 Category C 的处理策略

最初将 Category C（HTML 标签污染）归类为"应清洗而非删除"——strip HTML tags 保留文本内容。

**用户洞察**："内嵌 `<table>` HTML 表格应该走现有的表格管线"、"`<img>` 图片应该下载并嵌入，进入现有图片处理流程"。这改变了修复策略：不是在错误的管线里打补丁（strip tags），而是让数据走正确的管线。

修正后的策略：在 `MarkdownToRegions.ts` 中识别 HTML `<table>` → 创建 table region（走 table_row + structure_summary views），识别 HTML `<img>` → 下载图片 + 创建 image region（走 visual_embedding + keywords views）。**暂缓实施（Fix 3），等 reindex 机制完成后统一处理。**

### 3.3 OCR 水印 URL 的根因

290 个 chunk 包含 `maas-watermark-prod-new.cn-wlcb.ufileos.com` 域名的临时图片 URL。追查发现根因是 **GLM-OCR（`GlmOcr.ts:71`）传了空 `new Map()` 作为 imageMap**——图片完全没有下载和映射。GLM-OCR 的 fallback 路径已有 `downloadImage()` 函数可复用。这些 URL 带 token 和过期时间，过期后变成死链。

### 3.4 重复 chunk 的过滤层选择

用户提问："每入库一个 chunk 都要查一次库吗？"

分析后发现不需要查库——重复 chunk 都在同一篇论文内（OCR 每页重复的 page header/footer），而同一篇论文的所有 regions 是一次性传入 `projectRegions()` 的，可以在内存中用 `Set<contentHash>` 去重。

根因修复：让 Online OCR 路径也走 PostProcessor 的跨页水印检测。目前 `postProcessRegions()` 只在 `LocalExtractor.ts:721` 调用，Online OCR 路径完全跳过。

**用户确认**："放进 OCR 里面，我记得我们好像已经有了类似的后处理"——验证后确认机制已有但覆盖不全面。追查发现 **所有中文学位论文因 preflight 阈值被 LocalExtractor 拒绝，降级到 Online OCR，PostProcessor 从未运行**。

### 3.5 非证据 chunk 的过滤层选择

用户提问："在检索的时候过滤 COI/Ethics/Funding 是不是太晚了，可以在入库的时候就过滤吗？"

确认 `ObjectProjection.ts:34-36` 已经在入库时调用 `isNonEvidenceSection()`，只是 pattern 不够全面。修复只需扩展 `ChunkFilter.ts` 的 regex，不需要改 ObjectProjection 的逻辑。同时在 ObjectProjection 加一个 text region 的长度下限。

### 3.6 空行规范化

数据库扫描发现 2,341 个 chunk 有 3+ 连续空行，180 个 chunk 空白占比 >50%。但总体浪费量不大（8.6KB）。结论：附加到 MarkdownToRegions 改进中，`\n\n\n+` 压缩为 `\n\n`，不作为独立修复项。

### 3.7 水印检测阈值调优

PostProcessor 的跨页重复阈值 40% 过高，漏掉了章节页眉（"浙江大学硕士学位论文第四章..." 仅出现在 15/85 = 17.6% 的页面）。

**阈值分析**：学术文献中跨页重复的文本只有页眉/页脚/水印，合法正文几乎不会跨页重复。

| 论文页数 | 15% 阈值 | 绝对最低 3 页 | 实际生效 | 需重复比例 |
|---------|---------|-------------|---------|----------|
| 10 页 | 1.5 → 2 页 | 3 页 | **3 页** | **30%** |
| 15 页 | 2.25 → 3 页 | 3 页 | **3 页** | **20%** |
| 20 页 | 3 → 4 页 | 3 页 | **4 页** | **20%** |
| 50 页 | 7.5 → 8 页 | 3 页 | **8 页** | **16%** |
| 85 页 | 12.75 → 13 页 | 3 页 | **13 页** | **15%** |

**结论**：降到 15% + 绝对最低 3 页。短论文（10 页）有效阈值为 30%（更保守），长论文（85 页）有效阈值为 15%（更激进）。这个渐进特性恰好匹配需求。

更理想的方案是前缀检测（识别共享前缀 "浙江大学硕士学位论文" 并去除所有包含该前缀的行），但实现复杂度更高，放 v2。

### 3.8 Markdown + 元数据结合策略

用户提问："为什么我们要直接处理 markdown 呢，能不能结合元数据和 markdown 呢？"

追查发现三个 Online OCR provider **都同时返回** markdown 和结构化元数据，但当前代码只用 markdown，丢弃全部元数据：
- **PaddleOCR**：`pages[]` 数组，每页有 `markdownText` + `prunedResult`（24 种 block label）。Fallback 路径已过滤 `reference_content`（line 196: `return null`），但 markdown 路径跳过
- **GLM-OCR**：`md_results` + `layout_details`（25 种 native_label）同时返回，非 fallback 关系。Fallback 路径已跳过 `reference_content`（`SKIP_NATIVE_LABELS`），但 markdown 路径跳过
- **MinerU**：ZIP 里有 `.md` + `_content_list.json`（`page_idx` + `type` + `sub_type`，含 `ref_text` 参考文献标记）。当前只提取 `.md` 和图片

**核心洞察**：不是"选 markdown 还是选结构化数据"，而是两者结合——**用 markdown 的文本质量 + 元数据的结构信息**。

实现方式：不改 `markdownToRegions` 的文本处理逻辑，在 provider 层用元数据做两件事：(1) 赋正确 pageNum，(2) 过滤已知非证据内容（参考文献/header/footer）。

用户追问："那本地管线需要增强吗？"——确认 LocalExtractor 已有正确 pageNum + `Abandon` label 过滤 + PostProcessor，不需要元数据增强。DocLayout-YOLO 没有 `reference_content` 标签，参考文献过滤由 Fix 5（ChunkFilter）在下游统一覆盖所有管线。

### 3.9 LocalExtractor preflight 阈值调优

`LocalExtractor.ts:473` 的 `sampleAvgChars < 500` 阈值过高，导致能提取大部分文字的 PDF（如 494 chars/page）被误拒。

| 阈值 | 米尔贝肟(494) | 聚丙烯酸(183) | 适用场景 |
|------|-------------|-------------|---------|
| 500（当前） | ❌ 拒绝 | ❌ 拒绝 | 过于保守 |
| **300** | **✅ 通过** | **❌ 拒绝** | 区分"基本能用"和"质量太差" |
| 100 | ✅ 通过 | ✅ 通过 | 聚丙烯酸字体未嵌入，强行跑质量差 |

**结论**：降到 300。真正的扫描件接近 0 chars/page，字体损坏的老 PDF 通常 100-200，正常 PDF 一般 500+。300 能有效区分。

另外可优化：取前 3 页的中位数或去掉最低值（封面/空白页拉低平均值），但这个改动放 v2。

## 4. 设计方案

### 五条修复（Fix 3 暂缓）

#### Fix 1：OCR 元数据增强 — Markdown + 结构化数据结合

**目标**：三个 Online OCR provider 都有丰富的结构化元数据（页码、内容类型、参考文献标记），但当前全部走 markdown 优先路径丢失了这些信息。Fix 1 让 markdown 路径利用元数据实现精确分页和内容过滤，同时调优相关阈值。

**设计原则**：用 markdown 的文本质量 + 元数据的结构信息。不改 `markdownToRegions` 的文本处理逻辑，在 provider 层用元数据增强输出。

**各 Provider 元数据能力（2026-04-18 API 实测验证）：**

| 能力 | PaddleOCR | GLM-OCR | MinerU | LocalExtractor |
|------|-----------|---------|--------|---------------|
| 页码 | ✅ `layoutParsingResults[]` 天然 per-page | ✅ `layout_details[][]` 按页分组 | ✅ `content_list_v2.json` key=页码 | ✅ 已有 |
| 参考文献 | ✅ `block_label: "reference_content"`（**可用，实测确认**） | ✅ `native_label: "reference_content"`（**2026-04-21 实测确认，layout_details 中可用**） | ✅ `list_type: "reference_list"`（**2026-04-21 实测确认，v2 格式**） | ❌ 靠 Fix 5 |
| Header/Footer | ✅ `header`/`footer` 在 `markdown_ignore_labels`（markdown 已排除） | ✅ 服务端 abandon（不返回） | ✅ `page_header`/`page_footer`/`page_number` 类型 | ✅ `Abandon` label |
| 致谢/版权等 | ❌ 不区分 | ❌ 不区分 | ❌ 不区分 | ❌ 靠 Fix 5 |

**1a. PaddleOCR — 逐页处理（最简单，零对齐问题）**

2026-04-18 API 实测确认：响应结构为 `result.layoutParsingResults[]`，每页有 `markdown.text`（per-page markdown）+ `prunedResult.parsing_res_list[]`（结构化 blocks，每个 block 有 `block_label`）。

实测发现 `reference_content` 标签存在且有效（Page 15 有 2 个 reference_content blocks），但 **不在 `markdown_ignore_labels` 列表里**——markdown 中仍包含参考文献文本。需要在 Fix 1a 中手动过滤。

```typescript
// 现在：pages.map(p => p.markdown.text).join("\n\n") → 一整块，page 边界丢失
// 改为：逐页处理，保留 page 边界
const allRegions: ContentRegion[] = [];
for (const [pageNum, page] of pages.entries()) {
  // 从 blocks 构建 skip set（reference_content 的文本）
  const skipTexts = new Set<string>();
  for (const block of page.prunedResult.parsing_res_list) {
    if (block.block_label === "reference_content") {
      skipTexts.add(block.block_content.trim());
    }
  }
  const pageRegions = markdownToRegions(page.markdown.text, imageMap);
  for (const r of pageRegions) r.pageNum = pageNum;
  // 过滤匹配 skipTexts 的 regions
  allRegions.push(...pageRegions.filter(r => !skipTexts.has(r.content.trim())));
}
return postProcessRegions(allRegions, pages.length, 595);
```

估计改动：~20 行。不需要文本对齐，page 边界天然精确，reference_content 精确过滤。

> **2026-04-22 实际实施方案（三个 provider 统一）**：
>
> 原计划 PaddleOCR 逐页调 `markdownToRegions`，GLM-OCR/MinerU 用不同的对齐策略。实际实施中统一为**一个方案**：
>
> 1. **整块 markdown 一次调 `markdownToRegions()`**——保留跨页段落的完整性
> 2. **文本锚点分页**：从元数据提取每页第一个 text 元素的内容（前 50 字符），在 markdown 中 `indexOf` 找到位置作为页边界，然后按边界给 region 赋 pageNum
> 3. **参考文献元数据过滤**：三个 provider 都有参考文献标记（PaddleOCR `reference_content`、GLM-OCR `native_label`、MinerU `reference_list`），在 provider 层用 50-char 前缀匹配过滤
> 4. 调 `postProcessOnlineRegions()`（PostProcessor 拆分后的 online 版本，跳过 paraSplit/assembleTexts/removeLineNumbers）
>
> **关键架构变更：删除了 PaddleOCR 和 GLM-OCR 的 fallback 路径**（`convertToRegions`/`parseBlocksForPage`/`blockLabelToType` 等 ~160 行）。API 保证返回 markdown，两条路径是不必要的复杂度。图片下载从 fallback 路径搬到 markdown 路径。
>
> 共享逻辑提取到 `src/Lib/OcrMetadataAnnotator.ts`（`annotateWithMetadata()`），三个 provider 各自提取 anchors/refSnippets，调用统一函数标注。
>
> 文本锚点方案经 2026-04-21 API 实测验证：GLM-OCR 7/7 页匹配、MinerU 7/7 页匹配，位置单调递增。

**1b. GLM-OCR — ~~pageCount 提取 + 顺序对齐~~ 统一方案**

2026-04-18 API 实测确认：API 同时返回 `md_results` 和 `layout_details`（非 fallback 关系）。`layout_details` 是 `LayoutElement[][]`，外层按页分组，每个元素有 `native_label`。

~~**但 `reference_content` 的 native_label 在服务端被 abandon 不返回**~~——**2026-04-21 修正**：`layout_details` 中 `reference_content` 标签**存在且有效**（Page 4 有 25 条、Page 5 有 22 条）。原结论错误，是基于 fallback 路径的 `SKIP_NATIVE_LABELS` 行为推断的。实际实施中 GLM-OCR 的元数据**可以用于参考文献过滤**。

实施方案：见上方统一方案。额外改动：markdown 路径新增图片下载（扫描 `<img src>` 和 `![]()` 并调 `downloadImage()`），解决 Fix 2。

**1c. MinerU — ~~仅 pageCount~~ content_list_v2.json 完整利用**

2026-04-18 API 实测确认：ZIP 里有两个 content_list 文件：
- `*_content_list.json`（v1，平坦数组，字段为 `page_idx`/`type`/`text`）
- `content_list_v2.json`（v2，**按页分组的二维数组**，key = 页码，每页是元素数组）

v2 格式更简单——**顶层 key 就是页码**，不需要解析 page_idx 字段：

```typescript
// 1. 从 ZIP 多提取 content_list_v2.json
const clv2Key = Object.keys(files).find(n => n.includes('content_list_v2'));
const clv2 = JSON.parse(decode(files[clv2Key]));  // { "0": [...], "1": [...], ..., "15": [...] }

// 2. pageCount 直接取 keys
const pageCount = Object.keys(clv2).length;  // 16

// 3. markdown 照常处理
const regions = markdownToRegions(markdown, imageMap);

// 4. postProcessRegions(regions, pageCount, 595)
```

~~MinerU 的 content_list_v2 **没有参考文献标记**~~——**2026-04-21 修正**：v2 格式有 `list_type: "reference_list"` 标记，可用于精确过滤参考文献。v2 还有 `page_header`/`page_footer`/`page_number` 类型。

实施方案：见上方统一方案。ZIP 多提取 `content_list_v2.json`，解析嵌套 content 对象提取文本锚点和 reference_list。

**1d. LocalExtractor — 仅阈值调优（不需要元数据增强）**

LocalExtractor 已有正确的 pageNum（MuPDF 逐页处理）+ Abandon label 过滤 + PostProcessor 水印检测。DocLayout-YOLO 没有 `reference_content` 标签，参考文献/非证据过滤由 Fix 5 在下游统一处理。

改动：
- 水印检测阈值 40% → 15%：`PostProcessor.ts:201` → `const threshold = pageCount * 0.15`，同时确保绝对最低 3 页（`pages.size >= 3 && pages.size > threshold`）
- Preflight 阈值 500 → 300：`LocalExtractor.ts:473` → `if (sampleAvgChars < 300)`

**影响**：消除 864 个重复 chunk + Online OCR 路径获得参考文献/header/footer 元数据过滤；更多中文 PDF 走 LocalExtractor。

**附带**：空行规范化（`\n\n\n+` → `\n\n`）在 PostProcessor 或各 provider 输出时处理。

#### Fix 2：GLM-OCR 图片下载 + imageMap 填充 — ✅ 已实施（2026-04-22）

**目标**：GLM-OCR 返回的图片 URL 不再混入 text chunk，而是下载到本地走 image pipeline。

**实际方案**：合并到 Fix 1 的 fallback 删除中。删除 fallback 路径后，图片下载逻辑搬到 markdown 路径：`markdownToRegions()` 之前扫描 markdown 中的 `<img src>` 和 `![]()` URL，调 `downloadImage()` 下载到本地，填充 imageMap。

**影响**：290 个 OCR 水印 URL chunk → 正确的 image region + visual_embedding view。

#### Fix 3：MarkdownToRegions 识别 HTML img/table — 暂缓

**状态**：等 reindex 机制实现后统一处理。

**理由**：Fix 3 修改的是 ingestion 管线中的 region 类型路由，已入库的 ~1,400 个 HTML 污染 chunk 需要 reindex 才能受益。不如等 reindex 机制完成后一起实施+验证。

**目标**：OCR 返回 HTML 格式的 `<table>` 和 `<img>` 时，创建对应的 table/image region 而非 text region。

**方案（待实施）**：在 `MarkdownToRegions.ts` 的逐行解析中：
1. 检测 `<table` 开始 → 收集到 `</table>` → 创建 `type: "table"` region
2. 检测独立 `<img src="...">` 行 → 创建 `type: "image"` region（imagePath 从 imageMap 查找）
3. 对剩余 text region 中内嵌的 `<div style>` 等标签做 strip（清洗，不是路由）
4. 空行规范化（`\n\n\n+` → `\n\n`）

#### Fix 4：HTML 提取路径清理 — ✅ 已实施（2026-04-22）

**目标**：从 HTML 提取路径消除 Nature 参考文献块和 CSS/JS 垃圾。

**实际方案（与原计划有差异）**：

**4a. `HtmlContentExtractor.ts` — Defuddle 之前只 strip `<style>`，不做 `<script>` 和 `section[data-title]`**

原计划同时 strip style + script。实施中发现 DOM 安全问题：
- **`<script>` 正则不安全**：JS 字符串字面量中常有 `</script>` 导致正则提前终止，留下孤儿闭合标签破坏 DOM 树。Defuddle/linkedom 本身已忽略 `<script>` textContent，无需预清理。
- **`section[data-title]` 正则不安全**：Nature HTML 有嵌套 `<section>`，lazy `[\s\S]*?</section>` 匹配到内层闭合标签就停，破坏外层 DOM 结构。

最终 Layer 1+2 只做 `<style>` strip（CSS 不会包含 `</style>` 字面量，安全）。Layer 3 EXTRACT_FN 用 DOM API 处理（见 4b）。

~~原方案~~:
- ~~`HtmlContentExtractor.ts`：`html = html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<script[\s\S]*?<\/script>/gi, '')`~~
- ~~`HtmlExtractor.ts` EXTRACT_FN：`var styles = bodyEl.querySelectorAll('style, script'); ...`~~

**4b. `HtmlExtractor.ts` EXTRACT_FN — 添加 style/script DOM 移除 + Nature/Springer 非正文 section removal**

> 2026-04-22 实施：EXTRACT_FN 在 junk removal 前加 `bodyEl.querySelectorAll('style, script').remove()`，然后在 junk selector 列表加 Nature selectors + ID/class selectors。DOM API 正确处理嵌套，无 regex 安全问题。

2026-04-18 浏览器验证确认：Nature/Springer/BMC 统一用 `section[data-title]` 标记所有 section。以下 selector 需加入 EXTRACT_FN removal list：

```
// Nature/Springer/BMC — section[data-title] 统一标记
section[data-title="References"],
section[data-title="Rights and permissions"],
section[data-title="Acknowledgements"],
section[data-title="Author information"],
section[data-title="Ethics declarations"],
section[data-title="Additional information"],
section[data-title="Supplementary information"],
section[data-title="About this article"],
section[data-title="Inline Recommendations"],
section[data-title="Similar content being viewed by others"],
section[data-title="Further reading"],
// Nature/Springer ID/class selectors
#rightslink-section,
.sprcom-buybox-articleDarwin,
.c-article-access-provider,
.c-article-metrics,
.c-article-footer,
#article-comments-section
```

**其他出版商不需要 DOM 级 selector**（2026-04-18 Playwright 逐一验证）：Frontiers、MDPI、Wiley、PLOS、PMC、Taylor & Francis、ACS、RSC、Elsevier 的非正文 section 都使用标准 heading 文本（"References"、"Acknowledgments" 等），Fix 5 的 `isNonEvidenceSection()` 文本 pattern 足以覆盖。只有 Nature/Springer 的参考文献链接块包含学术关键词（作者名、论文标题、DOI），文本 pattern 无法区分，必须用 DOM selector 删除。

**影响**：~4,850 个 Nature 参考文献 + CSS/JS chunk。

#### Fix 5：通用 chunk 过滤扩展（Ingestion 层） — ✅ 已实施（2026-04-22）

**目标**：扩展 ingestion 阶段的过滤能力，覆盖 Category A 剩余 + Category B。所有过滤在 `ObjectProjection.ts` 入库时执行（非 retrieval 时），Retrieval 层仅作兜底（处理已入库的旧数据）。

**方案**：

**5a. 扩展 `ChunkFilter.ts` 的 `isNonEvidenceSection()` regex**

新增 pattern（加入现有 `NON_EVIDENCE_RE`）：
- `Ethical?\s*(?:approval|clearance|statement)`
- `Ethics\s*Committee`
- `Informed\s*consent`
- `Code\s*(?:Availability|Sharing)`、`代码可用性`
- `Supplementary\s*(?:Material|Information|Methods|Tables|Figures)`、`补充资料`
- `Appendix`
- `个人简历`

现有的 `Author\s*(?:Contributions?|Info)` 已覆盖 CRediT 格式。

**5b. 参考文献 density heuristic — 新函数 `isReferenceContent()`**

检测 chunk 内是否高密度包含引用条目 pattern：
```
/^\s*(?:\[\d+\]|\(\d+\))/m               — [1]... 或 (1)...
/[A-Z][a-z]+(?:\s+et\s+al\.?)?,?\s+\d{4}/ — Smith, 2020 / Smith et al., 2020
/10\.\d{4,9}\/[^\s]+/                      — DOI
```
三重信号 + 密度阈值（≥60% 的行匹配引用 pattern → 判定为参考文献）。

在 `ObjectProjection.ts` 的 ingestion 阶段调用。`LocalRetrieval.ts` 保留现有过滤作为兜底。

**误杀分析**：~~方法描述中的编号步骤不匹配（无 author-year 格式）~~；正文内联引用是稀疏的（"Smith [1] showed..."），不会达到 60% 密度；含大量引用的综述正文以完整句子为主，不是 "Author, Year. Title. Journal" 格式。

> **2026-04-22 review 修复**：原分析对 Methods 编号步骤的判断有误——`(1) Centrifuge at...` 这类格式会被 `NUMBERED_CITE_RE` 匹配，如果 Methods 有 8 个编号步骤则 100% 匹配导致误杀。修复：`NUMBERED_CITE_RE` 匹配的行必须同时包含 4 位年份 + 大写字母开头的词（引用特征），否则不计入密度。这排除了纯编号步骤。

**5c. `ObjectProjection.ts` 加 text region 长度下限**

`region.type === "text" && ftsContent.length < 80` → 不创建 view。现有 retrieval 层有 30 chars 兜底，ingestion 层用更高阈值（80）提前过滤短 stub chunk。

**影响**：~4,000 chunks（PDF refs ~88 + 短 chunk ~2,956 + 非证据 ~1,000）。

### 修复与问题类别的映射

| 修复 | Category A（删除） | Category B（非证据） | Category C（管线修正） |
|------|-------------------|---------------------|----------------------|
| Fix 1 水印共享化+阈值 | 864 重复 | — | — |
| Fix 2 GLM-OCR imageMap | — | — | 290 OCR URL |
| ~~Fix 3 HTML img/table~~ | — | — | ~~暂缓~~ |
| Fix 4 HTML 提取清理 | ~4,850 refs+CSS | — | — |
| Fix 5 过滤扩展 | ~3,100 refs+短 chunk | ~1,000 非证据 | — |
| **合计（不含 Fix 3）** | **~8,800** | **~1,000** | **290** |

### 关于已入库数据

本次修复针对 ingestion 管线。已入库的垃圾 chunk 需要重新入库才能清除。当前无 reindex 机制（`docs/plans/2026-04-10-reindex-handoff.md` 待设计），但 Retrieval 层的兜底过滤（Fix 5b 的 `isReferenceContent()` + 现有 `isNonEvidenceSection`）可以在查询时过滤掉旧数据中的部分垃圾。

## 5. 实施路线图

| 阶段 | 范围 | 估计改动 | 状态 |
|------|------|---------|------|
| **Stage 1** | Fix 4（HTML 提取清理）+ Fix 5（过滤扩展） | ~100 行 | ✅ 2026-04-22 完成 |
| **Stage 2** | Fix 1（元数据增强 + 阈值调优 + fallback 删除）+ Fix 2（GLM-OCR imageMap） | ~150 行新增，~160 行删除 | ✅ 2026-04-22 完成 |
| **Stage 3**（等 reindex） | Fix 3（HTML img/table 识别） | ~100 行 | ⏸ 待 reindex 机制 |

**实际改动文件**（Stage 1+2）：
- 新建：`src/Lib/OcrMetadataAnnotator.ts`（~85 行）
- 修改：`ChunkFilter.ts`、`ObjectProjection.ts`、`LocalRetrieval.ts`、`HtmlContentExtractor.ts`、`HtmlExtractor.ts`、`MarkdownToRegions.ts`、`PostProcessor.ts`、`PaddleOCR.ts`、`GlmOcr.ts`、`MinerU.ts`、`LocalExtractor.ts`、`ProviderRegistry.ts`
- 净改动：约 +150 行新增代码，-160 行删除（fallback 路径）

**验证（待执行）**：重新入库 1 篇 Nature 综述 + 1 篇中文学位论文 + 1 篇 GLM-OCR 论文，对比 chunk 数量和内容。

## 6. 开放问题

### 已解决

1. ~~**Nature DOM 结构确认**~~：2026-04-18 浏览器验证完成。`section[data-title]` 统一标记，selector 已写入 Fix 4b
2. ~~**GLM-OCR 图片格式多样性**~~：DB 验证 + API 实测确认：全部是 `<img src>` HTML 格式，零 `![]()` Markdown 格式
3. ~~**PaddleOCR 的 imageMap 是否完整**~~：DB 验证确认完整。10 个疑似 "markdown-http-img" 全是 Nature paywall "Access through your institution" 链接，不是 PaddleOCR 未解析图片
4. ~~**元数据对齐的鲁棒性**~~：GLM-OCR API 实测确认 `layout_details` 和 `md_results` 同源同序。~~`native_label` 对参考文献标记有限~~——**2026-04-21 修正**：`reference_content` 标签在 `layout_details` 中存在且有效，可用于过滤。最终方案用文本锚点（非双指针对齐），实测 7/7 页匹配
5. ~~**出版商 DOM 调查**~~：2026-04-18 用 Playwright + Chrome 逐一验证 13 家出版商（Nature/Springer/BMC/Frontiers/MDPI/Wiley/PLOS/PMC/Taylor&Francis/ACS/RSC/Elsevier）。结论：只有 Nature/Springer/BMC 需要 DOM 级 `section[data-title]` removal，其他出版商靠 Fix 5 文本 pattern 覆盖

### 待解决

1. **Reindex 策略**：已入库的垃圾 chunk 何时清除？等 reindex 机制实现后统一处理，还是手动删除特定论文重新入库？

### 实现变更后不再需要

- **前缀检测（Watermark v2）**：2026-10-29 用户澄清按实现变更后不再需要结案；提取与页眉页脚处理已改为 native docext + 版面标签 / 页边重复文本过滤，旧共享前缀检测方案退出待办。

### 已否决

- ~~**结构化数据路径**~~：直接用 `content_list.json`/`layout_details` 构建 ContentRegion[] 替代 markdown 路径。**否决原因**：OCR API 已返回 markdown（含段落合并 + 格式化），重建文本组装 = 复制 OCR 服务已有的能力（违反原则 #5）。当前"markdown + 元数据增强"方案已足够——用 markdown 的文本质量 + 元数据的 page_idx/type 标签，不造轮子
- ~~**Fallback 路径保留**~~：PaddleOCR/GLM-OCR 各有 ~80 行的 `convertToRegions` fallback（structured data → regions）。**2026-04-22 删除原因**：API 保证返回 markdown，fallback 从未触发且增加维护负担。fallback 路径的优点（正确 pageNum、reference_content 过滤、图片下载）全部搬到 markdown + 元数据标注方案中
- ~~**Regex 删除 HTML `<script>` 和 `<section>`**~~：原计划在 Layer 1+2 用正则预清理。**2026-04-22 否决原因**：`<script>` 内含 `</script>` 字面量导致正则提前终止留孤儿标签；嵌套 `<section>` 同理。Layer 3 DOM API 已覆盖，Fix 5 ChunkFilter 兜底

## 7. 信息来源

**数据库分析**：`data/app.db`，54,013 个 lexical_text chunks，551 篇论文，2026-04-18 全量扫描

**本地管线验证**：2 篇中文学位论文（2006/2021），MuPDF 文字提取质量测试 + LocalExtractor 全流程处理（临时降低 preflight 阈值）

**出版商 DOM 调查**（2026-04-18，Playwright + Chrome 浏览器验证）：Nature、Springer、Frontiers、MDPI、Wiley、PLOS、PMC、Taylor & Francis、ACS、RSC、Elsevier — 13 家出版商的非正文 section 标识方式和 CSS selector 确认

**OCR Provider API 实测**（2026-04-18，同一篇 16 页论文）：
- **PaddleOCR**：确认 `layoutParsingResults[]` per-page 结构、`reference_content` block_label 存在且有效、`markdown_ignore_labels` 不含 reference_content
- **GLM-OCR**：确认 `md_results` 和 `layout_details` 同时返回、同源同序、`native_label` 对参考文献标记的局限性（reference_content 被服务端 abandon）
- **MinerU**：确认 ZIP 含 `content_list_v2.json`（按页分组二维数组，key=页码）+ `_content_list.json`（v1 格式）、无参考文献类型标记

**业界方案**：
- [Grobid Segmentation Model](https://grobid.readthedocs.io/en/latest/training/segmentation/) — layout-aware ML 分段，F1 ~0.87-0.90
- [S2ORC / s2orc-doc2json](https://github.com/allenai/s2orc-doc2json) — 使用 Grobid 分离 bibliography
- [paper-qa](https://github.com/Future-House/paper-qa) — 依赖 Grobid + reranker 下游过滤
- [Marker](https://github.com/datalab-to/marker) — 无 Reference 块类型
- [Crossref DOI regex](https://www.crossref.org/blog/dois-and-matching-regular-expressions/)

**代码库**：
- `src/Lib/MarkdownToRegions.ts` — chunk 创建，只识别 Markdown 语法，pageNum 硬编码为 0
- `src/Lib/ObjectProjection.ts` — view 创建，ingestion 层过滤
- `src/Lib/ChunkFilter.ts` — `isLikelyHeading()` + `isNonEvidenceSection()`
- `src/Lib/CandidateFusion.ts` — `MAX_PER_WORK = 2`（已实施）
- `src/Providers/OCR/PostProcessor.ts:172` — 跨页水印检测（仅 LocalExtractor），阈值 40%
- `src/Providers/OCR/LocalExtractor.ts:453` — `join(cwd, pdfPath)` 绝对路径 bug；line 473 preflight 阈值 500
- `src/Providers/OCR/GlmOcr.ts:71` — 空 imageMap 根因；fallback 路径已有 `downloadImage()`
- `src/Providers/OCR/PaddleOCR.ts:42` — `pages.map().join("\n\n")` 丢失 page 边界
- `src/Providers/FullText/HtmlExtractor.ts` — EXTRACT_FN，无 style/script removal
- `src/Providers/FullText/HtmlContentExtractor.ts` — Defuddle 集成，无 pre-sanitization
- `src/Services/Retrieval/LocalRetrieval.ts:579-603` — retrieval 层过滤（兜底）

**用户领域知识**：
- "内嵌 `<table>` HTML 表格应该走现有的表格管线"——数据应走正确管线，不在错误管线里打补丁
- "OCR 水印 URL 应该下载图片并嵌入，进入现在图片的处理流程"——同上
- "在检索的时候过滤 COI/Ethics/Funding 太晚了，应该在入库时过滤"——ObjectProjection 已有 ingestion 层过滤，只需扩展 pattern
- "放进 OCR 里面，我们已经有了类似的后处理"——PostProcessor 机制已有但覆盖不全面
- preflight 拒绝阈值应降低——494 chars/page 的 PDF 不应被拒
- 水印检测阈值应降低——章节页眉（~17% 页面）需要被抓到
