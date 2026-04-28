# DR 扩容实验报告：12 子问题 / 96 篇论文 / 放宽 Writer 限制

> 实验日期：2026-04-27
> 实验目的：测试 DR 引擎在放宽参数限制后能否产出引用 100+ 篇论文的综述级报告
> 查询主题：CRISPR-Cas9 in vivo delivery methods（与 04-27 baseline 同题，可直接对比）

## 1. 实验设计

### 1.1 参数修改

| 参数 | Baseline 值 | 实验值 | 修改位置 |
|------|------------|--------|---------|
| `maxRounds` | 2 | **4** | DefaultSettings.ts / DeepResearch.ts |
| `maxStepsPerAgent` | 18 | **999** | DefaultSettings.ts / DeepResearch.ts |
| `maxWriterSteps` | 20 | **999** | DefaultSettings.ts / DeepResearch.ts |
| `DR_MAX_SEARCH_RESULTS` | 30 | **60** | Tools.ts:408 (hardcoded) |
| Per-section evidence cap | 15 | **30** | Writer.ts:505 |
| Outline sections prompt | "6-10" | **"8-15"** | Writer.ts:327 / Prompts.ts |
| Outline schema max | 12 | **20** | DeepResearch.ts writerOutlineSchema |
| Coordinator 子问题数 | "3-5" | **"8-12"** | Prompts.ts buildCoordinatorPrompt |

### 1.2 修复的 Bug

**AgentLoop consecutiveErrors user injection**（发现于实验第一次运行 crash 后）：

- **现象**：Coordinator 在 step 4 发出 5 个并行 `get_paper_details` tool calls，全部返回 "Paper not found" 错误，触发 `consecutiveErrors >= 3` 的 user 消息注入，该 user 消息被插入到 assistant(toolCalls) 和 tool response 消息之间，导致 LLM API 返回 400
- **根因**：`consecutiveErrors` 检查和 user 消息 push 在 for 循环**内部**（处理单个 tool call 后立即检查），而一个 assistant 消息可能包含多个并行 tool calls，所有 tool responses 必须紧跟 assistant 才符合 API 要求
- **修复**：将 error tracking 的 user injection 逻辑移到 for 循环**外部**，在所有 tool responses 处理完后才插入
- **影响**：这是一个潜在的通用 bug，任何 agent 在单步骤发出 3+ 个 tool calls 且前 3 个都失败时都会触发

### 1.3 实验流程

共进行 3 次运行：

| # | 方式 | 子问题数 | 结果 |
|---|------|---------|------|
| Run 1 | CLI daemon | 5 (旧 prompt) | **Crash** — consecutiveErrors bug |
| Run 2 | CLI daemon | 5 (旧 prompt) | 进入 Writer sections 后 daemon 被杀（为启动 Run 3），**废弃** |
| **Run 3** | 脚本直接调用 | **12 (新 prompt)** | **完成** — 96 篇入库，50 篇引用，12 sections |

## 2. 定量对比

### 2.1 核心指标

| 指标 | 03-30 baseline | 04-27 baseline (5 SQ) | **实验 (12 SQ)** | 变化 (vs 04-27) |
|------|---------------|----------------------|------------------|----------------|
| 子问题数 | ~5 | 5 | **12** | +140% |
| 入库论文 | 17 | 40 | **96** | +140% |
| 引用论文 | 17 (47% 覆盖) | 33 (100% 覆盖) | **50 (52% 覆盖)** | +52% |
| 报告字数 | 4,497 | 7,706 | **11,360** | +47% |
| 报告字符 | 34,742 | 57,815 | **83,723** | +45% |
| 章节数 | 10 | 10 | **12 + Abstract** | +30% |
| 比较表格 | 0 | 2 | **6** | +200% |
| Evidence facts | ~60 (估) | ~116 | **228** | +97% |
| 总时间 | 35 min (crash) | 28.1 min | **~30 min** | +7% |
| 成本 (agents) | ~$2.80 | $0.39 | **$1.26** | +223% |
| Peak context | — | 22.2% | **8.0% max** | -64% |

### 2.2 阶段时间分布

