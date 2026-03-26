# Deep Research `ask_user` Tool Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an `ask_user` tool to the Deep Research agent loop, allowing agents to pause and request user clarification via SSE, then resume with the answer — following Claude Code's `AskUserQuestion` pattern.

**Architecture:** The SSE stream stays open while the agent blocks on a Promise. User answers arrive via a dedicated HTTP endpoint (`POST /api/queries/:id/respond`) which resolves the Promise, feeding the answer back as a standard tool result. No runtime suspension or checkpointing needed — the Node.js event loop handles the async wait natively.

**Key design references:**
- **Claude Code `AskUserQuestion`**: standard tool, loop blocks on execution, answer = tool result
- **Anthropic Cookbook deep_research**: system prompt limits to ≤3 clarifying questions, pre-flight only
- **NVIDIA AI-Q Clarifier**: dedicated pre-research clarification phase
- **OpenAI Deep Research**: multi-turn conversation for clarification before tool use begins

---

## Design Decisions

### D1: Pause mechanism — Promise-based blocking (not LangGraph-style checkpoint)

**Why:** Our SSE stream is a long-lived HTTP response managed by `createSseResponse` in `SSE.ts`. The agent loop runs inside this response handler. When a tool execution `await`s a Promise, the SSE stream stays open (Hono's `streamSSE` keeps the connection alive), and the Node.js event loop is free to handle other requests (including the user's response POST). This is exactly what Claude Code does — the host blocks on user input within the tool execution, and the answer flows back as a normal tool result.

LangGraph's checkpoint-and-resume pattern (serialize state → close SSE → reopen on resume) is unnecessary complexity for our single-process architecture.

### D2: Which roles can use `ask_user`

| Role | Has `ask_user` | Rationale |
|------|---------------|-----------|
| Coordinator | Yes | Pre-research clarification: scope, ambiguous terms, priorities |
| Research Agent | Yes (guarded) | Mid-research clarification when genuinely stuck (rare) |
| Evaluator | No | Assesses based on evidence, not user opinion |
| Writer | No | Writes from gathered evidence |

System prompt instructs agents to use `ask_user` sparingly. A per-query counter (`maxAskUserCalls`, default 5) provides a hard cap.

### D3: Question format — structured options with free-text fallback

Following Claude Code's schema: each question has a `header`, `question` text, and 2-4 `options` with labels and descriptions. The user can always choose free-text input ("Other"). This keeps questions focused and reduces friction.

### D4: Timeout — 5 minutes with graceful fallback

If the user doesn't respond within 5 minutes, the tool returns an error message to the LLM: `"User did not respond within timeout. Proceed with your best judgment."` The agent continues without the answer. This prevents abandoned sessions from leaking resources.

### D5: Abort cleanup

When the SSE connection closes (user cancels or disconnects), the `AbortSignal` fires. Any pending `ask_user` Promise is rejected with `AbortError`, which the agent loop already handles (propagates immediately, no retry).

---

## File Structure

### Modified files

| File | Responsibility |
|------|---------------|
| `src/Types/DeepResearch.ts` | Add `askUserParamsSchema`, `askUserResponseSchema`, config field |
| `src/Types/Query.ts` | Add `dr_ask_user` to `SseEventType` |
| `src/Services/Query/DeepResearch/Tools.ts` | Add `ask_user` tool definition, execution, role sets |
| `src/Services/Query/DeepResearch/AgentLoop.ts` | Extend `ToolContext` with `resolveUserResponse` callback |
| `src/Services/Query/DeepResearch/Orchestrator.ts` | Wire up `UserInteraction` registry, pass to `ToolContext` |
| `src/Services/Query/DeepResearch/Prompts.ts` | Add `ask_user` usage instructions to Coordinator and ResearchAgent prompts |
| `src/Routes/Queries.ts` | Add `POST /api/queries/:id/respond` endpoint |

### New files

| File | Responsibility |
|------|---------------|
| `src/Services/Query/DeepResearch/UserInteraction.ts` | Promise-based pending question registry (register / resolve / cleanup) |

---

## Tasks

### Task 1: Zod schemas and SSE event type

**Files:**
- Modify: `src/Types/DeepResearch.ts`
- Modify: `src/Types/Query.ts`

