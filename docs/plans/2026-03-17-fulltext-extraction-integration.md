# FullText 提取整合计划

## 目标
将 HTML/API 全文提取作为 PDF→OCR 的优先替代路径，实现 10-20 倍速度提升。

## 架构方案：前置 FullText 层（方案 A）

```
Search → NormalizedPaper → tryFullTextExtract ─┬─→ 成功 → 直接生成 OcrRegion[] → ingest
                                               │
                                               └─→ 失败 → resolvePdfUrl → downloadPdf → OCR → ingest
```

## 目录结构

```
src/
├── Providers/
│   └── FullText/                 # 新增：全文提取 Provider
│       ├── index.ts              # 导出入口
│       ├── FullTextExtractor.ts  # 主提取逻辑，调度各策略
│       ├── HtmlExtractor.ts      # HTML 页面抓取
│       ├── ApiExtractor.ts       # API 调用（Elsevier/Springer/Wiley）
│       ├── PublisherStrategies.ts # 出版商映射表
│       ├── types.ts              # 类型定义
│       └── selectors/            # 各出版商 DOM 选择器
│           ├── Mdpi.ts
│           ├── Plos.ts
│           ├── Arxiv.ts
│           ├── Pmc.ts
│           ├── Frontiers.ts
│           ├── Bmc.ts
│           ├── Nature.ts
│           ├── Springer.ts
│           ├── ScienceDirect.ts
│           ├── Wiley.ts
│           ├── Taylor.ts
│           ├── Oup.ts
│           └── Ieee.ts
├── Types/
│   ├── Retrieval.ts              # 修改：扩展 NormalizedPaper
│   └── Settings.ts               # 修改：新增 FullTextStrategy 配置
├── Services/
│   ├── Online/
│   │   └── PdfSourceDispatch.ts  # 修改：插入 FullText 提取步骤
│   └── Ingestion/
│       └── OCR.ts                # 修改：适配结构化输入
└── Config/
    └── PublisherConfig.ts        # 新增：出版商配置（可选，也可放 Providers/FullText）
```

## Phase 1: 基础设施（~1 小时）

### 1.1 类型定义 `Providers/FullText/Types.ts`
```typescript
export interface FullTextStrategy {
  type: "html" | "api" | "pdf";
  priority: number;  // 优先级，数值越小越优先
}

export interface HtmlStrategy extends FullTextStrategy {
  type: "html";
  domainPattern: RegExp;
  selectors: PublisherSelectors;
}

export interface ApiStrategy extends FullTextStrategy {
  type: "api";
  provider: "elsevier" | "springer" | "wiley";
  endpoint: string;
  apiKeyEnv: string;  // 环境变量名，如 "ELSEVIER_API_KEY"
  requiresInsttoken?: boolean;
}

export interface PublisherSelectors {
  title: string[];
  abstract: string[];
  body: string[];
  figures: string[];
  references: string[];
}

export interface ExtractedFullText {
  title: string;
  abstract: string;
  sections: Array<{
    heading: string;
    text: string;
  }>;
  figures: Array<{
    id: string;
    caption: string;
    imgUrl: string;
    downloaded?: boolean;
    localPath?: string;
  }>;
  references: string[];
  source: "html" | "api";
  sourceUrl: string;
}
```

### 1.2 NormalizedPaper 扩展 `Types/Retrieval.ts`
```typescript
export const normalizedPaperSchema = z.object({
  doi: z.string().nullable(),
  title: z.string(),
  authors: z.array(z.string()),
  year: z.number().nullable(),
  citationCount: z.number().nullable(),
  isRetracted: z.boolean(),
  pdfUrl: z.string().nullable(),

  // === 新增字段 ===
  landingPageUrl: z.string().nullable().default(null),  // 出版商页面 URL
  fullTextApiUrl: z.string().nullable().default(null),  // API 端点（如 Elsevier）
  publisherDomain: z.string().nullable().default(null), // 用于匹配策略

  journal: z.string().nullable(),
  abstract: z.string().nullable(),
  s2Id: z.string().optional(),
  quality: journalQualitySchema.optional(),
});
```

