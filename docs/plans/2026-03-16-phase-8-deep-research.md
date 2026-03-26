# Phase 8: Deep Research — Multi-Agent 学术搜索

> **For agentic workers:** REQUIRED: Use superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现对标 ChatGPT/Gemini Deep Research 的多轮 agentic 学术搜索，但专精学术领域——段落级可追溯引用、期刊质量感知、研究过程全透明。

**Architecture:** 自建 tool-calling agent loop（不用框架），multi-agent 编排（Coordinator → Research Agents ∥ → Evaluator → Writer）。每个研究会话创建独立 library，三层可观测性（报告→论文库→agent 活动日志）。

**Tech Stack:** OpenAI/Anthropic/Gemini native tool calling API, 现有 Hono SSE, 现有 ingestion/retrieval 管线

**前置依赖：** `docs/plans/2026-03-16-content-addressed-storage.md`（内容寻址存储 + OCR 缓存）

---

## 与现有 Search 模式的关系

| 维度 | Search (现有) | Deep Research (新增) |
|------|-------------|---------------------|
| LLM 调用 | 2 次（planner + answer） | 5-50 次（coordinator + agents + evaluator + writer） |
| 搜索轮次 | 1 轮 | 1-3 轮（gap 补搜） |
| 证据来源 | 单次搜索结果 | 多 agent 并行搜索 + 引用链追踪 |
| 输出格式 | ~4000 字符流式回答 | 结构化 Markdown 研究报告（3000-8000 词） |
| 可追溯性 | evidence → paper | evidence → chunk → page → paper → journal + IF |
| 耗时 SLO | ≤60s | ≤10min |
| 成本 | ~$0.01 | ~$0.50-1.00 |

**共享全部基础设施**：SearchDispatch、OnlineSearch、LocalRetrieval、Reranker、Ingestion、LanceDB。区别仅在编排逻辑。

---

## 文件清单

### 新增

| 文件 | 行数 | 职责 |
|------|------|------|
| `src/Types/DeepResearch.ts` | ~120 | Zod schemas: ResearchTask, ResearchStatus, EvaluationResult, tool params |
| `src/Providers/LLMTools.ts` | ~180 | `chatWithTools()` — 三 provider tool-calling 适配 |
| `src/Services/Query/DeepResearch/Orchestrator.ts` | ~130 | 多 agent 编排：decompose → parallel research → evaluate → write |
| `src/Services/Query/DeepResearch/ResearchAgent.ts` | ~100 | Research sub-agent 的 tool-calling 循环 |
| `src/Services/Query/DeepResearch/Tools.ts` | ~150 | 4 个研究工具定义 + execute 分发 |
| `src/Services/Query/DeepResearch/Evaluator.ts` | ~70 | 证据充分性审查（单次 LLM 调用） |
| `src/Services/Query/DeepResearch/Writer.ts` | ~100 | 结构化报告生成（tool-calling agent，自主检索 + Markdown 报告） |
| `src/Services/Query/DeepResearch/Prompts.ts` | ~150 | 4 个角色的 system prompt |

### 修改

| 文件 | 改动量 | 改动内容 |
|------|--------|---------|
| `src/Types/Settings.ts` | ~10 行 | llmRoles 新增 `deepResearch` 角色 |
| `src/Types/Query.ts` | ~15 行 | searchMode 新增 `"deep_research"` + SSE 事件类型 |
| `src/Routes/Queries.ts` | ~10 行 | 路由分发 deep_research 模式 |

### 不改动

SearchDispatch、OnlineSearch、LocalRetrieval、Reranker、Ingestion、LLM.ts（保留现有 streamChat）、LanceDB 查询逻辑。

---

## Chunk 1: 类型定义 + LLM Tool Calling

### Task 1: 创建 Types/DeepResearch.ts

**Files:**
- Create: `src/Types/DeepResearch.ts`

- [ ] **Step 1: 定义所有 Zod schemas**

```typescript
// src/Types/DeepResearch.ts
import { z } from "zod";

// ── Tool Parameter Schemas ──────────────────────────────

export const searchPapersParamsSchema = z.object({
  queries: z.array(z.string()).min(1).max(10),
  databases: z.array(z.string()).optional(),
});
export type SearchPapersParams = z.infer<typeof searchPapersParamsSchema>;

export const retrieveParamsSchema = z.object({
  query: z.string().optional(),       // 可选：有 → 语义搜索，无 → 全文阅读
  paperIds: z.array(z.string()).optional(),
  topK: z.number().int().positive().default(10),
  startPage: z.number().optional(),   // 全文模式翻页
  endPage: z.number().optional(),
});
export type RetrieveParams = z.infer<typeof retrieveParamsSchema>;

export const followCitationsParamsSchema = z.object({
  paperId: z.string().min(1),
  direction: z.enum(["references", "citations"]),
  limit: z.number().int().positive().default(10),
});
export type FollowCitationsParams = z.infer<typeof followCitationsParamsSchema>;

export const findSimilarParamsSchema = z.object({
  paperId: z.string().min(1),
  limit: z.number().int().positive().default(5),
});
export type FindSimilarParams = z.infer<typeof findSimilarParamsSchema>;

export const getPaperDetailsParamsSchema = z.object({
  paperId: z.string().min(1),
});
export type GetPaperDetailsParams = z.infer<typeof getPaperDetailsParamsSchema>;

// get_corpus_overview 无参数
// report_status 参数 = researchStatusSchema（见上方）
// report_evaluation 参数 = evaluationResultSchema（见上方）

// ── Tool Result Schemas ─────────────────────────────────

export const paperMetadataSchema = z.object({
  paperId: z.string(),
  title: z.string(),
  journal: z.string(),
  year: z.number(),
  doi: z.string().nullable(),
  impactFactor: z.number().nullable(),
  quartile: z.string().nullable(),
  citationCount: z.number().nullable(),
  abstract: z.string().nullable(),
  fullTextAvailable: z.boolean(),
});
export type PaperMetadata = z.infer<typeof paperMetadataSchema>;

export const retrieveResultSchema = z.object({
  objectId: z.string(),
  chunkIndex: z.number(),
  content: z.string(),
  score: z.number(),
  paperTitle: z.string(),
  journal: z.string(),
  year: z.number(),
  doi: z.string().nullable(),
  impactFactor: z.number().nullable(),
  quartile: z.string().nullable(),
  chunkType: z.enum(["text", "table", "figure_caption", "abstract"]),
  pageNumber: z.number().nullable(),
  fullTextAvailable: z.boolean(),
});
export type RetrieveResult = z.infer<typeof retrieveResultSchema>;

// ── Agent Communication Schemas (Shared Library 范式) ────
// Agent 间只传 ID + 任务指令，evidence 数据留在库里

export const researchStatusSchema = z.object({
  subQuestion: z.string(),
  papersIngested: z.number(),
  keyPaperIds: z.array(z.string()),
  summary: z.string(),
  confidence: z.enum(["high", "medium", "low"]),
  openQuestions: z.array(z.string()),
});
export type ResearchStatus = z.infer<typeof researchStatusSchema>;

export const researchTaskSchema = z.object({
  subQuestion: z.string(),
  searchQueries: z.array(z.string()),
  preferredDatabases: z.array(z.string()).optional(),
  minQualityTier: z.number().optional(),
});
export type ResearchTask = z.infer<typeof researchTaskSchema>;

export const decompositionResultSchema = z.object({
  subQuestions: z.array(researchTaskSchema),
  overallStrategy: z.string(),
});
export type DecompositionResult = z.infer<typeof decompositionResultSchema>;

export const evaluationResultSchema = z.object({
  sufficient: z.boolean(),
  coverage: z.record(z.string(), z.enum(["adequate", "insufficient", "missing"])),
  gaps: z.array(z.object({
    subQuestion: z.string(),
    reason: z.string(),
    // 注意：无 suggestedQueries — Evaluator 只说缺什么，Coordinator 决定怎么补
  })),
  conflicts: z.array(z.object({
    claim: z.string(),
    supportingEvidence: z.array(z.string()),
    contradictingEvidence: z.array(z.string()),
  })),
  overallAssessment: z.string(),
});
export type EvaluationResult = z.infer<typeof evaluationResultSchema>;

// ── 库管理工具参数 ──────────────────────────────────────

export const addToLibraryParamsSchema = z.object({
  sourceWorkId: z.string(),
});
export type AddToLibraryParams = z.infer<typeof addToLibraryParamsSchema>;

export const removePaperParamsSchema = z.object({
  paperId: z.string(),
  reason: z.string(),
});
export type RemovePaperParams = z.infer<typeof removePaperParamsSchema>;

// ── Agent Activity Log ──────────────────────────────────

export const agentStepSchema = z.object({
  agentId: z.string(),
  stepIndex: z.number(),
  toolName: z.string(),
  toolInput: z.string(),
  toolOutputSummary: z.string(),
  timestamp: z.string(),
});
export type AgentStep = z.infer<typeof agentStepSchema>;

// ── Corpus Overview ─────────────────────────────────────

export const corpusOverviewSchema = z.object({
  totalPapers: z.number(),
  fullText: z.number(),
  abstractOnly: z.number(),
  byJournalTier: z.record(z.string(), z.number()),
  byYear: z.record(z.string(), z.number()),
  topJournals: z.array(z.string()),
  recentSearchQueries: z.array(z.string()),
});
export type CorpusOverview = z.infer<typeof corpusOverviewSchema>;
```

