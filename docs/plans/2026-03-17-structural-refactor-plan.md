# 结构重构实施计划

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 消除 19 处动态 import、编排层瘦身、管线去重、DB 操作下沉，为 Phase 8 Deep Research 做好结构准备。

**Architecture:** 四个独立改动，每个可单独提交验证。不改目录结构，不引入新抽象层级。Provider Registry 统一服务注册；PipelineContext 抽取编排横切关注点；OnlineSearch 管线迁移到 IngestionPipeline；Repository 函数封装 DB 操作。

**Tech Stack:** TypeScript strict, Zod schemas, Hono, better-sqlite3 (Drizzle), LanceDB

**Spec:** `docs/plans/2026-03-17-structural-refactor.md`

---

## File Map

### 新增文件

| 文件 | 职责 |
|------|------|
| `src/Lib/ProviderRegistry.ts` | 类型安全的 provider 注册表（search/download/ocr/fulltext） |
| `src/Lib/PipelineContext.ts` | 编排横切关注点：SSE、timing、abort、progress |
| `src/Services/Query/QueryRepository.ts` | Query 相关 DB 操作封装 |
| `src/Services/Ingestion/IngestionRepository.ts` | Ingestion 相关 DB 操作封装 |

### 修改文件

| 文件 | 改动 |
|------|------|
| `src/Entry.ts` | 启动时调用 `registerProviders()` |
| `src/Services/Online/SearchDispatch.ts` | switch/case → registry lookup |
| `src/Services/Ingestion/DownloadDispatch.ts` | switch/case → registry lookup |
| `src/Services/Ingestion/OCR.ts` | switch/case → registry lookup |
| `src/Providers/FullText/FullTextExtractor.ts` | dynamic import → registry lookup |
| `src/Providers/Search/SemanticScholarBrowser.ts` | dynamic import → static import |
| `src/Providers/Search/ArXivBrowser.ts` | dynamic import → static import |
| `src/Providers/Search/GoogleScholar.ts` | dynamic import → static import |
| `src/Providers/LLM.ts` | dynamic import `node:fs/promises` → static import |
| `src/Services/Ingestion/Ingestion.ts` | dynamic imports → static imports |
| `src/Services/Online/OnlineSearch.ts` | 管线迁移 + DB 操作下沉 + PipelineContext |
| `src/Services/Ingestion/IngestionPipeline.ts` | 扩展支持 fulltext + quota |
| `src/Services/Query/QueryExecutor.ts` | DB 操作下沉 + PipelineContext |

---

## Task 1: Provider Registry — 类型定义 + 注册表

**Files:**
- Create: `src/Lib/ProviderRegistry.ts`

每种 provider 类别定义一个 factory 类型和对应的 Map。factory 类型从现有 provider 函数签名推导。

- [ ] **Step 1: 创建 ProviderRegistry.ts — factory 类型 + 注册/查找函数**

