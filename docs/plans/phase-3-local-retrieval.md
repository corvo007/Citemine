# Phase 3: Local 检索

> **前置依赖:** Phase 2（Ingestion — SQLite + LanceDB 有数据）
> **产出:** 对已导入的论文执行本地查询，返回排序后的 CandidateEvidence
> **参考:** 设计文档 §3.3–§3.4（召回策略）、§4.1（Local 模式链路）、§4.2（模块边界）

---

## Task 1: Query 类型定义

**Files:**
- Create: `src/types/query.ts`

**Steps:**

- [ ] **Step 1: 定义查询相关类型**

```typescript
// src/types/query.ts
import type { ObjectType, SourceMode, ViewType } from "@/types/retrieval";

/** 查询模式 */
export type SearchMode = "local" | "online" | "hybrid";

/** 查询状态 */
export type QueryStatus = "queued" | "searching" | "answering" | "done" | "error";

/** LLM 生成的查询计划 */
export interface QueryPlan {
  originalQuestion: string;
  rewrites: string[];           // 语义改写变体 (2-3 个)
  keyphrases: string[];         // 关键短语 (FTS 用)
  keywords: string[];           // 关键词 (辅助匹配)
}

/** 检索策略标识 */
export type RetrievalStrategy = "fts" | "ann" | "visual";

/** 一次检索中的候选证据 */
export interface CandidateEvidence {
  viewId: string;
  objectId: string;
  workId: string;
  objectType: ObjectType;
  viewType: ViewType;
  content: string;
  pageNum: number | null;
  caption: string | null;
  sourceMode: SourceMode;
  strategy: RetrievalStrategy;
  rank: number;                 // 在该策略中的排名
  rrfScore: number;             // RRF 融合后的得分
  rerankScore: number | null;   // Reranker 打分（rerank 后填充）
}

/** 查询过滤条件 */
export interface QueryFilters {
  minYear?: number;
  maxYear?: number;
  minCitationCount?: number;
  minSourceQuality?: number;
  excludeRetracted?: boolean;
}

/** SSE 事件类型 */
export type SseEventType = "status" | "evidence" | "answer_delta" | "answer" | "error" | "done";

/** SSE status 事件数据 */
export interface SseStatusEvent {
  step: string;
  detail: string;
  elapsedMs: number;
}

/** SSE evidence 事件数据 */
export interface SseEvidenceEvent {
  contextId: string;
  summary: string;
  score: number;
  sourceText: string | null;
  docTitle: string | null;
  docAuthors: string[] | null;
  docYear: number | null;
  media: Array<{
    mediaType: string;
    filePath: string | null;
    tableMarkdown: string | null;
    description: string | null;
  }>;
}
```

- [ ] **Step 2: 验证编译**

---

## Task 2: RRF 工具函数

**Files:**
- Create: `src/lib/rrf.ts`

**Steps:**

- [ ] **Step 1: Reciprocal Rank Fusion 实现**

```typescript
// src/lib/rrf.ts
import type { CandidateEvidence } from "@/types/query";

/**
 * Reciprocal Rank Fusion: score = Σ 1/(K + rank)
 * 将多组按不同策略排序的候选合并为一个排序列表。
 * 同一 objectId 在不同策略/查询变体中的得分累加。
 */
export function rrfFuse(
  candidateLists: CandidateEvidence[][],
  k: number = 60,
): CandidateEvidence[] {
  const scoreMap = new Map<string, { candidate: CandidateEvidence; score: number }>();

  for (const list of candidateLists) {
    for (const candidate of list) {
      const key = candidate.objectId; // 按 objectId 去重合并
      const rrfScore = 1 / (k + candidate.rank);

      const existing = scoreMap.get(key);
      if (existing !== undefined) {
        existing.score += rrfScore;
        // 保留最高单项得分的候选作为代表
        if (rrfScore > 1 / (k + existing.candidate.rank)) {
          existing.candidate = { ...candidate, rrfScore: existing.score };
        } else {
          existing.candidate = { ...existing.candidate, rrfScore: existing.score };
        }
      } else {
        scoreMap.set(key, {
          candidate: { ...candidate, rrfScore },
          score: rrfScore,
        });
      }
    }
  }

  // 按累积 RRF 得分降序排列
  return Array.from(scoreMap.values())
    .sort((a, b) => b.score - a.score)
    .map((entry) => ({ ...entry.candidate, rrfScore: entry.score }));
}
```