- [ ] **Step 2: 验证编译**

Run: `npx tsc --noEmit`

- [ ] **Step 3: Commit**

```bash
git add src/Types/DeepResearch.ts
git commit -m "feat(deep-research): add Zod schemas for multi-agent deep research"
```

---

### Task 2: 创建 Providers/LLMTools.ts — 三 provider tool calling

**Files:**
- Create: `src/Providers/LLMTools.ts`

这是 Phase 8 唯一的新基建。三个 provider 的 tool calling 格式不同，需要统一抽象。

- [ ] **Step 1: 创建 LLMTools 模块**

```typescript
// src/Providers/LLMTools.ts
//
// 三 provider native tool calling 适配。
// 不修改现有 LLM.ts（streamChat 保持不变），新增独立模块。

import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { withRetry } from "@/Lib/Retry";
import type { LlmProvider } from "@/Types/Settings";

// ── Tool Definition ─────────────────────────────────────

export const toolSpecSchema = z.object({
  name: z.string(),
  description: z.string(),
  parameters: z.record(z.string(), z.unknown()), // JSON Schema object (from zod-to-json-schema)
});
export type ToolSpec = z.infer<typeof toolSpecSchema>;

// ── Response Types ──────────────────────────────────────

export const toolCallSchema = z.object({
  id: z.string(),
  name: z.string(),
  arguments: z.string(), // JSON string — caller parses + Zod validates
});
export type ToolCall = z.infer<typeof toolCallSchema>;

export const llmToolResponseSchema = z.object({
  type: z.enum(["text", "tool_calls"]),
  text: z.string(),
  toolCalls: z.array(toolCallSchema),
  stopReason: z.string(),
});
export type LlmToolResponse = z.infer<typeof llmToolResponseSchema>;

// ── Message Types ───────────────────────────────────────
// ChatMessage 是内部类型（不跨信任边界），Zod 推导但不做运行时 parse

export const chatMessageSchema = z.discriminatedUnion("role", [
  z.object({ role: z.literal("system"), content: z.string() }),
  z.object({ role: z.literal("user"), content: z.string() }),
  z.object({ role: z.literal("assistant"), content: z.string(), toolCalls: z.array(toolCallSchema).optional() }),
  z.object({ role: z.literal("tool"), toolCallId: z.string(), name: z.string(), content: z.string() }),
]);
export type ChatMessage = z.infer<typeof chatMessageSchema>;

// ── Main Entry Point ────────────────────────────────────

export async function chatWithTools(
  messages: ChatMessage[],
  tools: ToolSpec[],
  config: LlmProvider,
  signal?: AbortSignal,
): Promise<LlmToolResponse> {
  return withRetry(
    () => {
      switch (config.provider) {
        case "anthropic": return callAnthropic(messages, tools, config, signal);
        case "gemini":    return callGemini(messages, tools, config, signal);
        default:          return callOpenAI(messages, tools, config, signal);
      }
    },
    { attempts: 3, baseDelayMs: 1000, label: "chatWithTools" },
  );
}

// ── OpenAI ──────────────────────────────────────────────

async function callOpenAI(
  messages: ChatMessage[], tools: ToolSpec[], config: LlmProvider, signal?: AbortSignal,
): Promise<LlmToolResponse> {
  const client = new OpenAI({ baseURL: config.baseUrl, apiKey: config.apiKey });

  const resp = await client.chat.completions.create({
    model: config.model,
    max_tokens: config.maxTokens,
    temperature: config.temperature,
    messages: messages.flatMap((m) => {
      if (m.role === "system") return [{ role: "system" as const, content: m.content }];
      if (m.role === "user") return [{ role: "user" as const, content: m.content }];
      if (m.role === "tool") return [{ role: "tool" as const, tool_call_id: m.toolCallId, content: m.content }];
      // assistant
      const base: OpenAI.ChatCompletionAssistantMessageParam = {
        role: "assistant", content: m.content || null,
      };
      if (m.toolCalls?.length) {
        base.tool_calls = m.toolCalls.map((tc) => ({
          id: tc.id, type: "function" as const,
          function: { name: tc.name, arguments: tc.arguments },
        }));
      }
      return [base];
    }),
    tools: tools.map((t) => ({
      type: "function" as const,
      function: { name: t.name, description: t.description, parameters: t.parameters },
    })),
  }, { signal });

  const choice = resp.choices[0];
  const toolCalls: ToolCall[] = (choice.message.tool_calls ?? []).map((tc) => ({
    id: tc.id, name: tc.function.name, arguments: tc.function.arguments,
  }));

  return {
    type: toolCalls.length > 0 ? "tool_calls" : "text",
    text: choice.message.content ?? "",
    toolCalls,
    stopReason: choice.finish_reason ?? "stop",
  };
}

// ── Anthropic ───────────────────────────────────────────

async function callAnthropic(
  messages: ChatMessage[], tools: ToolSpec[], config: LlmProvider, signal?: AbortSignal,
): Promise<LlmToolResponse> {
  const client = new Anthropic({ baseURL: config.baseUrl, apiKey: config.apiKey });

  const systemMsg = messages.find((m) => m.role === "system");
  const nonSystem = messages.filter((m) => m.role !== "system");

  // Anthropic requires alternating user/assistant. Tool results go inside user messages.
  const anthropicMsgs: Anthropic.MessageParam[] = [];
  for (const m of nonSystem) {
    if (m.role === "user") {
      anthropicMsgs.push({ role: "user", content: m.content });
    } else if (m.role === "assistant") {
      const content: Anthropic.ContentBlockParam[] = [];
      if (m.content) content.push({ type: "text", text: m.content });
      if (m.toolCalls?.length) {
        for (const tc of m.toolCalls) {
          content.push({ type: "tool_use", id: tc.id, name: tc.name, input: JSON.parse(tc.arguments) });
        }
      }
      anthropicMsgs.push({ role: "assistant", content });
    } else if (m.role === "tool") {
      // Anthropic: tool_result goes in a user message
      const last = anthropicMsgs[anthropicMsgs.length - 1];
      if (last?.role === "user" && Array.isArray(last.content)) {
        (last.content as Anthropic.ContentBlockParam[]).push({
          type: "tool_result", tool_use_id: m.toolCallId, content: m.content,
        });
      } else {
        anthropicMsgs.push({
          role: "user",
          content: [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content }],
        });
      }
    }
  }

  const resp = await client.messages.create({
    model: config.model,
    max_tokens: config.maxTokens,
    temperature: config.temperature,
    system: systemMsg?.content ?? "",
    messages: anthropicMsgs,
    tools: tools.map((t) => ({
      name: t.name, description: t.description,
      input_schema: t.parameters as Anthropic.Tool.InputSchema,
    })),
  }, { signal });

  const text = resp.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text).join("");

  const toolCalls: ToolCall[] = resp.content
    .filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use")
    .map((b) => ({ id: b.id, name: b.name, arguments: JSON.stringify(b.input) }));

  return {
    type: toolCalls.length > 0 ? "tool_calls" : "text",
    text, toolCalls,
    stopReason: resp.stop_reason ?? "end_turn",
  };
}

// ── Gemini ──────────────────────────────────────────────

async function callGemini(
  messages: ChatMessage[], tools: ToolSpec[], config: LlmProvider, signal?: AbortSignal,
): Promise<LlmToolResponse> {
  const ai = new GoogleGenAI({ apiKey: config.apiKey });
  const systemMsg = messages.find((m) => m.role === "system");
  const nonSystem = messages.filter((m) => m.role !== "system");

  const contents = nonSystem.map((m) => {
    if (m.role === "user") return { role: "user" as const, parts: [{ text: m.content }] };
    if (m.role === "assistant") {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content) parts.push({ text: m.content });
      if (m.toolCalls?.length) {
        for (const tc of m.toolCalls) {
          parts.push({ functionCall: { name: tc.name, args: JSON.parse(tc.arguments) } });
        }
      }
      return { role: "model" as const, parts };
    }
    // tool → functionResponse (name must match the original functionCall.name)
    return {
      role: "user" as const,
      parts: [{ functionResponse: { name: m.name, response: { result: m.content } } }],
    };
  });

  const resp = await ai.models.generateContent({
    model: config.model,
    contents,
    config: {
      systemInstruction: systemMsg?.content,
      maxOutputTokens: config.maxTokens,
      temperature: config.temperature,
      tools: [{ functionDeclarations: tools.map((t) => ({
        name: t.name, description: t.description, parameters: t.parameters,
      })) }],
    },
  });

  const candidate = resp.candidates?.[0];
  const parts = candidate?.content?.parts ?? [];

  const text = parts.filter((p: Record<string, unknown>) => p.text).map((p: Record<string, unknown>) => p.text).join("");
  const toolCalls: ToolCall[] = parts
    .filter((p: Record<string, unknown>) => p.functionCall)
    .map((p: Record<string, unknown>, i: number) => {
      const fc = p.functionCall as { name: string; args: Record<string, unknown> };
      return { id: `gemini-${Date.now()}-${i}`, name: fc.name, arguments: JSON.stringify(fc.args) };
    });

  return {
    type: toolCalls.length > 0 ? "tool_calls" : "text",
    text, toolCalls,
    stopReason: candidate?.finishReason ?? "STOP",
  };
}
```

