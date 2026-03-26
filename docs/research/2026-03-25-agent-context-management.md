# Agent Context Management 调研报告

> 调研日期：2026-03-25
> 背景：DR 单次运行 ~60 次 LLM 调用，每次携带完整 history（累积到 20 万+ tokens），总消耗 300-500 万 tokens。需要在编排层做 context 管理降低成本和延迟。

## 业界方案总览

### 1. Tool Result Clearing（最高 ROI）

**来源**：Anthropic Context Engineering Guide

当 tool call 深入 history 后，raw result 变得不必要——只保留有意义的结论。

**我们的场景**：
- `search_online` 返回 200 篇论文完整元数据（~5K tokens）→ 可压缩为 "Found 175 papers, top candidates: [cand-1, cand-5, cand-12]"
- `search_library` 返回 10 个 evidence chunk 全文（~3K tokens）→ 可压缩为 "Found 10 evidence chunks covering [topics]"
- `read_paper` 返回整页内容（~2K tokens/页）→ 已被 agent 消化，后续只需引用

**实现**：在 AgentLoop 中，当 history 中的 tool result 超过 N 步之前，用摘要替换原始结果。

**压缩比**：tool outputs 可达 **10:1 到 20:1**。

### 2. Sub-Agent 隔离（已实现）

**来源**：Anthropic / Claude Code

每个 sub-agent 用独立 context window 工作，返回给 coordinator 的只是 1-2K tokens 的状态摘要（ResearchStatus）。

**我们的状态**：已实现。Coordinator / Research Agent / Evaluator / Writer 各自独立 context。但 agent 内部的多轮 tool calling 仍累积完整 history。

### 3. Sliding Window + Rolling Summarization

**来源**：LangGraph / 业界通用

保留最近 N 轮完整消息，更早的消息用 LLM 摘要替换。

**LangGraph 实现**：
- `trim_messages()` 函数做滑动窗口裁剪
- 独立 summarization node 周期性压缩
- 摘要作为 system prompt 前缀注入

**适用于我们**：Research Agent 平均 8-12 步，保留最近 3 轮完整结果 + 之前的摘要。

### 4. Anchored Iterative Summarization（最佳质量）

**来源**：Factory.ai / Zylos Research

不重新生成完整摘要，而是只摘要新淘汰的消息段，合并到持久状态中。

结构化为四个字段：
- **intent**：当前研究目标
- **changes_made**：已完成的操作
- **decisions_taken**：关键决策
- **next_steps**：待办

**评测结果**：在 36,000 个真实工程 session 中，准确度 4.04/5（vs Anthropic 3.74, OpenAI 3.43）。

### 5. Provider-Native Compaction

**来源**：Anthropic Compaction API (`compact-2026-01-12`)

API 层面自动压缩——检测到 input tokens 超过阈值时，生成 compaction block 替换旧消息。

**触发机制**：
- `trigger_tokens`: 可配置阈值（推荐 context 的 70%）
- `context_preservation`: "auto" | "summarize" | "trim"
- 返回 `compaction` block 包含摘要

**限制**：只支持 Claude 模型。我们的 DR 用 Gemini，无法直接使用。但可以参考其机制自建。

### 6. Prompt Prefix Caching

**来源**：OpenAI Codex / Gemini Context Caching

system prompt + tool definitions 在多次调用间保持一致 → 命中 prefix cache → 缓存价格 1/4。

**OpenAI Codex 的做法**：
> "System instructions, tool definitions, sandbox configuration, and environment context are kept identical and consistently ordered between requests to preserve long, stable prompt prefixes."

**我们的场景**：
- System prompt (~2K tokens) + 12 个 tool definitions (~4K tokens) 每次都重复发送
- Gemini 的 context caching API 可以缓存这部分，后续调用只发增量

## 压缩比参考（生产环境）

| 内容类型 | 压缩比 | 策略 |
|----------|--------|------|
| System prompt + Tools | 不压缩 | 保持稳定以命中 prefix cache |
| 最近 3 轮消息 | 不压缩 | 保留完整上下文 |
| 旧 tool results | 10:1 ~ 20:1 | 只保留结论 |
| 旧对话历史 | 3:1 ~ 5:1 | 摘要替换 |

**触发阈值**：context 使用率超过 70% 时触发压缩。

## 推荐实施路径

### Phase 1: Tool Result Truncation（最简、最高 ROI）

在 AgentLoop 中，对超过 `keepRecentN` 步之前的 tool result，截断为固定长度摘要：