```typescript
// src/Lib/ProviderRegistry.ts
import type { ContentRegion } from "@/Types/Retrieval";
import type { NormalizedPaper } from "@/Types/Retrieval";
import type { FullTextResult, ExtractedFullText } from "@/Providers/FullText/types";
import type { SearchProviderConfig, OcrProviderConfig, DownloadProviderConfig, FullTextProviderConfig } from "@/Types/Settings";
import type { QueryPlan } from "@/Types/Query";

// --- Factory 类型（从现有 provider 函数签名推导）---

/** Search: (config, plan, limit) → NormalizedPaper[] */
export type SearchProviderFactory = (
  config: SearchProviderConfig,
  plan: QueryPlan,
  plain: string,
  limit: number,
) => Promise<NormalizedPaper[]>;

/** Download: (url, savePath, timeoutMs) → void */
export type DownloadProviderFactory = (url: string, savePath: string, timeoutMs: number) => Promise<void>;

/** OCR: (config, pdfPath) → ContentRegion[] */
export type OcrProviderFactory = (config: OcrProviderConfig, pdfPath: string) => Promise<ContentRegion[]>;

/** FullText HTML: (url, selectors, timeoutMs) → FullTextResult */
export type HtmlExtractorFactory = (opts: {
  url: string;
  selectors: unknown;
  timeoutMs: number;
}) => Promise<FullTextResult>;

/** FullText API: (opts) → FullTextResult */
export type ApiExtractorFactory = (opts: {
  doi: string;
  providerConfig: FullTextProviderConfig;
  endpoint: string;
  timeoutMs: number;
}) => Promise<FullTextResult>;

// --- Registries ---

const searchRegistry = new Map<string, SearchProviderFactory>();
const downloadRegistry = new Map<string, DownloadProviderFactory>();
const ocrRegistry = new Map<string, OcrProviderFactory>();

let htmlExtractor: HtmlExtractorFactory | null = null;
let apiExtractor: ApiExtractorFactory | null = null;

// --- Register functions ---

export function registerSearch(name: string, factory: SearchProviderFactory): void {
  searchRegistry.set(name, factory);
}

export function registerDownload(name: string, factory: DownloadProviderFactory): void {
  downloadRegistry.set(name, factory);
}

export function registerOcr(name: string, factory: OcrProviderFactory): void {
  ocrRegistry.set(name, factory);
}

export function registerHtmlExtractor(factory: HtmlExtractorFactory): void {
  htmlExtractor = factory;
}

export function registerApiExtractor(factory: ApiExtractorFactory): void {
  apiExtractor = factory;
}

// --- Lookup functions ---

export function getSearchProvider(name: string): SearchProviderFactory {
  const factory = searchRegistry.get(name);
  if (factory == null) throw new Error(`[Registry] Unknown search provider: ${name}`);
  return factory;
}

export function getDownloadProvider(name: string): DownloadProviderFactory {
  const factory = downloadRegistry.get(name);
  if (factory == null) throw new Error(`[Registry] Unknown download provider: ${name}`);
  return factory;
}

export function getOcrProvider(name: string): OcrProviderFactory {
  const factory = ocrRegistry.get(name);
  if (factory == null) throw new Error(`[Registry] Unknown OCR provider: ${name}`);
  return factory;
}

export function getHtmlExtractor(): HtmlExtractorFactory {
  if (htmlExtractor == null) throw new Error("[Registry] HTML extractor not registered");
  return htmlExtractor;
}

export function getApiExtractor(): ApiExtractorFactory {
  if (apiExtractor == null) throw new Error("[Registry] API extractor not registered");
  return apiExtractor;
}

// --- Bulk registration (called from Entry.ts at startup) ---

import { searchS2Bulk, getS2Recommendations } from "@/Providers/Search/SemanticScholar";
import { searchS2Browser } from "@/Providers/Search/SemanticScholarBrowser";
import { searchCrossRef } from "@/Providers/Search/CrossRef";
import { searchOpenAlex, invertAbstract } from "@/Providers/Search/OpenAlex";
import { searchArxiv } from "@/Providers/Search/ArXiv";
import { searchArxivBrowser } from "@/Providers/Search/ArXivBrowser";
import { searchPubMed } from "@/Providers/Search/PubMed";
import { searchBioRxiv } from "@/Providers/Search/BioRxiv";
import { searchGoogleScholar } from "@/Providers/Search/GoogleScholar";
import { searchCore } from "@/Providers/Search/Core";
import { downloadWithFetch } from "@/Providers/Download/FetchDownload";
import { downloadWithBrowser } from "@/Providers/Download/BrowserDownload";
import { parsePdfWithPaddleOcr } from "@/Providers/OCR/PaddleOCR";
import { parsePdfWithMineru } from "@/Providers/OCR/Mineru";
import { extractFromHtml } from "@/Providers/FullText/HtmlExtractor";
import { extractFromApi } from "@/Providers/FullText/ApiExtractor";
// normalize helpers imported from SearchDispatch (re-exported)
import {
  normalizeS2Paper, normalizeArxiv, normalizeEuropePmc, normalizeGoogleScholar,
  dualSearch, buildArxivQuery, buildEuropePmcQuery, buildGoogleScholarQuery, extractDomain,
} from "@/Services/Online/SearchDispatch";

export function registerAllProviders(): void {
  // --- Search ---
  registerSearch("semantic_scholar", async (config, _plan, plain, limit) =>
    (await searchS2Bulk(plain, limit, config.apiKey)).map(normalizeS2Paper),
  );
  registerSearch("semantic_scholar_browser", async (config, _plan, plain, limit) =>
    (await searchS2Browser(plain, limit, config.timeoutMs)).map(normalizeS2Paper),
  );
  registerSearch("crossref", async (_config, _plan, plain, limit) =>
    (await searchCrossRef(plain, limit)).map(/* crossref normalize inline */),
  );
  // ... remaining search providers follow same pattern
  // Note: dualSearch providers (arxiv, pubmed, biorxiv, google_scholar) need plan param
  // for structured query building — the factory receives (config, plan, plain, limit)

  // --- Download ---
  registerDownload("fetch", (url, savePath, timeoutMs) => downloadWithFetch(url, savePath, timeoutMs));
  registerDownload("browser", (url, savePath, timeoutMs) => downloadWithBrowser(url, savePath, timeoutMs));

  // --- OCR (factory wrappers unpack config fields) ---
  registerOcr("paddleocr", (config, pdfPath) => {
    if (config.provider !== "paddleocr") throw new Error("Config mismatch");
    return parsePdfWithPaddleOcr(config.serviceUrl, config.token, pdfPath);
  });
  registerOcr("mineru", (config, pdfPath) => {
    if (config.provider !== "mineru") throw new Error("Config mismatch");
    return parsePdfWithMineru(pdfPath, config.token, config.modelVersion, config.apiUrl);
  });

  // --- FullText ---
  registerHtmlExtractor(extractFromHtml);
  registerApiExtractor(extractFromApi);
}
```

注意：`registerAllProviders` 中的 search provider normalize 逻辑（crossref、openalex、core 的 inline mapping）需要从 `SearchDispatch.ts` 提取为独立的 normalize 函数并 export。当前 crossref/openalex/core 的 normalize 是 inline 在 switch case 里的匿名函数，需要先提取为命名函数。

- [ ] **Step 2: 验证 tsc 编译通过**

Run: `npx tsc --noEmit`
Expected: 无新增错误

- [ ] **Step 3: Commit**

```bash
git add src/Lib/ProviderRegistry.ts
git commit -m "refactor: add ProviderRegistry with typed factory registration"
```

---

## Task 2: Provider Registry — 注册所有 provider + 消除动态 import

