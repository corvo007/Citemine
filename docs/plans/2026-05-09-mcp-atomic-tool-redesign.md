# MCP 原子工具重新设计

> 日期：2026-05-09
> 状态：设计完成，待实施
> 前置依赖：无（现有 MCP server + daemon 架构不变）

## 1. 问题定义

当前 MCP server 暴露 4 个工具（search / search_online / get_search_result / deep_research），其中 `search` 是一个 monolithic 工具——内部运行完整的 RAG pipeline（Planner LLM → 多源检索 → Rerank → Answer LLM），本质是 **agent-in-agent**：外部 agent 调用一个内部包含两个 LLM 决策步骤的黑盒，丧失了所有中间编排权。

**核心洞察**（用户提出）：MCP 的消费者 100% 是 AI agent。CLI 有人用也有脚本用，封装合理；但 MCP 没有"自动化脚本"场景——给 agent 再外挂一个 agent 是错误的。应该像 DR 给内部 agent 暴露工具一样，给外部 agent 暴露原子工具。

这直接应用了 CLAUDE.md 第一条 agent 工具设计原则："Don't make judgments at the tool layer that the agent should make at runtime."

**成功标准**：
- 外部 agent 用 MCP 原子工具能完成与 DR 内部 agent 等价的操作（搜索、获取全文、检索证据、读论文、管理论文库）
- 零 LLM 调用在 MCP 工具层面发生——所有 AI 判断由外部 agent 自己做
- 工具数在 5-15 范围内（竞品甜蜜点）
- CLI 保持现有封装式命令不变

## 2. 调研发现

### 2.1 DR 内部工具体系

DR 给内部 agent 暴露 12 个工具，分为两类：

**领域工具（9 个）——应暴露给外部 agent：**

| 工具 | 功能 | 耗时 |
|------|------|------|
| search_online | 多源学术搜索 + enrichment + rerank | 5-30s |
| ingest_papers | 下载 + OCR + chunk + embed | 30s-min |
| get_references | S2 反向/正向引用 | 1-10s |
| find_similar | S2 推荐 | 1-8s |
| search_library | FTS5 + ANN 混合检索 | 1-3s |
| read_paper | 按 chunk 范围读论文原文 | <500ms |
| get_paper_details | 单篇论文完整元数据 | <100ms |
| get_corpus_overview | 库统计（论文数、年份分布、期刊分层等） | <200ms |
| add_to_library / remove_paper | 论文库标签管理 | <50ms |

**Agent 内部原语（3 个）——不暴露：**
- ask_user（交互式，MCP 不适用）
- batch_execute（编排原语，外部 agent 自己处理并发）
- manage_todo（内部状态管理）

### 2.2 竞品 MCP 工具设计模式

| 模式 | 代表 | 工具数 | 评价 |
|------|------|--------|------|
| Monolithic | paper-qa MCP (menyoung) | 2 | agent-in-agent，零可组合性 |
| 过度原子化 | S2-fastmcp (zongmin-yu) | 16 | 30+ 工具性能悬崖 |
| **甜蜜点** | **Anthropic PubMed** | **7** | **官方标杆，每个工具一个领域操作** |
| 甜蜜点 + Prompt | arxiv-mcp (blazickjp) | 8+4 Prompts | Prompt 编排工具组合 |
| 极简 + Prompt | mcp-simple-pubmed | 3+3 Prompts | Prompt 教领域方法论 |

**关键数据点**（Phil Schmid / Speakeasy / GitHub Copilot）：
- 5-15 工具/server 是推荐范围
- 30+ 工具：性能悬崖
- GitHub Copilot 从 40 工具砍到 13：benchmark +2-5%、延迟 -400ms
- 每个工具定义消耗 ~250-500 tokens context

**MCP Prompts 发现**：13 个学术 MCP server 中仅 2 个使用 Prompts，但 Prompts 是教 agent 组合原子工具的最佳机制。arxiv-mcp 的 `literature_review` Prompt 和 pubmed-mcp 的 `Systematic Review Search` Prompt 是成功案例。

### 2.3 MCP 超时约束

| 客户端 | 超时 | 可配 |
|--------|------|------|
| Claude Code | 60s | `MCP_TIMEOUT` env var |
| Cursor | 60s | 不可配 |
| Cline | 未知 | — |
| Codex CLI | 60s | 可配 |

