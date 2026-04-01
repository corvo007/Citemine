# Claude Code 架构调研：对 CiteMine DR Agent 的可借鉴改进

> 调研日期：2026-04-01
> 源码位置：`D:\onedrive\codelab\claude-code`（DeepWiki 解析 + 源码阅读）
> 目标：从 Claude Code（Anthropic 官方 coding agent）的生产级实现中提取对 CiteMine Deep Research Agent 可借鉴的模式和改进方向。

---

## 一、调研背景

Claude Code 是 Anthropic 的官方 CLI 编程助手，~50 万行 TypeScript，是目前公开可分析的最成熟的 LLM agent 实现之一。

### 异构性说明：为什么 50 万行代码只提炼出少量改进

Claude Code 是**交互式 coding agent**，CiteMine DR 是**自主批处理 research agent**。两者的核心约束完全不同：

| 维度 | Claude Code（coding agent） | CiteMine DR（research agent） |
|------|---------------------------|-------------------------------|
| 核心约束 | 人在回路——每步可能需要用户确认 | 自主执行——最小化人工干预 |
| 安全模型 | 每个工具有安全风险，需权限协商 | 工具权限在角色定义时已确定 |
| 会话模式 | 交互式、可能持续数小时、需 resume | 批处理、一次性执行、结果入库 |
| 核心价值 | 代码编辑的准确性和安全性 | 文献搜索质量和报告引用完整性 |

Claude Code ~50 万行的工程量分布：

| 模块 | 占比（估） | 对 CiteMine 的价值 |
|------|-----------|-------------------|
| Terminal UI（Ink/React 渲染、组件、键绑定） | ~25% | 零——CiteMine 是 Web 前端 |
| Permission 系统（bash 安全分类、权限规则） | ~15% | 零——DR 是自动管线 |
| MCP 集成（client + server 双向、插件） | ~10% | 零 |
| Bridge 层（远程执行、WebSocket、OAuth） | ~10% | 零 |
| CLI/Commands（slash 命令、session resume） | ~10% | 零 |
| 多环境适配（IDE、桌面、web） | ~10% | 零 |
| **Agent loop + compaction + tool execution** | **~10%** | **有价值——本报告聚焦此处** |
| 状态管理 + memory + telemetry | ~10% | 少量可借鉴 |

真正与 DR agent 重叠的只有 ~10% 的代码，且我们已独立收敛到相似方案（append-only compaction、role-based tool access、evidence registry）。**本次调研的主要价值不在"借鉴功能"，而在"验证方向"**——Anthropic 生产级 agent 的设计选择与我们的教训（#18 #27 #38）高度一致，确认我们走在正确路线上。实质性新收获集中在两项：streaming tool execution（延迟优化）和 circuit breaker（韧性增强）。

同构 agent 的调研（可借鉴密度远高于此）见：
- `2026-03-30-open-source-landscape-survey.md`（30 个 GitHub 项目源码审查）
- `2026-03-29-academic-agent-benchmark-survey.md`（PaperQA2 / Patience / Aviary）
- `2026-03-30-noah-ai-competitive-analysis.md`（Noah AI 竞品分析）

### 调研聚焦

本调研从重叠部分提取可借鉴的工程模式：
1. Context 压缩与 Prompt Cache 保护
2. Agent Loop 设计
3. Tool 执行与并发
4. 多 Agent 协调
5. 状态管理与持久化
6. 错误恢复与韧性

---

## 二、关键发现与对比分析

### 2.1 Context Compaction：三层分级 vs 单层阈值

**Claude Code 的三层 compaction 体系：**

| 层级 | 触发条件 | 机制 | 成本 |
|------|---------|------|------|
| **Micro-compaction** | 每个 turn | ANSI 剥离、长日志截断、过期 tool result 清空 | 零 LLM 调用 |
| **Auto-compaction** | token 超阈值（context - 33K buffer） | LLM 摘要替换全部旧消息，保留最近消息 | 1 次摘要 LLM 调用 |
| **Snip-compaction** | 硬上限（context - 3K） | 在 compact boundary 处截断 | 零 LLM 调用 |

**关键设计细节：**

