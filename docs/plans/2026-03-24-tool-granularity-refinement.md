# Deep Research Tool Granularity Refinement Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将当前 3 个粗粒度工具（`search_papers`、`follow_citations`、`find_similar_papers`）和 1 个双模式工具（`retrieve`）拆分为原子操作，让 agent 获得"看菜单再点菜"的能力——先看候选论文列表，再决定哪些值得 ingest。

**Architecture:** 拆分遵循"查询与副作用分离"原则：只读查询（搜索、获取引用列表）与有副作用的操作（下载/OCR/embed）分离为独立工具。底层函数（`searchAndIngestPapers`、`getS2References` 等）已经存在，拆分只是 `Tools.ts` 包装层的变化。

**Key design references:**
- **StepFun Step-DeepResearch** (arXiv 2512.20491): Atomic Capabilities 框架，将 DR 分解为原子能力分别训练
- **Medium 生产实践**: 团队把 1 个 "manage_employee" 大工具拆成 7 个后，模型立刻停止混淆操作
- **当前问题**: `search_papers` 接受 10 个 query 后黑盒执行搜索+下载+OCR+embed，agent 无法在看到候选后筛选

---

## Design Decisions

### D1: 拆分方案

| 旧工具 | 新工具 | 类型 | 说明 |
|--------|--------|------|------|
| `search_papers` | `search_online` | 只读 | 搜索学术数据库，返回候选论文元数据列表（不下载、不 ingest） |
| `search_papers` | `ingest_papers` | 副作用 | 接受论文标题/ID 列表，执行下载→OCR→chunk→embed |
| `follow_citations` | `get_references` | 只读 | 获取引用/被引列表（S2 API 或本地缓存），返回元数据 |
| `find_similar_papers` | `get_similar` | 只读 | 获取推荐论文列表（S2 Recommendations API），返回元数据 |
| `retrieve` (search mode) | `search_library` | 只读 | 语义搜索已入库论文的 chunks |
| `retrieve` (read mode) | `read_paper` | 只读 | 按页码顺序读取论文全文 chunks |
| `get_paper_details` | 保持不变 | 只读 | |
| `get_corpus_overview` | 保持不变 | 只读 | |
| `add_to_library` | 保持不变 | 副作用 | |
| `remove_paper` | 保持不变 | 副作用 | |

### D2: `search_online` 返回什么

当前 `searchAndIngestPapers` 是一体化操作。拆分后需要一个"只搜索不 ingest"的路径。

**方案：复用 `SearchDispatch.streamSearchProviders`**

`SearchDispatch.ts` 已有 `streamSearchProviders()` 函数，它搜索多个数据库并返回 `NormalizedPaper[]`。当前 `searchAndIngestPapers` 内部先调用它搜索，再调用 ingestion pipeline。我们直接暴露搜索部分。

返回格式：`SearchCandidate[]`——精简的候选论文信息，包含 `candidateId`（用于后续 `ingest_papers`）和足够的元数据让 agent 决策，但不包含全文。

```typescript
// 返回给 agent 的候选论文
interface SearchCandidate {
  candidateId: string;       // 缓存键，用于 ingest_papers
  title: string;
  authors: string;           // "First Author et al."
  year: number | null;
  journal: string | null;
  doi: string | null;
  abstract: string | null;   // 前 300 字
  citationCount: number | null;
  source: string;            // "semantic_scholar" | "crossref" | "openalex"
  pdfAvailable: boolean;     // Unpaywall 有无 OA 链接
  alreadyInLibrary: boolean;
}
```

### D3: `ingest_papers` 输入什么——候选缓存 + candidateId

Agent 看到 `search_online` 的候选列表后，选择要 ingest 的论文。

**问题：按标题 ingest 不可靠**
- 学术论文标题重名常见（"A Survey of...", "Review of...", 同一论文的 preprint/journal 版）
- 更重要的是：`search_online` 已经拿到了 `NormalizedPaper` 完整对象（DOI、S2 ID、PDF URL），再用标题重新搜一遍既不精确也浪费 API 调用

