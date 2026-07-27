# CiteMine DR 综述质量调研综合讨论稿

> 初稿日期：2026-07-25
>
> 最近讨论：2026-07-27
>
> 状态：统一讨论入口，首轮设计讨论完成，实施尚未批准
>
> 适用范围：Research、Outline、Writer、Reviewer、Revision、Agent Harness、质量检查与评估
>
> 本文不批准实施，不改变 Prompt、代码、模型配置或运行参数

## 0. 怎样使用这份文档

这是当前 DR 综述质量研究的唯一讨论入口。此前五份报告继续保留，作为详细证据和研究过程附件：

1. [Reviewer、校验与 Revision 架构调研](./2026-07-24-llm-review-validation-revision-architecture.md)
2. [DR 综述质量系统全景审计](./2026-07-24-dr-literature-review-quality-system-audit.md)
3. [综述工作流、Agent Harness 与修订审计扩展调研](./2026-07-24-dr-review-workflow-harness-and-audit-survey.md)
4. [DR 综述生成架构证据审查与替代方案报告](./2026-07-24-dr-architecture-evidence-and-alternatives-review.md)
5. [调研汇总、覆盖审计与补充研究](./2026-07-25-dr-quality-research-coverage-and-gap-analysis.md)

后续讨论优先引用本文的章节和决策编号。需要查看完整外部来源、实现审计细节或候选架构爆炸半径时，再进入附件。

本文使用六种状态：

| 状态 | 含义 |
|---|---|
| 已确认 | 来自用户明确决策、历史失败和多次本地验证，除非出现更强反证，否则保持 |
| 证据支持 | 外部研究与本地观察方向一致，但仍需受控验证 |
| 候选假设 | 可能有效，当前证据不足以进入生产设计 |
| 当前否决 | 与目标、已有能力或本地证据冲突，暂不考虑 |
| 暂缓 | 方向可能有价值，但当前真实失败、收益或单人开发投入不足以支持实施 |
| 待讨论 | 需要用户判断或实验才能收敛 |

## 1. 问题定义

### 1.1 总目标

CiteMine 的目标不是让某一种临床题通过 Reviewer，也不是让一个自动分数更高。目标是稳定写出更好的叙事综述，帮助用户理解一个领域的：

- 主要问题
- 证据格局
- 争议和矛盾
- 机制与因果边界
- 适用条件
- 仍然未知的部分

为此，需要同时改进：

- 研究问题分解
- 文献与领域证据检索
- 语料充分性判断
- Outline
- Writer Prompt
- Writer 证据工具和 active context
- 确定性质量检查
- 语义 Reviewer
- Revision
- Revision 后验证
- Agent Harness 和开发变更审计
- 跨题型评价

### 1.2 成功标准

一个改动只有同时满足以下条件，才可能被视为通用质量改进：

1. 它解决真实、重复出现的失败。
2. 它不依赖某个药物、风险、数据库或单一问题类型。
3. 它在多个领域和问题形态上改善完整报告。
4. 它没有以增加事实错误、遗漏反例或无关重写换取表面流畅。
5. 它的成本、延迟和恢复复杂度在产品约束内。
6. 它没有复制现有能力，或制造新的双写状态。
7. 它可以被观察、评价和在必要时撤销。

### 1.3 当前现实约束

| 约束 | 当前边界 |
|---|---|
| 模型 | 生成与推理使用 DeepSeek 官方 V4 |
| 检索模型 | SiliconFlow embedding 与 reranker |
| 成本 | 完整 DR 约 ¥3 至 ¥8 较合理 |
| 延迟 | 50 至 100 分钟可接受，新增阶段必须证明收益 |
| 部署 | 本地开源、BYOK、Node.js |
| Provenance | 事实声明应追溯到 typed evidence 或原始段落 |
| 泛化 | 至少跨药学、认知神经科学、社会科学和技术问题 |
| 可恢复 | 长运行状态不能只存在于模型上下文 |
| 保守修改 | Revision 不能以质量名义广泛重写正确文本 |
| 用户控制 | 不把领域分类和章节模板固化成不可见通则 |

## 2. 用户修正与研究方向演化

### 2.1 第一次修正：目标不是 Reviewer schema

用户明确指出：

> “我们的目的是写出更好的综述，因此需要改进 prompt，工具，质量检查，reviewer，revision，而且改动必须是泛用的，不能针对某一个、某一类问题特调。”

这次修正否决了把问题收窄为 Reviewer 到 Revision 的 transport bug。Reviewer 闭环是真问题，但只是五条研究主线中的一条。

### 2.2 第二次修正：文风规则不能因 Revision 误用而删除

用户明确指出：

> “Writer/Reviewer 的禁词、禁分号、禁破折号、括号限制属于文风偏好，却被当成 MAJOR 质量规则，导致无关重写。这是提高可读性的关键规则，应该保留。”

由此形成一个关键区分：

- 规则是否必须遵守
- 问题对报告质量的影响
- Revision 被授权修改的范围

一个分号可以是必须修复的问题，但通常只有字符级或句子级 edit scope。它不等于报告存在重大事实错误，也不授权整节重写。

### 2.3 第三次修正：不能用未经验证的新 Harness 颠覆已有框架

用户明确指出：

> “你提出的这个新框架会颠覆已有框架和讨论，我希望你继续调研，完成详实的报告我们再讨论，因为不是小修小补。”

这次修正把 Inquiry Ledger、Living Argument Map、Issue Ledger 和多个 verifier 组成的中心 Harness 降回研究假设。后续架构证据审查确认，当前系统已经存在大量等价状态。新概念是否存在价值，必须逐项判断，不能打包迁移。

### 2.4 本轮综合后的研究原则

当前共同原则是：

1. 先研究完整综述质量，不从最近一次失败反推全局规则。
2. 先梳理当前实现和历史代价，再比较替代方案。
3. 把方法学中的综合操作迁移进系统，不把方法学变成固定题型。
4. 把 Agent 系统中的候选机制拆开消融，不整套照搬。
5. 先讨论和验证，再实施。

## 3. 五条固定研究主线

后续设计和评价都围绕以下五条主线：

1. 如何把研究问题分解成能发现争论、机制和因果边界的检索任务。
2. 如何判断语料足以支持综合，而不是只看篇数、引用率或固定阈值。
3. 如何让 Outline 承担论证架构，而不是把 Researcher 分类原样搬成章节。
4. 如何让逐节 Writer 保持全文连贯，同时控制证据噪声、重复、上下文膨胀和幻觉。
5. 如何让确定性检查、语义 Reviewer 与 Revision 修复真实问题，同时不破坏正确原文。

这五条主线是上位研究框架。任何新 schema、工具、Prompt 或 Harness 都只是服务它们的候选手段。

## 4. 已确认的架构不变量

以下结论来自历史失败、用户明确决策和多领域 E2E。

### 4.1 Research 与 Writer

- Researcher 保持并行。
- Writer 保持顺序。
- 不恢复 evidence preallocation。
- Outline 不把 paper 或 evidence chunk 锁定给具体 section。
- Writer 可以按当前论证重新检索和选择证据。

### 4.2 Reviewer 与 Revision

- 完整草稿后运行一次独立全局 Reviewer。
- 不给每一节增加 Reviewer loop。
- Reviewer 负责诊断，不直接重写正文。
- Writer 或具有相同证据工具的 Revision 角色负责修改。
- Revision 必须局部、原子、保守，并能保留原 section。

### 4.3 代码与 Prompt

- 代码强制二值不变量。
- Prompt 和 Reviewer 处理开放语义质量。
- 不把 topic-specific semantic regex 变成全局 fatal gate。
- 不用 Prompt 代替格式完整性、引用身份和恢复安全。
- 不用代码阈值假装判断好的学术综合。

### 4.4 证据与来源

- 原始证据完整保留。
- Writer context 可以按需选择，但不能不可逆删除原始材料。
- typed evidence、frozen snapshot、canonical citation remap 和 source role 保留。
- 来源类型不是默认章节轴。
- ClinicalTrials.gov、FDA 或 FAERS 只有形成独立论证时才成为 section。