**Files:**
- Modify: `src/Entry.ts`
- Modify: `src/Services/Online/SearchDispatch.ts`
- Modify: `src/Services/Ingestion/DownloadDispatch.ts`
- Modify: `src/Services/Ingestion/OCR.ts`
- Modify: `src/Providers/FullText/FullTextExtractor.ts`

- [ ] **Step 1: 在 Entry.ts 添加 provider 注册**

在 `await initializeDatabase()` 之后、`serve()` 之前添加：

```typescript
import { registerAllProviders } from "@/Lib/ProviderRegistry";
// ... existing code ...
await initializeDatabase();
registerAllProviders();
```

在 `ProviderRegistry.ts` 底部添加 `registerAllProviders()`，静态 import 所有 provider 模块并注册。

注意：Search provider 的 factory 需要适配 —— 当前 `searchProviderInner` 里每个 case 有不同的调用方式（有的直接调用，有的需要 normalize）。最干净的做法是让每个 search factory 返回 `NormalizedPaper[]`（normalize 逻辑内聚到 factory 里），这样 `searchProviderInner` 的 switch 就可以完全替换为 `getSearchProvider(config.provider)(config, plan, plain, limit)`。

- [ ] **Step 2: 重构 SearchDispatch.ts — 替换 switch/case**

将 `searchProviderInner` 的 switch 替换为 registry lookup：

```typescript
// Before (每个 case 一个 await import + normalize)
async function searchProviderInner(config, plan, plain, limit) {
  switch (config.provider) {
    case "semantic_scholar": { ... }
    case "semantic_scholar_browser": { const { searchS2Browser } = await import(...); ... }
    // ... 10 cases
  }
}

// After
async function searchProviderInner(config, plan, plain, limit) {
  return getSearchProvider(config.provider)(config, plan, plain, limit);
}
```

每个 search provider 的 normalize 逻辑移入注册时的 factory wrapper。例如：

```typescript
// 在 registerAllProviders() 中
registerSearch("semantic_scholar", async (_config, _plan, plain, limit) =>
  (await searchS2Bulk(plain, limit, _config.apiKey)).map(normalizeS2Paper),
);
registerSearch("semantic_scholar_browser", async (_config, _plan, plain, limit) =>
  (await searchS2Browser(plain, limit, _config.timeoutMs)).map(normalizeS2Paper),
);
// ... 其余 provider
```

`dualSearch` helper 保留在 SearchDispatch.ts（它是搜索策略逻辑，不是 provider 分发）。

- [ ] **Step 3: 重构 DownloadDispatch.ts — 替换 switch/case**

```typescript
// Before
async function callDownloadProvider(config, url, savePath) {
  switch (config.provider) {
    case "fetch": { const { downloadWithFetch } = await import(...); ... }
    case "browser": { const { downloadWithBrowser } = await import(...); ... }
  }
}

// After
import { getDownloadProvider } from "@/Lib/ProviderRegistry";

async function callDownloadProvider(config: DownloadProviderConfig, url: string, savePath: string) {
  return getDownloadProvider(config.provider)(url, savePath, config.timeoutMs);
}
```

- [ ] **Step 4: 重构 OCR.ts — 替换 switch/case**

```typescript
// Before
async function callProvider(config, pdfPath) {
  switch (config.provider) {
    case "paddleocr": { const { parsePdfWithPaddleOcr } = await import(...); ... }
    case "mineru": { const { parsePdfWithMineru } = await import(...); ... }
  }
}

// After
import { getOcrProvider } from "@/Lib/ProviderRegistry";

async function callProvider(config: OcrProviderConfig, pdfPath: string) {
  return getOcrProvider(config.provider)(config, pdfPath);
}
```

- [ ] **Step 5: 重构 FullTextExtractor.ts — 替换动态 import**

```typescript
// Before
async function tryExtractFromHtml(url, strategy, timeoutMs) {
  const { extractFromHtml } = await import("./HtmlExtractor");
  return extractFromHtml({ url: rewriteToHtmlUrl(url), selectors: strategy.selectors, timeoutMs });
}

// After
import { getHtmlExtractor, getApiExtractor } from "@/Lib/ProviderRegistry";

async function tryExtractFromHtml(url: string, strategy: HtmlStrategy, timeoutMs: number) {
  return getHtmlExtractor()({ url: rewriteToHtmlUrl(url), selectors: strategy.selectors, timeoutMs });
}

async function tryExtractFromApi(doi: string, strategy: ApiStrategy, providerConfig: FullTextProviderConfig) {
  return getApiExtractor()({ doi, providerConfig, endpoint: strategy.endpoint, timeoutMs: providerConfig.timeoutMs });
}
```

- [ ] **Step 6: 验证 tsc + 运行时**

Run: `npx tsc --noEmit`
Expected: 无新增错误

- [ ] **Step 7: Commit**

```bash
git add src/Lib/ProviderRegistry.ts src/Entry.ts src/Services/Online/SearchDispatch.ts \
  src/Services/Ingestion/DownloadDispatch.ts src/Services/Ingestion/OCR.ts \
  src/Providers/FullText/FullTextExtractor.ts
git commit -m "refactor: replace dynamic imports with ProviderRegistry lookup"
```

---

## Task 3: 消除剩余动态 import（Browser + Node 内置模块）