| 阶段 | 04-27 baseline | 实验 | 变化 |
|------|---------------|------|------|
| Coordinator | ~3 min | **2 min 10s** | -28% |
| Researching | ~4 min (5 agents) | **12 min 16s** (12 agents, 3 batches) | +207% |
| Evaluating | ~3 min | **3 min 40s** | +22% |
| Writer evidence | ~2 min | **2 min 23s** | +19% |
| Writer outline | — | **1 min 16s** | — |
| Writer sections | ~10 min | **7 min 42s** | -23% |
| Abstract + Coherence | ~2 min | **~30s** | -75% |
| **总计** | **~28 min** | **~30 min** | **+7%** |

**关键观察**：Researching 阶段从 4 min 涨到 12 min（因为 12 个 agent 分 3 批跑），但 Writer sections 反而**变快**了（7.7 min vs ~10 min）。总时间几乎持平。

### 2.3 Agent 统计

| Agent 类型 | 数量 | 平均 Steps | 平均 Duration | 平均 Cost | Peak Ctx |
|-----------|------|-----------|--------------|-----------|----------|
| Coordinator | 1 | 7 | 129s | $0.024 | 2.7% |
| Researcher | 12 | 17.8 | 266s | $0.091 | 6.2% |
| Evaluator | 1 | 21 | 219s | $0.151 | 6.3% |
| Writer (AgentLoop) | 1 | 6 | 109s | $0.116 | — |

**关键发现**：`maxStepsPerAgent=999` 完全没有被用到——Researcher agents 自然在 16-19 步完成，远低于 999 上限。实际约束是 **agent 的 todo plan 完成**而非 step 限制。这意味着 18 步的默认值已经足够，999 只是去掉了人为上限让 token budget 做唯一约束。

### 2.4 Writer Evidence 分布

| Section | Facts (实验) | Facts (baseline, 估) | 变化 |
|---------|-------------|---------------------|------|
| Introduction | 10 | ~8 | +25% |
| Viral Vectors | 21 | ~20 | +5% |
| LNPs | **39** | ~20 | +95% |
| Polymeric NPs | 12 | ~8 | +50% |
| EVs | **31** | ~10 | +210% |
| VLPs | 9 | (不存在) | **新增** |
| Physical Methods | 19 | (不存在) | **新增** |
| Base/Prime Editors | **27** | (不存在) | **新增** |
| Safety | **27** | ~15 | +80% |
| Clinical Translation | 14 | ~10 | +40% |
| Discussion | 9 | ~10 | -10% |
| Conclusion | 10 | ~10 | 持平 |
| **总计** | **228** | **~116** | **+97%** |

## 3. 模拟同行评审结果

完整评审报告见 `data/dr-review-2026-04-27-10-28.md`。

### 3.1 评分汇总

| Reviewer | Role | Recommendation | Score | Key Issue |
|----------|------|---------------|-------|-----------|
| EIC | *ADDR* 主编 | Major Revision | 39.25 | 引用映射断裂 + 无跨平台比较 |
| R1 | Cochrane 方法学 | Major Revision | 39.5 | 无搜索策略/PRISMA + 无 risk-of-bias |
| R2 | UPenn 基因治疗 | Major Revision | 42.5 | 遗漏 landmark studies |
| R3 | FDA CBER | Major Revision | 42.75 | 事实性错误 + 缺监管视角 |
| DA | Devil's Advocate | 4 CRITICAL | — | Delivery 非真正瓶颈 + 数据-结论脱节 |
| **平均** | | **Major Revision** | **41.0** | |

### 3.2 与 04-27 baseline 审稿对比

04-27 baseline（5 SQ, 33 引用）的审稿结果：5 位模拟审稿人**全票 Reject**（36/100），主要问题是引用映射断裂（P0）、文献覆盖不足（33 vs 100+）、无原创框架、pro-LNP 偏向。

| 维度 | 04-27 baseline | 实验 | 变化 |
|------|---------------|------|------|
| 平均分 | 36/100 | **41/100** | **+5** |
| 决策 | **全票 Reject** | **全票 Major Revision** | **升一档** |
| 引用映射 | CRITICAL (broken) | CRITICAL (broken) | **未改善** — 根因是 Writer 的 [E]→[N] bug |
| 文献覆盖 | 33 篇，缺 NTLA-2001 等 | 50 篇，仍缺 NTLA-2001 等 | **部分改善** — 量多了但缺同样的 landmark |
| 偏向性 | pro-LNP bias | 更平衡（新增 VLP/Physical/BE sections） | **显著改善** |
| 分析深度 | 描述性堆砌 | 描述性堆砌 + 更多表格 | **略有改善** — 表格增加但仍缺综合分析 |

