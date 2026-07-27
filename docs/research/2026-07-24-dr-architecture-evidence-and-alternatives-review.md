# DR 综述生成架构证据审查与替代方案报告

> 日期：2026-07-24
> 状态：Research，供架构讨论，不构成实施授权
> 决策范围：Coordinator、Researcher、Evaluator、Outline、Writer、Reviewer、Revision、证据与运行状态
> 本轮不做：不改代码，不改 Prompt，不改模型或 provider 配置，不改 max token，不跑新的付费 E2E，不安装依赖，不使用 Git 回滚
> 关系说明：本报告重新审查 [DR 综述工作流、Agent Harness 与修订审计扩展调研](./2026-07-24-dr-review-workflow-harness-and-audit-survey.md) 中提出的 Ledger 和 Living Map 假设。上一份报告是问题发现与候选机制清单，不再作为目标架构结论。

## 1. 为什么必须重新审查

上一轮调研从 Reviewer 自由文本、Revision 范围漂移和 Writer 上下文膨胀出发，较快地提出了 Inquiry Ledger、Progress Ledger、Evidence and Concept Matrix、Living Argument Map、Review Issue Ledger、Revision Change Manifest 和 Verification Report。每个对象单独看都有合理用途，但它们组合起来已经不再是局部质量修补，而是一套新的共享状态与控制架构。

这会改变三个基础前提：

1. 当前管线以阶段间 handoff 和少量 run-scoped store 为主。新方案会把一组长期存活的中间对象提升为中心状态。
2. 当前 Writer 在 light outline 后逐节检索和写作。新方案可能让动态 argument map 或 evidence map 成为 Writer 的前置约束。
3. 当前 Reviewer 只诊断，Writer 执行局部修订。新方案可能增加 issue planner、change manifest 和 verifier，改变 Reviewer 到 Revision 的控制权边界。

因此，不能再问“这些字段怎么设计”。必须先问：

- 当前架构是否已经拥有同类能力，只是数据没有投影出来。
- 新对象是否占据现有组件无法覆盖的独特能力格。
- 它解决的是本地真实失败，还是把其他 Agent 系统的设计搬进来。
- 它会不会恢复已经被本项目 E2E 证伪的 evidence preallocation、并行 section 写作或自审自改。
- 它的质量收益是否足以抵消状态重复、上下文污染、成本增加和迁移风险。

本报告的目的不是选定新框架，而是把证据、推论、候选和未知项分开，恢复讨论所需的决策基础。

## 2. 固定研究问题与不可偷换的目标

本轮仍沿用已经确认的五组研究问题：

1. 如何把研究问题分解成能发现争论、机制和因果边界的检索任务。
2. 如何判断语料是否足以支持综合，而不是只看篇数和引用率。
3. 如何让大纲承担论证架构，而不是把 Researcher 分类原样搬成章节。
4. 如何让逐节 Writer 在保留上下文连贯性的同时，控制证据噪声、重复、幻觉和成本。
5. 如何让确定性检查、语义 Reviewer 与 Revision 修好真实问题，同时不破坏正确原文。

产品目标也不变。CiteMine 的 DR 不是代写 Nature Reviews 专家综述，而是用约 50 至 100 分钟完成高年级博士生数周阅读后才能形成的领域地图和 journal club 级叙事综合。任何外部论文的目标如果是 Wikipedia 条目、开放网页报告、系统综述筛选或完整投稿论文，都只能提供部分证据，不能直接替代这个目标。

## 3. 证据方法与可信度分层

### 3.1 证据层级

| 层级 | 证据类型 | 本报告中的作用 | 主要限制 |
| --- | --- | --- | --- |
| L0 | CiteMine 当前代码、历史设计、真实 trace、跨领域 E2E | 判断真实因果、兼容性和回归风险 | 样本数量有限，模型和题目分布不完全受控 |
| L1 | 同行评审论文、正式会议论文、出版机构的一手流程 | 支持通用机制与真实工作流 | 任务目标仍可能与 CiteMine 不同 |
| L2 | 有公开方法和实验的预印本 | 发现最新候选架构 | 结论尚未独立复现，评价常依赖 LLM judge |
| L3 | 模型厂商或工程团队的一手技术文章 | 提供大规模工程经验 | 产品和模型特定，缺少同行评审 |
| L4 | 访谈、用户研究、作者指南和编辑实践 | 描述人怎样研究、写作和修订 | 不能单独证明自动 Agent 拓扑有效 |

### 3.2 本地证据为何优先于外部 benchmark

外部系统常在不同约束下优化：

- AutoSurvey、LiRA 和部分 survey 系统可以使用既有综述的参考文献或 gold corpus。
- STORM 生成 Wikipedia 风格文章，强调覆盖与组织，不以裁决科学争议为首要目标。
- Magentic-One 评估的是网页、文件和工具操作任务，不评估 4 万词叙事综述。
- WebWeaver、TTD-DR 和 WARP 主要使用开放式 Deep Research benchmark，评价标准与 CiteMine 的证据权重、跨节所有权和保守修订不完全一致。
- 人机协作工具常把作者放在回路内，不能直接证明同样的中间表示适合自治管线。

所以，本报告采用“外部机制提出候选，本地历史决定适配性，本地 held-out 评估决定是否采用”的顺序。

## 4. 历史决策重建

### 4.1 2026 年 3 月的初始架构

早期 DR 采用 Coordinator、并行 Researcher、Evaluator、Writer 的固定阶段。Writer 内部先收集证据，再生成详细大纲并给章节预分配 evidence，随后并行生成正文，补引文缺口，生成摘要，最后做同一 Writer 的 coherence self-edit。

[Phase 8 设计](../plans/2026-03-16-phase-8-deep-research.md) 当时做对了几件事：

- 没有引入通用 Agent framework，因为任务空间有限，现有 provider abstraction 已足够。
- Researcher 通过检索读取片段，不把整篇论文全部塞入上下文。
- 使用稳定 paper ID、objectId 和 chunkIndex 保持 provenance。
- 只在适合并行的互补子问题上并行。

但 [早期报告生成调研](./2026-03-26-dr-report-generation-research.md) 借鉴了 LongWriter、STORM、RaPID 等工作，曾把 evidence mapping 和 section-level allocation 看成合理方向。这个判断后来被本项目真实 E2E 证伪。

### 4.2 2026 年 4 月的失败与重构

[04-27 DR 评估报告](../plans/2026-04-27-dr-evaluation-report.md) 记录了详细大纲、证据预分配和并行 section 写作的组合失败：

- 引用映射错位。
- 相邻章节做重复论证。
- 不相关证据被硬塞进预定章节。
- Discussion 缺少真正综合。
- 报告出现“只引不论”。

用户当时明确指出根因是“先给他把框架限死了”。这不是表面 Prompt 问题，而是 evidence allocation 提前作出了只有写作时才能作出的语义判断。

[04-28 Writer 重构](../plans/2026-04-28-writer-pipeline-redesign.md) 因而确立了当前核心：

