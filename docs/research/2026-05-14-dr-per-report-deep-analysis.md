# DR 逐份报告深度分析：代码-Prompt-Trace-讨论-产出交叉溯源

> 日期：2026-05-14
> 方法：每份报告追溯 (1) 当时的 git commit / prompt 状态 (2) events trace 数据 (3) 相关讨论 session (4) 产出评估 (5) 因果关联
> 总计：16 份成功报告 + 9 份崩溃记录

---

## 报告 #1: data/dr-report-2026-03-26-baseline.md

### 代码版本
**最近 commit**: `05cdab1` (2026-03-26 14:59) — `feat(dr): dynamic context compression + graceful token budget termination`，紧接着 `6bc834d` (prefix cache) 和 `04e21fd` (LLM summarizer + read_paper compression)。

这是 DR 的初始版本。Prompts 尚未独立为 `Prompts.ts` 文件——prompt 文本直接写在 Orchestrator/Writer/AgentLoop 内。

### Prompt 状态
**Writer prompt**: 基础指令——"Write a comprehensive academic review"，无结构化写作规则，无 anti-AI 规则，无引用纪律。Writer 一次性生成全文（non-sequential）。

**Coordinator prompt**: 基础分解——"Decompose the research question into sub-questions"，无 landscape scouting，无 search_online 预搜。

**Evaluator prompt**: 基础判断——"Are the sub-questions sufficiently covered?"，无 Extended CoVe，无 corpus 门槛。

### Events/Trace 数据
**无 events 文件**——events 持久化机制（Stage 2, `6157c6d`）尚未实施。03-26 的 baseline 只有最终 report 输出，无过程数据。

唯一可推断的运行数据来自 04-27 基线调查文档中的回忆：
- 估计耗时 ~1 小时
- Writer 截断在 ~2,056 words（maxTokens 16384 上限导致）
- 输出为单段式文本，未分章节

### 相关讨论
**Session `b4ce17b8` (2026-03-26)**: 用户提出"DR 有动态上下文压缩吗"，引发了 context management 的首次调研。同日实施了 dynamic context compression (`05cdab1`) 和 prefix cache 保护 (`6bc834d`)。

这是 DR 功能的诞生日——代码刚能跑通，产出质量极低（截断、单段、无结构）。

### 产出评估
- **4,500 词**（实际截断前可能更长）
- **22 篇引用**，ctx-UUID 格式极长
- **0 表格，无 Discussion 段**
- **AI 语言重**："revolutionized the landscape", "unprecedented potential"
- **科学准确性 OK**：AAV 4.7kb, SpCas9 4.2kb 等核心参数正确

### 因果关联
这份报告的所有问题（截断、无结构、AI 语言）直接驱动了后续 5 阶段优化计划的设计。04-27 基线调查时把这份报告列为 "Stage 0" 的代表。

---

## 报告 #2: data/dr-events-2026-03-29-10-54.json → dr-report-2026-03-29-10-54.md

### 代码版本
**关键 commits（同日）**:
- `3e30af2` — Stage 1 prompt optimization + semantic evidence blocks
- `6157c6d` — Stage 2 event persistence
- `830b516` — Stage 3 todo-driven agent handoff + Extended CoVe
- `917e362` — Stage 4 multi-phase Writer pipeline + early stop

**四个 Stage 在同一天（03-29）全部实施**。这意味着 03-29 的报告是 Stage 1-4 全部优化后的首次产出。

### Prompt 状态（Stage 1, `3e30af2`）
**新增 Prompts.ts 文件**（239 行修改），核心变化：
- **Coordinator**: 新增 `search_online` 预搜能力 + ≥5 papers target + landscape scouting
- **Researcher**: 工具指南按角色分拆（coordinator 不能 ingest，researcher 不能 search_online）
- **Writer**: ≥4000 words + ≥3 citations/section + comparison table format + Discussion contradictions
- **Evaluator**: ≥3 Q1/Q2 papers per sub-question + medium=gap + search suggestions
- **Semantic evidence blocks**: search_library 返回 "[E1] Author (Year), Journal" 格式（替代 raw ctx-UUID）

### Events Trace 数据
```
总时长: 2,602s (43 min)
事件数: 35,111
Agents 完成: 13 (coordinator 未单独统计 + 4 R1 researchers + 8 R2 researchers + evaluator 未见)
工具调用: 283 次
Sections 写入: 9
Token 统计: 无（stats 字段全空——token 计量功能尚未实施）
Compactions: 0
```

**关键观察**：
1. **13 个 agent** 完成——其中 4 个 `agent-r1-*`（Round 1 researchers）+ 9 个 `agent-r2-*`（Round 2）。说明 Evaluator 判定 Round 1 不足，触发了 Round 2（9 个额外 researcher agents）。这是 Extended CoVe（Stage 3）的效果。
2. **无 token 统计**——AgentLoop 的 stats 收集在此版本尚未实施（`stats` 字段全为 `?`）。成本估算是后来追加的。
3. **283 次工具调用**——但工具名字段也是 `?`（toolName 字段在早期 events schema 中可能叫不同的名字）

### 相关讨论
**Session `87fd04aa` (2026-03-29, turn 0)**: 用户说"继续进行 DR 的优化"，context 显示 Stage 1-2 已完成，正在做 Stage 3。

