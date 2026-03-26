# Phase 5: Online 搜索

> **前置依赖:** Phase 4（Query 编排 + SSE 跑通）
> **产出:** online / hybrid 模式可用——搜索学术数据库 → 下载 PDF → ingestion → 合并本地结果
> **参考:** 设计文档 §4.1（Online 模式链路）、§4.2（模块边界）

---

## Task 1: Semantic Scholar Provider

**Files:**
- Create: `src/providers/semantic-scholar.ts`

**Steps:**

- [ ] **Step 1: API 客户端封装**

```typescript
// src/providers/semantic-scholar.ts
import { getSettings } from "@/services/settings";

/** Semantic Scholar 论文搜索结果 */
export interface S2Paper {
  paperId: string;
  externalIds: { DOI?: string } | null;
  title: string;
  authors: Array<{ name: string }>;
  year: number | null;
  citationCount: number | null;
  isOpenAccess: boolean;
  openAccessPdf: { url: string } | null;
  abstract: string | null;
  journal: { name: string } | null;
  isRetracted: boolean;
}

interface S2SearchResponse {
  total: number;
  data: S2Paper[];
}

const S2_BASE = "https://api.semanticscholar.org/graph/v1";
const S2_FIELDS = "paperId,externalIds,title,authors,year,citationCount,isOpenAccess,openAccessPdf,abstract,journal,isRetracted";

/** 搜索 Semantic Scholar */
export async function searchSemanticScholar(
  query: string,
  limit: number = 20,
): Promise<S2Paper[]> {
  const { onlineSearch } = getSettings();
  const headers: Record<string, string> = {};
  if (onlineSearch.s2ApiKey !== undefined && onlineSearch.s2ApiKey.length > 0) {
    headers["x-api-key"] = onlineSearch.s2ApiKey;
  }

  const params = new URLSearchParams({
    query,
    limit: String(limit),
    fields: S2_FIELDS,
  });

  const response = await fetch(`${S2_BASE}/paper/search?${params.toString()}`, { headers });

  if (!response.ok) {
    throw new Error(`Semantic Scholar API error: ${response.status} ${await response.text()}`);
  }

  const data = (await response.json()) as S2SearchResponse;
  return data.data;
}

/** 通过 DOI 获取论文详情 */
export async function getS2PaperByDoi(doi: string): Promise<S2Paper | null> {
  const headers: Record<string, string> = {};
  const { onlineSearch } = getSettings();
  if (onlineSearch.s2ApiKey !== undefined && onlineSearch.s2ApiKey.length > 0) {
    headers["x-api-key"] = onlineSearch.s2ApiKey;
  }

  const response = await fetch(
    `${S2_BASE}/paper/DOI:${encodeURIComponent(doi)}?fields=${S2_FIELDS}`,
    { headers },
  );

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Semantic Scholar API error: ${response.status} ${await response.text()}`);
  }

  return (await response.json()) as S2Paper;
}
```

- [ ] **Step 2: 验证编译**

---

## Task 2: CrossRef Provider

**Files:**
- Create: `src/providers/crossref.ts`

**Steps:**

- [ ] **Step 1: API 客户端封装**

```typescript
// src/providers/crossref.ts

/** CrossRef 论文结果（简化字段） */
export interface CrossRefWork {
  DOI: string;
  title: string[];
  author: Array<{ given?: string; family?: string }> | undefined;
  published: { "date-parts": number[][] } | undefined;
  "is-referenced-by-count": number;
  abstract: string | undefined;
  "container-title": string[];
  link: Array<{ URL: string; "content-type": string }> | undefined;
}

interface CrossRefSearchResponse {
  message: {
    items: CrossRefWork[];
    "total-results": number;
  };
}

const CR_BASE = "https://api.crossref.org/works";

/** 搜索 CrossRef */
export async function searchCrossRef(
  query: string,
  limit: number = 20,
): Promise<CrossRefWork[]> {
  const params = new URLSearchParams({
    query,
    rows: String(limit),
    sort: "relevance",
    select: "DOI,title,author,published,is-referenced-by-count,abstract,container-title,link",
  });

  const response = await fetch(`${CR_BASE}?${params.toString()}`, {
    headers: {
      "User-Agent": "paper-qa-ui/1.0 (mailto:dev@example.com)",
    },
  });

  if (!response.ok) {
    throw new Error(`CrossRef API error: ${response.status} ${await response.text()}`);
  }

  const data = (await response.json()) as CrossRefSearchResponse;
  return data.message.items;
}

