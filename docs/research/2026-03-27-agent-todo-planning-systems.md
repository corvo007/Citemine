# Agent Todo/Planning 系统调研：Coding Agent 的实现细节

**Date:** 2026-03-27
**Purpose:** 为 DR P3 Todo 工具设计提供实证参考——调研主流 coding agent 和学术论文中的 todo/plan 机制实现
**Status:** 调研完成，待实施

---

## Executive Summary

调研覆盖 **8 个产品级实现** + **6 篇学术论文**。核心发现：

1. **所有成熟 coding agent 都有 todo/plan 机制**，但强制程度从"纯 prompt 建议"到"架构级硬约束"差异很大
2. **数据结构高度趋同**：`{id, content, status}` + 3 态 enum 是事实标准
3. **最关键的架构决策是 todo 状态的存储位置**——消息历史 vs 独立 state channel vs 磁盘文件
4. **卡住检测和预算感知**是区分"能用"和"好用"的关键差异点
5. **结构化交接**（todo 携带 output schema）是我们的 P3 设计独有的优势，超越了所有调研对象

---

## 1. 产品级实现

### 1.1 Claude Code（Anthropic）

**双机制架构**：TodoWrite 工具（运行时任务追踪）+ Plan Mode（前期设计）。

#### TodoWrite 工具

**数据结构**：

```typescript
{
  todos: [{
    id: string,              // minLength: 3
    content: string,         // 祈使句："Run tests"
    status: "pending" | "in_progress" | "completed",
    priority: "high" | "medium" | "low",
    // 另有 activeForm 字段（现在进行时："Running tests"）用于 UI 显示
  }]
}
```

**系统 Prompt 原文（关键措辞）**：

> "Use these tools **VERY frequently** to ensure that you are tracking your tasks and giving the user visibility into your progress. ... If you do not use this tool when planning, you may forget to do important tasks - **and that is unacceptable**."
>
> "Doing tasks" 章节第一步：**"Use the TodoWrite tool to plan the task if required"**

**7 个精确触发场景**：
1. 3+ 步的复杂任务
2. 需要仔细规划的非平凡任务
3. 用户显式要求 todo
4. 用户给了多个任务（编号/逗号分隔）
5. 收到新指令后
6. 开始干活时
7. 完成任务后

**4 个不该用的场景**：单一直接任务、琐碎任务、< 3 步、纯对话/信息类请求。

**关键设计决策**：

| 决策 | 细节 |
|------|------|
| 整体替换 | 每次 `TodoWrite` 完全覆盖整个列表，不是增量 patch |
| 单焦点 | 严格只允许 1 个 `in_progress` |
| 注入机制 | todo 状态通过 `<system-reminder>` 标签注入到 tool result 之后 |
| 存储位置 | JSON 文件存在 `~/.claude/todos/`，独立于对话历史 |
| 完成约束 | 测试失败/实现不完整/存在未解决错误/缺少依赖 → 不能标记 completed |
| 阻塞处理 | 遇到阻塞时保持 `in_progress` 并**创建新的 blocker task** |

**强制程度**：**软约束**（prompt 级别，非代码门控），但措辞极强（"unacceptable"）。

#### Plan Mode（4 种变体）

| 变体 | Token 数 | 用途 |
|------|---------|------|
| 5-phase (enhanced) | 1297 | 并行探索 + 多 agent 规划 |
| Iterative | 923 | 主 agent 用户访谈工作流 |
| Subagent | 307 | 子 agent 简化版 |
| Ultraplan | 342 | 详细实施计划 + 多 agent 探索 + 批评 |

5-phase Plan Mode 流程：
1. **Initial Understanding** → 并行启动 `Explore` 子代理搜索代码库
2. **Design** → 启动 `Plan` 子代理提出实现方案
3. **Review** → 读关键文件确保与用户意图对齐
4. **Write Plan** → 写计划文件到磁盘（**唯一允许的文件编辑**，硬约束："you MUST NOT make any edits"）
5. **Exit Plan Mode** → 完成

#### Context 压缩存活

双重保障：
1. Todo 存在独立 JSON 文件（`~/.claude/todos/`），不在消息历史中
2. 上下文压缩有专门的 prompt（278 tokens），明确要求保留 "Current State / What has been completed" 和 "Next Steps"

