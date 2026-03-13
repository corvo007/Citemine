# Phase 6: Answer 生成

> **前置依赖:** Phase 4（Query 编排 + SSE 跑通）
> **产出:** 基于 evidence 的流式回答生成，支持 OpenAI / Anthropic / Gemini 三家 LLM
> **参考:** 设计文档 §4.5（SSE 协议 — answer_delta 事件）、§4.8（LLM 多 Provider 适配）

---

## Task 1: LLM Chat Provider — 三 Provider 原生适配

**Files:**
- Modify: `src/providers/llm.ts` — 追加 chat streaming 函数
- Modify: `src/types/settings.ts` — 确认 llm 配置字段

**依赖安装:**

```bash
bun add @anthropic-ai/sdk @google/genai
```

**Steps:**

- [ ] **Step 1: 确认 settings.ts 中 llm 配置**

确保 `RuntimeSettings.llm` 包含：

```typescript
llm: {
  provider: "openai" | "anthropic" | "gemini";
  baseUrl: string;     // OpenAI / vLLM base URL（Gemini 和 Anthropic 忽略此字段，用各自 SDK 默认值）
  apiKey: string;
  model: string;
  maxTokens: number;   // 回答最大 token 数，默认 4096
  temperature: number; // 默认 0.3
};
```

- [ ] **Step 2: providers/llm.ts — 追加流式 chat（三条路径）**

```typescript
// 在 src/providers/llm.ts 末尾追加

import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";

/**
 * 流式 chat completion — 三 Provider 原生适配。
 * 通过 async generator yield 增量文本。
 *
 * OpenAI / vLLM: 用 OpenAI SDK（openai 包）
 * Anthropic: 用 @anthropic-ai/sdk
 * Gemini: 用 @google/genai（原生 SDK，非 OpenAI 兼容层）
 */
export async function* streamChat(
  systemPrompt: string,
  userMessage: string,
): AsyncGenerator<string, void, undefined> {
  const { llm } = getSettings();

  switch (llm.provider) {
    case "anthropic":
      yield* streamAnthropic(systemPrompt, userMessage, llm);
      break;
    case "gemini":
      yield* streamGemini(systemPrompt, userMessage, llm);
      break;
    default:
      // "openai" 以及任何 OpenAI-compatible 端点（vLLM 等）
      yield* streamOpenAI(systemPrompt, userMessage, llm);
      break;
  }
}

interface LlmConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  maxTokens: number;
  temperature: number;
}

// ─── OpenAI / vLLM ──────────────────────────────────

async function* streamOpenAI(
  systemPrompt: string,
  userMessage: string,
  config: LlmConfig,
): AsyncGenerator<string, void, undefined> {
  const client = new OpenAI({ baseURL: config.baseUrl, apiKey: config.apiKey });

  const stream = await client.chat.completions.create({
    model: config.model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userMessage },
    ],
    max_tokens: config.maxTokens,
    temperature: config.temperature,
    stream: true,
  });

  for await (const chunk of stream) {
    const delta = chunk.choices[0]?.delta?.content;
    if (delta !== undefined && delta !== null) {
      yield delta;
    }
  }
}

// ─── Anthropic ───────────────────────────────────────

async function* streamAnthropic(
  systemPrompt: string,
  userMessage: string,
  config: LlmConfig,
): AsyncGenerator<string, void, undefined> {
  const client = new Anthropic({ apiKey: config.apiKey });

  const stream = client.messages.stream({
    model: config.model,
    system: systemPrompt,
    messages: [{ role: "user", content: userMessage }],
    max_tokens: config.maxTokens,
    temperature: config.temperature,
  });

  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      yield event.delta.text;
    }
  }
}

// ─── Gemini（@google/genai 原生 SDK）────────────────

async function* streamGemini(
  systemPrompt: string,
  userMessage: string,
  config: LlmConfig,
): AsyncGenerator<string, void, undefined> {
  const ai = new GoogleGenAI({ apiKey: config.apiKey });

  const response = await ai.models.generateContentStream({
    model: config.model,
    contents: userMessage,
    config: {
      systemInstruction: systemPrompt,
      maxOutputTokens: config.maxTokens,
      temperature: config.temperature,
    },
  });

  for await (const chunk of response) {
    if (chunk.text !== undefined && chunk.text.length > 0) {
      yield chunk.text;
    }
  }
}
```

注意:
- **三条独立路径**，各用原生 SDK，不走兼容层
- OpenAI SDK 同时覆盖 OpenAI API 和 vLLM 等 OpenAI-compatible 端点
- Anthropic SDK 不传 `baseURL`（默认 `https://api.anthropic.com`），除非用户配了自定义 proxy
- Gemini SDK 用 `@google/genai`（新版），`ai.models.generateContentStream()` 方法，`config.systemInstruction` 传系统提示
- Gemini `contents` 直接传字符串即可，SDK 自动包装为 `[{role: "user", parts: [{text}]}]`

- [ ] **Step 3: 验证编译**

---

## Task 2: Answer Prompt 构建

**Files:**
- Create: `src/services/answer-prompt.ts`

**Steps:**

- [ ] **Step 1: 基于 evidence 构建回答 prompt**

```typescript
// src/services/answer-prompt.ts
import type { CandidateEvidence } from "@/types/query";

/** 系统 prompt — 基于证据回答学术问题 */
export function buildSystemPrompt(): string {
  return `You are an academic research assistant. Answer the user's question based ONLY on the provided evidence passages.

