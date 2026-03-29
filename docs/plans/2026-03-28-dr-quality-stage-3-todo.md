# Stage 3: Todo 工具 + 全角色改造

> Master plan: `docs/plans/2026-03-28-dr-quality-master-plan.md`
> 状态：待实施

## 目标

实现 `manage_todo` 工具，将所有 4 个角色（Coordinator、Researcher、Evaluator、Writer）改造为 todo-driven 模式。用结构化 todo output 替代 terminal tool 自由文本解析，实现角色间类型安全的交接。

## 前置条件

- Stage 2 完成（事件持久化基础设施）

## 设计决策回顾

| 决策 | 选择 | 来源 |
|------|------|------|
| Todo 存储位置 | 独立 state channel（AgentLoop 内存字段），每步注入系统消息 | LangChain Deep Agents |
| Action 集 | 3 个：plan / check / skip | Claude Code + OpenHands 整体替换模式 |
| 自动终止 | 0 pending items = 结束循环 | 替代 terminal tool，消除幻觉 confidence |
| 卡住检测 | 同一 todo 3+ 步无 check + 重复 tool call 精确匹配 | OpenHands stuck.py |
| 预算感知 | 四挡策略 (HIGH/MEDIUM/LOW/CRITICAL) | Budget Tracker (arXiv 2511.17006) |

## Steps

### Step 3.1: TodoState 类

**文件**：新建 `src/Services/Query/DeepResearch/TodoState.ts`

**数据结构**：

```typescript
import { z } from "zod";

export const todoItemSchema = z.object({
  id: z.string(),
  description: z.string(),
  status: z.enum(["pending", "in_progress", "done", "skipped"]),
  estimatedSteps: z.number().optional(),
  output: z.record(z.unknown()).optional(),    // check 时携带的结构化数据
  skipReason: z.string().optional(),           // skip 时的原因
  stepsSpent: z.number().default(0),           // 在此项上花了几步（卡住检测用）
});

export type TodoItem = z.infer<typeof todoItemSchema>;
```

**TodoState 类**：

```typescript
export class TodoState {
  private items: TodoItem[] = [];

  /** plan: 整体替换 todo 列表 */
  plan(items: Array<{ id: string; description: string; estimatedSteps?: number }>): void;

  /** check: 勾选一项 + 携带结构化 output */
  check(itemId: string, output: Record<string, unknown>): void;

  /** skip: 标记跳过 + 原因 */
  skip(itemId: string, reason: string): void;

  /** 每步调用：递增当前 in_progress 项的 stepsSpent */
  tickStep(): void;

  /** 获取当前快照（注入系统消息用） */
  snapshot(): TodoItem[];

  /** 是否所有项都已 done/skipped */
  isComplete(): boolean;

  /** 获取 pending 项数量 */
  pendingCount(): number;

  /** 获取 done/skipped 的 output 列表（交接数据提取用） */
  completedOutputs(): Array<{ id: string; status: "done" | "skipped"; output?: Record<string, unknown>; skipReason?: string }>;

  /** 卡住检测：有没有 stepsSpent >= threshold 的项 */
  stuckItems(threshold: number): TodoItem[];

  /** skip 比例 */
  skipRatio(): number;
}
```

**预估**：~80 行

### Step 3.2: `manage_todo` Zod Schema + 工具定义

**文件**：`src/Types/DeepResearch.ts`, `src/Services/Query/DeepResearch/Tools.ts`

**参数 Schema**：

```typescript
export const manageTodoParamsSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("plan"),
    items: z.array(z.object({
      id: z.string(),
      description: z.string(),
      estimatedSteps: z.number().optional(),
    })),
  }),
  z.object({
    action: z.literal("check"),
    itemId: z.string(),
    output: z.record(z.unknown()),
  }),
  z.object({
    action: z.literal("skip"),
    itemId: z.string(),
    reason: z.string(),
  }),
]);
```

**各角色 output schema**（用于 Orchestrator 提取交接数据时的 Zod 验证）：