### 3.3 审稿人共识问题（CONSENSUS-5/4/3）

**所有审稿人一致认同的 3 个问题（CONSENSUS-5）：**

1. **引用映射 [E]→[N] 断裂** — 这是 Writer 的已知 P0 bug，与本次参数调整无关
2. **遗漏 landmark 临床项目** — NTLA-2001、VERVE-101、EDIT-101 等。根因是 Researcher 的搜索策略侧重基础研究论文，不覆盖临床试验结果论文（NEJM/Lancet 等）
3. **"No in vivo viral CRISPR trial" 事实性错误** — LLM 从 2019 年综述中继承了过时结论，重复了 4 次

**4/5 审稿人认同的 3 个问题（CONSENSUS-4）：**

4. 无系统搜索方法论 — DR 不是系统综述，需在报告中声明
5. 描述性堆砌而非分析性综合 — Writer prompt 设计问题
6. 缺少跨平台统一比较表 — Writer outline 阶段未要求

## 4. 哪些参数改动有用，有多大用

### 4.1 有显著效果的改动

| 改动 | 效果 | 证据 | ROI |
|------|------|------|-----|
| **Coordinator 子问题 3-5 → 8-12** | **最有价值** — 直接决定了 agent 数量和覆盖面 | 12 SQ → 96 篇入库 vs 5 SQ → 40 篇 | **极高** — 改一行 prompt 换来 2.4x 论文量 |
| **Per-section evidence cap 15 → 30** | **有效** — 每 section 可引用更多论文 | LNPs 39 facts, EVs 31 facts vs baseline ~20 | 高 — 直接提升单 section 引用密度 |
| **Outline sections "6-10" → "8-15"** | **有效** — 产生了 12 个 sections 覆盖 3 个新主题 | VLPs / Physical / Base Editors 三个独立章节 | 高 — 新主题 = 新的论文引用空间 |
| **DR_MAX_SEARCH_RESULTS 30 → 60** | **可能有效但无法隔离** — 与子问题数增加耦合 | 每次搜索返回 60 候选，但实际入库率取决于 reranker | 中等 |

### 4.2 无效或浪费的改动

| 改动 | 为什么无效 | 证据 |
|------|-----------|------|
| **maxStepsPerAgent 18 → 999** | Researcher agents 自然在 16-19 步完成，从未接近 999 | Peak context 仅 6.2%，远低于 80% 触发线 |
| **maxWriterSteps 20 → 999** | Writer AgentLoop 仅用 6 步就完成 evidence gathering | Writer done: 6 steps, peak ctx 22.2% |
| **maxRounds 2 → 4** | Evaluator 判定 sufficient=true 直接进 Writer，从未触发第 2 轮 | 只有 1 轮 researching，evaluator 判 all adequate |

### 4.3 瓶颈不在"限制太小"

实验揭示了一个重要认知：**当前 DR 的论文引用数量瓶颈不是 step/round 限制，而是以下结构性问题：**

1. **Evaluator 的 "sufficient" 门槛太低** — 所有子问题 `covered: true` + verified ratio >= 0.5 就停止。CRISPR 这种热门话题 1 轮就够。要跑多轮需要把 sufficient 改为 gap-driven + breadth-driven 混合策略
2. **Writer 的 per-section evidence cap (30) 和 section 数量 (12) 共同决定了引用上限** — 12 sections × 30 evidence/section = 360 evidence slots，但实际每个 evidence 只引用 1 篇论文的一部分，所以引用上限约为 30-60 篇独立论文
3. **引用映射 [E]→[N] 的已知 bug** — 即使 evidence 中包含了 96 篇论文的 chunks，Writer 的 section generation 使用 [E] 编号引用，最后的 reference 列表独立生成，两者没有可靠映射

## 5. 成本效率分析

