# Context Compaction 重设计

> 日期：2026-04-27
> 状态：设计完成，待实施
> 前置依赖：无（独立于前端开发）

## 1. 问题定义

DR agent 的上下文压缩机制存在结构性 bug 和设计缺陷，需要重写为健壮的、三家 LLM API 兼容的方案。

**触发事件**：2026-04-27 DR E2E 复测中，evaluator 在 step 6 执行 batch_execute（5 个 tool_calls）后触发 compaction，compaction 把 assistant+toolCalls 消息删了但保留了部分 tool response 消息，导致 DeepSeek API 返回 400：`"Messages with role 'tool' must be a response to a preceding message with 'tool_calls'"`。

**根因**：当前 compaction 按消息条数切割（`keepFrom = messages.length - 6`），不感知消息结构。tool_calls 和 tool responses 是不可拆分的原子组，按条数切必然拆到中间。

**成功标准**：
1. compaction 后的 messages 数组对 OpenAI、Anthropic、Gemini 三家 API 都结构合法
2. compaction 不破坏 prefix cache（append-only 直到阈值，一次性替换）
3. compaction 失败时 graceful fallback（不 crash agent）

## 2. 调研发现

### 2.1 三家 API 消息结构硬约束

调研覆盖 OpenAI Chat Completions、Anthropic Claude Messages、Google Gemini generateContent 三套 API。

**共同硬规则（违反 = 400 error）：**

| 规则 | OpenAI | Anthropic | Gemini |
|------|--------|-----------|--------|
| tool response 必须紧跟对应的 assistant+tool_calls | ✅ | ✅ | ✅ |
| N 个 tool_calls 必须有 N 个 tool response | ✅ | ✅ | ✅ |
| 孤立 tool response（无前置 tool_calls） | 400 | 400 | 400 |
| 角色严格交替（user/assistant） | 宽松（不报错） | **严格（400）** | **严格（400）** |

**关键差异：**

- **角色交替**：OpenAI 允许连续同角色消息，Anthropic/Gemini 严格要求交替。设计必须按最严格的来。
- **System 消息**：OpenAI 在 messages 数组内（system/developer role），Anthropic/Gemini 用单独顶层参数。CiteMine 的 adapter 层已处理此差异，compaction 不需要关心。
- **Gemini thought signatures**：Gemini 2.5+ 模型在当前 turn 的 thinking block 有签名验证。只影响最近消息，不影响被压缩的旧消息。

**完整错误信息参考：**

- OpenAI: `"Invalid parameter: messages with role 'tool' must be a response to a preceding message with 'tool_calls'."`
- OpenAI: `"An assistant message with 'tool_calls' must be followed by tool messages responding to each 'tool_call_id'."`
- Anthropic: `"messages.N: tool_use ids were found without tool_result blocks immediately after: toolu_XXXX."`
- Anthropic: `"messages: roles must alternate between 'user' and 'assistant'"`
- Gemini: `"400 INVALID_ARGUMENT: Please ensure that function call turn comes immediately after a user turn or after a function response turn."`

### 2.2 安全操作确认

| 操作 | OpenAI | Anthropic | Gemini |
|------|--------|-----------|--------|
| 截短 tool result content（保留结构） | ✅ 安全 | ✅ 安全 | ✅ 安全 |
| 整组删除 assistant+toolCalls+所有 tool responses | ✅ 安全 | ✅ 安全 | ✅ 安全 |
| 用 summary 消息替换多个 turns | ✅ 安全 | ✅ 安全（需维护交替） | ✅ 安全（需维护交替） |

### 2.3 Prefix Cache 行为

三家都是精确 token 前缀匹配：任何对前面 token 的修改都从修改点开始失效。

| 指标 | OpenAI | Anthropic | Gemini |
|------|--------|-----------|--------|
| TTL | 5-10 min（默认），24h（gpt-5.5+） | 5 min（default），1h（可选） | ~24h（隐式） |
| 最小缓存量 | 1024 tokens | 1024 tokens（Sonnet）/ 4096（Opus） | 32768 tokens（显式） |
| 缓存 read 成本 | 50% of input | **10%** of input | **10%** of input |
| 缓存 write 成本 | 免费 | 125% of input | 免费（隐式） |