```typescript
// AgentLoop.ts
const KEEP_RECENT = 3; // 保留最近 3 轮完整结果
const MAX_OLD_RESULT_CHARS = 200;

function compactHistory(messages: ChatMessage[]): ChatMessage[] {
  const toolResults = messages.filter(m => m.role === "tool");
  const recentCutoff = toolResults.length - KEEP_RECENT;

  return messages.map((msg, i) => {
    if (msg.role !== "tool") return msg;
    const toolIndex = toolResults.indexOf(msg);
    if (toolIndex < recentCutoff && msg.content.length > MAX_OLD_RESULT_CHARS) {
      return { ...msg, content: msg.content.slice(0, MAX_OLD_RESULT_CHARS) + "... [truncated]" };
    }
    return msg;
  });
}
```

**预估效果**：单 agent 从 ~150K tokens 降到 ~40K tokens（~73% 减少）。

### Phase 2: Gemini Context Caching

利用 Gemini 的 `cachedContent` API 缓存 system prompt + tool definitions：

```typescript
// 创建一次缓存
const cache = await ai.caches.create({
  model: "gemini-3.1-pro-preview",
  contents: [{ role: "user", parts: [{ text: systemPrompt }] }],
  tools: toolDefinitions,
  ttl: "3600s", // 1 小时
});

// 后续调用引用缓存
const response = await ai.models.generateContent({
  model: "gemini-3.1-pro-preview",
  cachedContent: cache.name,
  contents: newMessages, // 只发增量
});
```

**预估效果**：~6K tokens 的 system+tools 不再重复计费，且缓存价格 1/4。

### Phase 3: Anchored Summarization

对长 history agent（>8 步），引入结构化摘要：

```typescript
interface AgentState {
  intent: string;
  papersFound: string[];
  keyFindings: string[];
  nextSteps: string[];
}

// 每 N 步更新一次 state，旧消息用 state 替换
```

**预估效果**：再降 50%+ tokens，但需要额外 LLM 调用做摘要。

## 关键数据

- **Context drift 是首因**：2025 年 65% 的企业 AI 失败归因于 context drift，不是 context 用尽
- **复合失败**：每步 95% 可靠性，20 步后成功率只有 36%
- **Claude Code 压缩比**：150K → 25K（83% 减少，6x 压缩）
- **ACON 框架**：26-54% peak token 减少，95%+ 任务准确率

## 现成框架/库 对比

### 可直接用的库

| 库 | 语言 | 核心机制 | 适用性 |
|---|------|---------|--------|
| **Vercel AI SDK 6** `prepareStep` | TS | callback 在每步前压缩 messages，保留 system + 最近 N 条 | ⭐⭐⭐ 如果我们迁移到 AI SDK |
| **OpenAI Agents SDK** Session Memory | Python | TrimmingSession (drop old) + SummarizingSession (LLM 摘要) | ⭐⭐ Python only，但设计值得参考 |
| **LangChain Deep Agents** | Python | tool result > 20K tokens → 落盘 + 文件引用；context > 85% → 输入裁剪 → 摘要 | ⭐⭐ Python only |
| **Mastra** | TS | Observational Memory：后台 agent 压缩旧消息为 dense observations | ⭐⭐ 框架锁定太重 |
| **slimcontext** (npm) | TS | token-aware trimming + 可选 LLM summarization，框架无关 | ⭐⭐⭐ 轻量可嵌入 |

### 设计模式对比（不依赖特定框架）

#### 模式 A: Sliding Window（Vercel AI SDK / OpenAI TrimmingSession）

```
保留 system prompt + 最近 N 条消息，丢弃更早的。
零 LLM 调用，零延迟，确定性。
缺点：长程上下文完全丢失。
```

**OpenAI 实现细节**：
- 一个 "turn" = 一条 user message + 后续所有 assistant/tool 消息
- `max_turns=3` → 保留最近 3 个完整 turn
- Tool results 随所属 turn 一起保留或丢弃

**Vercel AI SDK 实现**：
```typescript
prepareStep: async ({ messages }) => {
  if (messages.length > 20) {
    return { messages: [messages[0], ...messages.slice(-10)] };
  }
  return {};
}
```

#### 模式 B: Tool Result Offloading（LangChain Deep Agents）

```
tool result > 20K tokens → 写入文件系统，context 中替换为文件路径 + 前 10 行预览。
context > 85% capacity → 旧的 write/edit tool 输入也替换为文件指针。
仅当 offloading 不够时才触发 LLM summarization。
```

**三级递进**：
1. 大 tool result 落盘（持续执行）
2. 旧 tool input 落盘（85% 阈值）
3. LLM 摘要（offloading 仍不够时）

#### 模式 C: LLM Summarization（OpenAI SummarizingSession）

```
user turn 数超过 context_limit → 触发摘要。
保留最近 keep_last_n_turns 条完整，更早的压缩为一对 user+assistant 摘要消息。
```

**关键配置**：
| 参数 | 含义 | 推荐值 |
|------|------|--------|
| `context_limit` | 触发摘要的 turn 数 | 6-8（DR agent ~8 步） |
| `keep_last_n_turns` | 保留完整的最近 turn 数 | 2-3 |
| `tool_trim_limit` | tool output 截断长度 | 600 chars |
| `max_tokens` (摘要) | 摘要输出上限 | 400 tokens |