- [ ] **Step 1: Add `askUserParamsSchema` to `DeepResearch.ts`**

```typescript
// After removePaperParamsSchema

export const askUserOptionSchema = z.object({
  label: z.string().min(1).max(80),
  description: z.string().max(200).optional(),
});
export type AskUserOption = z.infer<typeof askUserOptionSchema>;

export const askUserParamsSchema = z.object({
  question: z.string().min(1).max(500),
  header: z.string().min(1).max(50),
  options: z.array(askUserOptionSchema).min(2).max(4),
  allowFreeText: z.boolean().default(true),
});
export type AskUserParams = z.infer<typeof askUserParamsSchema>;
```

- [ ] **Step 2: Add `askUserResponseSchema` to `DeepResearch.ts`**

```typescript
export const askUserResponseSchema = z.object({
  requestId: z.string().min(1),
  answer: z.string().min(1).max(2000),
});
export type AskUserResponse = z.infer<typeof askUserResponseSchema>;
```

- [ ] **Step 3: Add `maxAskUserCalls` to `deepResearchConfigSchema`**

```typescript
export const deepResearchConfigSchema = z.object({
  // ... existing fields
  maxAskUserCalls: z.number().int().nonnegative().default(5),
  askUserTimeoutMs: z.number().int().positive().default(5 * 60 * 1000), // 5 minutes
});
```

- [ ] **Step 4: Add SSE event schema to `DeepResearch.ts`**

```typescript
export const drAskUserSchema = z.object({
  requestId: z.string(),
  agentId: z.string(),
  role: z.string(),
  header: z.string(),
  question: z.string(),
  options: z.array(askUserOptionSchema),
  allowFreeText: z.boolean(),
});
```

- [ ] **Step 5: Add `dr_ask_user` to `SseEventType` in `Query.ts`**

Add `"dr_ask_user"` to the `sseEventTypeSchema` enum array, after `"dr_progress"`.

- [ ] **Step 6: Commit**

```
feat(dr): add ask_user Zod schemas and SSE event type
```

---

### Task 2: UserInteraction registry

**Files:**
- Create: `src/Services/Query/DeepResearch/UserInteraction.ts`

This module manages the Promise-based blocking mechanism. It's a module-level `Map` keyed by `requestId`, storing the resolve/reject callbacks and a timeout handle.

- [ ] **Step 1: Create `UserInteraction.ts`**

```typescript
import { AbortError } from "@/Lib/PipelineContext";

interface PendingQuestion {
  queryId: string;
  resolve: (answer: string) => void;
  reject: (reason: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

const pending = new Map<string, PendingQuestion>();

/** How many ask_user calls have been made for a given query */
const callCounts = new Map<string, number>();

/**
 * Register a pending question and return a Promise that resolves
 * when the user responds (via POST /api/queries/:id/respond).
 *
 * The Promise rejects on:
 * - Timeout (user didn't respond within timeoutMs)
 * - Abort (SSE connection closed / user cancelled)
 */
export function waitForUserResponse(
  requestId: string,
  queryId: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending.delete(requestId);
      resolve("User did not respond within timeout. Proceed with your best judgment based on available information.");
    }, timeoutMs);

    pending.set(requestId, { queryId, resolve, reject, timeout });

    // Clean up on abort (user disconnected)
    if (signal != null) {
      const onAbort = (): void => {
        const entry = pending.get(requestId);
        if (entry != null) {
          clearTimeout(entry.timeout);
          pending.delete(requestId);
          reject(new AbortError());
        }
      };
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

/**
 * Resolve a pending question with the user's answer.
 * Called from the HTTP route handler.
 * Returns true if the question was found and resolved.
 */
export function resolveUserResponse(requestId: string, answer: string): boolean {
  const entry = pending.get(requestId);
  if (entry == null) return false;
  clearTimeout(entry.timeout);
  pending.delete(requestId);
  entry.resolve(answer);
  return true;
}

/**
 * Increment and return the ask_user call count for a query.
 * Used to enforce maxAskUserCalls guard rail.
 */
export function incrementAskCount(queryId: string): number {
  const count = (callCounts.get(queryId) ?? 0) + 1;
  callCounts.set(queryId, count);
  return count;
}

/** Get current ask_user call count for a query. */
export function getAskCount(queryId: string): number {
  return callCounts.get(queryId) ?? 0;
}

/** Clean up all state for a query (call when DR session ends). */
export function cleanupQuery(queryId: string): void {
  callCounts.delete(queryId);
  for (const [id, entry] of pending) {
    if (entry.queryId === queryId) {
      clearTimeout(entry.timeout);
      pending.delete(id);
    }
  }
}
```

