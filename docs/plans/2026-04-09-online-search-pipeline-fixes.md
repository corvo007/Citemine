# Online Search Pipeline 修复设计文档

> 日期：2026-04-09
> 状态：设计完成，待实施
> 前置依赖：无（与前端开发并行）
> 来源：`docs/plans/2026-04-08-online-search-issues.md` 问题清单

## 1. 问题定义

Online search pipeline 有三个独立问题需修复：
1. **HTML 全文提取包含网页垃圾**（#2）：paywalled 论文走 HTML 路径时，nav/sidebar/订阅提示/推荐区混入 chunks，污染检索质量
2. **搜索 provider 不区分领域**（#3）：药学查询搜 arXiv 返回物理/CS 噪音论文，浪费下载配额
3. **旧 HtmlExtractor bug**（#2 附带）：`EXTRACT_FN` 找到 bodyEl 后直接遍历 h2/h3，不清理非正文元素

三者互相独立，可分别实施。#1 已修复（commit `079f3e7`，relevance gate）。

## 2. 调研发现

### 2.1 HTML 正文提取方案

**调研范围**：Defuddle、@mozilla/readability、Postlight Mercury、Turndown、node-html-markdown、linkedom/jsdom/happy-dom

**核心发现**：

| 库 | 版本 | 周下载 | Markdown | contentSelector | 数学 | 维护 |
|---|---|---|---|---|---|---|
| **Defuddle** | 0.15.0 | 25.7K | 内置（Turndown） | 有 | MathML→LaTeX | 活跃（Obsidian 团队，2026-03-31） |
| @mozilla/readability | 0.6.0 | 1.76M | 无 | 无 | 无 | 活跃（Mozilla） |
| Postlight Mercury | 2.2.3 | 19.8K | — | — | — | **废弃**（3.5 年无更新） |

Defuddle 的 `contentSelector` 是**定位机制 + 自动清理**：传入 CSS selector 后，找到内容根节点，仍运行完整清理管线（nav/footer 移除、link density 评分、pattern-based 清理）。当 extractor 提供 `contentSelector` 时自动降低过滤强度（`removeLowScoring: false`），避免误删学术内容。

**DOM 实现对比**（服务端 HTML 解析）：

| 库 | 速度 | 内存 | 备注 |
|---|---|---|---|
| **linkedom** | 3.44x faster than jsdom | 最低 | Defuddle PR #157/#166 验证 |
| happy-dom | 5-10x faster | 中 | 为测试优化 |
| jsdom | 基准 | 最高 | 大文档可 OOM |

**Benchmark 结果**（Scrapinghub + 14 工具对比研究）：启发式方法（Readability F1=0.861, Trafilatura F1=0.883）普遍优于神经网络方法。"Heuristic extractors perform the best and are most robust across the board, whereas the performance of large neural models is surprisingly bad — especially on the most complex pages."