```typescript
// Coordinator: 子问题分解
export const coordinatorTodoOutputSchema = z.object({
  subQuestion: z.string(),
  searchQueries: z.array(z.string()),
  minimumPapers: z.number().optional(),
  coverageDimensions: z.array(z.string()).optional(),
});

// Researcher: 搜索结果
export const researcherTodoOutputSchema = z.object({
  paperIds: z.array(z.string()),
  keyFindings: z.array(z.string()),
  confidence: z.enum(["high", "medium", "low"]),
  searchQueries: z.array(z.string()),
  gaps: z.array(z.string()),
});

// Evaluator: 覆盖评估
export const evaluatorTodoOutputSchema = z.object({
  covered: z.boolean(),
  paperCount: z.number(),
  keyPaperIds: z.array(z.string()),
  missingAspects: z.array(z.string()),
  conflicts: z.array(z.object({
    claim: z.string(),
    papers: z.array(z.string()),
  })).optional(),
});

// Writer: section 完成数据
export const writerTodoOutputSchema = z.object({
  wordCount: z.number(),
  citationIds: z.array(z.string()),
  hasTables: z.boolean(),
});
```

**工具定义**（Tools.ts）：

```typescript
const TOOL_MANAGE_TODO: ToolSpec = {
  name: "manage_todo",
  description:
    "Manage your task plan. Actions: 'plan' (create/replace full list), 'check' (mark done with structured output), 'skip' (mark skipped with reason). You MUST create a plan before taking any other action. Check items as you complete them.",
  parameters: toParams(manageTodoParamsSchema),
};
```

所有角色的 tool set 都追加 `TOOL_MANAGE_TODO`。

**预估**：~60 行

### Step 3.3: `manage_todo` 执行逻辑

**文件**：`src/Services/Query/DeepResearch/Tools.ts`

在 `executeTool` 的 switch 中新增 `case "manage_todo"`：

```typescript
case "manage_todo": {
  const params = manageTodoParamsSchema.parse(args);
  if (ctx.todoState == null) throw new InternalError("TodoState not initialized");

  switch (params.action) {
    case "plan":
      ctx.todoState.plan(params.items);
      break;
    case "check":
      ctx.todoState.check(params.itemId, params.output);
      break;
    case "skip":
      ctx.todoState.skip(params.itemId, params.reason);
      break;
  }

  const snapshot = ctx.todoState.snapshot();
  // Emit todo_update 事件（含完整快照）
  ctx.emitDrEvent("todo_update", {
    agentId: ctx.agentId,
    action: params.action,
    itemId: "itemId" in params ? params.itemId : undefined,
    snapshot,
  });

  return {
    result: `Todo updated. ${ctx.todoState.pendingCount()} pending, ${snapshot.filter(i => i.status === "done").length} done, ${snapshot.filter(i => i.status === "skipped").length} skipped.`,
    isTerminal: false,
  };
}
```

**注意**：`manage_todo` 永远不是 terminal tool——终止由 AgentLoop 检测 `isComplete()` 触发。

**ToolContext 扩展**：新增 `todoState?: TodoState` 和 `emitDrEvent` 字段。

**预估**：~40 行

### Step 3.4: AgentLoop 集成 — 系统消息注入

**文件**：`src/Services/Query/DeepResearch/AgentLoop.ts`

在每步 LLM 调用前（`chatWithTools` 之前），注入当前 todo 状态为系统消息：

```typescript
// 在 for loop 内，compactMessages 之后，chatWithTools 之前
if (ctx.todoState != null) {
  // 注入 todo 快照
  const snapshot = ctx.todoState.snapshot();
  if (snapshot.length > 0) {
    const todoMsg = formatTodoStatus(snapshot);
    // 更新最后一条系统提醒（或追加新的）
    injectTodoReminder(messages, todoMsg);
  }

  // 开工未列 todo：第一步不是 manage_todo(plan) 时注入强制消息
  if (step === 0 && !ctx.todoState.isComplete() && ctx.todoState.pendingCount() === 0 && snapshot.length === 0) {
    // AgentLoop 还没看到 plan，在第一步之后检查
    // (实际在第一步 tool call 返回后检查，见 Step 3.5)
  }
}
```