12 个原子工具中仅 `ingest_papers` 必然超时（30s-minutes），其余均在 60s 内。`search_online` 在 p99 可能接近 30s，正常情况安全。

## 3. 设计讨论过程

### 3.1 核心方向：MCP 暴露原子工具，CLI 保持封装

用户指出："CLI 和 MCP 应该只提供工具（像 DR 那样），而不是提供一个封装好了的东西。"

进一步澄清："CLI 也应该和 MCP 一样是面向 agent 的，不过 CLI 可以保留当前命令，而 MCP 暴露原子工具给 agent——因为你不觉得有 agent 了，再外挂一个 agent 很奇怪吗？因为 CLI 可能会有自动化（脚本执行的），但是 MCP 没有。"

**结论**：CLI 保持 `citemine search "query"` 等封装命令（人用 + 脚本用）。MCP 拆成原子工具，编排权交给外部 agent。两者共享同一个 daemon 后端。

### 3.2 CandidateCache 无状态化

DR 内部的 `search_online` → `ingest_papers` 通过会话级 CandidateCache 传递候选论文（candidateId 引用）。MCP 工具是无状态的，两个选项：

- **A：Daemon 级 cache + sessionId** — search_online 返回 `{sessionId, candidates}`，ingest_papers 接受 `{sessionId, candidateIds}`。
- **B：无状态，返回完整标识符** — search_online 返回 DOI/S2ID/PMID，ingest_papers 直接接受这些标识符解析后获取。

用户选择 **B（无状态）**。原因：简单，无会话管理开销。ingest_papers 接受 DOI/S2ID 列表，内部通过现有 provider 解析元数据 + 获取全文。如果 search_online 返回的候选中已有被之前 ingest 过的论文（works 表已存在），ingest_papers 自动跳过。

### 3.3 Library 管理是否暴露给 MCP

初始判断是不暴露——library 是工作区/配置，外部 agent 不应管理。

用户修正："感觉也可以 CRUD 吧，比如想开新方向，去找另外一个库的内容什么的，还得给一个 library list。"

**结论**：暴露 `list_libraries` / `create_library` / `switch_library`。不暴露 `delete_library`（破坏性操作通过 CLI/前端做）。多库切换是合理的 agent 研究工作流。

### 3.4 删除 monolithic `search` 工具

现有 MCP 的 `search` 工具运行完整 RAG pipeline（Planner LLM → 检索 → Rerank → Answer LLM）。这正是 agent-in-agent 的典型案例。

**结论**：删除。外部 agent 自己用 `search_library` 检索证据、自己综合回答。简单场景下一次 `search_library` 调用即可。

## 4. 设计方案

### 4.1 MCP 工具清单（13 个）

#### 发现类（4 个）

| # | 工具名 | 功能 | 耗时 | 模式 |
|---|--------|------|------|------|
| 1 | `search_online` | 多源学术搜索（PubMed/S2/CrossRef/OpenAlex 等），返回候选论文列表含 DOI/S2ID/PMID + 排名 + 元数据 | 5-30s | 同步 |
| 2 | `get_references` | 获取指定论文的引用/被引论文列表 | 1-10s | 同步 |
| 3 | `find_similar` | 获取语义相似论文（S2 推荐 API） | 1-8s | 同步 |
| 4 | `ingest_papers` | 通过 DOI/S2ID 获取全文（下载 + OCR + chunk + embed），入库供检索。返回 taskId | 30s-min | async start+poll |

#### 检索类（3 个）

| # | 工具名 | 功能 | 耗时 | 模式 |
|---|--------|------|------|------|
| 5 | `search_library` | FTS5 + ANN 混合检索，返回证据段落 + 元数据 + 相关度分数 | 1-3s | 同步 |
| 6 | `read_paper` | 按 chunk 范围读论文原文（用于 search_library 发现的段落周围上下文） | <500ms | 同步 |
| 7 | `get_paper_details` | 单篇论文完整元数据（标题、作者、期刊、IF、引用数、摘要等） | <100ms | 同步 |

#### 感知类（2 个）