- **Micro-compaction 的 time-based 变体**：空闲 > 60 分钟后，server-side prompt cache 已过期，此时清空旧 tool result 不会破坏缓存——这是一个"免费"的压缩窗口
- **Auto-compaction 的摘要 prompt** 有 9 个结构化 section（Primary Intent / Key Concepts / Files & Code / Errors & Fixes / Problem Solving / All User Messages / Pending Tasks / Current Work / Optional Next Step），确保摘要覆盖所有关键维度
- **Circuit breaker**：连续 3 次 compaction 失败后熔断，不再浪费 API 调用
- **Post-compaction cleanup**：清空文件缓存、重新注入 skill attachments、提取 session memory

**CiteMine 当前实现（`ContextCompression.ts`）：**

- 单层阈值 compaction（60% context utilization）
- 保留最近 6 条消息，压缩中间部分
- 摘要 prompt 结构良好（research goal / papers / evidence / failed calls / todo / ID registry）
- **没有 micro-compaction 层**——每个 tool result 原样保留直到 compaction

**差距分析：**

| 维度 | Claude Code | CiteMine | 差距影响 |
|------|-------------|----------|---------|
| 低成本压缩 | Micro-compaction（零 LLM）| 无 | tool result 累积过快，compaction 频率偏高 |
| 摘要结构 | 9 section 结构化 | 6 section 结构化 | CiteMine 的摘要已较好，但缺 "All User Messages" 和 "Errors & Fixes" 维度 |
| 熔断保护 | 3 次失败后停止 | 无 | compaction 失败时可能循环重试 |
| 后处理 | 清缓存 + session memory 提取 | 无显式后处理 | compaction 后旧引用可能残留 |

### 2.2 Prompt Cache 保护策略

**Claude Code 的核心洞察：**

> "append-only 直到阈值，compaction 后从新 prefix 重建。中间不做任何修改。"

具体实现：
- **Cached Microcompact**（Anthropic 内部专属）：使用 `cache_edits` API 在 API 层删除 tool result，本地消息内容不修改——prompt prefix 不变，缓存不破
- **Fork subagent 的 prompt cache 共享**：多个 fork 子 agent 使用相同的 placeholder results + 不同的 directive，API 层前缀完全字节一致——所有子 agent 共享一份 prompt cache

**CiteMine 当前状态：**
- 已实施 append-only + 阈值 compaction（教训 #18），方向正确
- 但没有利用 fork cache sharing 的思路——DR 的 4 个角色（Coordinator / Researcher / Evaluator / Writer）各自独立构建 prompt，无缓存共享

**改进方向：** 如果多个 Research Agent 并发搜索不同子问题，可以共享 Coordinator 的 prompt prefix（research goal + corpus overview + todo state），只在 directive 部分差异化。这需要评估 API provider 是否支持 prompt caching（Anthropic 支持，DeepSeek/OpenAI 各有差异）。

### 2.3 Agent Loop：状态机 vs 简单循环

**Claude Code 的 loop 设计（`query.ts`）：**

```
while(true) {
  state = callModel(state.messages)
  toolResults = streamingExecuteTools(state.toolUseBlocks)
  
  // 5 个 loop decision
  if (noToolCalls)           → return {reason: 'end_turn'}
  if (maxTurns)              → return {reason: 'max_turns'}
  if (budgetExceeded)        → return {reason: 'budget'}
  if (promptTooLong)         → reactiveCompact → state = {...newState}
  if (maxOutputTokensHit)    → retry with higher limit (max 3)
  
  state = {messages: [...state.messages, ...toolResults], turnCount++}
}
```

关键特性：
- **显式 state 对象**在每次迭代间传递，包含 messages / toolUseContext / compaction tracking / turnCount / transition reason
- **Streaming Tool Execution**：工具在模型还在流式输出时就开始执行（`StreamingToolExecutor`），节省 latency
- **Reactive compaction**：不仅有 proactive 阈值检查，还有 API 返回 `prompt_too_long` 时的 reactive 恢复路径
- **max_output_tokens recovery**：模型输出被截断时自动重试（最多 3 次）

**CiteMine 当前 loop（`chatWithTools` in LLMTools + AgentLoop）：**

- 基本 while loop + 多种终止条件（terminal tool / todo complete / max steps / text-only response）
- 有 monologue detection（3+ 连续无工具步骤）、duplicate call detection、ABAB oscillation detection、stuck item detection
- **没有 streaming tool execution**——等模型完整输出后才开始执行工具
- **没有 reactive compaction**——只有 proactive 阈值

**差距分析：**