### 4.5 文风

- 禁词保留。
- 禁分号保留。
- 禁破折号保留。
- 括号限制保留。
- 冒号、句长、AI 高频表达和其他已确认可读性规则继续保留。
- 文风 issue 应精确定位并局部修复。
- 文风 issue 不自动授权事实重写或整节重写。

### 4.6 评价

- 不用单一 Reviewer 总分决定整篇报告的修改范围。
- 不用单次 E2E 证明泛化。
- 不在同一题上完成发现、调参和验收。
- 重大架构变化必须先做 frozen replay、shadow output 或 parallel comparison。

## 5. 当前系统快照

### 5.1 当前控制流

```text
Question
  -> Coordinator scout and decomposition
  -> parallel Researchers
  -> Evaluator
  -> optional gap-driven research round
  -> WriterHandoff
  -> light argument-driven outline
  -> sequential section Writers with tools
  -> draft Abstract
  -> deterministic hard checks
  -> one independent Reviewer with tools
  -> targeted section Revision with tools
  -> final hard checks
  -> final Abstract
  -> assembly and reference audit
```

这不是无状态线性链条。它已经包含规划、并行研究、缺口回流、证据冻结、顺序写作、独立审查、局部修订、恢复和引用审计。

### 5.2 已有状态与中间产物

| 现有对象 | 当前用途 | 与早期新框架的重叠 |
|---|---|---|
| `ResearchTask` | 子问题、来源偏好和研究任务 | Inquiry Ledger 的任务部分 |
| `TodoState` | Agent 内进度和结构化输出 | Progress Ledger 的主要部分 |
| `EvaluationResult` | 覆盖、缺口、冲突、verified 和 unverified claims | 认识状态 |
| unresolved claim ledger | blocking 来源缺口和验证目标 | 查询与来源 issue |
| `WriterHandoff` | 研究摘要、冲突、关键论文和来源证据 | Research map |
| light outline | 章节功能和论证方向 | Argument Map 的粗粒度部分 |
| `evidenceRegistry` | canonical cite-ready evidence | Evidence store |
| `DomainEvidenceStore` | run-scoped typed source snapshot | Source evidence map |
| previous sections | 已写正文 | Narrative state |
| handoff note | 相邻 section 的依赖和边界 | 局部进度与论证连续性 |
| DR events 与 tracer | 阶段、角色、工具和结果 | Execution history |
| Reviewer free text | 问题、依据和建议 | 未结构化 review issues |
| original and revised sections | 修订前后文本 | 未显式关联的 version history |

结论是，多数新 Ledger 并非空白能力，而是现有对象的另一种命名或投影。

### 5.3 当前较明确的接口缺口

目前有直接本地证据支持的缺口是：

1. Reviewer issue 没有稳定 ID、位置、严重性、must-fix 和 edit scope。
2. 原稿和修订稿之间没有保存“哪个 issue 导致哪个 change”的关系。
3. Revision 后没有语义 issue closure 与 collateral damage 检查。
4. Prompt、工具和 rubric 变更没有统一记录假设、影响面和跨题型结果。
5. Writer active context 的选择、重复和保真没有独立评价。
6. 研究问题变化和语料充分性理由没有稳定记录。

前三项是已证实的接口问题。后三项是有本地迹象、但仍需实验界定范围的问题。

## 6. 接入领域数据库后的变更审计

### 6.1 应保留的通用基础设施

以下改动解决了真实的数据模型、provenance 或恢复问题：

| 能力 | 解决的问题 | 综合判断 |
|---|---|---|
| run-scoped frozen snapshot | 不同 Agent 看到不同时间的 API 结果 | 已确认保留 |
| typed paper、trial、label 和 safety reference | 所有来源被压成 paper | 已确认保留 |
| `sourceUnit` 与 `studyUnit` | 同一研究被重复算作独立证据 | 已确认保留 |
| 短 `[E#]` 到 canonical ID | 长 ID 易抄错和冲突 | 已确认保留 |
| exact reference assembly | 正文引用存在但 References 不完整 | 已确认保留 |
| frozen FDA label setId | 同药名多 label 时选错 | 已确认保留 |
| FAERS canonical query unit | 不同 query scope 的 count 被误判为矛盾 | 已确认保留 |
| atomic section and revision markers | 截断或 transport residue 导致半节替换 | 已确认保留 |
| post-revision checkpoint | resume 混入旧 section | 已确认保留 |
| explicit named source coverage | 用户点名来源却被论文替代 | 已确认保留 |
| target-system matched evidence | 无条件人类证据优先伤害基础研究题 | 已确认保留 |
| non-exhaustive examples | 题型与来源枚举不可能完整 | 已确认保留 |
| optional Foundations and Implications | 固定临床模板污染其他题型 | 已确认保留 |
| source roles not section axes | 数据库清单变成正文结构 | 已确认保留 |

Internal S2 provider、DeepSeek V4 tool compatibility、resume、checkpoint 和领域证据卡与本轮质量架构解耦，不应因 Prompt 清查而撤销。

### 6.2 应保留但缩小作用域

| 当前能力 | 当前问题 | 证据支持的方向 |
|---|---|---|
| `EVIDENCE_SOURCE_POLICY` | 通用原则和全部来源协议混成超长 block | 短 core policy 加按需 source adapter |
| CT.gov 规则 | 对非临床题产生噪声 | 只在用户点名或 active evidence 中注入 |
| FDA label policy | 来源边界正确，但非所有角色需要 | FDA adapter |
| FAERS policy | query scope 与分母规则正确 | FAERS adapter 和工具结果提醒 |
| complete tuple owner | 减少跨节重复 | 保留论证 owner，不固定为临床 endpoint schema |
| unique terminal synthesis | 避免双重总结 | 保留单一 terminal close，标题随题型变化 |
| 4 至 12 节 | 提供运行安全边界 | 不把数字当作质量真理 |
| source limitation 检测 | 能发现模板化表达 | 局部诊断，不做报告级 fatal |
| bracketed pseudo-citation | 可机械定位 | 局部 must-fix |
| zero-citation paragraph rate | 可发现大面积无引用事实 | 诊断，不用固定比例判断语义质量 |
| max four revised sections | 防止全稿重写 | 作为 edit budget，超出时分批或缩小粒度 |

### 6.3 应从全局硬门禁移出的候选

以下判断来自特定临床题，应保留知识，但不保留全局表达方式：

- `findStaleRegulatoryStatusClaims`
- `findProductLabelClassScopeClaims`
- 包含 suicidality、self-harm、depression 的专题正则
- 依靠 `all` 或 `every` 判断 class-wide overclaim 的表面匹配
- D1 至 D5 任一低分直接强制 Revision
- source limitation 两轮未修就阻断整份报告

这些候选尚未在本轮执行手工修改。后续若批准，应逐项手工编辑，不使用 Git 回滚。

## 7. 当前 Prompt 的主要内部冲突

### 7.1 括号

一组指令要求首次术语用括号解释，另一组指令只允许括号用于缩写和数值。Reviewer 又按后一组评分。

统一方向已有充分理由：

- 括号用于首次缩写定义。
- 括号用于数值、单位和统计量。
- 术语解释写入主句。
- 不使用 parenthetical aside 承担额外论证。

### 7.2 Evidence 后的分析动作

一组指令要求每个 evidence block 都立即有 so what，另一组允许证据在后段或后节统一解释。

更合理的语义是：

> 每个重要 evidence cluster 最终必须进入比较、解释、边界或结论，但不要求每一段机械闭环。

### 7.3 冲突必须提出多个解释

当前规则要求冲突总要给出两个或三个解释，并禁止只写 unresolved。这会在证据不能区分解释时鼓励幻觉式裁决。

应保留：

- 不能只罗列冲突。
- 应比较方法、情境和适用范围。
- 有证据时提出候选解释。

应允许：

