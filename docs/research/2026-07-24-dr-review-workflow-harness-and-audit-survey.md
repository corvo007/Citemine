# DR 综述工作流、Agent Harness 与修订审计扩展调研

> 日期：2026-07-24
> 状态：Research，供讨论，不构成实施授权
> 主报告：[DR 综述质量系统全景审计](./2026-07-24-dr-literature-review-quality-system-audit.md)
>
> **架构状态修正：** 本文的 Ledger、Living Argument Map 和 Change Manifest 是第一轮探索性假设，不是已经获得证据支持的目标架构。它们与当前实现的重叠、历史冲突、迁移爆炸半径和替代方案已在 [DR 综述生成架构证据审查与替代方案报告](./2026-07-24-dr-architecture-evidence-and-alternatives-review.md) 中重新审查。后续架构讨论以新报告为准。

## 1. 结论先行

扩大调研范围后，外部证据没有支持“再写一版更长的 Reviewer prompt”这条路。作者访谈、编辑实践、人机协作研究、agent harness 经验和文本修订研究共同指向同一个系统问题：

**高质量综述不是一个生成任务，而是一组可往返的认识活动。系统的核心不是角色数量，而是能否保存问题如何演化、概念如何形成、证据为何被采用、论证如何组织、修改为何发生，以及修改后是否真的更好。**

这带来六个初步结论：

1. 检索任务不能在 Coordinator 第一次规划后冻结。真实研究者会从少量种子文献出发，随着术语、争论和引用关系的出现不断修改问题。
2. 语料充分性不能由篇数、引用数或一个统一阈值决定。更可迁移的判断是概念新增是否趋缓、关键争论是否有双方证据、不同研究层级是否被覆盖，以及尚未解决的问题是否仍会改变主要结论。
3. 大纲不是 Researcher 分类结果的排版版本，也不是写作前的证据配额表。它更接近一个可修改的论证假设，说明读者需要先理解什么、各节要回答什么、相邻章节如何推进同一条主线。
4. Writer 的主要工程问题不是缺少更多规则，而是缺少合适的外部状态和按需读取能力。原始证据应完整保留，当前写作上下文只装载高信号切片、稳定标识、论证状态和必要前文。
5. Reviewer 不应直接输出一个总分后触发整节重写。更可靠的路径是先形成有位置、有证据、有范围的 issue，再逐项判断修复后是否优于原文。
6. “审计修改”包含两个不同对象。一个是审计综述正文怎样被 Revision 改动，另一个是审计 prompt、工具和质量管线本身怎样被开发者改动。这两种审计都缺一不可。

因此，下一步值得讨论的不是要不要引入某个多智能体框架，而是是否把现有管线缺失的中间产物补齐：

- Inquiry Ledger，记录问题、子问题、争论和未知项如何演化
- Evidence and Concept Matrix，记录概念、研究层级、证据角色和分歧，不预先锁定章节
- Living Argument Map，记录叙事角度、章节功能、关键判断和依赖关系
- Review Issue Ledger，记录 Reviewer 的逐项问题
- Revision Change Manifest，记录每个 issue 实际改了什么
- Verification Report，检查问题是否关闭、是否引入新事实、是否伤害无关文本
- Harness Change Record，记录每次 prompt 或工具修改的假设、影响面和跨题型结果

这些是候选研究方向，不是已经批准的数据结构。

## 2. 本轮调研从哪些主线展开

本轮没有按“论文、产品、框架”罗列资料，而是沿用已经固定的五条主线：

1. 如何把研究问题分解成能发现争论、机制和因果边界的检索任务
2. 如何判断语料足以支持综合，而不只是篇数足够
3. 如何让大纲承担论证架构，而不是搬运 Researcher 分类
4. 如何让逐节 Writer 保持上下文连贯，同时控制证据噪声、重复和幻觉
5. 如何让质量检查、Reviewer 与 Revision 修好真实问题且不破坏原文

在五条主线外，增加两条横向问题：

- agent harness 怎样保存和调度这些认识状态
- 怎样审计系统修改，防止一次 E2E 的偶然结果推动全局过拟合

## 3. 证据类型与可信度边界

### 3.1 真实工作流与访谈

这一组最接近“别人实际上怎么做”，包括：