| 维度 | Claude Code | CiteMine | 改进价值 |
|------|-------------|----------|---------|
| Streaming tool exec | 模型输出中就开始执行 | 等完整输出 | **高**：DR 工具（search、ingest）耗时长，并行可显著减少总时间 |
| Reactive compaction | API 错误时自动恢复 | 无 | **中**：proactive 阈值已覆盖大部分场景，但 edge case 可能触发 |
| Output truncation recovery | 自动重试 3 次 | 无 | **中**：长 tool result 可能导致输出截断 |
| State 对象显式化 | 每次 iteration 重新赋值 | messages 数组直接 push | **低**：当前实现已工作，重构收益不大 |

### 2.4 Tool 执行：并发安全分类

**Claude Code 的工具并发模型：**

每个工具声明 `isConcurrencySafe(input) → boolean`：
- **Safe（可并发）**：Read / Grep / Glob / WebSearch / WebFetch
- **Unsafe（独占）**：Edit / Write / Bash / Agent

`StreamingToolExecutor` 规则：
- Safe 工具之间可并行执行
- Unsafe 工具必须独占（等所有 safe 工具完成后才执行）
- 维持工具调用的到达顺序（unsafe 工具不跳过前面的 unsafe）

**CiteMine 当前模型（`batch_execute` tool）：**

- DR 有 `batch_execute` 工具让 agent 显式请求并行执行
- 依赖 LLM 主动使用 batch_execute，而非框架自动判断
- `Promise.allSettled` 执行后检查 AbortError

**对比：**

| 方面 | Claude Code | CiteMine |
|------|-------------|----------|
| 并发决策者 | 框架自动判断 | LLM 显式调用 batch_execute |
| 并发粒度 | 单个 tool_use block | 一组 tool calls |
| 安全分类 | 每工具声明 safe/unsafe | 无分类 |

**改进建议：** CiteMine 的 `batch_execute` 工具设计合理（LLM 知道哪些搜索可以并行），但可以补充框架级的安全分类——例如 `search_library` 和 `search_online` 是 safe（只读），而 `ingest_papers` 和 `add_to_library` 是 unsafe（写操作）。当 LLM 在同一 turn 调用多个 safe 工具时，框架自动并行而非等 LLM 用 batch_execute。

### 2.5 多 Agent 协调：Coordinator Mode

**Claude Code 的三种 agent 模型：**

| 模型 | 隔离级别 | 开销 | 适用场景 |
|------|---------|------|---------|
| **Fork subagent** | 共享进程 + 共享 prompt cache | 最低 | 并行研究同一代码库 |
| **Local agent** | 独立进程 | 中 | 实验性/破坏性操作 |
| **Remote agent** | 独立机器 | 最高 | 远程环境操作 |

**Coordinator Mode 的关键设计：**

- **Leader-Worker 模式**：main agent 变成 coordinator（只做规划和分发），实际工作由 worker agents 执行
- **通知机制**：worker 完成后通过 `<task-notification>` XML block 注入 coordinator 的消息流
- **Permission bridging**：worker 需要权限时，请求路由到 leader 的 UI
- **Team memory**：所有 swarm agents 共享 project-level memory

**CiteMine 当前的多角色架构：**

- 4 个串行角色（Coordinator → Research Agent → Evaluator → Writer），每个角色独立 agent loop
- Coordinator 生成 todo → Research Agent 执行 → Evaluator 评估 → Writer 撰写
- 角色间通过 `ToolContext` 共享 evidenceRegistry 等结构化数据
- **没有并行 Research Agent**——单个 agent 串行处理所有子问题

**关键差距与改进方向：**

1. **并行 Research Agent**（P1 价值）：
   - 当 Coordinator 分解出 5 个子问题时，可以并发启动 5 个 Research Agent
   - 共享 Coordinator 的 prompt prefix（research goal + todo）实现 cache sharing
   - 每个 agent 完成后通过结构化通道（类似 task-notification）回报结果
   - **前置条件**：需要评估 LLM API 的并发限制和成本影响

2. **Worker 通知机制**（P2 价值）：
   - 目前角色间是硬编码的串行流程（Orchestrator.ts 中 `runCoordinator → runResearchAgents → runEvaluator → runWriter`）
   - Claude Code 的 notification 模式更灵活——Coordinator 可以根据 worker 结果动态调度下一步
   - 但对 DR 来说，当前串行流程的可预测性更高，改为动态调度的收益需要权衡