- 来源直接检验的解释。
- 间接支持的解释。
- 作者提出但未验证的 hypothesis。
- 当前证据无法区分的 Unknown。

### 7.4 Section independence 与跨节去重

当前系统同时要求每节独立、重述 premise，又禁止重复 finding 和 callback。由此形成补丁螺旋。

更合理的原则是：

- 报告整体必须连续。
- 每节应有明确 thesis。
- Section 不需要成为独立文章。
- 允许自然、简短的 callback。
- 只有产生新 inference 时才重述必要字段。

### 7.5 Introduction 不得预告答案

“不要剧透”不能被解释为隐藏 scope 和 central thesis。

更合理的原则是：

- Introduction 不重播所有 endpoint 和结论。
- Introduction 明确问题、角度、范围和核心 tension。
- 有强证据时可以给 calibrated thesis。

### 7.6 Prompt 拥挤

当前 Writer 同时承担：

- 通用综述方法
- 文风
- 来源协议
- 引用映射
- section ownership
- 矛盾裁决
- 输出格式
- 领域数据库限制

共享来源策略又在多个角色中重复。问题不是 Prompt 长度本身，而是所有规则都被写成最高优先级，导致真实优先级消失。

## 8. 主线一：研究问题分解与演化

### 8.1 外部证据的共同方向

复杂综述的初始问题通常是方向，不是不可修改的完整查询树。Critical Interpretive Synthesis 把问题视为 compass，而不是 anchor。机制证据方法建议把检索集中在真正有争议、又会改变结论的关键假设上。

可迁移的通用操作是：

```text
主问题
  -> 候选解释或因果链
  -> 有争议的关键假设
  -> 能区分解释的证据问题
```

这不是固定题型 schema。

### 8.2 不应采用统一问题框架

效果、机制、发展史、争议和政策问题需要不同维度。现有研究没有找到一个同时覆盖情境、利益相关者、时间、定性与因果问题的通用框架。

因此：

- PICO 不是通用入口。
- CMO 不是通用入口。
- 因果图不是每题必需。
- 题型例子必须保持非穷举。

### 8.3 争议发现

显式否定词、citation polarity 和 disagreement cue 可以帮助发现候选争议，但会漏掉隐性分歧，也会误判领域正常措辞。

争议最终需要比较：

- 研究设计
- 样本
- 测量
- 结局
- 情境
- 时间
- 目标系统
- 推理范围

### 8.4 综合状态

| 判断 | 状态 |
|---|---|
| 问题会随证据演化 | 证据支持 |
| 问题变化需要理由 | 证据支持 |
| 未解决替代解释应可见 | 证据支持 |
| 需要新的中心 Inquiry Ledger | 当前否决 |
| 可扩展 `EvaluationResult` 或形成只读投影 | 候选假设 |
| 动态改题优于当前任务分解 | 待实验 |

## 9. 主线二：语料充分性

### 9.1 三个充分性维度

“语料足够”应拆成三个性质不同的诊断维度：

| 层次 | 问题 | 可用信号 |
|---|---|---|
| 检索充分 | 还遗漏多少相关文献 | recall、confidence、unseen mass、来源重叠 |
| 覆盖充分 | 主要主题、情境、设计、争议和边界是否覆盖 | 维度覆盖、反例、来源角色和 target system |
| 综合充分 | 新证据是否还会实质改变关系、边界或结论 | 结论稳定、理论挑战和高影响未知项 |

### 9.2 检索充分

统计 stopping 可以在有限候选集合中估计 recall 和置信度。固定篇数、固定连续排除次数和单一相关率都不可靠。

### 9.3 覆盖充分

覆盖不是“主要词都出现过”。它还包括：

- 关键人群和情境
- 主要研究设计
- 支持与反对证据
- 目标系统
- 关键时期
- 独立来源
- 少数但高影响的反例

### 9.4 综合充分

主题出现类似 code saturation。理解主题关系和边界更接近 meaning saturation。形成能经受反例的解释又更进一步。

综合充分目前没有可靠的通用自动规则。最值得观察的是：

- 新证据是否只增加例子。
- 新证据是否改变概念关系。
- 新证据是否改变适用边界。
- 新证据是否推翻主要判断。
- 新证据是否暴露新的高影响未知项。

### 9.5 当前结论

| 判断 | 状态 |
|---|---|
| 使用三个充分性维度作为共同语言 | 已确认 |
| 固定篇数代表充分 | 当前否决 |
| saturation 作为单一停止分数 | 当前否决 |
| 先把三个维度作为观察语言 | 已确认 |
| 立即实现 stopping gate | 当前否决 |

## 10. 主线三：综合操作与 Outline

### 10.1 跨方法重复出现的综合操作

高质量综述反复使用以下操作：

1. 比较不同研究的概念和测量。
2. 翻译或对齐相近概念。
3. 识别相互支持的模式。
4. 保留并解释相反证据。
5. 按与研究问题相关的理由分组。
6. 根据 claim 所需证据评价研究设计。
7. 用情境、机制和边界解释异质性。
8. 建立一条 line of argument。
9. 用反例挑战正在形成的论证。
10. 区分已知、合理解释和未知。

这些是 Writer 和 Outline 的认知目标，不是每节必须全部执行的 checklist。

### 10.2 因果综合

需要区分：

- 效应估计是否精确
- 研究偏倚是否可接受
- 关联是否可以解释为因果
- 因果假设是否适用于目标情境

不存在跨题型通用 evidence hierarchy。证据权重必须与 claim 匹配。

### 10.3 真实作者工作流

对 11 位已发表综述作者的访谈发现：

- 有些作者长期积累论文，写作时再补搜。
- 新兴领域术语不稳定，标题和摘要不足以完成筛选。
- 版本重复和伪重复需要领域判断。
- 组织数百篇论文是最耗时、认知负担最高的阶段之一。
- 新论文可能同时影响正文、分类、表格、图和解释。
- 结构更新比数值更新更难。

这支持可修改的组织结构和 revision impact cone，但不支持冻结 taxonomy。

### 10.4 Outline 的职责

大纲应说明每一节承担什么论证工作：

- 引入关键问题
- 建立必要背景
- 比较解释
- 裁决冲突
- 说明边界
- 连接机制与结果
- 形成终局综合

大纲不应：

- 按数据库分节
- 按 Researcher 原始任务机械分节
- 按论文列表分节
- 预先绑定 evidence
- 强制所有题目出现 Foundation、Applications 和 Discussion

### 10.5 当前结论

| 判断 | 状态 |
|---|---|
| Outline 是论证假设，不是资料目录 | 已确认 |
| Outline 应保持轻量 | 已确认 |
| 未写部分可随证据调整 | 候选假设 |
| 已写 section 自动反复重构 | 当前否决 |
| 完整 Living Argument Map 作为中心状态 | 当前否决 |
| dynamic outline 是否提高质量 | 待 shadow ablation |

## 11. 主线四：Writer、active context 与工具

### 11.1 本地直接证据

历史 trace 显示：

- 单个 Writer step 最大约 265K token。
- Writer 总输入约 9.3M token。
- Writer 一度占整次 DR 输入约 58%。
- 重复 `search_library` 结果和巨型 chunk 放大 context。
- 全部前文累积进入 Prompt。
- compaction 会先截断 tool text，再丢弃 raw evidence。

Writer context bloat 已经是事实，不是外部论文推测。

### 11.2 外部证据

长窗口研究表明：

- 中部证据更容易被忽略。
- 多 needle、多跳和聚合任务随长度退化。
- 短 context 配合检索可以接近长 context。
- topK 与质量不是单调关系。
- 压缩可以节省 token，但可能丢失反例、限制和 study identity。

### 11.3 Active context 的目标

更好的 active context 应满足：

- 选择性
- 可追溯
- 可按需展开
- 保留原始证据
- 反例可见
- study identity 完整
- 不把同一 chunk 反复注入
- 不让工具层替 Writer 做最终相关性判断

### 11.4 候选工具原语

值得离线比较的工具能力包括：