| # | 工具名 | 功能 | 耗时 | 模式 |
|---|--------|------|------|------|
| 8 | `get_corpus_overview` | 当前库统计：论文数、全文比例、年份分布、期刊分层、库名/ID | <200ms | 同步 |
| 9 | `list_papers` | 当前库所有论文列表（ID + 标题 + 年份 + 期刊 + 全文状态） | <500ms | 同步 |

#### Library 管理（3 个）

| # | 工具名 | 功能 | 耗时 | 模式 |
|---|--------|------|------|------|
| 10 | `list_libraries` | 所有库列表 + paperCount + 标记当前活跃库 | <100ms | 同步 |
| 11 | `create_library` | 创建新库 | <50ms | 同步 |
| 12 | `switch_library` | 切换当前活跃库 | <50ms | 同步 |

#### 异步任务（1 个）

| # | 工具名 | 功能 | 耗时 | 模式 |
|---|--------|------|------|------|
| 13 | `get_task_status` | 查询异步任务进度/结果（ingest_papers 返回的 taskId） | <100ms | 同步 |

### 4.2 工具参数与返回值设计

#### `search_online`

```typescript
// 输入
{
  queries: string[],          // 1-10 条搜索查询（外部 agent 自己决定搜什么）
  maxResultsPerQuery?: number, // 默认 40
  filters?: {
    minYear?: number,
    maxYear?: number,
    minCitationCount?: number,
    languages?: string[],
    excludeRetracted?: boolean,
  }
}

// 输出：候选论文列表（无状态——返回完整标识符）
{
  candidates: Array<{
    doi?: string,
    s2Id?: string,
    pmid?: string,
    title: string,
    authors: string[],
    journal?: string,
    year?: number,
    citationCount?: number,
    impactFactor?: number,
    quartile?: string,
    isOpenAccess?: boolean,
    abstract?: string,
    relevanceScore: number,     // reranker 打分
    qualityScore: number,       // bibliometric 质量分
  }>
}
```

关键设计：**输入是 `queries: string[]`，不是 `question: string`**。外部 agent 自己做 query planning（决定搜什么关键词、用什么语言、搜几条），CiteMine 只负责执行搜索 + enrichment + 排名。这与 DR 内部 agent 的使用方式完全一致。

#### `ingest_papers`（async）

```typescript
// 输入
{
  papers: Array<{
    doi?: string,
    s2Id?: string,
    pmid?: string,
  }>,   // 至少提供一个标识符，1-20 篇
}

// 输出
{
  taskId: string,
  message: string,  // "Ingestion started for 5 papers. Use get_task_status to check progress."
}
```

#### `search_library`

```typescript
// 输入
{
  query: string,
  paperIds?: string[],    // 可选：限定在特定论文内检索
  topK?: number,          // 默认 10
  filters?: {
    minYear?: number,
    maxYear?: number,
    languages?: string[],
  }
}

// 输出
{
  results: Array<{
    objectId: string,
    paperId: string,
    title: string,
    authors: string[],
    journal?: string,
    year?: number,
    doi?: string,
    chunkIndex: number,
    content: string,        // 证据段落原文
    score: number,          // 综合得分（RRF + reranker）
  }>
}
```

#### `get_task_status`

```typescript
// 输入
{ taskId: string }

// 输出
{
  status: "running" | "completed" | "error" | "cancelled",
  progress?: { processed: number, total: number },
  result?: {                // 仅 completed 时
    ingested: number,
    abstractOnly: number,
    failed: number,
    papers: Array<{ paperId: string, title: string, fullText: boolean }>
  },
  error?: string,           // 仅 error 时
}
```

### 4.3 MCP Prompts（3 个）

Prompts 是 MCP 的"用户触发模板"——教 agent 如何组合原子工具完成高阶研究任务。

#### Prompt 1: `literature_search`

```
Search academic databases for papers on a topic, acquire full text, and retrieve evidence.

Workflow:
1. search_online — discover relevant papers
2. Review candidates — decide which to ingest (prioritize high relevance + full text available)
3. ingest_papers — acquire full text for selected papers
4. get_task_status — wait for ingestion to complete
5. search_library — retrieve specific evidence passages
6. read_paper — read surrounding context for key evidence

Tips:
- Use multiple query variants (English + Chinese, synonyms, MeSH terms) for better recall
- Ingest in batches of 5-10 to avoid overwhelming the pipeline
- search_library returns ranked evidence — start from the top
```