**Files:**
- Modify: `src/Providers/Search/SemanticScholarBrowser.ts`
- Modify: `src/Providers/Search/ArXivBrowser.ts`
- Modify: `src/Providers/Search/GoogleScholar.ts`
- Modify: `src/Providers/LLM.ts`
- Modify: `src/Services/Ingestion/Ingestion.ts`

- [ ] **Step 1: Browser 消费者改静态 import**

三个文件各自有 `const { getBrowser } = await import("@/Lib/Browser")`，改为顶层静态 import：

```typescript
// SemanticScholarBrowser.ts, ArXivBrowser.ts, GoogleScholar.ts
// Before: const { getBrowser } = await import("@/Lib/Browser");
// After:
import { getBrowser } from "@/Lib/Browser";
```

`Browser.ts` 内部的 `await import("patchright")` 保留不动（唯一合理的懒加载）。

- [ ] **Step 2: Node 内置模块改静态 import**

```typescript
// LLM.ts — line 74
// Before: const { readFile } = await import("node:fs/promises");
// After: 顶层添加
import { readFile } from "node:fs/promises";

// Ingestion.ts — lines 552-553
// Before: const { createReadStream } = await import("node:fs");
//         const { pipeline } = await import("node:stream/promises");
// After: 顶层添加
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";

// Ingestion.ts — line 285 (visual embedding)
// Before: const { embedVisual } = await import("@/Providers/LLM");
// After: 顶层添加
import { embedVisual } from "@/Providers/LLM";
```

- [ ] **Step 3: 验证 tsc**

Run: `npx tsc --noEmit`

- [ ] **Step 4: Commit**

```bash
git add src/Providers/Search/SemanticScholarBrowser.ts src/Providers/Search/ArXivBrowser.ts \
  src/Providers/Search/GoogleScholar.ts src/Providers/LLM.ts src/Services/Ingestion/Ingestion.ts
git commit -m "refactor: convert remaining dynamic imports to static imports"
```

---

## Task 4: DB Repository — Query 操作封装

**Files:**
- Create: `src/Services/Query/QueryRepository.ts`
- Modify: `src/Services/Query/QueryExecutor.ts`

- [ ] **Step 1: 创建 QueryRepository.ts**

从 `QueryExecutor.ts` 和 `EvidenceBuilder.ts` 提取所有 `db.` 调用：

```typescript
// src/Services/Query/QueryRepository.ts
import { db } from "@/DB/Client";
import { queries, queryFilters, works } from "@/DB/Schema";
import { eq, count } from "drizzle-orm";
import { SSE_WRITE_ERROR } from "@/Lib/SSE";
import type { QueryFilters } from "@/Types/Query";

export function updateQueryStatus(queryId: string, status: string): void {
  db.update(queries).set({ status }).where(eq(queries.id, queryId)).run();
}

export function insertQueryFilters(queryId: string, filters: QueryFilters): void {
  db.insert(queryFilters)
    .values({
      queryId,
      minYear: filters.minYear,
      maxYear: filters.maxYear,
      minCitationCount: filters.minCitationCount,
      minSourceQuality: filters.minSourceQuality,
      minImpactFactor: filters.minImpactFactor,
      maxSciQuartile: filters.maxSciQuartile,
      excludeWarned: filters.excludeWarned === true ? 1 : 0,
      excludeRetracted: filters.excludeRetracted === true ? 1 : 0,
    })
    .run();
}

export function getLibraryWorkCount(libraryId: string): number {
  return db.select({ n: count() }).from(works).where(eq(works.libraryId, libraryId)).get()?.n ?? 0;
}

export function updateQueryAnswer(queryId: string, answer: string): void {
  db.update(queries).set({ answer }).where(eq(queries.id, queryId)).run();
}

export function finalizeQuery(
  queryId: string,
  opts: {
    status: string;
    timings: Record<string, number>;
    candidateTrace?: Array<{ objectId: string; strategy: string; rrfScore: number; rerankScore: number }>;
    errorMessage?: string;
  },
): void {
  const totalMs = opts.timings["total"] ?? 0;
  db.update(queries)
    .set({
      status: opts.status,
      timings: JSON.stringify(opts.timings),
      duration: totalMs / 1000,
      candidateTrace: opts.candidateTrace != null ? JSON.stringify(opts.candidateTrace) : undefined,
      errorMessage: opts.errorMessage,
      completedAt: new Date().toISOString(),
    })
    .where(eq(queries.id, queryId))
    .run();
}

/** Handle abort/cancel — distinguishes SSE disconnect from user cancellation */
export function finalizeQueryAbort(queryId: string, signal?: AbortSignal): void {
  const isSseError = signal != null && signal.reason === SSE_WRITE_ERROR;
  const status = isSseError ? "error" : "cancelled";
  const errorMessage = isSseError ? "SSE connection lost" : undefined;
  db.update(queries).set({ status, errorMessage }).where(eq(queries.id, queryId)).run();
}

export function setQueryError(queryId: string, message: string): void {
  db.update(queries)
    .set({ status: "error", errorMessage: message, completedAt: new Date().toISOString() })
    .where(eq(queries.id, queryId))
    .run();
}
```

注意：`EvidenceBuilder` 的 DB 操作（`contexts`、`media` 表的 insert）在事务内执行，保留在 `EvidenceBuilder.ts` 内部更合理（事务边界不应跨文件）。**Spec 修正**：spec 原文说"修改 EvidenceBuilder.ts（3 处 db.insert → repository 函数）"，此处改为不提取，因为事务内的 DB 操作跨文件会破坏原子性。