- [Papers101](https://hcil.snu.ac.kr/cms/uploads/Papers101_Supporting_the_Discovery_Process_in_the_Literature_Review_Workflow_for_Novice_Researchers_aee49f4176.pdf) 对新手和有经验研究者的形成性研究
- [How Data Scientists Review the Scholarly Literature](https://arxiv.org/abs/2301.03774) 对 20 名产业界和学术界数据科学家的半结构化访谈与 think-aloud
- [ReviewFlow](https://arxiv.org/abs/2402.03530) 对 10 名新手和 10 名专家的形成性研究，以及 16 名新手的对照实验
- [LitWeaver](https://doi.org/10.1145/3613905.3650787) 对文献综述写作障碍的访谈和工作坊研究
- [DimInd](https://arxiv.org/abs/2504.18496) 对 23 名研究者使用多层结构化表示进行文献综合的评估

这些研究的样本量不足以建立普适定律，但它们比单纯的 prompt 经验更能揭示人类工作的中间步骤。

### 3.2 作者与编辑实践

这一组说明成熟作者和期刊希望综述最终呈现什么，以及通常怎样达到这个结果：

- [Ten Simple Rules for Writing a Literature Review](https://journals.plos.org/ploscompbiol/article?id=10.1371/journal.pcbi.1003149)
- [Analyzing the Past to Prepare for the Future](https://cci.drexel.edu/faculty/sgasson/Readings/Webster%26Watson%5B2002%5D-WritingALiteratureReview.pdf)
- [Narrative Reviews: Flexible, Rigorous, and Practical](https://pmc.ncbi.nlm.nih.gov/articles/PMC9380636/)
- [How to write an excellent Review article](https://www.nature.com/articles/s44222-024-00256-4)
- [Nature Reviews 的 Reviewer 指南](https://www.nature.com/natrevbioeng/for-referees/writing-your-report)

其中的篇数建议、章节习惯和领域例子不能直接变成全局门禁。可迁移的是角度、概念综合、争论处理、范围透明和分析充分性。

### 3.3 Agent 与人机协作系统

这一组提供 harness、上下文和可观察性经验：

- [Anthropic 多智能体研究系统](https://www.anthropic.com/engineering/multi-agent-research-system)
- [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- [Effective harnesses for long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- [Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- [Magentic-One](https://www.microsoft.com/en-us/research/articles/magentic-one-a-generalist-multi-agent-system-for-solving-complex-tasks/)
- [AI Harness Engineering](https://arxiv.org/abs/2605.13357)

Anthropic 与 Microsoft 的文章是各自系统的工程经验，不是独立的通用性证明。它们适合用来提出可检验的 harness 假设，不适合直接决定 CiteMine 架构。

### 3.4 Reviewer、Revision 与编辑审计

这一组说明怎样把评论、改动和验证连起来：

- [Ten simple rules for writing a response to reviewers](https://journals.plos.org/ploscompbiol/article?id=10.1371/journal.pcbi.1005730)
- [PLOS 修订提交要求](https://journals.plos.org/plosbiology/s/revising-your-manuscript)
- [W3C PROV Primer](https://www.w3.org/TR/prov-primer/)
- [InkSync](https://arxiv.org/abs/2309.15337)
- [GenAudit](https://arxiv.org/abs/2402.12566)
- [MQM-APE](https://aclanthology.org/2025.coling-main.374/)
- [EditPropBench](https://arxiv.org/abs/2605.02083)
- [LLM self-bias in self-refinement](https://aclanthology.org/2024.acl-long.826/)
- [COPE 关于编辑 Reviewer 意见的指南](https://members.publicationethics.org/sites/default/files/editing-peer-reviews-cope-guideline.pdf)

MQM-APE 来自机器翻译，EditPropBench 主要研究机器学习论文。它们不能直接证明综述 Revision 的效果，但能提供清楚的可检验机制。

## 4. 主线一：研究问题应当怎样演化

### 4.1 真实研究者不是从完整查询树开始

Papers101 发现，有经验研究者常从少量高度相关的种子论文进入主题，再沿前向引用、后向引用、相关术语和关键作者扩展。新手的主要困难不是不会输入关键词，而是不知道哪些词重要、先读什么，以及什么时候可以停止。

信息检索中的 berrypicking 和 sensemaking 模型也把检索描述为循环过程。研究者读取一部分材料后，问题表述、相关性判断和下一步查询都会改变。最终价值来自逐步累积的理解，而不是最后一次查询返回的结果集合。

Nature Reviews 的编辑建议同样从“扫描发现、开放问题、争论和近期转向”开始，再寻找一个能够组织全文的角度。这意味着角度通常是检索和理解的产物，不是用户问题的简单改写。

### 4.2 对 CiteMine 的含义

当前 Coordinator 的初始拆分仍然有价值，因为它提供预算和并行搜索方向。但它不应成为不可修改的任务清单。较合理的候选是区分三类状态：

| 状态       | 内容                                     | 是否可变化             |
| ---------- | ---------------------------------------- | ---------------------- |
| 初始问题   | 用户明确提出的对象、范围和目标           | 只能澄清，不能擅自改题 |
| 工作子问题 | 机制、争论、边界条件、时间变化、证据缺口 | 随检索更新             |
| 叙事角度   | 最终综述用什么主线帮助读者理解领域       | 在综合阶段形成和修正   |

这里的关键不是把 Coordinator prompt 写得更复杂，而是允许后续阶段记录“为什么产生了新子问题”和“它是否已经得到回答”。

### 4.3 候选 Inquiry Ledger

一个轻量的 Inquiry Ledger 可以包含：

- questionId
- parentQuestionId
- questionText
- origin，来自用户、文献、冲突或缺口
- whyItMatters
- currentStatus
- supportingSourceUnits
- conflictingSourceUnits
- unresolvedReason
- nextSearchHint

它不替 Agent 判断什么重要，也不删除旧问题。它只保存问题如何演化，供 Coordinator、Researcher 和 Evaluator 在运行时判断。

### 4.4 需要避免的反方向

- 不把所有题都强制分解为同一套 PICO 或药学阶段
- 不要求每个问题都有固定数量的子问题
- 不把第一次生成的查询当成计划完成标准
- 不让 Query Ledger 取代实际阅读和语义判断
- 不因某次 E2E 漏掉一个监管事实，就把“监管状态”变成所有题的全局查询轴

## 5. 主线二：语料何时足以支持综合

### 5.1 篇数不是充分性的替代指标

Nature Reviews Bioengineering 给出近期至少约 30 篇相关原始研究的经验建议，但它明确服务于一个具体期刊和领域。把这个数字变成全局 gate 会立即在小众机制题、历史争论题、社会科学概念题和新兴主题上失效。

Webster 与 Watson 提出一个更可迁移的信号：新论文是否还在带来新的概念。他们同时要求按概念而不是按作者组织材料，并建议把 unit of analysis 加入概念矩阵，以防同一个词在个人、群体和组织层面被混用。

叙事综述方法学进一步要求作者说明分析为何已经达到 saturation 或 thematic sufficiency。它承认叙事综述并不追求穷尽全部文献，但必须解释选择和停止的理由。

Papers101 还观察到，经验研究者会利用引用链的收敛判断是否已经接触核心文献。这不是“高被引就正确”，而是不同入口是否反复指向同一组概念和来源。

### 5.2 更合适的是充分性向量

候选的 corpus sufficiency 不应只有一个布尔值，而可以由以下维度构成：

| 维度     | 要回答的问题                             | 失败表现                      |
| -------- | ---------------------------------------- | ----------------------------- |
| 概念新增 | 最近一轮检索是否仍出现改变框架的新概念   | 大纲持续出现新的一级分支      |
| 争论覆盖 | 关键分歧是否至少找到主要立场及其证据依据 | 只有主流结论，没有反证或边界  |
| 证据角色 | 核心主张是否有与其目标系统匹配的来源     | 用体外研究回答临床问题        |
| 研究层级 | 关键概念是否混用了不同 unit of analysis  | 个体效应被外推为群体规律      |
| 时间状态 | 会改变当前结论的近期事件是否已检查       | 结论依赖过时状态              |
| 关键来源 | 用户指定或问题隐含的必要来源是否已处理   | 命名来源缺失或被无声跳过      |
| 未决影响 | 尚未解决的问题是否足以改变全文主结论     | 重要未知被当成普通 limitation |

这个向量可以帮助 Evaluator 解释为什么继续搜索或为什么停止，但不应由代码写死成统一加权总分。

### 5.3 “概念饱和”也不能单独使用

只看概念新增会有三个盲点：

1. 搜索偏置可能让系统在错误的小语料里很快饱和
2. 反方证据数量少，却可能足以推翻主流叙事
3. 同一概念在不同研究层级下含义不同，表面上没有新概念，实质上仍未完成综合

所以需要把概念新增、争论覆盖、来源适配和研究层级联合观察。

## 6. 主线三：大纲怎样承担论证架构

### 6.1 人类作者在写作前做的是多层转换

外部实践呈现出一条相当一致的路径：

1. 阅读时记录原始观察、引文和初步想法
2. 按概念或比较维度把分散文献放进同一个外部表示
3. 从比较中形成主题、分类、争论或理论关系
4. 选择一个能够解释这些关系的叙事角度
5. 再把角度展开为详细大纲和段落

Webster 与 Watson 的 concept matrix 是早期形式。DimInd 把它扩展成论文、facet evidence table、taxonomy 和 narrative synthesis 四层转换，并在每层保留到原文的 provenance。LitWeaver 则强调从 paper review 到 topic organization，再到 argumentative narrative 的完整迭代。

这说明中间表示的价值不在于压缩本身，而在于让作者可以在原始证据、概念比较和叙事之间来回核查。

### 6.2 大纲应被视为可修改的论证假设

一个有用的大纲至少应表达：

- 目标读者读完后应形成什么新的理解
- 每一节在全文中承担什么叙事功能
- 这一节要解决哪个问题或争论
- 关键判断依赖哪些概念和证据角色
- 与前后章节的推进关系
- 哪些结论仍有不确定性

它不应该预先把具体 E# 证据分配给每一节。此前已经讨论并否决 evidence preallocation，外部调研没有提供推翻该决定的证据。概念矩阵和 argument map 可以帮助 Writer 定位证据，但不能把写作变成填槽。

### 6.3 并列结构不是错误，缺少综合才是

编辑指南普遍反对按作者逐篇罗列，但不反对为了比较而并列多个机制、模型或研究传统。问题在于并列之后是否回答：

- 它们为什么可比较
- 差异来自方法、样本、定义还是情境
- 哪些差异改变结论
- 是否存在更高层模式或共同瓶颈

因此，不能用正则或 prompt 禁止所有 parallel listing。应该检查并列之后有没有比较和综合功能。

### 6.4 候选 Living Argument Map

它可以比当前 Outline 多保存少量关系信息：

- narrativeAngle
- sectionId
- sectionFunction
- questionIds
- keyClaims
- counterClaims
- uncertainty
- prerequisiteSections
- avoidRepeatingClaims

这里仍然只保存结构和依赖，不保存固定措辞，也不预先决定每个证据只能属于哪一节。

## 7. 主线四：Writer 与 Agent Harness

### 7.1 Harness 不是多 Agent 数量

Anthropic 将 agent harness 定义为让模型处理输入、调用工具、执行循环并返回结果的系统。更完整的 harness 还需要管理：

- task specification
- context selection
- tool access
- durable state
- progress and recovery
- observability
- verification
- failure attribution
- permissions and budgets

这些职责不要求每项都由一个新 Agent 承担。很多更适合由代码、数据库和工具契约完成。

### 7.2 认识状态与执行状态应分开

Magentic-One 的 Task Ledger 和 Progress Ledger 提供了一个有用区分：

- 一个 ledger 保存当前已知事实、假设和计划
- 另一个 ledger 保存执行进展、当前分配和是否停滞

迁移到综述系统时，不应照搬它的多智能体架构，但可以保留这个分离：

| 认识状态             | 执行状态                   |
| -------------------- | -------------------------- |
| 问题如何演化         | 哪些任务已运行             |
| 当前概念与争论       | 哪个 Agent 正在工作        |
| 哪些判断有何证据     | 成本、超时、重试和恢复点   |
| 哪些未知仍会改变结论 | 是否停滞、是否需要重新规划 |

当前 CiteMine 的 run state、events、frozen snapshot 和恢复机制已经较好地覆盖执行状态。真正薄弱的是认识状态，不是缺少一个通用 orchestration 框架。

### 7.3 原始信息应完整保留，上下文按需装载

上下文工程研究把 context 看作有限注意力预算，而不是数据库。最稳妥的组合是：

1. 原始全文、source units、研究记录和历史版本持久保存
2. 当前 Writer 只接收任务所需的高信号结构
3. 通过稳定 ID 和工具按需回到原文
4. 对压缩产物保留 provenance 和重新展开路径
5. 重要但暂时不用的信息不删除

这与项目原则“外部数据先全收，再按需用”和“不要提前做不可逆判断”一致。

当前把 handoff 或证据切成固定 500 或 800 字符摘要的做法，需要作为风险点继续审计。问题不是摘要一定错误，而是不可逆压缩可能把后来才显得重要的限定条件删掉。

### 7.4 逐节 Writer 仍然合理

外部调研没有证明必须改成多 Writer 并行。相反，长文中的跨节依赖和叙事连续性使并行 Writer 的合并成本很高。Anthropic 也指出，多智能体更适合相互独立的宽度搜索，对共享上下文很重、依赖密集的任务未必划算。

因此，当前更稳妥的假设仍是：

- Researcher 可以按相对独立的搜索方向并行
- Writer 继续顺序写作
- Writer 读取全文大纲、必要前文、前一节 handoff 和按需证据
- Reviewer 独立于 Writer 的生成过程

这也延续了 2026-04-28 已形成的历史决策。

### 7.5 Writer 需要的是领域原语工具

候选工具不应替 Agent 判断结论，而应提供可验证操作：

- read_source_unit
- inspect_concept_matrix
- inspect_argument_map
- find_claim_evidence
- compare_studies
- inspect_previous_sections
- find_cross_section_overlap
- record_handoff

工具返回原文、结构和位置。是否相关、是否冲突、怎样综合仍由 Agent 在当前语境中判断。

### 7.6 框架能力矩阵的初步结论

| 能力                      | 当前 CiteMine | LangGraph、AutoGen 等通用框架 | 当前真正缺口    |
| ------------------------- | ------------- | ----------------------------- | --------------- |
| 角色编排                  | 已有          | 有                            | 不是独占能力    |
| 工具调用                  | 已有          | 有                            | 不是独占能力    |
| SSE 与运行进度            | 已有          | 部分有                        | 不是独占能力    |
| 超时、恢复、冻结快照      | 已有且领域化  | 通常需自行接入                | 当前实现更贴合  |
| 论文与领域来源 provenance | 已有且较强    | 不提供领域语义                | 当前实现占优    |
| Inquiry Ledger            | 缺失          | 不直接提供                    | 需要领域设计    |
| Concept and Argument Map  | 部分自由文本  | 不直接提供                    | 需要领域设计    |
| Issue 到 Revision 闭环    | 缺失          | 不直接提供                    | 需要领域设计    |
| 跨题型评估与变更审计      | 薄弱          | 仍需自建                      | 需要产品级 eval |

初步看，引入通用 agent 框架没有占据现有系统未覆盖的独占格。当前缺口是综述领域状态与验证闭环，不是 orchestration API。除非后续发现框架能以显著更低成本提供一个独占且真实的能力，否则不应为“搭 harness”而迁移框架。

## 8. 主线五：Reviewer、Revision 与内容修改审计

### 8.1 专家 Reviewer 先记录，再综合判断

ReviewFlow 的专家观察显示，成熟 Reviewer 常经历批注、记笔记和把笔记综合成有依据的审稿意见。这个过程不同于“一次读取全文，直接给五维分数”。

Nature Reviews 的 Reviewer 指南也把任务拆成 scope、逻辑、insight、significance、clarity、references、display items 和 suggested improvements，并要求建议保持在可合理修订的范围内。

这支持两个判断：

1. 总分只能是结果视图，不能成为问题传输协议
2. Reviewer issue 必须指出对象、理由、证据和可修范围

### 8.2 Point-by-point response 是成熟的闭环原型

PLOS 的修订实践要求：

- 回应每一条意见
- 区分 Reviewer 原意见、作者回应和实际正文改动
- 明确相对旧版本到底改了什么
- 同时提交 clean copy 和 marked-up copy
- 对不接受的建议说明范围或理由

这几乎直接对应当前管线缺失的结构：

| 出版修订实践            | DR 候选结构                     |
| ----------------------- | ------------------------------- |
| Reviewer comment        | Review Issue                    |
| Author response         | Revision decision and rationale |
| Marked-up manuscript    | Change Manifest and diff        |
| Clean manuscript        | Final report                    |
| Editor or second review | Post-Revision Verifier          |

### 8.3 Issue Ledger 需要哪些字段

候选字段包括：

- issueId
- dimension
- severity
- mustFix
- location
- claimOrSpan
- diagnosis
- evidence
- requestedOutcome
- allowedScope
- confidence
- status

文风问题同样进入 issue ledger，但执行方式应与语义问题不同：

- 禁词、分号、破折号和括号限制继续保留
- deterministic scanner 给出准确位置
- 标记为 mustFix 和 local scope
- 引用、metadata、原文摘录和必要术语有明确例外
- 不允许一个局部标点问题触发整节无关重写

### 8.4 Revision 不能只看局部，也不能任意扩写

编辑研究揭示了两个看似相反的风险：

1. 局部修改可能影响下游结论。EditPropBench 将其称为 factual edit propagation。一个数字、样本规模或事实状态变化后，后文的定性描述和总结也可能需要同步修改。
2. 大范围重写会伤害原本正确的内容。尤其是低置信度 Reviewer issue，修复后可能只提高流畅度，却降低事实准确性或改变原意。

因此，Revision 需要同时具有：

- edit scope，限制允许修改的区域
- impact cone，检查哪些依赖性陈述必须连带更新
- protected spans，明确哪些无关文本不应变化
- before and after comparison，验证修订是否产生净改善

### 8.5 每个 Reviewer issue 都应经过影响验证

MQM-APE 的可迁移思想不是照搬翻译指标，而是：

1. Reviewer 提出一个具体问题
2. Revision 只针对这个问题生成候选修改
3. Verifier 比较原文和修改稿
4. 只有修改确实改善目标维度且未破坏其他维度，issue 才进入最终稿

这特别适合过滤低置信度语义意见和 Reviewer 的风格偏好误报。

### 8.6 新事实必须单独警报

InkSync 将编辑中的风险分为 Warn、Verify 和 Audit。对 CiteMine 最重要的迁移是：

- 如果 Revision 引入原稿没有的新事实声明，标记为 introducedClaim
- introducedClaim 必须绑定现有 source unit，或触发新的证据查找
- 若无法验证，恢复原文或删除新增事实
- 最终保留所有自动改动的 trace

GenAudit 也支持把错误声明、建议编辑和原文证据放在同一界面中。它说明“修改建议与证据绑定”比一段自由文本批评更容易审计。

### 8.7 同一模型换角色不等于独立审稿

Self-bias 研究表明，模型在自我修订中会偏向自身输出，并可能产生 false-positive corrections。角色 prompt 能改善任务分工，但不能自动提供真正独立性。

当前使用同一基础模型承担 Writer、Reviewer 和 Revision 时，至少需要外部约束：

- Reviewer 看到完整证据和精确位置
- deterministic diagnostics 独立运行
- Revision 不看到能诱导无关重写的冗余评价文本
- Verifier 做原稿与修订稿的成对比较
- 对高风险事实抽查 source unit
- 跨模型只作为后续可选实验，不先改变用户配置

## 9. 两种“审计修改”必须分开

### 9.1 审计综述正文的修改

目标是回答：

- 哪个 issue 导致了这次改动
- 原文是什么
- 新文本是什么
- 改动影响了哪些 claim 和 citation
- 是否引入了新事实
- 是否关闭了 issue
- 是否伤害无关内容

候选最小产物：

```text
Issue -> Revision Decision -> Changed Spans -> Evidence Check -> Closure Result
```

### 9.2 审计系统自身的修改

目标是回答：

- 为什么修改 prompt、tool、quality gate 或 Reviewer schema
- 它解决五条主线中的哪一条
- 修改依赖什么前提
- 可能伤害哪些题型或阶段
- 在哪些基线任务上改善
- 在哪些 held-out 任务上回退
- 最后保留、缩小作用域还是手工撤销

候选 Harness Change Record：

- changeId
- date
- hypothesis
- targetAxis
- changedComponents
- premiseDependencies
- predictedBenefit
- predictedFailureModes
- baselineRuns
- capabilityCases
- regressionCases
- trajectoryFindings
- outcomeFindings
- costAndLatency
- decision
- decisionRationale

这个记录比单纯的 Git diff 多出“为什么改”和“是否验证”。它不替代 Git，也不要求使用 Git 回滚。若后续决定撤销某项，应按具体函数和规则手工编辑，避免覆盖同一工作区的领域数据库、S2、前端和恢复机制改动。

### 9.3 为什么只看最终报告不够

Agent eval 的工程实践区分 trajectory 和 outcome。对 CiteMine，两者分别回答：

| 视图       | 能发现什么                                                            |
| ---------- | --------------------------------------------------------------------- |
| 最终报告   | 事实性、可读性、综合深度、引用质量                                    |
| 运行轨迹   | 搜索分支遗漏、错误停止、上下文膨胀、无效工具调用、Reviewer issue 丢失 |
| 持久化状态 | evidence remap、恢复一致性、issue closure、修改 provenance            |
| 成本与延迟 | 改进是否在真实约束框内可用                                            |

一个最终文本看起来更顺，不代表检索更完整，也不代表 Revision 没有删除关键限定条件。

## 10. 与当前 CiteMine 管线的完整对照

| 阶段          | 当前优势                             | 当前薄弱点                          | 本轮研究指向                                |
| ------------- | ------------------------------------ | ----------------------------------- | ------------------------------------------- |
| Coordinator   | 能拆分任务和分配研究方向             | 初始拆分较易冻结                    | 允许工作子问题迭代                          |
| Researcher    | 多源工具和并行搜索较强               | 搜索发现没有统一进入问题状态        | 记录新术语、争论和未知项                    |
| Evaluator     | 能做研究地图与证据评价               | 充分性仍易落到数量和单次判断        | 使用多维 sufficiency rationale              |
| Outline       | 已强调 narrative role 与非穷举结构   | 与概念比较、争论和依赖的连接偏弱    | 大纲作为 living argument hypothesis         |
| Writer        | 顺序写作、全文大纲、handoff 已有     | 上下文膨胀、压缩不可逆、重复搜索    | 持久原始状态加按需上下文                    |
| Reviewer      | 能发现语义和事实问题                 | 总分和自由文本不能稳定控制 Revision | issue-first review                          |
| Diagnostics   | 已有部分规则和 fatal gate            | 语义 regex 过拟合，文风规则未闭环   | 二值规则局部定位，语义规则留给 Reviewer     |
| Revision      | 能按节重写                           | issue 无稳定映射，易无关重写        | issue-scoped edit 与 change manifest        |
| Verification  | 引用 remap 和 evidence identity 较强 | 缺少 revision 后的净改善验证        | closure、regression、impact cone            |
| Harness audit | events 和 trace 已有                 | prompt 改动缺少假设与跨题型结果记录 | change record 加 capability/regression eval |

## 11. 候选 Harness 形态

下面的结构只是把外部研究映射成讨论对象，不是实施方案：

```mermaid
flowchart TD
    Q["用户问题"] --> IL["Inquiry Ledger"]
    IL --> C["Coordinator"]
    C --> R["并行 Researcher"]
    R --> ER["Frozen Evidence Registry"]
    R --> IL
    ER --> ECM["Evidence and Concept Matrix"]
    IL --> E["Evaluator"]
    ECM --> E
    E --> AM["Living Argument Map"]
    AM --> W["顺序 Writer"]
    ER --> W
    W --> DV["Draft Versions"]
    DV --> RV["Semantic Reviewer"]
    RV --> I["Review Issue Ledger"]
    I --> RP["Revision Planner"]
    DV --> RP
    RP --> CM["Revision Change Manifest"]
    CM --> V["Post-Revision Verifier"]
    ER --> V
    V --> F["Final Report"]
    V --> I
    PL["Run and Progress Ledger"] -.协调、预算、恢复.-> C
    PL -.-> R
    PL -.-> W
    PL -.-> RV
    PL -.-> V
```

这张图最重要的边界是：

- Evidence Registry 保存来源真相
- Inquiry、Concept 和 Argument 保存认识状态
- Progress Ledger 保存执行状态
- Issue、Change 和 Verification 保存修改闭环
- 没有任何中间层有权不可逆删除原始证据

## 12. 评估设计需要怎样扩大

### 12.1 Capability suite 与 regression suite 分开

Capability suite 回答系统能否处理新能力：

- 从文献中发现未在初始 query 中出现的争论
- 区分相同概念的不同 unit of analysis
- 在证据不充分时保留未知，而不是凑结论
- 发现事实修改的下游影响
- 识别并修复局部文风违规

Regression suite 回答已有能力有没有被破坏：

- 引用和 canonical evidence ID 仍然一致
- 顺序 Writer 的连贯性没有回退
- 不恢复 evidence preallocation
- 不让领域来源决定章节轴
- 不因文风 issue 大范围重写
- 现有恢复和 frozen snapshot 仍然有效

### 12.2 正例和反例必须平衡

为防止 Reviewer 过度触发，每类检查都需要：

- 应报错样本
- 不应报错样本
- 边界样本
- 允许保留分歧而不强行裁决的样本

例如“并列缺少综合”的测试不能只放作者罗列，还要放合理的机制比较和证据不足时的谨慎并列。

### 12.3 人工植入错误要覆盖修改传播

建议候选错误：

- 删除一个关键反方研究，测试争论覆盖
- 改变样本规模，测试下游定性描述是否同步
- 替换监管状态，测试结论和时间限定
- 在一节加入与后文重复的判断
- 植入不匹配来源，如体外证据支持临床结论
- 植入一个虚假的 Reviewer issue，测试是否拒绝无益修改
- 植入分号、破折号、禁词和不必要括号，测试局部修复
- 要求局部事实修订，测试 unrelated protected text 是否保持

### 12.4 指标按五条主线分组

| 主线                | 候选指标                                                             |
| ------------------- | -------------------------------------------------------------------- |
| 问题分解            | 新争论召回、无关分支率、子问题演化可解释性                           |
| 语料充分性          | 关键概念覆盖、反证覆盖、停止判断校准、来源适配                       |
| 大纲                | 论证推进、章节职责重叠、概念层级一致性                               |
| Writer              | citation grounding、跨节重复、上下文成本、连贯性                     |
| Review and Revision | issue precision、issue recall、closure、collateral damage、edit size |

另外保留 end-to-end 的盲评偏好、事实性、对聪明新手的帮助程度、成本、延迟和交付失败率。

### 12.5 多次 trial 与轨迹复核

模型输出有随机性。一次 E2E 只能发现问题，不能单独证明修改有效。对于高影响的 prompt 或 harness 改动，至少需要：

- 同一测试运行多个 trial
- 比较平均表现和失败尾部
- 阅读失败轨迹，区分 Agent 失败、工具失败和 grader 失败
- 先跑便宜的离线子任务，再跑完整付费 E2E

本轮不改变模型和 max token。后续若付费 E2E 遇到余额不足，应停止并提醒用户充值，不调整 provider 规避成本。

## 13. 本轮明确不建议直接采用的做法

### 13.1 不直接复制任何全自动 Survey Agent

LiRA、IterSurvey、SurveyForge 等系统可以作为实验材料，但它们的评估目标、检索规模、可用上下文和成本约束与 CiteMine 不同。尤其不能因为某个系统用了 paper cards、自我反思轮次或并行 section writers，就把这些做法直接移植。

### 13.2 不引入通用 agent 框架解决领域状态缺口

当前缺的是 Inquiry、Concept、Argument、Issue 和 Change 等领域产物。LangGraph 或 AutoGen 不会自动定义这些语义，引入后仍需自建，同时增加迁移和维护成本。

### 13.3 不把概念矩阵变成 evidence preallocation

矩阵用于比较和发现关系。Writer 仍应根据当前论证按需选择证据，同一 source unit 可以在不同问题下承担不同合法功能。

### 13.4 不让 saturation 变成新的单一总分

概念新增趋缓是一个信号，不是充分条件。必须和争论、来源适配、研究层级和未决影响一起判断。

### 13.5 不把 Revision 变成反复全稿润色

反复重写通常先改善流畅度，却可能逐轮损伤事实、限定语和作者判断。Revision 应由 issue 驱动，并接受净改善验证。

### 13.6 不删除关键文风规则

禁词、禁分号、禁破折号和括号限制继续保留。需要修正的是它们在控制流中的作用域和闭环方式，不是规则本身。

## 14. 本轮研究对主报告候选架构的修正

主报告已经提出 Living Argument and Evidence Map、Issue Ledger、Revision Planner 和 Post-Revision Verifier。本轮外部研究支持这些方向，但提出四个修正：

1. Living Map 不应是一个单体。问题演化、概念比较和论证结构最好逻辑分层，避免一个大对象再次变成不可维护的文本摘要。
2. 需要显式区分 Inquiry Ledger 与 Progress Ledger。前者保存认识变化，后者保存执行和恢复。
3. Revision Planner 不只需要 local scope，还需要 impact cone，处理事实修改的下游连锁影响。
4. 除内容 Revision 审计外，必须增加 Harness Change Record，专门审计 prompt、工具和质量规则本身的修改。

这四点是本轮最有价值的增量。

## 15. 仍需讨论的问题

### 15.1 最小切入点是什么

有三种候选起点：

1. 先补 Review Issue Ledger 和 Revision Change Manifest，优先解决最新 E2E 已证实的闭环失败
2. 先补 Inquiry Ledger 和 corpus sufficiency rationale，优先改善检索与综合前端
3. 先建立 Harness Change Record 和离线 regression bank，先保证后续任何改动不会继续过拟合

从风险控制看，第三项是保护层，第一项是当前最明确的产品缺口，第二项可能带来更高上限但研究和实现范围更大。它们的顺序仍需讨论。

### 15.2 中间产物应有多结构化

过度自由文本会难以验证，过度 schema 化会把语义判断硬编码。候选边界仍是：

- 身份、位置、状态、关系和二值不变量结构化
- 诊断、解释、综合和不确定性保留自由文本

### 15.3 谁负责二次验证

候选包括：

- 同一模型独立 verifier prompt
- 不同模型 verifier
- deterministic checks 加证据工具
- 只对高风险 issue 运行额外 verifier

在不改变现有 DeepSeek 官方 V4 与 SiliconFlow 配置的前提下，可以先研究第一种与第三种的组合，再用离线样本判断是否值得做跨模型实验。

### 15.4 用户何时介入

CiteMine 的定位是替用户读文献，不是替用户形成最终学术判断。未来可讨论是否把以下节点暴露到前端：

- 研究问题与叙事角度
- 关键争论与未决问题
- Reviewer issue 与修改 diff
- Revision 拒绝或保留原文的理由

这可能比暴露全部 Agent 日志更有价值，也更符合用户心智。

## 16. 建议的下一轮讨论顺序

1. 是否同意把“认识状态”和“执行状态”分开作为 harness 的总原则
2. 是否同意概念矩阵只服务于比较与检索，不做 evidence preallocation
3. 是否同意 Reviewer issue 必须先结构化，再允许 Revision 改文
4. 是否同意 Revision 同时受 local scope、impact cone 和 protected text 约束
5. 是否同意增加系统级 Harness Change Record，今后每次 prompt 或工具改动都记录假设与跨题型结果
6. 在 Inquiry、Revision closure、change audit 三个切入点中，先选哪一个做最小设计

在这些问题讨论清楚前，不进入实现阶段。
