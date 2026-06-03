# injectTodoReminder Mutation Bug：一行修复，成本 -83%

> 日期：2026-04-28 ~ 2026-04-29
> Session：`bd2d34fd`（148 turns，跨 15.5 小时）
> Commit：`220dce4` (feat(dr): Writer Pipeline v2 — 本 session 所有改动的合并提交)
> 状态：已修复并验证（两轮 E2E 测试）
> 后续调查：[`2026-04-30-cache-hit-rate-investigation.md`](./2026-04-30-cache-hit-rate-investigation.md)（80% → 为什么不能更高）

## 1. 问题定义

DR pipeline 每次运行成本 ¥7，13M input tokens 中 cache hit rate 仅 ~40%。按 DeepSeek 定价，cache miss input 占总成本 95%（¥6.56/¥6.95）。如果 cache hit 从 40% 提到 80%，成本直降一半以上。

**核心疑问**：agent loop 每一步发送的 messages 数组，前 N-1 步的内容和上一次请求完全相同——理论上应该是 100% prefix cache hit。40% 说明有东西在**破坏前缀匹配**。

## 2. 根因发现

### 2.1 头号杀手：`injectTodoReminder` 中间位置原地修改

`AgentLoop.ts` 的 `injectTodoReminder()` 在对话历史**中间**找到已有的 todo reminder 消息，然后**原地替换**：

```ts
// 修复前（220dce4~1）— AgentLoop.ts L614-625
function injectTodoReminder(messages: ChatMessage[], todoMsg: string): void {
  const TAG = "SYSTEM: Todo Status";
  // Find existing todo reminder to update in-place
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg != null && msg.role === "user" && typeof msg.content === "string" && msg.content.startsWith(TAG)) {
      messages[i] = { role: "user", content: `${TAG}\n${todoMsg}` };  // ← 原地修改
      return;
    }
  }
  messages.push({ role: "user", content: `${TAG}\n${todoMsg}` });
}
```

DeepSeek 的 prefix cache 是**字节级精确前缀匹配**——修改 `messages[i]` 后，从 index `i` 往后的**所有 tokens 全部 cache miss**。

### 2.2 讽刺的注释

这段代码的原始注释写的是 `"in-place for prefix cache stability"`——**意图完全正确，效果完全相反**。作者的心智模型是"同一位置更新比追加新消息更稳定"，但 prefix cache 的实际语义是：**前缀不变 = cache hit，前缀任何一个字节变了 = 该位置之后全部 miss**。原地修改恰恰是最大的 cache 破坏者。

### 2.3 影响范围

这个 mutation 发生在**每个 agent 的每次 todo 状态变化时**——coordinator、8 个 researchers、evaluator、10 个 section writers、reviewer，**全部中招**。

一个 18 步的 researcher agent，todo reminder 在 index 2 附近，每一步只有 system prompt + initial user message（~3-5K tokens）能命中 cache，后面 50-90K tokens 的对话历史每次都重新计费。聚合下来就是 ~40% 的 cache hit rate——那 40% 基本就是不变的 system prompt 部分。

## 3. 修复

### 3.1 核心改动：in-place mutation → append-only

```ts
// 修复后（220dce4）— AgentLoop.ts L680-685
/** Append todo status as a new tail message — never mutate earlier messages.
 *  DeepSeek prefix cache is exact-match: mutating messages[i] invalidates all tokens from i onward.
 *  Caller already deduplicates via lastTodoStateKey — this is only called when state changed. */
function injectTodoReminder(messages: ChatMessage[], todoMsg: string): void {
  messages.push({ role: "user", content: `SYSTEM: Todo Status\n${todoMsg}` });
}
```

### 3.2 去重优化

讨论中发现：如果 todo 状态没变，不需要重新注入。外层调用处已有 `lastTodoStateKey` 做变化检测（跟踪 `budgetTier + stuck items + todo status`），只在状态实际变化时才调用 `injectTodoReminder`。因此函数内部简化为纯 append，不需要额外去重。

### 3.3 累积代价分析

改成 append-only 后，每次 todo 状态变化会追加一条新 user 消息（~300 tokens），不会替换旧的。

- 一个 18 步的 researcher，todo 状态变化约 5-8 次（plan 一次 + 每个 check 一次），累积 ~2K tokens
- 旧方式：mutation 破坏 cache → 每步 50-90K tokens cache miss
- 新方式：多 2K tokens 累积 → 但前面全部 cache hit

**量级差 10 倍以上，完全值得。**

## 4. 验证结果

修复在 04-28 夜间实施，同 session 内进行了两轮 E2E 测试。所有改动合并为 `220dce4`。

### 4.1 第一轮测试（turn 55-71）：Cache fix 生效，但暴露 prose 提取 bug