- 按 claim 或比较维度检索
- 展开一个 study 的方法、结果和限制
- 查询相反证据
- 比较不同人群、情境和时间
- 查看原始段落和 source identity
- 查看本节已用 papers 和 claims
- 查看其他章节承担的论证工作
- 在写作前 rerank 和去近重复
- 按需读取完整前文

### 11.5 当前结论

| 判断 | 状态 |
|---|---|
| 无选择累积 context 存在问题 | 已确认 |
| 原始证据必须继续保留 | 已确认 |
| selective and inspectable context 值得验证 | 证据支持 |
| 直接降低所有 topK | 当前否决 |
| 直接安装压缩库 | 当前否决 |
| 完整 study-aware context manager | 暂缓 |
| 紧凑检索索引加按需原文 | 方向已确认 |
| 已写 sections 继续提供全文 | 已确认 |

## 12. 主线五：质量检查、Reviewer 与 Revision

### 12.1 当前失败链

当前 Reviewer 可以输出 section、paragraph、severity、problem 和 suggestion，但代码主要解析 D1 至 D5 总分和 CRITICAL count。

结果是：

```text
Reviewer 生成丰富自由文本
  -> 代码只读取总分
  -> 总分决定是否 Revision
  -> Revision 重新解释自由文本
  -> issue 位置和 section 集合漂移
  -> hard checks 只检查格式与引用身份
  -> 无法确认 issue 是否关闭
```

最新 E2E 已出现 Reviewer 和 Revision 对 section 集合描述不一致。

### 12.2 三轴模型

当前 `MAJOR/MINOR` 单轴混合了三个概念：

| 轴 | 问题 |
|---|---|
| obligation | 是否必须修复 |
| impact severity | 不修会造成多大质量损害 |
| edit scope | 允许修改多大范围 |

例子：

```text
semicolon
  obligation = must fix
  impact severity = minor
  edit scope = character or sentence
```

这个三轴模型有直接本地需求，也符合编辑和诊断系统实践。

### 12.3 Deterministic diagnostics

代码层应继续强制：

- citation ID 存在
- section 完整
- exact heading
- terminal marker
- typed reference 可 assembly
- 用户明确点名来源时存在 cite-ready evidence

局部文风 diagnostics 可以检查：

- semicolon
- em dash
- banned words
- parentheses scope
- colon scope
- contraction
- known editorial artifact

文风诊断需要精确 range，并区分正文、表格、References 和引用题名。

### 12.4 Semantic Reviewer

Reviewer 继续负责：

- coverage
- synthesis
- balance
- factual support
- citation support
- organization
- contradiction calibration
- source-role fit
- target-system fit
- 全文文风一致性

结构化字段只负责问题身份、位置、依据和授权。自然语言 rationale 必须保留。

### 12.5 Reviewer 的可靠性边界

同行评议的人际一致性普遍有限。LLM judge 还存在位置偏差、冗长偏差、自我偏好和 Prompt 格式敏感性。

因此：

- Reviewer issue 不是事实。
- 总分和 verdict 的价值低于具体 issue。
- 多 Reviewer 投票不天然正确。
- 同一模型换角色不等于独立判断。
- Revision 执行前应核对高风险 issue 的证据。

### 12.6 Typed review issue contract

有证据支持的最小接口语义包括：

```text
id
dimension
ruleId
severity
mustFix
confidence
location
claim
evidenceIds
editScope
problem
suggestedAction
```

它不是新的全局 Ledger。它只解决 Reviewer 到 Revision 的 transport 和 authorization。

### 12.7 Revision change relation

修订结果需要能够回答：

- 哪个 issue 导致修改
- 改了哪里
- 是否新增事实
- 使用了哪些 evidence
- 是否超出授权范围
- 是否拒绝修改
- 拒绝理由

这个关系可以是旁路审计产物，不需要控制 Writer。

Session 2 没有批准实施这套审计关系。三轴语义可以先直接提供给 Revision，只有真实修改错误反复出现后才需要评估是否持久化 change relation。

### 12.8 Post-revision verification

修订后需要区分：

- issue 是否关闭
- 引用是否仍然有效
- claim 是否仍由 evidence 支持
- 未授权 section 是否保持不变
- 文风诊断是否消失
- 是否新增重复、overclaim 或 source mismatch

没有证据支持默认重新运行完整 Reviewer。Issue-scoped verifier 保留为研究可能，但 Session 2 已决定整体暂缓。当前不新增 verifier、scope diff 或代码语义判断。

### 12.9 Preserve or revert

这里的 revert 是运行时选择 original section 或 revised section，不是 Git 回滚。

如果 Revision：

- 未关闭原 issue
- 引入更严重事实错误
- 损伤引用支持
- 改变未授权内容

则保留原 section 更合理。

这仍是未来 verifier 的候选决策，不是当前运行策略。现阶段不增加自动 preserve-or-revert 阶段。

### 12.10 当前结论

| 判断 | 状态 |
|---|---|
| 三轴模型 | 原则已确认 |
| 文风 diagnostics 精确定位 | 证据支持 |
| Reviewer issue 结构化 transport | 语义方向确认，实施不单独立项 |
| Change relation | 候选能力，当前暂缓 |
| Issue-scoped verifier | 当前暂缓 |
| 完整多层 cascade 一次性实施 | 当前否决 |
| 多模型 jury 作为生产默认 | 当前否决 |
| D score 直接授权 Revision | 当前否决 |
| Reviewer 自由文本全部删除 | 当前否决 |

## 13. Agent Harness 与替代架构

### 13.1 已调研的主要家族

1. 当前 staged workflow。
2. 当前拓扑加按需 context。
3. Dynamic outline 加 evidence memory。
4. Research 与 writing 交错。
5. 编辑部式 multi-agent。
6. 通用 Task 和 Progress Ledger。
7. Knowledge 与 outline 双图。
8. 人机协作综述工作台。

### 13.2 能力矩阵结论

| 候选 | 独占能力 | 当前判断 |
|---|---|---|
| 新 Task Ledger | 与现有 ResearchTask、Todo 和 gap loop 高度重叠 | 当前否决 |
| 新 Progress Ledger | 与 TodoState、events 和 tracer 高度重叠 | 当前否决 |
| Inquiry projection | 可能记录争议和未知项演化 | 候选假设 |
| Evidence and Concept Matrix | 稳定的 concept-level comparison | 候选实验变量 |
| Living Argument Map | 显式 claim dependency | 重大替代方案，待 shadow |
| Typed review issue | 稳定定位和授权 | 明确独占格 |
| Change manifest | issue 到 change 的因果关系 | 明确独占格 |
| Semantic verifier | closure 和 collateral damage | 明确独占格 |
| Harness change record | 防止单题修补进入全局规则 | 低风险开发治理候选 |
| Hierarchical evidence retrieval | 只加载当前需要的证据 | 明确独占格 |
| Dynamic outline | 研究中调整未写章节 | 独占格存在，需求待证 |
| Dual graph | 分离知识关系与叙事关系 | 独占格存在，需求真实性未证 |

### 13.3 为什么不采用完整 Ledger 中心 Harness

- 多数状态已经存在。
- 新中心对象会引入双写。
- 必须重新定义唯一真相源。
- 会影响 resume、section identity、events 和 Revision。
- 当前主要失败并不来自缺少全局图。
- 外部系统 benchmark 与 CiteMine 任务、成本和模型不同。

### 13.4 为什么不采用通用 Agent 框架

LangGraph、AutoGen 或类似框架不能自动定义：

- evidence identity
- source role
- citation remap
- Writer handoff
- quality issue
- section completion
- provenance
- SSE 和 trace 语义

它们只会改变编排表达方式，不解决领域状态缺口。

### 13.5 自动 Survey 系统的正确用途

SurveyForge、SurveyGen-I、IterSurvey、LiRA、WebWeaver 和 WARP 提供候选机制：

- sub-query memory
- reranking
- citation tracing
- plan update
- draft-centric retrieval
- dynamic outline
- refinement

正确用途是拆开做消融，不是整体迁移。