### 2.6 Session Memory 与知识持久化

**Claude Code 的两层 memory：**

| 层级 | 生命周期 | 内容 | 存储 |
|------|---------|------|------|
| **Session Memory** | 当次会话 | compaction 前提取的关键事实 | 内存 buffer，注入每次请求 |
| **Persistent Memory** | 跨会话 | 用户偏好、项目决策、反馈 | `.claude/memory/` 文件系统 |

**Session Memory 的 compaction 协同：**
- compaction 前先运行 `extractMemories()` 提取当前对话的关键事实
- 提取的事实存入 session memory buffer
- compaction 后这些事实通过 `SessionMemoryService.getPrompt()` 重新注入
- 结果：compaction 丢弃了对话细节，但关键决策被 session memory 保留

**CiteMine 的 DR compaction 摘要已包含类似信息：**
- Research goal、papers ingested、evidence collected、failed calls、ID registry
- 这些相当于 Claude Code 的 session memory 提取——关键信息在 compaction 后仍可访问

**差距：** CiteMine 的摘要是单一文本块，而 Claude Code 将 session memory 和 conversation summary 分离存储。分离的好处是 session memory 可以跨多次 compaction 累积，而 conversation summary 每次 compaction 都重建。

**改进建议（P3）：** 将 compaction 摘要拆为两部分：
- **累积性注册表**（papers / evidence / IDs）：每次 compaction 追加，不重建
- **叙事性摘要**（research progress / current focus）：每次 compaction 重建

这样 paper/evidence 注册表不会因为摘要截断或遗漏而丢失已知信息。

### 2.7 错误恢复与韧性模式

**Claude Code 的恢复策略：**

| 错误类型 | 恢复策略 |
|---------|---------|
| `prompt_too_long` | Reactive compaction（自动压缩后重试） |
| `max_output_tokens` | 增大 output limit 重试（最多 3 次） |
| Compaction 连续失败 | Circuit breaker（3 次后熔断） |
| Tool permission denied | 记录到 `permissionDenials` 数组，不重试 |
| Subagent crash | finally block 清理（关闭 MCP、杀 shell、清状态） |

**CiteMine 已有的韧性措施：**
- `withRetry` 指数退避（教训 #25）
- Duplicate call detection（防止循环）
- ABAB oscillation detection（防止交替振荡）
- Consecutive error tracking（3 次后强制换策略）
- AbortError 传播（教训 #23）

**差距：**
- **无 reactive compaction**：proactive 阈值覆盖大部分场景，但如果阈值计算偏差或模型输出异常大的 tool result，可能触发 API 错误
- **无 circuit breaker**：compaction 失败后没有熔断机制
- **无 output truncation recovery**：如果 DR 的 Writer 输出报告时被截断，没有自动恢复

---

## 三、优先级排序的改进建议

### ~~P0：Micro-Compaction 层~~ — 不可行（会破坏 prompt cache）

**结论：** Claude Code 的 micro-compaction 依赖两个 CiteMine 不可用的前提：

1. **`cache_edits` API**（Anthropic 内部专属）：在 API 层删除 tool result，本地消息不修改——prefix 不变，缓存不破。此 API 不对外开放。
2. **Time-based trigger**：空闲 > 60 分钟时触发——此时 server-side cache 已过期（Anthropic 5 min TTL），修改消息是"免费"的。但 DR 是连续执行的，不存在空闲窗口。

如果在连续执行中修改已有消息来压缩 tool result，等同于教训 #18 批判的"改一半的渐进压缩"——每次修改都破坏 prefix cache，得不偿失。

**CiteMine 当前的 append-only + 阈值 compaction 已经是正确策略。** 真正的优化空间在 compaction 质量（P2 累积性注册表分离）和 compaction 成本（用更便宜的模型做摘要），而非增加新的压缩层级。

### P1：Streaming Tool Execution（高价值、中成本）

**现状：** `chatWithTools` 等模型完整输出后才开始执行工具。DR 的工具（`search_online` 需要 API 调用 + 入库、`ingest_papers` 需要下载 + OCR）耗时可达数十秒。

**改进方案：** 当 LLM 流式输出包含 tool_use block 时，立刻开始执行（不等后续 tool_use blocks）：