**Session `5f435748` (2026-03-29, turn 13)**: 讨论了 benchmark 评测，用户决定"把 benchmark 记下来就行了，后续再跑"。这次对话也确认了 PaperQA2/Patience 的技术借鉴（citation traversal、Extended CoVe）。

### 产出评估
- **中文 GLP-1RA 心血管保护**
- **~6,000 字，9 节**，结构完整（引言→药理→直接机制→间接机制→CVOT→终点→安全性→讨论→结论）
- **2 个表格**（代谢参数对比 + 个体终点趋势汇总）
- **[ctx-N] 引用格式**，简洁可追溯
- **写作质量 4/5**：中文学术语言流畅
- **科学准确性 5/5**：核心 CVOT 数据正确（LEADER HR 0.87, SUSTAIN-6 HR 0.74）

### 因果关联
Stage 1 的 Writer prompt 要求"≥4000 words + comparison table"直接导致了首次出现表格。Stage 3 的 Extended CoVe 触发了 Round 2（9 个额外 researchers），说明 Evaluator 的多样性审计在工作。但无 token 统计意味着无法判断成本。

**中文质量优于英文的原因推测**：这是用户的药学专业领域，Coordinator 的 sub-question decomposition 可能更精准（问题本身更聚焦）；LLM 的中文药学综述语料可能更丰富。

---

## 报告 #3: data/dr-events-2026-03-30-04-47.json → dr-report-2026-03-30-04-47.md

### 代码版本
**关键 commits（03-30 同日）**:
- `58fee39` — Writer pipeline rewrite — evidence registry, parallel sections, no-hallucination guard
- `703a35c` — prompt rewrite — 55% token reduction, JSON examples, phase separation
- `e0f8d65` — DR pipeline overhaul — remove fact extraction, threshold compaction, evidence handoff

**重大架构变更**：Master Plan 中设计的"事实提取+跨源去重"（Stage 4 原计划）被**删除**，改为直接传 evidence chunks 给 Writer。这是一个设计决策的回退——实施后发现事实提取增加了太多 tokens 且效果不佳。

### Prompt 状态（`703a35c`）
- **55% token 压缩**：去掉冗余示例和重复说明，JSON 格式化
- **Evidence handoff**：Researcher → Evaluator → Writer 的 evidence 传递不再经过"事实提取"中间层
- **No-hallucination guard**（`58fee39`）：Writer 只能引用 evidence registry 中已存在的论文

### Events Trace 数据
```
总时长: 2,072s (35 min)
事件数: 32,769
Agents 完成: 8 (coordinator? + 4 R1 researchers + 3-4 R2? + evaluator?)
工具调用: 355 次 (比 03-29 +25%)
Sections 写入: 8
Token 统计: 无
Compactions: 0
```

**关键观察**：
1. **只有 8 个 agent**（vs 03-29 的 13 个）——Evaluator 可能判定 Round 1 sufficient，没有触发 Round 2。或者 Round 2 只触发了少量 agents。
2. **355 次工具调用**（vs 03-29 的 283 次）——增加了 25%，可能因为 Writer 改为 parallel sections 后每个 section 独立搜索。
3. **35 min**（vs 03-29 的 43 min）——减少 19%，可能因为去掉了 fact extraction 步骤。

### 相关讨论
**Session `1bdc318d` (2026-03-30)**: DB & Indexes 审计——28 findings (4 HIGH, 14 MEDIUM, 10 LOW)。同日还有 3 次 DR crash（`dr-events-crash-2026-03-30-13-06/13-10/13-11.json`），说明 pipeline overhaul 后稳定性问题严重。

**Session `5345e3fc` (2026-03-30)**: "研究一下 DR 缓存命中率优化和 Context Management Phase 2-4"——这是 compaction 策略的首次深入调研。用户讨论了 Codex/OpenCode/混合三个方向但未做最终选择。

### 产出评估
- **英文 CRISPR delivery**，~4,800 词，17 篇引用
- **多个 section 显式承认 "evidence is limited"**——Safety 章节几乎无实质内容
- **无表格**
- **关键问题**：evidence handoff 效果不佳——Writer 收到的 evidence 不足，只能在多个 section 声明"证据有限"

### 因果关联
`e0f8d65` 的 pipeline overhaul 去掉了 fact extraction 但 evidence handoff 仍然粗糙——Researcher 找到的论文没有有效地传递给 Writer。Writer 被迫在 evidence 不足的情况下写报告，导致多处"evidence is limited"。

同日 3 次 crash 说明 pipeline overhaul 引入了稳定性问题。这可能是 `f934832`（pipeline observability）被随后实施的原因——需要更好的可观测性来 debug。

---

## 报告 #4: data/dr-events-2026-03-30-09-07.json → dr-report-2026-03-30-09-07.md

### 代码版本
与 #3 相同（同日同代码）。

### Events Trace 数据
```
总时长: 2,884s (48 min — 比 #3 长 39%)
事件数: 27,553
Agents 完成: 6 (vs #3 的 8)
工具调用: 316 次
Sections 写入: 8
Token 统计: 无
Compactions: 0
```

**关键观察**：
1. **48 分钟**（vs #3 的 35 分钟）——同一代码，不同 topic（GLP-1 vs CRISPR），时间差 39%。GLP-1 topic 可能需要更多搜索轮次。
2. **只有 6 个 agent**——比 #3 的 8 个还少。可能 Evaluator 更快判定 sufficient。
3. **事件数更少**（27K vs 33K）——可能因为 GLP-1 文献更集中，搜索更快收敛。