- [ ] **Step 2: 验证编译**

---

## Task 3: Query Planner

**Files:**
- Create: `src/services/query-planner.ts`

**Steps:**

- [ ] **Step 1: LLM 查询变体生成**

```typescript
// src/services/query-planner.ts
import OpenAI from "openai";
import { getSettings } from "@/services/settings";
import type { QueryPlan } from "@/types/query";

/** 用 LLM 将用户问题扩展为多个检索变体 */
export async function planQuery(question: string): Promise<QueryPlan> {
  const { llm } = getSettings();
  const client = new OpenAI({ baseURL: llm.baseUrl, apiKey: llm.apiKey });

  const response = await client.chat.completions.create({
    model: llm.model,
    messages: [
      {
        role: "system",
        content: `You are a search query expansion assistant for academic papers.
Given a research question, generate:
1. "rewrites": 2-3 semantically different search queries that capture the same intent
2. "keyphrases": 3-5 key phrases for full-text search (exact academic terms)
3. "keywords": 5-8 individual keywords

Respond in JSON format: {"rewrites": [...], "keyphrases": [...], "keywords": [...]}`,
      },
      { role: "user", content: question },
    ],
    response_format: { type: "json_object" },
    temperature: 0.3,
  });

  const content = response.choices[0]?.message?.content;
  if (content === undefined || content === null) {
    throw new Error("LLM returned empty response for query planning");
  }

  const parsed: unknown = JSON.parse(content);
  return validateQueryPlan(question, parsed);
}

function validateQueryPlan(question: string, raw: unknown): QueryPlan {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Invalid query plan format");
  }
  const obj = raw as Record<string, unknown>;

  const rewrites = Array.isArray(obj["rewrites"])
    ? (obj["rewrites"] as string[])
    : [question];
  const keyphrases = Array.isArray(obj["keyphrases"])
    ? (obj["keyphrases"] as string[])
    : [question];
  const keywords = Array.isArray(obj["keywords"])
    ? (obj["keywords"] as string[])
    : [];

  return { originalQuestion: question, rewrites, keyphrases, keywords };
}
```

- [ ] **Step 2: 验证编译**

---

## Task 4: Local Retrieval — FTS5 + LanceDB + RRF

**Files:**
- Create: `src/services/local-retrieval.ts`

**Steps:**

- [ ] **Step 1: FTS5 词法检索**

```typescript
// src/services/local-retrieval.ts
import { sqlite, db, getLanceDb } from "@/db/client";
import { retrievalViews, works, evidenceObjects } from "@/db/schema";
import { rrfFuse } from "@/lib/rrf";
import { embedText } from "@/providers/llm";
import { getSettings } from "@/services/settings";
import type { CandidateEvidence, QueryPlan, QueryFilters } from "@/types/query";
import type { EmbeddingRecord } from "@/types/retrieval";
import { eq, and, gte, lte, inArray } from "drizzle-orm";

/** FTS5 全文检索 */
function ftsSearch(phrases: string[], limit: number): CandidateEvidence[] {
  const results: CandidateEvidence[] = [];

  for (const phrase of phrases) {
    // FTS5 MATCH 语法，用双引号包裹短语
    const ftsQuery = `"${phrase.replace(/"/g, '""')}"`;
    const stmt = sqlite.prepare(`
      SELECT rv.id, rv.object_id, rv.work_id, rv.object_type,
             rv.view_type, rv.content, rv.page_num,
             eo.caption, w.source_mode,
             rank
      FROM retrieval_views_fts fts
      JOIN retrieval_views rv ON rv.rowid = fts.rowid
      JOIN evidence_objects eo ON eo.id = rv.object_id
      JOIN works w ON w.id = rv.work_id
      WHERE retrieval_views_fts MATCH ?
      ORDER BY rank
      LIMIT ?
    `);

    const rows = stmt.all(ftsQuery, limit) as FtsRow[];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      results.push({
        viewId: row.id,
        objectId: row.object_id,
        workId: row.work_id,
        objectType: row.object_type as CandidateEvidence["objectType"],
        viewType: row.view_type as CandidateEvidence["viewType"],
        content: row.content,
        pageNum: row.page_num,
        caption: row.caption,
        sourceMode: row.source_mode as CandidateEvidence["sourceMode"],
        strategy: "fts",
        rank: i + 1,
        rrfScore: 0,
        rerankScore: null,
      });
    }
  }

  return results;
}