```typescript
// 伪代码
for await (const chunk of llmStream) {
  if (chunk.type === 'tool_use' && chunk.complete) {
    // 立即启动执行，不等后续 blocks
    const promise = executeTool(chunk)
    pendingTools.push(promise)
  }
}
// 流结束后收集所有结果
const results = await Promise.allSettled(pendingTools)
```

**并发安全分类：**
- **Safe（可并行）**：`search_library`、`search_online`、`get_paper_details`、`get_references`、`find_similar`、`get_corpus_overview`、`read_paper`
- **Unsafe（独占）**：`ingest_papers`、`add_to_library`、`remove_paper`
- `batch_execute` 可以保留作为 LLM 显式并行的入口，streaming execution 作为框架级的自动优化

**预期效果：** 当 LLM 在同一 turn 调用 3 个 search_library（不同查询），总时间从 3×T 降到 max(T1, T2, T3)。

**前置条件：** 需要确认各 LLM provider 的流式 tool_use 格式（Anthropic 的 `content_block_start/delta/stop` 事件可以逐个 block 识别完成状态）。

### P1：Compaction 熔断器（中价值、低成本）

**现状：** 如果 compaction LLM 调用失败（网络错误、token 超限、API 限流），没有熔断机制，可能在后续 turn 反复触发失败的 compaction。

**改进方案：**

```typescript
let consecutiveCompactFailures = 0
const MAX_COMPACT_FAILURES = 3

async function compactIfNeeded(messages, model) {
  if (consecutiveCompactFailures >= MAX_COMPACT_FAILURES) {
    console.warn('Compaction circuit breaker tripped, skipping')
    return messages  // 继续使用未压缩的消息
  }
  try {
    const result = await compactMessages(messages, model)
    consecutiveCompactFailures = 0
    return result
  } catch (err) {
    consecutiveCompactFailures++
    console.error(`Compaction failed (${consecutiveCompactFailures}/${MAX_COMPACT_FAILURES})`)
    return messages
  }
}
```

**实现成本：** ~15 行代码。

### P2：Compaction 摘要结构优化

**现状的摘要 prompt 已覆盖 6 个维度：** research goal / searches / papers / evidence / failed calls / todo + ID registry。

**从 Claude Code 借鉴补充的维度：**

1. **"Errors and Fixes"**：记录 agent 尝试过但失败的策略和修正方式，避免 compaction 后重蹈覆辙
2. **"All User Messages"（对应 ask_user 的用户回复）**：如果用户通过 ask_user 工具提供了指导（如"聚焦临床试验方面"），这些指导在 compaction 后必须保留
3. **"Current Work Focus"**：明确标注 compaction 时 agent 正在做什么，帮助 compaction 后快速恢复上下文

**改进方案：** 在现有 compaction prompt 中增加 3 个 section，总 prompt 增长约 200 tokens。

### P2：累积性 ID 注册表与叙事性摘要分离（大部分已完成）

**现状：** 代码侧的累积性注册表已经实现：
- `CandidateCache`（candidateId → NormalizedPaper）：代码维护，在 `ToolContext` 上，不在 messages 里，不受 compaction 影响
- `evidenceRegistry`（objectId → RetrieveResult）：同上，由 `search_library` / `read_paper` 执行时自动填充
- `queryCache`（queryHash → SearchCandidate[]）：防止重复外部 API 调用

**残留问题：** compaction prompt 的 `## IDs Registry` section 让 LLM 在摘要中"重新列出"这些 ID。这些 ID 的权威来源是代码侧的 Map，LLM 生成的是副本——如果摘要 LLM 遗漏了某个 ID，agent 在 compaction 后的消息文本里就看不到它，尽管 `CandidateCache` / `evidenceRegistry` 里还有。

**改进方案（~1 小时）：** compaction 后不靠 LLM 重新列 ID。改为由代码从 `CandidateCache` / `evidenceRegistry` 直接序列化，追加到 compaction 后的 user message 中。compaction prompt 删除 `## IDs Registry` section，LLM 只负责叙事部分。

```typescript
// compactMessages() 中，summary 注入后追加代码生成的注册表
const registryText = serializeRegistry(ctx.candidateCache, ctx.evidenceRegistry);
messages.push({
  role: "user",
  content: `SYSTEM: ...\n\n${registryText}`,
});
```

**预期效果：** ID 注册表由代码保证正确性，LLM 摘要负担减轻，消除遗漏风险。