### 产出评估
- **中文 GLP-1RA T2DM**，~6,500 字，12 篇引用
- **3 个表格**（疗效终点汇总 + 个体化考量 + 药物特征比较）
- **References 格式最规范**：完整 Author/Journal/Year/DOI
- **引用格式 [N]** 简洁清晰
- **写作质量 4/5**

### 因果关联
同一代码，中文 GLP-1 报告再次优于英文 CRISPR 报告。表格数量 3 vs 0。这强化了"中文+用户专业领域 = 更高质量"的模式。

---

## 报告 #5: data/dr-events-2026-04-27-06-08.json → dr-report-2026-04-27-06-08.md

### 代码版本
**关键 commit**: `6698507` (2026-04-28 14:24, 但报告跑在 04-27) — context compaction redesign + ModelCapabilities aliases。

**03-30 → 04-27 之间的重大变更**：
- `7a06b44` — DR agent harness polish（summary handoff, tool ergonomics）
- `707475a` — Writer coherence review validates section titles
- `96a0d5e` — Background task architecture (TaskRegistry + Observer SSE)
- `b7faa2d` — Tracing integration
- `5e2dd6a` — Preset/config source refactor

### Prompt 状态
经过 `7a06b44` 的 harness polish，prompt 增加了 summary handoff 指令——agent 在完成后输出结构化 handoff summary。Tool descriptions 更精确。但 Writer 仍是 Stage 4 的并行 sections 模式（非 sequential）。

### Events Trace 数据
```
总时长: 1,684s (28 min — 历史最快!)
事件数: 43,111
Agents 完成: 12 (coordinator + 5 R1 + evaluator + 5 duplicates?)
工具调用: 319 次
Sections 写入: 8
Token 统计: *** 首次出现完整 stats ***
  总 Input: 2,705,867 tokens
  总 Output: 51,202 tokens
  平均 Cache hit: 33%
  总成本: $0.39
Compactions: 0
```

**Agent 详细分解**：
| Agent | Steps | Input Tokens | Cache Hit | Cost |
|-------|-------|-------------|-----------|------|
| coordinator | 7 | 367,066 | 17% | $0.053 |
| agent-r1-1 | 18 | 308,107 | 31% | $0.045 |
| agent-r1-2 | 18 | 403,986 | 28% | $0.059 |
| agent-r1-3 | 18 | 462,689 | 42% | $0.066 |
| agent-r1-4 | 18 | 454,115 | 39% | $0.066 |
| agent-r1-5 | 18 | 401,794 | 40% | $0.058 |
| evaluator | 13 | 308,110 | 32% | $0.046 |

**关键观察**：
1. **首次有完整 token 统计**——AgentLoop stats 收集功能在此版本实施
2. **Cache hit 33%**——低于目标 75%。Coordinator 只有 17%（system prompt 每次都变化？），Researchers 28-42%
3. **5 个 researcher 每个 18 steps**——说明每个 researcher 做了 18 轮 tool calling
4. **成本 $0.39**——对比 03-26 baseline 的 ~$2.80，降低 86%。原因：DeepSeek v4-flash 价格更低 + 1M context 不触发 compaction
5. **28 分钟**——历史最快，因为无 Round 2（evaluator 首次判定 sufficient）

### 相关讨论
**Session `903faeca` (2026-04-27)**: 这是**关键 session**——用户说"看看之前的 DR 回答和事件、统计、讨论、对话等，先把 baseline 建立起来"。

在这个 session 中：
1. 建立了 4 份旧报告的 baseline 对比机制
2. 跑了新的 DR 测试（这份报告）
3. **发现 compaction bug**——Evaluator 在 batch_execute 后触发 compaction，拆分了 tool_calls/response 配对，导致 crash
4. **发现 context window 131K 硬编码**——实际 DeepSeek 已经是 1M
5. **修复**：compaction 不拆 tool 配对 + ModelCapabilities 别名表

**Session `1d40f6c5` (2026-04-27)**: 在上述 session 修 bug 后重跑成功，然后进入**模拟审稿**。5 位审稿人全票 Reject (36/100)。

用户关键洞察："你觉得写 review 是广度更重要呢，还是深度？"——答案是深度。论文从 33 涨到 50 只加 5 分。

### 产出评估
- **7,706 词**（+71% vs 03-30），33 篇引用（+94%），2 表格
- **引用映射 BROKEN**：[E] 局部编号，跨 section 指向不同论文
- **写作质量跃升**：topic sentence → evidence → implication 结构
- **科学准确性 5/5**：10/10 定量声明验证通过
- **模拟审稿 36/100 全票 Reject**

### 因果关联
1. **compaction bug → crash → 修复后重跑** → 这份报告实际是修复后的产出
2. **Token 统计首次可用** → 首次能量化成本 ($0.39) 和 cache hit (33%)
3. **cache hit 33% 远低于目标** → 后续 `220dce4` (Writer Pipeline v2) 的 handoff isolation 部分是为了提升 cache hit
4. **引用映射 bug** → 这是 Writer 并行生成 sections 的直接后果——每个 section 独立编号 [E1] 但 assembly 不做全局重映射
5. **模拟审稿的 "深度优先" 洞察** → 直接驱动了 04-28 的 Writer Pipeline v2 设计

---

