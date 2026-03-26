# Deep Research Tool Composition (Batch Execute + Code Sandbox) Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 减少 agent 的 tool-calling 往返次数。允许 agent 在一次调用中组合多个原子工具，通过批量执行或代码沙箱一次性返回聚合结果。

**Architecture:** 分两阶段实施——Phase A 是零基础设施的 `batch_execute` 工具（并行执行独立工具调用），Phase B 是进程内 JS 沙箱（`isolated-vm`），允许 agent 写带条件逻辑的代码组合工具。Phase A 验证效果后再决定是否推进 Phase B。

**Key design references:**
- **OpenAI Code Interpreter**: Python 沙箱作为标准工具，agent 写代码组合工具
- **StepFun Step 3.5 Flash**: `shell` 工具，agent 在沙箱中执行代码分析
- **ByteByteGo 分析**: OpenAI/Gemini/Claude DR 三个核心工具——search、browser、code interpreter
- **项目约束**: "单进程优先、最小基础设施"——不引入 Docker/microVM/外部沙箱

---

## Design Decisions

### D1: 为什么需要工具组合

当前每次 tool call 都走完整循环：

```
Agent 推理 → 选择工具 → API 调用 → 等待结果 → 推理 → 选择下一个工具 → ...
```

一个典型的研究步骤（"搜索3个查询 → 筛选 → ingest top-5 → 搜索库验证"）需要 **4 次 LLM 推理 + 4 次 API 调用**。如果 agent 能一次描述整个序列，就只需要 **1 次 LLM 推理 + 1 次批量执行**。

对于 API-based LLM，每次推理的延迟是 2-5 秒（含完整消息历史），token 成本也随历史膨胀。减少往返次数直接降低延迟和成本。

### D2: Phase A — `batch_execute`（并行批量）

最简方案：接受一组独立的工具调用，并行执行，一次返回所有结果。

```typescript
// Agent 调用
batch_execute({
  calls: [
    { tool: "search_online", args: { queries: ["GLP-1 cardiovascular"] } },
    { tool: "search_online", args: { queries: ["SGLT2 heart failure"] } },
    { tool: "get_references", args: { paperId: "p-123", direction: "references" } },
  ]
})
// 返回：3 个工具的结果数组
```

**优点：**
- 零新依赖，实现就是 `Promise.all(calls.map(executeTool))`
- Agent 已知所有工具的参数 schema
- 天然支持并行——独立查询同时执行

**局限：**
- 无条件逻辑（不能"如果搜到X就做Y"）
- 无数据传递（call B 不能引用 call A 的结果）
- 适合扇出（fan-out）场景，不适合链式（pipeline）场景

### D3: Phase B — `run_code`（进程内 JS 沙箱）

Agent 写 JavaScript 代码，在隔离的 VM 中执行。工具函数作为 API 注入沙箱。

```javascript
// Agent 写的代码
const candidates = await tools.search_online({
  queries: ["GLP-1 cardiovascular", "SGLT2 heart failure"]
});
const highCited = candidates.filter(c => c.citationCount > 50);
const titles = highCited.slice(0, 5).map(c => c.title);
const ingested = await tools.ingest_papers({ titles });
const evidence = await tools.search_library({
  query: "MACE hazard ratio",
  topK: 20
});
return { ingested: ingested.length, evidence: evidence.slice(0, 5) };
```

**优点：**
- 完整的条件逻辑、循环、数据转换
- 一次 LLM 调用可编排复杂的多步操作
- 与 OpenAI Code Interpreter 模式一致

**技术方案：`isolated-vm`（进程内 V8 isolate）**
- npm 包 `isolated-vm`：创建独立的 V8 context，与主进程共享 event loop 但内存隔离
- CPU 时间限制（防无限循环）、内存限制（防 OOM）
- 通过 `Reference` 注入异步工具函数
- **不需要 Docker、microVM 或外部进程**
- 符合"单进程优先"原则

**风险：**
- `isolated-vm` 是原生模块（N-API），Electron rebuild 需要测试
- Agent 写的 JS 可能有语法错误——需要 try/catch + 错误反馈给 LLM 重试
- 安全性依赖 V8 isolate 边界——对于只调用自己工具的场景足够

### D4: Phase 选择标准

先实施 Phase A（`batch_execute`），因为：
1. 零新依赖，实现 ~50 行代码
2. 立刻解决最常见的场景——多查询并行搜索
3. 可以量化效果（减少多少 LLM 调用、节省多少时间）