| 配置 | 入库论文 | 引用论文 | 成本 | 时间 | 每篇引用成本 | 每篇引用时间 |
|------|---------|---------|------|------|------------|------------|
| 03-30 baseline | 17 | 17 | ~$2.80 | 35 min | $0.165 | 2.1 min |
| 04-27 baseline (5 SQ) | 40 | 33 | $0.39 | 28 min | $0.012 | 0.85 min |
| **实验 (12 SQ)** | **96** | **50** | **$1.26** | **30 min** | **$0.025** | **0.60 min** |

**04-27 baseline 是成本效率最优解**（$0.012/引用），因为 4.27 的模型/provider 优化（SiliconFlow 8B + Step-2-Mini planner）在 5 SQ 下已经达到了很好的平衡。

**实验的成本效率**比 baseline 差（$0.025 vs $0.012），但引用**绝对数量**增加了 52%（33→50），覆盖面更广（新增 3 个独立主题），审稿评分从 Reject 升到 Major Revision。**投入 3x 成本换来了质的提升（Reject→Major Revision）**。

## 6. 建议的下一步改进方向

### 6.1 P0：引用映射修复（已知 bug，最高优先级）

**现状**：Writer assembly 的 [E]→[ctx-xxx]→[N] 映射链断裂。并行 section generation 的 [E] 是 section-local 编号，最终 reference list 独立生成，两者无对应关系。

**建议方案**：Writer 生成时维护全局 evidence→reference 映射表。每个 section 生成时传入 objectId→reference 的映射，确保 [E] 编号在 section 间一致，最后统一替换为 [N]。

**预期收益**：消除所有审稿人的 CRITICAL #1。这一项修复可能直接把评分从 41 提升到 55+（Major Revision 区间的中上段）。

### 6.2 P1：搜索策略改进——覆盖临床试验文献

**现状**：Researcher agents 的搜索偏向基础研究论文（Nature, Science, ACS Nano 等），不覆盖临床试验结果论文（NEJM, Lancet, JAMA）。导致遗漏 NTLA-2001、VERVE-101、EDIT-101 等 landmark 临床数据。

**建议方案**：
- 在 search_online 的 query rewrite 中加入 "clinical trial results" / "phase 1/2/3" 等关键词
- Evaluator 增加 "clinical evidence coverage" 检查维度——如果话题涉及 clinical translation 但 evidence 中无临床试验数据，标记为 gap
- 考虑增加 ClinicalTrials.gov 作为搜索源（或让 Researcher prompt 明确要求搜索临床试验）

**预期收益**：消除 CONSENSUS-5 的 #2 和 #3（遗漏 landmark + 事实性错误），预期 +8-12 分。

### 6.3 P1：事实性声明验证机制

**现状**：LLM 从综述论文中继承过时结论（"no in vivo viral CRISPR trial"），重复 4 次无人纠正。

**建议方案**：
- Writer 的 coherence review 阶段增加 fact-checking 子任务：对报告中的关键事实声明（临床试验状态、审批状态、统计数据）用 search_library 或 search_online 交叉验证
- 对 "no X exists" 类否定性声明施加更高验证标准——让 LLM 在生成前确认数据源
- 代码层面：在 Writer prompt 中加入 "Do NOT claim the absence of clinical trials without verifying against the evidence registry" 等约束

**预期收益**：消除事实性错误，提升可信度。与 P1 搜索改进配合效果最佳。

### 6.4 P2：Writer prompt 从"描述性堆砌"改为"分析性综合"

**现状**：Writer 的 section generation prompt 要求 "Write flowing prose using the evidence provided"，导致每个 section 按 "Study X did Y, Study A did B" 模式堆砌。审稿人期望的是提取 design principles、trade-offs、decision frameworks。

**建议方案**：修改 section generation prompt 为：
- "Lead with the design principle or insight, then cite specific studies as supporting evidence"
- "Identify contradictions or trade-offs across studies in this section"
- "For the Discussion section, provide a decision framework (e.g., tissue→platform flowchart)"
- "Include a master comparison table comparing all platforms"

**预期收益**：Originality 维度从 25-30 提升到 50-60，Argument Coherence 从 50-60 提升到 70-75。预期总分 +10-15。

### 6.5 P2：Writer 禁止绝对性判断——限定论述范围