**方案：候选缓存 + candidateId**

`search_online` 搜索后将 `NormalizedPaper[]` 缓存在内存 Map 中，返回给 agent 的每个候选附带唯一 `candidateId`。`ingest_papers` 接受 `candidateId[]`，直接从缓存取 `NormalizedPaper` 对象，跳过搜索阶段直接进入 ingestion pipeline。

优势：
1. **零歧义**——candidateId 精确指向 agent 看到的那篇论文
2. **不重复搜索**——省掉一轮 API 调用
3. **更简单**——不需要 DOI+title+author 的模糊匹配逻辑

`get_references` 和 `get_similar` 返回的候选同样缓存并附带 `candidateId`，agent 用同样的 `ingest_papers` 入库。

```typescript
// SearchCandidate 增加 candidateId 字段
interface SearchCandidate {
  candidateId: string;       // 缓存键，如 "cand-1711234567-a3f2"
  title: string;
  authors: string;
  year: number | null;
  journal: string | null;
  doi: string | null;
  abstract: string | null;   // 前 300 字
  citationCount: number | null;
  source: string;
  pdfAvailable: boolean;
  alreadyInLibrary: boolean;
}

// ingest_papers 接受 candidateId
const ingestPapersParamsSchema = z.object({
  candidateIds: z.array(z.string()).min(1).max(10),
});
```

**缓存生命周期：** 与 DR session 绑定，`cleanupQuery()` 时清除（与 `ask_user` 的 pending question 清理一致）。

**`get_references` / `get_similar` 也缓存：** 这两个工具返回的候选同样进入缓存，agent 用 `ingest_papers(candidateIds)` 统一入库。

**底层实现变化：** 需要在 `searchAndIngestPapers` 基础上新增一条路径——接受 `NormalizedPaper[]` 直接 ingest（跳过搜索步骤）。当前 `searchAndIngestPapers` 的内部流程是 search → dedup → ingest pipeline，拆分后 `ingestFromCandidates(papers: NormalizedPaper[])` 只做后半段。

### D4: `get_references` 返回什么

当前 `follow_citations` 做了三件事：(1) 查本地缓存或调 S2 API 获取引用列表 → (2) 缓存结果 → (3) 自动 ingest top-5。

拆分后 `get_references` 只做 (1) 和 (2)，返回引用列表。Agent 自己决定哪些值得 `ingest_papers`。

返回格式：复用 S2 返回的基础字段。

### D5: `retrieve` 拆分为 `search_library` + `read_paper`

当前 `retrieve` 通过有无 `query` 参数来区分两个完全不同的操作。拆分后语义清晰：

- `search_library`：接受 `query` + 可选 `paperIds` 过滤 + `topK`，返回 ranked chunks
- `read_paper`：接受 `paperIds` + 可选 `startPage`/`endPage` + `topK`，返回 page-ordered chunks

### D6: 向后兼容 — Prompt 迁移

拆分工具后，所有 4 个角色的 system prompt 需要更新以引用新工具名。这是纯文本变更。

### D7: 并行研究 agent 的 ingest 冲突

多个 Research Agent 可能同时对同一篇论文调用 `ingest_papers`。当前 `searchAndIngestPapers` 已有去重逻辑（content-addressed storage + SHA-256 dedup），所以并行 ingest 同一论文是幂等的，不需要额外处理。

---

## File Structure

### Modified files

| File | Changes |
|------|---------|
| `src/Types/DeepResearch.ts` | 新增 `searchOnlineParamsSchema`、`ingestPapersParamsSchema`、`getReferencesParamsSchema`、`getSimilarParamsSchema`、`searchLibraryParamsSchema`、`readPaperParamsSchema`；删除旧的 `searchPapersParamsSchema`、`retrieveParamsSchema`、`followCitationsParamsSchema`、`findSimilarParamsSchema` |
| `src/Services/Query/DeepResearch/Tools.ts` | 重写工具定义和执行函数：6 个新工具替换 4 个旧工具 |
| `src/Services/Query/DeepResearch/Prompts.ts` | 更新 4 个角色 prompt 中的工具引用和 workflow 描述 |
| `src/Types/Library.ts` | 新增 `SearchCandidate` 类型（如果此类型文件存在） |