- [ ] **Step 2: Commit**

```
feat(dr): add UserInteraction promise-based registry for ask_user
```

---

### Task 3: Tool definition and execution

**Files:**
- Modify: `src/Services/Query/DeepResearch/Tools.ts`
- Modify: `src/Services/Query/DeepResearch/AgentLoop.ts`

- [ ] **Step 1: Extend `ToolContext` in `AgentLoop.ts`**

Add fields for ask_user support:

```typescript
export interface ToolContext {
  libraryId: string;
  queryId: string;
  agentId: string;
  write: SseWriter;
  signal?: AbortSignal;
  allLibraryIds?: string[];
  // ask_user support
  role?: string;                // "coordinator" | "researcher" | "evaluator" | "writer"
  askUserTimeoutMs?: number;    // from drConfig
  maxAskUserCalls?: number;     // from drConfig
}
```

- [ ] **Step 2: Add `ask_user` tool definition in `Tools.ts`**

```typescript
const TOOL_ASK_USER: ToolSpec = {
  name: "ask_user",
  description:
    "Ask the user a clarifying question when you need guidance on research scope, ambiguous terms, or priorities. Present 2-4 concrete options. Use sparingly — only when the answer materially affects your research strategy. The user may take minutes to respond.",
  parameters: toParams(askUserParamsSchema),
};
```

- [ ] **Step 3: Add to role-based tool sets**

```typescript
export const COORDINATOR_TOOLS: ToolSpec[] = [
  TOOL_ASK_USER,      // ← first, so LLM sees it as available
  TOOL_RETRIEVE,
  TOOL_GET_PAPER_DETAILS,
  TOOL_GET_CORPUS_OVERVIEW,
  TOOL_SEARCH_PAPERS,
  TOOL_ADD_TO_LIBRARY,
];

export const RESEARCH_AGENT_TOOLS: ToolSpec[] = [
  TOOL_RETRIEVE,
  TOOL_GET_PAPER_DETAILS,
  TOOL_SEARCH_PAPERS,
  TOOL_FOLLOW_CITATIONS,
  TOOL_FIND_SIMILAR,
  TOOL_ASK_USER,      // ← last, lower priority in prompt
  TOOL_REPORT_STATUS,
];
```

Evaluator and Writer tool sets: unchanged (no `ask_user`).

- [ ] **Step 4: Add `ask_user` case to `executeTool` switch**

```typescript
case "ask_user": {
  const params = askUserParamsSchema.parse(args);
  const answer = await executeAskUser(params, ctx);
  return { result: answer, isTerminal: false };
}
```

- [ ] **Step 5: Implement `executeAskUser`**

```typescript
import { waitForUserResponse, incrementAskCount } from "./UserInteraction";
import { askUserParamsSchema } from "@/Types/DeepResearch";

async function executeAskUser(
  params: z.infer<typeof askUserParamsSchema>,
  ctx: ToolContext,
): Promise<string> {
  // Guard rail: enforce max calls per query
  const maxCalls = ctx.maxAskUserCalls ?? 5;
  const count = incrementAskCount(ctx.queryId);
  if (count > maxCalls) {
    return `You have reached the maximum number of user questions (${maxCalls}). Proceed with your best judgment.`;
  }

  const requestId = `ask-${ctx.queryId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const timeoutMs = ctx.askUserTimeoutMs ?? 5 * 60 * 1000;

  // Send question to frontend via SSE
  ctx.write("dr_ask_user", {
    requestId,
    agentId: ctx.agentId,
    role: ctx.role ?? "unknown",
    header: params.header,
    question: params.question,
    options: params.options,
    allowFreeText: params.allowFreeText,
  });

  // Block until user responds, timeout, or abort
  const answer = await waitForUserResponse(requestId, ctx.queryId, timeoutMs, ctx.signal);

  return `User response: ${answer}`;
}
```

- [ ] **Step 6: Commit**

```
feat(dr): add ask_user tool definition, execution, and guard rails
```

---

### Task 4: HTTP response endpoint

**Files:**
- Modify: `src/Routes/Queries.ts`

- [ ] **Step 1: Add `POST /api/queries/:id/respond` route**

```typescript
import { askUserResponseSchema } from "@/Types/DeepResearch";
import { resolveUserResponse } from "@/Services/Query/DeepResearch/UserInteraction";
import { NotFoundError } from "@/Lib/ApiError";