> **注意：** Gemini 的 tool calling 使用 `functionDeclarations`，tool result 使用 `functionResponse`。Anthropic 的 `tool_result` 必须放在 `user` 角色的 message 里。这些格式差异是 LLMTools.ts 存在的唯一理由。

- [ ] **Step 2: 验证编译**

Run: `npx tsc --noEmit`

- [ ] **Step 3: Commit**

```bash
git add src/Providers/LLMTools.ts
git commit -m "feat(deep-research): add chatWithTools — 3-provider native tool calling"
```

---

### Task 3: 修改 Settings — 新增 deepResearch LLM 角色

**Files:**
- Modify: `src/Types/Settings.ts`

- [ ] **Step 1: 扩展 llmRolesSchema**

```typescript
// 现有:
const llmRolesSchema = z.object({
  planner:    llmProviderSchema,
  classifier: llmProviderSchema,
  answer:     llmProviderSchema,
});

// 改为:
const llmRolesSchema = z.object({
  planner:      llmProviderSchema,
  classifier:   llmProviderSchema,
  answer:       llmProviderSchema,
  deepResearch: llmProviderSchema, // 拆解 + 审查 + 综合（需强模型）
});
```

同步修改 `presetDataSchema` 中的 `llm` 字段：
```typescript
llm: z.object({
  planner:      z.string(),
  classifier:   z.string(),
  answer:       z.string(),
  deepResearch: z.string(), // 新增
}),
```

同步修改 `resolveAllRoles` 函数，新增 `deepResearch` 角色解析。

- [ ] **Step 2: 更新 presets 文件**

`presets/balanced.json`（及其他预设文件）的 `llm` 字段新增 `deepResearch`，指向一个强模型 ID（如 `gemini-2.5-pro` 或 `claude-sonnet`）。

- [ ] **Step 3: 验证编译**

Run: `npx tsc --noEmit`

- [ ] **Step 4: Commit**

```bash
git add src/Types/Settings.ts presets/
git commit -m "feat(deep-research): add deepResearch LLM role to settings"
```

---

### Task 4: 修改 Query types — 新增 deep_research 模式 + SSE 事件

**Files:**
- Modify: `src/Types/Query.ts`

- [ ] **Step 1: 扩展 searchMode 和 SSE 事件类型**

```typescript
// searchModeSchema: 新增 deep_research
export const searchModeSchema = z.enum(["local", "online", "hybrid", "deep_research"]);

// sseEventTypeSchema: 新增 deep research 事件
export const sseEventTypeSchema = z.enum([
  "status", "evidence", "answer_delta", "answer", "error", "done",
  // Deep Research 专用
  "dr_library_created",  // 研究 library 创建
  "dr_decomposed",       // 子问题拆解完成
  "dr_agent_start",      // 子 agent 启动
  "dr_agent_tool",       // agent 工具调用
  "dr_agent_done",       // agent 完成
  "dr_evaluation",       // 评估结果
  "dr_progress",         // 整体进度
]);
```

- [ ] **Step 2: 验证编译**

Run: `npx tsc --noEmit`

- [ ] **Step 3: Commit**

```bash
git add src/Types/Query.ts
git commit -m "feat(deep-research): add deep_research mode + SSE event types"
```

---

## Chunk 2: Research Tools + Agent Loop + Orchestration

### Task 5: 创建 DeepResearch/Tools.ts — 研究工具定义

**Files:**
- Create: `src/Services/Query/DeepResearch/Tools.ts`

- [ ] **Step 1: 定义 9 个工具 + 按角色分组 + execute 分发**

```typescript
// src/Services/Query/DeepResearch/Tools.ts
import { z } from "zod";
import zodToJsonSchema from "zod-to-json-schema";
import type { ToolSpec, ToolCall } from "@/Providers/LLMTools";
import type { SseWriter } from "@/Lib/SSE";
import {
  searchPapersParamsSchema, retrieveParamsSchema, followCitationsParamsSchema,
  findSimilarParamsSchema, getPaperDetailsParamsSchema,
  addToLibraryParamsSchema, removePaperParamsSchema,
  researchStatusSchema, evaluationResultSchema,
  type PaperMetadata, type RetrieveResult, type CorpusOverview,
} from "@/Types/DeepResearch";
import { jsonrepair } from "jsonrepair";

export interface ToolContext {
  libraryId: string;
  queryId: string;
  agentId: string;
  write: SseWriter;
  signal?: AbortSignal;
  allLibraryIds?: string[]; // Coordinator 跨库检索用
}

// ── All Tool Definitions ────────────────────────────────

const TOOL_SEARCH_PAPERS: ToolSpec = {
  name: "search_papers",
  description: `Search academic databases and ingest papers into the research corpus. Papers are automatically downloaded, OCR'd, chunked, and embedded. Returns paper-level metadata. Use 'retrieve' afterwards to find specific evidence.`,
  parameters: zodToJsonSchema(searchPapersParamsSchema, { target: "openApi3" }),
};
const TOOL_FOLLOW_CITATIONS: ToolSpec = {
  name: "follow_citations",
  description: `Trace citation chain (backward to foundational papers, forward to follow-up work). Found papers are automatically ingested. Use 'retrieve' afterwards to search within them.`,
  parameters: zodToJsonSchema(followCitationsParamsSchema, { target: "openApi3" }),
};
const TOOL_FIND_SIMILAR: ToolSpec = {
  name: "find_similar_papers",
  description: `Find semantically similar papers via recommendation API (not citation links). Complements follow_citations: citations trace explicit links, this finds implicit topical overlap. Found papers are automatically ingested.`,
  parameters: zodToJsonSchema(findSimilarParamsSchema, { target: "openApi3" }),
};
const TOOL_RETRIEVE: ToolSpec = {
  name: "retrieve",
  description: `Search or read the research corpus. Two modes:
- **Search mode** (provide query): Semantic search returning chunks ranked by relevance.
- **Read mode** (omit query, provide paperIds): Read a paper's full content in page order. Use startPage/endPage to focus on specific sections. Set topK to 30-50 for complete papers.
Returns chunks with full traceability: objectId, paper metadata, quality label, page number, chunk type.`,
  parameters: zodToJsonSchema(retrieveParamsSchema, { target: "openApi3" }),
};
const TOOL_GET_PAPER_DETAILS: ToolSpec = {
  name: "get_paper_details",
  description: `Get complete metadata for a paper: full abstract, authors, journal with IF/quartile, citation count, retraction status, chunk count. Zero cost (local DB query).`,
  parameters: zodToJsonSchema(getPaperDetailsParamsSchema, { target: "openApi3" }),
};
const TOOL_GET_CORPUS_OVERVIEW: ToolSpec = {
  name: "get_corpus_overview",
  description: `Get statistical overview of the research corpus: total papers, full-text vs abstract-only, journal tier distribution, year distribution, top journals. Use to assess coverage and decide whether to search more. Zero cost.`,
  parameters: zodToJsonSchema(z.object({}), { target: "openApi3" }),
};
const TOOL_ADD_TO_LIBRARY: ToolSpec = {
  name: "add_to_library",
  description: `Copy a paper from another library into the research library. Uses content-addressed storage (OCR cache hit = ~3s). Use during warm-up to seed the library with relevant local papers.`,
  parameters: zodToJsonSchema(addToLibraryParamsSchema, { target: "openApi3" }),
};
const TOOL_REMOVE_PAPER: ToolSpec = {
  name: "remove_paper",
  description: `Remove a low-quality or irrelevant paper from the research library. Provide a reason for the removal (logged for audit trail). This improves downstream retrieve quality.`,
  parameters: zodToJsonSchema(removePaperParamsSchema, { target: "openApi3" }),
};
const TOOL_REPORT_STATUS: ToolSpec = {
  name: "report_status",
  description: `Report your research status: how many papers found, key paper IDs, brief summary, and confidence level. Call when done searching. Do NOT include full evidence text — just IDs and a summary.`,
  parameters: zodToJsonSchema(researchStatusSchema, { target: "openApi3" }),
};
const TOOL_REPORT_EVALUATION: ToolSpec = {
  name: "report_evaluation",
  description: `Report your evaluation of the research corpus: coverage per sub-question, identified gaps, conflicts between sources, and overall assessment. Do NOT suggest search queries — just describe what is missing and why.`,
  parameters: zodToJsonSchema(evaluationResultSchema, { target: "openApi3" }),
};

// ── Role-based Tool Sets ────────────────────────────────

export const COORDINATOR_TOOLS: ToolSpec[] = [
  TOOL_RETRIEVE, TOOL_GET_PAPER_DETAILS, TOOL_GET_CORPUS_OVERVIEW,
  TOOL_SEARCH_PAPERS, TOOL_ADD_TO_LIBRARY,
];

export const RESEARCH_AGENT_TOOLS: ToolSpec[] = [
  TOOL_RETRIEVE, TOOL_GET_PAPER_DETAILS,
  TOOL_SEARCH_PAPERS, TOOL_FOLLOW_CITATIONS, TOOL_FIND_SIMILAR,
  TOOL_REPORT_STATUS,
];