Phase B（`run_code`）的前置条件：
1. Phase A 验证 batch 模式确实被 agent 使用
2. 发现 agent 需要条件逻辑的场景频繁出现
3. `isolated-vm` 在 Node.js 和 Electron 上的兼容性验证通过

---

## Phase A: `batch_execute`

### Task 1: Schema 定义

**Files:**
- Modify: `src/Types/DeepResearch.ts`

- [ ] **Step 1: 添加 `batchExecuteParamsSchema`**

```typescript
export const batchCallSchema = z.object({
  tool: z.string().min(1),
  args: z.record(z.string(), z.unknown()),
  label: z.string().optional(), // agent 给调用起的标签，方便引用结果
});

export const batchExecuteParamsSchema = z.object({
  calls: z.array(batchCallSchema).min(1).max(10),
});
export type BatchExecuteParams = z.infer<typeof batchExecuteParamsSchema>;
```

- [ ] **Step 2: Commit**

```
feat(dr): add batch_execute schema
```

---

### Task 2: 工具定义和执行

**Files:**
- Modify: `src/Services/Query/DeepResearch/Tools.ts`

- [ ] **Step 1: 添加 `batch_execute` 工具定义**

```typescript
const TOOL_BATCH_EXECUTE: ToolSpec = {
  name: "batch_execute",
  description: `Execute multiple tool calls in parallel. All calls run concurrently and results are returned together. Use when you need results from several independent operations (e.g., searching multiple queries, getting references for multiple papers).

Each call specifies a tool name and its args. Calls MUST be independent — later calls cannot reference earlier results. For dependent operations, use sequential tool calls.

Example:
{
  "calls": [
    {"tool": "search_online", "args": {"queries": ["GLP-1 cardiovascular"]}, "label": "glp1"},
    {"tool": "search_online", "args": {"queries": ["SGLT2 heart failure"]}, "label": "sglt2"},
    {"tool": "get_paper_details", "args": {"paperId": "p-123"}, "label": "details"}
  ]
}`,
  parameters: toParams(batchExecuteParamsSchema),
};
```

- [ ] **Step 2: 添加到所有 role tool sets**

```typescript
// 在每个角色的 tool set 中加入 TOOL_BATCH_EXECUTE（Evaluator、Writer 也可用）
export const COORDINATOR_TOOLS: ToolSpec[] = [
  // ... existing tools
  TOOL_BATCH_EXECUTE,
];
// 同理其他角色
```

- [ ] **Step 3: 实现 `executeBatchExecute`**

```typescript
async function executeBatchExecute(
  params: z.infer<typeof batchExecuteParamsSchema>,
  ctx: ToolContext,
): Promise<Record<string, unknown>[]> {
  // 禁止嵌套 batch_execute 和 terminal 工具
  const forbidden = new Set(["batch_execute", "report_status", "report_evaluation", "ask_user"]);
  for (const call of params.calls) {
    if (forbidden.has(call.tool)) {
      throw new BadRequestError(`Tool "${call.tool}" cannot be used inside batch_execute`);
    }
  }

  // 并行执行所有调用
  const results = await Promise.all(
    params.calls.map(async (call, i) => {
      const toolCall: ToolCall = {
        id: `batch-${i}-${call.tool}`,
        name: call.tool,
        arguments: JSON.stringify(call.args),
      };
      try {
        const outcome = await executeTool(toolCall, ctx);
        return {
          label: call.label ?? call.tool,
          tool: call.tool,
          ok: true,
          result: JSON.parse(outcome.result),
        };
      } catch (err) {
        if (ctx.signal?.aborted) throw err; // propagate abort
        return {
          label: call.label ?? call.tool,
          tool: call.tool,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }),
  );

  return results;
}
```

注意：`executeBatchExecute` 内部调用 `executeTool`，会产生递归。但因为禁止了 `batch_execute` 嵌套，所以递归深度最多为 2。

- [ ] **Step 4: 在 `executeTool` 的 switch 中添加 batch_execute case**

```typescript
case "batch_execute": {
  const params = batchExecuteParamsSchema.parse(args);
  const results = await executeBatchExecute(params, ctx);
  return { result: JSON.stringify(results), isTerminal: false };
}
```

- [ ] **Step 5: Commit**

```
feat(dr): implement batch_execute tool for parallel tool composition
```

---

### Task 3: Prompt 引导

**Files:**
- Modify: `src/Services/Query/DeepResearch/Prompts.ts`

- [ ] **Step 1: 在 Research Agent prompt 中添加 batch_execute 使用指导**

在 "## Search Strategy Tips" 末尾添加：