### 1.3 Settings 配置 `Types/Settings.ts`
```typescript
export const fullTextStrategySchema = z.object({
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(30000),
  maxFigures: z.number().int().positive().default(10),
  fallbackToPdf: z.boolean().default(true),
  preferredSources: z.array(z.enum(["api", "html", "pdf"])).default(["api", "html", "pdf"]),
});

export type FullTextStrategy = z.infer<typeof fullTextStrategySchema>;

// 在 onlineSearchConfigSchema 中加入
export const onlineSearchConfigSchema = z.object({
  // ... existing fields
  fullTextStrategy: fullTextStrategySchema.default({
    enabled: true,
    timeoutMs: 30000,
    maxFigures: 10,
    fallbackToPdf: true,
    preferredSources: ["api", "html", "pdf"],
  }),
});
```

## Phase 2: 选择器库（~2 小时）

### 2.1 通用选择器结构
每个出版商一个文件，导出 `PublisherSelectors`：

```typescript
// Providers/FullText/Selectors/Mdpi.ts
export const mdpiSelectors: PublisherSelectors = {
  title: ["h1.title", "h1.article-title"],
  abstract: ["section#html-abstract div.html-p", "div.art-abstract"],
  body: ["div.html-body", "main", "article"],
  figures: ["div.figure", "figure"],
  references: ["section#html-references_list li", "ol.references li"],
};

// 可选：图片特殊处理
export const mdpiFigureExtractor = {
  // 有些出版商图片是懒加载的，需要特殊处理
  getImageUrl: (img: HTMLImageElement) =>
    img.src || img.dataset.src || img.dataset.lazySrc,
};
```

### 2.2 已验证的出版商列表
Tier 1（HTML 抓取）：
- [x] MDPI
- [x] PLOS
- [x] arXiv (ar5iv)
- [x] PMC

Tier 2（HTML）：
- [x] Frontiers
- [x] BMC
- [x] Nature
- [x] Springer

Tier 3（HTML/API）：
- [x] ScienceDirect
- [x] Wiley
- [x] Taylor & Francis
- [x] OUP
- [x] IEEE

## Phase 3: 核心提取逻辑（~3 小时）

### 3.1 PublisherStrategies.ts
```typescript
export const PUBLISHER_STRATEGIES: Record<string, FullTextStrategy[]> = {
  "mdpi.com": [
    { type: "html", priority: 1, domainPattern: /mdpi\.com/, selectors: mdpiSelectors },
  ],
  "sciencedirect.com": [
    { type: "api", priority: 1, provider: "elsevier", endpoint: "https://api.elsevier.com/content/article", apiKeyEnv: "ELSEVIER_API_KEY" },
    { type: "html", priority: 2, domainPattern: /sciencedirect\.com/, selectors: sciencedirectSelectors },
  ],
  "nature.com": [
    { type: "api", priority: 1, provider: "springer", endpoint: "https://api.springernature.com/openaccess/jats", apiKeyEnv: "SPRINGER_API_KEY" },
    { type: "html", priority: 2, domainPattern: /nature\.com/, selectors: natureSelectors },
  ],
  // ... 其他出版商
};

export function getStrategiesForDomain(domain: string): FullTextStrategy[] {
  // 匹配策略，返回按 priority 排序的策略列表
}
```

### 3.2 HtmlExtractor.ts
```typescript
export async function extractFromHtml(
  landingPageUrl: string,
  strategy: HtmlStrategy,
  options: { timeoutMs: number; maxFigures: number }
): Promise<ExtractedFullText | null> {
  // 1. 导航到页面
  // 2. Cloudflare 处理（等待）
  // 3. 滚动加载
  // 4. 提取文本
  // 5. 下载图片
  // 6. 返回结构化数据
}
```

### 3.3 ApiExtractor.ts
```typescript
export async function extractFromApi(
  doi: string,
  strategy: ApiStrategy
): Promise<ExtractedFullText | null> {
  switch (strategy.provider) {
    case "elsevier":
      return extractFromElsevier(doi, strategy);
    case "springer":
      return extractFromSpringer(doi, strategy);
    case "wiley":
      return extractFromWiley(doi, strategy);
  }
}

async function extractFromElsevier(doi: string, strategy: ApiStrategy): Promise<ExtractedFullText | null> {
  const apiKey = process.env[strategy.apiKeyEnv];
  if (!apiKey) return null;

  const url = `${strategy.endpoint}/doi/${doi}`;
  const response = await fetch(url, {
    headers: { "X-ELS-APIKey": apiKey, Accept: "text/xml" },
  });

  // 解析 XML
  // 提取正文、图片 CDN URL
  // 下载图片
}
```