**`formatTodoStatus`** 输出格式（Markdown，标准格式不依赖模型训练）：

```
## Current Todo Status
- [x] search-aav: Search AAV engineering papers (done)
- [~] search-lnp: Search LNP delivery systems (in_progress, 2 steps spent)
- [ ] search-clinical: Search clinical trial data (pending)
```

**`injectTodoReminder`**：找到 messages 中最后一个 `role: "user"` 且内容以 `SYSTEM: Todo Status` 开头的消息，就地更新；否则 push 新消息。保证前缀缓存稳定（教训 #18）。

**预估**：~30 行

### Step 3.5: AgentLoop 集成 — 自动终止 + 开工检查

**文件**：`src/Services/Query/DeepResearch/AgentLoop.ts`

**自动终止**：在每步 tool execution 完成后检查：

```typescript
// 在 tool execution 循环结束后
if (ctx.todoState != null && ctx.todoState.isComplete()) {
  stats.totalDurationMs = Date.now() - loopStart;
  logStats(ctx.agentId, stats);
  return { messages, reason: "todo_complete", stats, todoState: ctx.todoState };
}
```

`AgentLoopResult` 新增 `reason: "todo_complete"` 和可选 `todoState` 字段。

**开工检查**：第一步 tool call 返回后，如果 todoState 存在但没有 items（Agent 没调 `manage_todo(plan)`），注入强制消息：

```typescript
if (step === 0 && ctx.todoState != null && ctx.todoState.snapshot().length === 0) {
  messages.push({
    role: "user",
    content: "SYSTEM: You MUST call manage_todo with action 'plan' to create your task list BEFORE taking any other action. This is required.",
  });
}
```

**预估**：~15 行

### Step 3.6: 卡住检测（基础版）

**文件**：`src/Services/Query/DeepResearch/AgentLoop.ts`

在 todo 状态注入后，检查卡住条件：

```typescript
if (ctx.todoState != null) {
  ctx.todoState.tickStep();

  // 同一 todo 项 3+ 步无 check
  const stuck = ctx.todoState.stuckItems(3);
  if (stuck.length > 0) {
    const stuckNames = stuck.map(i => i.id).join(", ");
    messages.push({
      role: "user",
      content: `SYSTEM: You have spent 3+ steps on "${stuckNames}" without checking it off. Either break it into sub-items using manage_todo(plan), or skip it with a reason using manage_todo(skip).`,
    });
  }
}
```

**重复 tool call**：已有 `seenToolCalls` Set，保持不变。

**预估**：~25 行

### Step 3.7: 预算感知（四挡策略）

**文件**：`src/Services/Query/DeepResearch/AgentLoop.ts`

```typescript
function getBudgetTier(step: number, maxSteps: number, todoState: TodoState | undefined): "HIGH" | "MEDIUM" | "LOW" | "CRITICAL" {
  const remaining = (maxSteps - step) / maxSteps;
  if (remaining >= 0.7) return "HIGH";
  if (remaining >= 0.3) return "MEDIUM";
  if (remaining >= 0.1) return "LOW";
  return "CRITICAL";
}

// 在 loop 内注入策略
const tier = getBudgetTier(step, maxSteps, ctx.todoState);
if (tier !== "HIGH" && ctx.todoState != null) {
  const guidance: Record<string, string> = {
    MEDIUM: "Budget note: Focus on high-priority todo items. Reduce exploratory searches.",
    LOW: "Budget WARNING: Only essential actions. Skip low-priority items with reason.",
    CRITICAL: "Budget CRITICAL: Immediately summarize findings and check/skip all remaining items.",
  };
  messages.push({ role: "user", content: `SYSTEM: ${guidance[tier]}` });
}
```

**预估**：~20 行

### Step 3.8: Orchestrator 全角色改造

**文件**：`src/Services/Query/DeepResearch/Orchestrator.ts`, `ResearchAgent.ts`, `Evaluator.ts`