**现状**：Writer 生成绝对性否定声明（"no registered clinical trial has yet combined an in vivo viral delivery system with CRISPR-Cas9"），重复 4 次且事实错误。EDIT-101（NCT03872479, AAV5, LCA10, 2020 年 3 月首例给药）和 EBT-101（NCT05144386, AAV9, HIV, 2022 年 7 月首例给药）均已存在。R3 标为 CRITICAL，所有审稿人独立指出。

**两层问题**：

1. **Prompt 层缺乏范围限定要求**。学术写作的基本纪律是限定论述范围："to our knowledge"、"based on the studies identified in this review"、"as of [date]"。LLM 默认生成的是百科全书式的绝对陈述（"X is Y"、"no X exists"），不符合学术写作规范。

2. **否定性声明比肯定性声明更危险**。"Study X achieved 29% editing" 即使数字有误也只是精度问题；"no trial has ever done X" 只需一条反例就完全崩塌。否定性声明的验证标准应该远高于肯定性声明——但当前 Writer 对两者没有区分。

**根因分析**：LLM 从 2019 年综述论文（Xu et al. 2019, Viruses）中继承了 "no registered trial" 的结论。该结论在 2019 年可能正确，但到 2026 年已过时 7 年。Writer 没有 fact-checking 机制来发现从旧综述继承的过时事实——它把 evidence 中的每一句话都当作当前事实使用。

**建议方案**：

Writer section generation prompt 增加：
- "NEVER make absolute negative claims ('no X exists', 'no study has shown Y'). Always qualify with scope, date, and evidence limitations."
- "For any claim about the absence of something (trials, studies, data), add 'based on the evidence reviewed herein' or 'to our knowledge as of [year]'."
- "Prefer hedged formulations: 'few studies have examined' over 'no study has examined'; 'limited clinical data exist' over 'no clinical data exist'."

Writer coherence review 阶段增加 fact-checking 子任务：
- 扫描报告中的否定性声明（正则匹配 "no registered", "no study has", "has not been", "absence of"）
- 对每条否定声明用 search_library 或 search_online 交叉验证
- 将无法验证的否定声明改为限定性表述

**预期收益**：消除 R3 CRITICAL W1（事实性错误），同时提升报告的学术严谨度。与 §6.2（搜索策略覆盖临床文献）配合效果最佳——先搜到临床试验文献，Writer 自然不会声称"不存在"。

### 6.7 P2：Evidence registry 增加实验类型标注

**现状**：Evidence chunks 不区分 in vitro / in vivo animal / clinical 数据。Writer 将 HEK293T 99% 编辑效率和 rd12 小鼠 0.30% 校正放在同一张表格，被审稿人批评。

**建议方案**：
- 在 evidence ingestion 阶段，让 Researcher agent 标注每条 evidence 的实验类型（in vitro / in vivo animal / NHP / clinical human）
- Writer 生成表格时按实验类型分层展示
- Abstract 中明确区分 in vitro 和 in vivo 数据

**预期收益**：消除 DA CRITICAL C1 和 R1 W2。

### 6.8 P2：Evaluator 增加 breadth-driven 逻辑

**现状**：Evaluator 只做 gap-driven 判断——所有子问题 covered 就停止。热门话题 1 轮就够。

**建议方案**：
- 在 Evaluator 的 sufficient 判断中增加论文数量门槛（例如 `allAdequate && totalKeyPapers >= 60 && verifiedRatio >= 0.5`）
- 或者：在 Orchestrator 中增加 "breadth round" 选项——Evaluator 判 sufficient 后，如果当前论文数 < 目标数，Coordinator 重新生成**新角度**的子问题（而非填 gaps）

**预期收益**：解决 "12 SQ 但只跑 1 轮" 的问题，有望达到 80-120 篇入库。

### 6.9 P3：报告模板增加方法学声明

**现状**：DR 报告没有 Methods section，审稿人（尤其是 R1 Cochrane 方法学专家）将其按系统综述标准审查，打出 Methodological Rigor 20/100。

**建议方案**：在 Writer 输出模板中自动插入 Methods section，声明：
- "This report was generated using an automated literature retrieval and synthesis pipeline (CiteMine Deep Research)"
- 列出搜索的数据库（PubMed, S2, CrossRef, OpenAlex, arXiv, bioRxiv, CORE）
- 列出搜索日期、查询策略、入库论文数
- 声明"This is a narrative review, not a systematic review"