| 指标 | 修复前 | 第一轮测试 | 变化 |
|------|--------|-----------|------|
| Cache hit rate | ~40% (33-42%) | **81.5%** | **+40pp** |
| Cache miss input | 6.56M tokens | **0.94M tokens** | **-86%** |
| 单次 DR 成本 | ¥7（crash 未完成） | **¥1.17（完成）** | **-83%** |
| 报告字数 | — | 6,289 | — |
| 空 section | — | **6/11** | prose 提取 bug |

**Cache 改善立竿见影**——turn 57 就看到第一批数据：r1-1 cache hit 77%，r1-2 hit 87%。但 6/11 section prose 丢失：`summaryPrompt` 的 "OVERRIDE... Write a brief HANDOFF NOTE" 指令太强，部分 section writer 在 summary step 只输出了 handoff 而非 prose（turn 65-68）。

**每个 researcher 的 cache hit 跃升**（turn 59 实时数据）：

| Agent | 修复前 | 修复后 | 变化 |
|-------|--------|--------|------|
| coordinator | 65% | **72%** | +7pp |
| R1-1 | 31% | **77%** | +46pp |
| R1-2 | 29% | **87%** | +58pp |
| R1-3 | 25% | **88%** | +63pp |
| R1-4 | 16% | **77%** | +61pp |
| R1-5 | 33% | **90%** | +57pp |
| R1-6 | 22% | **77%** | +55pp |
| R1-7 | 32% | **80%** | +48pp |
| evaluator | ~20% | **82%** | +62pp |

### 4.2 第二轮测试（turn 96-112）：全部修复后

修复了 prose step、事件重命名、handoff 简化等问题后重跑（§5 详述）：

| 指标 | 修复前 | 第一轮 | **第二轮** |
|------|--------|--------|-----------|
| Cache hit | ~40% | 81.5% | **82%** |
| 成本 | ¥7（crash） | ¥1.17 | **~¥2.5** |
| 字数 | — | 6,289 | **12,482** |
| 引用 | — | 38 [N] | **69 [N]** |
| 空 section | — | 6/11 | **0/12** |
| Handoff 泄露 | 1 处 | 0 | **0** |

成本从 ¥1.17 涨到 ¥2.5 是因为内容翻倍（12,482 vs 6,289 词），cache hit 维持 82%。**性价比最优点是第二轮：¥2.5 获得完整的 12K 词、69 引用、4 表格的高质量综述。**

## 5. 同 Session 级联改进

Cache fix 是这个 15.5 小时 session 的起点。每个修复暴露下一个问题，形成连锁反应：

```
cache fix (turn 36-42) → 第一轮测试暴露 prose 丢失 (turn 64-68)
  → prose step 机制 (turn 73-74) → 事件名混淆阻碍调试 (turn 69)
    → 事件重命名 (turn 72) → handoff 泄露排查 (turn 43-54)
      → handoff free-text 简化 (turn 103-111) → section-to-section handoff (turn 111)
        → maxSteps 路径缺 summary step (turn 125) → code review 12 项修复 (turn 131)
          → prefix cache 调研 (turn 84) → read_paper 限页 (turn 86)
            → user message 前缀重排 (turn 88) → evidence audit 指标修正 (turn 136)
```

### 5.1 Prose Step 机制（turn 65-74，教训 #53）

第一轮测试 6/11 section 空：`summaryPrompt` 的 "Write HANDOFF NOTE" 太强，6 个 section 只输出了 handoff 而非 prose。根因：DeepSeek 在 tool-calling steps 的 content 经常为空，prose 从未被生成到 content 里，summary step 是唯一的文本输出机会——但被改成只要 handoff 了。

修法：新增 `preSummaryPrompt` 选项，在 todo-complete 后、summary step 之前插入一步显式要求输出 prose。section writer 完成流程变为三步：tool-calling → **prose step** → summary step。条件触发：如果 messages 中已有 >500 chars + `## ` 的 assistant content 则跳过（turn 123）。

### 5.2 Handoff 泄露与分离（turn 43-54）

Section writer 的 `lastResponse.text` 在 `todo_complete` 路径下指向 summary step 的输出，而 summary step 的行为不可预测。修法：prose 从 messages 数组提取（longest match），handoff 从 `lastResponse.text` 单独提取。

### 5.3 事件重命名（turn 69-72，教训 #51）

排查 prose 丢失时发现 `dr_agent_thinking` 实际传的是 `content`（正式输出），`dr_agent_reasoning` 才是 thinking——命名直接导致分析误判。改为 `dr_agent_text`（content）+ `dr_agent_thinking`（reasoning）。

### 5.4 Handoff Free-text 简化（turn 103-111，教训 #52）

全面梳理 6 个 handoff 节点后发现：`buildWriterHandoff` 把 evaluator 的 rich free-text 解构成 `conflicts[]`/`weakAreas[]` 再拼回文本，信息大量丢失（叙事建议、信心评估、跨主题关联全没了）。