- [ ] **Step 2: 重构 QueryExecutor.ts — 替换 db 调用**

```typescript
// Before (line 64):
db.update(queries).set({ status: "searching" }).where(eq(queries.id, queryId)).run();
// After:
updateQueryStatus(queryId, "searching");

// Before (lines 67-79):
db.insert(queryFilters).values({...}).run();
// After:
if (filters !== undefined) insertQueryFilters(queryId, filters);

// Before (line 234):
db.select({ n: count() }).from(works).where(eq(works.libraryId, libraryId)).get()?.n ?? 0
// After:
getLibraryWorkCount(libraryId)

// 类似替换 lines 227, 256, 260-276, 285, 290
```

移除 QueryExecutor.ts 中的 `import { db } from "@/DB/Client"` 和相关 schema imports。

- [ ] **Step 3: 验证 tsc**

Run: `npx tsc --noEmit`

- [ ] **Step 4: Commit**

```bash
git add src/Services/Query/QueryRepository.ts src/Services/Query/QueryExecutor.ts
git commit -m "refactor: extract QueryRepository, remove direct db access from QueryExecutor"
```

---

## Task 5: DB Repository — Ingestion 操作封装

**Files:**
- Create: `src/Services/Ingestion/IngestionRepository.ts`
- Modify: `src/Services/Online/OnlineSearch.ts`

- [ ] **Step 1: 创建 IngestionRepository.ts**

从 `OnlineSearch.ts` 提取 DB dedup 和 embedding status 查询：

```typescript
// src/Services/Ingestion/IngestionRepository.ts
import { db } from "@/DB/Client";
import { works } from "@/DB/Schema";
import { eq, and } from "drizzle-orm";

/** Check if a work already exists by DOI or title fingerprint within a library */
export function findExistingWork(
  doi: string | null,
  fingerprint: string | null,
  libraryId: string,
): string | null {
  if (doi != null) {
    const existing = db
      .select({ id: works.id })
      .from(works)
      .where(and(eq(works.doi, doi), eq(works.libraryId, libraryId)))
      .get();
    if (existing != null) return existing.id;
  }
  if (fingerprint != null) {
    const existing = db
      .select({ id: works.id })
      .from(works)
      .where(and(eq(works.titleFingerprint, fingerprint), eq(works.libraryId, libraryId)))
      .get();
    if (existing != null) return existing.id;
  }
  return null;
}

/** Get embedding status for a work (used by cleanup logic) */
export function getWorkEmbeddingStatus(workId: string): string | null {
  const row = db
    .select({ status: works.embeddingStatus })
    .from(works)
    .where(eq(works.id, workId))
    .get();
  return row?.status ?? null;
}
```

- [ ] **Step 2: 重构 OnlineSearch.ts — 替换 DB dedup**

```typescript
// Before (lines 180-196):
if (paper.doi != null) {
  const existing = db.select({ id: works.id }).from(works)
    .where(and(eq(works.doi, paper.doi), eq(works.libraryId, libraryId))).get();
  if (existing != null) return;
}
const fp = computeTitleFingerprint(paper.title, paper.authors, paper.year);
if (fp != null) {
  const existing = db.select({ id: works.id }).from(works)
    .where(and(eq(works.titleFingerprint, fp), eq(works.libraryId, libraryId))).get();
  if (existing != null) return;
}

// After:
const fp = computeTitleFingerprint(paper.title, paper.authors, paper.year);
if (findExistingWork(paper.doi ?? null, fp, libraryId) != null) return;

// Before (line 373):
db.select({ status: works.embeddingStatus }).from(works).where(eq(works.id, workId)).get()
// After:
getWorkEmbeddingStatus(workId)
```

- [ ] **Step 3: 验证 tsc**

Run: `npx tsc --noEmit`

- [ ] **Step 4: Commit**

```bash
git add src/Services/Ingestion/IngestionRepository.ts src/Services/Online/OnlineSearch.ts
git commit -m "refactor: extract IngestionRepository, remove direct db access from OnlineSearch"
```

---

## Task 6: PipelineContext — 编排基础设施抽取

**Files:**
- Create: `src/Lib/PipelineContext.ts`

- [ ] **Step 1: 创建 PipelineContext.ts**

纯行为接口 + 工厂函数（非数据 schema，不走 Zod）：