### New files

| File | Responsibility |
|------|---------------|
| `src/Services/Query/DeepResearch/CandidateCache.ts` | session 级候选缓存：`cacheCandidates()` / `getCandidates()` / `clearCandidateCache()`，`candidateId` → `NormalizedPaper` 映射 |

### Potentially modified

| File | Condition |
|------|-----------|
| `src/Services/Library/Operations.ts` | 拆分 `searchAndIngestPapers` 为 `searchAcademicPapers()` + `ingestFromPapers()` |
| `src/Services/Online/SearchDispatch.ts` | 如果需要暴露 `streamSearchProviders` 的同步聚合版本 |
| `src/Services/Query/DeepResearch/Orchestrator.ts` | 在 session 结束时调用 `clearCandidateCache()` |

---

## Tasks

### Task 1: 新 Zod schemas

**Files:**
- Modify: `src/Types/DeepResearch.ts`

- [ ] **Step 1: 添加新工具参数 schemas**

```typescript
// ── search_online ───
export const searchOnlineParamsSchema = z.object({
  queries: z.array(z.string()).min(1).max(10),
  databases: z.array(z.string()).optional(),
  maxResults: z.number().int().positive().default(20),
});

// ── ingest_papers ───
export const ingestPapersParamsSchema = z.object({
  candidateIds: z.array(z.string()).min(1).max(10),
});

// ── get_references ───
export const getReferencesParamsSchema = z.object({
  paperId: z.string().min(1),
  direction: z.enum(["references", "citations"]),
  limit: z.number().int().positive().default(20),
});

// ── get_similar ───
export const getSimilarParamsSchema = z.object({
  paperId: z.string().min(1),
  limit: z.number().int().positive().default(10),
});

// ── search_library ───
export const searchLibraryParamsSchema = z.object({
  query: z.string().min(1),
  paperIds: z.array(z.string()).optional(),
  topK: z.number().int().positive().default(10),
});

// ── read_paper ───
export const readPaperParamsSchema = z.object({
  paperIds: z.array(z.string()).min(1),
  topK: z.number().int().positive().default(50),
  startPage: z.number().optional(),
  endPage: z.number().optional(),
});
```

- [ ] **Step 2: 删除旧 schemas**

删除 `searchPapersParamsSchema`、`retrieveParamsSchema`、`followCitationsParamsSchema`、`findSimilarParamsSchema` 及其 type exports。

- [ ] **Step 3: 添加 `SearchCandidate` schema**

```typescript
export const searchCandidateSchema = z.object({
  candidateId: z.string(),
  title: z.string(),
  authors: z.string(),
  year: z.number().nullable(),
  journal: z.string().nullable(),
  doi: z.string().nullable(),
  abstract: z.string().nullable(),
  citationCount: z.number().nullable(),
  source: z.string(),
  pdfAvailable: z.boolean(),
  alreadyInLibrary: z.boolean(),
});
export type SearchCandidate = z.infer<typeof searchCandidateSchema>;
```

- [ ] **Step 4: Commit**

```
refactor(dr): replace coarse tool schemas with atomic tool schemas
```

---

### Task 2: 候选缓存 + 只搜索不 ingest 的底层函数

**Files:**
- Create: `src/Services/Query/DeepResearch/CandidateCache.ts`
- Modify: `src/Services/Library/Operations.ts`

候选缓存是一个 session 级别的内存 Map，将 `candidateId` 映射到 `NormalizedPaper` 对象。

- [ ] **Step 1: 创建 `CandidateCache.ts`**

```typescript
import type { NormalizedPaper } from "@/Types/Retrieval";

const cache = new Map<string, NormalizedPaper>();

/** Store candidates and return candidateIds */
export function cacheCandidates(papers: NormalizedPaper[]): string[] {
  return papers.map((p) => {
    const id = `cand-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    cache.set(id, p);
    return id;
  });
}