/** 通过 DOI 获取论文详情 */
export async function getCrossRefByDoi(doi: string): Promise<CrossRefWork | null> {
  const response = await fetch(`${CR_BASE}/${encodeURIComponent(doi)}`, {
    headers: {
      "User-Agent": "paper-qa-ui/1.0 (mailto:dev@example.com)",
    },
  });

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`CrossRef API error: ${response.status} ${await response.text()}`);
  }

  const data = (await response.json()) as { message: CrossRefWork };
  return data.message;
}
```

- [ ] **Step 2: 验证编译**

---

## Task 3: OpenAlex Provider

**Files:**
- Create: `src/providers/openalex.ts`

**Steps:**

- [ ] **Step 1: API 客户端封装**

```typescript
// src/providers/openalex.ts

/** OpenAlex 论文结果（简化字段） */
export interface OpenAlexWork {
  id: string;
  doi: string | null;
  title: string;
  authorships: Array<{
    author: { display_name: string };
  }>;
  publication_year: number | null;
  cited_by_count: number;
  open_access: {
    is_oa: boolean;
    oa_url: string | null;
  };
  abstract_inverted_index: Record<string, number[]> | null;
  primary_location: {
    source: { display_name: string } | null;
  } | null;
  is_retracted: boolean;
}

interface OpenAlexSearchResponse {
  results: OpenAlexWork[];
  meta: { count: number };
}

const OA_BASE = "https://api.openalex.org/works";

/** 搜索 OpenAlex */
export async function searchOpenAlex(
  query: string,
  limit: number = 20,
): Promise<OpenAlexWork[]> {
  const params = new URLSearchParams({
    search: query,
    per_page: String(limit),
    sort: "relevance_score:desc",
    select: "id,doi,title,authorships,publication_year,cited_by_count,open_access,abstract_inverted_index,primary_location,is_retracted",
  });

  const response = await fetch(`${OA_BASE}?${params.toString()}`, {
    headers: {
      "User-Agent": "paper-qa-ui/1.0 (mailto:dev@example.com)",
    },
  });

  if (!response.ok) {
    throw new Error(`OpenAlex API error: ${response.status} ${await response.text()}`);
  }

  const data = (await response.json()) as OpenAlexSearchResponse;
  return data.results;
}

/** 还原 OpenAlex 倒排索引为原始摘要文本 */
export function invertAbstract(
  invertedIndex: Record<string, number[]> | null,
): string | null {
  if (invertedIndex === null) return null;

  const words: Array<[number, string]> = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    for (const pos of positions) {
      words.push([pos, word]);
    }
  }

  words.sort((a, b) => a[0] - b[0]);
  return words.map(([, w]) => w).join(" ");
}
```

- [ ] **Step 2: 验证编译**

---

## Task 4: Unpaywall — PDF URL 解析

**Files:**
- Create: `src/providers/unpaywall.ts`

**Steps:**

- [ ] **Step 1: PDF URL 解析**

```typescript
// src/providers/unpaywall.ts
import { getSettings } from "@/services/settings";

interface UnpaywallResponse {
  doi: string;
  is_oa: boolean;
  best_oa_location: {
    url_for_pdf: string | null;
    url: string;
  } | null;
}

