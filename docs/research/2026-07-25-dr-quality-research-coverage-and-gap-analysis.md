# DR 综述质量调研汇总、覆盖审计与补充研究

> 日期：2026-07-25
> 状态：调研与讨论材料，不是实施方案
> 范围：Researcher、语料充分性、Outline、Writer、Reviewer、Revision、Agent Harness、修改审计与评估
> 本轮未修改 Prompt、模型配置、DR 控制流或质量门禁，也未运行付费 E2E

## 1. 报告目的

过去几轮调研已经积累了大量材料，但证据分布不均。Reviewer、Revision、Agent 架构替代方案和本地失败轨迹研究得较深，研究问题怎样演化、语料何时足够、人类作者怎样形成论证，以及 Prompt 和 Harness 改动怎样证明没有过拟合，研究得相对浅。

本报告完成三件事：

1. 汇总从 2026 年 3 月到 7 月形成的本地结论、外部调研和用户决策。
2. 区分已经研究充分、只有方向性证据、仍然不能下结论的部分。
3. 对薄弱部分补充方法论文、实证研究、作者访谈、编辑实践和自动综述系统实验。

这不是另一套新架构。报告不会把某个方法学流派、某篇 Agent 论文或某次 E2E 的局部经验直接升级成全局规则。

## 2. 固定目标与研究边界

### 2.1 产品目标

CiteMine DR 的目标是写出更好的叙事综述，帮助用户理解一个领域。质量提升必须同时覆盖：

- Prompt
- 检索与证据工具
- 质量检查
- Reviewer
- Revision
- Harness 和状态传递
- 可重复评价

局部正确不等于整体正确。任何改动都要证明它改善完整综述，而不是只让某个 Reviewer 分数、某种题型或某条风格规则更容易通过。

### 2.2 五条固定研究主线

后续讨论继续围绕五条主线，不被某个 Reviewer schema 或某种 Ledger 改写：

1. 如何把研究问题分解成能发现争论、机制和因果边界的检索任务。
2. 如何判断语料足以支持综合，而不是只看篇数、引用率或固定阈值。
3. 如何让大纲承担论证架构，而不是把 Researcher 的分类原样搬成章节。
4. 如何让逐节 Writer 保持全文连贯，同时控制证据噪声、重复、上下文膨胀和幻觉。
5. 如何让确定性检查、语义 Reviewer 与 Revision 修复真实问题，同时不破坏正确原文。

### 2.3 已确认的不变量

以下决策来自长期实验和用户明确反馈，不因这轮补充调研自动失效：

- Researcher 保持并行，Writer 保持顺序写作。
- 不恢复 evidence preallocation。
- 不要求每节经过独立 Reviewer 循环。
- 完整草稿完成后进行一次独立 Reviewer，再由 Writer 执行有目标的 Revision。
- 大纲保持轻量，并允许随着理解变化。
- 题型、叙事角色和来源例子都不是穷举类型系统。
- 代码负责二值不变量，Prompt 负责需要语义判断的质量。
- 文风规则继续保留，包括禁词、禁分号、禁破折号和括号限制。
- 文风规则提高可读性，但不应自动授权无关事实重写或全稿重写。
- 不使用 Git 回滚替代逐项清查和手工修正。
- 当前模型配置继续以 DeepSeek 官方 V4 承担生成和推理，SiliconFlow 承担嵌入与重排。本报告不改变该配置。

## 3. 调研方法与证据分层

### 3.1 本地材料

本轮重新梳理了以下证据：

- 2026 年 3 月至 7 月 DR 设计和实施文档
- 16 份以上历史 DR 报告及其质量评价
- CRISPR、药学、认知神经科学、性别研究和领域数据库题型的 E2E 记录
- Writer token、成本、缓存、搜索和上下文轨迹
- 领域数据库接入前后的 Prompt、工具和校验变更
- 最近四份专项调研报告
- 两个历史任务及相关讨论的恢复记录

核心本地文档包括：

- [DR 综述质量系统全景审计](./2026-07-24-dr-literature-review-quality-system-audit.md)
- [DR 综述工作流、Agent Harness 与修订审计扩展调研](./2026-07-24-dr-review-workflow-harness-and-audit-survey.md)
- [DR 综述生成架构证据审查与替代方案报告](./2026-07-24-dr-architecture-evidence-and-alternatives-review.md)
- [DR Reviewer、校验与 Revision 架构调研](./2026-07-24-llm-review-validation-revision-architecture.md)
- [Writer Pipeline Redesign](../plans/2026-04-28-writer-pipeline-redesign.md)
- [Writer Context 膨胀分析](../plans/2026-05-07-writer-context-bloat-analysis.md)
- [DR 报告质量全面评估](./2026-05-14-dr-report-quality-comprehensive-evaluation.md)
- [DR 质量回归调查](./2026-05-12-dr-quality-regression-investigation.md)
- [DR 报告信息架构与 Provenance](../plans/2026-07-23-dr-report-information-architecture-and-provenance.md)

### 3.2 外部证据

外部材料按迁移可信度分为五层：

| 层级 | 证据 | 可支持什么 | 主要限制 |
|---|---|---|---|
| A | 综述方法学原始论文、实证研究、正式标准 | 定义问题、揭示人类工作流和评价限制 | 不一定针对 LLM |
| B | 有人工评价和消融的自动综述系统论文 | 候选机制和可测假设 | 多集中在计算机科学 |
| C | 编辑、资深作者和期刊实践 | 真实质量标准和工作流 | 常缺少对照实验 |
| D | 通用 Agent 与长上下文研究 | Harness、上下文和评估机制 | 任务与叙事综述不同 |
| E | 博客、产品说明和二手总结 | 提供候选方向 | 不能单独支撑架构决策 |

### 3.3 迁移规则

外部结论进入 CiteMine 前需要依次通过：

1. 它解决的是不是 CiteMine 已经观测到的问题。
2. 它是否占据现有能力矩阵中的独特格子。
3. 它依赖的任务、语料、模型和评价是否与 CiteMine 相近。
4. 它是否会破坏已经由本地 E2E 支持的不变量。
5. 它能否通过冻结语料和跨领域 held-out 评价。

## 4. 结论先行

### 4.1 当前系统不是缺少一套完整 Harness

当前实现已经存在任务、进度、证据注册表、冲突、轻量大纲、Writer handoff、事件、版本和 Reviewer 结果。完整 Inquiry Ledger、Progress Ledger 或双图中心 Harness 会大量复制现有状态。

证据支持的是补足少数接口缺口，而不是把系统整体改造成新的中心化架构。真实缺口主要是：

- 研究问题变化没有明确的理由记录。
- 语料充分性缺少分层定义。
- Outline 的论证目的和证据来源没有稳定区分。
- Writer 的 active context 没有独立验证。
- Reviewer issue 与 Revision change 之间缺少可核对关系。
- Revision 后没有验证原问题是否关闭，以及是否引入新损伤。

### 4.2 调研最明显的证据失衡已经被补上