- light outline 只给标题和论证方向，不预分配论文或 chunk。
- section Writer 按顺序运行，每节独立检索。
- 后一节读取必要前文和 handoff，保持连贯。
- 完整初稿完成后，由独立 Reviewer 做一次全局审查。
- Reviewer 只给修改建议，不直接写正文。
- Revision 回到 Writer，并只改被指出的 section。

用户还明确拒绝“每个 section 都审一次”，因为它会增加成本、打断整体叙事，并把局部 Reviewer 变成新的写作调度器。

### 4.3 2026 年 5 月至 7 月的验证

[DR 开发总结](./2026-05-14-dr-development-summary-and-roadmap.md) 和后续 E2E 表明，当前架构并非待替换的失败原型：

- 认知神经科学 E2E 的叙事综合与矛盾处理达到较高水平。
- 性别研究 E2E 在跨学科材料中完成了 4 万词以上报告和多节连续综合。
- 临床试验、FDA label 和 FAERS 接入后，typed reference、frozen snapshot 和 source role 让非论文证据进入同一引用闭环。
- sequential section writing 能产出高质量 handoff note，并在跨节形成持续研究认识。

与此同时，真实债务也被量化：

- [Writer 上下文分析](../plans/2026-05-07-writer-context-bloat-analysis.md) 发现单 step 上下文可达 265K tokens，Writer 总输入约 9.3M tokens，占运行输入的 58%。
- handoff 曾因 in-context imitation 泄漏进正文，说明任何新增结构化中间产物都可能成为格式污染源。
- Reviewer 自由文本到 Revision 的 section 集合会漂移。
- Revision 后只重新跑 hard checks，没有逐项语义 closure。
- 某些来源特定规则被放进全局 Prompt 或 fatal gate，形成单题过拟合风险。

这段历史给新架构设定了较高举证门槛。候选必须保留已获得的综合能力，同时确实解决上述债务。

## 5. 当前实现不是“无状态流水线”

### 5.1 当前控制流

当前主流程可以简化为：

```text
Coordinator
  -> 初始研究任务与 Todo
  -> 并行 Researcher
  -> Evaluator
  -> 判断是否存在 blocking source gap
     -> 有：生成下一轮验证任务并重新研究
     -> 无：构建 WriterHandoff
  -> light outline
  -> 顺序 section Writer，逐节检索
  -> Abstract
  -> hard checks
  -> 一次独立 Reviewer
  -> 局部 Revision
  -> 再次 hard checks
  -> assembly 与引用审计
```

这已经包含计划、执行、评估、缺口回流、写作、审查和修订。它不是一次性线性链条。

### 5.2 已存在的共享状态与中间产物

| 现有对象 | 作用 | 生命周期 | 与上一版候选对象的重叠 |
| --- | --- | --- | --- |
| `ResearchTask` 与 Coordinator Todo | 表达子问题、来源偏好和研究任务 | 单轮或跨轮 | Inquiry Ledger 的任务部分 |
| `TodoState` | 跟踪 agent 内任务、完成状态和结构化输出 | 单 agent | Progress Ledger 的大部分执行状态 |
| `EvaluationResult` | 记录覆盖、缺口、冲突、已验证与未验证 claim | 跨研究轮 | Inquiry Ledger 的认识状态 |
| unresolved claim ledger | 跟踪 blocking 来源缺口与验证目标 | 跨研究轮 | Query 或 issue ledger 的来源验证部分 |
| `WriterHandoff` | 汇总研究摘要、Evaluator 判断、关键论文、冲突和来源证据 | Writer 全阶段 | Research map |
| light outline | 记录章节功能与论证方向 | Writer 全阶段 | Living Argument Map 的粗粒度部分 |
| `evidenceRegistry` | 用 canonical ID 保存可引用证据 | 整个 run | Evidence store |
| `DomainEvidenceStore` | 冻结领域数据库快照并提供 typed evidence | 整个 run | Source-specific evidence map |
| previous sections | 给后续 Writer 提供已写正文 | 写作阶段 | Narrative state |
| handoff note | 给下一节提供局部认识、依赖和边界 | 相邻 section | Progress note 与 argument continuity |
| DR events 与 tracer | 记录阶段、角色、工具和结果 | 整个 run | Execution history |
| Reviewer free text | 表达问题、依据和建议 | 审查到修订 | 未结构化的 Issue Ledger |
| 初稿与 revised sections | 保留修订前后文本 | Revision 及 assembly | 未显式关联的 version history |

关键结论是：上一版提到的多数 Ledger 并不是全新的能力空白，而是现有状态的另一种命名或投影。若再建一套中心对象，必须先解决双写和唯一真相源问题。

### 5.3 真正缺失的不是所有 Ledger

当前较明确的空白只有四类：

1. Reviewer 的可执行问题没有稳定 ID、位置、严重性、授权范围和 closure 状态。
2. 修订前后文本虽然都存在，但没有保存“哪项问题导致哪处修改”的显式关系。
3. 修订后没有语义级 issue closure 与新增损伤检查。
4. 系统开发层面的 Prompt、工具和 rubric 变更没有统一记录假设、影响面和跨题型结果。

这些空白可以通过现有阶段的输出投影或旁路审计补齐。它们不自动要求一个新的中心 harness。

## 6. 已经用代价换来的架构不变量

以下不变量不是偏好，而是来自历史失败、用户明确决策和多领域 E2E：

1. 不恢复 evidence preallocation。大纲不能把论文或 evidence chunk 锁给具体 section。
2. Researcher 可并行，Writer 保持顺序。前者任务互补，后者存在叙事依赖。
3. 只在完整初稿后运行一次独立全局 Reviewer，不给每节加 Reviewer loop。
4. Reviewer 诊断，Writer 修订。Reviewer 不直接重写正文。
5. Revision 局部、原子、保守，并能保留原 section。
6. 代码检查二值不变量，Prompt 和 Reviewer 处理语义质量。
7. 原始证据完整保留，Writer 上下文按需加载，不通过删除原始数据来降低噪声。
8. 来源类别不是默认章节轴。ClinicalTrials.gov、FDA 或 FAERS 只有在形成独立论证时才成为 section。
9. typed evidence、frozen snapshot、canonical citation remap 和 source role 必须保留。
10. 禁词、禁分号、禁破折号和括号限制继续作为重要可读性标准，但它们应授权精确局部修复，不能成为无关整节重写的借口。
11. 不因单个题目漏掉某类事实，就把该事实类别变成所有题目的全局检查。
12. 不使用单一 Reviewer 总分决定整篇报告的修改范围。

候选架构如果违反其中任何一项，需要提供比现有本地证据更强的直接实验证据，而不能只引用另一套系统的 benchmark。

## 7. 人类怎样写与改综述

### 7.1 综述不是论文清单