queriesRoute.post(
  "/:id/respond",
  describeRoute({
    tags: ["Queries"],
    summary: "Respond to a Deep Research agent question",
    responses: {
      200: { description: "Answer delivered to agent" },
      404: { description: "No pending question found" },
    },
  }),
  zValidator("json", askUserResponseSchema),
  (c) => {
    const body = c.req.valid("json");
    const resolved = resolveUserResponse(body.requestId, body.answer);
    if (!resolved) {
      throw new NotFoundError(`No pending question with requestId: ${body.requestId}`);
    }
    return c.json({ ok: true });
  },
);
```

- [ ] **Step 2: Commit**

```
feat(dr): add POST /api/queries/:id/respond endpoint for ask_user
```

---

### Task 5: Wire up in Orchestrator

**Files:**
- Modify: `src/Services/Query/DeepResearch/Orchestrator.ts`

- [ ] **Step 1: Pass `role`, `askUserTimeoutMs`, `maxAskUserCalls` into ToolContext**

In `deepResearchExecute`, where `ToolContext` objects are created for each role, add the new fields:

```typescript
// Coordinator context
const coordinatorCtx: ToolContext = {
  libraryId,
  queryId,
  agentId: "coordinator",
  write,
  signal,
  allLibraryIds,
  role: "coordinator",
  askUserTimeoutMs: drConfig.askUserTimeoutMs,
  maxAskUserCalls: drConfig.maxAskUserCalls,
};

// Research agent context (in pMap callback)
const agentCtx: ToolContext = {
  libraryId,
  queryId,
  agentId: `researcher-${i}`,
  write,
  signal,
  role: "researcher",
  askUserTimeoutMs: drConfig.askUserTimeoutMs,
  maxAskUserCalls: drConfig.maxAskUserCalls,
};
```

Evaluator and Writer contexts: do not add `role`/timeout/max fields (they don't have `ask_user`).

- [ ] **Step 2: Add cleanup call at end of `deepResearchExecute`**

```typescript
import { cleanupQuery } from "./UserInteraction";

// In the finally block (or after the main try/catch):
cleanupQuery(queryId);
```

- [ ] **Step 3: Commit**

```
feat(dr): wire ask_user context and cleanup into Orchestrator
```

---

### Task 6: Prompt updates

**Files:**
- Modify: `src/Services/Query/DeepResearch/Prompts.ts`

- [ ] **Step 1: Add `ask_user` section to Coordinator prompt**

Insert after the "## Phase 1: Warm-up" section, before "## Phase 2: Decomposition":

```typescript
## Phase 1.5: Clarification (Optional)

Before decomposing, assess whether the research question is clear enough:
- If the question has ambiguous scope (e.g., "effects of X" — on what? in what population?), call \`ask_user\` to clarify
- If the question could target multiple domains (e.g., "transformer architecture" — NLP? power grid?), call \`ask_user\` to confirm
- If the question is clear and specific, skip this phase entirely — do NOT ask unnecessary questions
- Ask at most 2-3 questions total. Compound related clarifications into a single question when possible.
- Each question must have 2-4 concrete options with a clear header.

Example:
\`\`\`json
{
  "question": "Your question mentions 'transformer models' — which domain should the research focus on?",
  "header": "Research Domain",
  "options": [
    {"label": "NLP / Language Models", "description": "BERT, GPT, attention mechanisms for text"},
    {"label": "Computer Vision", "description": "ViT, image recognition, visual transformers"},
    {"label": "Both", "description": "Cross-domain survey of transformer architectures"}
  ],
  "allowFreeText": true
}
\`\`\`
```

- [ ] **Step 2: Add `ask_user` guidance to Research Agent prompt**