interface FtsRow {
  id: string; object_id: string; work_id: string;
  object_type: string; view_type: string; content: string;
  page_num: number | null; caption: string | null;
  source_mode: string; rank: number;
}

/** LanceDB 向量检索 */
async function annSearch(queryTexts: string[], limit: number): Promise<CandidateEvidence[]> {
  const lanceDb = await getLanceDb();
  const tableNames = await lanceDb.tableNames();
  if (!tableNames.includes("embeddings")) return [];

  const table = await lanceDb.openTable("embeddings");
  const allResults: CandidateEvidence[] = [];

  for (const text of queryTexts) {
    const queryVector = await embedText(text);
    const results = await table
      .search(queryVector)
      .limit(limit)
      .toArray() as Array<EmbeddingRecord & { _distance: number }>;

    for (let i = 0; i < results.length; i++) {
      const r = results[i]!;
      allResults.push({
        viewId: r.id,
        objectId: r.objectId,
        workId: r.workId,
        objectType: r.objectType as CandidateEvidence["objectType"],
        viewType: r.viewType as CandidateEvidence["viewType"],
        content: "",  // 向量搜索不返回原文，后续从 SQLite 补充
        pageNum: r.pageNum,
        caption: r.caption,
        sourceMode: r.sourceMode as CandidateEvidence["sourceMode"],
        strategy: "ann",
        rank: i + 1,
        rrfScore: 0,
        rerankScore: null,
      });
    }
  }

  return allResults;
}

/** 本地双路召回 + RRF 融合 */
export async function localRetrieval(
  plan: QueryPlan,
  filters?: QueryFilters,
): Promise<CandidateEvidence[]> {
  const { retrieval } = getSettings();
  const limit = retrieval.maxCandidates;

  // 并行执行 FTS + ANN
  const [ftsResults, annResults] = await Promise.all([
    Promise.resolve(ftsSearch(plan.keyphrases, limit)),
    annSearch([plan.originalQuestion, ...plan.rewrites], limit),
  ]);

  // RRF 融合
  const fused = rrfFuse([ftsResults, annResults], retrieval.rrfK);

  // 应用元数据过滤（如果有）
  if (filters !== undefined) {
    return applyFilters(fused, filters);
  }

  return fused;
}

function applyFilters(
  candidates: CandidateEvidence[],
  filters: QueryFilters,
): CandidateEvidence[] {
  // 批量查询 works 表元数据进行过滤
  const workIds = [...new Set(candidates.map((c) => c.workId))];
  const worksData = db.select().from(works)
    .where(inArray(works.id, workIds)).all();

  const workMap = new Map(worksData.map((w) => [w.id, w]));

  return candidates.filter((c) => {
    const work = workMap.get(c.workId);
    if (work === undefined) return false;

    if (filters.minYear !== undefined && (work.year === null || work.year < filters.minYear)) return false;
    if (filters.maxYear !== undefined && (work.year === null || work.year > filters.maxYear)) return false;
    if (filters.minCitationCount !== undefined && (work.citationCount === null || work.citationCount < filters.minCitationCount)) return false;
    if (filters.excludeRetracted === true && work.isRetracted === 1) return false;

    return true;
  });
}
```

- [ ] **Step 2: 验证编译**

---

## Task 5: Reranker

**Files:**
- Create: `src/services/reranker.ts`
- Modify: `src/providers/llm.ts` — 追加 rerank 函数

**Steps:**

- [ ] **Step 1: providers/llm.ts — 追加 rerank**

```typescript
// 在 src/providers/llm.ts 末尾追加

/** 调用 vLLM reranker 端点 */
export async function rerankCandidates(
  query: string,
  documents: string[],
): Promise<number[]> {
  const { reranker } = getSettings();
  const client = new OpenAI({
    baseURL: reranker.baseUrl,
    apiKey: reranker.apiKey ?? "dummy",
  });

  // vLLM /v1/score 端点
  const response = await fetch(`${reranker.baseUrl}/v1/score`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: reranker.model,
      text_1: query,
      text_2: documents,
    }),
  });

  if (!response.ok) {
    throw new Error(`Reranker API error: ${response.status} ${await response.text()}`);
  }

  const data = (await response.json()) as { data: Array<{ score: number }> };
  return data.data.map((d) => d.score);
}
```

- [ ] **Step 2: services/reranker.ts**

```typescript
// src/services/reranker.ts
import { rerankCandidates } from "@/providers/llm";
import { getSettings } from "@/services/settings";
import type { CandidateEvidence } from "@/types/query";