/** 通过 Unpaywall 获取 PDF 下载链接 */
export async function getPdfUrl(doi: string): Promise<string | null> {
  const { onlineSearch } = getSettings();
  const email = onlineSearch.unpaywallEmail ?? "dev@example.com";

  const response = await fetch(
    `https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${encodeURIComponent(email)}`,
  );

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Unpaywall API error: ${response.status} ${await response.text()}`);
  }

  const data = (await response.json()) as UnpaywallResponse;
  return data.best_oa_location?.url_for_pdf ?? data.best_oa_location?.url ?? null;
}

/** 下载 PDF 到本地 */
export async function downloadPdf(url: string, savePath: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`PDF download failed: ${response.status} from ${url}`);
  }

  const buffer = await response.arrayBuffer();
  await Bun.write(savePath, buffer);
}
```

- [ ] **Step 2: 验证编译**

---

## Task 5: Online Search 编排

**Files:**
- Create: `src/services/online-search.ts`
- Modify: `src/types/settings.ts` — 追加 onlineSearch 配置字段
- Modify: `src/services/query-executor.ts` — 集成 online/hybrid 模式

**Steps:**

- [ ] **Step 1: settings 追加 onlineSearch 字段**

在 `RuntimeSettings` 中追加：

```typescript
// 追加到 src/types/settings.ts 的 RuntimeSettings 接口
onlineSearch: {
  s2ApiKey?: string;          // Semantic Scholar API Key（可选，提高 rate limit）
  unpaywallEmail?: string;    // Unpaywall 要求的邮箱
  maxResults: number;         // 每个 provider 最多返回数量，默认 20
  downloadTimeoutMs: number;  // PDF 下载超时，默认 30000
  providers: Array<"semantic_scholar" | "crossref" | "openalex">;  // 启用的 provider
};
```

- [ ] **Step 2: online-search.ts — 多 provider 并行搜索 + 下载**

```typescript
// src/services/online-search.ts
import { searchSemanticScholar } from "@/providers/semantic-scholar";
import { searchCrossRef } from "@/providers/crossref";
import { searchOpenAlex, invertAbstract } from "@/providers/openalex";
import { getPdfUrl, downloadPdf } from "@/providers/unpaywall";
import { ingestPaper } from "@/services/ingestion";
import { getSettings } from "@/services/settings";
import type { QueryPlan, QueryFilters, CandidateEvidence } from "@/types/query";
import type { SseEventType } from "@/types/query";
import { localRetrieval } from "@/services/local-retrieval";
import { rerank } from "@/services/reranker";

type SseWriter = (event: SseEventType, data: unknown) => void;

/** 标准化论文元数据 */
interface NormalizedPaper {
  doi: string | null;
  title: string;
  authors: string[];
  year: number | null;
  citationCount: number | null;
  isRetracted: boolean;
  pdfUrl: string | null;
  journal: string | null;
}

/** 多 provider 并行搜索 → 去重 → 下载 PDF → ingestion → 本地检索 */
export async function onlineSearch(
  plan: QueryPlan,
  filters: QueryFilters | undefined,
  write: SseWriter,
): Promise<CandidateEvidence[]> {
  const { onlineSearch: config } = getSettings();
  const query = plan.originalQuestion;

  // ① 并行搜索多个 provider
  write("status", { step: "online_search", detail: "Searching academic databases" });

  const searchResults = await Promise.allSettled(
    config.providers.map((provider) => searchProvider(provider, query, config.maxResults)),
  );

  // 收集成功结果
  const allPapers: NormalizedPaper[] = [];
  for (const result of searchResults) {
    if (result.status === "fulfilled") {
      allPapers.push(...result.value);
    }
    // 失败的 provider 跳过，不阻塞整体流程
  }

  // ② DOI 去重
  const uniquePapers = deduplicateByDoi(allPapers);
  write("status", { step: "online_search", detail: `Found ${uniquePapers.length} unique papers` });

  // ③ 应用元数据过滤
  const filtered = applyMetadataFilters(uniquePapers, filters);

  // ④ 解析 PDF URL（通过 Unpaywall 补充）+ 下载 + Ingestion
  write("status", { step: "downloading", detail: `Processing ${filtered.length} papers` });

  const ingested: string[] = [];
  for (const paper of filtered.slice(0, 10)) {  // 最多处理 10 篇
    const pdfUrl = paper.pdfUrl ?? (paper.doi !== null ? await getPdfUrl(paper.doi) : null);
    if (pdfUrl === null) continue;

    const workId = `online-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const savePath = `data/papers/online/${workId}.pdf`;

    try {
      await downloadPdf(pdfUrl, savePath);
      await ingestPaper({
        workId,
        pdfPath: savePath,
        sourceMode: "online",
        metadata: {
          title: paper.title,
          doi: paper.doi ?? undefined,
          authors: paper.authors,
          year: paper.year ?? undefined,
          journal: paper.journal ?? undefined,
          pdfUrl,
        },
      });
      ingested.push(workId);
      write("status", { step: "downloading", detail: `Ingested: ${paper.title.slice(0, 60)}` });
    } catch {
      // 单篇下载/解析失败不阻塞整体
      continue;
    }
  }

  // ⑤ 对新导入的论文做本地检索
  if (ingested.length === 0) return [];

  const candidates = await localRetrieval(plan, filters);
  return rerank(plan.originalQuestion, candidates);
}

async function searchProvider(
  provider: string,
  query: string,
  limit: number,
): Promise<NormalizedPaper[]> {
  switch (provider) {
    case "semantic_scholar":
      return (await searchSemanticScholar(query, limit)).map((p) => ({
        doi: p.externalIds?.DOI ?? null,
        title: p.title,
        authors: p.authors.map((a) => a.name),
        year: p.year,
        citationCount: p.citationCount,
        isRetracted: p.isRetracted,
        pdfUrl: p.openAccessPdf?.url ?? null,
        journal: p.journal?.name ?? null,
      }));
    case "crossref":
      return (await searchCrossRef(query, limit)).map((p) => ({
        doi: p.DOI,
        title: p.title[0] ?? "Untitled",
        authors: (p.author ?? []).map((a) => `${a.given ?? ""} ${a.family ?? ""}`.trim()),
        year: p.published?.["date-parts"]?.[0]?.[0] ?? null,
        citationCount: p["is-referenced-by-count"],
        isRetracted: false,
        pdfUrl: p.link?.find((l) => l["content-type"] === "application/pdf")?.URL ?? null,
        journal: p["container-title"][0] ?? null,
      }));
    case "openalex":
      return (await searchOpenAlex(query, limit)).map((p) => ({
        doi: p.doi,
        title: p.title,
        authors: p.authorships.map((a) => a.author.display_name),
        year: p.publication_year,
        citationCount: p.cited_by_count,
        isRetracted: p.is_retracted,
        pdfUrl: p.open_access.oa_url,
        journal: p.primary_location?.source?.display_name ?? null,
      }));
    default:
      return [];
  }
}