### 3.4 FullTextExtractor.ts（主入口）
```typescript
export async function tryExtractFullText(
  paper: NormalizedPaper,
  config: FullTextStrategy
): Promise<ExtractedFullText | null> {
  if (!config.enabled) return null;

  const strategies = getStrategiesForDomain(paper.publisherDomain ?? "");

  for (const source of config.preferredSources) {
    const sourceStrategies = strategies.filter(s => s.type === source);

    for (const strategy of sourceStrategies) {
      try {
        let result: ExtractedFullText | null = null;

        if (strategy.type === "api" && paper.doi) {
          result = await extractFromApi(paper.doi, strategy);
        } else if (strategy.type === "html" && paper.landingPageUrl) {
          result = await extractFromHtml(paper.landingPageUrl, strategy, config);
        }

        if (result && isValidContent(result)) {
          return result;
        }
      } catch (err) {
        console.warn(`[FullText] ${strategy.type} failed for ${paper.title}: ${err}`);
        continue;
      }
    }
  }

  return null;
}

function isValidContent(result: ExtractedFullText): boolean {
  // 至少要有一定长度的正文才算成功
  const totalText = result.abstract.length + result.sections.reduce((sum, s) => sum + s.text.length, 0);
  return totalText > 500;  // 至少 500 字符
}
```

## Phase 4: 整合到现有流程（~2 小时）

### 4.1 PdfSourceDispatch.ts 修改
在 `resolvePdfUrl` 之前插入 FullText 提取：

```typescript
// 新增导入
import { tryExtractFullText } from "@/Providers/FullText";
import type { ExtractedFullText } from "@/Providers/FullText/types";

// 新增函数
export async function resolveContent(
  paper: NormalizedPaper,
  config: OnlineSearchConfig
): Promise<
  | { type: "fulltext"; content: ExtractedFullText }
  | { type: "pdf"; url: string | null }
> {
  // 先尝试 FullText 提取
  if (config.fullTextStrategy.enabled) {
    const fullText = await tryExtractFullText(paper, config.fullTextStrategy);
    if (fullText) {
      return { type: "fulltext", content: fullText };
    }
  }

  // Fallback 到 PDF
  const pdfUrl = await resolvePdfUrl(paper, config.pdfSourceProviders);
  return { type: "pdf", url: pdfUrl };
}
```

### 4.2 OnlineSearch.ts 修改
在 `tryDownloadPdf` 调用处：

```typescript
// 修改前
const url = await resolvePdfUrl(paper, config.pdfSourceProviders);

// 修改后
const content = await resolveContent(paper, config);

if (content.type === "fulltext") {
  // 直接摄入结构化内容
  await ingestFullText(paper, content.content, workId);
} else if (content.type === "pdf" && content.url) {
  // 原有 PDF 流程
  await downloadAndIngestPdf(content.url, paper, workId);
}
```

### 4.3 OCR.ts 修改
支持结构化输入（跳过 OCR）：

```typescript
export async function parseContent(
  input: { type: "pdf"; path: string } | { type: "fulltext"; content: ExtractedFullText }
): Promise<OcrRegion[]> {
  if (input.type === "fulltext") {
    // 直接转换，无需 OCR
    return convertFullTextToRegions(input.content);
  }

  // 原有 PDF OCR 流程
  return parsePdf(input.path);
}

function convertFullTextToRegions(content: ExtractedFullText): OcrRegion[] {
  const regions: OcrRegion[] = [];

  // Abstract 作为第一页
  regions.push({
    type: "text",
    pageNum: 1,
    content: content.abstract,
    caption: "Abstract",
    imagePath: null,
  });

  // 各章节
  content.sections.forEach((section, i) => {
    regions.push({
      type: "text",
      pageNum: i + 2,
      content: section.text,
      caption: section.heading,
      imagePath: null,
    });
  });

  // Figures
  content.figures.forEach((fig, i) => {
    regions.push({
      type: "diagram",  // 或根据 caption 判断 chart/image
      pageNum: content.sections.length + i + 2,
      content: fig.caption,
      caption: fig.caption,
      imagePath: fig.localPath || null,
    });
  });

  return regions;
}
```