/** Retrieve cached candidates by IDs. Throws if any ID not found. */
export function getCandidates(ids: string[]): NormalizedPaper[] {
  return ids.map((id) => {
    const p = cache.get(id);
    if (p == null) throw new Error(`Candidate not found: ${id} (expired or invalid)`);
    return p;
  });
}

/** Clean up all candidates (call when DR session ends). */
export function clearCandidateCache(): void {
  cache.clear();
}
```

- [ ] **Step 2: 阅读 `Operations.ts` 中 `searchAndIngestPapers` 的实现**

确认其内部流程：
1. 调用 `streamSearchProviders()` → `NormalizedPaper[]`
2. 去重
3. 调用 ingestion pipeline

提取步骤 1-2 为独立的 `searchAcademicPapers()` 函数。
提取步骤 3 为 `ingestFromPapers(papers: NormalizedPaper[], ...)` 函数，接受已有的 `NormalizedPaper[]` 直接 ingest。

- [ ] **Step 3: 提取 `searchAcademicPapers()` 函数**

```typescript
/**
 * Search academic databases WITHOUT ingesting.
 * Returns deduplicated NormalizedPaper[].
 */
export async function searchAcademicPapers(
  queries: string[],
  maxResults: number,
  signal?: AbortSignal,
): Promise<NormalizedPaper[]> {
  // 复用现有搜索逻辑（streamSearchProviders + dedup），但不调用 ingestion pipeline
}
```

- [ ] **Step 4: 提取 `ingestFromPapers()` 函数**

```typescript
/**
 * Ingest pre-fetched NormalizedPaper[] into a library.
 * Skips the search step — goes straight to download → OCR → chunk → embed.
 */
export async function ingestFromPapers(
  papers: NormalizedPaper[],
  libraryId: string,
  onProgress?: (detail: string) => void,
  signal?: AbortSignal,
): Promise<{ ingested: string[] }> {
  // 复用 searchAndIngestPapers 的后半段逻辑
}
```

- [ ] **Step 5: Commit**

```
refactor(library): extract searchAcademicPapers + ingestFromPapers, add CandidateCache
```

---

### Task 3: 重写 Tools.ts 工具定义

**Files:**
- Modify: `src/Services/Query/DeepResearch/Tools.ts`

- [ ] **Step 1: 替换工具定义**

删除 `TOOL_SEARCH_PAPERS`、`TOOL_FOLLOW_CITATIONS`、`TOOL_FIND_SIMILAR`、`TOOL_RETRIEVE`，替换为：

```typescript
const TOOL_SEARCH_ONLINE: ToolSpec = {
  name: "search_online",
  description:
    "Search academic databases (Semantic Scholar, CrossRef, OpenAlex). Returns candidate paper metadata (title, abstract, journal, citations) WITHOUT downloading or ingesting. Review results and call ingest_papers on papers worth reading in full.",
  parameters: toParams(searchOnlineParamsSchema),
};

const TOOL_INGEST_PAPERS: ToolSpec = {
  name: "ingest_papers",
  description:
    "Download, OCR, chunk, and embed selected papers into the research library. Pass candidateIds from search_online, get_references, or get_similar results. Papers are then searchable via search_library.",
  parameters: toParams(ingestPapersParamsSchema),
};

const TOOL_GET_REFERENCES: ToolSpec = {
  name: "get_references",
  description:
    "Get a paper's reference list (backward citations) or citing papers (forward citations) from Semantic Scholar. Returns candidate metadata with candidateIds — call ingest_papers with selected candidateIds to add them to the library.",
  parameters: toParams(getReferencesParamsSchema),
};

const TOOL_GET_SIMILAR: ToolSpec = {
  name: "get_similar",
  description:
    "Find semantically similar papers via Semantic Scholar Recommendations API. Returns candidate metadata with candidateIds — call ingest_papers with selected candidateIds.",
  parameters: toParams(getSimilarParamsSchema),
};