function deduplicateByDoi(papers: NormalizedPaper[]): NormalizedPaper[] {
  const seen = new Map<string, NormalizedPaper>();
  const noDoi: NormalizedPaper[] = [];

  for (const paper of papers) {
    if (paper.doi !== null) {
      const existing = seen.get(paper.doi);
      if (existing === undefined || (paper.citationCount ?? 0) > (existing.citationCount ?? 0)) {
        seen.set(paper.doi, paper);
      }
    } else {
      noDoi.push(paper);
    }
  }

  return [...seen.values(), ...noDoi];
}

function applyMetadataFilters(
  papers: NormalizedPaper[],
  filters: QueryFilters | undefined,
): NormalizedPaper[] {
  if (filters === undefined) return papers;

  return papers.filter((p) => {
    if (filters.minYear !== undefined && (p.year === null || p.year < filters.minYear)) return false;
    if (filters.maxYear !== undefined && (p.year === null || p.year > filters.maxYear)) return false;
    if (filters.minCitationCount !== undefined && (p.citationCount === null || p.citationCount < filters.minCitationCount)) return false;
    if (filters.excludeRetracted === true && p.isRetracted) return false;
    return true;
  });
}
```

- [ ] **Step 3: query-executor.ts — 集成 online/hybrid**

在 `executeQuery` 函数中，`localCandidates` 之后追加：

```typescript
// 在 ② Local Retrieval 之后追加：

let onlineCandidates: CandidateEvidence[] = [];
if (searchMode === "online" || searchMode === "hybrid") {
  write("status", { step: "online_search", detail: "Searching online databases", elapsedMs: elapsed(startedAt) });
  progress.step = "online_search";
  const t3 = Date.now();
  onlineCandidates = await onlineSearch(plan, filters, write);
  timings["online_search"] = Date.now() - t3;
}

// ③ Rerank — 修改为合并 local + online
const allCandidates = searchMode === "online" ? onlineCandidates
  : searchMode === "hybrid" ? [...localCandidates, ...onlineCandidates]
  : localCandidates;

// 后续 rerank + fuse 使用 allCandidates
```

- [ ] **Step 4: 验证编译**

---

## Task 6: 端到端验证

**Steps:**

- [ ] **Step 1: 确保外部服务运行**

```bash
# vLLM embedding + reranker
curl http://localhost:8080/health
curl http://localhost:8081/health
```

- [ ] **Step 2: Online 模式查询**

```bash
curl -X POST http://localhost:3000/api/queries \
  -H "Content-Type: application/json" \
  -d '{"question": "What methods are used for table extraction from PDFs?", "searchMode": "online"}'
# 期望: 202 + queryId
```

- [ ] **Step 3: 连接 SSE 流**

```bash
curl -N http://localhost:3000/api/queries/{queryId}/stream
# 期望: status(online_search) → status(downloading) → evidence → done
```

- [ ] **Step 4: 验证 Hybrid 模式**

```bash
curl -X POST http://localhost:3000/api/queries \
  -H "Content-Type: application/json" \
  -d '{"question": "What methods are used for table extraction?", "searchMode": "hybrid"}'
# 期望: local + online 候选合并
```

- [ ] **Step 5: 验证下载的论文**

```bash
ls data/papers/online/
# 期望: 有 PDF 文件

sqlite3 data/app.db "SELECT count(*) FROM works WHERE source_mode = 'online';"
# 期望: > 0
```

---

## Phase 5 完成标准

- [ ] `bun run typecheck` 零错误
- [ ] `bun run lint` 零警告
- [ ] Semantic Scholar / CrossRef / OpenAlex 搜索返回结果
- [ ] DOI 去重正确
- [ ] PDF 下载 + ingestion 成功
- [ ] Online 模式完整流程跑通
- [ ] Hybrid 模式正确合并 local + online 结果
- [ ] SSE 流推送 online_search + downloading 状态事件