## 14. 证据质量与 Claim 匹配

### 14.1 不存在全局 evidence hierarchy

不同 claim 需要不同证据：

| Claim | 主要证据要求 |
|---|---|
| 疗效 | 比较设计、偏倚、效应和结局 |
| 安全 | 分母、报告偏差、时间和替代解释 |
| 机制 | 过程、干预、实体和组织关系 |
| 历史 | 时间、来源和概念演化 |
| 实施 | 情境、可行性和外部有效性 |
| 社会科学解释 | 质性材料、理论一致性和反例 |

### 14.2 三个不同判断

对任何 evidence 至少要区分：

- 方法质量
- 对当前问题的相关性
- 对当前综合的贡献

一篇整体证据等级较低的研究，可能为某个机制边界提供有价值的局部材料。一篇高等级研究也可能与当前 claim 无关。

### 14.3 系统边界

代码可以确定：

- source kind
- canonical identity
- freshness metadata
- query scope
- study duplication

Agent 应判断：

- 当前 claim 需要什么 evidence form
- evidence 是否真正回答该 claim
- 哪些限制改变解释
- secondary synthesis 与 primary study 各自承担什么角色

## 15. 评价与防过拟合

### 15.1 三类评价资产

| 集合 | 用途 | 调参规则 |
|---|---|---|
| Development | 发现失败和形成改动 | 允许 |
| Frozen validation | 比较候选方案 | 不允许根据单题修改 |
| Sentinel regression | 防止历史能力丢失 | 只做回归判断 |

### 15.2 第一批可复用本地材料

现有材料足以在未来形成离线集：

- CRISPR delivery
- mRNA and LNP
- self-cognition
- gender cognition
- tirzepatide and semaglutide
- multi-source clinical report
- Reviewer and Revision event traces
- citation remap fixtures
- Writer context traces

Session 2 根据单人开发约束修正了实施优先级。这些材料不再触发集中标注项目，只在真实修改需要验证时抽取最小案例，逐步形成 regression corpus。

### 15.3 错误注入

未来如果需要定向测试 Reviewer 和 Revision，可以在真实报告副本中注入：

- 不存在 citation ID
- 引用支持相反结论
- target-system overreach
- 单来源 class-wide claim
- stale temporal claim
- 重复 quantitative tuple
- 合理但 unresolved contradiction
- semicolon、em dash 和 parenthetical aside
- source inventory section
- 缺少 major perspective
- 正确文本，不应修改

当前不为错误注入单独建设数据集。

### 15.4 单因素实验

每次只改变一个主要变量：

- 问题变化记录
- 三个充分性维度
- Outline update
- active context
- review issue contract
- Revision verifier

保持：

- 同一 corpus snapshot
- 同一模型
- 同一 provider
- 同一搜索结果
- 同一语言和深度
- 同一评价协议

### 15.5 跨领域

至少覆盖：

- 药学或生物医学
- 认知神经科学
- 社会科学
- 非医学技术领域

同时覆盖：

- 效果
- 机制
- 争议
- 历史演化
- 实施或政策

这些是评价切片，不是生产题型分类器。

### 15.6 分层指标

#### Research

- major perspective recall
- primary-source recall
- 争议和反例覆盖
- source diversity by role
- irrelevant ingestion
- acquisition failure visibility

#### Outline

- section job overlap
- evidence-supported section ratio
- source-axis section count
- reader journey
- scope match

#### Draft

- claim coverage
- synthesis depth
- contradiction calibration
- citation precision and recall
- target-system fit
- redundancy
- style diagnostics

#### Writer context

- input token
- duplicate evidence ratio
- counterevidence retention
- study identity retention
- active context hit
- repeated search

#### Reviewer

- issue precision
- issue recall
- location accuracy
- severity calibration
- must-fix calibration
- false positive rewrite pressure

#### Revision

- issue closure
- collateral damage
- unchanged-section preservation
- citation regression
- factual support before and after
- style regression
- word-count inflation

#### End to end

- blind human pairwise preference
- factuality
- usefulness for a smart newcomer
- cost
- latency
- failure-to-deliver rate

### 15.7 Judge 设计

- 二值不变量由代码 grader。
- Citation support 由可定位 evidence grader。
- 综合和组织由盲化人工 pairwise。
- LLM judge 用于初筛，并用人工样本校准。
- 候选顺序需要交换。
- 每个判断保留理由和位置。
- 自动分数与专家理由冲突时，先检查 grader。

这是完整评价条件具备后的方法原则，不表示当前要建立人工 pairwise 或 LLM judge 管线。

### 15.8 不使用单一总分

至少保留三种视图：

1. Hard invariant pass or fail。
2. Per-dimension quality。
3. Issue-level trace。

总分只用于趋势展示。

## 16. 当前已经研究充分的部分

继续扩大相近文献调研的边际价值已经很低：

1. 当前控制流和历史决策。
2. 完整 Ledger 中心 Harness 与现有能力的重复。
3. 文风规则的必要性。
4. Reviewer 到 Revision 的 transport 失败。
5. Revision 缺少 closure 和 collateral damage 检查。
6. 单一 LLM judge 的偏差。
7. 单次 E2E 不能证明泛化。
8. Writer context bloat 确实存在。
9. Retrieval、reranking、citation verification 和 feedback 可能重要。
10. Evidence preallocation 与非绑定 routing 的区别。
11. 重大架构变化需要 shadow 和 parallel comparison。

这些问题下一步需要讨论或实验，不需要再堆积同类框架。

## 17. 仍然研究较浅的部分

### 17.1 综合充分性

没有通用、可靠、抗 Goodhart 的自动停止规则。

### 17.2 高级作者的跨领域工作流

直接访谈主要集中在计算机科学。仍缺医学、社科、跨学科作者和期刊编辑的同类实证。

### 17.3 完整叙事综述 benchmark

现有 benchmark 多测多论文 QA、相关工作或计算机科学 Survey，不能完整评价：

- 论证新颖性
- 争议裁决
- 边界条件
- 全文节奏
- 读者认知路径
- Revision 保真

### 17.4 Claim-matched evidence weighting

原则清楚，跨领域操作方式仍需真实 claim 样本。

### 17.5 Writer active context

还不知道 DeepSeek V4 上：

- 不同 passage 数量的质量曲线
- raw chunk、study summary 和 claim bundle 的相对表现
- rerank、去重复和位置重排各自贡献
- 反例与限制在压缩中的保留率

### 17.6 Reviewer accuracy

没有系统标注 Reviewer 的：

- precision
- recall
- severity calibration
- 不同 issue 的 Revision 成功率
- 文风 issue 对语义的副作用

### 17.7 Living review

更新触发原则已有外部依据，但产品需求、频率和成本尚未研究。

## 18. 讨论收敛后的轻量质量方向

这一节记录 2026-07-27 讨论后的方向，不是实施批准或实施计划。

```text
Stable cross-domain core
  +
Observable-state source adapters
  +
Existing staged workflow with fixed Outline
  +
Compact evidence discovery and on-demand full reading
  +
Semantic Reviewer issues with three independent axes
  +
Risk-based issue validation inside existing Revision
  +
Incremental regression cases gathered during normal development
```

明确不把默认 post-revision verifier、中心 Ledger、动态 Outline、预分类器或大型人工 benchmark 放进当前目标。

### 18.1 Stable cross-domain core

短、稳定、跨题型：

1. 回答用户问题，说明 scope 和 target system。
2. 结构围绕 claim、tension、causal question 或 decision problem。
3. 来源与 claim 所需 evidence form 匹配。
4. 数值、因果和外推保持原始边界。
5. 冲突时比较方法和适用范围，证据不足时允许 Unknown。
6. 每个主要论证有清晰 owner。
7. 报告只有一个 terminal close。
8. Factual claims 可追溯。
9. 语言平实、紧凑、可读。

Core 不包含数据库名称，不枚举所有题型。

### 18.2 Observable-state source adapters