#### Prompt 2: `evidence_check`

```
Verify a specific claim against the paper library.

Workflow:
1. search_library — search for evidence related to the claim
2. read_paper — read the full context around matching evidence
3. get_paper_details — verify source metadata (journal quality, year, citations)

Tips:
- Use precise, specific queries — not broad topic searches
- Check multiple evidence passages — a single match may be out of context
- Verify the source: high IF journal + recent year + many citations = stronger evidence
```

#### Prompt 3: `citation_exploration`

```
Explore the citation network around a known paper to discover related work.

Workflow:
1. get_paper_details — confirm the seed paper is in the library
2. get_references — find papers this paper cites (backward)
3. find_similar — find semantically similar papers (lateral)
4. Review candidates — identify the most relevant
5. ingest_papers — acquire full text
6. search_library — retrieve specific evidence from newly ingested papers

Tips:
- Backward references reveal foundational work
- Forward citations (direction: "citations") reveal follow-up work
- find_similar captures papers that cite different sources but study the same topic
```

### 4.4 保留的 DR CLI 引导

`deep_research` 不再作为 MCP 工具暴露。外部 agent 拥有与 DR 内部 agent 同等的原子工具——它可以自己编排一个等价的研究流程。如果用户需要 CiteMine 的完整 DR 编排（多 agent 协作、自动评估、写作），通过 CLI 使用。

MCP 工具 description 中不再提及 DR。

### 4.5 与 CLI 的关系

```
CLI（面向人 + 脚本）          MCP（面向 agent）
──────────────────────      ──────────────────────
citemine search "query"  →  agent 自己编排:
  内部: plan → search →       search_online(queries)
  rerank → answer              → ingest_papers(dois)
                                → search_library(query)
                                → 自己综合回答

citemine dr "question"   →  agent 自己编排:
  内部: 5-agent pipeline       search_online → ingest →
                                search_library → read_paper
                                → 自己写报告

citemine library list    →  list_libraries
citemine papers list     →  list_papers
```

CLI 和 MCP 共享同一个 daemon 后端、同一套 HTTP API。区别仅在于**编排层在哪**——CLI 在 daemon 内部编排，MCP 让外部 agent 编排。

### 4.6 后端变更

现有 daemon HTTP routes 需要新增以下端点供 MCP 使用：

| 新端点 | 功能 | 实现来源 |
|--------|------|---------|
| `POST /api/search/online` | 执行多源搜索，返回候选列表（无 answer 生成） | 复用 `searchOnly()` from `Operations.ts` |
| `POST /api/search/library` | FTS+ANN 混合检索 | 复用 `localRetrieval()` from `LocalRetrieval.ts` |
| `POST /api/papers/ingest` | 通过标识符获取全文并入库，返回 taskId | 复用 `ingestPapers()` from `Operations.ts`，需要先从标识符解析 NormalizedPaper |
| `POST /api/papers/read` | 按 chunk 范围读原文 | 复用 `readPaperChunks()` from `PaperRepository.ts` |
| `GET /api/papers/:id/references` | S2 引用/被引 | 复用 `getS2References/Citations` from `SemanticScholar.ts` |
| `GET /api/papers/:id/similar` | S2 推荐 | 复用 `getS2Recommendations` from `SemanticScholar.ts` |

现有端点可直接复用：
- `GET /api/papers` → list_papers
- `GET /api/papers/stats` → get_corpus_overview（加上 library name/id）
- `GET /api/papers/:id` → get_paper_details
- `POST /api/libraries` → list/create/switch
- Task status → 通过 TaskRegistry 查询

**关键变更**：`ingest_papers` 的无状态化——需要一个新函数 `resolveAndIngest(identifiers[])` 作为 `ingestPapers(normalizedPapers[])` 的前置步骤，通过 DOI/S2ID 从 CrossRef/S2/PubMed API 解析出 NormalizedPaper 后调用现有 ingestion 管线。

## 5. 实施路线图

### Phase 1：后端原子端点（~4h）