这是最大的改动。核心：每个角色的 `runAgentLoop` 调用时传入 `TodoState` 实例，Orchestrator 从 `todoState.completedOutputs()` 提取交接数据。

**Coordinator 改造**：

当前：Coordinator 通过最终文本输出 JSON（`decompositionResultSchema`），Orchestrator 解析。

改为：
1. Coordinator 工具集追加 `manage_todo`
2. Prompt 指示 Coordinator 为每个子问题创建一个 todo item，check 时携带 `coordinatorTodoOutputSchema` 数据
3. Orchestrator 从 `todoState.completedOutputs()` 提取 `ResearchTask[]`
4. 移除 `decompositionResultSchema` 的 JSON 文本解析（fallback 保留）

**Researcher 改造**：

当前：Researcher 调用 `report_status`（terminal tool），Orchestrator 解析参数。

改为：
1. 移除 `report_status` 从 RESEARCH_AGENT_TOOLS
2. Researcher 为每个搜索方向创建 todo items
3. 每完成一个搜索方向 → `manage_todo(check)` 携带 `researcherTodoOutputSchema`
4. 自动终止（不需要 terminal tool）
5. Orchestrator 从 `todoState.completedOutputs()` 提取 `ResearchStatus`

**Evaluator 改造**：

当前：Evaluator 调用 `report_evaluation`（terminal tool），Orchestrator 解析参数。

改为：
1. 移除 `report_evaluation` 从 EVALUATOR_TOOLS
2. Evaluator 为每个子问题的覆盖检查创建 todo items
3. 每完成一个检查 → `manage_todo(check)` 携带 `evaluatorTodoOutputSchema`
4. Orchestrator 从 `todoState.completedOutputs()` 构建 `EvaluationResult`

**Writer 改造**：

Writer 在 Stage 4 中完整改造。Stage 3 只做 plumbing：Writer tools 追加 `manage_todo`，但暂不强制使用。

**交接事件**：Orchestrator 在每次角色切换时 emit `role_handoff` 事件：

```typescript
emitDrEvent("role_handoff", {
  from: "researcher",
  to: "evaluator",
  payload: {
    completedTodos: todoState.completedOutputs().filter(t => t.status === "done"),
    skippedTodos: todoState.completedOutputs().filter(t => t.status === "skipped"),
  },
});
```

**预估**：~60 行

### Step 3.9: 角色 Prompt 适配

**文件**：`src/Services/Query/DeepResearch/Prompts.ts`

每个角色的 system prompt 追加 todo 使用说明：

```
## Task Management (REQUIRED)
You have a manage_todo tool. You MUST:
1. Start by calling manage_todo(action: "plan") to create your task list
2. As you complete each task, call manage_todo(action: "check") with structured output
3. If a task is impossible, call manage_todo(action: "skip") with a reason
4. Do NOT call any other tool before creating your plan

Your check output must follow this schema:
{outputSchemaExample}
```

每个角色有不同的 `{outputSchemaExample}`。

**预估**：~40 行

### Step 3.10: ContextCompression 适配

**文件**：`src/Lib/ContextCompression.ts`

```typescript
// 在 TOOL_COMPRESSOR 中追加
manage_todo: identity,
```

Todo 工具结果很短（一行状态摘要），不需要压缩。

**预估**：~3 行

## 验证

1. 跑一次完整 DR query
2. 检查 `dr_events` 中有 `todo_update` 和 `role_handoff` 事件
3. 检查每个角色都创建了 todo plan
4. 检查交接数据是类型安全的（Orchestrator 不再做 JSON 文本解析）
5. 检查卡住检测：人为构造一个会卡住的场景（如搜索不到结果的子问题）
6. 对比 Stage 1 baseline——报告质量不应退化

## 回滚策略

- 新增的 `TodoState.ts` 和工具定义可独立删除
- Orchestrator 的旧 terminal tool 解析逻辑保留为 fallback（渐进迁移）
- `manage_todo` 只是追加到工具列表，移除不影响现有工具