每种来源保留自己的 capability、canonical identity、citation semantics、prohibited inference、freshness、tool instructions 和 Reviewer checks。规则不删除，只改变作用域。

完整 adapter 只根据以下可观察状态激活：

- 用户明确点名来源
- 当前 run 已冻结对应 evidence kind
- Evaluator 或 unresolved claim 已存在明确 source target

Coordinator 和 Researcher 始终获得简短工具能力说明，由 Agent 根据实际任务选择工具。不增加独立题型预分类器，不因问题出现“药物”或“安全性”等关键词就注入全部 FDA、FAERS 或 ClinicalTrials.gov 规则。Claim-level 动态注入暂不考虑。

### 18.3 Human-like Writer evidence access

完整 corpus、已写 sections、Outline、Evaluator handoff 和原始证据继续保留。第一优化目标只针对一次搜索返回几十个完整 chunks 的 context 膨胀。

候选交互是：

1. `search_library` 返回紧凑命中索引。
2. Writer 浏览标题、研究类型、命中片段和 source identity。
3. Writer 自主选择真正相关的结果。
4. `read_paper` 或 evidence detail 工具按需展开原始段落。

这不是不可逆摘要，也不让工具替 Agent 判断相关性。直接降低全部 topK、压缩前文和完整 study-aware context manager 均不进入第一步。

### 18.4 Reviewer and Revision

Reviewer issue 的三个概念独立：

- obligation，是否必须处理
- impact severity，不处理对报告影响多大
- maximum edit scope，Revision 最多被授权改动多大

三轴首先是给 LLM 的语义授权信息，不要求代码机械判断改动范围。确定性与精确文风问题可以直接处理。事实、引用、因果、target-system 和大范围结构问题由现有 Revision 在修改前使用 evidence 工具核对。当前不增加独立 issue validator。

### 18.5 Evaluation and verification

不集中建设大型人工标注集。每次真实的 Prompt、Reviewer 或 Revision 修改只顺手保留最小验证包，包括触发修改的失败、相似正确对照、其他领域案例和历史回归案例。它们随正常开发逐步形成 regression corpus。

新增 post-revision verification 整体暂缓。现有 citation、section 完整性和输出传输等二值不变量继续由代码管理。语义是否改善不使用 scope diff 或硬编码文本规则判断。只有真实运行反复出现“问题判断正确，但 Revision 修错”时，才重新讨论聚焦的独立 LLM verifier。

### 18.6 当前成熟度

| 组件 | 讨论后状态 |
|---|---|
| Stable core principles | 方向确认，尚未实施 Prompt 清理 |
| Source adapters | 作用域原则确认，不做预分类 |
| Existing staged workflow | 保留为基线 |
| Fixed Outline | 保留，动态更新暂缓 |
| Two-stage Writer evidence access | 方向确认，尚未设计接口 |
| Three-axis issue semantics | 原则确认，实施不单独立项 |
| Risk-based issue validation | 由现有 Revision 承担，不新增 Agent |
| Post-revision verifier | 暂缓 |
| Evaluation corpus | 改为随正常开发增量积累 |

## 19. 当前明确否决或暂缓的方向

### 19.1 当前否决

1. 完整 Ledger 中心 Harness。
2. 新 Progress Ledger。
3. 用通用 Agent 框架替换当前 Agent loop。
4. Evidence preallocation。
5. 按数据库生成章节。
6. 固定题型 taxonomy。
7. 单一 saturation score。
8. 固定篇数 stopping gate。
9. 为每节增加 Reviewer loop。
10. 同一 Writer 无外部反馈反复 self-edit。
11. 多轮全稿润色。
12. D score 直接授权整节 Revision。
13. Topic-specific semantic regex 作为全局 fatal gate。
14. 删除文风关键规则。
15. 直接安装 context compression 库。
16. 多模型 jury 作为默认生产 Reviewer。
17. 一次 E2E 同时用于发现、调参和验收。
18. 以模型降级、max token 缩减或少跑步骤掩盖架构问题。
19. 独立题型预分类器。
20. 用代码 scope diff 判断语义修改质量。
21. 按关键词自动注入全部领域来源规则。

### 19.2 当前暂缓

1. 动态更新未写 Outline。
2. 完整 study-aware context manager。
3. 集中建设大型人工标注集。
4. 默认 post-revision LLM verifier。
5. Claim-level source policy 动态注入。

暂缓表示没有足够重复真实失败支持当前投入，不等于永久否决。

## 20. 研究假设在讨论后的状态

| ID | 假设 | 讨论后状态 | 最小验证 |
|---|---|---|---|
| H1 | 记录问题变化理由可改善检索可解释性 | 未讨论，保留候选 | 旧 trace replay 与人工判断 |
| H2 | 三个充分性维度能减少过早停止和无效堆文献 | 概念确认，不实现 gate | 多 run 增量证据观察 |
| H3 | 只更新未写部分的轻量动态 Outline 能减少 job overlap | 暂缓 | 出现重复真实 Outline 失败后再研究 |
| H4 | 紧凑检索索引加按需原文优于搜索立即返回大量完整 chunks | 方向确认 | 未来真实修改时做最小 replay |
| H5 | Typed issue transport 能减少 Reviewer 到 Revision 的位置漂移 | 三轴语义确认，接口待以后 | 第一次实际改接口时比较历史失败 |
| H6 | Issue-scoped verifier 能提高 closure 并降低 collateral damage | 暂缓 | 只在 Revision 重复修错后重启 |
| H7 | Core policy 加 source adapter 能降低无关 Prompt 噪声 | 方向确认，不做预分类 | 第一次 Prompt 清理时做跨领域检查 |
| H8 | 三轴模型能保留严格文风规则并减少无关重写 | 原则确认 | 随真实修改积累 regression case |

## 21. 决策追踪表

### D1. 三个充分性维度

结论：

- 使用检索充分、覆盖充分和综合充分三个诊断维度。
- 每个维度明确判断对象、依据、标准、不确定状态和后续动作。
- 证据质量、时效性、独立性和方法多样性是维度内部依据，不单设第四维。
- 三个维度不是分数或顺序 gate。
- “是否继续研究”是独立行动决策。

状态：已确认。

### D2. Outline 是否动态更新

结论：

- 保留 Research、Evaluator、Outline Planner、顺序 Writer 的现有 staged workflow。
- Writer 开始后不自动修改 Outline。
- 晚发现的证据先在当前 section 或 terminal Discussion 中处理。
- 只有真实运行反复出现未写 section 重叠、证据为空或遗漏重大争议时，才重新讨论一次性的未写部分调整。

状态：固定 Outline 已确认，动态更新暂缓。

### D3. Writer active context

结论：

- 完整 corpus、已写 sections、Outline 和 handoff 继续保留。
- 首先优化搜索工具结果进入当前 Agent context 的方式。
- 使用紧凑检索索引加按需展开原始段落，保持较高召回。
- 不直接降低全部 topK，不用摘要替代原文，不先建设复杂 context manager。

状态：方向已确认，接口尚未设计。

### D4. Reviewer issue validation

结论：

- 确定性硬错误和精确文风问题直接处理。
- 事实、引用、因果、target-system 和大范围结构问题在修改前核对。
- 核对由现有 Revision 使用 evidence 工具完成。
- 结果在语义上允许 accepted、rejected 或 unresolved。
- 不新增完整 Reviewer 或独立 validation Agent。

状态：已确认。

### D5. 三轴 issue 模型

结论：

- obligation、impact severity 和 maximum edit scope 相互独立。
- 文风规则可以是必须修、低影响、字符或句子级 scope。
- 严重性不自动授权整节重写。
- 三轴首先约束 LLM 的修改意图，不要求代码机械执行 scope。
- 不为三轴单独启动重构，等第一次真实接口修改时落地。

状态：原则已确认，实施暂缓到相关接口实际修改。

### D6. 评价资产

结论：