### P3：Reactive Compaction 恢复路径

**现状：** 只有 proactive 阈值检查（60% context utilization）。

**改进方案：** 当 LLM API 返回 `prompt_too_long` / `context_length_exceeded` 错误时，自动触发 compaction 后重试：

```typescript
try {
  response = await callLLM(messages)
} catch (err) {
  if (isContextLengthError(err)) {
    messages = await emergencyCompact(messages)
    response = await callLLM(messages)  // 重试一次
  } else throw err
}
```

**价值：** 防御性保护——proactive 阈值在大部分情况下足够，但 reactive 路径处理 edge case（如 tool result 异常大、模型 context window 信息不准确）。

### P3：并行 Research Agent（高价值、高成本）

**现状：** Coordinator 生成 N 个子问题后，单个 Research Agent 串行处理。

**改进方案（需要显著重构）：**

1. Coordinator 分解出 N 个子问题（todo items）
2. 每个子问题启动独立的 Research Agent（共享 evidenceRegistry）
3. 所有 agent 完成后，合并结果到统一的 evidenceRegistry
4. Evaluator 评估合并后的结果

**挑战：**
- LLM API 并发限制（大部分 provider 有 RPM/TPM 限制）
- 成本线性增长（N 个 agent = N 倍 LLM 调用）
- 合并冲突（多个 agent 可能 ingest 同一篇论文）
- 调试困难（并行 agent 的日志交织）

**建议：** 当前 DR 的串行流程已经 work well，并行化应在以下场景评估收益：
- 子问题数 ≥ 5 且相互独立
- 使用便宜/快速模型（如 Gemini Flash）时并发成本可控
- 用户对速度有明确需求（"5 分钟内完成" vs "10 分钟没问题"）

---

## 四、不适合借鉴的模式

以下 Claude Code 模式对 CiteMine **不适用或不推荐**采用：

### 4.1 Cached Microcompact（`cache_edits` API）

Claude Code 利用 Anthropic 专属的 `cache_edits` API 在 API 层删除 tool result 而不修改本地消息。这是 Anthropic 内部特性，第三方 LLM provider 不支持。CiteMine 需要兼容多 provider（Anthropic / DeepSeek / OpenAI / Gemini），不能依赖 vendor-specific API。

### 4.2 Ink/React 终端 UI

Claude Code 使用 React 的终端渲染引擎（Ink）构建交互式 CLI。CiteMine 的前端是 Web（React 19 + Vite），不需要终端 UI 框架。但 Claude Code 的**组件化消息渲染**思路可以参考——每种 tool result 有专门的 `renderToolResultMessage()` 组件。

### 4.3 Permission Bridging

Claude Code 的权限系统（alwaysAllow / alwaysDeny / alwaysAsk）是为交互式编程设计的。CiteMine DR 是自动化管线，工具权限在角色定义时已确定（`COORDINATOR_TOOLS` / `RESEARCH_AGENT_TOOLS` 等），不需要运行时权限协商。

### 4.4 Bridge Layer（远程执行）

Claude Code 的 Bridge 层支持远程环境注册和 WebSocket/SSE 协调。CiteMine 的 Cloud-First 架构有自己的远程执行模型（Hono API server），不需要 CLI-style bridge。

### 4.5 JSONL Session Persistence

Claude Code 用 JSONL 记录完整对话历史用于 `--resume`。CiteMine DR 的结果持久化在 SQLite（evidence / queries / reports），不需要 JSONL 会话恢复。

---

## 五、实施路线图

| 优先级 | 改进项 | 预估工作量 | 前置条件 | 期望收益 |
|--------|--------|-----------|---------|---------|
| ~~P0~~ | ~~Micro-compaction 层~~ | — | — | **不可行**：修改已有消息破坏 prompt cache，与教训 #18 矛盾。Claude Code 靠 `cache_edits` API（Anthropic 专属）和 time-based trigger（需空闲 60 分钟）规避此问题，CiteMine 两者均不可用 |
| **P1** | Compaction 熔断器 | 30 分钟 | 无 | 防止 compaction 失败循环 |
| **P1** | Streaming tool execution | 1-2 天 | 需确认各 provider streaming 格式 | 多工具 turn 耗时减少 50-70% |
| **P2** | Compaction 摘要结构优化 | 1-2 小时 | 无 | 提高 compaction 后上下文恢复质量 |
| **P2** | 累积性 ID 注册表分离（大部分已完成） | ~1 小时 | 无 | CandidateCache / evidenceRegistry 已在代码侧维护；只需 compaction 后由代码序列化注入，删除 LLM 摘要中的 IDs Registry section |
| **P3** | Reactive compaction | 1-2 小时 | 无 | Edge case 防御 |
| **P3** | 并行 Research Agent | 2-3 天 | 评估 API 并发限制和成本 | 多子问题场景速度提升 3-5x |