此前研究对 Reviewer 和 Revision 偏厚，对上游研究和中游综合偏薄。本轮补充后，五条主线都有了可引用的方法或实证基础，但深度仍不相同。

最重要的新结论有六条：

1. 研究问题不是一次性拆完的查询树。它应当在证据出现后继续收窄、扩展或改写，但每次变化要留下理由。
2. “语料足够”至少包含检索充分、覆盖充分和综合充分三层，三者不能由一个固定篇数或一个 saturation 分数替代。
3. 高质量综合可以拆成一组跨方法重复出现的操作，但不能拆成固定章节模板。
4. Writer 的瓶颈不是上下文窗口名义长度，而是证据选择、位置、重复和可验证性。
5. Reviewer issue 只是待验证的质量主张，不是真值。低人际一致性和 LLM judge 偏差要求 Revision 在执行前核对 issue 的依据和影响范围。
6. Prompt 或 Harness 改动必须以冻结语料、单因素变化、重复 trial、跨领域 held-out 和修改保真共同评价。

### 4.3 下一步最高价值不再是继续横向收集框架

目前外部方法和系统家族已经覆盖较广。继续增加第九或第十种 Agent 框架，边际价值很低。当前最缺的是项目内因果证据：

- 哪个现有组件真正改善了完整综述。
- 哪种 active context 策略适合 DeepSeek V4 和当前证据库。
- Reviewer 报告的 issue 有多少是真阳性、假阳性和遗漏。
- 什么信号能表示综合结论已经稳定。

因此，本轮报告之后应先讨论研究假设和验证设计，再决定是否实施。

## 5. 调研覆盖与深度矩阵

评级含义：

- 深：有多类外部证据、明确本地证据和可检验结论。
- 中：有较强方法依据，但本地因果验证不足。
- 浅：只有少量迁移证据，或尚无可操作定义。

| 主题 | 此前深度 | 本轮补强 | 当前深度 | 仍然未知 |
|---|---:|---|---:|---|
| 当前控制流与历史决策 | 深 | 任务历史再召回 | 深 | 各组件独立因果贡献 |
| 研究问题分解与演化 | 浅 | 机制综述、复杂问题框架、批判解释综合 | 中 | CiteMine 中何时改题，怎样测改得对 |
| 争议与反证发现 | 浅 | disagreement 实证、refutational synthesis | 中 | 隐性争议的可靠召回率 |
| 检索停止 | 浅 | 统计 stopping、capture-recapture、living review | 中到深 | 开放网络语料中的可靠 denominator |
| 覆盖充分性 | 浅 | qualitative sampling、复杂检索、信息力 | 中 | 跨题型统一但非单一的表示 |
| 综合充分性 | 很浅 | meaning saturation、理论挑战和结论稳定 | 浅到中 | 可计算且不 Goodhart 的停止信号 |
| Outline 论证架构 | 中 | 真实作者访谈、综合方法、动态 outline 系统 | 中到深 | 当前 Outline 改动的实际收益 |
| 异质性与因果综合 | 浅 | realist、causal assessment、SWiM、Cochrane | 中 | 跨领域 claim-matched 权重策略 |
| Writer 顺序连贯 | 深 | 自动综述系统和人类访谈交叉验证 | 深 | 全文上下文和 handoff 的最佳配比 |
| Writer active context | 中 | Lost in the Middle、RULER、检索与压缩研究 | 中到深 | DeepSeek V4 上的保真曲线 |
| 工具结果与证据界面 | 中 | OpenScholar、Scholar QA、structured mediation | 中 | study-level grouping 的最佳结构 |
| Reviewer 质量 | 深 | peer review 可靠性、编辑实证 | 深 | CiteMine Reviewer 的 precision 和 recall |
| Revision 保真 | 中到深 | RARR、作者更新访谈、影响传播 | 深 | 局部修改对全文的真实传播范围 |
| 文风与可读性 | 深 | SANRA 边界和严重性校准 | 深 | 不同语言和领域的阈值差异 |
| LLM judge 可靠性 | 中 | 位置、冗长、自我偏好和扰动研究 | 深 | 当前 judge 在 CiteMine rubric 上的偏差 |
| 防过拟合评价 | 中 | 多 Prompt、重复 trial、冻结集设计 | 中到深 | 能承担成本的最小 trial 数 |
| 长期更新与新鲜度 | 浅 | living review 和更新标准 | 中 | 产品是否需要持续监测 |
| 高级作者真实工作流 | 浅 | 11 位综述作者访谈、作者与编辑实践 | 中 | 医学、社科和跨学科的同类访谈 |
| 完整叙事综述 benchmark | 浅 | OpenScholar、SurveyForge、SurveyGen-I | 浅 | 跨领域、非参考答案依赖的可靠 benchmark |

## 6. 主线一：研究问题怎样分解并随证据演化

### 6.1 固定查询树为什么不够

复杂综述的初始问题通常只提供方向。Critical Interpretive Synthesis 把初始问题描述为 compass，而不是 anchor。问题可以在取样、解释和理论形成过程中逐渐明确。关键不是允许模型任意改题，而是要求每次变化有可解释的触发证据。