const TOOL_SEARCH_LIBRARY: ToolSpec = {
  name: "search_library",
  description:
    "Semantic search across ingested papers in the research library. Returns ranked chunks with content, score, paper metadata, and traceability (objectId for citations). Use for finding specific evidence.",
  parameters: toParams(searchLibraryParamsSchema),
};

const TOOL_READ_PAPER: ToolSpec = {
  name: "read_paper",
  description:
    "Read a paper's full content in page order. Returns chunks ordered by page number. Use when you need to understand a paper's full argument, not just keyword-matched snippets. Zero cost (local DB).",
  parameters: toParams(readPaperParamsSchema),
};
```

- [ ] **Step 2: 更新 role-based tool sets**

```typescript
export const COORDINATOR_TOOLS: ToolSpec[] = [
  TOOL_SEARCH_LIBRARY,
  TOOL_GET_PAPER_DETAILS,
  TOOL_GET_CORPUS_OVERVIEW,
  TOOL_SEARCH_ONLINE,
  TOOL_INGEST_PAPERS,
  TOOL_ADD_TO_LIBRARY,
];

export const RESEARCH_AGENT_TOOLS: ToolSpec[] = [
  TOOL_SEARCH_LIBRARY,
  TOOL_READ_PAPER,
  TOOL_GET_PAPER_DETAILS,
  TOOL_SEARCH_ONLINE,
  TOOL_INGEST_PAPERS,
  TOOL_GET_REFERENCES,
  TOOL_GET_SIMILAR,
  TOOL_REPORT_STATUS,
];

export const EVALUATOR_TOOLS: ToolSpec[] = [
  TOOL_SEARCH_LIBRARY,
  TOOL_READ_PAPER,
  TOOL_GET_PAPER_DETAILS,
  TOOL_GET_CORPUS_OVERVIEW,
  TOOL_REMOVE_PAPER,
  TOOL_REPORT_EVALUATION,
];

export const WRITER_TOOLS: ToolSpec[] = [
  TOOL_SEARCH_LIBRARY,
  TOOL_READ_PAPER,
  TOOL_GET_PAPER_DETAILS,
  TOOL_GET_CORPUS_OVERVIEW,
];
```

- [ ] **Step 3: Commit**

```
refactor(dr): replace coarse tools with atomic tool definitions
```

---

### Task 4: 重写工具执行函数

**Files:**
- Modify: `src/Services/Query/DeepResearch/Tools.ts`

- [ ] **Step 1: 重写 `executeTool` switch**

替换旧 case 为新工具名，每个 case 调用对应的新执行函数。

- [ ] **Step 2: 实现 `executeSearchOnline`**

```typescript
import { searchAcademicPapers } from "@/Services/Library/Operations";
import { cacheCandidates } from "./CandidateCache";

async function executeSearchOnline(
  params: z.infer<typeof searchOnlineParamsSchema>,
  ctx: ToolContext,
): Promise<SearchCandidate[]> {
  const papers = await searchAcademicPapers(params.queries, params.maxResults, ctx.signal);
  const candidateIds = cacheCandidates(papers);

  // 检查哪些已在库中（通过 DOI 或标题匹配）
  const libraryPapers = listLibraryPapers(ctx.libraryId);
  const libraryDois = new Set(libraryPapers.map((p) => p.doi).filter(Boolean));

  return papers.map((p, i) => ({
    candidateId: candidateIds[i],
    title: p.title,
    authors: p.authors?.slice(0, 3).join(", ") ?? "",
    year: p.year ?? null,
    journal: p.journal ?? null,
    doi: p.doi ?? null,
    abstract: p.abstract?.slice(0, 300) ?? null,
    citationCount: p.citationCount ?? null,
    source: p.source,
    pdfAvailable: p.pdfUrl != null,
    alreadyInLibrary: p.doi != null && libraryDois.has(p.doi),
  }));
}
```

- [ ] **Step 3: 实现 `executeIngestPapers`**

```typescript
import { getCandidates } from "./CandidateCache";
import { ingestFromPapers } from "@/Services/Library/Operations";