Append to the existing "## Search Strategy Tips" section:

```typescript
## Asking the User

You have an \`ask_user\` tool for clarification. Use it ONLY when:
- You found contradictory information and the user's domain expertise would help disambiguate
- The sub-question has a critical ambiguity that search cannot resolve (e.g., which specific drug formulation)
- You have exhausted search strategies and need the user to suggest alternative terminology

Do NOT use \`ask_user\` for:
- Confirming search results (just report what you found)
- Asking permission to search (just search)
- Questions you can answer by reading the papers
```

- [ ] **Step 3: Commit**

```
feat(dr): add ask_user prompt guidance for Coordinator and ResearchAgent
```

---

### Task 7: 端到端验证

- [ ] **Step 1: TypeScript 编译检查**

Run: `npx tsc --noEmit`
Expected: 无错误

- [ ] **Step 2: 手动 SSE 测试**

用 curl 发起一个 deep_research 查询，观察 SSE 流中是否出现 `dr_ask_user` 事件：

```bash
curl -N -X POST http://localhost:3000/api/queries \
  -H "Content-Type: application/json" \
  -d '{"question":"transformer architecture","searchMode":"deep_research"}'
```

当看到 `event: dr_ask_user` 时，用另一个终端发送回复：

```bash
curl -X POST http://localhost:3000/api/queries/q-xxx/respond \
  -H "Content-Type: application/json" \
  -d '{"requestId":"ask-xxx","answer":"Focus on NLP language models"}'
```

验证：
- SSE 流在等待用户回复期间保持打开
- 回复后 agent 继续执行
- 超时后 agent 自动继续（设短超时测试）
- SSE 断开连接后 pending question 被清理

- [ ] **Step 3: Commit**

```
test(dr): verify ask_user end-to-end flow
```

---

## Data Flow Diagram

```
Frontend                          Server (Hono)                    Agent Loop
   │                                  │                               │
   │  POST /queries (deep_research)   │                               │
   ├─────────────────────────────────>│                               │
   │  SSE stream opens                │   deepResearchExecute()       │
   │<─────────────────────────────────│──────────────────────────────>│
   │                                  │                               │
   │  event: dr_progress              │          Coordinator runs     │
   │<─────────────────────────────────│               │               │
   │                                  │    LLM calls ask_user tool    │
   │  event: dr_ask_user              │               │               │
   │  {requestId, question, options}  │    executeAskUser() blocks    │
   │<─────────────────────────────────│    on waitForUserResponse()   │
   │                                  │               │ (Promise)     │
   │  User selects option             │               │               │
   │  POST /queries/:id/respond       │               │               │
   │  {requestId, answer}             │               │               │
   ├─────────────────────────────────>│               │               │
   │                                  │  resolveUserResponse()        │
   │                                  │  Promise resolves ───────────>│
   │  200 OK                          │               │               │
   │<─────────────────────────────────│    Tool result: "User: ..."   │
   │                                  │    Agent loop continues       │
   │  event: dr_decomposed            │               │               │
   │<─────────────────────────────────│               │               │
   │          ...                     │          ...                  │
```

## Edge Cases

| Scenario | Behavior |
|----------|----------|
| User doesn't respond within 5min | Promise resolves with timeout message, agent continues |
| User disconnects SSE | AbortSignal fires → Promise rejects with AbortError → agent loop exits |
| Agent calls `ask_user` > maxAskUserCalls | Tool returns guard rail message without blocking |
| Multiple agents call `ask_user` concurrently | Each gets its own requestId, frontend shows them in order |
| User responds to expired requestId | POST returns 404 (pending entry already cleaned up) |
| Server restarts while question pending | Promise is lost (in-memory only), SSE stream already broken |

## Future Extensions

1. **Frontend UI**: 弹窗/侧边栏显示问题和选项，用户选择后 POST 回答
2. **Conversation mode**: 允许 agent 和用户多轮对话（当前设计支持，每个 `ask_user` 调用是独立的）
3. **Evaluator ask_user**: 如果评估阶段发现关键分歧，允许 Evaluator 请求用户裁定
4. **Research plan approval**: Coordinator 分解完子问题后，展示研究计划让用户确认（类似 NVIDIA Clarifier）