[Critical Interpretive Synthesis 原始论文](https://link.springer.com/article/10.1186/1471-2288-6-35)强调，复杂证据综合不只是聚合结果。研究者需要在新证据出现时反复比较概念、检查反例，并用后续取样挑战正在形成的解释。

[Gathering Evidence of Mechanisms](https://www.ncbi.nlm.nih.gov/books/NBK543862/)提供了更具体的机制问题分解方式。不是把机制的全部组件都变成检索问题，而是识别对结论有影响、又存在争议的关键特征，然后针对实体、活动、组织关系和替代解释收集判别性证据。

可迁移的通用模式是：

> 主问题 → 候选解释或因果链 → 有争议的关键假设 → 能区分解释的证据问题

这是一种操作顺序，不是药学专用分类，也不是要求所有题目都采用机制框架。

### 6.2 问题维度应由目的触发

[复杂干预问题框架综述](https://gh.bmj.com/content/4/Suppl_1/e001107)比较了 38 种问题框架。没有一个框架同时充分覆盖情境、利益相关者视角、时间地点和定性问题。简单 PICO 变体无法承担所有复杂问题。

[系统综述设计差异研究](https://link.springer.com/article/10.1186/2046-4053-1-28)同样表明，综述在目标、聚合或配置方式、结构和深度上存在系统差异。

因此不应设计一个穷举题型表。更稳妥的是按任务目的激活少量问题维度，例如：

- 效果问题关注比较对象、结局、时间和异质性。
- 机制问题关注中间过程、必要条件和替代解释。
- 发展史问题关注研究传统、概念变化和历史拐点。
- 争议问题关注相互冲突的结论、方法差异和适用边界。
- 政策或实践问题关注情境、实施条件、利益相关者和外部有效性。

这些只是候选维度。Agent 应根据问题和已见证据选择，不应被代码强制为固定流程。

### 6.3 争议发现不能只依赖显式否定词

[大规模科学分歧研究](https://elifesciences.org/articles/72737)在 400 多万篇论文中区分论文级分歧和共同体级分歧，并发现分歧表达受领域文化影响。显式 cue phrase 可以提供高精度发现信号，但会漏掉隐性分歧，也会产生误报。

这意味着：

- cue phrase、citation polarity 和结论冲突可以帮助发现候选争议。
- 最终争议判断仍需要比较研究设计、样本、结局、情境和论证。
- Reviewer 不能因为两篇论文表面结论不同就自动要求 Writer 裁决。
- Writer 也不能把所有不一致都解释成同一种异质性。

### 6.4 对当前系统的研究含义

目前没有证据支持用完整 Inquiry Ledger 替换 Coordinator 和 Researcher。更值得验证的是较小的可观察状态：

- 初始研究问题
- 当前子问题
- 子问题变化的触发证据
- 该变化是收窄、扩展、拆分还是否定
- 尚未解决的替代解释

这些字段是否需要进入持久状态，仍应由本地 replay 或 shadow experiment 决定。

### 6.5 当前不能下的结论

- 不能规定所有题目必须先生成因果图。
- 不能把 PICO、CMO 或任何单一框架设为通用 schema。
- 不能把显式 disagreement cue 当作争议真值。
- 不能证明动态改题一定优于当前固定任务，除非控制语料、模型和成本做配对实验。

## 7. 主线二：语料何时足够

### 7.1 “足够”必须拆成三层

本轮最重要的概念澄清是，语料充分性至少包含三种不同问题。

| 层次 | 核心问题 | 可用证据 | 不能替代它的指标 |
|---|---|---|---|
| 检索充分 | 还遗漏了多少相关文献 | recall、confidence、unseen mass、源间重叠 | 已下载篇数 |
| 覆盖充分 | 主要主题、情境、研究设计、争议和边界是否被覆盖 | 维度覆盖、反例覆盖、来源多样性 | 引用率、期刊分 |
| 综合充分 | 新证据是否还会实质改变关系、边界或结论 | 结论稳定、理论挑战、异质性解释变化 | 连续若干篇没有新关键词 |

三层可以分别不足。检索 recall 很高，不代表主要争议都被理解。主题都出现过，也不代表证据足以形成稳定解释。

### 7.2 检索充分可以部分统计化

[统计 stopping criteria 研究](https://doi.org/10.1186/s13643-020-01521-4)指出，主动学习筛选的难点是未知的相关文献总量。可靠停止规则需要同时声明目标 recall 和置信度，而不是使用任意的“连续 N 篇无关”。

[2024 年 stopping commentary](https://link.springer.com/article/10.1186/s13643-024-02699-7)进一步强调：

- 可靠性先于工作量节省。
- 应跨 recall 目标、置信度、模型、数据集和多次 trial 评价。
- 某些连续排除启发式在低分位下 recall 可非常差。
- living review 的分批新文献仍缺乏充分研究。

[Quant 与 QuantCI](https://arxiv.org/abs/2106.09871)尝试估计未见相关文献，但仍依赖模型校准和候选集合定义。

[Capture-recapture 研究](https://www.sciencedirect.com/science/article/pii/S0895435611001107)可以通过多个来源的重叠估计遗漏，但它对有限总体、来源依赖和模型选择敏感。它可以成为辅助信号，不能直接解决开放网络叙事综述的充分性。

### 7.3 覆盖充分依赖问题范围和证据丰富度

[Greenhalgh 与 Peacock](https://www.bmj.com/content/331/7524/1064.abstract)审计复杂证据检索后发现，协议内数据库和手工检索只贡献了约 30% 的最终来源，雪球、专家知识和联系作者贡献很大。复杂综述中的发现不是一次数据库查询可以完整覆盖的。

定性综合对样本选择的经验也有启发。Cochrane 指南不建议使用任意篇数，要求考虑材料丰富度、问题相关性、情境和人群广度、分析方法与团队经验。

[Information power](https://pubmed.ncbi.nlm.nih.gov/26613970/)提出，样本是否足够取决于研究目标、样本特异性、理论基础、材料质量和分析策略。这个概念来自定性研究，只能作为类比，不能直接变成论文数量算法。

### 7.4 综合充分不同于主题出现

[Code saturation 与 meaning saturation](https://pubmed.ncbi.nlm.nih.gov/27670770/)的区分很重要。研究中较少样本就能达到“已经听过这些主题”，但需要更多材料才能理解主题内部的差异和含义。

迁移到综述时：

- 发现主要主题类似于 code saturation。
- 理解主题之间的关系、边界和例外更接近 meaning saturation。
- 形成能够经受反例的解释又更进一步。

这说明 topic coverage 只能是中间信号。

### 7.5 一个更稳妥的充分性表示

当前证据支持“多维证据状态”，不支持“单一饱和分数”。候选维度包括：

- 问题范围是否稳定
- 主要概念和结果是否有独立来源支持
- 是否检索到相反或不一致证据
- 关键情境和人群是否覆盖
- 主要研究设计是否覆盖
- 结论是否依赖单一论文或单一来源
- 新证据是否改变论证关系或边界
- 仍有多少未解决的高影响问题

这些维度首先应作为诊断，不应立即成为停止门禁。否则它们很快会被 Agent 当作填表目标。

### 7.6 新鲜度是另一个问题

“本次综合已经足够”和“报告仍然新鲜”不能混为一谈。

[BMJ 关于系统综述更新的指导](https://www.bmj.com/content/354/bmj.i3507)建议在问题仍重要，而且新证据或新方法可能实质影响结论时更新。Cochrane 也把更新判断与证据权重、确定性和结论变化联系起来，而不是固定日历或新增篇数。

因此未来若做 living review，更合适的触发信号是：

- 新证据改变主要结论
- 新证据改变证据确定性
- 新证据引入新的边界条件
- 新方法使原分析失效

### 7.7 当前不能下的结论

- 不能用固定篇数代表充分。
- 不能用连续 N 次无新结果代表综合完成。
- 不能把定性研究的 saturation 直接编码成论文停止规则。
- 不能把检索 recall 估计当作论证充分性。
- 不能在没有本地失败成本数据时设新的硬阈值。

## 8. 主线三：从异质证据形成论证与大纲

### 8.1 高质量综合有哪些重复出现的操作

跨 realist synthesis、meta-ethnography、critical interpretive synthesis、meta-narrative 和 narrative synthesis，反复出现的不是统一章节，而是以下操作：

1. 比较不同研究使用的概念和测量。
2. 翻译或对齐相近概念。
3. 识别相互支持的模式。
4. 保留并解释相反证据。
5. 按与研究问题相关的理由分组。
6. 根据 claim 所需证据评价研究设计。
7. 通过情境、机制和边界条件解释异质性。
8. 建立一条 line of argument。
9. 用反例和后续证据挑战这条论证。
10. 区分已知、合理解释和仍然未知。

[Realist synthesis](https://bmjopen.bmj.com/content/8/9/e023117)常用 juxtapose、adjudicate、reconcile、consolidate 和 situate 等操作，把证据放入情境、机制和结果关系中。

[Meta-narrative 标准](https://pmc.ncbi.nlm.nih.gov/articles/PMC3558334/)强调实用主义、多元主义、历史性、争论、反思和同行评议。它适合研究多个传统如何形成不同问题和证据标准。

[Meta-ethnography 方法审查](https://pmc.ncbi.nlm.nih.gov/articles/PMC6380066/)说明 reciprocal、refutational 和 line-of-argument synthesis 可以同时存在，不是互斥模式。

[SWiM 指南](https://www.bmj.com/content/368/bmj.l6890)要求在没有 meta-analysis 时说明为什么按特定人群、干预、结局或设计分组，并明确报告异质性和综合方法。

[Cochrane 异质性指南](https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-10)提醒，当方向和不一致使平均值具有误导性时，不应强行平均。预先设定的异质性分析通常比事后解释更强。

这些操作可以进入 Prompt 的思考目标，但不能被强制要求每节全部出现。

### 8.2 因果综合需要额外区分

[证据综合中的因果评估研究](https://pmc.ncbi.nlm.nih.gov/articles/PMC9543433/)发现，不同综述使用 Bradford Hill 或其他方法判断因果，但透明度和一致性不足。

需要区分：

- 效应估计是否精确
- 研究偏倚是否可接受
- 关联是否能解释为因果
- 因果假设是否适用于目标情境

GRADE 等框架回答的是特定问题和结局上的证据确定性，不是所有叙事 claim 的全局排名。CiteMine 不应硬编码一条跨领域证据等级链。

### 8.3 大纲应是论证假设

大纲最重要的职责不是容纳所有 Researcher 分类，而是给每一节一个不同的论证工作。一个节标题可以按机制、时间、争议、比较维度或证据边界组织，只要它服务全文问题。

对大纲更合适的评价问题是：

- 每节是否承担不同的认知任务。
- 节与节之间是否形成递进、对比或因果关系。
- 主要争议和边界是否有位置被处理。
- 是否有章节只是把论文按来源重新分组。
- 是否存在多个 Writer job 实际回答同一个问题。
- 新证据出现时，哪些未写部分需要调整。

### 8.4 真实综述作者访谈补上了关键证据

[Human-AI Mechanisms for Scholarly Knowledge Synthesis](https://digital.lib.washington.edu/researchworks/items/055f288c-262f-4d30-9c47-fc217c2760d0)包含对 11 位已发表综述作者的回溯访谈。六篇综述发表于 ACM Computing Surveys，四篇发表于 CHI，一篇发表于 CSCW。

访谈提供了几项比通用写作建议更直接的证据：

- 一些作者持续积累论文，写作需要时才补搜，并不存在统一的线性检索阶段。
- 新兴领域术语不稳定，标题和摘要不足以判断相关性。
- 版本重复和伪重复需要领域经验，作者本人也认为这更像 art than algorithm。
- 多位作者把把数百篇论文组织成多维分类视为最耗时、认知要求最高的阶段。
- 新论文进入后可能同时改变正文介绍、与其他研究的综合、分类、表格和图。
- 结构性更新比数值更新更难，因为它要求判断新证据是否足以重塑概念框架。

这项研究集中在计算机科学，样本只有 11 人，不能代表所有领域。但它直接支持三点：

1. 中间结构需要可修改。
2. 组织和综合不是检索完成后的机械格式化。
3. 修改需要追踪传播范围。

### 8.5 自动 Survey 系统提供候选机制，不提供通则

[SurveyForge](https://aclanthology.org/2025.acl-long.609/)使用 outline heuristics、检索记忆、子查询记忆和时间感知重排。在 10 个计算机科学主题上做了三次独立 trial，并用 20 位博士专家比较输出。它的消融支持记忆、分解和重排对其任务有贡献。

[SurveyGen-I](https://aclanthology.org/2025.ijcnlp-long.193/)使用计划更新、citation tracing、结构记忆和最终 refinement。其消融只在 Language Models 领域完成，评价高度依赖 LLM rubric。

可迁移的候选假设包括：

- 未写部分的大纲可以随已写内容调整。
- citation tracing 有助于减少二手来源漂移。
- 结构记忆可能改善跨节术语一致性。
- 最终 refinement 可能有价值。

但这些论文不能证明：

- 动态 outline 在所有领域都更好。
- 多轮 refinement 不会损伤原文。
- 它们的中心 Harness 应直接移植。
- LLM 总分提升等于叙事综述质量提升。

### 8.6 当前不能下的结论

- 不能规定所有综述都按机制、时间或争议组织。
- 不能把 concept matrix 变成 evidence preallocation。
- 不能因为 SurveyGen-I 得分高就重写现有 Outline。
- 不能强制每一节同时执行所有综合操作。
- 不能把分类体系完整度当作论证质量。

## 9. 主线四：Writer、上下文与证据工具

### 9.1 本地问题已经有直接证据

[Writer Context 膨胀分析](../plans/2026-05-07-writer-context-bloat-analysis.md)显示：

- 单个 Writer step 最大约 265K token。
- Writer 总输入约 9.3M token。
- Writer 一度占整次 DR 输入的约 58%。
- 重复 search_library 结果、巨型 chunk 和跨 step 累积共同放大 context。

这比任何外部长上下文 benchmark 更接近真实约束。当前问题不是模型窗口装不下，而是大量证据没有经过任务相关选择。

### 9.2 长窗口不等于可靠利用

[Lost in the Middle](https://aclanthology.org/2024.tacl-1.9/)发现，多文档问答和键值检索表现会随相关信息位置变化，位于中间的信息常被较差利用。

[RULER](https://arxiv.org/abs/2404.06654)说明，简单 needle test 会高估长上下文能力。多 needle、多跳和聚合任务随长度增加明显退化，很多声称支持长窗口的模型在较短长度上也未达到稳定表现。

[检索增强与长上下文比较](https://proceedings.iclr.cc/paper_files/paper/2024/hash/d75f29006df67df084e6586f1cb8458c-Abstract-Conference.html)表明，较短上下文配合检索可以在多项任务上接近更长上下文，并显著降低计算。

这些研究不直接测叙事综述，但它们共同否定“把更多 evidence 全塞进去就会更好”。

### 9.3 压缩有效，但保真需要单独验证

[RECOMP](https://proceedings.iclr.cc/paper_files/paper/2024/hash/bda88ed2892f5e61c9a9bf215c566913-Abstract-Conference.html)、[LLMLingua](https://arxiv.org/abs/2310.05736)和 [LongLLMLingua](https://arxiv.org/abs/2310.06839)显示，选择性压缩、摘要压缩和位置感知重排可以在特定 QA 或语言建模任务上大幅缩短上下文。

但科学综合的风险与普通 QA 不同：

- 少数反例可能在压缩时消失。
- 研究限制可能被压成一般性结论。
- 同一论文内的样本、方法和结论可能被拆开。
- 二手总结可能替代原始证据。
- 语义相似不代表因果或方法关系保留。

因此不能只测压缩率和最终回答分数。至少要同时测：

- 关键 claim 是否仍有原始证据。
- 反例是否保留。
- 限制和适用边界是否保留。
- study identity 是否完整。
- 引文是否仍指向真正支持该句的段落。

### 9.4 OpenScholar 揭示了 topK 的非单调关系

[OpenScholar](https://www.nature.com/articles/s41586-025-10072-4)在 2,967 个专家问题和 208 个长回答上评价检索增强科学综合。其消融显示 reranking、feedback 和 citation verification 都有贡献，其中 reranking 的影响较大。

更值得注意的是：

- 小模型从 5 个 passage 增加到 10 个 passage 可能受益。
- 继续增加证据可能降低 correctness 和 citation accuracy。
- PaperQA2 引文准确率较高，但依赖较少论文和片段式组织，覆盖和组织较弱。
- 人类偏好解释中，coverage、relevance 和 organization 都比单纯 citation 数量更重要。

这说明 evidence volume 与质量不是单调关系。Writer 需要的是可检查、按需、任务相关的 active context。

### 9.5 工具界面的研究方向

现有证据支持研究以下工具原语，而不是直接安装新的 Agent 框架：

- 按 claim 或比较维度检索证据
- 从一个 study 展开方法、结果和限制
- 查询相反证据
- 查询同一问题在不同人群或情境中的结果
- 查看某个结论的原始段落和来源身份
- 查看当前节已使用过的 papers 和 claims
- 查看其他章节已经承担的论证工作
- 在写作前对候选证据做 rerank 和去近重复

工具层提供数据和操作，不应在工具层预先判断什么是最终论证。

### 9.6 Structured mediation 提供了人机协作边界

Fok 的博士研究提出 structured mediation。其核心不是让 AI 直接替代综合，而是生成中间、可交互和可验证的结构，支持 discovery、iteration 和 verification。

对 CiteMine 的可迁移部分是：

- 中间结构应帮助用户和 Agent 找到原文。
- 结构应允许修正和重新组织。
- AI 提供 information scent 和候选关系。
- 最终概念判断仍应可追溯和可否决。

这比不可逆压缩或自动冻结 taxonomy 更符合项目原则。

### 9.7 当前不能下的结论

- 不能只因 token 很大就直接降低所有 topK。
- 不能只因压缩 benchmark 好就安装压缩库。
- 不能证明摘要 context 优于原始 chunk，除非同时测保真。
- 不能删除完整原始证据来换取短上下文。
- 不能让 evidence memory 变成新的 evidence preallocation。

## 10. 主线五：Reviewer、Revision 与修改审计

### 10.1 Reviewer 不是质量真值

[同行评议可靠性元分析](https://www.research-collection.ethz.ch/entities/publication/3672bdb1-ea9c-43dd-a203-af2210157fc9)汇总 48 项研究、19,443 篇稿件和 70 个可靠性系数。平均 ICC 或相关平方约为 .34，平均 kappa 约为 .17。同行意见一致性普遍偏低。

[JAMA 的编辑实证研究](https://jamanetwork.com/journals/jama/fullarticle/187753)分析 4,161 份 review。Reviewer 与编辑决定的一致率约为 50%，加权 kappa 很低。高质量 Reviewer 能发现更多预植入问题，但 accept 或 reject 建议与 review 质量并不等价。

因此：

- Reviewer 的局部、具体、证据化问题比总分和 verdict 更有价值。
- 同一模型换一个角色不等于独立审稿。
- 多 Reviewer 一致也不自动等于正确。
- Revision 不应机械执行所有 Reviewer 建议。

### 10.2 LLM judge 有系统偏差

[Judging LLM-as-a-Judge](https://proceedings.neurips.cc/paper_files/paper/2023/file/91f18a1287b398d378ef22505bf41832-Paper-Datasets_and_Benchmarks.pdf)记录了位置偏差、冗长偏差和自我增强偏差。交换答案顺序能降低部分位置偏差，但不能消除内容偏差。

[Prompt formatting sensitivity](https://proceedings.iclr.cc/paper_files/paper/2024/hash/6c0e99d736da621403018ca7b32b1a4d-Abstract-Conference.html)发现，语义等价的 Prompt 格式可以产生极大的性能差异，而且不同模型之间格式表现相关性较弱。

[Butterfly Effects in LLMs](https://aclanthology.org/2024.findings-acl.275/)进一步说明，轻微 Prompt 扰动也可能改变判断。

这要求质量评价报告：

- 多次 trial 的分布
- 交换顺序后的稳定性
- Judge 与人工标注的校准
- 具体 issue 的真阳性和假阳性
- 评分理由是否引用实际文本

### 10.3 Revision 的第一步是验证 issue

成熟的修改闭环更接近：

> issue → 定位 → 证据核对 → 修改计划 → 变更 → 局部验证 → 全文影响检查

而不是：

> Reviewer 说有问题 → 重写整节

[RARR](https://aclanthology.org/2023.acl-long.910/)把 attribution、修订和保留原始输出同时作为目标。它的价值不在于某个具体算法，而在于承认 preservation 是独立质量维度。

真实综述作者访谈也显示，加入一篇新论文可能触发多处级联修改。Revision 因此需要 impact cone，但 impact cone 只能表示可能受影响的位置，不能授权任意扩写。

### 10.4 建议的 issue 语义

当前证据支持把 Reviewer 输出视为“可验证诊断”，至少区分：

- issue 类型
- 严重性
- 影响对象
- 原文位置
- 支持 issue 的证据
- 预期损害
- 建议修复范围
- 是否需要新事实
- 是否可能影响其他章节
- Revision 的处理结果
- post-revision 验证结果

这不等于批准中心化 Issue Ledger。它首先是 Reviewer 与 Revision 之间的接口契约。

### 10.5 文风规则应继续保留

禁词、禁分号、禁破折号和括号限制来自长期写作质量经验，是提高可读性的关键规则。此前把它们全部降为无关 cosmetic issue 是错误方向。

需要修正的不是规则本身，而是严重性与修改权限：

- 明确命中的文风违规可以由确定性诊断定位。
- Revision 应只改命中位置及必要上下文。
- 文风问题不应自动升级为事实性 MAJOR。
- 文风修复不能改变 claim、引用关系或证据强度。
- 若局部修复会损伤含义，应保留原文并记录未修原因。
- 全文风格一致性仍是 Reviewer 的合法质量维度。

### 10.6 SANRA 能帮助检查，但不是综述质量真值

[SANRA](https://pubmed.ncbi.nlm.nih.gov/30962953/)由三位有经验的编辑开发，六项内容覆盖重要性、目标、检索说明、引用、证据层级和 endpoint data。30 篇稿件测试中平均测量 ICC 为 0.77，但内部一致性为 0.68，作者也明确要求进一步验证效度。

SANRA 的边界很重要：

- 它适合检查基本报告质量。
- 它不能完整评价论证新颖性、综合深度和解释质量。
- 写作可读性条目因低人际一致性被删除，这不代表可读性不重要。
- 它可以补充 Reviewer，不能替代领域和问题特定判断。

### 10.7 当前不能下的结论

- 不能用单一 Reviewer 总分决定是否 Revision。
- 不能把多模型 jury 当成天然真值。
- 不能让 Revision 无条件执行 Reviewer 建议。
- 不能因为文风判断需要语义就删除确定性风格检查。
- 不能以“问题已经改过”替代 closure verification。

## 11. 跨切面一：证据质量必须与 Claim 匹配

### 11.1 没有跨题型通用的单一证据等级

不同 claim 需要不同证据：

- 疗效 claim 关注比较设计、偏倚和效应估计。
- 安全信号关注分母、报告偏差和因果替代解释。
- 机制 claim 关注过程证据、干预证据和组织关系。
- 历史 claim 关注时间、来源和概念演化。
- 实施 claim 关注情境、可行性和外部有效性。
- 社会科学解释可能需要质性材料、理论一致性和反例。

[GRADE 标准](https://www.cdc.gov/acip-grade-handbook/hcp/chapter-7-grade-criteria-determining-certainty-of-evidence/index.html)本身也是按具体结局和问题评价，而不是给整篇研究一个永恒等级。

Realist appraisal 还区分 relevance、richness 和 rigour。一篇整体方法不强的研究，仍可能为某个机制关系提供有价值的局部证据。

### 11.2 对工具和 Prompt 的含义

通用规则应表达为：

- 先说明 claim 类型和用途。
- 再判断什么研究设计能回答它。
- 区分证据质量、问题相关性和对综合的贡献。
- 给反例和少数证据保留位置。
- 不用期刊分、引用数或研究类型单独决定正文权重。

这比在代码中维护全局 evidence hierarchy 更泛用。

## 12. 跨切面二：Agent Harness 应围绕可观察失败，而不是概念完整性

### 12.1 已调研的 Harness 家族

此前报告已经比较：

- 当前 staged workflow
- 当前拓扑加 context engineering
- dynamic outline 和 evidence memory
- research 与 writing 交错
- 编辑部式多 Agent
- 通用 Orchestrator 和 Task Ledger
- 双图或知识图中心架构
- 人机协作综述工作台

结论仍然成立：

- 当前系统不是无状态流水线。
- Magentic-One 式 Task 和 Progress Ledger 与现有状态大量重复。
- WebWeaver、IterSurvey、WARP 等是值得 shadow test 的重大替代方案。
- LiRA、PaperQA2、OpenScholar、SurveyForge 和 SurveyGen-I 提供局部机制，不构成整套迁移理由。

### 12.2 Harness 的评价单位

Harness 不应以“有多少 Agent”“有多少 Ledger”评价。更合适的单位是：

- 一个真实失败是否被观测。
- 状态是否在需要时可恢复。
- 信息是否可追溯到原始来源。
- 一个组件能否在不读取全局文本的情况下执行职责。
- 修改是否可定位、可核对和可撤销。
- 新抽象是否减少重复状态，而不是再复制一份。

### 12.3 当前最小候选接口

目前有证据继续研究的接口只有四类：

1. 问题变化记录。
2. 语料充分性诊断。
3. Writer active context 和查询历史。
4. Reviewer issue 到 Revision change 的可核对关系。

是否持久化、放在哪个对象、由谁写入，需要在讨论和实验后决定。

## 13. 跨切面三：怎样评价 Prompt 与 Harness 改动

### 13.1 单次 E2E 不能同时承担发现、调参和证明

过去回归的重要根因之一，是同一份报告同时用于：

- 发现问题
- 修改 Prompt
- 判断修改有效
- 宣称跨题型泛化

这会把局部题型特征写进全局规则，也会把随机波动误判为改进。

### 13.2 至少需要三组数据

| 集合 | 用途 | 是否允许调参 |
|---|---|---|
| Development | 发现失败、形成候选改动 | 允许 |
| Frozen validation | 比较候选方案 | 不允许根据单题改 Prompt |
| Sentinel regression | 防止历史能力丢失 | 只做回归判断 |

同一主题可以在 development 中反复使用，但不能再作为“泛化证明”。

### 13.3 单因素、配对和重复 trial

每次实验只改变一个主要因素，例如：

- 问题演化记录
- Outline 更新
- Writer context 选择
- Reviewer issue schema
- Revision closure check

其余保持一致：

- 同一 corpus snapshot
- 同一模型和 provider
- 同一模型参数
- 同一搜索结果
- 同一输出语言和深度
- 同一评价 Prompt

由于 Agent 具有随机性，需要重复 trial。具体次数应由方差和预算决定，不应先写死。便宜的离线 replay 和植入错误测试应先于完整付费 E2E。

### 13.4 跨领域与跨问题形态

最小 held-out 应至少覆盖：

- 药学或生物医学
- 认知神经科学
- 社会科学
- 一个非医学技术领域

同时覆盖不同问题形态：

- 效果或比较
- 机制
- 争议
- 历史演化
- 实施或政策

这里不是要求形成题型穷举，而是防止所有评价都落在相近临床题。

### 13.5 评价指标必须分层

#### 检索与语料

- 关键文献 recall
- 争议和反例覆盖
- 来源多样性
- study 去重复
- 高影响未解决问题

#### 综合与论证

- 是否建立跨研究关系
- 是否解释异质性
- 是否区分已知、解释和未知
- 是否存在 paper-by-paper enumeration
- 章节是否有独立论证任务
- 全文主线是否稳定

#### 证据与引用

- citation correctness
- citation completeness
- source identity
- primary source 使用
- claim 与证据强度匹配

#### Writer 与上下文

- 输入 token
- 重复 evidence 比例
- 反例保留率
- active context 命中
- 跨节重复
- 术语一致性

#### Reviewer 与 Revision

- issue precision
- issue recall
- severity calibration
- 修改范围准确性
- issue closure
- 新引入损伤
- 正确原文保留率

#### 工程与产品

- 时间
- 成本
- 中断恢复
- 用户可理解性
- provenance 完整性

不能把这些指标加权成一个总分后自动选架构。

### 13.6 Judge 设计

推荐组合：

- 二值不变量由代码 grader 检查。
- 引文支持由可定位 evidence grader 检查。
- 综合、组织和边界由盲化专家做 pairwise 比较。
- LLM judge 用于大规模初筛，但需用人工样本校准。
- Judge 应交换候选顺序。
- 评价必须保留理由和证据位置。
- 若自动分数与专家理由冲突，应检查 grader，而不是立即修改 Prompt。

### 13.7 Prompt 鲁棒性

[多 Prompt 评价研究](https://openreview.net/forum?id=jzkpwcj200)建议评价一组语义等价 Prompt 的性能分布，而不是只展示最优 Prompt。

对 CiteMine 更实际的做法是：

- 冻结候选 Prompt 的语义要求。
- 生成少量格式、顺序和措辞扰动版本。
- 检查结果方差和失败类型是否稳定。
- 检查模型切换后规则是否仍有效。
- 若一个规则只在某一格式或某一模型上有效，不应宣称为通用质量规则。

## 14. 对此前结论的修正

### 14.1 Inquiry Ledger

此前把 Inquiry Ledger 写得过于接近中心 Harness。现在应降级为“问题变化是否需要可观察记录”的研究假设。

保留：

- 问题会演化。
- 变化需要理由。
- 未解决问题需要可见。

不保留：

- 必须新建完整中心对象。
- 所有 Agent 必须读写同一 Ledger。
- 预先列全查询树。

### 14.2 Corpus sufficiency vector

此前“充分性向量”的方向正确，但定义过于混合。现在应明确拆成检索、覆盖和综合三层。

在没有本地验证前，它只能是诊断面板或研究记录，不能成为单一 stopping gate。

### 14.3 Living Argument Map

论证需要可修改，证据关系需要可追溯，这两点有更强支持。但没有证据证明需要构建完整图中心架构。

更准确的研究问题是：

- 当前轻量 Outline 是否能表达每节的论证任务。
- 是否需要记录跨节依赖和冲突。
- 未写部分怎样根据已写内容更新。
- 哪些关系需要结构化，哪些应保留给 Writer 判断。

### 14.4 Review Issue Ledger

它不是新的中心 Harness，而是 Reviewer 与 Revision 的接口契约。其价值来自定位、证据、严重性、修改范围和 closure，而不是字段越多越好。

### 14.5 Revision Change Manifest

保留变更理由、位置、是否新增事实和验证结果是合理的。是否生成独立文件，仍取决于现有版本和 event 系统能否承载。

### 14.6 文风规则

删除或弱化文风规则的方向应明确否决。需要修正的是：

- 不把所有文风违规自动标为事实性 MAJOR。
- 不以风格问题授权全节重写。
- 不让格式诊断替代语义 Reviewer。
- Revision 后验证语义和引用未受损。

### 14.7 自动 Survey Agent 的迁移

SurveyForge、SurveyGen-I 和其他系统应被视为可供消融的候选机制集合。它们不能作为重构当前管线的充分理由。

## 15. 目前已经研究充分的方面

以下问题继续扩大调研的边际收益较低：

1. 当前管线、状态和历史决策的重建。
2. 完整 Ledger 中心 Harness 与现有能力的重复。
3. Reviewer 和 Revision 的一般失败类型。
4. 文风规则的必要性与作用域。
5. 单一 LLM judge 的偏差。
6. 单次 E2E 和单一总分不能证明泛化。
7. Writer context 膨胀确实存在。
8. 检索、reranking、citation verification 和 feedback 都可能重要。
9. evidence preallocation 与轻量 routing 的区别。
10. 重大架构变更应使用 shadow、parallel comparison 和渐进迁移。

这些方面下一步需要实验或设计讨论，不需要再堆积相近文献。

## 16. 仍然研究较浅或没有答案的方面

### 16.1 综合充分性的可操作定义

这是当前最深的理论缺口。现有方法能讨论理论饱和、信息力、结论稳定和反例挑战，但没有一个经过验证的通用自动停止规则。

需要继续研究或实验：

- 新证据导致论证图变化的频率。
- 新证据只补充细节与改变结论的区分。
- 高影响未解决问题怎样定义。
- 少数反例怎样避免被多数证据淹没。

### 16.2 高级综述作者的跨领域工作流

目前最直接的访谈集中在计算机科学。仍缺：

- 医学叙事综述作者
- 社会科学综合作者
- 跨学科综述团队
- 期刊编辑处理重大 Revision 的流程

下一轮若继续外部研究，应优先寻找这些实证，而不是更多写作教程。

### 16.3 完整叙事综述 benchmark

现有 benchmark 多为多论文 QA、相关工作段落或计算机科学 Survey。它们不能完整评价：

- 论证新颖性
- 争议裁决
- 边界条件
- 全文节奏
- 读者认知路径
- Revision 后保真

这意味着 CiteMine 最终仍需要自建小而可信的专家评价集。

### 16.4 Claim-matched evidence weighting

原则已经清楚，但跨领域如何落地仍浅。需要按真实 claim 样本比较：

- 哪些字段足以判断设计与 claim 是否匹配。
- 哪些判断应由 Agent 临时完成。
- 哪些来源角色可以由代码确定。
- 什么时候 secondary synthesis 比单篇 primary study 更合适。

### 16.5 Writer active context 的真实保真曲线

外部研究证明长 context 会退化，压缩可能有效。本地仍不知道：

- 5、10、20 个 passage 对 DeepSeek V4 的影响。
- 原始 chunk、study summary 和 claim bundle 的相对表现。
- rerank、去重复和位置重排各自贡献。
- 反例和限制在不同压缩率下的保留率。

### 16.6 Reviewer 的真阳性与假阳性

当前知道 Reviewer 会漏问题，也会诱发无关重写，但没有系统标注：

- issue precision
- issue recall
- severity calibration
- 各类 issue 的 Revision 成功率
- 文风 issue 对语义的副作用

这比继续增加 Reviewer 人设更值得研究。

### 16.7 长期更新

新鲜度方法已有中等证据，但 CiteMine 是否需要 living review、监测频率和用户愿意承担的成本尚未研究。

## 17. 建议的下一轮研究顺序

这是一组讨论顺序，不是实施批准。

### 17.1 第一优先：建立冻结评价资产

先从现有报告和 trace 中提取：

- 真实成功段落
- 真实失败段落
- 争议综合样本
- citation mapping 样本
- Reviewer 真问题与假问题
- Revision 改好与改坏样本
- Writer context replay 样本

这样可以减少昂贵 E2E，并使后续研究有共同基线。

### 17.2 第二优先：测 Reviewer 与 Revision 闭环

原因：

- 本地失败明确。
- 可以离线植入错误。
- 不必先改完整 DR 架构。
- 能直接测 precision、closure 和 preservation。

要比较的是接口和验证方式，不是 Reviewer 人设数量。

### 17.3 第三优先：测 Writer active context

在冻结证据上比较：

- 当前完整累积 context
- rerank 后的短 context
- study-aware context
- 摘要加按需原文
- 位置重排

先做 replay，再决定是否需要新的工具或压缩依赖。

### 17.4 第四优先：测轻量动态 Outline

只允许更新未写部分，并记录更新理由。比较：

- 固定轻量 Outline
- 根据 Researcher 和 Evaluator 更新一次
- 根据已写段落更新未写部分

禁止同时引入 evidence preallocation、完整 argument graph 和新 Reviewer，否则无法归因。

### 17.5 第五优先：研究语料充分性

先把三层充分性变成观察数据：

- 检索还找到多少新相关文献
- 新文献补了哪些覆盖维度
- 新文献是否改变主要关系或结论

观察数次真实 run 后再讨论 stopping policy。

## 18. 进入实施前需要讨论的五个问题

1. 是否接受“检索、覆盖、综合”三层充分性作为后续共同语言。
2. 是否把 Outline 定义为可修改的论证假设，但只允许调整未写部分。
3. Writer active context 的首个对照应优先比较哪两种策略。
4. Reviewer issue 是否需要先验证，再交给 Revision。
5. 第一批冻结评价资产从哪些现有 E2E 和报告中抽取。

## 19. 最终判断

目前为止的调研已经足以排除几条方向：

- 不应重建完整 Ledger 中心 Harness。
- 不应把任何综述方法学变成固定题型或章节 schema。
- 不应把 saturation、引用率或论文数变成单一停止门禁。
- 不应继续扩大 Writer 的无选择上下文。
- 不应让 Reviewer 总分直接驱动全稿重写。
- 不应删除关键文风规则。
- 不应依靠一次 E2E 宣称 Prompt 或 Harness 泛化。

同时，调研也支持几项更具体的研究假设：

- 记录问题变化理由可能改善检索可解释性。
- 将充分性拆成三层可能减少过早停止和无效堆文献。
- 把大纲当作可修正论证假设可能减少章节重叠。
- 选择性、可追溯 active context 可能优于全量累积 context。
- issue-scoped Revision 加 closure 和 preservation 检查可能减少无关重写。

这些仍是待验证假设。下一步最合理的动作不是立即实施，而是围绕五个讨论问题确定最小、可归因、可负担的验证顺序。

## 20. 外部资料

### 20.1 研究问题、机制和争议

- Dixon-Woods et al. [Conducting a Critical Interpretive Synthesis](https://link.springer.com/article/10.1186/1471-2288-6-35)
- NCBI. [Gathering Evidence of Mechanisms](https://www.ncbi.nlm.nih.gov/books/NBK543862/)
- Booth et al. [Formulating questions to explore complex interventions](https://gh.bmj.com/content/4/Suppl_1/e001107)
- Gough et al. [Clarifying differences between review designs](https://link.springer.com/article/10.1186/2046-4053-1-28)
- Lamers et al. [Investigating disagreement in the scientific literature](https://elifesciences.org/articles/72737)
- Savović et al. [Causal assessment in evidence synthesis](https://pmc.ncbi.nlm.nih.gov/articles/PMC9543433/)

### 20.2 语料充分性与更新

- Callaghan and Müller-Hansen. [Statistical stopping criteria for automated screening](https://doi.org/10.1186/s13643-020-01521-4)
- Sneyd and Stevenson. [Robust stopping criteria commentary](https://link.springer.com/article/10.1186/s13643-024-02699-7)
- Yang et al. [Stopping Active Learning for Technology-Assisted Reviews](https://arxiv.org/abs/2106.09871)
- Kastner et al. [Capture-recapture techniques](https://www.sciencedirect.com/science/article/pii/S0895435611001107)
- Hennink et al. [Code Saturation Versus Meaning Saturation](https://pubmed.ncbi.nlm.nih.gov/27670770/)
- Malterud et al. [Information Power](https://pubmed.ncbi.nlm.nih.gov/26613970/)
- Greenhalgh and Peacock. [Effectiveness and efficiency of search methods](https://www.bmj.com/content/331/7524/1064.abstract)
- Garner et al. [When and how to update systematic reviews](https://www.bmj.com/content/354/bmj.i3507)

### 20.3 综合与论证

- Pawson et al. [Realist review](https://bmjopen.bmj.com/content/8/9/e023117)
- Wong et al. [RAMESES publication standards](https://pmc.ncbi.nlm.nih.gov/articles/PMC3558334/)
- France et al. [Meta-ethnography methodological review](https://pmc.ncbi.nlm.nih.gov/articles/PMC6380066/)
- Campbell et al. [SWiM reporting guideline](https://www.bmj.com/content/368/bmj.l6890)
- Cochrane. [Heterogeneity in meta-analysis](https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-10)
- Torraco. [Writing Integrative Literature Reviews](https://journals.sagepub.com/doi/abs/10.1177/1534484316671606)
- Barry et al. [State-of-the-art review methodology](https://pmc.ncbi.nlm.nih.gov/articles/PMC9582072/)
- Sutton et al. [What Synthesis Methodology Should I Use](https://pmc.ncbi.nlm.nih.gov/articles/PMC5690272/)

### 20.4 人类工作流与人机协作

- Fok. [Human-AI Mechanisms for Scholarly Knowledge Synthesis](https://digital.lib.washington.edu/researchworks/items/055f288c-262f-4d30-9c47-fc217c2760d0)
- Pautasso. [Ten Simple Rules for Writing a Literature Review](https://pmc.ncbi.nlm.nih.gov/articles/PMC3715443/)
- Nature. [How to write a superb literature review](https://www.nature.com/articles/d41586-020-03422-x)
- Bolaños et al. [Artificial intelligence for literature reviews](https://link.springer.com/article/10.1007/s10462-024-10902-3)

### 20.5 Writer、检索和长上下文

- Liu et al. [Lost in the Middle](https://aclanthology.org/2024.tacl-1.9/)
- Hsieh et al. [RULER](https://arxiv.org/abs/2404.06654)
- Xu et al. [Retrieval meets long context](https://proceedings.iclr.cc/paper_files/paper/2024/hash/d75f29006df67df084e6586f1cb8458c-Abstract-Conference.html)
- Xu et al. [RECOMP](https://proceedings.iclr.cc/paper_files/paper/2024/hash/bda88ed2892f5e61c9a9bf215c566913-Abstract-Conference.html)
- Jiang et al. [LLMLingua](https://arxiv.org/abs/2310.05736)
- Jiang et al. [LongLLMLingua](https://arxiv.org/abs/2310.06839)
- Asai et al. [OpenScholar](https://www.nature.com/articles/s41586-025-10072-4)
- Skarlinski et al. [PaperQA2](https://arxiv.org/abs/2409.13740)
- Yan et al. [SurveyForge](https://aclanthology.org/2025.acl-long.609/)
- Chen et al. [SurveyGen-I](https://aclanthology.org/2025.ijcnlp-long.193/)
- Kasanishi et al. [SciReviewGen](https://aclanthology.org/2023.findings-acl.418/)
- AI2. [Scholar QA](https://aclanthology.org/2025.acl-demo.49/)

### 20.6 Reviewer、Revision 与评价

- Bornmann et al. [Inter-rater reliability of peer review](https://www.research-collection.ethz.ch/entities/publication/3672bdb1-ea9c-43dd-a203-af2210157fc9)
- Callaham et al. [Reviewer quality and editorial judgement](https://jamanetwork.com/journals/jama/fullarticle/187753)
- Zheng et al. [Judging LLM-as-a-Judge](https://proceedings.neurips.cc/paper_files/paper/2023/file/91f18a1287b398d378ef22505bf41832-Paper-Datasets_and_Benchmarks.pdf)
- Gao et al. [RARR](https://aclanthology.org/2023.acl-long.910/)
- Baethge et al. [SANRA](https://pubmed.ncbi.nlm.nih.gov/30962953/)
- Sclar et al. [Prompt formatting sensitivity](https://proceedings.iclr.cc/paper_files/paper/2024/hash/6c0e99d736da621403018ca7b32b1a4d-Abstract-Conference.html)
- Salinas and Morstatter. [Butterfly Effects in LLMs](https://aclanthology.org/2024.findings-acl.275/)
- Mizrahi et al. [State of What Art](https://openreview.net/forum?id=jzkpwcj200)
- Anthropic. [Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