export const EVALUATOR_TOOLS: ToolSpec[] = [
  TOOL_RETRIEVE, TOOL_GET_PAPER_DETAILS, TOOL_GET_CORPUS_OVERVIEW,
  TOOL_REMOVE_PAPER, TOOL_REPORT_EVALUATION,
];

export const WRITER_TOOLS: ToolSpec[] = [
  TOOL_RETRIEVE, TOOL_GET_PAPER_DETAILS, TOOL_GET_CORPUS_OVERVIEW,
];

// ── Tool Execution ──────────────────────────────────────

export async function executeTool(
  call: ToolCall, ctx: ToolContext,
): Promise<{ result: string; isTerminal: boolean }> {
  ctx.write("dr_agent_tool", { agentId: ctx.agentId, tool: call.name, detail: call.arguments });

  switch (call.name) {
    case "search_papers": {
      const params = searchPapersParamsSchema.parse(JSON.parse(jsonrepair(call.arguments)));
      const papers = await executeSearchPapers(params, ctx);
      return { result: JSON.stringify(papers), isTerminal: false };
    }
    case "retrieve": {
      const params = retrieveParamsSchema.parse(JSON.parse(jsonrepair(call.arguments)));
      const chunks = await executeRetrieve(params, ctx);
      return { result: JSON.stringify(chunks), isTerminal: false };
    }
    case "follow_citations": {
      const params = followCitationsParamsSchema.parse(JSON.parse(jsonrepair(call.arguments)));
      const papers = await executeFollowCitations(params, ctx);
      return { result: JSON.stringify(papers), isTerminal: false };
    }
    case "find_similar_papers": {
      const params = findSimilarParamsSchema.parse(JSON.parse(jsonrepair(call.arguments)));
      const papers = await executeFindSimilar(params, ctx);
      return { result: JSON.stringify(papers), isTerminal: false };
    }
    case "get_paper_details": {
      const params = getPaperDetailsParamsSchema.parse(JSON.parse(jsonrepair(call.arguments)));
      const details = executeGetPaperDetails(params, ctx);
      return { result: JSON.stringify(details), isTerminal: false };
    }
    case "get_corpus_overview": {
      const overview = executeGetCorpusOverview(ctx);
      return { result: JSON.stringify(overview), isTerminal: false };
    }
    case "add_to_library": {
      const params = addToLibraryParamsSchema.parse(JSON.parse(jsonrepair(call.arguments)));
      await executeAddToLibrary(params, ctx);
      return { result: `Paper ${params.sourceWorkId} copied to research library.`, isTerminal: false };
    }
    case "remove_paper": {
      const params = removePaperParamsSchema.parse(JSON.parse(jsonrepair(call.arguments)));
      executeRemovePaper(params, ctx);
      return { result: `Paper ${params.paperId} removed: ${params.reason}`, isTerminal: false };
    }
    case "report_status": {
      // Research Agent 终止信号
      return { result: "Status reported.", isTerminal: true };
    }
    case "report_evaluation": {
      // Evaluator 终止信号
      return { result: "Evaluation reported.", isTerminal: true };
    }
    default:
      throw new Error(`Unknown tool: ${call.name}`);
  }
}

// ── Tool Implementations ────────────────────────────────
// 每个 impl 复用现有管线。具体实现在后续 step 中填写。

async function executeSearchPapers(
  params: z.infer<typeof searchPapersParamsSchema>, ctx: ToolContext,
): Promise<PaperMetadata[]> {
  // 复用 OnlineSearch 的 streamSearchProviders + ingest 流程
  // 1. 构造 QueryPlan（从 params.queries 生成）
  // 2. 调用 onlineSearch 的核心逻辑（search + filter + download + OCR + embed）
  // 3. 返回 paper 元数据列表
  // 实际实现约 30 行，调用现有函数
  throw new Error("TODO: implement");
}

async function executeRetrieve(
  params: z.infer<typeof retrieveParamsSchema>, ctx: ToolContext,
): Promise<RetrieveResult[]> {
  const libraryIds = ctx.allLibraryIds ?? [ctx.libraryId]; // 跨库检索支持

  if (params.query) {
    // 语义搜索模式（ANN + FTS + RRF）
    const ann = await annSearch([params.query], params.topK, libraryIds);
    const fts = await ftsSearch([params.query], params.topK, libraryIds);
    const fused = rrfFuse([ann, fts], 60);
    const filled = await fillContent(fused);
    // 如果 paperIds 有值，过滤 workId
    if (params.paperIds?.length) {
      return filled.filter(c => params.paperIds!.includes(c.workId)).map(toRetrieveResult);
    }
    return filled.map(toRetrieveResult);
  }

  // 全文阅读模式（纯 SQL，按页码排序）
  if (!params.paperIds?.length) throw new Error("Either query or paperIds is required");
  let query = db.select().from(retrievalViews)
    .where(inArray(retrievalViews.workId, params.paperIds));
  if (params.startPage != null) query = query.where(gte(retrievalViews.pageNum, params.startPage));
  if (params.endPage != null) query = query.where(lte(retrievalViews.pageNum, params.endPage));
  return query.orderBy(asc(retrievalViews.pageNum)).limit(params.topK).all().map(toRetrieveResult);
}

async function executeFollowCitations(
  params: z.infer<typeof followCitationsParamsSchema>, ctx: ToolContext,
): Promise<PaperMetadata[]> {
  // 1. 从 works 表查 DOI → S2 paper ID
  // 2. GET /graph/v1/paper/{id}/references 或 /citations (S2 API)
  // 3. 对找到的论文走 ingest 流程（复用 OnlineSearch 管线）
  // 4. 返回新入库的 paper 元数据
  throw new Error("TODO: implement");
}

async function executeFindSimilar(
  params: z.infer<typeof findSimilarParamsSchema>, ctx: ToolContext,
): Promise<PaperMetadata[]> {
  // 1. POST /recommendations/v1/papers/ (S2 Recommendations API)
  // 2. 对找到的论文走 ingest 流程
  // 3. 复用已有 S2 recommendations provider (src/Providers/Search/S2Bulk.ts)
  throw new Error("TODO: implement");
}

function executeGetPaperDetails(
  params: z.infer<typeof getPaperDetailsParamsSchema>, ctx: ToolContext,
): PaperMetadata {
  // SELECT * FROM works WHERE id = ? AND libraryId = ?
  // + SELECT COUNT(*) FROM retrieval_views WHERE workId = ?
  throw new Error("TODO: implement");
}

function executeGetCorpusOverview(ctx: ToolContext): CorpusOverview {
  // SELECT COUNT(*), journal, sourceQuality, year, embeddingStatus
  //   FROM works WHERE libraryId = ? GROUP BY ...
  throw new Error("TODO: implement");
}

async function executeAddToLibrary(
  params: z.infer<typeof addToLibraryParamsSchema>, ctx: ToolContext,
): Promise<void> {
  // 内容寻址：copyPaperToLibrary(sourceWorkId, ctx.libraryId)
  // OCR 缓存命中 → ~3s，否则 re-OCR
  // 复用 ContentStore.ts 的 copyPaperToLibrary
  throw new Error("TODO: implement");
}

function executeRemovePaper(
  params: z.infer<typeof removePaperParamsSchema>, ctx: ToolContext,
): void {
  // 1. 从 works 表删除 + cascade (evidenceObjects, retrievalViews)
  // 2. 从 LanceDB 删除 embeddings
  // 3. 记录到 activity log (reason 字段)
  // 内容寻址文件不删（可能被其他库引用）
  throw new Error("TODO: implement");
}
```

> **注意：** `zod-to-json-schema` 需要安装：`yarn add zod-to-json-schema`。它将 Zod schema 转为 JSON Schema，用于 LLM tool calling 的 `parameters` 字段。

- [ ] **Step 2: 验证编译**

Run: `yarn add zod-to-json-schema && npx tsc --noEmit`

- [ ] **Step 3: Commit**

```bash
git add src/Services/Query/DeepResearch/Tools.ts package.json yarn.lock
git commit -m "feat(deep-research): add research tool definitions + execute dispatcher"
```

---

### Task 6: 创建 DeepResearch/ResearchAgent.ts — tool-calling 循环

**Files:**
- Create: `src/Services/Query/DeepResearch/ResearchAgent.ts`

- [ ] **Step 1: 实现 research agent 循环**

```typescript
// src/Services/Query/DeepResearch/ResearchAgent.ts
import { chatWithTools, type ChatMessage } from "@/Providers/LLMTools";
import { RESEARCH_AGENT_TOOLS, executeTool, type ToolContext } from "./Tools";
import { researchStatusSchema, type ResearchTask, type ResearchStatus } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import { jsonrepair } from "jsonrepair";

const MAX_STEPS_PER_AGENT = 15;

