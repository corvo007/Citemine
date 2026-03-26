# Deep Research Agent 行为优化调研报告

> 调研日期：2026-03-25
> 背景：DR 首次端到端测试暴露 agent 行为问题——重复搜索、过度入库、不主动终止、token 浪费。调研业界方案形成改进计划。

## 我们的问题

从 Round 9 测试日志提取的 agent 行为模式：

| 问题 | 表现 | 影响 |
|------|------|------|
| 反复搜索同主题 | agent-r1-2 做了 8 次 search_library | 浪费 steps + tokens |
| search_online 返回过多 | 每次 200 篇论文元数据灌入 history | ~5K tokens/次，累积 |
| 不主动 report_status | r1-2、r1-4 以 no_tools 退出 | 丢失结构化总结 |
| 搜了不入库 | r1-4 找到 200 篇但 0 入库 | 子问题无证据覆盖 |
| 重复读同一论文 | r1-2 读 366kta 三次 | token 浪费 |
| Coordinator 重复工作 | retry 后重做一遍 | 200s + tokens 浪费 |

## 业界方案调研

### 1. Anthropic Multi-Agent Research System

**架构**：Lead Researcher（Opus 4）+ 3-5 Subagents（Sonnet 4）并行。

**关键设计**：
- **Scaling rules in prompts**：简单问题 1 agent / 3-10 tool calls，对比类 2-4 agents / 10-15 calls，复杂研究 10+ agents
- **Task boundaries**：每个 subagent 需要 objective + output format + tool guidance + clear boundaries
- **Sub-agent pruning**：完成后 prune 研究结果去掉无关 tokens，只返回摘要
- **Source quality heuristics**：prompt 层面偏好权威来源（学术 PDF > SEO 内容）
- **Token baseline**：multi-agent 用量是 chat 的 ~15x，single-agent 是 ~4x

**对我们的启发**：
- 明确每个 agent 的 tool call 预算（maxSteps 已有，但 prompt 里没告知模型）
- Sub-agent 返回给 evaluator 的结果需要 prune

### 2. LangChain Open Deep Research

**架构**：Supervisor → Sub-agents（tool-calling loop）→ Final Report。

**关键设计**：
- **MAX_WEB_RESEARCH_LOOPS = 3**：硬编码每个 sub-agent 最多 3 轮搜索
- **Sub-agent pruning**：完成后做一次 LLM call 写详细答案 + 引用来源，pruned 后返回
- **Configurable 一切**：search provider、loop 次数、model 都可配置

**对我们的启发**：
- 搜索轮次需要硬限制（目前 maxSteps=15 太多，搜索实际只需 1-2 轮）
- "研究完毕 → 写答案 → 返回摘要"的模式值得参考

### 3. Step-DeepResearch（阶跃星辰）

**架构**：单 agent ReAct loop，batch_web_surfer + todo + shell。

**关键设计**：

**Context 压缩三件套**：
1. **Far-end Truncation**：移除早期非关键交互
2. **Result Folding**：用占位符替换冗长的 tool output
3. **Reference-Preserving Summarization**：压缩时保留原始链接和引用标记

**停止条件**：
- 设定 tool call 和 token 总预算
- 监控 context window 使用率，接近阈值时触发干预
- 搜索结果缓存——相同查询直接复用

**来源权威性**：
- 600+ 核心权威站点索引（Curated Authority Indexing）
- 段落级粒度索引（2000 万条目）
- Authority-Aware Ranking：语义相关度相近时优先选权威来源

**对我们的启发**：
- Result Folding 就是我们已实现的 tool result truncation
- 需要搜索结果缓存防止重复查询
- 段落级 authority ranking 对学术场景很适合（journal tier 就是 authority signal）

### 4. Loop 防护通用模式

**来源**：多篇工程博客 + Letta V1 架构

| 机制 | 描述 | 我们的状态 |
|------|------|-----------|
| Max iteration limit | 硬性步数上限 | ✅ 已有 maxSteps |
| Repetitive output detection | 检测重复 tool call | ❌ 未实现 |
| Resource usage monitor | 追踪 token / API 调用数 | ✅ 刚加了 AgentLoopStats |
| Semantic completion check | 程序化验证是否达成目标 | ❌ 未实现 |
| Forced termination on budget | 超预算强制结束 | ❌ 未实现 |
| Reason-before-action | 每次 tool call 前要求解释 | ❌ 未通过 prompt 强制 |

### 5. 搜索策略优化（RL-based）

**来源**：Survey of LLM-based Deep Search Agents (arXiv 2508.05668)

学术界正在用 RL 优化搜索策略，reward function 包括：
- **核心**：答案正确性 + 格式合规
- **效率**：搜索轮次、计算成本（惩罚过多搜索）
- **质量**：证据质量、多样性、检索增益
- **惩罚**：冗余、长度