```typescript
// src/Lib/PipelineContext.ts
import type { SseWriter } from "@/Lib/SSE";
import type { AppSettings } from "@/Types/Settings";

class AbortError extends Error {
  constructor() {
    super("Pipeline aborted");
    this.name = "AbortError";
  }
}

export { AbortError };

/** 编排横切关注点 — 纯行为接口，非数据 schema */
export interface PipelineContext {
  readonly queryId: string;
  readonly libraryId: string;
  readonly settings: Readonly<AppSettings>;
  readonly signal?: AbortSignal;
  readonly startedAt: number;

  write: SseWriter;
  updateStep(step: string, detail: string): void;
  checkAbort(): void;

  startTimer(name: string): void;
  stopTimer(name: string): number;
  getTimings(): Record<string, number>;
}

export function createPipelineContext(opts: {
  queryId: string;
  libraryId: string;
  settings: Readonly<AppSettings>;
  write: SseWriter;
  signal?: AbortSignal;
}): PipelineContext {
  const startedAt = Date.now();
  const timings: Record<string, number> = {};
  const timerStarts: Record<string, number> = {};

  return {
    queryId: opts.queryId,
    libraryId: opts.libraryId,
    settings: opts.settings,
    signal: opts.signal,
    startedAt,
    write: opts.write,

    updateStep(step: string, detail: string) {
      opts.write("status", { step, detail, elapsedMs: Date.now() - startedAt });
    },

    checkAbort() {
      if (opts.signal != null && opts.signal.aborted) throw new AbortError();
    },

    startTimer(name: string) {
      timerStarts[name] = Date.now();
    },

    stopTimer(name: string): number {
      const start = timerStarts[name];
      if (start == null) throw new Error(`Timer "${name}" was never started`);
      const elapsed = Date.now() - start;
      timings[name] = elapsed;
      delete timerStarts[name];
      return elapsed;
    },

    getTimings() {
      return { ...timings };
    },
  };
}
```

- [ ] **Step 2: 验证 tsc**

Run: `npx tsc --noEmit`

- [ ] **Step 3: Commit**

```bash
git add src/Lib/PipelineContext.ts
git commit -m "refactor: add PipelineContext for orchestration cross-cutting concerns"
```

---

## Task 7: 编排层瘦身 — QueryExecutor 接入 PipelineContext

**Files:**
- Modify: `src/Services/Query/QueryExecutor.ts`

- [ ] **Step 1: 重构 executeQuery 使用 PipelineContext**

```typescript
// Before: 函数内部手动管理 startedAt, timings, progress, write("status", {...})
// After:
import { createPipelineContext, AbortError } from "@/Lib/PipelineContext";

export async function executeQuery(
  queryId: string,
  question: string,
  searchMode: "local" | "online" | "hybrid",
  filters: QueryFilters | undefined,
  customPrompt: string | undefined,
  write: SseWriter,
  libraryId: string,
  signal?: AbortSignal,
): Promise<void> {
  const settings = getSettings();
  preflightCheck(settings, searchMode);

  const ctx = createPipelineContext({ queryId, libraryId, settings, write, signal });

  // progress tracking 保留（用于 GET /api/queries/:id/progress）
  const progress: QueryProgress = { queryId, status: "searching", step: "init", startedAt: ctx.startedAt, timings: {} };
  progressMap.set(queryId, progress);

  try {
    updateQueryStatus(queryId, "searching");
    if (filters !== undefined) insertQueryFilters(queryId, filters);

    // ① Planning
    ctx.checkAbort();
    ctx.updateStep("planning", "Analyzing question");
    ctx.startTimer("planning");
    // ... planning logic ...
    ctx.stopTimer("planning");

    // ② Retrieval
    ctx.checkAbort();
    ctx.updateStep("retrieval", "Searching local library");
    ctx.startTimer("retrieval");
    // ... retrieval logic ...
    ctx.stopTimer("retrieval");

    // ... 以此类推，替换所有 write("status", {...}) 和手动 timing
  } catch (err) {
    if (err instanceof AbortError || (signal != null && signal.aborted)) {
      // Distinguish SSE write failure from user cancellation (preserves existing behavior)
      finalizeQueryAbort(queryId, signal);
      progress.status = signal?.reason === SSE_WRITE_ERROR ? "error" : "cancelled";
      return;
    }
    setQueryError(queryId, err instanceof Error ? err.message : String(err));
    progress.status = "error";
    throw err;
  } finally {
    setTimeout(() => progressMap.delete(queryId), 60_000);
  }
}
```

关键：保留 `progressMap` 和 `QueryProgress`（被 GET endpoint 使用），但 timing 数据从 `ctx.getTimings()` 获取。删除 `QueryExecutor.ts` 底部的本地 `AbortError` class（约 line 341-346），改用 `import { AbortError } from "@/Lib/PipelineContext"`。

- [ ] **Step 2: 验证 tsc**

Run: `npx tsc --noEmit`

- [ ] **Step 3: Commit**

```bash
git add src/Services/Query/QueryExecutor.ts
git commit -m "refactor: QueryExecutor uses PipelineContext, remove inline timing/abort/SSE"
```

---

## Task 8: 管线去重 — 扩展 IngestionPipeline 支持 OnlineSearch 场景

**Files:**
- Modify: `src/Services/Ingestion/IngestionPipeline.ts`
- Modify: `src/Types/Retrieval.ts`（如需扩展 PipelineItem）

- [ ] **Step 1: 扩展 PipelineItem 支持 fulltext 输入 + quota**

```typescript
// IngestionPipeline.ts — 扩展现有接口
export interface PipelineItem {
  input: IngestionInput;
  onProgress?: (step: string, status: string) => void;
  /** Pre-extracted full text (skip download+OCR if present) */
  fullText?: ExtractedFullText;
}

export interface PipelineConfig {
  concurrency: number;
  maxConcurrency: number;
  stallThresholdMs: number;
  /** Separate download concurrency (default: same as concurrency) */
  downloadConcurrency?: number;
  libraryId?: string;
  signal?: AbortSignal;
  /** Max successful ingestions before stopping (for online search quota) */
  targetIngested?: number;
  /** Callback when a paper is successfully ingested */
  onIngested?: (workId: string) => void;
  /** Callback for metadata fallback collection */
  onMetadataFallback?: (paper: { title: string; abstract: string | null }) => void;
}
```