---

## 六、总结

Claude Code 的架构验证了 CiteMine DR agent 的多项设计决策（append-only compaction、结构化摘要、role-based tool access、evidence registry）。其中 micro-compaction 看似诱人但因破坏 prompt cache 而不可行——Claude Code 靠专属 API 和空闲窗口规避此问题，CiteMine 两者都不具备，当前的 append-only + 阈值 compaction 已是正确策略。

最有价值的借鉴是 **运营层面的韧性增强**：

1. **熔断器**防止 compaction 故障放大
2. **Streaming tool execution** 减少端到端延迟
3. **累积性注册表**防止 LLM 摘要遗漏关键 ID
4. **Reactive compaction** 处理 edge case

这些改进的共同特点是：**低成本、低风险、高确定性收益**，适合在前端开发前实施。

---

## 七、元洞察：General Agent vs Specialized Agent

本次调研最有价值的收获不是具体的工程模式，而是对两类 agent 架构本质差异的认识。

### 复杂度来源完全不同

**General Agent（Claude Code）= 简单工具 + 复杂基础设施**

Claude Code 的工具实现极其简单——`Read` 就是 `fs.readFile`，`Grep` 就是调 `ripgrep`，`Edit` 就是字符串替换，每个工具可能不超过 100 行。但因为引入了文件系统写入、bash 执行、用户可扩展的 MCP/skill/workflow，就必须构建大量"围栏"：bash AST 安全分类器、路径越权验证、权限协商 UI、session resume、多环境适配。**50 万行代码的 90% 在解决"人在回路中 + 开放式工具集"带来的安全和交互问题。**

**Specialized Agent（CiteMine DR）= 复杂工具 + 简单基础设施**

DR 的工具集是封闭的、开发者预定义的，没有安全风险（只读外部 API + 写入自有数据库）。不需要权限协商、不需要 session resume、不需要安全分类。但每个工具的实现都比 Claude Code 复杂一个数量级——`search_online` 背后是多源聚合 + 去重 + reranker 精排，`ingest_papers` 背后是 fulltext 获取 + OCR + embedding + 入库。**工程复杂度在领域逻辑，不在基础设施。**

### 架构特征对比

| 维度 | General Agent | Specialized Agent |
|------|--------------|-------------------|
| 工具集 | 开放式（用户可扩展 MCP/skill/bash） | 封闭式（开发者预定义，运行时不变） |
| 流程 | 不确定（用户意图驱动，每步可能转向） | 确定（固定阶段 pipeline，阶段内有自由度） |
| 失败模式 | 工具可能有害（删文件、泄密、执行恶意命令） | 工具只可能低效（搜不准、引不对、获取失败） |
| 核心难题 | **约束**——怎么让 agent 不做坏事 | **质量**——怎么让 agent 把特定的事做到极致 |
| 复杂度来源 | 基础设施（围栏、权限、安全、UI） | 领域逻辑（工具实现、质量判断、领域知识） |
| 优化轴 | 安全性 + 交互体验 + 可扩展性 | 工具质量 + Flow 质量 |

### 对 CiteMine 的战略意义

1. **不要投资 agent 框架复杂度**——权限系统、工具安全分类、session 管理、可扩展工具集，这些是 general agent 的问题，不是我们的
2. **投资两个轴**：
   - **工具质量**：搜索召回率、全文获取成功率、citation 覆盖率——这是和 Undermind 比拼的核心
   - **Flow 质量**：什么时候该搜更多、什么时候该停、证据够不够、报告该多深——这是 Coordinator/Evaluator 的 prompt + 终止条件
3. **竞争壁垒在领域工具，不在 agent loop**——Undermind 和 Noah AI 不开源"agent 框架"，因为它们的护城河是搜索源覆盖、全文获取能力、领域知识积累，不是 agent loop 怎么设计