**实际可操作的**（不需要 RL 训练）：
- Prompt 层面的搜索策略指导（"先搜 1 轮广泛搜索，再根据 gap 做 1 轮定向搜索"）
- Redundancy penalty 通过代码实现（检测重复 tool call + 重复查询词）

## 改进方案

按优先级排序：

### P0: Agent Prompt 重写（最高 ROI，零代码改动）

当前 prompt 太泛，模型不知何时该搜、何时该停。改为：

```
## Research Protocol
1. search_library ONCE to assess existing coverage
2. search_online ONCE with 3-5 targeted queries (max 30 results)
3. ingest_papers for top 5-7 most relevant candidates
4. search_library again to verify ingested content covers your sub-question
5. If gaps remain, do ONE more targeted search_online
6. Call report_status with your findings — this is MANDATORY

Budget: You have at most 8 tool calls. Use them wisely.
Do NOT call search_library more than 3 times.
Do NOT call search_online more than 2 times.
You MUST end by calling report_status.
```

### P1: search_online 结果上限

当前 `search_online` 返回 200 篇。对 DR agent 来说 top 20-30 够了（LLM 选择 + journal quality 过滤后只入库 5-10 篇）。

```typescript
// Tools.ts: search_online 执行时
const DR_MAX_SEARCH_RESULTS = 30;
const candidates = await searchOnly(queries, DR_MAX_SEARCH_RESULTS, ...);
```

### P2: 重复检测 + 强制终止

```typescript
// AgentLoop.ts
const recentToolCalls = new Set<string>();

for (const call of resp.toolCalls) {
  const sig = `${call.name}:${call.arguments}`;
  if (recentToolCalls.has(sig)) {
    result = "ERROR: You already made this exact call. Try a different approach or report your findings.";
    continue;
  }
  recentToolCalls.add(sig);
}

// 最后一步强制 terminal tool
if (step === maxSteps - 2 && !terminalTools.some(t => recentToolCalls.has(t))) {
  // 注入提醒
  messages.push({ role: "user", content: "SYSTEM: You have 1 step remaining. You MUST call report_status now." });
}
```

### P3: Sub-agent 结果 Pruning

Research Agent 完成后，返回给 Evaluator 的 `ResearchStatus` 只有摘要。但 Evaluator 的 `search_library` 仍然搜索 agent 入库的全部 chunks。

可以在 agent 完成时生成一个 "research digest"：关键发现 + 引用 paperIds，Evaluator 先看 digest 再按需深入。

### P4: 搜索结果缓存

相同查询词 → 直接返回缓存结果，不重新调 API。

```typescript
// CandidateCache 扩展
const queryCache = new Map<string, SearchCandidate[]>();
const cacheKey = queries.sort().join("|");
if (queryCache.has(cacheKey)) return queryCache.get(cacheKey)!;
```

### P5: Token Budget 强制

```typescript
// AgentLoop.ts
const TOKEN_BUDGET = 500_000; // 50 万 tokens 上限
if (stats.totalInputTokens + stats.totalOutputTokens > TOKEN_BUDGET) {
  console.warn(`[AgentLoop] ${ctx.agentId} exceeded token budget`);
  // 强制进入最后一步
}
```

## 预期效果

| 改进 | Token 减少 | 耗时减少 | 实施成本 |
|------|-----------|---------|---------|
| P0 Prompt 重写 | ~40% | ~30% | 低（改 prompt 文件） |
| P1 search 结果上限 | ~20% | ~10% | 低（改 1 行代码） |
| P2 重复检测 | ~15% | ~20% | 中（改 AgentLoop） |
| P3 结果 pruning | ~10% | 无 | 中（改 ResearchAgent） |
| P4 搜索缓存 | ~5% | ~15% | 低（改 Tools.ts） |
| P5 Token budget | 硬性兜底 | 硬性兜底 | 低（改 AgentLoop） |
| 已实现: Tool result truncation | ~30% | 无 | ✅ 已完成 |

合计预估：token 消耗降低 **60-70%**，耗时降低 **40-50%**。

## 参考资料

- [Anthropic: How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- [LangChain: Open Deep Research](https://github.com/langchain-ai/open_deep_research)
- [Step-DeepResearch Technical Report](https://arxiv.org/html/2512.20491v1)
- [A Survey of LLM-based Deep Search Agents](https://arxiv.org/html/2508.05668v3)
- [Deep Research Agents: A Systematic Examination And Roadmap](https://arxiv.org/html/2506.18096v2)
- [Anthropic: Effective Context Engineering for AI Agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- [Letta V1: Rearchitecting the Agent Loop](https://www.letta.com/blog/letta-v1-agent)
- [Braintrust: The Canonical Agent Architecture](https://www.braintrust.dev/blog/agent-while-loop)
- [Zylos: AI Agent Context Compression Strategies](https://zylos.ai/research/2026-02-28-ai-agent-context-compression-strategies)