- 不集中收集和人工标注大量完整报告。
- 复用已有 E2E、Reviewer 和 Revision trace。
- 每次重大修改只保留最小验证包。
- LLM 可以预填标注，用户只做裁决，LLM 输出不能直接充当 gold answer。
- 案例自然积累后再考虑 frozen validation。

状态：大型 benchmark 暂缓，增量 regression corpus 方向已确认。

### D7. Source policy 注入

结论：

- 短小跨领域 Core 始终存在。
- 完整 Source Adapter 根据用户显式请求、实际 tool usage、冻结 evidence kind 或明确 source target 激活。
- Coordinator 和 Researcher 始终获得简短工具能力说明。
- 不做独立题型预分类器。
- 不做关键词路由或 claim-level 动态注入。
- 来源规则保留，只改变作用域。

状态：已确认。

### D8. Revision 后验证

结论：

- 新增 post-revision verifier 整体暂缓。
- 不增加代码 scope diff 或硬编码语义保留规则。
- 现有格式、citation、section 完整性和传输不变量继续保留。
- Revision 自己基于 evidence 核对并修改，不把自检包装成独立 verifier。
- 只有重复真实失败出现后，才重新讨论聚焦的独立 LLM verifier。

状态：暂缓。

## 22. 讨论完成状态

| 决策 | 结果 |
|---|---|
| D1 三个充分性维度 | 已确认 |
| D5 三轴 issue 语义 | 原则确认，实施不单独立项 |
| D6 评价资产 | 改为增量积累 |
| D4 Reviewer issue validation | 已确认，由现有 Revision 承担 |
| D8 Revision 后验证 | 暂缓 |
| D3 Writer active context | 两阶段证据读取方向确认 |
| D2 Dynamic Outline | 固定基线，动态更新暂缓 |
| D7 Source policy | Core 加 observable-state adapters，不做预分类 |

## 23. 下一阶段边界

本轮只完成研究和设计讨论，没有批准实施。后续若进入实现，仍需单独确定改动范围、爆炸半径和验证方式。

分阶段实施范围、依赖、验收和手工撤销边界已另行整理为 [DR 综述质量改进分阶段实施计划](../plans/2026-07-27-dr-quality-improvement-phased-implementation-plan.md)。该计划不代表生产代码已经获准或已经修改。

当前边界：

- 不新增 Ledger、图或通用 Agent 框架。
- 不新增题型预分类器。
- 不新增 post-revision verifier 或代码 scope diff。
- 不集中建设人工 benchmark。
- 不运行新的付费完整 E2E。
- 不改模型或 max token。
- 不删除文风规则。
- 不执行 Git 回滚。
- 不把本节的概念名称直接当作生产 schema。
- 不同时实施多个 Prompt 或 Harness 变量。

允许的后续工作只有用户另行批准的单项设计或实现。真实开发中发现的失败可以随手沉淀为最小 regression case，但不启动独立标注项目。

## 24. 主要外部证据

### 24.1 综述问题与综合方法