**来源**：[Piebald-AI/claude-code-system-prompts](https://github.com/Piebald-AI/claude-code-system-prompts)、[Claude Code system prompt gist](https://gist.github.com/wong2/e0f34aac66caf890a332f7b6f9e2ba8f)、[Pierce Freeman analysis](https://pierce.dev/notes/under-the-hood-of-claude-code)、[GitHub Issue #6968](https://github.com/anthropics/claude-code/issues/6968)

---

### 1.2 OpenHands / OpenDevin（开源，最完整的参考实现）

**工具 schema**：

```python
task_tracker(
  command: "view" | "plan",    # view 读取当前列表，plan 整体替换
  task_list: [{
    id: string,
    title: string,
    status: "todo" | "in_progress" | "done",
    notes: string              # 可选上下文
  }]
)
```

**关键设计**：
- `view` 读取、`plan` 整体替换（与 Claude Code 相同）
- 系统 prompt 要求 "Always `view` the current list before making changes"
- 只允许 ONE task 为 `in_progress`

**强制程度**：**软约束但措辞极强**——"This tool is ESSENTIAL for systematic planning... Failing to use this tool for planning may result in overlooked requirements - which is unacceptable."

**Context 压缩存活（关键创新）**：

OpenHands 的 `LLMSummarizingCondenser` 在压缩 prompt 中有硬性指令：

```
If the events being summarized contain ANY task-tracking, you MUST include
a TASK_TRACKING section to maintain continuity.
When referencing tasks make sure to preserve exact task IDs and statuses.
```

压缩摘要模板包含专门区域：
- `TASK_TRACKING: {Active tasks, their IDs and statuses - PRESERVE TASK IDs}`
- `COMPLETED`
- `PENDING`

系统 prompt 还有 `<TASK_TRACKING_PERSISTENCE>` 区域：
```
* IMPORTANT: If you were using the task_tracker tool before a condensation event,
  continue using it after condensation
* Check condensation summaries for TASK_TRACKING sections to maintain continuity
```

**循环检测**：有 `LoopDetectionObservation` 检测重复操作，但这是 action 级别的，不是 plan 级别的卡住检测。

**来源**：[OpenHands PR #10166](https://github.com/All-Hands-AI/OpenHands/pull/10166)、[Issue #9970](https://github.com/OpenHands/OpenHands/issues/9970)、源码 `openhands/agenthub/codeact_agent/tools/task_tracker.py`

---

### 1.3 LangChain Deep Agents（最干净的架构方案）

**核心创新——Todo 存在独立 state channel，不在消息历史中**：

```python
class Todo(TypedDict):
    content: str
    status: Literal["pending", "in_progress", "completed"]

class PlanningState(AgentState[ResponseT]):
    todos: Annotated[NotRequired[list[Todo]], OmitFromInput]
```

`write_todos` 工具返回 LangGraph `Command`，同时更新 `todos` state channel 和追加 `ToolMessage` 确认：

```python
@tool(description=WRITE_TODOS_TOOL_DESCRIPTION)
def write_todos(todos: list[Todo], tool_call_id: ...) -> Command[Any]:
    return Command(
        update={
            "todos": todos,
            "messages": [ToolMessage(f"Updated todo list to {todos}", tool_call_id=tool_call_id)],
        }
    )
```

**Context 压缩存活——架构级解决方案**：

`SummarizationMiddleware` 压缩 `messages` channel 时，`todos` channel **完全不受影响**——因为它们是独立的 state channel。这是所有方案中最干净的：不靠 prompt 指令保留 todo，而是架构上保证 todo 不会被压缩。

**硬约束**：
- 并行调用 `write_todos` 会被代码层面拒绝（`after_model` hook 检测到多个 `write_todos` tool call → 返回 error ToolMessage）
- Middleware 排序：TodoListMiddleware 位于第 1 位（在 MemoryMiddleware、SkillsMiddleware、SummarizationMiddleware 之前），确保 todo 对所有下游 middleware 可见

**来源**：[langchain/agents/middleware/todo.py](https://github.com/langchain-ai/langchain/blob/master/libs/langchain_v1/langchain/agents/middleware/todo.py)、[Deep Agents repo](https://github.com/langchain-ai/deepagents)

---

### 1.4 Cursor（多 Agent 协作）

**双层架构**：Plan Mode（用户引导）+ Planner-Worker 内部架构。

**Planner-Worker 多 Agent 系统**（来自 [Scaling Agents blog](https://cursor.com/blog/scaling-agents)）：
- **Planner**：持续探索代码库，生成任务。可递归 spawn 子 Planner
- **Worker**：领取任务执行，无 Worker 间协调。最多 8 个并行，各自在独立 Git worktree
- **Judge Agent**：每轮结束判断继续还是停止

**失败经验（重要参考）**：
1. **Lock-based 协调失败**——Agent 持锁太久，实际并行度坍缩到 2-3
2. **乐观并发失败**——Agent 变得风险厌恶，只做安全的小改动，回避难题

**Plan 数据结构**：未公开。Blog 提到 "A surprising amount of the system's behavior comes down to how we prompt the agents"——暗示计划可能是 prompt-based 而非结构化数据。

**来源**：[Cursor Scaling Agents blog](https://cursor.com/blog/scaling-agents)、[Plan Mode docs](https://cursor.com/docs/agent/plan-mode)

---

### 1.5 Windsurf / Cascade（双 Agent + 磁盘文件）

**架构**：
- **Planning Agent**（大模型）后台运行，生成 `plan.md` 文件
- **Execution Agent**（用户选的模型）根据 plan 条件执行

**plan.md 文件**：
- 存在 `~/.windsurf/plans/` 目录
- 内容：项目目标、计划任务、进度状态
- **双向编辑**：人和 AI 都可修改
- AI 发现新信息时更新 plan 并通知用户
- 通过 `@mentions` 在对话中引用

**Context 存活**：磁盘文件天然跨会话持久。Cascade 在对话中另有 inline "Todo lists" 追踪进度，独立于 plan.md。

**来源**：[Windsurf Wave 10 Planning Mode blog](https://windsurf.com/blog/windsurf-wave-10-planning-mode)、[Cascade docs](https://docs.windsurf.com/windsurf/cascade/cascade)

---

### 1.6 Magentic-One（微软，最重的方案）

**双账本架构**：

| 账本 | 循环 | 内容 |
|------|------|------|
| Task Ledger | 外循环 | 已验证事实、待查事实、待推导事实、educated guesses、整体计划 |
| Progress Ledger | 内循环 | 当前进度评估、任务分配给下一个 Agent |

**卡住检测——5 问自检**（每个内循环迭代）：
1. "请求是否已完全满足？"
2. "团队是否在循环重复？"
3. "是否在取得前进进展？"
4. "下一个应该谁说话？"
5. "应该给这个成员什么指令？"

**配置参数**：
```python
MagenticBuilder(
    participants=[...],
    max_round_count=10,    # 最大内循环迭代
    max_stall_count=3,     # 卡住 N 次触发重新规划
    max_reset_count=2,     # 最多完全重置计划 N 次
)
```

stall counter 在检测到循环或无进展时递增。超过阈值 → 外循环触发：反思哪里出错 → 更新 Task Ledger → 重新规划。

**来源**：[arXiv 2411.04468](https://arxiv.org/html/2411.04468v1)、[Microsoft Agent Framework](https://learn.microsoft.com/en-us/agent-framework/user-guide/workflows/orchestrations/magentic)

---

### 1.7 SWE-Agent（Princeton）

**无显式规划机制**。依赖 LLM 内在的 chain-of-thought 推理。

默认配置在 instance template 中给出步骤指令：
```
1. Find and read code relevant to the description
2. Create a script to reproduce the error
3. Edit the sourcecode to resolve the issue
4. Rerun your reproduce script and confirm the fix
5. Think about edge cases
```

**Context 管理**：`LastNObservations` history processor 省略旧观察（替换为 "Old environment output: (n lines omitted)"）。

**质量门控**：有 `ReviewSubmission` 和 `ScoreRetryLoop`/`ChooserRetryLoop` 评估提交前的修复，但不是规划机制。

**来源**：[SWE-agent repo](https://github.com/SWE-agent/SWE-agent)、[NeurIPS 2024 paper](https://proceedings.neurips.cc/paper_files/paper/2024/file/5a7c947568c1b1328ccc5230172e1e7c-Paper-Conference.pdf)

---

### 1.8 Aider（Architect Mode）

**无持久规划或任务追踪**。使用双模型分离实现 plan-then-execute：

1. **Architect**（主模型，如 o1-preview）：产出自然语言解决方案描述
2. **Editor**（辅助模型，如 DeepSeek）：将 prose 转为结构化文件编辑

计划是**非结构化自然语言**——Architect 输出直接传给 Editor。无中间结构化表示，无任务列表，无持久状态。

**来源**：[Aider architect blog](https://aider.chat/2024/09/26/architect.html)、[Chat modes docs](https://aider.chat/docs/usage/modes.html)

---

### 1.9 Devin（Cognition，闭源）

**架构**：Compound AI 系统——Planner、Coder、Critic、Browser 专用模型。

- Planner 在几秒内生成 "preliminary plan"，用户可修改后再执行
- Devin v3.0 支持动态重规划
- 闭源，具体数据结构、卡住检测、context 管理细节未公开

**已知局限**（来自 [Cognition 2025 Performance Review](https://cognition.ai/blog/devin-annual-performance-review-2025)）：
- "Devin does best with clear requirements"——模糊需求降低性能
- "Devin handles clear upfront scoping well, but not mid-task requirement changes"——开始后改需求表现变差

---

## 2. 学术论文

### 2.1 Plan-and-Execute vs ReAct

| 维度 | ReAct | Plan-and-Execute |
|------|-------|-----------------|
| 规划 | 无（逐步反应） | 完整前置计划 |
| LLM 调用 | 每步一次（大模型） | 规划一次（大模型）+ 每步执行（小模型） |
| 适应性 | 高（每步反应） | 较低（除非实现重规划） |
| 长 horizon | 退化（context 增长） | 更好（计划提供全局视野） |
| Token 成本 | 高 | 低（ReWOO 报告 5x 节省） |

**关键论文**：

**Plan-and-Act (arXiv 2503.09572, ICML 2025)**：fine-tune 独立的 LLaMA-3.3-70B Planner 和 Executor。Planner 生成高层推理步骤，Executor 转为具体环境操作。WebArena-Lite 上显著优于 ReAct。

**ReWOO (arXiv 2305.18323)**：结构化计划格式 + 变量替换：
```
Plan: Search for X
#E1 = Search["X"]
Plan: Look up detail from #E1
#E2 = Lookup[#E1, "detail"]
```
计划在任何工具执行前完整写出。HotpotQA 上 5x token 效率提升（LLM 只调 2 次：计划 + 综合）。

**Pre-Act (arXiv 2505.09970)**：goal completion 0.64 vs ReAct 的 0.32（GPT），确认 planning 比 reacting 效果好一倍。

### 2.2 TodoEvolve (arXiv 2602.07839)——规划系统形式化

把规划系统形式化为 **P = (G, I_init, F_adapt, N_nav)**：

| 维度 | 选项 |
|------|------|
| **G（拓扑）** | 线性列表、DAG、树、层级 |
| **I_init（初始化）** | 静态配置、规划器分解、依赖解析 |
| **F_adapt（适应）** | 管理者干预、环境反馈、批评循环、动态扩展 |
| **N_nav（导航）** | 动态分派、并发执行、图遍历 |

GAIA Level 3 上最佳动态规划拓扑 + DeepSeek V3.2 达 53.85%，证明**规划架构和模型能力同等重要**。

### 2.3 预算感知（Budget-Aware Planning）

#### BAVT (arXiv 2603.12634)——Budget-Aware Value Tree Search

将推理建模为动态搜索树，节点选择公式：

```
w(n_i) = V(n_i)^(1/r_t)    其中 r_t = 剩余预算比率
```

- 预算充足（`r_t ~ 1`）：选择接近 raw value 比例（探索）
- 预算枯竭（`r_t → 0`）：指数增大，集中于最高价值节点（利用）
- 残差价值估计：`V(n') = Phi(V(n) + Delta_t)` 预测最近行动的边际效用
- **结果**：BrowseComp 24.6% vs ReAct 12.6%，且搜索调用**减少 40.4%**

#### Budget Tracker (arXiv 2511.17006)

每步注入预算状态块：
```
Tool1 Budget Used: ##, Tool1 Budget Remaining: ##
Tool2 Budget Used: ##, Tool2 Budget Remaining: ##
```

四挡策略：

| 挡位 | 剩余预算 | 策略 |
|------|---------|------|
| HIGH | ≥70% | 3-5 diverse queries, 2-3 URLs |
| MEDIUM | 30-70% | 2-3 refined queries, 1-2 URLs |
| LOW | 10-30% | 1 focused query, ≤1 URL |
| CRITICAL | <10% | minimal-cost actions only |

**结果**：budget=10 时达 15%+，标准 ReAct 在 budget=100 才达 12.6%——**10x 预算效率提升**。

### 2.4 卡住检测（Stuck/Loop Detection）

#### LoopGuard 模式（agentpatterns.tech）

```python
class LoopGuard:
    max_steps: 12          # 总步数硬限
    max_repeat: 3          # 完全相同 tool+args 重复限
    max_flat_steps: 4      # 连续无新信号的步数
```

**4 种循环类型**：

| 类型 | 定义 | 检测方式 |
|------|------|---------|
| 硬循环 | 完全相同的 tool + args 重复 | 精确匹配 tool call 签名 |
| 软循环 | 相同 action，微调参数 | tool name 相同 + args 相似度高 |
| 重试风暴 | 失败触发多层重试 | 错误计数 + 重试层级追踪 |
| 语义循环 | 反复改写计划/总结但无新信息 | 连续 N 步无新 fact 产出 |

#### InferAct (EMNLP 2025, arXiv 2407.11843)

用 Theory-of-Mind 信念推理检测 misaligned actions：
- Task Inference Unit 观察 action 序列推断 Agent 理解的任务 T'
- Task Verification Unit 检查 T' 是否蕴含用户实际任务 T*
- 仅对关键 action 选择性触发（如 "Buy Now"）
- Macro-F1 提升最高 20%

### 2.5 退出审计（Exit Auditing）

#### Plan Verification (arXiv 2509.02761)

Judge LLM 批评 action 序列，识别冗余、矛盾、缺失的 action。迭代精化（最多 5 轮）：
- 62% 在第 1 轮收敛
- 96.5% 在第 3 轮收敛
- 静态 recall 68-80%，迭代 recall 85-90%

### 2.6 结构化交接（Structured Handoff）

#### OpenAI Agents SDK Handoffs

Handoff 表示为 tool call（`transfer_to_<agent_name>`）。关键数据结构：

```python
class HandoffInputData:
    input_history: list      # Runner.run() 前的对话
    pre_handoff_items: list  # handoff 前的 items
    new_items: list          # 当前 turn 的 items（含 handoff call）
    input_items: list        # 可选覆盖
    run_context: RunContextWrapper

# 结构化类型数据（Pydantic input_type）
class EscalationData(BaseModel):
    reason: str

handoff_obj = handoff(agent=agent, input_type=EscalationData, on_handoff=on_handoff)
```

`handoff()` 转移对话控制；`agent.as_tool(parameters=...)` 用于结构化输入但不转移对话（组合模式）。

**Input filter** 控制接收 Agent 看到的上下文：`handoff_filters.remove_all_tools` 是内置 filter。

---

## 3. 横向对比

### 3.1 "Plan before act" 强制程度

| Agent | 强制类型 | 机制 |
|-------|---------|------|
| Claude Code Plan Mode | **硬约束** | 系统 prompt "you MUST NOT make any edits" |
| Claude Code TodoWrite | **软约束** | Prompt "use VERY frequently"，"unacceptable" |
| OpenHands TaskTracker | **软约束** | Prompt "ESSENTIAL... unacceptable" |
| LangChain write_todos | **软+硬** | 用法是 soft prompt，但并行调用被代码硬拒绝 |
| Cursor Plan Mode | **软约束** | Plans guide but divergence possible |
| Windsurf Planning Mode | **硬约束** | 独立 Planning Agent + plan.md 文件 |
| SWE-Agent | **无** | 无显式规划机制 |
| Aider | **架构约束** | 双模型 split 强制 plan-then-edit |
| Devin | **硬约束** | Planner 模型先于 Executor 运行 |

### 3.2 Context 压缩存活策略

| Agent | 策略 | 可靠性 |
|-------|------|--------|
| **LangChain** | 独立 state channel（todos 不在 messages 中） | **最高**——架构保证 |
| **Claude Code** | 独立文件 `~/.claude/todos/` + 压缩 prompt 保留 | 高——文件 + prompt 双保险 |
| **OpenHands** | 压缩 prompt 硬性指令 `MUST include TASK_TRACKING` | 中等——依赖 LLM 遵守 |
| **Windsurf** | 磁盘文件 `~/.windsurf/plans/` | 高——文件天然持久 |
| **Cursor** | Git worktree 隔离 | 高——但适用于多 Agent 场景 |

### 3.3 数据结构对比

所有实现趋同于 `{id, content/title, status}` + 3 态 enum。差异：

| Agent | 额外字段 | 特殊设计 |
|-------|---------|---------|
| Claude Code | `priority` (high/medium/low), `activeForm` | 双描述形式（祈使 + 进行时） |
| OpenHands | `notes`（可选上下文） | `view`/`plan` 双命令 |
| LangChain | 最简：仅 `content` + `status` | Middleware 架构 |
| Magentic-One | 双账本（Task Ledger + Progress Ledger） | 5 问自检 |

---

## 4. 对 DR P3 设计的启发

### 4.1 我们的设计已经做对的地方

1. **结构化交接 output schema**——超越了所有调研对象。Claude Code / OpenHands 的 todo 只有 status，我们的每个 check 携带 `{ paperIds, keyFindings, gaps, confidence }`，接近 OpenAI Agents SDK 的 `HandoffInputData` 理念
2. **AgentLoop 层面硬约束**（开工必列 todo）——Magentic-One 级别的强度，但在 coding agent 中罕见
3. **Todo 退出替代 terminal tool**——消除"忘记调终止工具"和"幻觉 confidence"两个故障模式，这在调研对象中没有看到等效设计

### 4.2 值得借鉴的关键细节

#### A. Todo 状态存储位置

**当前设计**：todo 调用记录在消息历史中，标记 identity 不压缩。

**三种方案对比**：

| 方案 | 代表 | 优势 | 劣势 |
|------|------|------|------|
| A. 消息历史 + identity | 当前设计 | 实现简单 | context 膨胀（todo 历史累积） |
| B. 独立 state channel | LangChain | context 干净，架构保证不被压缩 | 需改 AgentLoop 架构 |
| C. 磁盘文件 | Windsurf / Claude Code | 跨会话存活 | DR 是单次运行不需要 |

**建议**：采用**方案 B**——在 `AgentLoop` 中维护独立的 `todoState` 字段，每步注入最新 todo 快照到系统消息。理由：
- DR agent 的对话可能很长（20+ 步），todo 调用历史在消息中累积会占 context
- 系统消息注入的快照始终是最新的，不需要 LLM 从历史中"回忆" todo 状态
- 压缩消息时无需特殊处理

#### B. 简化 manage_todo 的 action 集

**当前设计**：`create | check | skip | add | remove | list` 共 6 个 action。

**调研发现**：Claude Code 和 OpenHands 都是**整体替换**模式（一个 action 传完整列表），LangChain 更极端（只有一个 `write_todos` 工具）。

**建议**：简化为 3 个 action：
- `plan`：整体替换（对应 create + add + remove）
- `check`：勾选单项 + 携带 output
- `skip`：标记跳过 + 原因

理由：减少 schema 复杂度 → LLM 更容易正确使用。`list` 不需要（每步系统消息注入状态）。`create` 和 `add`/`remove` 的区别对 LLM 来说是不必要的认知负担。

#### C. 卡住检测增强

**当前设计**：3+ 步没勾选 → 注入提示。

**借鉴 LoopGuard 的 4 种循环检测**：

| 检测 | 实现方式 | 对 DR 的价值 |
|------|---------|-------------|
| 硬循环 | 精确匹配 tool call（相同工具 + 相同参数） | 检测 Agent 反复搜索完全相同的关键词 |
| 软循环 | 相同工具 + 参数相似度高 | 检测 Agent 微调关键词但本质重复搜索 |
| 语义循环 | 连续 N 步无新 paperIds 产出 | 检测 Agent 反复 read_paper 但没有新发现 |
| 预算循环 | usedSteps/maxSteps > 阈值但 doneTodos 低 | 已有，可增强为四挡 |

#### D. 预算感知四挡策略

**当前设计**：二元阈值（0.7 步数 + 0.5 完成度）。

**借鉴 Budget Tracker 的四挡**：

| 挡位 | 条件 | 注入策略 |
|------|------|---------|
| HIGH | ≥70% 步数剩余 | 正常节奏，鼓励深入搜索 |
| MEDIUM | 30-70% | 聚焦高优先级 todo，减少探索性搜索 |
| LOW | 10-30% | 只做必要操作，建议 skip 低优先级项 |
| CRITICAL | <10% | 立即总结已有成果，不再搜索 |

#### E. Skip 质疑机制

**当前设计**：0 pending = 自动终止。

**风险**：Agent 草率 skip 所有项即可提前退出。

**借鉴 Magentic-One 的 Judge + Cursor 的 Judge Agent**：
- skip 比例 > 50% 时注入质疑消息
- 或：全部 check/skip 后加一个轻量审查步——检查 skip 原因是否合理，是否有遗漏的搜索策略

#### F. 并行 manage_todo 硬拒绝

**借鉴 LangChain**：`batch_execute` 场景下，Agent 可能在一批 tool call 里包含多个 `manage_todo`。应在代码层面硬拒绝（返回 error），只处理第一个。

---

## 5. 总结：P3 设计修订建议

| 原始设计 | 修订建议 | 来源 |
|---------|---------|------|
| Todo 标记 identity 不压缩 | 独立 state channel + 系统消息注入 | LangChain |
| 6 个 action | 3 个（plan/check/skip） | Claude Code / OpenHands 整体替换模式 |
| 3+ 步无勾选检测 | 4 种循环类型检测 | LoopGuard |
| 二元预算阈值 | 四挡策略（HIGH/MEDIUM/LOW/CRITICAL） | Budget Tracker |
| 0 pending = 自动终止 | + skip 比例质疑机制 | Magentic-One Judge |
| 无并行限制 | batch_execute 中硬拒绝多 manage_todo | LangChain |
| 不能 completed 的规则 | 借鉴 Claude Code：搜索结果 < 目标 → 不能 check | Claude Code 完成约束 |

---

## 参考来源

### 产品文档与开源代码
- [Piebald-AI/claude-code-system-prompts](https://github.com/Piebald-AI/claude-code-system-prompts)
- [Claude Code system prompt gist (wong2)](https://gist.github.com/wong2/e0f34aac66caf890a332f7b6f9e2ba8f)
- [Pierce Freeman: Under the hood of Claude Code](https://pierce.dev/notes/under-the-hood-of-claude-code)
- [OpenHands TaskTracker PR #10166](https://github.com/All-Hands-AI/OpenHands/pull/10166)
- [LangChain Deep Agents](https://github.com/langchain-ai/deepagents)
- [Cursor: Scaling Agents](https://cursor.com/blog/scaling-agents)
- [Windsurf Wave 10 Planning Mode](https://windsurf.com/blog/windsurf-wave-10-planning-mode)
- [OpenAI Agents SDK Handoffs](https://openai.github.io/openai-agents-python/handoffs/)
- [Cognition: Devin 2025 Performance Review](https://cognition.ai/blog/devin-annual-performance-review-2025)
- [SWE-Agent (NeurIPS 2024)](https://github.com/SWE-agent/SWE-agent)
- [Aider Architect Mode](https://aider.chat/2024/09/26/architect.html)
- [Microsoft Agent Framework: Magentic](https://learn.microsoft.com/en-us/agent-framework/user-guide/workflows/orchestrations/magentic)

### 学术论文
- [Plan-and-Act (arXiv 2503.09572, ICML 2025)](https://arxiv.org/html/2503.09572v3)
- [ReWOO (arXiv 2305.18323)](https://arxiv.org/abs/2305.18323)
- [Pre-Act (arXiv 2505.09970)](https://arxiv.org/abs/2505.09970)
- [TodoEvolve (arXiv 2602.07839)](https://arxiv.org/html/2602.07839v1)
- [BAVT: Budget-Aware Value Tree Search (arXiv 2603.12634)](https://arxiv.org/html/2603.12634)
- [Budget-Aware Tool-Use (arXiv 2511.17006)](https://arxiv.org/html/2511.17006v1)
- [InferAct (arXiv 2407.11843, EMNLP 2025)](https://arxiv.org/html/2407.11843v3)
- [Plan Verification (arXiv 2509.02761)](https://arxiv.org/html/2509.02761v2)
- [Magentic-One (arXiv 2411.04468)](https://arxiv.org/html/2411.04468v1)

---

## 补充调研（2026-03-28）

以下来自三个新源：Anthropic 官方 harness 设计博文、知乎高赞回答（安小强/杞鋂）、OpenHands 源码精读。

### 6. Anthropic 官方：Harness Design for Long-Running Apps

**来源**：https://www.anthropic.com/engineering/harness-design-long-running-apps

#### 6.1 三 Agent 架构

Anthropic 在其内部自动应用开发系统中使用三 Agent 分工：

| Agent | 职责 |
|-------|------|
| **Planner** | 将 1-4 句用户 prompt 扩展为完整产品规格 + 技术设计方向 |
| **Generator** | 迭代实现功能（React + Vite + FastAPI + SQLite） |
| **Evaluator** | 用 Playwright MCP 实际测试完成的工作，给出详细评分 |

核心洞察：**"Separating the agent doing the work from the agent judging it"**——消除 self-evaluation bias（Agent 倾向于赞美自己的平庸输出）。

#### 6.2 Sprint Contract 模式

Generator 和 Evaluator 在实现前协商一份 "sprint contract"，定义：
- 具体交付物
- 可测试的成功标准
- 接受的硬阈值

例：Sprint 3 包含 "27 criteria covering the level editor"，每条都是 granular、actionable 的规格。

**对 DR 的启发**：Researcher 的 todo item 应该包含可验证的成功标准（如 "找到 ≥5 篇关于 X 的论文 + 提取关键发现"），而不只是 "搜索 X"。

#### 6.3 Context Reset > Context Compaction

**关键发现**：Claude Sonnet 4.5 出现 "context anxiety"——随着 context 逼近感知极限，模型会**过早宣布任务完成**。

Anthropic 的实验表明：**Context reset（清空窗口 + 结构化交接）优于 compaction（就地摘要）**。Reset 让模型在"干净"的 context 中重新开始，避免 attention 退化。

Opus 4.6 减轻了这个问题，但 reset 模式仍然有效。

**对 DR 的启发**：这验证了我们用独立 state channel 存 todo（而非保留在消息历史中）的决策——Agent 的 context 应该尽量干净，状态通过外部注入而非 context 内累积。

#### 6.4 Evaluator 校准

Evaluator 需要大量调优才能给出有用的评判：
- **Few-shot examples**：带详细评分拆解的示例
- **交互式测试**：用 Playwright MCP 实际操作应用（不是看截图）
- **4 维评分标准**：Design quality、Originality、Craft（排版/间距/色彩）、Functionality

**对 DR 的启发**：如果未来加 Evaluator 审查 todo skip 比例，同样需要 few-shot 校准。

#### 6.5 迭代简化原则

> "找到最简单的解决方案"

Anthropic 反复移除组件来测试哪些是 load-bearing 的：
- Opus 4.6 能力足够后，移除了 sprint 分解结构
- 简单任务把 Evaluator 从 per-sprint 降级为 end-of-build
- 每次移除后对比性能，只保留真正必要的组件

**对 DR 的启发**：P3 设计不要一次性加入所有机制（4 种循环检测 + 4 挡预算 + skip 质疑 + ...）。先实现最简版本（todo 基础 + 1 种卡住检测），用 E2E 测试验证，再逐步加入。

---

### 7. OpenHands 源码精读

#### 7.1 StuckDetector 完整实现（`controller/stuck.py`，489 行）

**前置条件**：
- 非 headless 模式下，只分析**最后一条用户消息之后**的历史
- 过滤掉 `NullAction`、`NullObservation`、用户 `MessageAction`
- 至少 3 个有效事件才开始检测

**5 种检测场景（精确阈值）**：

| 场景 | 条件 | 阈值 | loop_type |
|------|------|------|-----------|
| **1. 重复 Action-Observation** | 最近 4 个 action 相同 AND 4 个 observation 相同 | 4 次 | `repeating_action_observation` |
| **2. 重复 Action-Error** | 最近 3 个 action 相同 AND 3 个 observation 都是 Error（含 SyntaxError 特判） | 3 次 | `repeating_action_error` |
| **3. 独白循环** | 最近 3 个 Agent MessageAction 内容相同，之间无 Observation | 3 次 | `monologue` |
| **4. 交替 ABAB 模式** | 6 个事件，action[0]==action[2]==action[4] 且 action[1]==action[3]==action[5] | 3 轮 | `repeating_action_observation_pattern` |
| **5. Context 窗口死循环** | 10+ 个 condensation 事件，且有连续两个 condensation 之间无其他事件 | 10 次 | `context_window_error` |

**相等性比较（`_eq_no_pid`）**：
- `IPythonRunCellAction`：如果都包含 `edit_file_by_replace(`，只比较前 3 行（忽略 thought）
- `CmdOutputObservation`：只比较 `command` 和 `exit_code`（忽略 PID）
- 其他：默认 Python `==`

**SyntaxError 特判**（场景 2 子分支）：
- `unterminated string literal`——检查 3 次 observation 中错误行一致
- `invalid syntax. Perhaps you forgot a comma?`
- `incomplete input`
- 验证 Jupyter Cell 头部和元数据行存在

**对 DR 的启发**：
1. 场景 4（ABAB 交替）是我们之前没考虑的——Agent 在两个搜索策略间震荡（搜 PubMed → 没结果 → 搜 S2 → 没结果 → 搜 PubMed → ...）
2. 场景 5（condensation 死循环）提醒我们：如果压缩后 context 仍然超限触发再次压缩，需要硬停
3. `_eq_no_pid` 的思路：比较 tool call 时忽略不影响语义的字段（如 requestId、timestamp）

#### 7.2 卡住恢复机制（3 种选项）

检测到卡住后，非 headless 模式提供 3 种恢复：

| 选项 | 操作 | 效果 |
|------|------|------|
| **1. 截断到循环起点** | 删除 `loop_start_idx` 之后的所有事件 | Agent 暂停，等待用户新指令 |
| **2. 截断 + 重放最后用户消息** | 截断后重新注入最后一条用户 MessageAction | Agent 自动重新开始 |
| **3. 完全停止** | 设置 `AgentState.STOPPED` | 任务终止 |

**对 DR 的启发**：我们的 DR agent 是 headless 的，所以需要**自动**选择恢复策略：
- 简单循环（场景 1-2）→ 注入 "你在重复相同操作，请换一种方法" 的系统消息
- ABAB 震荡（场景 4）→ 注入 "你在两种方法间震荡，请选一种坚持或尝试第三种"
- 独白（场景 3）→ 强制要求调用工具而非输出文本
- 预算耗尽 → 直接终止并输出已有成果

#### 7.3 Task State 持久化——TASKS.md 磁盘文件

OpenHands 的 task tracker 将状态写入 `{session_dir}/TASKS.md`：

```markdown
## Task List
- 🕐 task-1: Search for relevant papers [todo]
- 🔄 task-2: Analyze methodology [in_progress]
- ✅ task-3: Extract key findings [done]
```

- `plan` 命令：整体覆写文件
- `view` 命令：读取文件内容
- 文件独立于事件历史，condensation 不影响

**`TaskTrackingAction` 数据结构**：
```python
class TaskTrackingAction:
    command: str                    # "view" | "plan"
    task_list: list[dict[str, Any]] # [{id, title, status, notes}]
    thought: str                    # Agent 的想法
```

**归一化处理**：如果 Agent 省略了 id，自动生成 `task-{i+1}`。

#### 7.4 StructuredSummaryCondenser——压缩时的结构化保留

OpenHands 有一个用 function calling 强制输出结构化摘要的 condenser：

```python
class StateSummary(BaseModel):
    # Core（必填）
    user_context: str
    completed_tasks: str
    pending_tasks: str
    # Code
    files_modified: str
    function_changes: str
    # Tests
    tests_written: str
    failing_tests: str
    error_messages: str
    # Version control
    branch_name: str
    commits_made: str
    pr_status: str
    # Other
    dependencies: str
    other_relevant_context: str
```

**关键设计**：用 function calling 而非自由文本确保摘要的结构化——即使 LLM 压缩自由文本可能遗漏 task 信息，function calling 的 required fields 保证 `completed_tasks` 和 `pending_tasks` 一定被填写。

**对 DR 的启发**：如果我们未来对 DR agent 的 context 做 LLM 摘要压缩，应该用 structured output（Zod schema）而非自由文本，强制保留 todo 状态。但方案 B（独立 state channel）更简单，不需要在压缩中特殊处理。

---

### 8. 知乎讨论：Agent 工程的本质

**来源**：安小强（大模型话题优秀答主）+ 杞鋂的回答，合计 ~3000 字

#### 8.1 Agent 的两大基础问题

| 问题 | 描述 | 根因 |
|------|------|------|
| **早停（Early Stop）** | Agent 在完成 47/500 个文件后宣布 "任务完成" | LLM 无状态——看不到全局进度，只根据当前 context 预测下一个 token |
| **死循环（Infinite Loop）** | Agent 卡在某个文件上反复读取但不修改，跑 800+ 轮 | LLM 不记得 5 分钟前做过什么，也不知道当前进度是 9% 还是 90% |

> "这是一个 RL 问题——你必须平衡无限循环的风险（它一直认为还有一点点要做）和早停（它过早停止）。"

**对 DR 的启发**：这正是我们 P3 Todo 工具要解决的核心问题：
- Todo 列表解决早停——Agent 必须 check 或 skip 所有项才能终止
- 卡住检测解决死循环——检测到循环后强制干预

#### 8.2 Agent 代码分布（粗略比例）

| 模块 | 占比 |
|------|------|
| 核心 agent 循环 | 2-3% |
| 上下文管理和代码检索 | 15-20% |
| 输出解析和代码编辑 | 15-20% |
| Action 执行和工具系统 | 10-15% |
| 安全和沙箱 | 10-15% |
| 错误恢复和重试 | 10-15% |
| 外部系统集成 | 10-15% |
| 日志/配置/测试/其他 | 10-15% |

核心循环只占 2-3%——与我们的 DR AgentLoop 类似（~450 行核心 vs 整个 DR 系统几千行）。

#### 8.3 Claude Code 的 <system_reminder> 训练闭环

> "Anthropic 同时开发客户端和模型。他们可以使用来自客户端的信号，并将某些东西'烘焙'进模型。"

Claude Code 是首个添加 `<system_reminder>` 标签的客户端——模型针对这些标签的使用做了专项训练。形成闭环：
```
部署 Claude Code → 收集用户使用信号 → 反馈到训练 → 模型对这些场景更强 → 再部署
```

**对 DR 的启发**：我们的 DR agent 使用 Gemini/OpenAI 等第三方模型，**没有** Anthropic 这种客户端-模型协同训练的优势。因此：
1. 工具设计必须更"防呆"——不能假设模型理解自定义标签的语义
2. Todo 状态注入应使用标准格式（如 XML 或 Markdown），不依赖模型对特定标签的训练
3. 卡住检测必须在 harness 代码中实现（硬检测），不能依赖模型自我判断

#### 8.4 三大模型的 Agent 行为差异

| 模型 | 特点 | 比喻 |
|------|------|------|
| **GPT-5 Codex** | 逻辑规划和关键信息捕捉最强，但细节掉链，会为一个实现重构整个系统 | "强迫症" |
| **Claude Code** | 实际执行和细节最强，但 token 消耗大 | "精分症" |
| **Gemini CLI** | 速度快，层层递进 | "多动症" |

**对 DR 的启发**：我们的 DR agent 同时支持多种 LLM backend。不同模型的 agent 行为模式不同——Todo 的 prompt 措辞可能需要按模型微调（如 Gemini 容易跳步需要更强的 "必须逐项完成" 指令）。

---

## 9. 综合更新：P3 设计修订建议（v2）

在原有 7 条建议基础上，追加 5 条：

| # | 修订建议 | 来源 | 优先级 |
|---|---------|------|--------|
| 1 | Todo 存独立 state channel + 系统消息注入 | LangChain + Anthropic "context reset > compaction" | **P0** |
| 2 | 简化为 3 个 action（plan/check/skip） | Claude Code / OpenHands 整体替换 | **P0** |
| 3 | 5 种卡住检测（重复/错误重复/独白/ABAB震荡/压缩死循环） | OpenHands stuck.py | **P1** |
| 4 | 四挡预算策略（HIGH/MEDIUM/LOW/CRITICAL） | Budget Tracker | **P1** |
| 5 | skip 比例 > 50% 时注入质疑 | Magentic-One Judge | **P1** |
| 6 | batch_execute 中硬拒绝多 manage_todo | LangChain | **P2** |
| 7 | 完成约束（搜索结果 < 目标 → 不能 check） | Claude Code | **P1** |
| **8** | **Todo item 包含可验证成功标准**（不只是 "搜索 X"，而是 "找到 ≥5 篇 + 提取发现"） | Anthropic Sprint Contract | **P0** |
| **9** | **卡住后自动恢复策略**（按场景选择：注入提示 / 强制换方法 / 终止输出） | OpenHands 3 种恢复选项 | **P1** |
| **10** | **先实现最简版本，用 E2E 验证后再逐步加机制** | Anthropic 迭代简化原则 | **P0 原则** |
| **11** | **Tool call 比较忽略非语义字段** | OpenHands `_eq_no_pid` | **P2** |
| **12** | **如果用 LLM 压缩 context，用 structured output 保留 todo** | OpenHands StructuredSummaryCondenser | **P2**（若采用方案 B 则不需要） |
| **13** | **SSE 事件全量持久化到 DB，前端无状态** | 架构讨论（见 §10） | **P0** |

---

### 10. 架构决策：事件持久化 + 交接机制 + 前端无状态

#### 10.1 问题

当前 SSE 事件是 fire-and-forget——后端推完就没了。这在三个场景下有问题：

1. **前端刷新/重连**：丢失所有已推送的进度、todo 状态、tool call 历史
2. **云服务部署**：前端无法假设和后端保持长连接，需要按需拉取
3. **调试/回溯**：DR run 失败后无法重现过程

**核心原则：前端是无状态的**。所有可恢复的状态必须在后端持久化。

#### 10.2 决策：统一事件总线 + DB 持久化

既然已有 SSE 事件体系（`dr_agent_thinking`、`dr_tool_call`、`dr_tool_result`、`answer_delta` 等），最自然的做法是在 emit SSE 的同时将**所有事件**写入 DB。

**数据模型**：

```sql
CREATE TABLE dr_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  query_id   TEXT NOT NULL REFERENCES queries(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,  -- 递增序号，保证顺序
  event_type TEXT NOT NULL,     -- role_handoff / tool_call / tool_result / thinking / todo_update / writing_section / ...
  data       TEXT NOT NULL,     -- JSON blob（各事件类型的结构化内容）
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(query_id, seq)
);

CREATE INDEX idx_dr_events_query_seq ON dr_events(query_id, seq);
```

**运行时流程**：

```
Agent 执行一步
    ↓
Orchestrator / AgentLoop 生成事件对象
    ↓ 同步做两件事（同一个函数内）：
    ├── SSE 推给当前连接的前端（实时显示）
    └── INSERT dr_events（持久化）
```

**前端 API**：

| 端点 | 用途 |
|------|------|
| `SSE /api/dr/{queryId}/stream` | 正常实时流（新开 / 重连） |
| `GET /api/dr/{queryId}/events?after={seq}` | 增量拉取（重连后补齐缺失事件） |

重连流程：前端记住 `lastSeq` → 重连时先 GET `?after=lastSeq` 补齐 → 再续接 SSE。

#### 10.3 角色交接：内存传递 + 事件持久化

**对比三种交接方案**：

| 方案 | 运行时传递 | 持久化 | 适用场景 |
|------|-----------|--------|---------|
| A. 文件落盘 | 写文件 → 读文件 | 文件天然持久 | 跨进程/跨会话（Windsurf、Anthropic） |
| B. 内存 + 无持久化 | 函数传参 | 无 | 单次脚本 |
| **C. 内存 + 事件持久化** | 函数传参 | 交接时 emit `role_handoff` 事件 → DB | **DR（单进程 + 需回溯）** |

**选择方案 C**。理由：
- DR 是单进程单会话——文件落盘的跨进程优势用不上
- 内存传递类型安全（TypeScript 对象 + Zod），零序列化开销
- 事件持久化提供审计能力，无额外机制——复用已有的事件总线

**交接事件示例**：

```json
{
  "event_type": "role_handoff",
  "data": {
    "from": "researcher",
    "to": "evaluator",
    "payload": {
      "completedTodos": [
        {
          "id": "search-aav",
          "output": {
            "paperIds": ["online-xxx", "online-yyy"],
            "keyFindings": ["双AAV策略解决包装限制", "AAV9变体跨BBB效率提升3倍"],
            "confidence": "high",
            "gaps": []
          }
        }
      ],
      "skippedTodos": [
        { "id": "search-rare-disease", "reason": "Only 1 paper found after 2 searches" }
      ]
    }
  }
}
```

#### 10.4 Todo 状态恢复

Todo 不需要独立存储。每次 `manage_todo` 调用产生一个 `todo_update` 事件，携带完整快照：

```json
{
  "event_type": "todo_update",
  "data": {
    "action": "check",
    "itemId": "search-aav",
    "output": { "paperIds": ["..."], "keyFindings": ["..."] },
    "snapshot": [
      { "id": "search-aav", "status": "done", "description": "..." },
      { "id": "search-lnp", "status": "in_progress", "description": "..." },
      { "id": "search-clinical", "status": "pending", "description": "..." }
    ]
  }
}
```

前端恢复 todo 状态：取 `query_id` 下最后一个 `event_type = 'todo_update'` 的 `snapshot` 字段。单条 SQL。

#### 10.5 三层数据分离

| 层 | 存储 | 内容 | 生命周期 |
|----|------|------|---------|
| **运行时** | 内存（AgentLoop 字段） | todoState、当前角色交接数据 | run 内 |
| **过程记录** | SQLite `dr_events` 表 | 所有 SSE 事件（tool calls、thinking、todo、handoff、writing） | query 级别（随 query 删除而 CASCADE） |
| **最终成果** | SQLite `works`/`contexts`/`queries` | 论文、证据、报告文本 | 永久（library 级别） |

中间层（`dr_events`）是新增的。它不增加运行时复杂度（只是在 SSE emit 点加一行 INSERT），但提供了完整的过程可观测性。

#### 10.6 与 OpenHands 的对比

| 维度 | OpenHands | CiteMine DR |
|------|-----------|-------------|
| 事件持久化 | `event_stream` + `file_store`（文件系统） | `dr_events` 表（SQLite） |
| Todo 持久化 | 独立 `TASKS.md` 文件 | 嵌入事件流（`todo_update` 事件的 `snapshot`） |
| 交接数据 | 事件历史 + 文件 | 内存传递 + `role_handoff` 事件 |
| 数据源数量 | 2（事件流 + 文件） | 1（事件流，todo snapshot 内嵌） |

我们的方案更简单：**单一事件流是唯一的过程数据源**。不需要维护独立的 TASKS.md 和事件流之间的一致性。

---

## 参考来源（补充）

### 新增
- [Anthropic: Harness Design for Long-Running Apps](https://www.anthropic.com/engineering/harness-design-long-running-apps)
- [知乎：在研究编程Agent，Agent核心就几十行代码，那剩下的几万行到底在解决什么问题？](https://www.zhihu.com/question/1994057559171167995/answer/2020990104164934691)
- [OpenHands stuck.py](https://github.com/All-Hands-AI/OpenHands/blob/main/openhands/controller/stuck.py)
- [OpenHands task_tracker.py](https://github.com/All-Hands-AI/OpenHands/blob/main/openhands/agenthub/codeact_agent/tools/task_tracker.py)
- [OpenHands agent_controller.py](https://github.com/All-Hands-AI/OpenHands/blob/main/openhands/controller/agent_controller.py)
- [OpenHands llm_summarizing_condenser.py](https://github.com/All-Hands-AI/OpenHands/blob/main/openhands/memory/condenser/llm_summarizing_condenser.py)
- [OpenHands structured_summary_condenser.py](https://github.com/All-Hands-AI/OpenHands/blob/main/openhands/memory/condenser/structured_summary_condenser.py)