- [ ] **Step 2: 在 runIngestionPipeline 中实现 quota 控制 + fulltext 分支**

在 `pMap` 回调开头添加 quota 检查：

```typescript
// 在 pMap callback 内部
if (config.targetIngested != null && ingestedCount >= config.targetIngested) return;
```

添加 fulltext 分支（跳过 download+OCR）：

```typescript
let workId: string;
if (item.fullText != null) {
  // Pre-extracted full text — skip download+OCR, go straight to ingest
  workId = await ingestFromFullText(item.input.metadata, item.fullText, libraryId, embedQueue);
} else {
  // Normal path: download → OCR → ingest
  workId = await ingestPaperCore(item.input, libraryId, ocrSem, embedQueue, item.onProgress);
}
```

在成功 ingest 后递增计数并调用 callback：

```typescript
ingestedCount++;
config.onIngested?.(workId);
```

添加 embed-failed cleanup 的 "pending" 检查（从 OnlineSearch 迁移）：

```typescript
// In cleanup section, when embedFailed:
if (embedFailed) {
  const status = getWorkEmbeddingStatus(workId);
  if (status !== "ready") failedWorkIds.push(workId);
} else if (!ingestedSet.has(workId)) {
  failedWorkIds.push(workId);
}
```

- [ ] **Step 3: 验证 tsc**

Run: `npx tsc --noEmit`

- [ ] **Step 4: Commit**

```bash
git add src/Services/Ingestion/IngestionPipeline.ts
git commit -m "refactor: extend IngestionPipeline with quota control and fulltext support"
```

---

## Task 9: 管线去重 — OnlineSearch 迁移到 IngestionPipeline

**Files:**
- Modify: `src/Services/Online/OnlineSearch.ts`

这是最大的改动。OnlineSearch 当前 493 行，目标瘦身到 ~250 行。

**迁移难点与解决方案：**

1. **Download 并发 vs OCR 并发**：当前 OnlineSearch 有独立的 `downloadSem`（download 并发）和 `ocrSem`（OCR 并发）。IngestionPipeline 只有 `ocrSem`。解决：在 Task 8 中给 `PipelineConfig` 添加 `downloadConcurrency` 参数，IngestionPipeline 内部创建独立的 `downloadSem`。Download 和 OCR 是串行的（先下载再 OCR），所以两个 semaphore 不冲突。

2. **`ingestFromFullText` vs `ingestPaperCore` 分支**：当 `PipelineItem.fullText` 存在时，跳过 download+OCR，直接调用 `ingestFromFullText`。当 `fullText` 为 null 时，走正常的 download→OCR→`ingestPaperCore` 路径。在 Task 8 的 `runIngestionPipeline` 内部添加分支：
   ```typescript
   if (item.fullText != null) {
     workId = await ingestFromFullText(item.input.metadata, item.fullText, libraryId, embedQueue);
   } else {
     workId = await ingestPaperCore(item.input, libraryId, ocrSem, embedQueue, item.onProgress);
   }
   ```

3. **Quota 原子性**：当前 OnlineSearch 用 `ingestQuota--` 原子递减。解决：在 IngestionPipeline 中用 `let ingestedCount = 0` + 在 pMap callback 开头检查 `if (config.targetIngested != null && ingestedCount >= config.targetIngested) return`。由于 pMap 的 concurrency 控制，同一时刻只有 N 个 callback 在执行，`ingestedCount++` 在 await 之后执行是安全的（JS 单线程，await 之间不会被打断）。

4. **Embed-failed cleanup 的 "pending" 检查**：当前 OnlineSearch 在 embed flusher 失败后，只清理 `embeddingStatus !== "ready"` 的 work。这个逻辑移入 IngestionPipeline 的 cleanup 阶段，使用 `getWorkEmbeddingStatus(workId)` 从 IngestionRepository 获取状态。

- [ ] **Step 1: 删除 OnlineSearch 中的重复管线代码**

删除以下代码块（约 150 行）：
- Stall detector（lines 158-169）
- `runEmbedFlusher` 函数定义（lines 424-439）
- Embed queue + flusher 初始化（lines 153-155）
- Cleanup logic（lines 364-395）
- `pMap` 内的 download/OCR/embed/cleanup 逻辑

替换为调用 `runIngestionPipeline`：

```typescript
import { runIngestionPipeline, type PipelineItem, type PipelineConfig } from "@/Services/Ingestion/IngestionPipeline";
import { findExistingWork } from "@/Services/Ingestion/IngestionRepository";

// ④ Download + Ingest — delegate to unified pipeline
// Fulltext 在 filter 阶段已尝试提取，结果通过 PipelineItem.fullText 传入
const pipelineItems: PipelineItem[] = allCandidates
  .filter((paper) => {
    const fp = computeTitleFingerprint(paper.title, paper.authors, paper.year);
    return findExistingWork(paper.doi ?? null, fp, libraryId) == null;
  })
  .map((paper) => ({
    input: {
      pdfUrl: paper.pdfUrl ?? undefined,
      metadata: { title: paper.title, authors: paper.authors, year: paper.year, doi: paper.doi },
    },
    fullText: paper._extractedFullText ?? undefined, // from filter stage
    onProgress: (step, status) => write("status", { step: "downloading", detail: `${paper.title.slice(0, 40)}: ${status}` }),
  }));

const results = await runIngestionPipeline(pipelineItems, {
  concurrency: config.initialConcurrency,
  maxConcurrency: config.maxConcurrency,
  downloadConcurrency: config.downloadConcurrency ?? 5,
  stallThresholdMs: config.stallThresholdMs,
  libraryId,
  signal,
  targetIngested: TARGET_INGESTED,
  onIngested: (workId) => ingested.push(workId),
  onMetadataFallback: (paper) => metadataFallbacks.push({ ...paper, rank: metadataFallbacks.length }),
});
```