[Nature Reviews Materials 的作者指南](https://www.nature.com/natrevmats/for-authors/preparing-your-submission) 要求 Review 可访问、权威、平衡，并明确要求讨论工作意义，而不是只描述发现。指南也说明不应列举领域内每篇论文，而应选择、讨论和解释最重要的工作。proposal 只需要摘要、主要 sections 的简述和关键参考文献。

这支持三个现有决定：

- light outline 比 evidence allocation table 更接近真实高水平综述的前期结构。
- 章节必须承担解释和综合功能。
- 语料充分性不能等同于纳入尽可能多的论文。

但它不支持某个固定 Agent 拓扑。编辑指南描述质量目标，不证明 Ledger、graph 或 multi-agent loop 是实现它们的必要条件。

### 7.2 写作、阅读和组织是递归关系

[Flower 与 Hayes 的认知过程理论](https://publicationsncte.org/content/journals/10.58680/ccc198115885) 把写作理解为规划、转译和审阅之间的递归活动，而不是严格线性步骤。LitWeaver 的 CHI EA 研究也把 paper review、topic finding 和 paragraph writing 连在一起，用户可以从段落回到论文笔记。该研究基于半结构化访谈与 workshop study，目标是帮助 novice researcher 形成论证性叙事和作者能动性。[LitWeaver 论文](https://hcil.snu.ac.kr/cms/uploads/Supporting_Novice_Researchers_to_Write_Literature_Review_using_Language_Models_7557642ffc.pdf)

这说明：

- 写作时发现认识缺口是正常现象。
- outline 可能需要修正。
- 中间笔记和源文链接有价值。

但 LitWeaver 是人机协作系统，作者持续作出判断。它不能直接证明自治 Agent 应维护一个长期可变的 Living Argument Map，更不能证明该 map 应控制 Writer。

### 7.3 专家与 novice 的差异主要在 sensemaking

[ReviewFlow](https://arxiv.org/abs/2402.03530) 的形成性研究观察到，专家会在审稿时标注、做笔记，再把笔记综合成评审报告。[数据科学家文献综述访谈](https://arxiv.org/abs/2301.03774) 则区分 seeking 与 sensemaking，并指出跨领域搜索、缺失技术细节和非论文材料会影响理解。

可迁移的机制是：

- 搜索结果需要进入可回看的 sensemaking 产物。
- 论证不能直接从论文列表生成。
- 不确定项和冲突需要在写作前后持续可见。

不可直接迁移的是：

- 把 human annotation UI 等同于自治 Agent 的全局状态。
- 把某一学科的材料类型变成所有题目的固定来源要求。

### 7.4 专业编辑工作流是分层的

出版工作流通常区分结构和内容审查、同行评审、作者修订与 copyediting。PLOS 的修订要求作者逐项回应 reviewer comment，同时提交 response、marked-up copy 和 clean copy。[PLOS 修订要求](https://journals.plos.org/complexsystems/s/revising-your-manuscript)

这给 Reviewer 与 Revision 提供了较强的机制证据：

- comment 应能逐项追踪。
- 每项 comment 应有 response 或不修改的理由。
- marked-up 与 clean version 应同时可得。
- author 或 Writer 保留最终修改权。

它支持 issue-response-change closure，但不要求把 Issue Ledger 提升为全管线中心。更贴切的解释是，Reviewer 输出需要从自由文本升级为可追踪的修订合同。

## 8. Agent harness 的主要架构家族

### 8.1 家族 A：当前 staged workflow

代表是 CiteMine 当前流程，以及许多 plan、research、write、review 系统。

优点：

- 角色边界清楚。
- 可恢复和可测试。
- Researcher 并行与 Writer 顺序能按依赖关系分别处理。
- 已有跨领域实证。
- 便于限制 Reviewer 权限和 Revision 范围。

缺点：

- 阶段间信息可能被 handoff 压缩。
- 初始 outline 的错误可能持续到后文。
- Writer search-as-you-write 容易重复获取和膨胀上下文。
- Reviewer 自由文本容易在控制通道中失真。

这是当前基线，不是“无架构”。

### 8.2 家族 B：当前拓扑加 context engineering

Anthropic 的 context engineering 经验把目标定义为给模型最小的一组高信号 token，并建议用轻量标识符和工具按需读取完整数据。[Anthropic context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)

与 CiteMine 的直接对应：

- `search_library` 先返回 paper ID、claim 摘要和 relevance rationale。
- Writer 只对实际要使用的证据调用 `read_paper` 或 detail tool。
- previous sections 可由全文改成章节功能、已下结论、保留术语和禁止重复的压缩视图，同时原文仍可按需读取。
- 清除已经消费的冗长 tool result，但不删除 registry 中的原始证据。
- handoff note 保留稳定引用和未决依赖，不保留容易被模仿的 prose 模板。

这个家族改变数据装载，不改变角色拓扑。它直接对应本地 9.3M Writer 输入和 265K 单 step 上下文，是当前证据最强、迁移半径最小的候选方向。

风险：

- 摘要层可能漏掉后来才显得重要的细节。
- tool 调用次数和延迟可能增加。
- 若摘要成为唯一数据源，会违反“原始数据完整保留”。

因此必须是 progressive disclosure，不是不可逆压缩。

### 8.3 家族 C：动态 outline 加 evidence memory

[WebWeaver](https://arxiv.org/abs/2509.13312) 让 planner 在证据获取与 outline 优化之间迭代，最终得到带引用链接的 outline。Writer 再按 section 只取 memory bank 中相关证据。它在多个开放式 Deep Research benchmark 上报告了较强结果。

[IterSurvey](https://arxiv.org/abs/2510.21900) 使用 recurrent outline generation，让 planning agent 增量检索、阅读并更新 outline，同时以 paper card 保存论文贡献、方法和发现。

这一家族直接处理三个问题：

- 初始 outline 不必冻结。
- 研究与结构可以互相修正。
- Writer 不必看到所有 evidence。

但它与 CiteMine 有一个高风险接口。WebWeaver 的 outline 通过 citation 链接到特定 evidence。若这些链接成为 Writer 的可用证据全集，它就可能恢复 evidence preallocation。CiteMine 已经观察到，提前把证据锁给章节会造成 evidence dump 和“只引不论”。

因此要区分两个完全不同的版本：

| 版本 | 含义 | 与既有不变量的关系 |
| --- | --- | --- |
| routing-only link | outline 只保存推荐检索入口，Writer 可忽略并继续搜索 | 可能兼容 |
| binding allocation | section 只能或优先使用预先链接的 evidence set | 与历史决策冲突 |

WebWeaver 证明了动态规划与 targeted retrieval 是值得研究的组合，但没有证明 binding allocation 适合 CiteMine。这个家族是真正的架构替代方案，需要 shadow experiment，不能包装成小改动。

### 8.4 家族 D：写作与研究交错

[AgentCPM-Report 的 WARP](https://arxiv.org/abs/2602.06540) 让 agent 在 Evidence-Based Drafting 与 Reasoning-Driven Deepening 之间交替，并在写作过程中动态修订 outline。其能力来自专门的多阶段训练和 8B 模型，不只是 Prompt 编排。

[TTD-DR](https://arxiv.org/abs/2507.16075) 从 preliminary draft 开始，把草稿作为可更新 skeleton，再通过检索驱动的迭代“去噪”不断改写。

优点：

- 写作可以暴露新问题并立刻触发研究。
- outline 不再承担一次性正确的压力。
- 研究方向由实际叙事缺口推动。

主要风险：

- 研究、论证和措辞不断互相改动，provenance 更难审计。
- draft-centric rewrite 容易损伤已正确文本。
- 成本和终止条件更难控制。
- WARP 的结果可能依赖专门训练，未证明能迁移到 DeepSeek V4 的 prompt-only harness。
- TTD-DR 的“迭代去噪”与本项目保守 Revision 原则存在明显张力。

这个家族可能在五个研究轴上同时产生收益，也可能同时破坏五个轴。它属于高收益、高爆炸半径路线，不适合作为近期默认迁移目标。

### 8.5 家族 E：编辑部式多 Agent 流水线

[LiRA](https://ojs.aaai.org/index.php/AAAI/article/view/41489) 使用 Outline Drafter、Researcher、Content Writer、Editor 和 Reviewer，并在 SciReviewGen 与 ScienceDirect 数据上报告写作和引用质量提升。它是正式发表的文献综述生成系统，相关性高于通用网页 Agent。

它的局限同样重要：

- subsection writing 可并行，与 CiteMine 的本地失败相冲突。
- 中间 Reviewer 可触发多轮 regeneration，接近用户已拒绝的逐节审查。
- 一些设置使用既有综述的参考文献或受控 corpus，检索难度不同。
- 专家评价样本较小，自动指标和 gold review similarity 不能完整测量论证质量。
- Editor 改变整篇语言时，可能弱化保守修订。

LiRA 证明角色分离和独立 Reviewer 有价值，这与现有架构一致。它没有证明 CiteMine 应引入更多角色或恢复并行 subsection。

### 8.6 家族 F：通用 Orchestrator 加 Task/Progress Ledger

[Magentic-One](https://www.microsoft.com/en-us/research/articles/magentic-one-a-generalist-multi-agent-system-for-solving-complex-tasks/) 使用外层 Task Ledger 保存事实、猜测和计划，内层 Progress Ledger 跟踪进度、派工与停滞。论文在 GAIA validation ablation 中报告，移除完整 ledgers 后性能下降约 31%。[Magentic-One 技术报告](https://arxiv.org/abs/2411.04468)

这是上一版 Ledger 构想最接近的外部先例。但它解决的是：

- 下一步应调用 WebSurfer、FileSurfer、Coder 还是 Terminal。
- 当前是否有进展。
- 是否因停滞而重规划。

CiteMine 的操作空间更窄，角色顺序大部分由领域流程确定，并已拥有：

- Coordinator tasks。
- `TodoState`。
- Evaluator coverage 和 missing aspects。
- unresolved source claim ledger。
- round-level gap task regeneration。
- phase event 和 tracer。

所以 Magentic-One 的消融不能证明 CiteMine 需要第二套 Task/Progress Ledger。若直接移植，最可能的结果是同一任务同时存在于 Coordinator Todo、Evaluator status、unresolved ledger 和新 Task Ledger 中。

能力矩阵结论是：通用 Ledger 没有明显独占格。只有当现有 round control 无法表达某类动态依赖，并且该失败在 trace 中反复出现时，才有理由扩展现有对象。

### 8.7 家族 G：双图或知识图中心架构

[DualGraph](https://arxiv.org/abs/2602.13830) 主张把 knowledge exploration graph 与 outline structure graph 分开。理论吸引力在于不把“知道什么”与“怎样写”混为一谈。

对 CiteMine 的潜在价值：

- 一个事实可支持多个候选论证，但不必提前归属某节。
- outline 变化不要求改写证据存储。
- Reviewer 可以检查 claim dependency 和 section job overlap。

主要问题：

- 从论文和 chunk 抽取 graph 本身是有损语义判断。
- graph、registry、handoff 和正文会形成多套表示。
- 新关系的 stale update 与冲突解决会增加大量维护。
- 2026 年预印本尚不足以证明这种复杂度在 CiteMine 的约束框内有净收益。

它占据“显式跨 claim 依赖图”这一独特能力格，但当前没有证据表明这个格是主要瓶颈。它应保留为远期研究候选，不进入近期实施。

### 8.8 家族 H：人机协作综述工作台

LitWeaver、DimInd 和类似系统把 paper note、facet、taxonomy、paragraph 和 source full text 连接起来，用户可在表示之间来回验证。

这个家族对产品 UI 很有价值：

- 让用户看到 Research Notes。
- 展示争议、来源边界和关键论文。
- 允许用户调整 outline 或要求补研究。
- 把 handoff note 从隐藏状态转为可选研究产物。

但 CiteMine 当前 DR 的核心承诺是自动完成大规模阅读和初步综合。把全部判断退给用户会改变产品目标。它更适合作为可控性层和调试界面，不是替换后台 harness 的理由。

## 9. 五个研究轴上的架构比较

评分说明：

- 强：该家族直接提供机制和一定实证。
- 中：可能有帮助，但证据间接或依赖具体实现。
- 弱：没有解决核心问题，或收益主要来自其他部分。
- 风险：可能破坏该轴当前已获得的能力。

| 架构家族 | 问题分解 | 语料充分性 | 论证大纲 | Writer 连贯与噪声 | Reviewer 与 Revision |
| --- | --- | --- | --- | --- | --- |
| A 当前 staged workflow | 中 | 中 | 中 | 中 | 中 |
| B 当前拓扑加按需 context | 弱 | 弱 | 弱至中 | 强 | 中 |
| C 动态 outline 加 memory | 强 | 中至强 | 强 | 强，但有预分配风险 | 中 |
| D 写作研究交错 | 强 | 强 | 强 | 中，存在反复改写风险 | 中至强，但旁损风险高 |
| E 编辑部式 multi-agent | 中 | 中 | 中至强 | 中 | 强，但成本高 |
| F 通用 Task/Progress Ledger | 中 | 弱 | 弱 | 弱 | 弱 |
| G knowledge 与 outline 双图 | 中至强 | 中 | 强 | 中 | 中至强 |
| H 人机协作工作台 | 强 | 强 | 强 | 强 | 强 |

这张表不能单独决定方向，因为“强”可能伴随不符合产品约束的成本或人工依赖。它只说明每个候选真正解决什么。

## 10. 约束框与能力矩阵

### 10.1 CiteMine 的现实约束

| 约束 | 含义 |
| --- | --- |
| 成本 | 现有完整 DR 约 ¥3 至 ¥8 较合理，不能因多轮 Reviewer 或全篇重写恢复到约 $20 级别 |
| 延迟 | 运行可持续 50 至 100 分钟，但新增阶段必须有明确质量收益 |
| 模型 | 生成与推理使用 DeepSeek 官方 V4，embedding 与 reranker 使用 SiliconFlow |
| 部署 | 本地开源、BYOK、Node.js，不能依赖专门训练的私有 Agent 模型 |
| provenance | 每个事实声明应能追溯到 typed evidence 或原文 chunk |
| 泛化 | 至少跨药学、认知神经科学、性别研究和方法型问题 |
| 可恢复 | 长运行必须支持 resume，新增状态不能只存在于模型上下文 |
| 可审计 | 需要区分 evidence、判断、写作和修改 |
| 保守修改 | Revision 不能用质量名义广泛重写正确文本 |
| 用户控制 | 不把领域或章节结构固化成不可见的通用模板 |

### 10.2 候选能力矩阵

| 候选 | 独占能力格 | 已有替代 | 初步判断 |
| --- | --- | --- | --- |
| 新 Task Ledger | 通用开放任务中的动态重规划 | Coordinator Todo、Evaluator gap loop、unresolved claim ledger | 当前无独占格，疑似重复 |
| 新 Progress Ledger | 跨 worker 派工与停滞检测 | TodoState、round state、events、tracer | 当前无独占格，除非出现真实停滞恢复需求 |
| Evidence and Concept Matrix | 概念层跨论文比较 | research summaries、conflicts、evidence registry，但缺稳定 concept projection | 有部分独占格，需证明 concept projection 的收益 |
| Living Argument Map | 可变 claim dependency 与 section function | light outline、previous sections、handoff | 有部分独占格，但爆炸半径大 |
| typed Review Issue | 稳定定位、授权和 closure identity | Reviewer free text 无法可靠覆盖 | 明确独占格 |
| Revision Change Manifest | issue 到 diff 的显式因果关系 | 只有 pre/post section 和 event | 明确独占格 |
| Post-revision semantic verifier | 逐项 closure 与旁损检测 | 目前只有 hard checks | 明确独占格 |
| Harness Change Record | Prompt 与工具变更的假设和跨题型证据 | 分散在 docs、git、trace | 有独占格，可先作为开发流程文档 |
| hierarchical evidence retrieval | 只加载本节必要证据 | 当前 search-as-you-write 返回大块 full chunk | 明确独占格，且有本地瓶颈证据 |
| dynamic outline | 研究中持续重构章节功能 | 当前 outline 在 Writer 阶段基本固定 | 明确独占格，但需大规模验证 |
| dual graph | 显式分离知识关系与叙事关系 | 当前只有隐式分离 | 独占格存在，但需求真实性未证实 |

能力矩阵说明两点：

1. “Ledger”不是一个整体。Task 和 Progress Ledger 很可能重复，typed review issue 与 change relation 则确有空白。
2. 即使占据独特能力格，也必须通过伪需求三问。Dual graph 的格子独特，但当前主要失败未必来自缺图。

## 11. Reviewer 与 Revision 的证据审查

### 11.1 当前问题不是 Reviewer 不够长

当前 Reviewer 已能发现：

- citation mapping 和证据边界问题。
- section job overlap。
- 重复 endpoint。
- source role mismatch。
- 文风与可读性问题。

失真发生在控制通道：

- 代码只解析 D1 至 D5 和 `criticalCount`。
- 问题位置、严重性、must-fix 和允许修改范围留在自由文本。
- Revision 需要重新理解整份 Reviewer 报告。
- Reviewer 写出的 section 集合和 Revision 实际修改集合可能不同。
- 修订后没有逐项语义 re-review。

因此增加更多 Reviewer prompt 规则只会扩大自由文本，不会修复 transport。

### 11.2 外部反馈优于盲目 self-edit

[Self-Refine](https://papers.nips.cc/paper/2023/hash/91edff07232fb1b55a505a9e9f6c0ff3-Abstract-Conference.html) 表明 feedback 与 refinement 在多类任务上可能提升结果，但 ICLR 2024 的研究也发现，在没有可靠外部反馈时，模型的内在 self-correction 可能下降。[Large Language Models Cannot Self-Correct Reasoning Yet](https://proceedings.iclr.cc/paper_files/paper/2024/hash/8b4add8b0aa8749d80a34ca5d941c355-Abstract-Conference.html)

这与项目历史一致：

- 同一 Writer 的 coherence self-edit 已被替换。
- 独立 Reviewer 更容易发现作者上下文中的盲区。
- Revision 仍应使用 evidence tools，而不是只相信 Reviewer 或原稿。

但“独立”不等于必须换模型，也不等于 Reviewer 越多越好。LiRA 对 reviewer model variation 的结果没有证明模型多样性本身必然带来收益。当前更重要的是问题身份、依据和 closure。

### 11.3 issue-response-change 是编辑合同，不是中心 harness

[PLOS 修订流程](https://journals.plos.org/complexsystems/s/revising-your-manuscript) 要求逐项回应、标记修改和 clean copy。[W3C PROV Primer](https://www.w3.org/TR/prov-primer/) 则提供 entity、activity、agent、plan、derivation 和 revision 的通用词汇。

对 CiteMine 最小可迁移模型是：

```text
Issue
  -> Reviewer activity 生成
  -> 指向 draft entity 的具体位置
  -> 包含 rationale 与 evidence basis
  -> 授权一个 edit scope

Revision activity
  -> 使用 issue 与原 section
  -> 生成 revised section entity
  -> 记录 wasRevisionOf

Verification activity
  -> 判断 issue 是否 closed
  -> 检查是否引入新事实或旁损
```

这是一条 Reviewer 到 Revision 的 typed contract。它不要求 Coordinator、Researcher 和 Writer 都改成围绕 Ledger 运行。

### 11.4 修改会传播，局部不等于无影响

[EditPropBench](https://arxiv.org/abs/2605.02083) 研究科学论文中的 factual edit propagation，指出局部事实变更可能需要更新摘要、比较、结论和其他隐式依赖。它是 2026 年预印本，任务以 ML 和 NLP manuscript 为主，所以不能直接给出 CiteMine 的实现。

可迁移的警告是：

- section-atomic replacement 保护了未授权 section，但不能保证跨节一致性。
- 修改一个关键 estimate、study identity 或结论后，需要检查依赖位置。
- impact cone 应是非阻断候选或 verifier 的语义检查，不应由正则自动扩大 Revision 权限。

### 11.5 文风规则应保留，但修复权限要精确

禁词、禁分号、禁破折号和括号限制属于产品可读性标准，继续放在 Reviewer D5 或独立 style diagnostics 都合理。问题不在规则重要性，而在执行方式：

- 标点或词汇违规通常是字符、句子或段落级问题。
- 它们不应自动授权整节语义重写。
- Revision 自己也可能再次产生相同违规。
- 修改后需要 deterministic rescan。

所以“保留规则”和“取消 D5 触发大范围 Revision”并不冲突。正确方向是提高定位精度和 closure，而不是降低文风标准。

## 12. 评估证据本身的限制

### 12.1 Deep Research benchmark 不是综述质量真值

[Deep Research Bench II](https://arxiv.org/abs/2601.08536) 指出，既有 benchmark 的 criteria 常过粗或由 LLM 直接定义。其 132 个任务、22 个领域和 9430 条细粒度 binary rubric 使用了 400 多小时专家审查，但最强系统仍满足不到一半 rubric。

这说明：

- 当前 DR 仍远未达到专家报告。
- 更细粒度 rubric 比单一总分更可解释。
- 在一个旧 benchmark 上达到 SOTA，不能说明架构问题已经解决。

它也不能直接作为 CiteMine 的唯一 benchmark，因为 expert investigative report 和 narrative scientific review 仍有目标差异。

### 12.2 单一自动分数不能选架构

[ACL 2023 的 LFQA 评价研究](https://aclanthology.org/2023.acl-long.181/) 发现，没有现有自动指标能够预测领域专家的总体偏好，尽管部分指标能测 coherence 等局部方面。[LongJudgeBench](https://arxiv.org/abs/2606.01629) 进一步报告，长文本 LLM judge 在不同场景中不稳定，即使提供 rubric 或 reference 也不总能解决。

因此，架构比较至少要拆成：

- 研究覆盖。
- 证据适配与引用准确。
- 争议和因果边界综合。
- section job 和整体组织。
- 重复与跨节一致。
- 可读性规则。
- Revision issue closure。
- 未授权改动和新引入错误。
- token、成本与延迟。

Reviewer D1 至 D5 可以作为一个观测，不可作为唯一胜负标准。

### 12.3 新论文的迁移应降权

WebWeaver 已进入 ICLR 2026，但 IterSurvey、WARP、TTD-DR、DualGraph、EditPropBench 和 LongJudgeBench 中多项仍是近期预印本。它们适合提出实验变量，不适合直接成为重构依据。

## 13. 架构替代方案与爆炸半径

### 13.1 方案 A：保持当前拓扑，只修复已证实债务

变化：

- 优化 Writer tool result 和按需读取。
- 在 Reviewer 输出边界增加 typed issue projection。
- 在 Revision 后增加 issue-scoped verification。
- 把 source-specific policy 从全局 Prompt 移到按需 adapter。
- 为 style issue 增加精确 diagnostics 和 rescan。

不变化：

- Coordinator、Researcher、Evaluator、Writer、Reviewer、Revision 的顺序。
- parallel Researcher 与 sequential Writer。
- light outline。
- 一次全局 Reviewer。
- 不做 evidence preallocation。

爆炸半径：低至中。

证据强度：高。它直接对应本地观测到的上下文膨胀、自由文本漂移和 closure 缺失。

主要未知：只修控制通道是否足以提高最终综述质量，还是只能提高可审计性。

### 13.2 方案 B：当前拓扑加可变 outline，但不绑定 evidence

变化：

- Evaluator 后生成初始 light outline。
- Writer 每完成若干 section，可提出 outline amendment。
- amendment 只改变未来 section 的 job、顺序或合并建议。
- 已写 section 不自动重写。
- evidence link 只是检索 hint，Writer 仍可搜索全库。

爆炸半径：中至高。

潜在收益：

- 研究认识可以在写作中反馈到结构。
- 解决初始 outline job overlap。

主要风险：

- resume state、section identity、前端 timeline 和最终 assembly 都需适配。
- outline amendment 可能成为另一种自由文本控制通道。
- 若 Writer 可频繁改大纲，终止和成本不稳定。

证据强度：中。WebWeaver、IterSurvey 和 WARP 提供外部支持，但 CiteMine 尚无直接 ablation。

### 13.3 方案 C：planner 与 evidence memory 重构

变化：

- 研究和 outline 优化交错。
- 引入 paper card 或 concept record。
- Writer 从 outline-linked memory 做 hierarchical retrieval。

爆炸半径：高。

潜在收益：

- 同时处理语料充分性、outline 和上下文。

主要风险：

- 与现有 Coordinator、Evaluator、WriterHandoff、registry 和 search tool 大面积重叠。
- routing hint 容易漂移成 binding evidence allocation。
- paper card 是有损摘要，需要重新读取原文的通道。
- 当前 frozen domain evidence 和 typed citation 需重新整合。

证据强度：中至高，但任务迁移不确定。

### 13.4 方案 D：draft-centric interleaving

变化：

- preliminary draft 提前出现。
- 搜索、写作、outline 和 revision 多轮交错。

爆炸半径：极高。

潜在收益：

- 让写作本身驱动研究。

主要风险：

- 破坏当前阶段边界。
- 大幅增加重写和成本。
- 难以保持 issue-level provenance。
- WARP 可能依赖训练，TTD-DR 的 rewrite philosophy 与保守修订冲突。

证据强度：中，但不适合直接迁移。

### 13.5 方案 E：完整 Ledger 或双图中心 harness

变化：

- 所有 Agent 读写中心 Query、Progress、Evidence、Argument、Issue 和 Change state。

爆炸半径：极高。

潜在收益：

- 状态显式、理论上可审计。

主要风险：

- 与现有对象重复。
- stale state、双写和冲突解决成为新核心问题。
- 每个 Agent 上下文增加更多结构。
- handoff imitation 问题可能扩大。
- 需要重写 resume、serialization、events、tool contracts 和测试。

证据强度：低。Magentic-One 证明通用开放任务 Ledger 有用，不证明这种全套状态适合文献综述。DualGraph 提出知识和结构分离，也未证明完整中心状态有净收益。

## 14. 综合风险矩阵

| 方案 | 预期质量上限 | 本地证据 | 状态重复风险 | 上下文风险 | 成本风险 | 迁移半径 | 与历史不变量兼容 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A 保持拓扑，修债务 | 中至高 | 高 | 低 | 低至中 | 低至中 | 低至中 | 高 |
| B 非绑定动态 outline | 高 | 中 | 中 | 中 | 中 | 中至高 | 中至高 |
| C dynamic planner + memory | 高 | 中 | 高 | 可能降低 Writer context，但增加 planner state | 中至高 | 高 | 中 |
| D draft-centric interleaving | 很高但方差大 | 低至中 | 中 | 高 | 高 | 极高 | 低 |
| E 全 Ledger 或双图中心 | 理论上高 | 低 | 很高 | 高 | 高 | 极高 | 低至中 |

当前没有证据支持 E 作为目标架构。B 和 C 值得研究，但必须明确它们是架构替代方案，不是小修。A 是唯一已经被本地失败直接指向、同时不要求推翻现有拓扑的方向。

这不是最终选型。它只是当前证据权重。

## 15. 对上一版新框架的逐项修正

### 15.1 Inquiry Ledger

原提议：记录问题、子问题、争论和未知项如何演化。

审查后判断：

- 任务和来源验证部分已由 `ResearchTask`、Todo、Evaluator 与 unresolved claim ledger 覆盖。
- “争论与未知项演化”仍有部分空白，但更可能是 `EvaluationResult` 的扩展投影，而不是全新 Ledger。
- 在没有 trace 证明 Coordinator 频繁丢失新争论前，不应新建中心对象。

状态：降级为待验证的数据投影，不是候选中心架构。

### 15.2 Progress Ledger

原提议：记录进度和下一步。

审查后判断：

- 现有 TodoState、round control、events 和 tracer 已覆盖执行进度。
- Magentic-One 的 Progress Ledger 针对开放派工和停滞恢复，CiteMine 当前角色调度更固定。

状态：暂不成立，除非真实 trace 发现现有进度状态无法表达的失败。

### 15.3 Evidence and Concept Matrix

原提议：保存概念、研究层级、证据角色和分歧。

审查后判断：

- evidence registry 已保存原始可引用对象。
- Evaluator 已保存 conflicts 和 verified claims。
- 稳定的 concept-level comparison 仍是空白。
- concept matrix 可作为 Reviewer、用户 UI 或 Evaluator 的只读投影，不能成为 Writer 的 binding evidence allocation。

状态：保留为独立研究变量。

### 15.4 Living Argument Map

原提议：保存叙事角度、章节功能、关键判断和依赖。

审查后判断：

- light outline、previous sections 和 handoff 已覆盖一部分。
- 显式 claim dependency 可能有价值，但会改变 section identity、resume 和 Revision。
- 外部动态 outline 研究提供候选机制，但本地适配未证实。

状态：从“推荐目标架构”降为“需要 shadow ablation 的重大替代方案”。

### 15.5 Review Issue Ledger

原提议：结构化 Reviewer 问题。

审查后判断：

- 真实空白存在。
- 更准确名称是 typed review issue contract。
- 它位于 Reviewer 与 Revision 接口，不必成为跨全管线 Ledger。
- 自由文本 rationale 仍应保留，结构字段只负责身份、位置、严重性、依据和授权。

状态：保留，但缩小到接口级 schema 候选。

### 15.6 Revision Change Manifest

原提议：记录每项 issue 实际改了什么。

审查后判断：

- 对审计、closure 和 preserve-or-revert 有明确独占能力。
- 可从 pre/post section diff、issue ID 和 Revision response 生成。
- 不需要控制写作，只需记录结果。

状态：保留为旁路审计产物候选。

### 15.7 Verification Report

原提议：检查 issue closure、新事实和旁损。

审查后判断：

- 当前 hard checks 不覆盖语义 closure。
- 外部 revision 研究和出版流程都支持修订后验证。
- 不应默认再跑完整 Reviewer，也不应允许 verifier 自动扩大修改范围。

状态：保留为 issue-scoped verifier 候选。

### 15.8 Harness Change Record

原提议：记录 Prompt 和工具变更假设、影响面和跨题型结果。

审查后判断：

- 与运行时 Agent harness 无关，属于开发治理。
- 可以先用 ADR 风格 Markdown 和评估表，不需数据库或新服务。
- 它直接防止单题 E2E 修补进入全局 Prompt。

状态：保留为低风险开发流程候选。

## 16. 进入任何架构决策前的实验设计

### 16.1 先建立可复用基线

至少选择以下本地运行作为固定材料：

- 药学或临床综合题。
- 认知神经科学机制题。
- 性别研究跨学科题。
- 一个方法或 benchmark 比较题。
- 一个证据稀疏、无法形成强结论的题。

每个样本保存：

- 原问题和用户范围。
- frozen evidence registry。
- Researcher 与 Evaluator 输出。
- outline。
- 每节 tool trace 和 handoff。
- 初稿、Reviewer、Revision、终稿。
- token、成本、延迟和失败恢复信息。

### 16.2 先做离线 replay

在不重新检索网络和不运行完整付费 E2E 的情况下，先测：

- Reviewer issue localization。
- free text 到 typed issue 的信息保真。
- Revision scope authorization。
- style scanner 的 precision。
- post-revision issue closure。
- pre/post preservation。
- tool result 压缩与按需读取能减少多少上下文。

离线 replay 不能证明最终生成质量，但能淘汰 transport、schema 和 context 方案中的明显失败。

### 16.3 因子化实验，而不是一次换整套框架

建议的实验单元：

| 实验 | 只改变什么 | 主要回答 |
| --- | --- | --- |
| E0 | 当前基线 | 建立波动与成本 |
| E1 | search summary 后按需 read full | context bloat 是否能在不损伤引用与综合下下降 |
| E2 | Reviewer typed issue projection | section 漂移是否减少 |
| E3 | issue-scoped verifier | closure 和旁损是否可测 |
| E4 | dynamic outline 只做 shadow，不控制 Writer | 它是否能发现现有 outline 的真实缺陷 |
| E5 | routing-only evidence links | targeted retrieval 是否有益且不恢复预分配 |
| E6 | 非绑定 outline amendment | 写作中新认识能否改善未来章节 |

只有 E4 至 E6 在离线与 shadow 阶段显示稳定收益，才讨论 WebWeaver 或 IterSurvey 风格的拓扑变化。

### 16.4 评价指标

**研究与语料**

- 关键概念和争议 recall。
- material claim 是否有适配 evidence。
- 冲突双方与解释边界。
- 未决问题是否诚实保留。

**大纲与叙事**

- section job overlap。
- Researcher taxonomy copy rate。
- 每节是否推进主问题。
- terminal synthesis 是否产生新综合而非重复。

**Writer**

- 每节 input tokens。
- 实际使用证据占返回证据比例。
- 跨节重复。
- handoff 泄漏。
- citation faithfulness 与 citation completeness。

**Reviewer**

- 人工注入 issue 的 precision、recall 和定位准确率。
- must-fix 与建议项区分。
- 对正确文本的误报。
- 文风问题的字符或句段级定位。

**Revision**

- issue closure rate。
- 未授权 section 变化率。
- unchanged text preservation。
- 新事实引入率。
- 新 citation error。
- style rescan pass rate。
- 关键 claim 的跨节一致性。

**系统**

- 成本。
- 延迟。
- resume 成功率。
- state serialization 复杂度。
- 失败时可解释性。

### 16.5 不使用单一阈值偷偷决定架构

在看到样本分布前，不先写一个总分阈值。应预先定义：

- 哪些指标是不可回归的，例如 citation mapping、fatal structure、未授权修改。
- 哪些是需要人工 pairwise judgment 的，例如论证深度和组织。
- 哪些是约束指标，例如成本、token 和延迟。
- 哪些只做诊断，不做 gate，例如 source diversity 或 section length。

## 17. 若未来验证重大替代方案，怎样安全迁移

架构替换不能直接覆盖当前路径。可借鉴渐进迁移中的 parallel run、dark launch 和 transitional architecture。[Patterns of Legacy Displacement](https://martinfowler.com/articles/patterns-legacy-displacement/)

### 17.1 Observation-only

新组件只读取现有 artifact，输出 shadow result，不影响终稿。例如 dynamic outline planner 读取 frozen research output，给出候选 outline amendments，但 Writer 仍用原 outline。

### 17.2 Parallel comparison

对同一 frozen evidence snapshot 同时跑旧与新 Writer 路径。结果只进入评估，不交给用户默认使用。

### 17.3 Branch by abstraction

只有新路径跨 held-out 题型胜出后，才在稳定接口后支持两种 planner 或 context provider。旧路径保持可选，直到 parity、resume、cost 和 failure recovery 均验证。

### 17.4 最后才删除旧路径

不能出现半迁移：

- 新 outline 与旧 outline 同时写库。
- 新 evidence map 与 registry 双向同步。
- Reviewer 同时输出自由文本和结构化问题，但二者不一致。
- Revision 一部分按 issue ID，一部分再猜自由文本。

每个阶段必须明确唯一真相源和回退条件。

## 18. 当前证据支持的结论

以下是当前可较有把握支持的结论：

1. 上一版把多种 Ledger 和 Map 组合成完整 harness，证据不足，且确实可能颠覆现有架构。
2. 当前系统已经有任务、进度、证据、冲突、outline、handoff、事件和版本等共享产物。不能把它描述成“缺少外部状态”。
3. Magentic-One 的 Task/Progress Ledger 对通用开放式操作任务有效，但在 CiteMine 中大部分能力已有承载对象，直接移植会重复状态。
4. WebWeaver、IterSurvey 和 WARP 说明 dynamic outline、targeted retrieval 和 writing-driven research 是真实前沿方向，但它们是重大架构替代方案。
5. dynamic outline 中的 citation link 必须区分 routing hint 与 binding evidence allocation。后者与本地已经证伪的 evidence preallocation 高度相似。
6. 当前最有直接本地证据的工程问题是 Writer context bloat。按需读取和高信号 tool result 可以在不改变拓扑的情况下研究。
7. Reviewer 到 Revision 的问题身份、位置、授权和 closure 是明确空白。它更适合被建模为接口级 typed contract，而不是全局 Issue Ledger harness。
8. 文风关键规则应保留。修正方向是精确诊断、局部授权和修订后 rescan。
9. Revision change relation 与 issue-scoped verification 有明确审计价值，但可作为旁路产物，不必控制全管线。
10. 任何拓扑重构都应先做 frozen evidence replay、shadow output 和 parallel comparison，不直接用一次昂贵 E2E 做发现、实施和验收。

## 19. 当前不能下的结论

以下判断仍没有足够证据：

- 当前 light outline 是否必须改为动态 outline。
- concept matrix 是否能提高综合，而不是增加摘要损失。
- Writer 是否应在写作中触发新的 Researcher round。
- issue-scoped verifier 是否需要独立模型。
- dynamic planner 是否值得其成本。
- graph 是否比现有 registry 加 handoff 更适合表示证据关系。
- Reviewer schema 化是否一定提高最终文本，而不只是提高可审计性。
- 当前 Reviewer 的文风和语义维度是否应拆成两个角色。
- DeepSeek V4 是否能稳定执行 WebWeaver 或 WARP 风格的长程控制。

这些问题必须通过分离变量的实验回答。

## 20. 下一轮讨论建议

建议按以下顺序讨论，不直接进入字段设计：

1. 是否同意把“完整 Ledger 或双图中心 harness”从默认候选降级为远期研究。
2. 是否同意把当前并行 Researcher、顺序 Writer、一次全局 Reviewer 和局部 Revision 设为待挑战的基线不变量。
3. 是否先把 Writer context delivery 作为独立问题研究，不与 dynamic outline 捆绑。
4. 是否把 typed review issue、change relation 和 verifier 定义为 Reviewer 到 Revision 接口增强，而不是新中心架构。
5. 是否批准设计 shadow experiments，用旧 trace 比较 static light outline 与非绑定 dynamic outline。
6. 哪些人工评价维度最能代表“更好的综述”，并作为架构变更的不可回归标准。

在这些问题达成一致前，不进入实施阶段。

## 21. 参考资料

### 21.1 本地历史与实现

- [Phase 8 Deep Research 设计](../plans/2026-03-16-phase-8-deep-research.md)
- [DR 报告生成调研](./2026-03-26-dr-report-generation-research.md)
- [04-27 DR 评估报告](../plans/2026-04-27-dr-evaluation-report.md)
- [04-28 Writer 管线重构](../plans/2026-04-28-writer-pipeline-redesign.md)
- [Writer context bloat 分析](../plans/2026-05-07-writer-context-bloat-analysis.md)
- [DR 开发总结与路线图](./2026-05-14-dr-development-summary-and-roadmap.md)
- [认知神经科学 E2E 评估](../plans/2026-06-22-dr-evaluation-self-cognition.md)
- [性别研究 E2E 评估](../plans/2026-06-23-dr-evaluation-mimo-gender.md)
- [报告信息架构与 provenance](../plans/2026-07-23-dr-report-information-architecture-and-provenance.md)
- [DR 综述质量系统全景审计](./2026-07-24-dr-literature-review-quality-system-audit.md)
- [Reviewer、validation 与 revision 架构笔记](./2026-07-24-llm-review-validation-revision-architecture.md)

### 21.2 综述写作与人类工作流

- [Nature Reviews Materials 作者指南](https://www.nature.com/natrevmats/for-authors/preparing-your-submission)
- [Flower and Hayes, A Cognitive Process Theory of Writing](https://publicationsncte.org/content/journals/10.58680/ccc198115885)
- [LitWeaver](https://hcil.snu.ac.kr/cms/uploads/Supporting_Novice_Researchers_to_Write_Literature_Review_using_Language_Models_7557642ffc.pdf)
- [ReviewFlow](https://arxiv.org/abs/2402.03530)
- [How Data Scientists Review the Scholarly Literature](https://arxiv.org/abs/2301.03774)
- [Pautasso, Ten Simple Rules for Writing a Literature Review](https://journals.plos.org/ploscompbiol/article?id=10.1371/journal.pcbi.1003149)
- [Webster and Watson, concept-centric literature review](https://cs.ecu.edu/gudivada/research/papers/analyzing-the-past-to-prepare-for-the-future-writing-a-literature-review.pdf)

### 21.3 Agent 与长文综合

- [Magentic-One](https://arxiv.org/abs/2411.04468)
- [Anthropic multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- [Anthropic context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- [STORM](https://aclanthology.org/2024.naacl-long.347/)
- [PaperQA2](https://storage.googleapis.com/fh-public/paperqa/Language_Agents_Science.pdf)
- [AutoSurvey](https://arxiv.org/abs/2406.10252)
- [LiRA](https://ojs.aaai.org/index.php/AAAI/article/view/41489)
- [WebWeaver](https://arxiv.org/abs/2509.13312)
- [IterSurvey](https://arxiv.org/abs/2510.21900)
- [AgentCPM-Report 与 WARP](https://arxiv.org/abs/2602.06540)
- [TTD-DR](https://arxiv.org/abs/2507.16075)
- [DualGraph](https://arxiv.org/abs/2602.13830)

### 21.4 Reviewer、Revision 与评估

- [PLOS 修订要求](https://journals.plos.org/complexsystems/s/revising-your-manuscript)
- [GenAudit](https://arxiv.org/abs/2402.12566)
- [InkSync](https://arxiv.org/abs/2309.15337)
- [EditPropBench](https://arxiv.org/abs/2605.02083)
- [Self-Refine](https://papers.nips.cc/paper/2023/hash/91edff07232fb1b55a505a9e9f6c0ff3-Abstract-Conference.html)
- [Large Language Models Cannot Self-Correct Reasoning Yet](https://proceedings.iclr.cc/paper_files/paper/2024/hash/8b4add8b0aa8749d80a34ca5d941c355-Abstract-Conference.html)
- [Deep Research Bench II](https://arxiv.org/abs/2601.08536)
- [A Critical Evaluation of Evaluations for Long-form Question Answering](https://aclanthology.org/2023.acl-long.181/)
- [LongJudgeBench](https://arxiv.org/abs/2606.01629)

### 21.5 Provenance 与渐进迁移

- [W3C PROV Primer](https://www.w3.org/TR/prov-primer/)
- [Documenting Architecture Decisions](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions)
- [Parallel Change](https://martinfowler.com/bliki/ParallelChange.html)
- [Branch by Abstraction](https://martinfowler.com/bliki/BranchByAbstraction.html)
- [Patterns of Legacy Displacement](https://martinfowler.com/articles/patterns-legacy-displacement/)