### 4.4 摄入流程修改
```typescript
// ingestPaperCore 需要支持两种输入类型
export interface IngestionInput {
  workId: string;
  sourceMode: SourceMode;
  metadata?: {
    title?: string;
    doi?: string;
    authors?: string[];
    // ...
  };
} & (
  | { type: "pdf"; pdfPath: string }
  | { type: "fulltext"; content: ExtractedFullText }
);

// 在函数内部根据类型处理
if (input.type === "fulltext") {
  const regions = convertFullTextToRegions(input.content);
  // 跳过 OCR，直接 projection
} else {
  const regions = await parsePdf(input.pdfPath);
  // 原有流程
}
```

## Phase 5: 去重适配（~1 小时）

### 5.1 Works 表扩展
```sql
-- 新增字段
ALTER TABLE works ADD COLUMN contentFingerprint TEXT;  -- DOI 或标题哈希
ALTER TABLE works ADD COLUMN sourceType TEXT;          -- "pdf" | "api" | "html"
ALTER TABLE works ADD COLUMN sourceUrl TEXT;           -- 原始来源 URL
```

### 5.2 去重逻辑
```typescript
function getContentFingerprint(paper: NormalizedPaper): string {
  if (paper.doi) {
    return `doi:${paper.doi}`;
  }
  // 标题 + 年份 + 第一作者哈希
  const key = `${paper.title}:${paper.year}:${paper.authors[0] ?? ""}`;
  return createHash("sha256").update(key).digest("hex").slice(0, 24);
}

// 摄入前查重
const fingerprint = getContentFingerprint(paper);
const existing = db
  .select()
  .from(works)
  .where(and(
    eq(works.libraryId, libId),
    eq(works.contentFingerprint, fingerprint)
  ))
  .get();

if (existing) {
  return { isDuplicate: true, workId: existing.id };
}
```

## Phase 6: 测试与验证（~2 小时）

### 6.1 单元测试
- [ ] HtmlExtractor 各出版商选择器测试
- [ ] ApiExtractor 三家 API 响应解析测试
- [ ] FullTextExtractor fallback 逻辑测试

### 6.2 集成测试
- [ ] Tier 1 出版商全流程测试（MDPI/PLOS/arXiv/PMC）
- [ ] Tier 2 出版商测试（BMC/Nature/Springer）
- [ ] Tier 3 API 测试（Elsevier/Springer/Wiley）
- [ ] Fallback 到 PDF 测试
- [ ] 去重逻辑测试（同一文章多种来源）

### 6.3 性能基准
对比 PDF→OCR vs HTML/API 提取：
- [ ] 单篇文章处理时间
- [ ] 批量处理吞吐量
- [ ] 内存占用

## 时间预估

| Phase | 预估时间 | 说明 |
|-------|---------|------|
| Phase 1: 基础设施 | 1 小时 | 类型定义简单 |
| Phase 2: 选择器库 | 2 小时 | 13 个出版商，大部分已验证 |
| Phase 3: 核心逻辑 | 3 小时 | HtmlExtractor + ApiExtractor + 主入口 |
| Phase 4: 整合 | 2 小时 | 修改现有流程 |
| Phase 5: 去重 | 1 小时 | 适配新 fingerprint |
| Phase 6: 测试 | 2 小时 | 集成测试 |
| **总计** | **~11 小时** | 可分 2-3 天完成 |

## 风险与缓解

| 风险 | 影响 | 缓解措施 |
|------|------|---------|
| Cloudflare 反爬升级 | 高 | 保持 browser provider 作为 fallback |
| API 限流 | 中 | 实现指数退避重试，记录 rate limit headers |
| 选择器失效 | 中 | 监控提取成功率，自动降级到 PDF |
| DOI 缺失导致去重失败 | 低 | 标题 fingerprint fallback 已实施 |

## 下一步

1. **确认计划**：用户 review 本计划
2. **开始 Phase 1**：创建类型定义和目录结构
3. **并行开发**：Phase 2 选择器可由独立 agent 并行处理
4. **每日 sync**：汇报进度，调整优先级

---

**是否开始实施？** 还是调整某些部分？
