# Stage 5: 增强 + 收尾

> Master plan: `docs/plans/2026-03-28-dr-quality-master-plan.md`
> 状态：**已完成**（2026-03-29 实施：证据审计 + ABAB 震荡检测 + 独白检测；Step 5.1 模型分角色为配置项待调优；Step 5.4 已在 Stage 3 完成）

## 目标

在 Stage 1-4 核心功能稳定后，追加增强功能：模型分角色、证据利用审计、卡住检测增强、防御性约束。

## 前置条件

- Stage 4 完成（Writer 逐段串行已稳定）

## Steps

### Step 5.1: 模型分角色

**文件**：`presets/deep_research.json`

当前 `deep_research.json` 已支持 per-role model 配置（`coordinator`/`researcher`/`evaluator`/`writer` 各自的 LlmProvider）。只需要调整默认配置：

```json
{
  "coordinator": { "model": "gemini-2.5-flash", "...": "..." },
  "researcher": { "model": "gemini-2.5-flash", "...": "..." },
  "evaluator": { "model": "gemini-2.5-flash", "...": "..." },
  "writer": { "model": "gemini-2.5-pro", "...": "..." }
}
```

- Writer 用强模型（长文生成质量关键）
- 其他角色用快模型（搜索/评估速度优先）

**预估**：~5 行

### Step 5.2: 证据利用审计

**文件**：`src/Services/Query/DeepResearch/Writer.ts`

在 Phase 5 拼接前，自动审计：

```typescript
function auditEvidenceCoverage(
  writtenSections: string[],
  allEvidence: Evidence[],
  todoOutputs: WriterTodoOutput[],
): EvidenceAudit {
  const fullText = writtenSections.join("\n");

  // 1. 哪些证据的 ctx-ID 没被引用？
  const citedIds = new Set(extractCitationIds(fullText));
  const uncited = allEvidence.filter(e => !citedIds.has(e.objectId));

  // 2. 哪些 section 引用数 < 3？
  const thinSections = todoOutputs
    .filter(t => t.citationIds.length < 3)
    .map(t => t.id);

  // 3. 总引用数 vs 总论文数
  const uniquePapers = new Set(allEvidence.map(e => e.paperId));
  const citedPapers = new Set(
    allEvidence.filter(e => citedIds.has(e.objectId)).map(e => e.paperId),
  );

  return {
    totalEvidence: allEvidence.length,
    citedEvidence: citedIds.size,
    uncitedEvidence: uncited.length,
    totalPapers: uniquePapers.size,
    citedPapers: citedPapers.size,
    coverageRatio: citedPapers.size / uniquePapers.size,
    thinSections,
    uncitedTopPapers: uncited.slice(0, 5).map(e => ({ objectId: e.objectId, title: e.paperTitle })),
  };
}
```

审计结果 emit 为 `dr_evidence_audit` 事件，前端可展示。

如果 `coverageRatio < 0.8`，记录 warning 但不阻塞输出——审计是信息性的，不是门控。

**预估**：~30 行

### Step 5.3: 卡住检测增强

**文件**：`src/Services/Query/DeepResearch/AgentLoop.ts`

在 Stage 3 的基础版之上追加：

**ABAB 震荡检测**（借鉴 OpenHands 场景 4）：

```typescript
// 检查最近 6 个 tool call 是否呈 A-B-A-B-A-B 模式
function detectABABPattern(recentCalls: string[]): boolean {
  if (recentCalls.length < 6) return false;
  const last6 = recentCalls.slice(-6);
  return last6[0] === last6[2] && last6[2] === last6[4]
      && last6[1] === last6[3] && last6[3] === last6[5]
      && last6[0] !== last6[1];
}
```

检测到时注入：`"You are oscillating between two approaches. Choose one and commit, or try a third approach."`

**独白检测**（借鉴 OpenHands 场景 3）：

如果连续 3 步 Agent 只输出文本不调用任何工具，注入：`"You must use tools to make progress. Call manage_todo or a research tool."`

**Skip 比例质疑**（借鉴 Magentic-One Judge）：

```typescript
if (ctx.todoState != null && ctx.todoState.isComplete() && ctx.todoState.skipRatio() > 0.5) {
  // 不立即终止，注入质疑让 Agent 重新考虑
  messages.push({
    role: "user",
    content: "SYSTEM: You skipped more than half of your tasks. Review your skip reasons — are there alternative search strategies you haven't tried?",
  });
  // 给 Agent 额外 3 步机会
}
```

**预估**：~30 行

### Step 5.4: batch_execute 硬拒绝多 manage_todo

**文件**：`src/Services/Query/DeepResearch/Tools.ts`

在 `executeBatchExecute` 的 FORBIDDEN set 中追加 `manage_todo`：

```typescript
const FORBIDDEN = new Set(["batch_execute", "report_status", "report_evaluation", "manage_todo"]);
```

理由：并行调用 `manage_todo` 会导致 TodoState 竞态（虽然 JS 单线程，但语义上不应并行修改计划）。

**预估**：~3 行

## 验证

1. 模型分角色后 E2E：Writer 用强模型质量是否提升
2. 证据审计：检查 `dr_evidence_audit` 事件内容，coverageRatio 是否 ≥0.8
3. 卡住检测：构造会震荡的场景（搜索两个相互矛盾的方向），检查 ABAB 检测是否触发
4. skip 质疑：构造大量 skip 的场景，检查质疑消息是否注入

## 回滚策略

各 Step 完全独立，可单独回滚。