## 报告 #6: data/dr-events-2026-04-27-10-28.json → dr-report-2026-04-27-10-28.md

### 代码版本
与 #5 相同（同日同代码，第二次运行）。

### Events Trace 数据
```
总时长: 2,005s (33 min — 比 #5 长 19%)
事件数: 71,187 (比 #5 多 65%)
Agents 完成: 26 (coordinator + 12 R1 + evaluator + 12 duplicates?)
工具调用: 617 次 (比 #5 多 93%)
Sections 写入: 12 (比 #5 多 4)
Token 统计:
  总 Input: 8,798,052 tokens (比 #5 多 225%)
  平均 Cache hit: 34%
  总成本: $1.26 (比 #5 多 223%)
```

**关键观察**：
1. **12 个 R1 researchers**（vs #5 的 5 个）——Coordinator 分解了更多 sub-questions，导致更多 researchers 并行
2. **成本 $1.26**（vs $0.39）——3.2 倍，完全由更多 agents 驱动
3. **617 次工具调用**（vs 319）——几乎翻倍
4. **Cache hit 34%**——与 #5 持平，说明 cache 效率不受 agent 数量影响

**最大 researcher**: `agent-r1-6` 用了 910,986 input tokens（$0.130），19 steps

### 产出评估
- **11,360 词**（+47% vs #5），50 篇引用（+52%），14 节
- **含 Physical Methods + Base/Prime Editors + Safety 独立章节**
- **多个定量表（含 p-value 列）**
- **写作质量 4/5，分析深度 4/5**

### 因果关联
**同一代码同一天**的两次运行，产出差异巨大：
| 指标 | #5 (06:08) | #6 (10:28) | 比率 |
|------|-----------|-----------|------|
| 词数 | 7,706 | 11,360 | 1.47x |
| 引用 | 33 | 50 | 1.52x |
| 成本 | $0.39 | $1.26 | 3.2x |
| Agents | 12 | 26 | 2.2x |
| 时间 | 28 min | 33 min | 1.18x |

差异根源在 **Coordinator 的 sub-question 分解**——第一次分解了 5 个子问题（5 researchers），第二次分解了 12 个（12 researchers）。Coordinator 的行为是 LLM 随机性的直接体现——相同 prompt 下分解数量不确定。

这验证了"**同一配置下方差极大**"的洞察。Coordinator 是方差的主要来源——它决定了 researcher 数量，进而决定成本和覆盖率。

---

## 报告 #7: data/dr-events-2026-04-28-10-36.json → dr-report-2026-04-28-10-36.md

### 代码版本
**关键 commit**: `62df0f2` (2026-04-28 22:03) — Writer Pipeline redesign — sequential writing + independent reviewer + synthesis rules

**注意**：这个 commit 时间 22:03 晚于报告时间 10:36——说明这份报告跑在 `62df0f2` 提交**之前**，使用的是之前的代码。但 `6698507` (04-28 14:24, context compaction redesign) 也是当天提交的。

实际上 `62df0f2` 在报告跑完后才 commit——报告运行期间作者可能正在**同时修改代码并测试**。报告使用的可能是 `6698507` 的状态加上一些未提交的本地修改。

### Events Trace 数据
```
总时长: 3,476s (58 min — 最长之一)
事件数: 95,908
Agents 完成: 16 (coordinator + 7 R1 + evaluator + 7 duplicates)
工具调用: 588 次
Sections 写入: 18 (首次超过 12！)
Token 统计:
  总 Input: 4,532,435 tokens
  平均 Cache hit: 31%
  总成本: $0.66
```

**Agent 分解**：
- **7 个 R1 researchers**，每个 16-19 steps
- **Evaluator**: 16 steps, 573K input tokens
- **Library**: 158 篇（首次超过 100）——但报告只引用 41 篇

**关键观察**：
1. **Library 158 vs 引用 41**——覆盖率仅 26%。说明 Researcher 找到了很多论文但 Writer 只用了一部分
2. **18 sections written**——这是 Writer sequential 模式的首次尝试？但 `62df0f2` 尚未提交
3. **58 分钟**——最长运行之一，可能因为 topic 转移到 mRNA-LNP 机制需要更深入的搜索
4. **Cache hit 31%**——仍然低

### 相关讨论
**Session `b70c9a09` (2026-04-28)**: 这是**写作质量调研+Writer Pipeline v2 设计+实施**的长 session（163+ turns）。

关键讨论节点：
- Turn 5: "综合 vs 描述"维度调研完成——12 条综合写作规则产出
- Turn 39: "可以，继续"——开始实现 Writer Pipeline v2
- Turn 100: 用户洞察："不过我觉得还是质量更重要，因为这份产出虽然要1小时，但是能节省起码一周的工作"
- Turn 163: "更新一下调研目录和 CLAUDE.md，把论文加进去，提示可以看高质量人类综述来确定差距"

### 产出评估
- **10,744 词**，41 refs，mRNA-LNP 递送机制（**topic 转移**）
- **分析深度 5/5**——历史最高：endosomal escape ceiling paradox, efficiency-safety-immunogenicity trilemma
- **Handoff notes 泄漏到正文**（`## Handoff Summary: Introduction Section Complete`）
- **无独立对比表**
- **References 使用 paperId 格式**

### 因果关联
这份报告跑在 Writer Pipeline v2 实施**之前**，但 Writer 已经开始 sequential 写作（18 sections）。推测：代码中可能有本地未提交的改动在测试 sequential 模式。