**来源**：[Defuddle GitHub](https://github.com/kepano/defuddle), [Readability GitHub](https://github.com/mozilla/readability), [Content Extraction Algorithm Comparison](https://chuniversiteit.nl/papers/comparison-of-web-content-extraction-algorithms), [Scrapinghub Benchmark](https://github.com/scrapinghub/article-extraction-benchmark)

### 2.2 学术出版商 HTML 结构

项目已有 13 套 per-publisher CSS selectors（`src/Providers/FullText/selectors/`），覆盖 MDPI/PLOS/arXiv/PMC/Frontiers/BMC/Nature/Springer/ScienceDirect/Cell/Wiley/T&F/OUP/IEEE。

**通用模式**：大部分学术出版商使用语义 HTML5（`<article>`, `<section>`, `<h2>`/`<h3>` 层级）。正文容器常见 class：
- Nature: `div.c-article-body`
- Wiley: `div.article-body-section`
- T&F: `div.hlFld-Fulltext`
- OUP: `div.article-body`
- ar5iv: `div.ltx_page_main`（LaTeXML 生成，ARIA `role="doc-abstract"`）

**Schema.org/JSON-LD**：Google 要求 paywalled 内容用 `isAccessibleForFree: false` + `cssSelector: ".paywall"` 标记。OUP 使用 `ScholarlyArticle` JSON-LD。覆盖不均匀，不能作为主要识别手段。

**当前 bug 根因**：`HtmlExtractor.ts:208` 找到 `bodyEl`（可能是 `<main>` 或 `<article>`）后直接 `querySelectorAll("h2, h3")`，`<main>` 内的 nav/sidebar/推荐区的 h2/h3 和文本也被提取。

**来源**：项目 `src/Providers/FullText/selectors/*.ts`，[Google Paywalled Content Markup](https://developers.google.com/search/docs/appearance/structured-data/paywalled-content)

### 2.3 领域路由方案

**竞品做法**：
- **Undermind**：只搜 Semantic Scholar（225M），不做领域路由，靠迭代搜索 + GPT-4 分类
- **Elicit**：搜 S2 + OpenAlex + PubMed（合并去重 138M），全源并发，不做领域路由
- **PaperQA2**：不做在线搜索 provider 选择，用户手动提供论文
- **Noah AI**：Agent 模式可选 PubMed/ClinicalTrials/Drug Pipeline，**用户手动选**
- **结论：无竞品做自动领域路由**

**Provider 覆盖**：

| Provider | 覆盖领域 | 规模 | 不覆盖 |
|----------|---------|------|--------|
| Semantic Scholar | 全学科（聚合 PubMed/arXiv） | 225M | 人文覆盖较薄 |
| OpenAlex | 全学科 | 250M+ | — |
| CrossRef | 全学科（DOI 注册） | 150M+ | 预印本 |
| PubMed/MEDLINE | 生物医学+化学+药学+环境 | 38M | 物理/CS/数学/人文 |
| arXiv | CS/物理/数学/统计/经济/EE/定量生物 | 2.4M | **药学/化学/医学/人文** |
| bioRxiv | 生物学 | ~250K | 非生物领域 |
| medRxiv | 健康科学 | ~100K | 非健康领域 |
| CORE | 全学科（OA） | 431M 元数据 | 质量参差 |
| Google Scholar | 全学科 | 最大 | 反爬 |

**PROTAC 问题解释**："targeted"和"degradation"在药学指蛋白质靶向降解，在物理/CS 指信号衰减/攻击目标 — 经典跨领域词汇歧义。arXiv 上几乎没有 PROTAC 论文，但这些通用词匹配了大量无关论文。

**OpenAlex 分类 API**：4 域 / 26 场 / 254 子场 / ~4500 topic 的层级分类。可按 `topics.domain.id` 过滤 Works。对 provider 路由来说粒度过细。

**RAGRoute 论文**（2025, ACM MLSys Workshop）：轻量 neural classifier 做 federated search source selection，减少 77.5% 查询量，recall 95-99%。验证了概念可行性，但需要训练数据，对当前阶段过度工程。

**来源**：[Undermind Review PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC12352444/), [Elicit Sources](https://support.elicit.com/en/articles/553025), [PubMed About](https://pubmed.ncbi.nlm.nih.gov/about/), [arXiv Categories](https://arxiv.org/category_taxonomy), [RAGRoute](https://arxiv.org/abs/2502.19280)

## 3. 设计讨论过程

### 3.1 HTML 提取方案选型：Defuddle vs Readability

**选项**：(A) Defuddle + linkedom，(B) @mozilla/readability + Turndown

Defuddle 在所有维度优于 Readability：
- `contentSelector` + 自动清理管线 — 可直接复用现有 per-publisher body selectors
- 内置 Markdown 输出（ATX headings + GFM tables + math）— 省去 Turndown 依赖
- MathML/KaTeX → LaTeX 转换 — 学术公式直接可用
- linkedom 原生支持（PR #166），3.44x faster than jsdom
- 项目已是 `"type": "module"`，ESM 兼容无障碍

Readability 的优势是成熟度（1.76M 周下载 vs 25.7K），但 Defuddle 有 Obsidian 团队背书且活跃维护。

**结论：选择 Defuddle + linkedom。** 安装 `yarn add defuddle linkedom`。

### 3.2 提取路径架构：新路径 + 旧路径修复

**讨论要点**：是否新增轻量 HTTP 提取路径，还是只修复现有 Patchright 路径？

新增路径的理由：
- 大部分 OA 论文（PMC/MDPI/PLOS/Frontiers/BMC/ar5iv）的 HTML 不需要 JS 渲染
- HTTP fetch + Defuddle 比启动 Patchright 浏览器快一个数量级
- 浏览器资源昂贵（内存、并发限制），应只在必要时使用

但旧路径也必须修复 — 否则 Cloudflare/SPA 回退时仍然抓垃圾内容。修复方式：`EXTRACT_FN` 遍历 h2/h3 前加 `junk.remove()` 清理 nav/sidebar/推荐区。

**结论：两条路径都改。** 新路径作为主力（HTTP + Defuddle），旧路径作为兜底（Patchright + 垃圾清理）。

### 3.3 领域路由实现深度

**选项**：(A) Binary gate at 0.3 threshold，(B) Weight as fetchLimit multiplier，(C) Weight affects ranking

Option A 最简单，直接解决 PROTAC 问题（arXiv 权重 0.1 < 0.3 → 跳过）。"serendipity"担忧是多余的 — S2/OpenAlex 已索引 arXiv 内容，跳过 arXiv API 不丢信息。

Option B 保留了微弱的领域外 provider 信号（如 arXiv 对药学查询取 4 篇而非 40 篇），但增加复杂度且收益不明确。

Option C 过于复杂，不如在排序阶段用 reranker 处理。

**结论：Option A（binary gate at 0.3 threshold）。** 简单、直接解决问题。

### 3.4 Domain 分类粒度

7+1 类 broad taxonomy：`biomedical` / `life_sciences` / `chemistry` / `physics` / `cs_math` / `engineering` / `social_humanities` / `interdisciplinary`。

OpenAlex 的 4 域太粗（4 个类无法区分药学和 CS），4500 topic 太细（provider 路由不需要这么细的分辨率）。7 类正好映射到 provider 覆盖差异。

LLM 分类在这个粒度上高度可靠 — "PROTAC targeted protein degradation" 明确是 `biomedical`/`chemistry`，即使边界情况如"computational drug design"也能正确判断为 `interdisciplinary`。不需要 keyword fallback。

**结论：7+1 类 broad taxonomy，Planner 输出 `domain` 字段。**

## 4. 设计方案

### 4.1 HTML 全文提取改进

#### 4.1.1 新路径：Defuddle HTTP 提取

新建 `src/Lib/HtmlContentExtractor.ts`：

```typescript
import { Defuddle } from 'defuddle/node';

interface ExtractedContent {
  title: string;
  markdown: string;
  sections: Array<{ heading: string; text: string }>;
  wordCount: number;
}

export async function extractContentFromHtml(
  html: string,
  url: string,
  contentSelector?: string,
): Promise<ExtractedContent | null> {
  const result = await Defuddle(html, url, {
    markdown: true,
    contentSelector,
    removeHiddenElements: true,
  });

  if (result.wordCount < 200) return null;

  const sections = parseMarkdownSections(result.contentMarkdown ?? '');
  return {
    title: result.title ?? '',
    markdown: result.contentMarkdown ?? '',
    sections,
    wordCount: result.wordCount,
  };
}

/** Parse Markdown into heading-text sections */
function parseMarkdownSections(md: string): Array<{ heading: string; text: string }> {
  // Split by ## or ### headings, collect heading + body pairs
  const lines = md.split('\n');
  const sections: Array<{ heading: string; text: string }> = [];
  let currentHeading = '';
  let currentText: string[] = [];

  for (const line of lines) {
    const headingMatch = line.match(/^#{2,3}\s+(.+)/);
    if (headingMatch) {
      if (currentHeading && currentText.length > 0) {
        const text = currentText.join('\n').trim();
        if (text.length > 50) sections.push({ heading: currentHeading, text });
      }
      currentHeading = headingMatch[1].trim();
      currentText = [];
    } else {
      currentText.push(line);
    }
  }
  // Last section
  if (currentHeading && currentText.length > 0) {
    const text = currentText.join('\n').trim();
    if (text.length > 50) sections.push({ heading: currentHeading, text });
  }

  return sections;
}
```

#### 4.1.2 集成到 FullTextExtractor.ts — 三层 fallback

在 `tryExtractFullText` 中，HTML strategy 按三层 fallback 尝试：

```
Layer 1: HTTP + Defuddle + contentSelector（精准，per-publisher selector）
  ↓ 内容不足（selector 失效 / 页面改版）
Layer 2: HTTP + Defuddle 通用模式（无 selector，启发式）
  ↓ 内容不足（需要 JS 渲染 / Cloudflare / 动态加载）
Layer 3: Patchright 浏览器（EXTRACT_FN + 垃圾清理）
```

```typescript
// 伪代码 — 在现有 HTML strategy 分支内
if (strategy.type === 'html' && landingUrl != null) {
  // Layer 1: HTTP + Defuddle with per-publisher contentSelector
  const html = await tryFetchHtml(landingUrl);
  if (html != null) {
    const precise = await extractContentFromHtml(html, landingUrl, strategy.selectors.body[0]);
    if (precise != null) return toExtractedFullText(precise, landingUrl);

    // Layer 2: Defuddle generic mode (selector failed, try heuristics)
    const generic = await extractContentFromHtml(html, landingUrl);
    if (generic != null) return toExtractedFullText(generic, landingUrl);
  }
  
  // Layer 3: Patchright browser (JS rendering / Cloudflare)
  const browserResult = await tryExtractFromHtml(landingUrl, strategy, ...);
  if (browserResult?.success) return browserResult.content;
}
```

**Layer 1 vs 2 的区别**：同一份 HTML，Layer 1 传 `contentSelector`（如 `"div.c-article-body"`）精准定位 + 自动清理；Layer 2 不传 selector，让 Defuddle 用 content density 算法自动检测正文区域。两者都用 200 words 作为最低阈值。

**为什么不合并 Layer 1 和 2**：验证结果显示 3/13 出版商的 selector 已失效，通用模式是已验证的降级方案。如果合并，selector 失效时直接跳到 Patchright（慢 10x+），浪费了 Defuddle 通用提取的能力。

`tryFetchHtml` 用 impit fetch HTML，失败（403/Cloudflare/timeout）返回 null → 直接跳到 Layer 3。

#### 4.1.3 旧路径修复：EXTRACT_FN 垃圾清理

**验证结果**（2026-04-09，用 `scripts/verify-selectors.ts` + Chrome 手动检查 8 个出版商）：

Nature/BMC 的 `div.c-article-body` 内部有推荐列表（`c-article-recommendations-list` ~2300ch）+ supplementary + figshare。其他出版商（T&F/OUP/ScienceDirect/PLOS/PMC）的 body 内部基本干净。

在 `HtmlExtractor.ts` L208 `querySelectorAll("h2, h3")` 之前，加入垃圾元素移除：

```javascript
// 在 bodyEl 遍历之前 — 基于 2026-04-09 实际验证的 selector
if (bodyEl) {
  var junk = bodyEl.querySelectorAll(
    'nav, aside, [role="complementary"], [role="navigation"], ' +
    'div[class*="c-article-recommendations"], ' +  // Nature/BMC: 推荐文章列表
    'div[class*="c-article-supplementary"], ' +     // Nature/BMC: supplementary materials
    'div[class*="c-article-figshare"], ' +          // Nature/BMC: figshare widget
    'div[class*="figshare_widget"], ' +             // T&F: figshare widget
    'div[class*="recommend"], div[class*="related"], div[class*="similar"]'  // 通用
  );
  for (var k = 0; k < junk.length; k++) junk[k].remove();
}
```

**注意**：不清理过于宽泛的 selector（`.footer`, `.sidebar`, `.subscribe` 等）— 验证结果显示这些在 body 内部不存在，加了反而有误删风险。只清理实际验证过的垃圾 class。

#### 4.1.4 Selector 更新（验证发现）

两个 publisher 的 body selector 已失效，需更新：

**`selectors/wiley.ts`**：`div.article-body-section` → 添加 `.article__body` 为首选
```typescript
body: [".article__body", "div.article-body-section", "section.article-section__content", "main", "article"],
```

**`selectors/frontiers.ts`**：`div.JournalFullText` → 添加 `.ArticleContent` 为首选（Frontiers V4 前端重构，`.ArticleDetailsV4__main` 是外层包含 aside）
```typescript
body: [".ArticleContent", ".ArticleDetailsV4__main", "div.JournalFullText", "div.article-section", "div#article-content", "main"],
```

**`selectors/ieee.ts`**：`div.article-text` / `section.article-body` → 添加 `.document-main-left-trail-content` 为首选（IEEE SPA/Angular 重构）
```typescript
body: [".document-main-left-trail-content", "section.tab-pane", "div.article-text", "section.article-body", "main", "article"],
```

**验证总结**（2026-04-09，13 家出版商全部验证）：

| 出版商 | 主 selector | 状态 | body 内垃圾 | 备注 |
|--------|-----------|------|-----------|------|
| Nature | `div.c-article-body` | ✅ | `c-article-recommendations-*` 2288ch | 需清理 |
| BMC | `div.c-article-body` | ✅ | `c-article-recommendations-*` 2191ch | 需清理 |
| Springer | `div.c-article-body` | ✅ | 干净 | |
| Wiley | `div.article-body-section` | ❌ 失效 | — | **改 `.article__body`** |
| OUP | `div.article-body` | ✅ | nav 9ch | 可忽略 |
| T&F | `div.hlFld-Fulltext` | ✅ | figshare 0ch | 空元素 |
| ScienceDirect | `#body` / `.Body` | ✅ | 干净 | |
| PMC | `main` | ✅ | nav 66ch | 可忽略 |
| PLOS | `div#artText` | ✅ | 干净 | |
| MDPI | `div.html-body` | ✅* | 干净 | *需 JS 渲染 |
| ar5iv | `article.ltx_document` | ✅ | 干净 | |
| Frontiers | `div.JournalFullText` | ❌ 失效 | — | **改 `.ArticleContent`** |
| IEEE | `div.article-text` | ❌ 失效 | — | **改 `.document-main-left-trail-content`**（SPA） |

#### 4.1.4 依赖

```
yarn add defuddle linkedom
```

### 4.2 领域 Provider 路由

#### 4.2.1 Domain 分类 Schema

`src/Types/Query.ts` 新增：

```typescript
export const domainSchema = z.enum([
  'biomedical',      // 医药、临床、公共卫生
  'life_sciences',   // 生物学、生态学、遗传学
  'chemistry',       // 化学、材料、化工
  'physics',         // 物理、天文、地球科学
  'cs_math',         // 计算机科学、数学、统计
  'engineering',     // 电气、机械、土木
  'social_humanities', // 社会科学、人文、经济、法律
  'interdisciplinary', // 明确跨领域
]);
export type QueryDomain = z.infer<typeof domainSchema>;
```

`queryPlanSchema` 新增 `domain` 字段（optional，fallback `interdisciplinary`）。

#### 4.2.2 Planner Prompt 修改

`PlannerPrompt.ts` 新增 domain 输出指令（~5 行）：

```
- Infer domain from the query topic:
  - "biomedical": medicine, pharmacology, clinical, drug discovery, public health
  - "life_sciences": biology, ecology, genetics, molecular biology, neuroscience
  - "chemistry": chemistry, materials science, chemical engineering, catalysis
  - "physics": physics, astronomy, astrophysics, earth science
  - "cs_math": computer science, mathematics, statistics, AI/ML
  - "engineering": electrical, mechanical, civil, aerospace engineering
  - "social_humanities": social science, humanities, economics, law, psychology
  - "interdisciplinary": clearly spans multiple domains (e.g., "computational drug design")
```

JSON 示例新增 `"domain": "mechanism"` → `"domain": "biomedical"`。

#### 4.2.3 Domain-Provider 权重矩阵

新建 `src/Lib/DomainProviderMatrix.ts`：

```typescript
const DOMAIN_GATE_THRESHOLD = 0.3;

/** Weight matrix: domain → provider → relevance weight (0.0-1.0) */
const DOMAIN_WEIGHTS: Record<QueryDomain, Partial<Record<string, number>>> = {
  biomedical:        { pubmed: 1.0, biorxiv: 0.5, arxiv: 0.1, arxiv_browser: 0.1 },
  life_sciences:     { pubmed: 0.8, biorxiv: 1.0, arxiv: 0.2, arxiv_browser: 0.2 },
  chemistry:         { pubmed: 0.7, biorxiv: 0.3, arxiv: 0.1, arxiv_browser: 0.1 },
  physics:           { pubmed: 0.1, biorxiv: 0.0, arxiv: 1.0, arxiv_browser: 1.0 },
  cs_math:           { pubmed: 0.0, biorxiv: 0.0, arxiv: 1.0, arxiv_browser: 1.0 },
  engineering:       { pubmed: 0.2, biorxiv: 0.0, arxiv: 0.5, arxiv_browser: 0.5 },
  social_humanities: { pubmed: 0.2, biorxiv: 0.0, arxiv: 0.1, arxiv_browser: 0.1 },
  interdisciplinary: { pubmed: 0.5, biorxiv: 0.3, arxiv: 0.5, arxiv_browser: 0.5 },
};
// S2, OpenAlex, CrossRef, CORE, Google Scholar 始终 1.0（不在矩阵中 = 默认 1.0）

/** Filter providers by domain relevance */
export function filterProvidersByDomain<T extends { provider: string }>(
  providers: T[],
  domain: QueryDomain,
): T[] {
  const weights = DOMAIN_WEIGHTS[domain];
  return providers.filter(p => (weights[p.provider] ?? 1.0) >= DOMAIN_GATE_THRESHOLD);
}
```

#### 4.2.4 集成到 searchOnly

`Operations.ts` 的 `searchOnly` 函数，在 `streamSearchProviders` 调用前过滤：

```typescript
const domain = plan.domain ?? 'interdisciplinary';
const filteredProviders = filterProvidersByDomain(config.searchProviders, domain);
const searchStream = streamSearchProviders(filteredProviders, plan, fetchLimit, ...);
```

~3 行改动。

### 4.3 日志遗留清理（问题 4）

#### 4.3.1 问题

`Logger.ts:38` 导出 `MIN_LOG_LEVEL`、`shouldLog`、`LOG_LEVELS` — 这是旧自定义日志系统的遗留。pino 有自己的 level 系统（`initLogger` 的 `opts.level` 参数），完全不读 `MIN_LOG_LEVEL`。

当前消费者只有 `ProgressReporter.ts:101`（`if (!shouldLog(level)) return;`）。

#### 4.3.2 修复

1. **删除** `Logger.ts` 的 `MIN_LOG_LEVEL`、`shouldLog`、`LOG_LEVELS`、`LogLevel` 类型
2. **修改** `ProgressReporter.ts`：用 pino 的 level 检查替代。pino logger 的 `isLevelEnabled(level)` 或直接用 `log.level` 比较
3. **让 `initLogger` 读 `process.env.LOG_LEVEL`** 作为 fallback：`const level = opts.level ?? process.env.LOG_LEVEL ?? "info"`（当前只读 `opts.level`）

```typescript
// Logger.ts — 删除这些：
// export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";
// const LOG_LEVELS: Record<LogLevel, number> = { ... };
// export const MIN_LOG_LEVEL: LogLevel = ...;
// export function shouldLog(level: LogLevel): boolean { ... }

// ProgressReporter.ts — 改为：
import { log } from "./Logger";
// if (!shouldLog(level)) return;  →  删除这行（pino 自己过滤）
```

~15 行改动（删多加少）。

### 4.4 论文生命周期日志统一 ID（问题 5）

#### 4.4.1 问题

acquisition pipeline 各阶段的日志缺统一 paper 标识符，无法追踪一篇论文从搜索→排序→下载→全文提取→OCR→入库的完整链路：

- 搜索阶段（`Operations.ts`）：日志无 paper 标识
- 排序阶段（`rankPapers`）：日志无 paper 标识
- 下载阶段（`DownloadStep.ts`）：有 URL 但无 doi/workId
- 全文提取（`FullTextExtractor.ts`）：有 `paper.title.slice(0, 50)` 但无 doi/workId
- 入库阶段（`Ingestion.ts`）：有 workId 但不在结构化字段中（混在 message 里）

#### 4.4.2 修复

给 acquisition pipeline 的每个日志调用加 `paperId` 结构化字段。用 `doi ?? workId` 作为统一标识（doi 优先，因为跨系统可追踪）。

**方案**：利用现有 pino + ALS（AsyncLocalStorage）机制。`AcquisitionPipeline.ts` 在处理每篇论文时用 `runWithLogContext({ paperId: paper.doi ?? workId })` 包裹，下游所有 `log.*` 调用自动携带 `paperId`。

```typescript
// AcquisitionPipeline.ts — 在 processOnePaper 入口处
await runWithLogContext({ paperId: paper.doi ?? workId }, async () => {
  // 现有的 download → fulltext → ingest 流程
  // 所有 log.info/warn/error 自动带上 paperId
});
```

**前置条件**：确认 `runWithLogContext` 支持自定义字段（从 `logContext` ALS store 注入 pino child bindings）。查看代码确认是否已支持。

~20 行改动（主要是 `runWithLogContext` 包裹 + 个别手动补 `paperId` 字段）。

### 4.5 变更汇总

| 文件 | 变更 | 行数估计 |
|------|------|---------|
| **新建** `src/Lib/HtmlContentExtractor.ts` | Defuddle + linkedom 提取 + Markdown→sections 解析 | ~60 行 |
| **新建** `src/Lib/DomainProviderMatrix.ts` | 权重矩阵 + filterProvidersByDomain | ~40 行 |
| `src/Providers/FullText/FullTextExtractor.ts` | HTML strategy 优先走 HTTP + Defuddle | ~20 行 |
| `src/Providers/FullText/HtmlExtractor.ts` | EXTRACT_FN 加垃圾清理 | ~8 行 |
| `src/Services/Query/PlannerPrompt.ts` | domain 输出指令 + 示例 | ~15 行 |
| `src/Types/Query.ts` | domainSchema + queryPlanSchema 增加 domain | ~12 行 |
| `src/Services/Library/Operations.ts` | searchOnly 中过滤 providers | ~3 行 |
| `src/Lib/Logger.ts` | 删除 MIN_LOG_LEVEL/shouldLog/LOG_LEVELS 遗留 + initLogger 读 env | ~15 行 |
| `src/Lib/ProgressReporter.ts` | 删除 shouldLog 调用 | ~3 行 |
| `src/Services/Ingestion/AcquisitionPipeline.ts` | runWithLogContext 包裹每篇论文处理 | ~10 行 |
| `src/Services/Ingestion/Steps/DownloadStep.ts` | 日志补 paperId | ~5 行 |
| `src/Providers/FullText/FullTextExtractor.ts` | 日志补 paperId | ~5 行 |
| `package.json` | yarn add defuddle linkedom | 2 行 |
| **合计** | | ~200 行 |

## 5. 实施路线图

### Stage 1：领域路由（~30 min，零新依赖）

1. `Types/Query.ts` 加 `domainSchema` + `domain` 字段
2. `PlannerPrompt.ts` 加 domain 指令
3. 新建 `Lib/DomainProviderMatrix.ts`
4. `Operations.ts` 集成 `filterProvidersByDomain`
5. **验证**：CLI `search` 命令搜 "PROTAC targeted protein degradation"，确认 arXiv 被跳过

### Stage 2：旧路径修复（~15 min，零新依赖）

1. `HtmlExtractor.ts` EXTRACT_FN 加垃圾元素清理
2. **验证**：用现有测试脚本对 Nature Gene Therapy 论文测试，确认 chunks 不含 nav/订阅提示

### Stage 3：Defuddle 新路径（~45 min，2 新依赖）

1. `yarn add defuddle linkedom`
2. 新建 `Lib/HtmlContentExtractor.ts`
3. 改 `FullTextExtractor.ts` 优先调用 HTTP + Defuddle
4. **验证**：OA 论文（PMC/MDPI/Frontiers）HTTP 提取成功，paywalled 论文回退 Patchright

### Stage 4：日志遗留清理（~10 min，零新依赖）

1. `Logger.ts` 删除 `MIN_LOG_LEVEL`/`shouldLog`/`LOG_LEVELS`/`LogLevel`
2. `ProgressReporter.ts` 删除 `shouldLog` 调用
3. `initLogger` 加 `process.env.LOG_LEVEL` fallback
4. **验证**：`tsc --noEmit` 无报错，CLI `--verbose` 和默认 level 行为不变

### Stage 5：论文生命周期日志统一 ID（~15 min，零新依赖）

1. `AcquisitionPipeline.ts` 用 `runWithLogContext({ paperId })` 包裹每篇论文处理
2. 个别手动补 `paperId` 字段（DownloadStep、FullTextExtractor 等不在 ALS 链路内的调用）
3. **验证**：CLI 搜 + 入库一篇论文，`grep paperId data/logs/*.log` 确认全链路都有

## 6. 开放问题

1. **Defuddle 对 paywalled 页面的行为**：只有 abstract + metadata 可见时，Defuddle 会提取什么？需要实际测试。如果提取内容 < 200 words，回退到 Patchright（可能能绕过部分 paywall）。
2. **per-publisher `contentSelector` 映射**：现有 `selectors/*.ts` 的 `body` 数组第一个元素直接传给 Defuddle 的 `contentSelector`？还是需要新的映射？
3. **domain 分类准确率**：是否需要在 Planner 的 Zod schema 中将 domain 设为 optional + fallback `interdisciplinary`，以防 LLM 不返回该字段？（建议是的）
4. **medRxiv 单独 provider**：当前 bioRxiv provider 是否同时搜 medRxiv？如果是，权重矩阵需要考虑。

## 7. 信息来源

**库/工具：**
- [Defuddle](https://github.com/kepano/defuddle) — v0.15.0, MIT, Obsidian 团队
- [@mozilla/readability](https://github.com/mozilla/readability) — v0.6.0, Apache-2.0, Mozilla
- [linkedom](https://github.com/WebReflection/linkedom) — v0.18.12, 轻量 DOM
- [Turndown](https://github.com/mixmark-io/turndown) — v7.2.4, HTML→Markdown

**学术/评测：**
- [Content Extraction Algorithm Comparison](https://chuniversiteit.nl/papers/comparison-of-web-content-extraction-algorithms) — 14 工具 F1 对比
- [Scrapinghub Article Extraction Benchmark](https://github.com/scrapinghub/article-extraction-benchmark) — Readability F1=0.887, Trafilatura F1=0.945
- [RAGRoute: Efficient Federated Search for RAG](https://arxiv.org/abs/2502.19280) — 2025, source selection classifier

**竞品：**
- [Undermind Review (PMC)](https://pmc.ncbi.nlm.nih.gov/articles/PMC12352444/) — 只用 S2, 无领域路由
- [Elicit Sources](https://support.elicit.com/en/articles/553025) — S2+OpenAlex+PubMed, 全源并发
- [PaperQA2 (Future House)](https://github.com/Future-House/paper-qa) — 无在线搜索路由

**Provider 覆盖：**
- [PubMed About](https://pubmed.ncbi.nlm.nih.gov/about/) — 生物医学+化学+药学
- [MEDLINE Overview](https://www.nlm.nih.gov/medline/medline_overview.html) — 覆盖范围详述
- [arXiv Category Taxonomy](https://arxiv.org/category_taxonomy) — 8 大领域分类
- [bioRxiv FAQ](https://www.biorxiv.org/about/FAQ) — 生物学预印本
- [OpenAlex Topics](https://docs.openalex.org/api-entities/topics) — 4 域/26 场/254 子场/~4500 topic
- [CORE About](https://core.ac.uk/) — 431M OA 元数据
- [Google Paywalled Content Markup](https://developers.google.com/search/docs/appearance/structured-data/paywalled-content) — isAccessibleForFree 规范
- [S2/OpenAlex/PubMed Coverage Comparison](https://www.sciencedirect.com/science/article/pii/S0895435625001222) — 2025 学术数据库覆盖对比