| 任务 | 改动量 |
|------|--------|
| `POST /api/search/online` — 封装 searchOnly()，输入 queries[] + filters，输出 candidates[] | ~80 行新 Route |
| `POST /api/search/library` — 封装 localRetrieval()，输入 query + options | ~60 行新 Route |
| `POST /api/papers/ingest` — resolveAndIngest()：标识符 → NormalizedPaper → ingestPapers()，async + TaskRegistry | ~120 行（新函数 + Route）|
| `POST /api/papers/read` — 封装 readPaperChunks() | ~40 行新 Route |
| `GET /api/papers/:id/references` — 封装 getS2References/Citations | ~50 行新 Route |
| `GET /api/papers/:id/similar` — 封装 getS2Recommendations | ~40 行新 Route |
| `GET /api/papers/stats` 增加 library name/id | ~5 行改动 |

### Phase 2：MCP Server 重写（~3h）

| 任务 | 改动量 |
|------|--------|
| 删除现有 4 个工具 | 删除 ~350 行 |
| 实现 13 个原子工具（全部走 daemon HTTP） | ~400 行新代码 |
| 3 个 MCP Prompts | ~60 行 |
| 工具描述（description + 参数 JSDoc）| 每个工具 5-10 行 |

### Phase 3：验证（~1h）

| 任务 | 方法 |
|------|------|
| Claude Code 端到端测试 | 手动触发 MCP 工具，验证 13 个工具全部可用 |
| 编排流程验证 | 让 Claude Code agent 自主完成一轮文献检索（无 SKILL.md 引导） |
| Prompt 验证 | 触发 MCP Prompt，验证 agent 按指导组合工具 |

## 6. 开放问题

1. **search_online 超时风险** — p99 可能接近 30s，部分 MCP 客户端（Cursor 60s 硬超时）安全余量不足。暂不改为 async，如果实测发现超时频繁再加 start+poll。

2. **ingest_papers 标识符解析** — 无状态模式下，agent 传入 DOI/S2ID，daemon 需要从外部 API 解析 NormalizedPaper。如果 search_online 已经获取过这些论文的元数据，daemon 可以用内部缓存（works 表已有的论文直接跳过解析）。需要设计 `resolveAndIngest` 的精确逻辑。

3. **SKILL.md 更新** — 现有 SKILL.md（如果有）需要更新为原子工具的使用指南。Prompts 覆盖了编排引导，SKILL.md 补充 MCP 配置说明和 agent 平台适配信息。

4. **CLI 是否也暴露原子子命令** — 当前设计 CLI 保持封装命令不变。未来如果有脚本自动化需求（`citemine search-library "query" --json`），可以加原子子命令。不在本次范围内。

## 7. 信息来源

**代码库：**
- `src/Services/Query/DeepResearch/Tools.ts` — DR 12 个内部工具的完整实现
- `src/Types/DeepResearch.ts` — 工具参数 Zod schema
- `src/MCP.ts` — 当前 MCP server（4 个工具）
- `src/CLI.ts` — 当前 CLI 客户端
- `src/Services/Library/Operations.ts` — searchOnly, ingestPapers, addPaperToLibrary
- `src/Services/Query/LocalRetrieval.ts` — FTS+ANN 混合检索
- `src/Services/Library/PaperRepository.ts` — DB 操作

**竞品调研：**
- Anthropic PubMed MCP — 7 个原子工具（官方标杆）
- paper-qa MCP (menyoung) — 2 工具 monolithic（反面教材）
- paper-qa MCP (benediktweishaupt) — 6 工具，`search_literature` vs `get_contexts` 拆分
- S2-fastmcp (zongmin-yu) — 16 工具 over-atomic
- arxiv-mcp (blazickjp) — 8 工具 + 4 Prompts（最佳 Prompt 实践）
- mcp-simple-pubmed (andybrandt) — 3 工具 + 3 Prompts（领域方法论引导）

**MCP 最佳实践：**
- Phil Schmid — 5-15 工具/server 硬指导线
- Speakeasy — 30+ 工具性能悬崖
- GitHub Copilot — 40→13 工具砍后 benchmark +2-5%
- Cursor — 40 MCP 工具硬上限
- 每工具定义 ~250-500 tokens context 开销

**用户洞察：**
- "CLI 和 MCP 应该只提供工具（像 DR 那样），而不是提供一个封装好了的东西"
- "有 agent 了，再外挂一个 agent 很奇怪"
- "CLI 可能会有自动化（脚本执行的），但是 MCP 没有"
- "比如想开新方向，去找另外一个库的内容什么的，还得给一个 library list"