**分析深度达到峰值的原因**：mRNA-LNP 机制是一个高度聚焦的 topic——不是"所有 CRISPR 递送方法"的广泛综述，而是深入一个子领域。窄 topic + 聚焦 library (158 papers on LNP mechanisms) = 更深入的分析。这验证了"深度优先"策略的正确性。

**Handoff leak 首次出现**——`62df0f2` 的 sequential writing 引入了 handoff notes 机制，但正文提取逻辑没有正确 strip handoff。

---

## 报告 #8: data/dr-events-2026-04-28-17-53.json → dr-report-2026-04-28-17-53.md

### 代码版本
**`62df0f2` 已提交**（22:03，但实际 commit 可能是事后整理——运行时代码已包含 Writer Pipeline redesign）。

### Events Trace 数据
```
总时长: 2,447s (41 min)
事件数: 84,144
Agents 完成: 16
工具调用: 632 次
Sections 写入: 22
Token 统计:
  总 Input: 5,078,300 tokens
  平均 Cache hit: ***82%*** ← 从 31% 跃升到 82%！
  总成本: $0.73
```

**Cache hit 从 31% 跃升到 82%**：
| Agent | Cache Hit (04-28a) | Cache Hit (04-28b) | 变化 |
|-------|-------------------|-------------------|------|
| coordinator | 56% | 72% | +16pp |
| R1-1 | 26% | 77% | **+51pp** |
| R1-2 | 37% | 87% | **+50pp** |
| R1-3 | 29% | 88% | **+59pp** |
| R1-4 | 28% | 77% | **+49pp** |
| R1-5 | 32% | 90% | **+58pp** |
| evaluator | 24% | 82% | **+58pp** |

**关键观察**：Cache hit 的跃升发生在 `62df0f2` (Writer Pipeline redesign) 和/或修复 [`injectTodoReminder`](./2026-04-28-inject-todo-reminder-cache-fix.md)（教训 #50）之间。教训 #50 明确记录："一行 `injectTodoReminder` 修复使 cache hit 从 40% → 81.5%"。这是**不修改历史消息**原则的直接验证。

### 产出评估
- **6,289 词**，38 refs，Library 283
- **Abstract 含 confidence levels 和 limitations**（首次）
- **6 个 handoff leaks**（Writer Pipeline v2 引入）
- **9 个 dup cites**（`[N][N]` 格式）
- **Library 283 远大于引用 38**——覆盖率仅 13%