export async function runResearchAgent(
  task: ResearchTask,
  config: LlmProvider,
  ctx: ToolContext,
  systemPrompt: string,
): Promise<ResearchStatus> {
  ctx.write("dr_agent_start", { agentId: ctx.agentId, subQuestion: task.subQuestion });

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: formatTask(task) },
  ];

  for (let step = 0; step < MAX_STEPS_PER_AGENT; step++) {
    if (ctx.signal?.aborted) throw new Error("Research agent aborted");

    const resp = await chatWithTools(messages, RESEARCH_AGENT_TOOLS, config, ctx.signal);
    messages.push({ role: "assistant", content: resp.text, toolCalls: resp.toolCalls.length > 0 ? resp.toolCalls : undefined });

    if (resp.toolCalls.length === 0) {
      console.warn(`[ResearchAgent] ${ctx.agentId} ended without report_status at step ${step}`);
      return forceReport(task, messages, config, ctx);
    }

    for (const call of resp.toolCalls) {
      const { result, isTerminal } = await executeTool(call, ctx);
      messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: result });

      if (isTerminal && call.name === "report_status") {
        const parsed = researchStatusSchema.safeParse(JSON.parse(jsonrepair(call.arguments)));
        if (parsed.success) {
          ctx.write("dr_agent_done", {
            agentId: ctx.agentId,
            papersIngested: parsed.data.papersIngested,
            confidence: parsed.data.confidence,
          });
          return parsed.data;
        }
        console.warn(`[ResearchAgent] ${ctx.agentId} report_status parse failed, forcing report`);
        return forceReport(task, messages, config, ctx);
      }
    }
  }

  console.warn(`[ResearchAgent] ${ctx.agentId} hit MAX_STEPS, forcing report`);
  return forceReport(task, messages, config, ctx);
}

function formatTask(task: ResearchTask): string {
  return [
    `## Research Task`,
    `**Sub-question:** ${task.subQuestion}`,
    `**Initial search queries:** ${task.searchQueries.join(", ")}`,
    task.preferredDatabases ? `**Preferred databases:** ${task.preferredDatabases.join(", ")}` : "",
    `\nStart by using retrieve to check local corpus, then search_papers for online sources. When done, call report_status with paper IDs and a brief summary.`,
  ].filter(Boolean).join("\n");
}

async function forceReport(
  task: ResearchTask, messages: ChatMessage[], config: LlmProvider, ctx: ToolContext,
): Promise<ResearchStatus> {
  messages.push({
    role: "user",
    content: "You must now call report_status with whatever you have found so far. Do not search further.",
  });

  const resp = await chatWithTools(messages, RESEARCH_AGENT_TOOLS, config, ctx.signal);
  const statusCall = resp.toolCalls.find((c) => c.name === "report_status");

  if (statusCall) {
    const parsed = researchStatusSchema.safeParse(JSON.parse(jsonrepair(statusCall.arguments)));
    if (parsed.success) {
      ctx.write("dr_agent_done", { agentId: ctx.agentId, papersIngested: parsed.data.papersIngested, confidence: parsed.data.confidence });
      return parsed.data;
    }
  }

  ctx.write("dr_agent_done", { agentId: ctx.agentId, papersIngested: 0, confidence: "low" });
  return {
    subQuestion: task.subQuestion,
    papersIngested: 0, keyPaperIds: [],
    summary: "Agent failed to produce structured status",
    confidence: "low", openQuestions: ["Agent timeout"],
  };
}
```

- [ ] **Step 2: 验证编译**

Run: `npx tsc --noEmit`

- [ ] **Step 3: Commit**

```bash
git add src/Services/Query/DeepResearch/ResearchAgent.ts
git commit -m "feat(deep-research): add ResearchAgent — tool-calling loop with forced report"
```

---

### Task 7: 创建 Evaluator + Writer（均为 tool-calling agent）

**Files:**
- Create: `src/Services/Query/DeepResearch/Evaluator.ts`
- Create: `src/Services/Query/DeepResearch/Writer.ts`

- [ ] **Step 1: 实现 Evaluator（tool-calling agent，库管理权限）**

Evaluator 不再是单次 LLM 调用——它是一个 tool-calling agent，自己查库验证、删除垃圾论文、识别 gap。

```typescript
// src/Services/Query/DeepResearch/Evaluator.ts
import { chatWithTools, type ChatMessage } from "@/Providers/LLMTools";
import { EVALUATOR_TOOLS, executeTool, type ToolContext } from "./Tools";
import { evaluationResultSchema, type EvaluationResult, type ResearchStatus } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import { EVALUATOR_PROMPT } from "./Prompts";
import { jsonrepair } from "jsonrepair";

const MAX_EVALUATOR_STEPS = 15;

export async function runEvaluator(
  question: string,
  agentStatuses: ResearchStatus[],
  config: LlmProvider,
  ctx: ToolContext,
): Promise<EvaluationResult> {
  ctx.write("dr_progress", { phase: "evaluating" });

  // Evaluator 收到的是 Research Agents 的简报（ID + 摘要），不是 evidence 全文
  const taskDescription = formatEvaluatorTask(question, agentStatuses);

  const messages: ChatMessage[] = [
    { role: "system", content: EVALUATOR_PROMPT },
    { role: "user", content: taskDescription },
  ];

  for (let step = 0; step < MAX_EVALUATOR_STEPS; step++) {
    if (ctx.signal?.aborted) throw new Error("Evaluator aborted");

    const resp = await chatWithTools(messages, EVALUATOR_TOOLS, config, ctx.signal);
    messages.push({ role: "assistant", content: resp.text, toolCalls: resp.toolCalls.length > 0 ? resp.toolCalls : undefined });

    if (resp.toolCalls.length === 0) break;

    for (const call of resp.toolCalls) {
      const { result, isTerminal } = await executeTool(call, ctx);
      messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: result });

      if (isTerminal && call.name === "report_evaluation") {
        const parsed = evaluationResultSchema.safeParse(JSON.parse(jsonrepair(call.arguments)));
        if (parsed.success) {
          ctx.write("dr_evaluation", {
            sufficient: parsed.data.sufficient,
            gaps: parsed.data.gaps.map(g => g.subQuestion),
            conflictCount: parsed.data.conflicts.length,
          });
          return parsed.data;
        }
      }
    }
  }

  // 步数耗尽或无 tool call — 保守处理：insufficient
  console.warn("[Evaluator] Did not produce structured evaluation, treating as insufficient");
  return {
    sufficient: false,
    coverage: {},
    gaps: [{ subQuestion: question, reason: "Evaluator did not complete assessment" }],
    conflicts: [],
    overallAssessment: "Evaluation incomplete",
  };
}

function formatEvaluatorTask(question: string, statuses: ResearchStatus[]): string {
  const parts = [
    `# Research Question\n${question}\n`,
    `# Research Agent Reports\n`,
  ];
  for (const s of statuses) {
    parts.push(`## ${s.subQuestion}`);
    parts.push(`Papers ingested: ${s.papersIngested}, Confidence: ${s.confidence}`);
    parts.push(`Summary: ${s.summary}`);
    if (s.openQuestions.length > 0) parts.push(`Open questions: ${s.openQuestions.join("; ")}`);
    parts.push("");
  }
  parts.push(`# Your Task`);
  parts.push(`1. Use get_corpus_overview to see the full library state`);
  parts.push(`2. Use retrieve for each sub-question to verify coverage independently`);
  parts.push(`3. Use get_paper_details to check quality of key papers`);
  parts.push(`4. Use remove_paper to delete irrelevant or low-quality papers`);
  parts.push(`5. Call report_evaluation with your assessment: gaps and conflicts`);
  return parts.join("\n");
}
```

- [ ] **Step 2: 实现 Writer（tool-calling agent，自主检索）**

Writer 不在 prompt 中接收 evidence——它收到任务指令后自己查库取证。

```typescript
// src/Services/Query/DeepResearch/Writer.ts
import { chatWithTools, type ChatMessage } from "@/Providers/LLMTools";
import { WRITER_TOOLS, executeTool, type ToolContext } from "./Tools";
import type { EvaluationResult } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import type { SseWriter } from "@/Lib/SSE";
import { WRITER_PROMPT } from "./Prompts";

const MAX_WRITER_STEPS = 20;

export async function runWriter(
  question: string,
  evaluation: EvaluationResult,
  config: LlmProvider,
  ctx: ToolContext,
  write: SseWriter,
  signal?: AbortSignal,
): Promise<string> {
  write("dr_progress", { phase: "writing" });

  const taskDescription = formatWriterTask(question, evaluation);

  const messages: ChatMessage[] = [
    { role: "system", content: WRITER_PROMPT },
    { role: "user", content: taskDescription },
  ];

  // Writer 的 tool-calling 循环：retrieve → details → 然后写作
  // 当 Writer 不再调用 tool（开始直接输出文本）时，那就是最终报告
  let fullAnswer = "";

  for (let step = 0; step < MAX_WRITER_STEPS; step++) {
    if (signal?.aborted) throw new Error("Writer aborted");

    const resp = await chatWithTools(messages, WRITER_TOOLS, config, signal);
    messages.push({ role: "assistant", content: resp.text, toolCalls: resp.toolCalls.length > 0 ? resp.toolCalls : undefined });

    // Writer 输出纯文本（无 tool call）→ 这就是最终报告
    if (resp.toolCalls.length === 0 && resp.text.length > 0) {
      fullAnswer += resp.text;
      write("answer_delta", { text: resp.text });
      break;
    }

    // 有 tool call → 执行（Writer 在做检索准备）
    for (const call of resp.toolCalls) {
      const { result } = await executeTool(call, ctx);
      messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: result });
    }

    // 如果有文本输出伴随 tool calls → 累积（可能是部分报告）
    if (resp.text.length > 0) {
      fullAnswer += resp.text;
      write("answer_delta", { text: resp.text });
    }
  }

  write("answer", { text: fullAnswer });
  return fullAnswer;
}