- [ ] **Step 2: 保留 OnlineSearch 的核心职责**

OnlineSearch 瘦身后只保留：
1. 搜索流（`streamSearchProviders` + queue）
2. LLM 过滤 + keyword 过滤
3. S2 推荐
4. Dedup（内存 Set + DB 查询 via `findExistingWork`）
5. Fulltext 预提取（结果附加到 paper 对象）
6. 调用 `runIngestionPipeline`
7. Metadata fallback 收集

- [ ] **Step 3: 验证 tsc**

Run: `npx tsc --noEmit`

- [ ] **Step 4: 端到端验证**

启动服务，执行一次 online search query，确认：
- 搜索结果正常返回
- PDF 下载 + OCR + embedding 正常工作
- SSE 事件流正常
- Quota 控制生效（不超过 targetIngested）

- [ ] **Step 5: Commit**

```bash
git add src/Services/Online/OnlineSearch.ts src/Services/Ingestion/IngestionPipeline.ts
git commit -m "refactor: migrate OnlineSearch pipeline to IngestionPipeline, eliminate duplication"
```

---

## Task 10: OnlineSearch 中的 S2 推荐 — 消除最后的动态 import

**Files:**
- Modify: `src/Services/Online/OnlineSearch.ts`

- [ ] **Step 1: 替换 OnlineSearch 中的 S2 动态 import**

```typescript
// Before (lines 107-108):
const { getS2Recommendations } = await import("@/Providers/Search/SemanticScholar");
const { normalizeS2Paper } = await import("@/Services/Online/SearchDispatch");

// After: 顶层静态 import
import { getS2Recommendations } from "@/Providers/Search/SemanticScholar";
import { normalizeS2Paper } from "@/Services/Online/SearchDispatch";
```

- [ ] **Step 2: 验证 tsc**

Run: `npx tsc --noEmit`

- [ ] **Step 3: Commit**

```bash
git add src/Services/Online/OnlineSearch.ts
git commit -m "refactor: replace S2 dynamic imports with static imports in OnlineSearch"
```

---

## Task 11: 最终验证 + 动态 import 审计

- [ ] **Step 1: 全量 tsc 检查**

Run: `npx tsc --noEmit`
Expected: 零错误

- [ ] **Step 2: 动态 import 审计**

Run: `grep -rn "await import(" src/ --include="*.ts"`
Expected: 仅剩 `src/Lib/Browser.ts` 中的 `await import("patchright")`（1 处）

- [ ] **Step 3: 文件行数检查**

确认所有修改后的文件不超过 600 行：
- `QueryExecutor.ts` → ~200 行（从 346 行）
- `OnlineSearch.ts` → ~250 行（从 493 行）
- `IngestionPipeline.ts` → ~250 行（从 194 行，扩展了 quota 支持）
- `ProviderRegistry.ts` → ~150 行
- `PipelineContext.ts` → ~80 行
- `QueryRepository.ts` → ~80 行
- `IngestionRepository.ts` → ~40 行

- [ ] **Step 4: 端到端验证**

启动服务，执行以下场景：
1. Local search query — 验证 QueryExecutor + PipelineContext
2. Online search query — 验证 OnlineSearch + IngestionPipeline 集成
3. Paper upload — 验证 IngestionPipeline 独立工作

- [ ] **Step 5: 最终 Commit**

如果有遗漏的清理（未使用的 import、死代码），在此步骤统一清理并提交。

---

## Spec 修正记录

以下是实施计划与原始 spec 的偏差，需回写到 spec：

1. **EvidenceBuilder DB 操作保留原位**：spec 说"修改 EvidenceBuilder.ts（3 处 db.insert → repository 函数）"，实际保留在 EvidenceBuilder 内部，因为事务边界不应跨文件。
2. **`pdfSourceRegistry` 不实施**：spec 提到 `pdfSourceRegistry`，但当前 PdfSource dispatch 逻辑在 `Ingestion.ts` 内部且只有 2 个 provider（scihub/unpaywall），switch 清晰且不涉及动态 import，不值得抽取。如果 Phase 8 新增 pdf source provider，再添加。
3. **OnlineSearch PipelineContext 集成推迟**：spec 说 OnlineSearch 从 493→~300 行（通过 PipelineContext），但 Task 9 的管线迁移已经将 OnlineSearch 瘦身到 ~250 行。OnlineSearch 不需要 PipelineContext（它不管理 timing/abort，这些是 QueryExecutor 的职责）。
4. **`finalizeQuery` 字段修正**：spec 中未指定具体字段，计划中按实际 schema（`timings`、`duration`、`candidateTrace`）实现。
5. **`finalizeQueryAbort` 新增**：spec 未提及 SSE disconnect vs user cancel 的区分，计划中保留了这个 load-bearing 逻辑。