### 因果关联
1. **Cache hit 跃升 31%→82%** = 成本从 $0.66→$0.73（仅 +11%），但 tokens 从 4.5M→5.1M（+13%）。Cache 吸收了 token 增长的成本。这是[教训 #50 修复](./2026-04-28-inject-todo-reminder-cache-fix.md)的直接效果。
2. **6 handoff leaks** = Writer Pipeline v2 的首批 bug。`62df0f2` 引入了 handoff 机制但正文提取没有 strip。
3. **Library 283 远大于引用 38**——说明 Researchers 在"过度搜索"（找到太多论文但 Writer 只引用一小部分）。

---

## 报告 #9: data/dr-events-2026-04-29-04-23.json → dr-report-2026-04-29-04-23.md

### 代码版本
**`220dce4` (2026-04-30 00:59)** — Writer Pipeline v2 — handoff isolation + revision agent loop + writing rules。但这个 commit 时间在报告之后（04-30），说明 04-29 的运行使用的是 `62df0f2` 加本地修改。

### Events Trace 数据
```
总时长: 2,660s (44 min)
事件数: 90,876
Agents 完成: 18 (coordinator + 8 R1 + evaluator + 8 duplicates)
工具调用: 700 次
Sections 写入: 20
Token 统计:
  总 Input: 5,900,337 tokens
  平均 Cache hit: 83%
  总成本: $0.85
```

**这是低成本期的最佳性价比报告**：$0.85 / 69 refs / 12,482 词。

**8 个 R1 researchers**，每个 17-19 steps。Library 达到 301 篇（但引用 69，覆盖率 23%）。

### 相关讨论
**Session `3fc8a60f` (2026-04-29)**: DR E2E test 监控（5 分钟 cron 检查）。

**Session `bd2d34fd` (2026-04-29)**: 长 session (134+ turns)，核心讨论：
- 每 5 分钟检查 DR 进度（cron 自动化）
- 发现 handoff note 泄漏——讨论 system prompt 的"不要输出 handoff"和 summary prompt 的"写 handoff"矛盾
- 用户："规则是不是每条配一个从人类论文中摘取的好例子更好"
- 讨论 audit 分母设计（搜索利用率 vs 引用完整性）
- 用户："其他 library 的论文如果相关的话也可以引用吧"——确认跨 library 召回是正确行为

### 产出评估
- **12,482 词**（仅次于 05-08 的 23K），**69 refs**（低成本期峰值）
- **12 个 dup cites**——仍有 `[N][N]` 问题
- **分析框架成熟**——"no single platform is universally optimal" 结论
- **定量表格标准化**

### 因果关联
**$0.85 的性价比**：这是我在评估报告中标注的"最佳性价比点"。69 refs + 12,482 词 + cache hit 83% + 44 min。成本低于 05-08 ($19.61) 的 23 倍，但引用只少 18%。

---

## 报告 #10: data/dr-events-2026-04-29-15-00.json → dr-report-2026-04-29-15-00.md

### Events Trace 数据
```
总时长: 3,054s (51 min)
事件数: 161,760 (所有报告中最多!)
Agents 完成: 9 (coordinator + 7 R1 + evaluator — 无 duplicates)
工具调用: 712 次
Sections 写入: 22
Token 统计:
  总 Input: 6,163,780 tokens
  平均 Cache hit: 81%
  总成本: $0.89
```

**161,760 events**——是所有报告中事件最多的，但 agent 只有 9 个。大量 events 来自 `dr_agent_text` (streaming 文本) 和 `dr_agent_thinking` (reasoning)。

**最大 researcher**: `agent-r1-2` 用了 940K input tokens, 20 steps, $0.135。Library 达到 **323 篇**（历史峰值）。

### 产出评估
- **15,724 词**（低成本期峰值），**69 refs**，**Library 323**（峰值）
- **16 dup cites**（最多——因为引用 69 篇论文，Writer 多次引用同一论文的不同 chunks）
- **Focused ultrasound (FUS) 脑部递送章节**——首次涵盖物理方法

### 因果关联
Library 323 但只引用 69（21%）——再次验证"大 Library ≠ 多引用"。Writer 的搜索行为（search_library 的 query 策略）是引用数量的真正决定因素，不是 Library 大小。

---

## 报告 #11: data/dr-events-2026-04-30-16-05.json → dr-report-2026-04-30-16-05.md

### 代码版本
**关键 commits（04-30 同日）**:
- `220dce4` — Writer Pipeline v2 正式提交
- `5517a3b` — library-as-tag data model refactor（**重大数据模型变更**）

### Events Trace 数据
```
总时长: 2,271s (38 min)
事件数: 121,650
Agents 完成: 9
工具调用: 647 次
Sections 写入: 20
Token 统计:
  总 Input: 7,828,765 tokens (所有报告中最高——单次运行!)
  平均 Cache hit: 82%
  总成本: $1.12
```

**7.8M input tokens**——单次运行最高。原因：`agent-r1-2` 用了 1.19M tokens（24% of total），`agent-r1-5` 用了 1.22M。这两个 researcher 处理了大量全文论文。

**Library 从 323 骤降到 138**——`5517a3b` (library-as-tag) 改变了论文计数方式。

### 因果关联
Library-as-tag 重构使 Library 大小定义改变——之前 metadata-only papers 计入 Library，现在可能只计 ingested papers。但引用数基本持平（67 vs 69）——说明 Library 计数方式的变化不影响实际可引用的论文数量。

---

## 报告 #12-13: data/dr-events-2026-05-07-*.json → 05-07 双报告

### 代码版本
**05-07 当日 commits**:
- `15a73661` — distinguish timeout from user abort + retry empty prose step
- `9f2fc97` — emit dr_agent_done for writer sections, reviewer, and revision（**关键**：Writer sections 开始有独立的 agent_done 事件）

### Events Trace (#12: 05-07-07:27, CRISPR)
```
总时长: 4,648s (77 min — 历史最长!)
Agents 完成: 9
工具调用: 575 次
Token 统计:
  总 Input: 7,047,694 tokens
  平均 Cache hit: 80%
  总成本: $7.34 (从 $1.12 跃升到 $7.34 — 6.5x!)
```

**成本爆炸根因**：单个 researcher agent 的 cost 从 ~$0.10 跃升到 ~$0.75-$1.07。这不是因为 token 增加（7M vs 7.8M 持平），而是因为**模型单价变了**——可能从 DeepSeek v4-flash 切换到了更贵的模型（如 DeepSeek R1 pro），或 OpenRouter 的定价变化。

### Events Trace (#13: 05-07-13:12, 纳米药物中文)
```
总时长: 5,156s (86 min)
Agents 完成: 21 (首次包含 writer-section-1..11 + reviewer 独立 agents!)
工具调用: 585 次
Token 统计:
  总 Input: 14,238,381 tokens (2x of #12!)
  平均 Cache hit: 82%
  总成本: $14.78
```

**首次出现 writer-section-N 独立 agent**——`9f2fc97` 实现后，每个 section 是独立的 agent loop，有自己的 stats。

**Writer sections token 分布**：
| Section | Input Tokens | Cost |
|---------|-------------|------|
| 1 | 355K | $0.37 |
| 2 | 318K | $0.34 |
| 3 | 227K | $0.23 |
| 4 | 809K | $0.83 |
| 5 | 438K | $0.46 |
| 6 | 939K | $0.97 |
| 7 | 991K | $1.03 |
| 8 | 614K | $0.64 |
| 9 | 928K | $0.96 |
| 10 | 686K | $0.71 |
| 11 | 502K | $0.52 |
| reviewer | 876K | $0.90 |

**Section 6-7 各接近 1M tokens**——单个 section 的 search_library 返回了大量 evidence chunks。

### 产出评估
- #12: 16,377 词, 66 refs, $7.34 — 质量好但成本高
- #13: 5,206 词, 41 refs, $14.78 — **质量差 + 成本更高**：1 空 section + 6 handoff leaks

### 因果关联
**成本爆炸的本质**：section-by-section writing 使每个 section 独立调用 search_library（topK=8-15），每个 section 的 system prompt + evidence context 重复注入。11 个 section × 完整 context ≈ 11 倍 prompt overhead。

**#13 质量差的原因**：不同 topic（纳米药物 vs CRISPR）暴露了 section-by-section 的鲁棒性问题。Writer 在不熟悉的 topic 上更容易产生空 section（prose step 失败）和 handoff leak。

---

## 报告 #14: data/dr-events-2026-05-08-17-39.json → dr-report-2026-05-08-17-39.md

### 代码版本
**05-08/09 commits**:
- `24e4128` — paperType normalization + search filter gaps
- `bda88df` — evidenceRegistry shared across all phases + strip hallucinated citations
- `cbc2be3` — extract all DR inline prompts to Prompts.ts
- `ec8143d` — strengthen DR prompts (outline, coordinator, researcher, writer R14)
- `7a0848e` — strengthen DR writer anti-AI-telltale rules

### Events Trace
```
总时长: 4,102s (68 min)
事件数: 55,341
Agents 完成: 20 (coordinator + 7 R1 + evaluator + 10 writer-sections + reviewer)
工具调用: 560 次
Sections 写入: 20
Token 统计:
  总 Input: 19,053,468 tokens (历史最高!)
  平均 Cache hit: 78%
  总成本: $19.61 (历史最高!)
```

**Writer sections 是成本主体**：
| Component | Input Tokens | Cost | % of Total |
|-----------|-------------|------|-----------|
| Researchers (7) | 5,679M | $6.88 | 35% |
| Writer sections (10) | 11,374M | $11.65 | **59%** |
| Evaluator | 537K | $0.57 | 3% |
| Reviewer | 1,363K | $1.40 | 7% |

**Writer section 10 是异常值**：2,002,069 input tokens, $2.024——单个 section 占总成本的 10%。

**Cache hit 78%**——低于之前的 82-83%，可能因为 prompt 强化（`ec8143d`, `7a0848e`）增加了 system prompt 长度，影响前缀匹配。

### 产出评估
- **23,544 词**（历史峰值），**84 refs**（历史峰值）
- **5 dup cites**（历史最低之一——可能因为更多 refs 降低了重复概率）
- **0 handoff leaks，0 空 sections**
- **分析深度 5/5**，多个定量对比表

### 因果关联
**这是 DR 管线的巅峰产出**——但成本 $19.61 是 04-29 最佳性价比点 ($0.85) 的 23 倍。边际收益递减极其陡峭：84 refs vs 69 refs (+22%)，但成本 +2,207%。

**Writer 占 59% 成本**——验证了 `docs/plans/2026-05-07-writer-context-bloat-analysis.md` 的分析。优化 Writer 的 topK 和 context 管理是降成本的关键杠杆。

---

## 报告 #15: data/dr-events-2026-05-12-11-55.json → dr-report-2026-05-12-11-55.md

### 代码版本
**关键 commit**: `7dbb7c2` (2026-05-12 01:12) — writing quality rules — citation discipline, diversity checks, evidence scoping

### Events Trace
```
总时长: 5,248s (87 min — 历史第二长)
事件数: 70,158
Agents 完成: 19 (coordinator + 6 R1 + evaluator + 10 writer-sections + reviewer)
工具调用: 589 次
Sections 写入: 20
Token 统计:
  总 Input: 14,082,324 tokens
  平均 Cache hit: 81%
  总成本: $14.77
```

**只有 6 个 R1 researchers**（vs 05-08 的 7 个）——Coordinator 分解了更少的 sub-questions。

**Evaluator 的 23,727 output tokens 是所有报告中最高的**——可能因为 `7dbb7c2` 增加了 Evaluator 的评估维度（corpus diversity check, citation concentration check）。

**Writer section 7 异常**：375K input, 2,060 output tokens, 7 steps——output 极少，可能是 prose step 失败（空 section 的根源）。

### 相关讨论
**Session `c2904f7e` (2026-05-11)**: 写作规则从 RP 到 DR 的注入。

**Session `1e1cc1c8` (2026-05-12)**: DR 回归调查。用户和 AI 一起分析了 27 refs 的根因：
1. R15 chunk hopping（89 ctx → 27 papers）
2. Researcher 更挑食（candidates 159→79）
3. Evaluator 阈值太低（sq×5=30, 48>30 通过）
4. Revision all-or-nothing 丢弃修复

### 产出评估
- **12,966 词**，**27 refs**（从 84 崩塌），Library 仅 48
- **2 handoff leaks，1 空 section**
- **Top 5 citation concentration 40%**（历史最差）——Stigzelius 2025 单篇引用 29 次
- **Revision 被全部丢弃**（section count mismatch 8 vs 10）

### 因果关联
**三个独立根因的叠加效应**：

1. `7dbb7c2` R15 "each ctx once" → Writer 行为：找同一论文的不同 chunk 替代，而非找新论文。89 unique ctx（chunk级唯一）但只有 27 unique papers（论文级）= chunk hopping

2. `7dbb7c2` Researcher "≥8 from ≥4 independent groups" → candidates 从 ~150 降到 79，因为 agent 更挑食（花更多 steps 评估候选而非快速 ingest）

3. `7dbb7c2` Evaluator threshold sq×5=30 → 48 papers > 30 → sufficient: true → 不触发 Round 2。历史同 topic 平均 138-323 papers

4. Writer section 7 的 prose 失败（2,060 output tokens, 7 steps）→ 空 section → Reviewer 标为 CRITICAL → Revision agent 修复了空 section + citation concentration → 但 Revision 输出 8 sections（合并了某些 sections）→ section count check: 8 ≠ 10 → **整个 revision 被丢弃** → 空 section 和 citation over-reliance 留在最终报告中

**这是一个教科书级的系统失败案例**：每个组件独立看都做了合理的事情（R15 试图减少重复引用、Researcher 试图找高质量论文、Evaluator 按阈值判断、Revision agent 修复了问题），但组合起来产生了灾难性结果。

---

## 崩溃记录汇总

| 文件 | 日期 | 大小 | 推测原因 |
|------|------|------|---------|
| crash-2026-03-30-13-06 | 03-30 | 2 bytes | 空文件——立即崩溃 |
| crash-2026-03-30-13-10 | 03-30 | 4.4MB | pipeline overhaul 后不稳定 |
| crash-2026-03-30-13-11 | 03-30 | 181KB | 同上，短暂运行后崩溃 |
| crash-2026-04-27-04-28 | 04-27 | 3.8MB | compaction 拆 tool_calls bug（Session 903faeca 中修复）|
| crash-2026-04-27-05-36 | 04-27 | 310 bytes | 修复 compaction 后立即重跑又崩溃（可能其他原因）|
| crash-2026-04-28-14-31 | 04-28 | 4.7MB | Writer Pipeline redesign 测试期间 |
| crash-2026-04-28-16-12 | 04-28 | 13.9MB | 同上，运行更久后崩溃 |
| crash-2026-04-30-15-12 | 04-30 | 6.0MB | library-as-tag 重构后 |
| crash-2026-04-30-15-15 | 04-30 | 5.8MB | 同上，3 分钟后再崩溃 |
| crash-2026-05-07-06-08 | 05-07 | 310 bytes | 立即崩溃——可能 import 错误 |

**崩溃模式**：每次重大架构变更（pipeline overhaul, compaction redesign, Writer Pipeline, library-as-tag）后都有 1-3 次崩溃。这些崩溃文件本身是宝贵的调试数据——它们记录了管线在哪个阶段、哪个 agent 失败。

---

## 综合 Trace 数据对比表

| Run | Duration | Events | Agents | Tools | Input Tok | Cache | Cost | Researchers | Writer Sects | Lib | Refs |
|-----|----------|--------|--------|-------|-----------|-------|------|-------------|-------------|-----|------|
| 03-29 | 43m | 35K | 13 | 283 | ? | ? | ? | 4+9 R2 | 9 | ~17 | 17 |
| 03-30a | 35m | 33K | 8 | 355 | ? | ? | ? | 4+? | 8 | ~17 | 17 |
| 03-30b | 48m | 28K | 6 | 316 | ? | ? | ? | 5+1 | 8 | ~12 | 12 |
| **04-27a** | **28m** | 43K | 12 | 319 | 2.7M | 33% | **$0.39** | 5 | 8 | 40 | 33 |
| 04-27b | 33m | 71K | 26 | 617 | 8.8M | 34% | $1.26 | 12 | 12 | 50 | 50 |
| 04-28a | 58m | 96K | 16 | 588 | 4.5M | 31% | $0.66 | 7 | 18 | 158 | 41 |
| 04-28b | 41m | 84K | 16 | 632 | 5.1M | **82%** | $0.73 | 7 | 22 | 283 | 38 |
| **04-29a** | **44m** | 91K | 18 | 700 | 5.9M | 83% | **$0.85** | 8 | 20 | 301 | **69** |
| 04-29d | 51m | **162K** | 9 | 712 | 6.2M | 81% | $0.89 | 7 | 22 | **323** | 69 |
| 04-30 | 38m | 122K | 9 | 647 | **7.8M** | 82% | $1.12 | 7 | 20 | 138 | 67 |
| 05-07a | **77m** | 39K | 9 | 575 | 7.0M | 80% | $7.34 | 7 | 18 | 155 | 66 |
| 05-07b | 86m | 45K | 21 | 585 | 14.2M | 82% | $14.78 | 7 | 22+R | 142 | 41 |
| **05-08** | 68m | 55K | 20 | 560 | **19.1M** | 78% | **$19.61** | 7 | 20+R | 182 | **84** |
| **05-12** | 87m | 70K | 19 | 589 | 14.1M | 81% | $14.77 | 6 | 20+R | **48** | **27↓** |

**加粗**标注关键数据点。R = Reviewer 独立 agent。

### 关键 Trace 规律

1. **Cache hit 33%→82%** 的跳变发生在 04-28a→04-28b 之间——injectTodoReminder 修复的直接效果

2. **成本与 Input tokens 不成线性**：04-30 (7.8M, $1.12) vs 05-07a (7.0M, $7.34)——token 数相近但成本差 6.5x。纯粹是模型单价变化

3. **Writer sections 的引入** (05-07b) 使总 input tokens 翻倍（7M→14M），因为每个 section 独立注入完整 context

4. **Researcher 数量与 Library 大小正相关**——8 researchers→301 library (04-29a), 6 researchers→48 library (05-12)

5. **工具调用数 550-700 次稳定**——不受报告长度/质量影响，说明 agent 的搜索行为模式相对固定

6. **最佳性价比区间**：04-28b ($0.73, 82% cache) 到 04-30 ($1.12)。之后成本爆炸但质量增长缓慢