**设计含义**：append-only + 阈值一次性 compaction 的策略是最优的——compaction 前消息只增不改，prefix cache 100% 命中；compaction 时一次性替换旧消息，cache 只断一次，之后新前缀稳定重建。

### 2.4 信息来源

**API 文档：**
- [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)
- [OpenAI Prompt Caching Guide](https://developers.openai.com/api/docs/guides/prompt-caching)
- [Anthropic Messages API](https://docs.anthropic.com/en/api/messages)
- [Anthropic Prompt Caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
- [Anthropic Compaction](https://platform.claude.com/docs/en/build-with-claude/compaction)
- [Google Gemini Function Calling](https://ai.google.dev/gemini-api/docs/function-calling)
- [Google Gemini Context Caching](https://ai.google.dev/gemini-api/docs/caching)
- [Google Gemini Thought Signatures](https://ai.google.dev/gemini-api/docs/thought-signatures)

**Bug reports（同类问题）：**
- [Claude Code #40305 — orphan tool_result after compaction](https://github.com/anthropics/claude-code/issues/40305)
- [Claude Code #5662 — tool_use without tool_result](https://github.com/anthropics/claude-code/issues/5662)
- [Pipecat #3832 — context summarization breaks tool_calls](https://github.com/pipecat-ai/pipecat/issues/3832)

**CiteMine 历史调研：**
- `docs/research/2026-03-25-agent-context-management.md` — 6 种策略全景调研
- `docs/research/2026-04-01-claude-code-architecture-survey.md` — Claude Code 三层 compaction 分析

## 3. 设计讨论过程

### 3.1 分层 vs 单层

历史调研（2026-03-25、2026-04-01）提出了多层方案：micro-compaction（零成本截短）+ auto-compaction（LLM 总结）+ snip（硬截断）。Claude Code 用的就是三层。

用户否决了分层："不需要分层，就一次性压缩好了。"

**原因**：
- 1M context window 下 compaction 触发频率极低（75% 阈值 = 750K tokens，单 agent 18 步很难用到）
- 分层增加代码复杂度但收益不大——micro-compaction 的零成本优势在 1M context 下不重要
- 聚焦点是健壮性和兼容性，不是压缩效率

**结论**：单层 LLM compaction，但必须结构安全。

### 3.2 按消息条数切割 vs 按 Turn 切割

当前 bug 的直接原因是按消息条数切割。一个 batch_execute 产生 1 条 assistant(toolCalls=[5个]) + 5 条 tool response = 6 条消息。keepFrom 按条数回退 6 条，可能正好落在 tool response 中间。

用户确认方向："turn-based compaction，原子单位是完整的工具调用轮次。"

**结论**：消息数组先解析为 Turn 序列，compaction 以 Turn 为单位操作。

### 3.3 验证函数作为最后兜底

即使 turn-based 切割逻辑正确，也加一层验证函数确保 compaction 后结构合法。验证不通过 → 放弃 compaction → 保留原消息。宁可上下文大一点也不 crash。

用户确认。

## 4. 设计方案

### 4.1 Turn 定义

一个 Turn 是消息数组中的最小不可拆分单元：

```
Turn 类型 A — 纯文本回复：
  [assistant(content, no toolCalls)]

Turn 类型 B — 工具调用轮次：
  [assistant(content?, toolCalls=[t1,t2,...tN]), tool(t1), tool(t2), ..., tool(tN)]

Turn 类型 C — 用户/系统注入：
  [user(content)]
```

Turn 的边界规则：
- assistant 消息开始一个新 turn
- assistant 带 toolCalls 时，后续连续 tool 消息属于同一个 turn
- user 消息独立成一个 turn
- system 消息只出现在 messages[0]，不参与 turn 划分

### 4.2 Turn 解析算法

```typescript
interface Turn {
  startIdx: number;  // messages 数组中的起始索引
  endIdx: number;    // 结束索引（exclusive）
  type: "assistant" | "tool_call" | "user";
}

function parseTurns(messages: ChatMessage[]): Turn[] {
  const turns: Turn[] = [];
  let i = messages[0]?.role === "system" ? 1 : 0;  // skip system

  while (i < messages.length) {
    const msg = messages[i];

    if (msg.role === "user") {
      turns.push({ startIdx: i, endIdx: i + 1, type: "user" });
      i++;
    } else if (msg.role === "assistant") {
      const hasToolCalls = msg.toolCalls != null && msg.toolCalls.length > 0;
      if (!hasToolCalls) {
        turns.push({ startIdx: i, endIdx: i + 1, type: "assistant" });
        i++;
      } else {
        // 收集所有后续 tool response
        let j = i + 1;
        while (j < messages.length && messages[j].role === "tool") {
          j++;
        }
        turns.push({ startIdx: i, endIdx: j, type: "tool_call" });
        i = j;
      }
    } else if (msg.role === "tool") {
      // 孤立 tool message — 不应该出现，但防御性处理
      // 向前合并到上一个 turn 或单独成 turn
      turns.push({ startIdx: i, endIdx: i + 1, type: "tool_call" });
      i++;
    } else {
      i++;  // skip unknown
    }
  }
  return turns;
}
```

### 4.3 Compaction 流程

```
输入: messages = [system, user_initial, ...工具调用历史...]
参数: KEEP_RECENT_TURNS = 3, COMPACTION_THRESHOLD = 0.75

1. 检查是否需要 compaction
   - utilization < COMPACTION_THRESHOLD → return（不压缩）
   - summarizer 未配置 → warn + return
   - circuit breaker 已触发 → return

2. 解析 turns
   turns = parseTurns(messages)
   if turns.length < KEEP_RECENT_TURNS + 4 → return（不值得压缩）

3. 确定切分点
   recentTurns = turns.slice(-KEEP_RECENT_TURNS)
   oldTurns = turns.slice(0, turns.length - KEEP_RECENT_TURNS)
   // oldTurns 不含 messages[0](system) 和 messages[1](initial user)
   // 它们是第一个 turn（user_initial）之后、recent 之前的所有 turns

4. 序列化旧 turns 为 LLM 输入
   historyText = serializeTurns(oldTurns, messages)
   // 每个 turn 压缩为一行摘要：
   //   "ASSISTANT [calls: search_online]: ..."
   //   "TOOL(search_online): Found 158 papers..."
   //   "USER: SYSTEM: todo state..."

4.5 Summarizer context window 保护
   summarizerCtx = getContextWindow(summarizer.model, summarizer.baseModel)
   if summarizerCtx != null:
     maxInputTokens = summarizerCtx * 0.8   // 留 20% 给 output
     estimatedTokens ≈ historyText.length / 4  // 粗估 4 chars/token
     if estimatedTokens > maxInputTokens:
       // 从头部截断 oldTurns（最旧的信息价值最低），重新序列化
       while estimatedTokens > maxInputTokens && oldTurns.length > 1:
         oldTurns.shift()
         historyText = serializeTurns(oldTurns, messages)
         estimatedTokens = historyText.length / 4
   else:
     // 获取不到 summarizer context window → warn + 跳过截断
     // 最坏情况 summarizer API 自己报 context exceeded → catch → 保留原消息
     log.warn("Cannot determine summarizer context window, skipping input truncation")

5. 调用 LLM 生成总结
   summary = chatComplete(COMPACTION_PROMPT, historyText, summarizer)
   if summary 为空或比输入更长 → warn + return（compaction 质量不合格）

6. 组装新消息数组
   recentMessages = 从 recentTurns 提取原始 messages
   messages.length = 0
   messages.push(
     originalSystem,          // messages[0]
     originalUserInitial,     // messages[1]
     { role: "assistant", content: "[Context compacted]\n\n" + summary },
     { role: "user", content: "SYSTEM: Earlier history compacted. IDs are exact. Do NOT re-execute completed work." },
     ...recentMessages
   )

7. 结构验证
   error = validateMessageStructure(messages)
   if error != null → 恢复原消息 + warn + circuit breaker 计数++
```

### 4.4 结构验证函数

compaction 后强制执行。检查三家 API 的所有硬约束：

```typescript
function validateMessageStructure(messages: ChatMessage[]): string | null {
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];

    // 规则 1：tool message 必须有前置 assistant+toolCalls 包含对应 toolCallId
    if (msg.role === "tool") {
      const toolCallId = msg.toolCallId;
      // 向前找最近的 assistant
      let found = false;
      for (let j = i - 1; j >= 0; j--) {
        if (messages[j].role === "assistant") {
          const tc = messages[j].toolCalls;
          if (tc?.some(c => c.id === toolCallId)) {
            found = true;
          }
          break;  // 只看最近的 assistant
        }
        if (messages[j].role !== "tool") break;  // 遇到非 tool 也停
      }
      if (!found) {
        return `Orphan tool message at index ${i}: toolCallId="${toolCallId}" has no matching assistant+toolCalls`;
      }
    }

    // 规则 2：assistant+toolCalls 后面必须紧跟所有对应的 tool responses
    if (msg.role === "assistant" && msg.toolCalls != null && msg.toolCalls.length > 0) {
      const expectedIds = new Set(msg.toolCalls.map(c => c.id));
      let j = i + 1;
      while (j < messages.length && messages[j].role === "tool") {
        expectedIds.delete(messages[j].toolCallId);
        j++;
      }
      if (expectedIds.size > 0) {
        return `Assistant at index ${i} has unmatched toolCallIds: ${[...expectedIds].join(", ")}`;
      }
    }

    // 规则 3：不能连续两个 assistant（Anthropic/Gemini 不允许）
    if (i > 0 && msg.role === "assistant" && messages[i - 1].role === "assistant") {
      return `Consecutive assistant messages at index ${i - 1} and ${i}`;
    }

    // 规则 4：不能连续两个 user（Anthropic/Gemini 不允许）
    if (i > 0 && msg.role === "user" && messages[i - 1].role === "user") {
      return `Consecutive user messages at index ${i - 1} and ${i}`;
    }
  }
  return null;  // 合法
}
```

### 4.5 Circuit Breaker

```typescript
// 在 AgentLoop 级别追踪
let compactionFailures = 0;
const MAX_COMPACTION_FAILURES = 3;

// compaction 调用处
if (compactionFailures >= MAX_COMPACTION_FAILURES) {
  log.warn("Compaction circuit breaker open — skipping");
  return;
}

// compaction 失败时
compactionFailures++;

// compaction 成功时
compactionFailures = 0;  // reset
```

### 4.6 Compaction Prompt

沿用当前 prompt（已验证质量可接受），小幅调整：

```
Compress this autonomous research agent's tool-call history into a structured summary.
...（现有 prompt 内容不变）...
```

prompt 不需要改——问题不在总结质量，在消息结构安全。

### 4.7 消息数组备份与恢复

compaction 是 mutate-in-place 操作。验证失败时需要恢复：

```typescript
// 在压缩前 snapshot
const snapshot = messages.map(m => ({ ...m }));

// ... 执行压缩 + 组装 ...

const error = validateMessageStructure(messages);
if (error != null) {
  // 恢复
  messages.length = 0;
  messages.push(...snapshot);
  log.warn({ module: "Compaction" }, `Validation failed: ${error} — reverted`);
  compactionFailures++;
  return;
}
```

## 5. 实施路线图

单批实施，~120 行改动。

### Step 1：添加 `parseTurns` 和 `validateMessageStructure`（~60 行）

- 在 `ContextCompression.ts` 内新增两个函数
- 纯函数，无外部依赖，可独立验证

### Step 2：重写 `compactMessages`（~40 行）

- 用 `parseTurns` 替代当前的 `keepFrom` 条数计算
- 组装逻辑不变（system + user + summary + continue + recent）
- 末尾加 `validateMessageStructure` 检查 + snapshot 恢复

### Step 3：AgentLoop 加 circuit breaker（~20 行）

- `compactionFailures` 计数器在 `runAgentLoop` 作用域内
- 传入 `compactMessages` 的 opts 里

### 验证方式

1. 构造几种边界情况的 messages 数组（batch_execute 5 个 tool_calls、连续 user 注入、空 tool result），手动调用 `parseTurns` + `validateMessageStructure` 确认结果
2. 重跑 DR E2E 测试（之前 crash 的 CRISPR 问题），确认 evaluator 不再 crash
3. 检查日志中 compaction 事件的 turn 计数是否合理

## 6. 开放问题（已解决）

以下三个问题在 2026-04-27 讨论中基于实际 DR 运行数据分析后确认了结论。

### 6.1 KEEP_RECENT_TURNS = 3 是否合适？

**数据**（2026-04-27 DR crash run，7 agents）：

最大 turn 出现在 coordinator step 8：`manage_todo ×5`（5 个并行 tool_calls = 1 assistant + 5 tool responses = 6 条消息）。r1-4 step 16：`read_paper ×4`（5 条消息）。大多数 step 是单 tool call = 2 条消息。

3 turns 的消息条数范围：6 条（3 个单 tool call）到 ~18 条（3 个大 batch）。

**结论：KEEP_RECENT_TURNS = 3，不需要改。** 即使碰到极端情况保留 18 条也完全合理。1M context 下 compaction 本就低频触发，保留多一点没问题。

### 6.2 summary 后角色交替问题

**问题**：compaction 后结构为 `[system, user, assistant(summary), user(继续指令), ...recent]`。如果 recent turns 第一条是 `user`（来自 AgentLoop 的 todo injection），就变成 `user + user` 连续——违反 Anthropic/Gemini 的角色交替要求。

**数据**：AgentLoop 的 `injectTodoReminder` 在每步 LLM 调用前注入 `user` 角色的 todo 状态消息。所以消息序列实际是 `...assistant(step N) → tool(result) → user(todo) → assistant(step N+1)...`。如果 recent 起点正好是 todo injection 消息，就会 user+user。

**结论：组装时检查 recent 第一条角色，动态调整。** 具体实现更新到 §4.3 step 6：

```typescript
const recentMsgs = extractMessages(recentTurns, messages);
const continueText = "SYSTEM: Earlier history compacted. IDs are exact. Do NOT re-execute completed work.";

if (recentMsgs[0]?.role === "user") {
  // 合并继续指令到 recent 的第一条 user 里，避免连续 user
  recentMsgs[0] = { role: "user", content: continueText + "\n\n" + recentMsgs[0].content };
  result = [system, userInitial, summaryAssistant, ...recentMsgs];
} else {
  result = [system, userInitial, summaryAssistant, { role: "user", content: continueText }, ...recentMsgs];
}
```

`validateMessageStructure` 作为兜底仍然检查角色交替。

### 6.3 summarizer 的 context window 问题

**问题**：1M context 下 compaction 触发时，oldTurns 可能包含 500K+ tokens，summarizer 能处理吗？

**数据**：`serializeTurns` 对每条消息做截短（assistant 500 chars, tool 800 chars, user 300 chars）。假设 20 turns × 平均 3 条消息 × 平均 500 chars ≈ 30K chars ≈ ~10K tokens。即使 turns 翻倍到 40 个，也只有 ~20K tokens。

当前 summarizer 是 deepseek-chat（路由到 deepseek-v4-flash，1M context），处理 10-20K tokens 输入毫无压力。

**结论：不是问题。** 当前截短参数已经控制了 summarizer 输入规模，无需调整。