**预期收益**：Methodological Rigor 从 20-35 提升到 50-60（审稿人不会再按 PRISMA 标准审查）。

## 7. 推荐的默认参数

基于本次实验结果，建议的 DR 默认参数：

| 参数 | 当前默认 | 建议默认 | 理由 |
|------|---------|---------|------|
| `maxStepsPerAgent` | 18 | **18（不变）** | Agents 自然 16-19 步完成，999 无意义 |
| `maxWriterSteps` | 20 | **20（不变）** | Writer 仅用 6 步，20 已足够 |
| `maxRounds` | 2 | **2（不变）** | Evaluator 1 轮就判 sufficient，需先改 Evaluator 逻辑 |
| Coordinator 子问题 | "3-5" | **"5-8"** | 5 太少（33 引用），12 太多（成本 3x 但引用只 +52%），折中 5-8 |
| `DR_MAX_SEARCH_RESULTS` | 30 | **40** | 30→60 ROI 不明确，40 是保守折中 |
| Per-section evidence cap | 15 | **20** | 15 太少，30 过度（很多 NR 填充），20 是甜点 |
| Outline sections | "6-10" | **"6-12"** | 允许更多 sections 但不强制 |
| Outline schema max | 12 | **15** | 给 LLM 空间但不鼓励过度拆分 |

**注意**：本次实验的参数（999/60/30/"8-15"）应**恢复**为上述建议默认值。当前代码中的极端值仅用于实验。

## 8. 结论

### 8.1 实验是否达到目标

**部分达到。** 目标是 100 篇引用，实际达到 50 篇（入库 96 篇）。引用数的瓶颈不在于能搜到多少论文，而在于 Writer 的 section 结构和 evidence 分配机制决定了引用上限。

### 8.2 最重要的发现

1. **子问题数量是最有效的调节杠杆**。从 5→12 个子问题，入库论文从 40→96（+140%），引用从 33→50（+52%），成本仅从 $0.39→$1.26。这是改一行 prompt 换来的最大收益。

2. **Step/round 限制不是瓶颈**。maxStepsPerAgent=999 和 maxRounds=4 都没被用到。真正的约束是 (a) Evaluator 的 sufficient 判断，(b) Agent 的 todo plan 完成。

3. **Writer 的引用上限 ≈ sections × 3-5 篇/section**。12 个 sections 引用了 50 篇，平均每 section ~4 篇独立论文。即使 evidence cap 从 15→30，单 section 引用的独立论文数并没有翻倍——因为多条 evidence 可能来自同一篇论文的不同 chunks。

4. **审稿评分从 Reject (36) → Major Revision (41)**。扩容改善了覆盖面和平衡性，但核心结构性问题（引用映射、事实性错误、缺少分析性综合）没有因为"论文更多"而消失。这些问题需要 Writer 和 pipeline 层面的改进，不是调参数能解决的。

5. **成本-质量 sweet spot 在 5-8 个子问题**。5 SQ = $0.39 / 33 引用 / Reject；12 SQ = $1.26 / 50 引用 / Major Revision。推荐默认 "5-8" 作为平衡点。

### 8.3 优先级排序

如果只能做 4 件事：

1. **修引用映射 [E]→[N]**（P0，消除 CRITICAL #1，预期 +14 分）
2. **搜索策略覆盖临床文献**（P1，消除 CRITICAL #2-3，预期 +10 分）
3. **Writer prompt 改为分析性综合**（P2，"引而不论"→"论从证出"，提升 Originality + Coherence，预期 +12 分）
4. **Writer 禁止绝对性判断 + fact-checking**（P2，消除事实性错误 + 提升学术严谨度，预期 +5 分，与 #2 配合效果叠加）

四项都做完预期评分：41 + 14 + 10 + 12 + 5 = **~82/100**（Accept 区间），从当前的 Major Revision 直接到 Accept。

其中 #3 和 #4 是 Writer prompt 层面的两个互补改进——#3 解决"怎么论"（从描述性堆砌到分析性综合），#4 解决"论的边界"（不做绝对断言，限定范围，否定声明交叉验证）。两者配合代表了从"搬运工"到"学术写作者"的转变。