async function executeIngestPapers(
  params: z.infer<typeof ingestPapersParamsSchema>,
  ctx: ToolContext,
): Promise<PaperMetadata[]> {
  // 从缓存取 NormalizedPaper 对象，直接 ingest（跳过搜索）
  const papers = getCandidates(params.candidateIds);
  const result = await ingestFromPapers(
    papers,
    ctx.libraryId,
    (detail) => ctx.write("dr_agent_tool", { agentId: ctx.agentId, tool: "ingest_papers", detail }),
    ctx.signal,
  );
  if (result.ingested.length === 0) return [];
  const ingestedSet = new Set(result.ingested);
  return listLibraryPapers(ctx.libraryId).filter((p) => ingestedSet.has(p.paperId));
}
```

- [ ] **Step 4: 实现 `executeGetReferences`**

```typescript
async function executeGetReferences(
  params: z.infer<typeof getReferencesParamsSchema>,
  ctx: ToolContext,
): Promise<SearchCandidate[]> {
  // 1. Check local cache
  const cached = getCachedReferences(params.paperId);
  if (cached.length > 0) {
    // 缓存命中：构造 NormalizedPaper 并放入候选缓存
    const normalizedPapers = cached.slice(0, params.limit).map((r) => ({
      title: r.citedTitle,
      authors: r.citedAuthors ?? [],
      year: r.citedYear ?? undefined,
      journal: r.citedJournal ?? undefined,
      doi: r.citedDoi ?? undefined,
      source: "s2_cache" as const,
    }));
    const candidateIds = cacheCandidates(normalizedPapers as NormalizedPaper[]);
    return normalizedPapers.map((p, i) => ({
      candidateId: candidateIds[i],
      title: p.title,
      authors: p.authors.join(", "),
      year: p.year ?? null,
      journal: p.journal ?? null,
      doi: p.doi ?? null,
      abstract: null,
      citationCount: null,
      source: "s2_cache",
      pdfAvailable: false,
      alreadyInLibrary: false, // TODO: check
    }));
  }

  // 2. S2 API call
  const s2Id = getWorkS2Id(params.paperId);
  if (s2Id == null) return [];

  const s2Config = getSettings().onlineSearch.searchProviders.find((p) => p.provider === "semantic_scholar");
  const apiKey = s2Config != null && "apiKey" in s2Config ? s2Config.apiKey : undefined;

  const papers =
    params.direction === "references"
      ? await getS2References(s2Id, params.limit, apiKey)
      : await getS2Citations(s2Id, params.limit, apiKey);

  // 3. Cache references in DB
  if (papers.length > 0) {
    cacheReferences(
      params.paperId,
      papers.map((p, i) => ({
        refIndex: i,
        citedDoi: p.externalIds?.DOI ?? null,
        citedS2Id: p.paperId ?? null,
        citedTitle: p.title,
        citedAuthors: p.authors?.map((a) => a.name) ?? null,
        citedYear: p.year ?? null,
        citedJournal: p.journal?.name ?? null,
      })),
      "s2_api",
    );
  }

  // 4. Cache as candidates + return SearchCandidate[]
  const candidateIds = cacheCandidates(papers as unknown as NormalizedPaper[]); // 需要 S2→NormalizedPaper 转换
  return papers.map((p, i) => ({
    candidateId: candidateIds[i],
    title: p.title,
    authors: p.authors?.map((a) => a.name).join(", ") ?? "",
    year: p.year ?? null,
    journal: p.journal?.name ?? null,
    doi: p.externalIds?.DOI ?? null,
    abstract: p.abstract?.slice(0, 300) ?? null,
    citationCount: p.citationCount ?? null,
    source: "semantic_scholar",
    pdfAvailable: p.openAccessPdf?.url != null,
    alreadyInLibrary: false, // TODO: check
  }));
}
```

- [ ] **Step 5: 实现 `executeGetSimilar`**

类似 `executeGetReferences`，调用 `getS2Recommendations` 后返回 `SearchCandidate[]`，不 ingest。

- [ ] **Step 6: 拆分 `executeRetrieve` 为 `executeSearchLibrary` + `executeReadPaper`**

将现有 `executeRetrieve` 的两个分支分别提取为独立函数。`executeSearchLibrary` 包含 ANN+FTS→RRF 逻辑；`executeReadPaper` 包含 `readPaperChunks` 逻辑。

- [ ] **Step 7: Commit**

```
refactor(dr): implement atomic tool execution functions
```

---

### Task 5: Prompt 更新

**Files:**
- Modify: `src/Services/Query/DeepResearch/Prompts.ts`

- [ ] **Step 1: 更新 Coordinator prompt**

将 warm-up phase 中的 `retrieve` 改为 `search_library`；将 `search_papers` 改为 `search_online` → `ingest_papers` 两步流程。

- [ ] **Step 2: 更新 Research Agent prompt workflow**

当前 workflow：
```
1. retrieve → 2. search_papers → 3. retrieve → 4. follow_citations → 5. find_similar_papers → 6. report_status
```

新 workflow：
```
1. search_library (check local) →
2. search_online (find candidates) →
3. Review candidates, ingest_papers (selective download) →
4. search_library (find evidence in new papers) →
5. read_paper (deep read key papers) →
6. get_references / get_similar (expand) →
7. ingest_papers (selective) →
8. report_status
```

关键变化：强调"先看候选再决定 ingest"的决策循环。

- [ ] **Step 3: 更新 Evaluator prompt**

将 `retrieve` 替换为 `search_library` + `read_paper`。

- [ ] **Step 4: 更新 Writer prompt**

将 `retrieve` 替换为 `search_library` + `read_paper`。

- [ ] **Step 5: Commit**

```
refactor(dr): update all role prompts for atomic tools
```

---

### Task 6: 验证

- [ ] **Step 1: `npx tsc --noEmit` 编译检查**
- [ ] **Step 2: 端到端测试 — 发起 deep_research 查询，观察 agent 是否先 `search_online` 再选择性 `ingest_papers`**
- [ ] **Step 3: Commit**

---

## 工具数量对比

| 指标 | 旧（10 个） | 新（12 个） |
|------|------------|------------|
| 粗粒度（搜索+ingest 合一） | 3 | 0 |
| 双模式（一个工具两种行为） | 1 | 0 |
| 只读工具 | 2 | 7 |
| 副作用工具 | 4 | 3 |
| Terminal 工具 | 2 | 2 |

Agent 现在有 7 个只读工具可以"免费"调用（零副作用、毫秒级响应），3 个副作用工具需要显式决策。信息获取和行动执行完全解耦。

## 新工具交互流程

```
Agent: search_online(["GLP-1 cardiovascular RCT"])
       ↓ 返回 15 篇候选（candidateId/title/abstract/citations/journal）
Agent: [审阅候选] 选择 5 篇高引用 Q1 论文
Agent: ingest_papers(["cand-xxx-a3f2", "cand-xxx-b7c1", ...])
       ↓ 从缓存取 NormalizedPaper，直接下载→OCR→embed（~2min，无重复搜索）
Agent: search_library("GLP-1 MACE hazard ratio")
       ↓ 返回 ranked chunks with evidence
Agent: read_paper(["paper-123"], startPage=5, endPage=8)
       ↓ 返回全文 chunks（结果/讨论部分）
Agent: get_references("paper-123", "references")
       ↓ 返回 42 篇引用列表（元数据 + candidateId）
Agent: [审阅引用] 选择 2 篇 foundational papers
Agent: ingest_papers(["cand-xxx-d9e4", "cand-xxx-f1a8"])
```

对比旧流程：
```
Agent: search_papers(["GLP-1 cardiovascular RCT"])  ← 黑盒，15 篇全部 ingest，无法筛选
Agent: retrieve("GLP-1 MACE hazard ratio")
Agent: follow_citations("paper-123", "references")  ← 自动 ingest top-5，无法选择
```