修法：`WriterHandoff` 从 7 个结构化字段简化为 `researchSummaries[]`（原文）+ `evaluatorAssessment`（原文）+ `corpusOverview`（代码计算）。**核心原则：结构化只用于代码控制流（布尔决策、任务路由），LLM-to-LLM 通信全部 free-text。**

同时新增：Coordinator handoff 传给 Researchers（+5 行）、Section-to-section handoff 传递（+10 行）。

### 5.5 Prefix Cache 调研（turn 81-84）

用户要求看 Anthropic 和其他大厂的做法。关键发现：

| | DeepSeek | OpenAI | Anthropic |
|---|---|---|---|
| 机制 | 自动前缀匹配 | 自动前缀匹配 | **手动标记 breakpoint**（最多 4 个） |
| 最小 token | 64 | 1,024 | 1,024 |
| 写入成本 | 无 | 无 | $3.75/M |
| 控制力 | 最低 | 中 | 最高 |

arXiv:2601.06007 "Don't Break the Cache" 验证了我们的修复方向。论文最佳 cost saving 79-89%，我们的 83% 在这个范围内。

### 5.6 其他增量优化（turn 85-88）

- **read_paper 限页**（turn 86）：每次最多 3 页（~6K tokens），强制要求 `startPage`/`endPage`。第二轮测试验证生效。
- **User message 前缀重排**（turn 88）：section writer 的 user message 把稳定部分（Research Question + Context + Reminder）放前面，变化部分（Outline + Task + Previously Written）放后面。跨 section 共享 ~200-300 tokens 缓存前缀，收益小但零成本。
- **tools 定义**（turn 89）：确认 OpenAI 协议下 `tools` 参数已在 API 层面序列化到可缓存前缀，无需嵌入 system prompt。

### 5.7 Code Review 修复（turn 126-131）

3 个 reviewer agents 并行审查，发现 12 个问题全部修复：maxSteps summary 缺 `messages.push` + 缺 compaction（bug）、`batch_execute` description/Zod 不一致、revision/reviewer prompt 的 "(Author, Year)" 过时引用格式、`alreadyHasProse` 误判风险、`read_paper` 参数绕过、AgentLoop 三处重复代码提取为 `runNoToolsStep` 辅助函数（749→709 行）。

### 5.8 maxSteps Summary Step（turn 125）

4/8 researcher 的 handoff 是空的——不是 prompt 问题，而是 `max_steps` 退出路径根本不跑 summary step。修复后 maxSteps 路径也执行 summary。

### 5.9 Evidence Audit 指标（turn 133-136）

audit 报告 "coverage 23%"（69/301）是误导——301 是跨 library 搜索命中的去重 paperId，实际 DR library 只有 85 篇，真实覆盖率 **81%**（69/85）。修正 audit 分母逻辑，CRITICAL 判断改为绝对数量（`citedPapers < 5`）。

### 5.10 教训 #55：不在当前 prompt 里剧透后续步骤（turn 54）

Section writer 的 system prompt 曾包含 "You will be asked for a handoff note in a SEPARATE step"，结果模型在 prose step 就输出了 handoff note。修法：后续步骤的指令只在执行时注入，system prompt 不提及其存在。

## 6. 后续调查

修复后 cache hit 稳定在 ~80%，但没有达到 Claude Code 的 95%+。04-30 session 进行了深度排查（详见 [`2026-04-30-cache-hit-rate-investigation.md`](./2026-04-30-cache-hit-rate-investigation.md)），发现：

- **~5-8% 是架构性上限**：DR 的 tool result 体积是 Claude Code 的 5-10x（p50 7.7K vs ~1K tokens），每次注入新 tool result 都会产生 cache dip
- **~7-10% 来自 HTML 管线 bug**：4.1% 的 chunks 持有 36.8% 的总内容（最大 148K tokens），`convertToContentRegions` 无 MAX_REGION_CHARS 上限 + `isNonEvidenceSection` 未检查 caption + Harvard ref pattern 未覆盖

## 7. 提炼的架构教训

此事件直接产生了 5 条架构教训（#50-#54），记录在 `docs/architecture-lessons.md`：

| # | 教训 | 核心规则 |
|---|------|---------|
| **50** | 绝对不修改历史消息 | Agent loop 的 messages 数组是 append-only。需要更新的信息 append 到末尾，绝不修改 messages[0..n-1] |
| **51** | 事件命名必须匹配实际语义 | `dr_agent_thinking` 实际携带 content 而非 thinking → 改为 `dr_agent_text` + `dr_agent_thinking` |
| **52** | LLM-to-LLM 通信用 free-text | Agent 之间传递信息，消费者是 LLM → 传原文；消费者是代码 → 结构化字段 |
| **53** | Prose 输出必须有显式步骤 | 不依赖"碰巧在最后一步输出了 prose"，用显式 prompt step 触发 |
| **54** | Prefix cache 优化优先级 | 不改历史 > 静态前置 > 减 token > 保工具定义顺序 |