```
## Batch Execution

When you need multiple independent results, use \`batch_execute\` to run them in parallel:
- Multiple search queries: batch 2-3 \`search_online\` calls
- Multiple reference lookups: batch \`get_references\` for several papers
- Parallel verification: batch \`search_library\` with different queries

Do NOT use batch_execute for dependent operations — if call B needs call A's result, use sequential calls.
```

- [ ] **Step 2: Commit**

```
feat(dr): add batch_execute prompt guidance
```

---

### Task 4: 验证

- [ ] **Step 1: `npx tsc --noEmit`**
- [ ] **Step 2: 端到端测试——观察 agent 是否使用 `batch_execute` 并行搜索多个查询**
- [ ] **Step 3: 量化效果——对比使用前后的 LLM 调用次数和总耗时**
- [ ] **Step 4: Commit**

---

## Phase B: `run_code`（进程内 JS 沙箱）— 搁置

> **状态：搁置。** 先验证 batch_execute 效果，有明确需求再启动。此处保留设计草案供参考。

### 技术选型

| 方案 | 隔离级别 | 依赖 | 适用场景 |
|------|---------|------|---------|
| `isolated-vm` | V8 isolate（进程内，内存隔离） | 1 个 npm 包 (N-API) | 只调用自己的工具函数 |
| `vm2` / `vm` | Node.js VM context | 内置/1 个包 | 简单脚本，安全性较弱 |
| Docker/E2B | microVM/容器 | 外部基础设施 | ❌ 违反项目约束 |

**推荐：`isolated-vm`**——进程内 V8 isolate，单次执行 CPU 时间限制 30 秒，内存限制 128MB。

### 工具 API 注入

```typescript
// 在 isolate 中注入的全局对象
const tools = {
  search_online: async (args) => { /* 调用真实工具 */ },
  search_library: async (args) => { /* ... */ },
  read_paper: async (args) => { /* ... */ },
  get_paper_details: async (args) => { /* ... */ },
  get_references: async (args) => { /* ... */ },
  get_similar: async (args) => { /* ... */ },
  ingest_papers: async (args) => { /* ... */ },
  get_corpus_overview: async () => { /* ... */ },
  // 注意：不注入 ask_user、report_status、report_evaluation、batch_execute
};
```

### 安全限制

- **禁止网络访问**：所有外部通信只能通过注入的 tools API
- **禁止文件系统**：沙箱内无 `fs`、`path` 等 Node.js 模块
- **CPU 限制**：30 秒超时后强制终止
- **内存限制**：128MB isolate heap
- **无 `require`/`import`**：不能加载任何模块
- **错误反馈**：语法错误/运行时异常返回给 LLM，LLM 可修正后重试

### 工具定义

```typescript
const TOOL_RUN_CODE: ToolSpec = {
  name: "run_code",
  description: `Execute JavaScript code in a sandboxed environment with access to research tools.
Available API: tools.search_online(args), tools.search_library(args), tools.read_paper(args),
tools.get_paper_details(args), tools.get_references(args), tools.get_similar(args),
tools.ingest_papers(args), tools.get_corpus_overview().
All tool functions are async. Return a value to send it back as the tool result.
Use for complex multi-step operations with conditional logic.`,
  parameters: toParams(z.object({ code: z.string().min(1).max(5000) })),
};
```

### 预估收益

| 场景 | 顺序 tool-calling | batch_execute | run_code |
|------|-------------------|---------------|----------|
| 3 查询搜索 + 筛选 + ingest | 7 次 LLM 调用 | 3 次（batch search + 审阅 + ingest） | 1 次 |
| 5 篇论文获取引用 + 筛选 + ingest top-10 | 11 次 | 4 次 | 1 次 |
| 条件链：搜索→如果无结果→换查询 | 4+ 次 | 无法做（无条件逻辑） | 1 次 |

---

## 三个功能的实施顺序

```
┌─ Phase 1: 工具粒度细分 (docs/plans/2026-03-24-tool-granularity-refinement.md)
│  ↓ 基础——其他两个功能依赖原子工具
├─ Phase 2a: ask_user (docs/plans/2026-03-24-ask-user-tool.md)
│  ↓ 独立功能，可与 2b 并行
├─ Phase 2b: batch_execute (本文档 Phase A)
│  ↓ 依赖原子工具已就位
└─ Phase 3: run_code (本文档 Phase B) ← 搁置，batch_execute 验证效果后再评估
```

Phase 1 必须先做——`batch_execute` 和 `run_code` 组合的是原子工具，如果工具本身还是粗粒度的，组合没有意义（把 3 个黑盒组合起来还是黑盒）。