- Dixon-Woods et al. [Critical Interpretive Synthesis](https://link.springer.com/article/10.1186/1471-2288-6-35)
- NCBI. [Gathering Evidence of Mechanisms](https://www.ncbi.nlm.nih.gov/books/NBK543862/)
- Booth et al. [Question formulation for complex interventions](https://gh.bmj.com/content/4/Suppl_1/e001107)
- Gough et al. [Differences between review designs](https://link.springer.com/article/10.1186/2046-4053-1-28)
- Lamers et al. [Disagreement in scientific literature](https://elifesciences.org/articles/72737)
- Savović et al. [Causal assessment in evidence synthesis](https://pmc.ncbi.nlm.nih.gov/articles/PMC9543433/)
- Wong et al. [RAMESES meta-narrative standards](https://pmc.ncbi.nlm.nih.gov/articles/PMC3558334/)
- France et al. [Meta-ethnography methodological review](https://pmc.ncbi.nlm.nih.gov/articles/PMC6380066/)
- Campbell et al. [SWiM guideline](https://www.bmj.com/content/368/bmj.l6890)
- Cochrane. [Heterogeneity](https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-10)

### 24.2 语料充分性

- Callaghan and Müller-Hansen. [Statistical stopping criteria](https://doi.org/10.1186/s13643-020-01521-4)
- Sneyd and Stevenson. [Robust stopping criteria](https://link.springer.com/article/10.1186/s13643-024-02699-7)
- Yang et al. [Stopping Active Learning](https://arxiv.org/abs/2106.09871)
- Hennink et al. [Code and meaning saturation](https://pubmed.ncbi.nlm.nih.gov/27670770/)
- Malterud et al. [Information Power](https://pubmed.ncbi.nlm.nih.gov/26613970/)
- Greenhalgh and Peacock. [Complex evidence search](https://www.bmj.com/content/331/7524/1064.abstract)
- Garner et al. [Updating systematic reviews](https://www.bmj.com/content/354/bmj.i3507)

### 24.3 人类作者与人机协作

- Fok. [Human-AI Mechanisms for Scholarly Knowledge Synthesis](https://digital.lib.washington.edu/researchworks/items/055f288c-262f-4d30-9c47-fc217c2760d0)
- Torraco. [Writing Integrative Literature Reviews](https://journals.sagepub.com/doi/abs/10.1177/1534484316671606)
- Pautasso. [Ten Simple Rules for Writing a Literature Review](https://pmc.ncbi.nlm.nih.gov/articles/PMC3715443/)
- Nature. [How to write a superb literature review](https://www.nature.com/articles/d41586-020-03422-x)

### 24.4 Writer、检索与长上下文

- Liu et al. [Lost in the Middle](https://aclanthology.org/2024.tacl-1.9/)
- Hsieh et al. [RULER](https://arxiv.org/abs/2404.06654)
- Xu et al. [Retrieval meets long context](https://proceedings.iclr.cc/paper_files/paper/2024/hash/d75f29006df67df084e6586f1cb8458c-Abstract-Conference.html)
- Xu et al. [RECOMP](https://proceedings.iclr.cc/paper_files/paper/2024/hash/bda88ed2892f5e61c9a9bf215c566913-Abstract-Conference.html)
- Jiang et al. [LLMLingua](https://arxiv.org/abs/2310.05736)
- Asai et al. [OpenScholar](https://www.nature.com/articles/s41586-025-10072-4)
- Skarlinski et al. [PaperQA2](https://arxiv.org/abs/2409.13740)
- Yan et al. [SurveyForge](https://aclanthology.org/2025.acl-long.609/)
- Chen et al. [SurveyGen-I](https://aclanthology.org/2025.ijcnlp-long.193/)
- AI2. [Scholar QA](https://aclanthology.org/2025.acl-demo.49/)

### 24.5 Reviewer、Revision 与评价

- Bornmann et al. [Peer review inter-rater reliability](https://www.research-collection.ethz.ch/entities/publication/3672bdb1-ea9c-43dd-a203-af2210157fc9)
- Callaham et al. [Reviewer quality and editorial judgement](https://jamanetwork.com/journals/jama/fullarticle/187753)
- Zheng et al. [Judging LLM-as-a-Judge](https://proceedings.neurips.cc/paper_files/paper/2023/file/91f18a1287b398d378ef22505bf41832-Paper-Datasets_and_Benchmarks.pdf)
- Gao et al. [RARR](https://aclanthology.org/2023.acl-long.910/)
- Baethge et al. [SANRA](https://pubmed.ncbi.nlm.nih.gov/30962953/)
- Sclar et al. [Prompt formatting sensitivity](https://proceedings.iclr.cc/paper_files/paper/2024/hash/6c0e99d736da621403018ca7b32b1a4d-Abstract-Conference.html)
- Salinas and Morstatter. [Butterfly Effects in LLMs](https://aclanthology.org/2024.findings-acl.275/)
- Anthropic. [Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)

## 25. 本地证据与追溯入口

### 25.1 历史设计

- [Phase 8 Deep Research](../plans/2026-03-16-phase-8-deep-research.md)
- [DR Quality Master Plan](../plans/2026-03-28-dr-quality-master-plan.md)
- [DR Evaluation Report](../plans/2026-04-27-dr-evaluation-report.md)
- [Writer Pipeline Redesign](../plans/2026-04-28-writer-pipeline-redesign.md)
- [DR Writing Quality Pipeline](../plans/2026-05-11-dr-writing-quality-pipeline-design.md)

### 25.2 本地质量与成本证据

- [Writer Context Bloat](../plans/2026-05-07-writer-context-bloat-analysis.md)
- [DR Quality Regression](./2026-05-12-dr-quality-regression-investigation.md)
- [DR Comprehensive Evaluation](./2026-05-14-dr-report-quality-comprehensive-evaluation.md)
- [DR Development Summary](./2026-05-14-dr-development-summary-and-roadmap.md)
- [Self-cognition E2E Evaluation](../plans/2026-06-22-dr-evaluation-self-cognition.md)
- [Gender Cognition E2E Evaluation](../plans/2026-06-23-dr-evaluation-mimo-gender.md)

### 25.3 领域数据库后的设计

- [Domain Database Integration](../plans/2026-07-20-domain-database-integration-design.md)
- [DR Information Architecture and Provenance](../plans/2026-07-23-dr-report-information-architecture-and-provenance.md)

## 26. Session 2 设计讨论过程

> 日期：2026-07-27
>
> 范围：逐项讨论 D1 至 D8，不进入实施

### 26.1 从“三层”修正为“三个维度”

最初建议把充分性分成检索、覆盖和综合三层。用户将它准确概括为：

> “意思就是关于是否充分，可以分成几个维度来看，而不是之前的单一维度，要把标准说清楚。”

这句话修正了“层”的潜在误导。三者不是必须依次通过的 gate，而是判断对象不同的诊断维度。检索充分描述搜索过程，覆盖充分描述当前语料相对问题的证据面，综合充分描述证据能否支持有边界的判断。综合充分不等于证据强，也可以意味着已有材料足以可靠地得出“当前不能确定”。

讨论同时确认，证据质量不单设第四个充分性维度。质量、时效性、独立性和方法多样性是覆盖与综合判断的依据。最终仍可产生“是否继续研究”的操作决定，但这个决定不能冒充对语料的单一认识论判断。

### 26.2 三轴模型的独立价值

讨论确认，Reviewer issue 是否必须修、对报告影响多大、允许 Revision 改多大必须独立。用户进一步指出：

> “拆分之后就算不加后面的再 review，也可以让 agent 更有针对性的修改。”

这是 D5 的关键转折。三轴不是为了给后续 verifier 提供数据才存在。它首先是修改前的语义授权，使一个必须修复的分号保持字符或句子级 scope，也使一个高影响事实问题不会自动授权整节重写。

随后讨论又限制了三轴的实现边界。Maximum edit scope 首先是给 LLM 的语义约束，不要求代码通过字符数、diff 大小或固定 span 判断写作质量。D5 保留为原则，但不为它单独启动重构。

### 26.3 单人开发约束改变评价方案

原建议是集中建立 Reviewer 和 Revision fixtures，再冻结 validation set。用户指出：

> “但是主要开发者只有我一个，工作量有点过于大了。”

这个现实约束推翻了集中建设 benchmark 的优先级。新的方向是不开展前期标注项目。以后只有在真正修改 Prompt、Reviewer 或 Revision 时，才顺手保存触发修改的失败、相似正确对照、一个其他领域案例和一个历史回归案例。LLM 可以预填结构化评语，用户只做必要裁决。

评价资产因此从前置工程变成正常开发的副产品。等真实案例自然积累后，再决定是否划分 frozen validation。

### 26.4 Issue validation 保留，post-revision verification 暂缓

D4 讨论认为，三轴只能缩小 Reviewer 误报造成的损害，不能判断 issue 本身是否成立。确定性硬错误和精确文风问题可以直接处理。事实、引用、因果、target-system 和大范围结构问题应在修改前核对。为了不增加 Agent 阶段，这个核对由现有 Revision 使用 evidence 工具完成。

对于 D8，最初建议增加代码 hard checks、scope diff 和条件式 LLM verifier。用户明确修正：

> “这一整个验证都暂缓，或者交由 LLM 处理，代码判断机械了。”

讨论接受了这项修正。字符或段落 diff 无法判断语义破坏，改动很少也可能改变结论边界，改动较多也可能是必要的局部重构。新增 post-revision verification 因此整体暂缓。代码继续负责 citation、section 完整性、输出格式和传输等二值不变量，不负责判断文章是否改得更好。

未来如果真实运行反复出现“Reviewer 判断正确，但 Revision 修错”，优先研究聚焦的独立 LLM verifier，而不是扩大机械代码规则。

### 26.5 Writer context 回到人类阅读模型

最初报告把 D3 表述为全量 context 与 study-aware selective context 的比较。重新核对 trace 后，直接根因不是已写 sections，而是每次 `search_library` 将几十个完整 chunks 一次性放入单个 section Agent context。

讨论将第一候选缩小为紧凑检索索引加按需展开原文。用户确认：

> “这个可以，和人类读论文差不多。”

人类通常先浏览题目、研究类型和命中片段，再精读相关方法、结果和限制。系统也应保留完整 evidence store，由 Writer 自己选择要展开的材料。已写 sections 继续提供全文以维持连贯，不使用不可逆摘要替代原始证据，也不通过统一降低 topK 换取短 context。

### 26.6 固定 Outline 继续作为基线

人类会随阅读调整大纲，但 CiteMine 的主要研究已经发生在 Outline Planner 之前。Writer 后续搜索主要用于定位 cite-ready evidence 和补充细节。动态 Outline 会重新引入已写 section 失配、checkpoint 迁移、Agent 反复推翻和写作研究交错等复杂度。

讨论因此保留固定 Outline。晚发现的证据先由当前 section 或 terminal Discussion 处理。只有真实运行反复出现未写 section 明显重叠、证据为空或遗漏重大争议时，才重新讨论一次性的未写部分调整。

### 26.7 Source adapters 不增加预分类器

当前 `EVIDENCE_SOURCE_POLICY` 把跨领域原则、ClinicalTrials.gov、FDA label、FAERS、临床比较、target-system 和写作规则合并为一份长 policy，并静态注入多个角色。讨论同意拆成短 Core 和按需 Source Adapters，但用户追问是否需要预分类后再注入。

结论是不增加独立题型预分类器。来源需要通常是多标签、claim-specific 的，药物问题不一定需要 FDA 或 FAERS，安全性问题也不一定适合 FAERS。预分类错误还可能直接阻止关键规则进入 Prompt。

Coordinator 和 Researcher 始终获得简短工具能力说明。完整 adapter 根据用户显式请求、实际 tool usage、冻结 evidence kind 或明确 source target 激活。只有真实运行反复漏选来源时，才考虑增强现有 Coordinator 的 `preferredDatabases` 或 source hints。

### 26.8 本轮方向变化

讨论前的候选系统仍包含 frozen evaluation assets、study-aware selective context、dynamic Outline shadow ablation 和 post-revision verifier。讨论后，这些方案被分别缩小、改写或暂缓。

最终方向不是增加一个更完整的 Harness，而是减少不必要的中心机制：

- 充分性使用多个有标准的诊断维度
- Reviewer issue 使用三种独立语义
- Revision 自己核对高风险 issue
- 评价案例随真实开发增量积累
- Writer 像人类一样先浏览再精读
- Outline 保持固定
- 来源规则按可观察状态注入
- 新增 post-revision verifier 暂缓

这是一次从“研究上可能更完整”向“在单人开发约束下仍然值得存在”的收敛。

## 27. 一句话结论

当前最合理的方向是保留已经验证的 staged workflow，以三个充分性维度澄清判断，以三轴 issue 语义提高 Revision 针对性，以紧凑检索加按需精读控制 Writer context，并把来源规则按可观察状态注入。动态 Outline、大型人工 benchmark、代码 scope diff 和 post-revision verifier 均暂缓，除非真实重复失败证明它们值得增加。