function formatWriterTask(question: string, evaluation: EvaluationResult): string {
  return [
    `# Research Question\n${question}\n`,
    `# Evaluator Assessment\n${evaluation.overallAssessment}\n`,
    evaluation.conflicts.length > 0
      ? `# Conflicts to Address\n${evaluation.conflicts.map(c =>
          `- ${c.claim}: supported by [${c.supportingEvidence.join(",")}], contradicted by [${c.contradictingEvidence.join(",")}]`
        ).join("\n")}\n`
      : "",
    `# Instructions`,
    `1. Use get_corpus_overview to understand what papers are available`,
    `2. Use retrieve with targeted queries to gather evidence for each section`,
    `3. Use retrieve with paperIds (no query) to read key papers in full when needed`,
    `4. Use get_paper_details for citation metadata (authors, journal, DOI, year)`,
    `5. Write a structured Markdown research report following the template in your system prompt`,
    `6. Include: Title, Abstract, Introduction, topic sections, Discussion, Conclusion, References`,
    `7. Every factual claim MUST use [ctx-N] inline citation. Prefer Q1/high-IF sources.`,
    `8. Target 3000-8000 words depending on topic complexity`,
  ].filter(Boolean).join("\n");
}
```

- [ ] **Step 3: 验证编译**

Run: `npx tsc --noEmit`

- [ ] **Step 4: Commit**

```bash
git add src/Services/Query/DeepResearch/Evaluator.ts src/Services/Query/DeepResearch/Writer.ts
git commit -m "feat(deep-research): Evaluator + Writer as tool-calling agents with library access"
```

---

### Task 8: 创建 Orchestrator — Coordinator agent + 多 agent 编排

**Files:**
- Create: `src/Services/Query/DeepResearch/Orchestrator.ts`

- [ ] **Step 1: 实现 Orchestrator（Coordinator 为 tool-calling agent）**

```typescript
// src/Services/Query/DeepResearch/Orchestrator.ts
import { chatWithTools, type ChatMessage } from "@/Providers/LLMTools";
import { createLibrary, listLibraries } from "@/Services/Library";
import { getSettings } from "@/Services/Settings";
import { db } from "@/DB/Client";
import { queries } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import { COORDINATOR_TOOLS, executeTool, type ToolContext } from "./Tools";
import { runResearchAgent } from "./ResearchAgent";
import { runEvaluator } from "./Evaluator";
import { runWriter } from "./Writer";
import { COORDINATOR_PROMPT, RESEARCH_AGENT_PROMPT } from "./Prompts";
import { Semaphore } from "@/Lib/Semaphore";
import {
  decompositionResultSchema, researchTaskSchema,
  type ResearchStatus, type ResearchTask, type EvaluationResult,
} from "@/Types/DeepResearch";
import type { SseWriter } from "@/Lib/SSE";
import type { QueryFilters } from "@/Types/Query";
import type { LlmProvider } from "@/Types/Settings";
import { jsonrepair } from "jsonrepair";

const MAX_ROUNDS = 2;
const MAX_COORDINATOR_STEPS = 20;

export async function deepResearchExecute(
  queryId: string,
  question: string,
  _filters: QueryFilters | undefined,
  write: SseWriter,
  signal?: AbortSignal,
): Promise<void> {
  const startTime = Date.now();
  const settings = getSettings();
  const drConfig = settings.llm.deepResearch;

  // DB 生命周期管理
  db.update(queries).set({ status: "searching" }).where(eq(queries.id, queryId)).run();

  try {
    // ① 创建研究 library
    const libraryId = `dr-${queryId}`;
    createLibrary(libraryId, `DR: ${question.slice(0, 50)}`, question);
    write("dr_library_created", { libraryId, displayName: `DR: ${question.slice(0, 50)}` });

    // 共享 OCR 信号量（所有 agent 共用）
    const ocrSemaphore = new Semaphore(3);
    const allLibraryIds = listLibraries().map(l => l.id);

    // ② Coordinator: warm-up + 首次拆解（tool-calling agent）
    const tasks = await runCoordinator(
      question, libraryId, drConfig, write, signal,
      { allLibraryIds, ocrSemaphore },
    );
    write("dr_decomposed", { subQuestions: tasks.map(t => t.subQuestion) });

    let allStatuses: ResearchStatus[] = [];

    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (signal?.aborted) throw new Error("Aborted");

      // ③ Research Agents: 并行调研
      write("dr_progress", { round: round + 1, agents: tasks.length, phase: "researching" });

      const roundStatuses = await Promise.all(
        tasks.map((task, i) => runResearchAgent(task, drConfig, {
          libraryId, queryId,
          agentId: `agent-r${round + 1}-${i + 1}`,
          write, signal,
        }, RESEARCH_AGENT_PROMPT)),
      );
      allStatuses = [...allStatuses, ...roundStatuses];

      // ④ Evaluator: 独立审查 + 库管理
      const evaluation = await runEvaluator(question, allStatuses, drConfig, {
        libraryId, queryId, agentId: "evaluator", write, signal,
      });

      if (evaluation.sufficient || round === MAX_ROUNDS - 1) {
        // ⑤ Writer: 自主检索 + 综合报告
        const fullAnswer = await runWriter(question, evaluation, drConfig, {
          libraryId, queryId, agentId: "writer", write, signal,
        }, write, signal);

        // 持久化
        db.update(queries).set({
          status: "done", answer: fullAnswer, rawAnswer: fullAnswer,
          completedAt: new Date().toISOString(),
          duration: (Date.now() - startTime) / 1000,
        }).where(eq(queries.id, queryId)).run();
        return;
      }

      // ⑥ Coordinator: 二次拆解 gaps
      write("dr_progress", { round: round + 1, phase: "re_decomposing", gaps: evaluation.gaps.length });
      tasks.length = 0;
      const newTasks = await redecompose(question, allStatuses, evaluation, drConfig);
      tasks.push(...newTasks);
    }

  } catch (err) {
    db.update(queries).set({
      status: "error", errorMessage: (err as Error).message,
      completedAt: new Date().toISOString(),
    }).where(eq(queries.id, queryId)).run();
    throw err;
  }
}

// ── Coordinator as tool-calling agent ──────────────────

async function runCoordinator(
  question: string,
  libraryId: string,
  config: LlmProvider,
  write: SseWriter,
  signal: AbortSignal | undefined,
  extra: { allLibraryIds: string[]; ocrSemaphore: Semaphore },
): Promise<ResearchTask[]> {
  write("dr_progress", { phase: "coordinator_warmup" });

  const ctx: ToolContext = {
    libraryId, queryId: "", agentId: "coordinator", write, signal,
    allLibraryIds: extra.allLibraryIds,
  };

  const messages: ChatMessage[] = [
    { role: "system", content: COORDINATOR_PROMPT },
    { role: "user", content: [
      `# Research Question\n${question}\n`,
      `# Instructions`,
      `1. Use retrieve to search across ALL existing libraries for relevant papers`,
      `2. Use get_paper_details to assess quality of found papers`,
      `3. Use add_to_library to seed high-quality relevant papers into the research library`,
      `4. Use get_corpus_overview to see the seeded library state`,
      `5. Decompose the question into 3-5 sub-questions with search strategies`,
      `6. Output your decomposition as a final text response in JSON format`,
    ].join("\n") },
  ];

  for (let step = 0; step < MAX_COORDINATOR_STEPS; step++) {
    if (signal?.aborted) throw new Error("Coordinator aborted");
    const resp = await chatWithTools(messages, COORDINATOR_TOOLS, config, signal);
    messages.push({ role: "assistant", content: resp.text, toolCalls: resp.toolCalls.length > 0 ? resp.toolCalls : undefined });

    if (resp.toolCalls.length === 0) {
      // Coordinator 停止调用工具 → 解析最终输出为 decomposition
      const parsed = decompositionResultSchema.safeParse(JSON.parse(jsonrepair(resp.text)));
      if (parsed.success) return parsed.data.subQuestions;
      // 降级
      console.warn("[Coordinator] Decomposition parse failed, using single sub-question");
      return [researchTaskSchema.parse({ subQuestion: question, searchQueries: [question] })];
    }

    for (const call of resp.toolCalls) {
      const { result } = await executeTool(call, ctx);
      messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: result });
    }
  }

  console.warn("[Coordinator] Hit MAX_STEPS, using single sub-question fallback");
  return [researchTaskSchema.parse({ subQuestion: question, searchQueries: [question] })];
}

// ── Re-decompose (Coordinator 二次拆解) ────────────────