/** 对 RRF 融合后的候选做 rerank，返回 top-N */
export async function rerank(
  query: string,
  candidates: CandidateEvidence[],
): Promise<CandidateEvidence[]> {
  const { reranker } = getSettings();

  if (candidates.length === 0) return [];

  const documents = candidates.map((c) => c.content);
  const scores = await rerankCandidates(query, documents);

  // 将 rerank 分数写入候选
  const scored = candidates.map((c, i) => ({
    ...c,
    rerankScore: scores[i] ?? 0,
  }));

  // 按 rerank 分数降序，取 top-N
  return scored
    .sort((a, b) => (b.rerankScore ?? 0) - (a.rerankScore ?? 0))
    .slice(0, reranker.topN);
}
```

- [ ] **Step 3: 验证编译**

---

## Task 6: Candidate Fusion

**Files:**
- Create: `src/services/candidate-fusion.ts`

**Steps:**

- [ ] **Step 1: 多信号排序**

```typescript
// src/services/candidate-fusion.ts
import type { CandidateEvidence } from "@/types/query";

/**
 * 多信号排序：合并 local + online 候选。
 * Phase 3 只有 local，Phase 5 会扩展支持 online。
 * 按 rerankScore（如有）→ rrfScore 排序。
 */
export function fuseCandidates(
  ...lists: CandidateEvidence[][]
): CandidateEvidence[] {
  // 按 objectId 去重，保留最高分
  const map = new Map<string, CandidateEvidence>();

  for (const list of lists) {
    for (const c of list) {
      const existing = map.get(c.objectId);
      if (existing === undefined || score(c) > score(existing)) {
        map.set(c.objectId, c);
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => score(b) - score(a));
}

function score(c: CandidateEvidence): number {
  // 优先用 rerank 分数，没有就用 RRF 分数
  return c.rerankScore ?? c.rrfScore;
}
```

- [ ] **Step 2: 验证编译**

---

## Task 7: 端到端验证

**Steps:**

- [ ] **Step 1: 确保 Phase 2 数据存在**

```bash
sqlite3 data/app.db "SELECT count(*) FROM retrieval_views;"
# 期望: > 0
```

- [ ] **Step 2: 写一个临时脚本验证完整检索流程**

```typescript
// scripts/test-local-retrieval.ts
import { initializeDatabase } from "@/db/seed";
import { planQuery } from "@/services/query-planner";
import { localRetrieval } from "@/services/local-retrieval";
import { rerank } from "@/services/reranker";

await initializeDatabase();

const plan = await planQuery("What methods are used for table extraction from PDFs?");
console.log("[Plan]", JSON.stringify(plan, null, 2));

const candidates = await localRetrieval(plan);
console.log("[Retrieval] Candidates:", candidates.length);
console.log("[Top 5]", candidates.slice(0, 5).map((c) => ({
  type: c.objectType,
  strategy: c.strategy,
  rrfScore: c.rrfScore.toFixed(4),
  content: c.content.slice(0, 80),
})));

const reranked = await rerank(plan.originalQuestion, candidates);
console.log("[Reranked] Top:", reranked.length);
console.log("[Top 3]", reranked.slice(0, 3).map((c) => ({
  type: c.objectType,
  rerankScore: c.rerankScore?.toFixed(4),
  content: c.content.slice(0, 80),
})));
```

```bash
bun run scripts/test-local-retrieval.ts
# 期望:
# - Plan 返回查询变体
# - Retrieval 返回 > 0 候选
# - Reranked 返回排序后的 top-N
```

- [ ] **Step 3: 验证完成后删除临时脚本**

---

## Phase 3 完成标准

- [ ] `bun run typecheck` 零错误
- [ ] `bun run lint` 零警告
- [ ] Query planner 生成合理的查询变体
- [ ] FTS5 返回词法匹配结果
- [ ] LanceDB ANN 返回语义匹配结果
- [ ] RRF 融合正确合并两路结果
- [ ] Reranker 重排后排序合理
- [ ] 完整 local 检索管线跑通