Rules:
1. Only use information from the provided evidence. Do not use prior knowledge.
2. Cite evidence by [context_id] inline when making claims.
3. If the evidence is insufficient to answer, say so explicitly.
4. Be precise and academic in tone.
5. Structure your answer with clear paragraphs.
6. When evidence conflicts, note the disagreement and cite both sources.`;
}

/** 用户 prompt — 问题 + 证据 */
export function buildUserPrompt(
  question: string,
  evidence: CandidateEvidence[],
): string {
  const evidenceBlock = evidence.map((e, i) => {
    const header = `[${e.objectId}] (${e.objectType}, score: ${(e.rerankScore ?? e.rrfScore).toFixed(3)})`;
    const meta = e.caption !== null ? `Caption: ${e.caption}\n` : "";
    return `--- Evidence ${i + 1} ---\n${header}\n${meta}${e.content}\n`;
  }).join("\n");

  return `Question: ${question}

Evidence:
${evidenceBlock}

Please answer the question based on the evidence above. Cite evidence using their IDs in brackets.`;
}
```

- [ ] **Step 2: 验证编译**

---

## Task 3: Answer 集成到 Query Executor

**Files:**
- Modify: `src/services/query-executor.ts` — 集成 answer 生成阶段

**Steps:**

- [ ] **Step 1: 在 query-executor.ts 中集成 answer streaming**

替换原来的 `// ⑥ Answer 生成（Phase 6 实现，当前跳过）` 部分：

```typescript
// ⑥ Answer 生成（流式）
write("status", { step: "answering", detail: "Generating answer", elapsedMs: elapsed(startedAt) });
progress.step = "answering";
progress.status = "answering";

db.update(queries).set({ status: "answering" }).where(eq(queries.id, queryId)).run();

const t4 = Date.now();
const systemPrompt = buildSystemPrompt();
const userPrompt = buildUserPrompt(question, topK);

let fullAnswer = "";
for await (const delta of streamChat(systemPrompt, userPrompt)) {
  fullAnswer += delta;
  write("answer_delta", { text: delta });
}
timings["answering"] = Date.now() - t4;

// 发送完整 answer 事件
write("answer", { text: fullAnswer });

// 持久化 answer
db.update(queries).set({ answer: fullAnswer }).where(eq(queries.id, queryId)).run();
```

需要在 `query-executor.ts` 顶部追加导入：

```typescript
import { streamChat } from "@/providers/llm";
import { buildSystemPrompt, buildUserPrompt } from "@/services/answer-prompt";
```

- [ ] **Step 2: 更新 queries 表状态流转**

确保 `status` 字段的流转：
```
searching → answering → done
                      → error（任何阶段出错）
```

- [ ] **Step 3: 验证编译**

---

## Task 4: 端到端验证

**Steps:**

- [ ] **Step 1: 配置 LLM Provider**

```bash
# 确认 settings 中有 LLM 配置
curl http://localhost:3000/api/settings | jq '.llm'
# 期望: 有 provider, baseUrl, apiKey, model 字段
```

- [ ] **Step 2: 确保 Phase 2 数据存在**

```bash
sqlite3 data/app.db "SELECT count(*) FROM retrieval_views;"
# 期望: > 0
```

- [ ] **Step 3: 测试 OpenAI provider**

```bash
curl -X PATCH http://localhost:3000/api/settings \
  -H "Content-Type: application/json" \
  -d '{"llm": {"provider": "openai", "baseUrl": "https://api.openai.com/v1", "model": "gpt-4o-mini", "apiKey": "sk-..."}}'

curl -X POST http://localhost:3000/api/queries \
  -H "Content-Type: application/json" \
  -d '{"question": "What methods are used for table extraction from PDFs?", "searchMode": "local"}'

curl -N http://localhost:3000/api/queries/{queryId}/stream
# 期望: status → evidence → answer_delta(多条) → answer → done
```

- [ ] **Step 4: 测试 Gemini provider**

```bash
curl -X PATCH http://localhost:3000/api/settings \
  -H "Content-Type: application/json" \
  -d '{"llm": {"provider": "gemini", "model": "gemini-2.5-flash", "apiKey": "AIza..."}}'

curl -X POST http://localhost:3000/api/queries \
  -H "Content-Type: application/json" \
  -d '{"question": "What methods are used for table extraction from PDFs?", "searchMode": "local"}'

curl -N http://localhost:3000/api/queries/{queryId}/stream
# 期望: 同上，answer_delta 流式输出
```

- [ ] **Step 5: 测试 Anthropic provider**

```bash
curl -X PATCH http://localhost:3000/api/settings \
  -H "Content-Type: application/json" \
  -d '{"llm": {"provider": "anthropic", "model": "claude-sonnet-4-20250514", "apiKey": "sk-ant-..."}}'

curl -X POST http://localhost:3000/api/queries \
  -H "Content-Type: application/json" \
  -d '{"question": "What methods are used for table extraction from PDFs?", "searchMode": "local"}'

curl -N http://localhost:3000/api/queries/{queryId}/stream
# 期望: 同上
```

- [ ] **Step 6: 验证持久化**

```bash
curl http://localhost:3000/api/queries/{queryId} | jq '{answer: .answer[0:200], timings: .timings}'
# 期望: answer 非 null，timings 包含 answering 字段
```

---

## Phase 6 完成标准

- [ ] `bun run typecheck` 零错误
- [ ] `bun run lint` 零警告
- [ ] OpenAI provider 流式回答正常
- [ ] Anthropic provider（原生 SDK）流式回答正常
- [ ] Gemini provider（`@google/genai` 原生 SDK）流式回答正常
- [ ] SSE 事件序列正确：evidence 先于 answer_delta
- [ ] answer_delta 增量文本连续推送
- [ ] answer 事件包含完整回答
- [ ] 回答持久化到 queries 表
- [ ] 回答包含 evidence 引用（[context_id]）
- [ ] timings 记录 answering 阶段耗时