**摘要 prompt 要点**（来自 OpenAI LLMSummarizer）：
- 矛盾检查：新信息 > 旧信息
- 时间排序：最近更新优先
- 幻觉控制：不确定标记为 "UNVERIFIED"
- 结构化输出：Product / Issue / Steps Tried / Timeline / Tool Insights / Status / Next Steps

#### 模式 D: Anchored Iterative（Factory.ai）

```
不重建完整摘要，只摘要新淘汰的消息段，合并到持久 anchor state。
Anchor 结构：intent + changes_made + decisions_taken + next_steps。
```

准确度 4.04/5（vs Anthropic 3.74, OpenAI 3.43）。

## 我们的推荐方案

**不用框架，参考 OpenAI Agents SDK 的分层模式，自建轻量实现。**

理由：
1. 我们已有自建的 AgentLoop，嵌入外部框架改动太大
2. OpenAI 的 TrimmingSession + SummarizingSession 设计最清晰，且分离关注点
3. 我们已实现 Phase 1（tool result truncation），只需再加 Phase 2/3

### 具体实施

**Phase 1（已完成，需修正）: Tool-Aware Result Compression**

当前实现按"第几轮"一刀切截断到 300 chars，问题是 `read_paper` 的内容被截断后 agent 等于白读。

应改为**按 tool name 分策略压缩**：

| Tool | 旧结果压缩策略 | 保留字段 | 理由 |
|------|--------------|---------|------|
| `search_online` | 激进截断 | top 10 titles + candidateIds | 选择完就没用，200 篇元数据浪费 |
| `search_library` | 中等压缩 | objectId + paperId + score + content 首句 | 引用溯源需要 IDs |
| `read_paper` | **不截断**，或 LLM 摘要 | 全文或摘要 | 核心研究成果，截断等于白读 |
| `get_paper_details` | 不截断 | 全部 | 体积小（~200 tokens），全保留 |
| `ingest_papers` | 激进截断 | "Ingested N/M papers" | 过程信息 |
| `get_corpus_overview` | 不截断 | 全部 | 体积小，决策依据 |
| `get_references` / `find_similar` | 中等压缩 | top 10 titles + candidateIds | 同 search_online |
| `report_status` / `report_evaluation` | 不截断 | 全部 | terminal tool，必须保留 |

实现方式：`compactMessages` 根据 `msg.name`（tool name）选择不同策略，而非统一截断。

**Phase 2: Sliding Window per Agent**
- 在 `compactMessages` 中，当 messages > 20 条时，保留 system + user + 最近 10 条
- 零 LLM 调用，零延迟
- 参考 Vercel AI SDK `prepareStep` 模式
- 注意：Phase 1 的 tool-aware 压缩优先于 sliding window，两者配合使用

**Phase 3: Gemini Context Caching**
- system prompt + tool definitions 缓存（~6K tokens 不重复计费）
- Gemini `cachedContent` API

**Phase 4（可选）: LLM Summarization for read_paper**
- 仅对 `read_paper` 的旧结果做 LLM 摘要（其他 tool 用 Phase 1 的规则型压缩即可）
- 摘要 prompt："Summarize the key findings, methods, and data from this paper excerpt in 200 words"
- 保留原始 paperIds 用于引用
- 额外成本：1 次 flash 调用 ~0.01 USD / 篇
- 触发条件：agent step > 6 且 read_paper 结果 > 3 条未压缩

## 参考资料

- [Anthropic: Effective Context Engineering for AI Agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- [Anthropic: Compaction API Docs](https://platform.claude.com/docs/en/build-with-claude/compaction)
- [Factory.ai: The Context Window Problem](https://factory.ai/news/context-window-problem)
- [Factory.ai: Compressing Context](https://factory.ai/news/compressing-context)
- [Zylos: AI Agent Context Compression Strategies](https://zylos.ai/research/2026-02-28-ai-agent-context-compression-strategies)
- [LangGraph: Memory Overview](https://docs.langchain.com/oss/python/langgraph/memory)
- [LangChain: Context Management for Deep Agents](https://blog.langchain.com/context-management-for-deepagents/)
- [OpenAI: Deep Research API](https://developers.openai.com/api/docs/guides/deep-research)
- [OpenAI: Session Memory Management (Agents SDK)](https://developers.openai.com/cookbook/examples/agents_sdk/session_memory)
- [OpenAI: Prompt Caching 201](https://developers.openai.com/cookbook/examples/prompt_caching_201)
- [Vercel AI SDK 6: Agent Loop Control](https://ai-sdk.dev/docs/agents/loop-control)
- [Mastra: Agent Memory](https://mastra.ai/docs/agents/agent-memory)
- [Phil Schmid: Context Engineering Part 2](https://www.philschmid.de/context-engineering-part-2)