async function redecompose(
  question: string,
  existingStatuses: ResearchStatus[],
  evaluation: EvaluationResult,
  config: LlmProvider,
): Promise<ResearchTask[]> {
  const prompt = [
    `# Original Question\n${question}\n`,
    `# Completed Research\n`,
    ...existingStatuses.map(s =>
      `- ${s.subQuestion}: ${s.confidence} confidence, ${s.papersIngested} papers. ${s.summary}`
    ),
    `\n# Identified Gaps\n`,
    ...evaluation.gaps.map(g => `- ${g.subQuestion}: ${g.reason}`),
    `\n# Task`,
    `Generate new ResearchTask[] for the gaps above. Each task needs specific search queries.`,
    `Respond in JSON matching DecompositionResult schema.`,
  ].join("\n");

  const { chatComplete } = await import("@/Providers/LLM");
  const raw = await chatComplete(COORDINATOR_PROMPT, prompt, config);
  const parsed = decompositionResultSchema.safeParse(JSON.parse(jsonrepair(raw)));

  if (parsed.success) return parsed.data.subQuestions;

  // 降级：每个 gap 作为一个 task
  return evaluation.gaps.map(g =>
    researchTaskSchema.parse({ subQuestion: g.subQuestion, searchQueries: [g.subQuestion] }),
  );
}
```

- [ ] **Step 2: 验证编译**

Run: `npx tsc --noEmit`

- [ ] **Step 3: Commit**

```bash
git add src/Services/Query/DeepResearch/Orchestrator.ts
git commit -m "feat(deep-research): Orchestrator with Coordinator agent warm-up + re-decompose"
```

---

### Task 9: 创建 Prompts.ts — 角色 system prompts

**Files:**
- Create: `src/Services/Query/DeepResearch/Prompts.ts`

- [ ] **Step 1: 定义 4 个角色的 system prompt**

Prompts 需要迭代优化，初始版本提供框架。每个 prompt 的关键指令：

```typescript
// src/Services/Query/DeepResearch/Prompts.ts

export const COORDINATOR_PROMPT = `You are an academic research coordinator...
Key instructions:
- Decompose into 3-5 complementary, non-overlapping sub-questions
- Each sub-question gets specific search strategies (keywords + limiters)
- Specify journal quality requirements per sub-question
- Medical/bio topics → prefer PubMed; CS topics → prefer arXiv/S2
- Respond in JSON matching DecompositionResult schema
`;

export const RESEARCH_AGENT_PROMPT = `You are an academic research agent...
Key instructions:
- Use search_papers to find relevant papers (start with 2-3 queries)
- Use retrieve to find specific evidence WITHIN papers (targeted queries, not generic)
- Use follow_citations to trace important references to foundational papers
- Do NOT include full evidence text in report_status — just paper IDs and a brief summary
- When done, call report_status with paper IDs and confidence level
- Aim for ≥3 high-quality evidence items (Q1/Q2 journals preferred)
- Include BOTH supporting and contradicting evidence for balance
- When confident, call report_status with paper IDs and summary
`;

export const EVALUATOR_PROMPT = `You are an academic evidence evaluator...
Key instructions:
- Assess coverage: does every sub-question have ≥3 evidence items?
- Assess quality: what percentage of evidence comes from Q1/Q2 journals?
- Identify conflicts: are there contradicting findings? From which journals?
- Identify gaps: which sub-questions need more evidence?
- For each gap, suggest specific search queries to fill it
- Respond in JSON matching EvaluationResult schema
`;

export const WRITER_PROMPT = `You are an academic research report writer for CiteMine.
Your task is to produce a comprehensive, structured Markdown research report.

## Report Structure (MANDATORY)

Your output MUST follow this exact structure:

# [Descriptive Title]

## Abstract
A 150-250 word summary of key findings, methodology scope, and conclusions.

## 1. Introduction
- Research question context and significance
- Scope and boundaries of this review
- Brief overview of methodology (databases searched, inclusion criteria)

## 2. [Topic-Specific Sections]
- One section per major sub-topic or sub-question
- Each section synthesizes findings across multiple papers
- Use subsections (###) for detailed breakdowns

## 3. Discussion
- Synthesis of key findings across all sections
- Contradictions and their resolution (cite journal quality)
- Limitations of available evidence
- Research gaps identified

## 4. Conclusion
- Direct answer to the research question
- Confidence level and caveats
- Suggested directions for further research

## References
- Numbered list: [N] Author(s). "Title." Journal, Year. DOI/URL
- Only include papers actually cited in the report

## Citation Rules
- Every factual claim MUST use [ctx-N] inline citation
- When sources conflict, present higher-impact journal findings first
- Distinguish peer-reviewed vs preprint with [Preprint] tag
- Mark abstract-only evidence with [Abstract only]
- Use formal academic prose, never bullet-point lists in body sections
- Target length: 3000-8000 words depending on topic complexity

## Quality Signals
- Mention journal quartile/IF when relevant to evidence weight
- Note sample sizes, study design (RCT vs observational) when available
- Flag potential biases or conflicts of interest if evident
`;
```

> **注意：** 完整 prompt 内容将在实际使用中迭代优化。上面是结构框架。

- [ ] **Step 2: 验证编译**

Run: `npx tsc --noEmit`

- [ ] **Step 3: Commit**

```bash
git add src/Services/Query/DeepResearch/Prompts.ts
git commit -m "feat(deep-research): add system prompts for all 4 agent roles"
```

---

### Task 10: 修改路由 — 接入 deep_research 模式

**Files:**
- Modify: `src/Routes/Queries.ts`

- [ ] **Step 1: 在 executeQuery 分发中增加 deep_research 分支**

```typescript
// src/Routes/Queries.ts — 在 createSseResponse handler 内部
import { deepResearchExecute } from "@/Services/Query/DeepResearch/Orchestrator";