## 8. 方法论反思

### 8.1 "意图正确但效果相反"的 Bug 模式

这类 bug 最隐蔽：代码注释清楚解释了意图（"for prefix cache stability"），通过 code review 时每个 reviewer 都会点头认同。但意图基于的**心智模型**是错的（"原地更新 = 稳定" vs 实际的 "精确前缀匹配 = 任何修改都是破坏"）。

检测方法：**不看注释，看行为**。`messages[i] = ...`（i < length-1）在 prefix cache 语境下就是红旗，不管注释怎么写。

### 8.2 成本归因的重要性

问题能被发现，前提是 DeepSeek API 返回了 per-request 的 `cached_tokens` 字段，我们在 trace events 中记录了它。如果只看总成本（¥7）而不拆解到 cache hit/miss 比例，永远不会意识到 60% 的 input tokens 在白白重复计费。

**可观测性先于优化**：先能量化每一步的 cache hit，才能定位哪一步在破坏 cache。

### 8.3 一行修复的前提

"一行代码省 83% 成本"听起来像偶然的运气，但前提是：
1. DeepSeek API 暴露了 `cached_tokens` 指标（可观测性）
2. 我们在 trace events 中持久化了它（数据收集）
3. 分析时能按 agent/step 分解成本（归因能力）
4. 理解了 prefix cache 的精确匹配语义（领域知识）

缺任何一环，这个 bug 都会继续隐藏。

### 8.4 级联发现模式

这个 session 最有价值的不是单个修复，而是**每个修复暴露下一个问题**的级联模式。Cache fix 暴露了 prose 提取 bug，prose 排查暴露了事件命名混淆，命名修正暴露了 handoff 信息丢失，handoff 梳理暴露了 maxSteps 路径缺失 summary step。15.5 小时、148 turns、从一行 `messages[i] = ...` 出发，最终产生了涉及 12 个文件的 DR pipeline 大修。

这种级联不是计划出来的——每一步都是"修好了 → 跑测试 → 发现新问题"。但它需要一个前提：**不在第一个修复处停下来声称"完成了"**。如果在 turn 42（cache fix 完成）就停，后面 11 个问题继续潜伏。

## 9. 信息来源

**代码**：
- 修复前：`git show 220dce4~1:src/Services/Query/DeepResearch/AgentLoop.ts` L614-625
- 修复后：`src/Services/Query/DeepResearch/AgentLoop.ts` L680-685

**讨论**：
- Session `bd2d34fd`（2026-04-28 14:07 → 2026-04-29 05:42，148 turns）
  - Cache fix: turn 36-42
  - Handoff 泄露: turn 43-54
  - 第一轮测试: turn 55-71
  - Prose step + 事件重命名: turn 65-76
  - Prefix cache 调研: turn 81-84
  - read_paper 限页 + user message 重排: turn 85-88
  - 第二轮测试: turn 96-112
  - Handoff free-text 简化: turn 103-111
  - maxSteps summary fix: turn 125
  - Code review 12 项修复: turn 126-131
  - 质量对比分析: turn 132
  - Evidence audit 修正: turn 133-136

**后续文档**：
- [`2026-04-30-cache-hit-rate-investigation.md`](./2026-04-30-cache-hit-rate-investigation.md) — 80% → 为什么不能更高
- [`2026-05-14-dr-per-report-deep-analysis.md`](./2026-05-14-dr-per-report-deep-analysis.md) — 逐份报告 trace 对比（含 cache hit 跃变数据）
- [`2026-05-14-dr-development-summary-and-roadmap.md`](./2026-05-14-dr-development-summary-and-roadmap.md) — 三次质变中的第二次
- [`../plans/2026-04-27-context-compaction-redesign.md`](../plans/2026-04-27-context-compaction-redesign.md) — compaction 设计中引用了 injectTodoReminder
- `docs/architecture-lessons.md` — 教训 #50-#54

**后续文档**（cache 优化链延续）：
- [`2026-05-30-writer-prefix-cache-reorder.md`](./2026-05-30-writer-prefix-cache-reorder.md) — 第 7 轮：Writer prompt 排列优化（`[done]` 去除 + previousSectionText 前移 + topK 10→5）

**技术参考**：
- [DeepSeek Context Caching Guide](https://api-docs.deepseek.com/guides/kv_cache) — prefix cache 精确匹配语义
- [Don't Break the Cache (arXiv:2601.06007)](https://arxiv.org/abs/2601.06007) — LLM prefix cache 优化论文