// 现有的 executeQuery 调用改为模式分发:
if (body.searchMode === "deep_research") {
  await deepResearchExecute(queryId, question, body.filters, write, signal);
} else {
  await executeQuery(queryId, question, body.searchMode, body.filters, body.customPrompt, write, libraryId, signal);
}
```

- [ ] **Step 2: 验证编译**

Run: `npx tsc --noEmit`

- [ ] **Step 3: Commit**

```bash
git add src/Routes/Queries.ts
git commit -m "feat(deep-research): route deep_research mode to Orchestrator"
```

---

### Task 11: 实现 Tool Implementations（search_papers, retrieve, follow_citations）

**Files:**
- Modify: `src/Services/Query/DeepResearch/Tools.ts`

- [ ] **Step 1: 实现 executeSearchPapers**

复用 OnlineSearch 的核心逻辑。将 `params.queries` 转为 `QueryPlan` 格式，调用现有搜索 + ingestion 管线：

```typescript
// 替换 Tools.ts 中的 throw new Error("TODO: implement")
async function executeSearchPapers(params, ctx): Promise<PaperMetadata[]> {
  // 1. 构造最小 QueryPlan
  const plan: QueryPlan = {
    originalQuestion: params.queries[0],
    cleanedQuestion: params.queries[0],
    rewrites: params.queries,
    keyphrases: params.queries,
    keywords: [],
  };
  // 2. 调用 onlineSearch（复用现有管线）
  const result = await onlineSearch(plan, undefined, ctx.write, ctx.libraryId, undefined, ...);
  // 3. 查 DB 获取入库的 paper 元数据
  const papers = db.select().from(works).where(eq(works.libraryId, ctx.libraryId)).all();
  return papers.map(toPaperMetadata);
}
```

- [ ] **Step 2: 实现 executeRetrieve**

复用 LocalRetrieval 的 ANN + FTS 搜索：

```typescript
async function executeRetrieve(params, ctx): Promise<RetrieveResult[]> {
  const annResults = await annSearch([params.query], ctx.libraryId, params.topK);
  const ftsResults = await ftsSearch([params.query], ctx.libraryId, params.topK);
  const fused = rrfFuse([annResults, ftsResults], 60);
  const filled = await fillContent(fused);
  // 如果 params.paperIds 有值，过滤 workId
  // 补充论文元数据（title, journal, IF, quartile）
  return filled.map(toRetrieveResult);
}
```

- [ ] **Step 3: 实现 executeFollowCitations**

调用 Semantic Scholar API 的 references/citations endpoint：

```typescript
async function executeFollowCitations(params, ctx): Promise<PaperMetadata[]> {
  // 1. 从 works 表查 DOI 或 S2 paper ID
  // 2. 调用 S2 API: GET /graph/v1/paper/{id}/references?limit=10
  //    或 GET /graph/v1/paper/{id}/citations?limit=10
  // 3. 将找到的论文通过 search_papers 流程入库
  // 4. 返回元数据
}
```

- [ ] **Step 4: 验证编译**

Run: `npx tsc --noEmit`

- [ ] **Step 5: 端到端测试**

1. `yarn dev`
2. `POST /api/queries { question: "GLP-1 receptor agonists cardiovascular outcomes", searchMode: "deep_research" }`
3. 观察 SSE 事件流：`dr_library_created` → `dr_decomposed` → `dr_agent_start` → `dr_agent_tool` × N → `dr_agent_done` → `dr_evaluation` → `answer_delta` × N → `answer` → `done`
4. 检查研究 library 中的论文
5. 检查最终报告的引用追溯性

- [ ] **Step 6: Commit**

```bash
git add src/Services/Query/DeepResearch/
git commit -m "feat(deep-research): implement tool backends + end-to-end integration"
```

---

## 设计决策记录

### 为什么不用 agent 框架？

Phase 8 的 LLM 决策点是有限的（搜索/追引用/读论文/交卷），动作序列在每轮内是固定的（search → retrieve → decide）。action space 小（4 个 tool）、循环有界（MAX_STEPS=15）、单进程。pi-mono 的价值在 pi-ai（统一 300+ 模型），但项目已有 LLM.ts 覆盖 3 个 provider。引入框架 = 为 30 行循环引入 19 个依赖 + TypeBox/Zod schema 冲突。

### 为什么 agent 不直接读论文全文？

1. **Context 爆炸**：10 篇论文 × 10K tokens/篇 = 100K tokens，直接占满 context
2. **Confirmation bias**：agent 自己挑选段落会偏向预设立场
3. **可追溯性断裂**：agent 改写的文本无法追溯到原始 chunk
4. **retrieve 是更好的方案**：语义搜索精准定位，每条结果带 objectId + chunkIndex，可追溯性 by construction

### 为什么 Library-per-research？

1. 组织清晰：每个研究会话有独立论文集
2. 三层可观测性免费获得（报告→论文库→agent 活动日志）
3. 删除/保留灵活：用户可删除研究 library 或合并到主库
4. 现有 Library.ts 零改动即支持

### 为什么 Research Agents 并行而非串行？

子问题之间是**互补不重叠**的（coordinator 的 prompt 要求如此）。并行执行可以将 3 个 agent 各 15 步的总时间从串行的 ~3min 降至 ~1min（受最慢 agent 限制）。`Promise.all` 即可，无需额外并发控制。

### report_status / report_evaluation 作为终止信号

通过 tool calling 的 `arguments` 字段输出结构化数据，比让 agent "respond in JSON" + 解析自由文本可靠得多。tool calling 的 arguments 天然是 JSON，Zod schema 验证提供结构性保证。`report_status`（Research Agent）和 `report_evaluation`（Evaluator）都只传 ID + 摘要，不传 evidence 全文——数据在库里。

---

## 实现注意事项（Review 修复清单）

以下问题已在计划正文中内联修复或需在实现时注意：

### 已内联修复

| # | 问题 | 修复 |
|---|------|------|
| C1 | Gemini `functionResponse.name` 写死 `"tool"` | ChatMessage 的 tool role 新增 `name` 字段，Gemini 适配器使用 `m.name` |
| C2 | `withRetry` 参数名错误 | `maxRetries` → `attempts`，`context` → `label` |
| C3 | `@/DB/Settings` 路径不存在 | 改为 `@/Services/Settings` |
| I1 | 手写 interface 违反 Zod-only 规则 | 全部改为 Zod schema + `z.infer<>` 推导 |
| I4 | Evaluator parse 失败默认 `sufficient: true`（fail-dangerous） | 改为 `sufficient: false`（fail-safe，触发补搜） |
| I9 | 内联 `import()` 类型标注 | 改为顶部 import |

### 实现时必须注意

**C4. Orchestrator 必须管理 DB 生命周期**

`deepResearchExecute` 需要像 `executeQuery` 一样管理 queries 表状态：

```typescript
export async function deepResearchExecute(...): Promise<void> {
  // 更新状态为 "searching"
  db.update(queries).set({ status: "searching" }).where(eq(queries.id, queryId)).run();

  try {
    // ... 现有编排逻辑 ...

    // 成功：持久化回答 + 更新状态
    db.update(queries).set({
      status: "done",
      answer: fullAnswer,
      rawAnswer: fullAnswer,
      completedAt: new Date().toISOString(),
      duration: (Date.now() - startTime) / 1000,
    }).where(eq(queries.id, queryId)).run();

  } catch (err) {
    db.update(queries).set({
      status: "error",
      errorMessage: (err as Error).message,
      completedAt: new Date().toISOString(),
    }).where(eq(queries.id, queryId)).run();
    throw err; // 重新抛出，SSE handler 会发 error 事件
  }
}
```

**C5. AbortSignal 必须贯穿整个调用链**

`ToolContext` 新增 `signal` 字段，并传递到所有异步调用：

```typescript
export interface ToolContext {
  libraryId: string;
  queryId: string;
  agentId: string;
  write: SseWriter;
  signal?: AbortSignal;  // ← 新增
}

// ResearchAgent 循环中每次迭代检查：
for (let step = 0; step < MAX_STEPS_PER_AGENT; step++) {
  if (ctx.signal?.aborted) throw new Error("Research agent aborted");
  const resp = await chatWithTools(messages, RESEARCH_TOOLS, config, ctx.signal);
  // ...
}

// chatWithTools 已经接受 signal 参数并传递给 SDK
// executeTool 内部的 onlineSearch 也需要传递 signal
```

**I5. 并行 agent 共享 OCR 并发信号量**

多个 Research Agent 同时调用 `search_papers` 会启动多个 `onlineSearch`，各自创建独立的 `Semaphore`。解决方案：在 `ToolContext` 中共享一个 `ocrSemaphore`：

```typescript
export interface ToolContext {
  // ...existing fields...
  ocrSemaphore: Semaphore;  // 所有 agent 共享，限制总 OCR 并发
}

// Orchestrator 创建时：
const ocrSem = new Semaphore(3); // 总共最多 3 个并发 OCR
// 传入每个 agent 的 ToolContext
```

---

## Benchmark 评估：DeepResearch-Bench-II

Phase 8 实施完成后，使用 [DeepResearch-Bench-II](https://agentresearchlab.com/benchmarks/deepresearch-bench-ii/index.html)（arXiv 2601.08536）进行端到端评估。

### 评估步骤

1. 下载数据集：`tasks_and_rubrics.jsonl`（132 个任务，9,430 条 rubric）
   - 来源：[HuggingFace muset-ai/DeepResearch-Bench-II-Dataset](https://huggingface.co/datasets/muset-ai/DeepResearch-Bench-II-Dataset)
2. 编写评估脚本（`scripts/benchmark-drb2.ts`）：
   - 读取每个 task 的 query
   - 调用 `POST /api/queries { searchMode: "deep_research" }` 运行完整管线
   - 等待 SSE 流完成，提取 Writer 输出的 Markdown 报告
   - 保存为 `report/citemine/idx-{task_idx}.md`
3. 运行 benchmark 评估管线：`uv run python run_evaluation.py`
4. 聚合分数：`python aggregate_scores.py` → CSV

### 目标分数

| 维度 | 目标 | 排行榜参考 |
|------|------|-----------|
| InfoRecall | 35-40% | GPT-o3: 40.0%, Gemini-3-Pro: 39.1%, 小艺: 43.9% |
| Analysis | 50%+ | GPT-o3: 49.9%, 小艺 Evo: 61.6% |
| Presentation | 85%+ | 竞品普遍 85-93% |
| Total | 42-47% | 进入排行榜前五 |

### 补充指标：引用精确度

DeepResearch-Bench-II 不评估 evidence provenance。自建补充评估：
- 引用存在率：[ctx-N] 是否全部对应 library 中真实 chunk
- 引用准确率：chunk 内容是否支持所附事实声明（LLM-as-judge）
- 来源多样性：引用论文的期刊/年份分布

**I6. Tool arguments 统一走 jsonrepair**

所有 `JSON.parse(call.arguments)` 必须走 `jsonrepair`（LLM 输出不可信）：

```typescript
// Tools.ts 的 executeTool 中：
const params = searchPapersParamsSchema.parse(JSON.parse(jsonrepair(call.arguments)));
```

**I7. LocalRetrieval 函数参数顺序**

`annSearch` 签名是 `(queryTexts, limit, libraryId, ...)`，不是 `(queryTexts, libraryId, limit)`。实现时检查实际签名。

**I8. 新增 SSE 事件需要数据 schema**

在 `Types/DeepResearch.ts` 中为每个 `dr_*` 事件定义 Zod data schema：

```typescript
export const drLibraryCreatedSchema = z.object({ libraryId: z.string(), displayName: z.string() });
export const drDecomposedSchema = z.object({ subQuestions: z.array(z.string()) });
export const drAgentStartSchema = z.object({ agentId: z.string(), subQuestion: z.string() });
export const drAgentToolSchema = z.object({ agentId: z.string(), tool: z.string(), detail: z.string() });
export const drAgentDoneSchema = z.object({ agentId: z.string(), evidenceCount: z.number(), confidence: z.string() });
export const drEvaluationSchema = z.object({ sufficient: z.boolean(), gaps: z.array(z.string()), conflictCount: z.number() });
export const drProgressSchema = z.object({ round: z.number(), phase: z.string(), agents: z.number().optional(), gaps: z.number().optional() });
```

**S1. 移除 costBudgetSchema**

计划中定义了 `costBudgetSchema` 但从未使用（常量 `MAX_ROUNDS`/`MAX_STEPS_PER_AGENT` 硬编码）。遵循"不写当前不需要的抽象"原则，实现时删除此 schema。

**S4. forceReport 保留原始 subQuestion**

`forceReport` 的空 findings 返回 `subQuestion: "unknown"` → 改为从 task 参数传入原始 subQuestion。
