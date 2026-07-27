# DR 综述质量系统全景审计

> 日期：2026-07-24
> 状态：Research / Audit，尚未批准实施
> 范围：Coordinator、Researcher、Evaluator、Outline、Writer、证据工具、代码校验、Reviewer、Revision、修订后验证、跨题型评估
> 变更基线：接入 ClinicalTrials.gov 后的当前工作区，重点比较 `a1cfc86` 之后的未提交修改
> 明确不做：不改模型或 provider 配置，不改 max token，不跑新的昂贵 E2E，不安装依赖，不使用 Git 回滚
>
> **架构状态修正：** 第 12 节的候选目标架构和后文实施顺序属于初步研究假设，不是已批准方案。完整 Ledger、Living Argument Map 和中心化 harness 的必要性已在 [DR 综述生成架构证据审查与替代方案报告](./2026-07-24-dr-architecture-evidence-and-alternatives-review.md) 中重新评估。讨论和任何后续设计应先采用该报告的证据分层、能力矩阵和 shadow experiment 要求。

## 1. 结论先行

当前系统不是“方向全部错了”，也不是“接入领域数据库导致 Writer 失去通用性”。领域数据库接入解决了真实且通用的证据工程问题，包括来源身份、快照冻结、引用溯源、同一研究去重和来源角色区分。这些能力应保留。

真正需要修正的是，接入领域数据后的几轮临床题 E2E 同时触发了三种变化，而三者没有被清楚分层：

1. **通用综述能力改进**，例如 claim-driven outline、来源角色不是章节轴、目标系统匹配证据、可选 Foundations 和 Implications。
2. **特定证据源的使用协议**，例如 ClinicalTrials.gov、FDA SPL、FAERS 各自能支持什么声明。
3. **单次题目失败的局部修补**，例如 suicidality、self-harm、depression、监管状态和单产品标签外推的正则门禁。

第一类大多应该保留。第二类应该继续存在，但应由相应来源适配器和按需激活的 policy 承载。第三类不应进入全局 Writer 硬门禁。

当前最重要的根因不是某一句 Prompt 写错，而是**缺少一套稳定的质量问题分类与变更准入机制**。每次昂贵 E2E 暴露一个新问题后，解决方案容易直接进入全局 Prompt、Reviewer rubric 或 fatal gate。由于回归测试主要检查 Prompt 字符串和 schema，而不是在未见题型上的真实行为，局部修补很容易被误认为通用能力提升。

本次审计得到五个优先结论：

1. **保留领域证据基础设施**。run-scoped frozen snapshot、typed reference、`sourceUnit` / `studyUnit`、短引用标签、精确引用映射都属于通用底座。
2. **保留关键文风规则**。禁词、禁分号、禁破折号、括号限制是产品可读性标准，不应删除。但它们应产生精确、局部、必须修复的诊断，不应借用 `MAJOR` 来授权大范围整节重写。
3. **手工移除或降级题目相关的全局语义门禁**。当前 `findStaleRegulatoryStatusClaims` 和 `findProductLabelClassScopeClaims` 不应作为通用 fatal gate。它们表达的来源边界仍有价值，应回到 FDA policy、Reviewer 或未来的结构化 claim verifier。
4. **重做 Reviewer 到 Revision 的控制通道**。当前只解析 D1 至 D5 总分和 CRITICAL 数量，问题位置、必须修复性和允许改动范围仍靠自由文本传递。最新 E2E 已证明位置会漂移，修订也可能没有关闭原问题。
5. **下一轮不能继续在 semaglutide 或另一道临床题上调 Prompt**。先建立离线错误集、跨题型 held-out 集和逐阶段指标，再讨论最小实现。

本报告建议的目标不是增加更多 Reviewer，也不是把正文变成 JSON。目标是形成一套分层质量系统：

- 原始证据和完整草稿始终保留
- 代码检查二值不变量
- 文风 scanner 产生精确诊断
- LLM Reviewer 判断开放语义
- issue ledger 稳定传输问题身份、位置和授权范围
- Revision 只改获准位置，并能重新取证
- post-revision verifier 检查问题闭环和旁损

## 2. 这次审计回答什么

用户重新定义了问题：

> 目的不是修好某一种题型，而是写出更好的综述。需要同时改进 Prompt、工具、质量检查、Reviewer 和 Revision。所有改动必须泛用，不能针对一个具体问题或一类问题特调。

因此，本次审计不以“临床题能不能过”为成功标准，而回答以下问题：

1. 当前完整 DR 管线是怎样工作的。
2. 过去已经达成了哪些设计决策。
3. 接入领域数据库后新增了什么。
4. 哪些新增能力是通用的。
5. 哪些规则只应在对应来源出现时激活。
6. 哪些修改与过去决策冲突。
7. 哪些修改应手工撤销、缩小作用域或改为诊断。
8. 外部高质量综述、科学 RAG、Deep Research benchmark 和 LLM revision 研究能提供什么证据。
9. 在继续实施前，怎样验证方案不会再次过拟合。

### 2.1 后续研究不得丢失的五条主线

上面的审计问题最终必须回到五个相互关联的研究问题。它们是后续讨论、设计和评估的上位框架，不能被简化成一个 Reviewer schema：

1. 如何把研究问题分解成能够发现争论、机制差异、因果边界和适用条件的检索任务，而不只是按关键词或来源分类。
2. 如何判断现有语料是否足以支持综合，而不只看论文篇数、引用数量或表面覆盖率。
3. 如何让大纲承担论证架构，组织比较、矛盾、解释和边界，而不是把 Researcher 的分类结果原样转换成章节。
4. 如何让逐节 Writer 在保持整篇上下文和叙事连贯性的同时，控制证据噪声、跨节重复、上下文膨胀和无依据推断。
5. 如何让确定性质量检查、语义 Reviewer 与 Revision 修复真实问题，同时限制编辑范围、验证问题闭环，并避免破坏原文中已经正确的内容。

任何候选方案都要分别说明它解决了哪条主线、没有解决哪条主线，以及是否会损害其他主线。后续评估继续使用药学、认知神经科学、性别研究等已有 E2E，同时加入提示词中没有出现过的留出题型，防止把某个领域的写法冒充成通则。

## 3. 审计材料与方法

### 3.1 本地历史

本次召回并交叉核对了以下历史节点：

- 2026-03-28 DR quality master plan
- 2026-04-27 DR 基线、模拟同行评审和 session handoff
- 2026-04-28 Writer pipeline redesign
- 2026-04-29 Reviewer / Revision 工具化讨论
- 2026-05-11 写作质量规则设计
- 2026-05-12 规则 Goodhart 与 Writer 回归
- 2026-06-22 社科和认知神经科学 E2E
- 2026-06-23 性别认知 E2E
- 2026-07-20 至 07-23 ClinicalTrials.gov 纵向闭环
- 2026-07-23 跨题型自适应结构讨论
- 2026-07-23 至 07-24 openFDA、RxNorm 和最新 semaglutide E2E

关键历史会话包括：

- `b70c9a09...`：Writer pipeline redesign
- `3fc8a60f...`：Reviewer 与 Revision handoff
- `bf6ebbc7...`：Prompt 集中化和 outline 弱点
- `c2904f7e...`：严格规则引发的 Goodhart 回归
- `019f8370-811a-7fd1-990b-fd62ed2558f6`：CT.gov、跨题型自适应和 openFDA 接入
- `019f8a55-83af-78f2-bc46-7e001744e232`：领域数据库完整 E2E 和硬门禁审计
- `019f8e02-acf0-74c0-8b5d-b90e267f9c8a`：后续模型、E2E、Reviewer 和规则清查

### 3.2 当前实现

重点审计文件：

- `src/Services/Query/DeepResearch/Prompts.ts`
- `src/Services/Query/DeepResearch/Writer.ts`
- `src/Services/Query/DeepResearch/Tools.ts`
- `src/Services/Query/DeepResearch/ContextCompression.ts`
- `src/Services/Query/DeepResearch/DomainEvidenceStore.ts`
- `src/Services/Query/DeepResearch/Orchestrator.ts`
- `src/Types/DeepResearch.ts`
- `scripts/test-dr-report-architecture.ts`
- `scripts/test-dr-e2e.ts`

### 3.3 当前 E2E 证据

最新恢复运行材料：

- `data/dr-resume-report-2026-07-24-07-08.md`
- `data/dr-resume-events-2026-07-24-07-08.json`

这次运行尤其有价值，因为它同时包含：

- paper evidence
- ClinicalTrials.gov
- FDA label
- FAERS
- 独立 Reviewer
- 工具型 Revision
- 修订后的 Abstract

### 3.4 外部证据

调研覆盖四类来源：

1. narrative review 质量量表和期刊编辑建议
2. 科学文献检索与综合系统
3. Deep Research benchmark
4. LLM judge、self-revision 和诊断系统实践

外部研究只用于识别可迁移原则，不直接把论文中的组件原样搬进 CiteMine。

## 4. 产品质量目标不能漂移

项目历史已经明确，CiteMine DR 的目标不是自动生成可直接投稿的 Nature Reviews，也不是简单堆叠摘要。它的目标更接近：

> 高年级博士生花两周准备的高质量 journal club。它应帮助聪明但不在该子领域的读者理解核心证据、争论、边界和研究方向。

这个目标决定了质量系统至少要同时覆盖五个层面：

| 层面       | 用户真正需要什么                   | 不能用什么替代           |
| ---------- | ---------------------------------- | ------------------------ |
| 范围与覆盖 | 不遗漏改变结论的主要证据和观点     | 论文数量或引用数量       |
| 证据完整性 | 每个关键事实可溯源，来源角色正确   | 引用存在                 |
| 分析与综合 | 比较、解释矛盾、形成清晰主线       | 逐篇摘要                 |
| 校准与边界 | 知道什么成立、在哪成立、什么仍未知 | 更多 hedge 词            |
| 可读性     | 平实、紧凑、逻辑清楚、少 AI 套话   | “写得像人类”这种抽象指令 |

SANRA 的六项核心也说明，narrative review 质量不能只靠文风或引用数判断。它关注研究重要性、目标、检索描述、引用、科学推理和相关 endpoint 数据。SANRA 自己也明确是简短 appraisal tool，不是完整 reporting guideline。[SANRA 原文](https://link.springer.com/article/10.1186/s41073-019-0064-8)

Nature Reviews Bioengineering 对 Review 的概括更接近本项目目标：综合并批判性评估重要发现，形成清晰角度，比较成功、失败、冲突和瓶颈，并让专家也能学到新东西。[Nature Reviews Bioengineering editorial](https://www.nature.com/articles/s44222-024-00256-4)

因此，当前 Reviewer 的 D1 至 D5 可以作为粗略观察维度，但不能成为唯一质量模型，更不能让一个总分同时决定“问题多严重”“必须修什么”和“允许改多少”。

## 5. 历史决策脉络

### 5.1 早期阶段：结构化长文生成

2026-03 的设计解决了几个基础问题：

- 一次性生成长文导致注意力衰减
- 事件不可恢复
- Agent 计划不可追踪
- Writer 缺少逐节生成

由此形成串行 Writer、Abstract 最后写、todo state 和事件持久化。这些决定主要解决工程稳定性和长文能力。

### 5.2 2026-04-28：从 evidence reporter 到 argument builder

当时已经识别出补丁螺旋：

```text
evidence 预分配
  -> section 变成 evidence dump
  -> 并行 section 缺少叙事连续性
  -> coherence self-review 修补
  -> citation gap rewrite 再修补
```

关键决策是：

- 轻量 outline 只给标题和论证方向
- 不预分配 evidence
- Writer 串行写作
- Writer 边写边 `search_library` / `read_paper`
- Evaluator 给研究地图，不锁定正文证据
- 最终独立 Reviewer 只给建议
- Revision 使用工具并做 targeted rewrite

用户当时明确反对每个 section 单独审，也反对同一 Writer 自审自改。这个决策仍然正确。

### 5.3 2026-04-29：结构化控制与自由文本内容

当时形成一个重要边界：

- LLM 到 LLM 的丰富内容交接可以是自由文本
- 代码要控制的身份、位置、状态和不变量必须结构化

Revision 后来改为工具型 agent，是因为直接 chat completion 会虚构 citation ID。与此同时，历史决定没有加入第二轮完整语义 re-review。

这个边界在当前实现中只完成了一半。正文仍是自由文本，这是正确的。但 Reviewer 问题身份、位置和修复授权也留在自由文本里，导致控制信息漂移。

### 5.4 2026-05：写作规则强化与 Goodhart 回归

Prompt 从真实高被引综述和用户实际改稿中吸收了：

- 以洞见开头
- 矛盾裁决
- 证据加权
- 平实词汇
- 禁用 AI 高频词
- 禁分号、禁破折号、括号限制
- 一致术语
- 避免冗余

这些方向总体有价值。但随后发生过多次 Goodhart：

- “每个 ctx 只用一次”导致同一论文换 chunk 重复
- 固定论文数量促使 Researcher 填充弱相关文献
- Evaluator threshold 导致过早 sufficient
- 每段固定 citation cluster 诱导机械引用

这段历史说明，**真实偏好应保留，但不能把代理指标当成目标**。

### 5.5 2026-06：跨领域 E2E 证明质量来自主线和综合

社科与认知神经科学 E2E 的高质量部分，不是 Reviewer 修出来的。最强的提升来自：

- 研究面更广
- outline 围绕争论
- “解耦到耦合”的叙事主线
- 框架之间的层次关系
- 对目标读者的术语解释

这说明 Reviewer 和 Revision 是质量闭环的一部分，但不是主要内容生成器。最重要的质量杠杆仍在研究、evidence map、outline 和 section writing。

### 5.6 2026-07：领域数据库带来证据身份与来源角色

ClinicalTrials.gov 接入后，系统开始显式区分：

- registry status 和 protocol
- primary publication outcome
- secondary analysis
- real-world evidence
- FDA label
- FAERS signal

这解决了过去“所有引用都是 paper chunk”的模型缺陷。后续 openFDA 和 RxNorm 延续了这条正确路径。

问题出现在，来源协议和一次临床 E2E 的具体失败开始进入全局 Prompt 与硬门禁。

## 6. 当前完整管线

```text
Question
  -> Coordinator scout + decomposition
  -> parallel Researchers
  -> Evaluator verifies coverage and evidence
  -> optional second research round
  -> light argument-driven outline
  -> sequential section Writers with tools
  -> draft Abstract
  -> code hard checks
  -> independent Reviewer with tools
  -> targeted section Revision with tools
  -> final hard checks
  -> final Abstract
  -> assembly and reference audit
```

### 6.1 Coordinator

当前优点：

- 先 scout 再分解
- 3 至 8 个子问题随范围伸缩
- 强调 analytical themes，而不是固定主题菜单

当前风险：

- Prompt 仍需要更明确地区分“寻找争论”与“把所有观点做成对立双方”
- 对强共识或稀疏领域，不能为了 balance 人造 opposing camp

### 6.2 Researcher

当前优点：

- 能搜索、入库、追踪引用
- 可按实际证据密度调整论文目标
- 可调用领域来源

当前风险：

- 论文数量目标仍会影响行为
- 领域工具和详细领域规则对不相关题目仍然可见
- compaction 后原始证据文本从 active context 丢失

### 6.3 Evaluator

当前优点：

- 能重新搜索 library、阅读全文上下文
- 能输出 claim-to-paper plan
- 能记录 verified、unverified 和 mandatory disclosure
- 使用 `sourceUnit` / `studyUnit` 避免把同一研究算成独立佐证

当前风险：

- 结构化 ledger 混合了证据身份、写作位置和质量判断
- `mandatorySections` 可能把一个局部 gap 强行传播到 Abstract 和 Discussion
- 语义 gap、source availability 和写作 disclosure 仍需进一步分离

### 6.4 Outline

当前优点：

- role 只表示叙事功能
- 类型与来源示例明确为非穷举
- Foundations 和 Implications 可选
- 4 至 12 节随证据伸缩
- 来源不是章节轴
- quantitative result 有 primary owner

当前风险：

- “唯一 terminal synthesis”是合理目标，但不应把显示标题固定成 Discussion
- 4 至 12 是运行契约，不是质量真理
- CT.gov、FDA、FAERS 的详细例外仍在每一道题的 outline prompt 中
- exact string 测试证明 Prompt 包含这些句子，不能证明 Agent 真正泛化

### 6.5 Writer

当前优点：

- 串行 section
- 可检索和阅读证据
- 完整前文支持叙事连续性
- 原子 section marker
- exact H2
- 短 `[E#]` 映射到 canonical evidence
- source-specific reference assembly

当前风险：

- Writer Prompt 已同时承载通用写作、文风、领域来源、引用、章节 ownership、矛盾裁决和输出协议
- `EVIDENCE_SOURCE_POLICY` 约 11K 字符，并在多个角色重复
- 当前 Prompt 内部存在直接冲突
- 前文去掉 citation 后传入，保留叙事但失去前文 evidence anchor
- 全部前文不断累积，带来 context bloat
- 75% compaction 前先把 tool text 截到 800 字符，再要求 summarizer 丢弃 raw evidence

### 6.6 Reviewer

当前优点：

- 与 Writer 独立
- 可调用 corpus 和 evidence tools
- 能发现事实压缩、来源角色、跨节重复和文风问题
- 会给出 section、paragraph、severity 和 suggestion

当前风险：

- 一个 agent 同时处理综合、偏差、准确性、引用和文风
- 代码只解析 D1 至 D5 总分和 CRITICAL count
- 问题的稳定 ID、位置、must-fix 和 edit scope 没有结构化
- D5=1 被代码当成强制 Revision，和 rubric 自己的定义冲突
- Reviewer 仍携带大量不一定适用的领域规则
- 当前 Reviewer 成本已经较高

### 6.7 Revision

当前优点：

- 有 evidence tools
- 只返回改变的完整 section
- 未返回 section 保留原样
- exact H2 和 terminal marker 防止截断替换

当前风险：

- 从 Reviewer 自由文本重新推断修改范围
- 最多四节，但没有可靠的 issue selection 和多轮调度
- 没有 semantic closure check
- 没有 collateral-damage check
- 没有 per-section before / after 选择器
- “修订必然更好”是未经验证的假设

## 7. 接入领域数据库后的变更审计

下表中的“手工撤销”仅表示在用户批准后手工编辑相应实现，不使用 Git 回滚。

### 7.0 当前未提交变更的全量分组

以当前 `HEAD` 的 `a1cfc86` 为基线，工作区不只有 Writer Prompt 变化。把所有变更混为一谈后整体回滚，会同时丢掉已经验证的来源接入、恢复机制和 S2 实验。因此先按领域分组：

| 变更组                         | 主要内容                                                                                                          | 与综述质量的关系                           | 当前审计判断                                                |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------- |
| openFDA + RxNorm               | FDA label、FAERS、药物 identity normalization、daemon / MCP、Settings、typed reference、前端证据卡                | 扩展可用证据类型，改变 source-role policy  | 基础设施保留。只审计它向全局 Prompt 和 hard gate 泄漏的部分 |
| CT.gov 收尾                    | Clinical trial formatter、统一 domain evidence store、同一 trial 的 paper / registry identity、reference metadata | 提高 provenance 和来源边界                 | 保留                                                        |
| Internal S2 provider           | 代理路由、internal API、WAF 相关实验脚本、provider registry、设置项和 MCP 暴露                                    | 提高文献发现能力，不直接定义综述文风       | 与本轮 Reviewer 调整解耦，不应因 Prompt 回调而撤销          |
| DeepSeek V4 tool compatibility | assistant reasoning content replay、stream timeout 后拒绝 partial response                                        | 保证工具型 Agent 正常继续，不是质量 Prompt | 保留。当前 repository diff 没有新增 max-token 默认值        |
| DR resume / checkpoint         | 从持久事件重建 outline、section、evidence，保存 post-revision canonical checkpoint                                | 防止恢复时混入旧稿或丢引用                 | 保留                                                        |
| Writer 输出完整性              | exact H2、section fence、revision marker、short-tag strict remap、DeepSeek transport residue 处理                 | 代码层二值不变量                           | 保留                                                        |
| 跨题型自适应 Prompt            | 非穷举示例、target-system matching、可选 Foundation / Implications、动态 section count                            | 直接提高通用综述适应性                     | 保留，并用 held-out E2E 验证                                |
| source-specific Prompt 扩张    | CT.gov、FDA、FAERS 的详细规则进入多个角色                                                                         | 正确知识放在过宽作用域                     | 拆到按需 source adapters                                    |
| Reviewer / Revision 控制变化   | D score 强制修订、最多四节、更多 hard flags、final Abstract regeneration                                          | 直接影响质量闭环                           | 逐项修正，不能整体撤销                                      |
| topic-specific semantic gates  | regulator status、psychiatric label、single-label class scope                                                     | 从一次临床题抽取的局部保护                 | 从全局 fatal gate 手工移出                                  |
| 文档和 E2E 契约                | 领域设计、S2 研究、跨题型字符串契约、FDA 测试                                                                     | 记录设计和保护基础行为                     | 保留，但不能把字符串测试当成泛化证据                        |

模型和费用配置单独说明：

- 用户指定的是 DeepSeek 官方 V4 作为生成与推理模型，SiliconFlow 提供 embedding 和 reranker。
- 本轮审计不读取、覆盖或迁移用户密钥，也不修改运行时 provider assignment。
- 当前代码差异中的 LLM 修改是 tool-call reasoning replay 与 timeout 完整性处理，不是偷偷降低模型、token 或步骤。
- 后续若执行质量架构修改，也不应用改模型或缩短 max token 来掩盖 Prompt 和控制流问题。

### 7.1 应保留的通用能力

| 改动                                                          | 原始问题                                                           | 与过去决策关系                 | 当前判断                 |
| ------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------ | ------------------------ |
| run-scoped frozen domain snapshot                             | 不同 Agent 看到不同时间和不同 API 结果                             | 符合证据可复现与原始数据保留   | 保留                     |
| typed `clinical_trial` / `fda_label` / `fda_safety` reference | 所有来源被压成 paper                                               | 修正数据模型根因               | 保留                     |
| `sourceUnit` / `studyUnit`                                    | 同一论文不同 chunk、同一 trial 的 registry 与 paper 被算作独立证据 | 符合来源身份原则               | 保留                     |
| 短 `[E#]` 到 canonical ID                                     | 长 ID 易抄错，section-local ID 会冲突                              | 结构化控制与自由文本内容协同   | 保留                     |
| exact reference assembly                                      | 引用可能存在但 References 不完整                                   | 二值不变量                     | 保留                     |
| frozen FDA label setId                                        | 同一药名多 label，取第一条会错                                     | 真实 API 取证后的根因修复      | 保留                     |
| FAERS canonical query unit                                    | 不同 query scope 的 count 被误认为矛盾                             | 估计量身份的一部分             | 保留                     |
| atomic section / revision markers                             | output cap 或 transport residue 造成半节替换                       | 二值完整性                     | 保留                     |
| post-revision canonical checkpoint                            | resume 混入旧 section                                              | 事件源真实性                   | 保留                     |
| explicit named source coverage                                | 用户点名某数据库却被 paper 替代                                    | 产品契约，可机械检查大部分场景 | 保留，补少量意图边界测试 |
| target-system matched evidence                                | 无条件“human > animal > cell”伤害基础研究题                        | 直接修复跨题型偏置             | 保留                     |
| non-exhaustive examples                                       | 类型列举不可能完整                                                 | 与用户明确决策一致             | 保留                     |
| optional Foundation / Implications                            | 固定临床模板污染其他题型                                           | 与跨题型目标一致               | 保留                     |
| source roles not section axes                                 | 数据库清单变成正文结构                                             | 通用信息架构原则               | 保留                     |

### 7.2 应保留，但需要缩小作用域

| 改动                                   | 当前问题                                                                              | 建议                                                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `EVIDENCE_SOURCE_POLICY`               | 通用原则、临床 trial、FDA、FAERS、方法学、理论和引用协议全部混在一个 40 多条 block 中 | 拆成短 core policy 和 source adapters，只注入当前实际存在或用户明确请求的来源协议                                       |
| ClinicalTrials.gov 工具说明            | 对临床题重要，对非临床题是噪声                                                        | 仅在 question 明确请求、handoff 含 trial 或 Agent 主动选择 clinical source role 时激活                                  |
| FDA label policy                       | 来源边界正确，但不是所有 Writer / Reviewer 都需要                                     | 由 FDA evidence adapter 注入                                                                                            |
| FAERS policy                           | report count、denominator 和 query scope 规则正确                                     | 由 FAERS adapter 注入，并在工具结果中重复最关键边界                                                                     |
| complete quantitative tuple owner      | 能减少跨节 replay                                                                     | 保留“一个完整论证锚点有 primary owner”，不要把临床 endpoint tuple 变成所有领域的固定结构                                |
| unique terminal synthesis              | 能避免 Discussion + Conclusion 双重总结                                               | 保留“一个 terminal close”，允许标题随题型变化，如 Conclusions and Outlook、Decision Implications，不要求字面 Discussion |
| 4 至 12 节                             | 比固定 7 至 12 更泛用                                                                 | 视为运行安全边界而非质量规则，用跨题型 E2E 再验证 4 的下限                                                              |
| standalone limitation block 检测       | 能发现机械模板                                                                        | 移入文风诊断或局部 must-fix，不应让整个报告在最后阶段 fatal                                                             |
| bracketed section pseudo-citation 检测 | 是可机械识别的编辑 artifact                                                           | 保留为局部 must-fix，修复失败时报告精确位置，不必把它和事实错误放在同一 fatal 轴                                        |
| zero-citation paragraph rate           | 可用于发现大面积未引用事实                                                            | 保留为诊断，不用固定 30% 决定语义质量                                                                                   |
| max four revised sections              | 防止单轮 Revision 变全文重写                                                          | 明确定义为 edit budget。若 must-fix 超过四节，应分批或缩小到句段，不应静默丢问题                                        |

### 7.3 建议手工撤销或移出全局硬门禁

| 当前实现                                      | 为什么是过拟合或职责错位                                                           | 应保留的知识                      | 建议处置                                                                                                    |
| --------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `findStaleRegulatoryStatusClaims`             | 正则含 suicidality、self-harm、depression 和 current label directive，明显来自一题 | 时效性声明需要当前 primary source | 从全局 fatal gate 移除。作为 active FDA / regulator policy 下的 Reviewer issue，或未来结构化 claim verifier |
| `findProductLabelClassScopeClaims`            | 只抓 `all/every` 等表面措辞，既漏掉隐性 class-wide 外推，也可能误判                | 单产品 SPL 不能证明整个 class     | 从全局 fatal gate 移除。保留在 FDA source-role review                                                       |
| D1 至 D5 任一 `score <= 1` 强制 Revision      | 维度总分不是具体 must-fix issue。D5=1 在 rubric 中只是 scattered issues            | 低分可以提示需要审查              | Revision 是否必需应由具体 issue 的 `mustFix` 与 edit scope 决定                                             |
| Reviewer 自由文本同时承担诊断、授权和修改计划 | 最新 E2E 已发生 section 集合漂移                                                   | 丰富解释仍需要自由文本            | 增加结构化 issue ledger，自由文本只保留 rationale                                                           |
| source limitation 经过两轮仍 fatal            | 一个标题或模板段落会让 100 分钟 DR 无输出                                          | 限制应自然融入 claim              | 局部 scanner + targeted edit。未修好时可标记质量 warning，不与引用真实性 fatal 同级                         |
| 临床语义正则出现在通用 `runHardChecks`        | 违反 07-23 “代码管二值结构，Prompt / Reviewer 管语义”                              | 来源边界本身有效                  | 移回 source-specific layer                                                                                  |

### 7.4 已经修正，应该避免再次反弹

| 历史问题                    | 当前状态                               | 结论           |
| --------------------------- | -------------------------------------- | -------------- |
| 固定 7 至 12 节             | 已改为 4 至 12，通常 4 至 9            | 方向正确       |
| Foundations 强制存在        | 已可选                                 | 方向正确       |
| Application 等于临床转化    | 已变成可选 Implications / Frontiers    | 方向正确       |
| 人类证据无条件高于非人      | 已按 target system 匹配                | 方向正确       |
| 每段至少两篇论文            | 已允许唯一权威来源承担边界明确的 claim | 方向正确       |
| Outline fallback 到固定模板 | 当前无效 outline 会重试后 fail         | 符合 fail-fast |
| paper count 作为 fatal      | 当前 E2E 标为 soft                     | 方向正确       |
| 来源类型变成题型分类器      | 当前明确示例非穷举                     | 方向正确       |

## 8. 当前 Prompt 的内部冲突

Prompt 过长不是唯一问题。更直接的问题是同一角色收到互相矛盾的指令。

### 8.1 括号规则冲突

Writer 先要求：

> 专业术语首次出现时，用括号给出简短解释。

后面又要求：

> 括号只能用于缩写定义和数值，不能用于解释。

Reviewer 按后者评分。模型无论选择哪条都会违反另一条。

建议保留用户的括号限制，并统一成：

- 括号可用于首次缩写定义
- 括号可用于数值、单位和统计量
- 术语解释写入主句，不放 parenthetical aside

### 8.2 每个 evidence block 都要 “so what” 与允许纯 evidence 段冲突

一处规定：

> 证据后至少要有一个分析动作，否则段落不完整。

另一处规定：

> 有些段落可以只呈现 evidence，分析在后段或后节，不要每段都做小结。

这会诱导机械的段末总结，又被 Reviewer 当成 AI 模板。

建议把要求改为 section-level 或 argument-unit-level：

> 每个重要 evidence cluster 最终必须被解释，但不要求每个段落立即闭环。

### 8.3 “总要提出 2 至 3 个解释”与诚实未知冲突

当前矛盾裁决规则要求：

- 明确分歧
- 提出 2 至 3 个可能解释
- 不能只说 unresolved

这会在证据不足时鼓励模型制造貌似合理的解释。高质量综述应区分：

- 来源直接检验的解释
- 有间接证据的解释
- 作者提出但未验证的 hypothesis
- 当前无法区分的 Unknown

建议保留“不能只罗列冲突”，但允许明确的 `Unknown / evidence cannot discriminate`。

### 8.4 section independence 与跨节去重冲突

当前 Prompt 要求每节独立可读，并建议需要上下文时重述 premise。另一组规则又要求不重复 complete finding 或 conclusion。

最新 Reviewer 为减少重复，建议 Section 6 和 Section 8 使用简短 cross-reference。但 Writer Prompt 又把 “as discussed above / Section 2” 列为 anti-pattern。

这两组规则共同促成补丁螺旋：

```text
每节必须独立
  -> 重述背景和证据
  -> Reviewer 判定跨节重复
  -> Revision 删除重述
  -> section 又可能失去上下文
```

更好的通用规则是：

- 报告整体必须连续
- section 应可定位自己的 thesis，但不必成为独立文章
- 允许一句自然 callback
- 不用 bracketed heading 伪装成 citation
- 只有新 inference 才重复必要的最小字段

### 8.5 Introduction 不得预告答案过于绝对

“不要剧透”来自叙事节奏，但高质量综述通常需要明确 scope、angle 和 central thesis。完全禁止 Introduction 预告判断，会使读者直到最后才知道文章的论证方向。

建议区分：

- 不要在 Introduction 重播所有 endpoint 和结论
- 应该告诉读者 review 的问题、角度、范围和将要解决的核心 tension
- 若已有强证据支持，可以给 calibrated thesis，而不是故意悬念化

## 9. 最新 E2E 的闭环审计

### 9.1 运行概况

最终报告：

- 正文约 5,331 words
- 9 个 H2，包括 Abstract 和 8 个正文章节
- 33 条 References
- 33 个正文实际引用

Reviewer：

- 26 steps
- 25 tool calls
- 1,844,018 input tokens
- 220.8 seconds
- 估算成本约 $0.814

Revision：

- 14 steps
- 13 tool calls
- 491,114 input tokens
- 168.2 seconds
- 估算成本约 $0.224

质量闭环合计约 6.5 分钟和 $1.04。这个成本不是不可接受，但已经足以要求每一步有可测收益。

### 9.2 Reviewer 做对了什么

Reviewer 找到七个问题：

- 两处 Abstract 事实压缩错误
- 两处跨 section replay
- 一处 citation / inference 边界
- 一处 D5 文风问题
- 一处需要进一步核对的 mechanistic claim

其中最有价值的两项是：

1. 将 HFpEF subgroup 的 90.4% White 错写成整体 trial enrollment
2. 将 mixed FAERS suicidality evidence 压成 uniformly non-significant

最终 Abstract 确实修正了这两项。这证明独立 Reviewer 和 final Abstract regeneration 有真实价值。

### 9.3 Reviewer 到 Revision 在哪里失真

Reviewer 的 D5 issue 标注 section 集合为 1、3、7、8，但正文解释还举了 Section 4。Revision 的执行过程却声称把 D5 fix 应用到另一组 sections，最终只返回 6、7、8。

这说明自由文本中同时存在：

- 定位
- 例子
- issue scope
- priority
- revision plan

模型在复述时重新解释了集合。

### 9.4 文风规则没有闭环

最终正文仍包含：

- 19 个 em dash
- 4 个 semicolon
- 3 个禁词命中

Revision 自己也生成了新的 em dash 和 semicolon。Reviewer 已把 D5 评为 1，代码又因 `score <= 1` 强制 Revision，但结果仍没有满足规则。

这个结果否定了两个隐含假设：

1. 把文风问题写进 Reviewer rubric 就足够
2. 强制整节 Revision 能可靠修复局部标点和词汇问题

正确结论不是删除规则，而是给规则更合适的执行器。

### 9.5 语义 issue 没有 closure check

Reviewer 要求：

- Section 6 删除 FAERS 方法学详细 replay，只保留简短 callback
- Section 8 不再重复三项 evidence gap inventory

Revision 后，Section 6 和 Section 8 仍保留了较大篇幅的相同材料。当前管线没有逐项输出：

- addressed
- partially addressed
- not addressed
- introduced regression

因此 `dr_revision_done` 只证明 Revision 返回了格式合法的 sections，不证明 Reviewer 问题已经关闭。

### 9.6 最多四节的限制没有和 issue 数量协调

Reviewer 的 D5 issue 本身跨越四至五节，加上其他 MAJOR issue，单轮最多四节从一开始就不足以覆盖全部 must-fix。当前系统没有：

- 先做局部 lexical edit
- 分两批 section revision
- 按严重度选择并显式延后

因此“最多四节”虽然能防止全文重写，却也可能变成静默遗漏的来源。

## 10. 外部调研的可迁移结论

### 10.1 高质量综述不是固定章节模板

SANRA 只定义核心质量面，不规定固定结构。Nature 的编辑建议强调：

- 明确角度
- 客观、平衡、可读
- 比较代表性发现
- 解释冲突、失败和瓶颈
- 区分 established finding 与 hypothesis
- 提出可行动的未来方向

这支持当前“role 只表示叙事功能”和“例子非穷举”的方向，也不支持为每类问题建立固定模板。

Nature Reviews Psychology 对 review peer review 的说明也强调 scope、coverage、balance、intentional omission 和 broad audience，而不是统一章节数。[Reviewing a review](https://www.nature.com/articles/s44159-023-00263-z)

### 10.2 pre-writing 是一等质量阶段

STORM 把多视角研究和 outline preparation 当作独立 pre-writing 问题。相对 outline-driven RAG baseline，编辑更常认为其文章组织良好，绝对提升 25%，coverage 提升 10%。同时，STORM 也暴露 source bias transfer 和 unrelated fact over-association。[STORM / NAACL 2024](https://aclanthology.org/2024.naacl-long.347/)

对 CiteMine 的启示：

- 不能把质量改进只放在 Reviewer 和 Revision
- Coordinator、Evaluator 和 Outline 必须形成“问题地图”
- 多视角不是人造正反双方
- outline 应防止不相关材料被一个表面主题绑在一起

### 10.3 retrieval、reranking、feedback 和 verification 都重要

OpenScholar 的跨领域 ScholarQABench 覆盖计算机、物理、生医和神经科学。其 ablation 显示，移除 reranking、feedback 或 citation verification 都会降低正确性或引用准确性。组合 dense retrieval、Semantic Scholar 和 web retrieval 的效果优于单源。[OpenScholar / Nature](https://www.nature.com/articles/s41586-025-10072-4)

更重要的是，OpenScholar 发现：

- PaperQA2 的 citation accuracy 很高，但经常只依赖少量论文并逐 snippet 总结，coverage 和 organization 较弱
- top N 从 5 增加到 10 有帮助，继续增加反而会降低较小模型的正确性和 citation accuracy
- 初稿约 20% 的时候优于多轮修订结果，原因包括 over-editing 和 redundancy

对 CiteMine 的启示：

- 不能用更多 context 代替更好的选择
- 检索精度、覆盖和综合需要分开评估
- Revision 后必须允许保留原 section
- self-feedback 不是单调增益

### 10.4 PaperQA2 证明工具型检索有价值，但不等于综述已经解决

PaperQA2 使用 iterative query expansion、LLM reranking 和 contextual summarization，并在文献问答和 contradiction detection 上表现强。[PaperQA2 paper](https://arxiv.org/abs/2409.13740)

它适合证明：

- Agent 应能迭代检索
- reranking 和 context selection 是核心
- 矛盾发现可以工具化

但 OpenScholar 的对比提醒，准确引用少数 snippets 不等于覆盖广、组织好、形成综述。

### 10.5 draft-centric iteration 值得研究，但不能回到证据预分配

Google TTD-DR 使用 evolving draft 引导后续检索与 revision，以减少信息丢失并改善连贯性。[TTD-DR](https://research.google/blog/deep-researcher-with-test-time-diffusion/)

它提供的可迁移思想是“研究地图应随证据更新”，不是“先写一个固定答案再找证据证明”。CiteMine 若借鉴，应使用：

- living question / argument map
- 可更新的 unresolved claims
- 新证据能够改变 outline

不应恢复：

- evidence preallocation
- 固定 narrative skeleton
- 让初稿成为 confirmation bias 的锚

### 10.6 revision 需要外部反馈和保留原稿机制

LLM self-refinement 研究显示，模型可能偏爱自己的输出。Self-refine 可以提升流畅度，却不一定按目标改善内容，外部反馈能降低这种偏差。[Self-bias study](https://arxiv.org/abs/2402.11436)

这支持：

- Writer 和 Reviewer 分离
- Revision 使用 Reviewer 的外部定位和 evidence
- 修订后独立验证
- 原 section 与 revised section 均保留

### 10.7 benchmark 必须跨领域并拆开报告质量与引用质量

DeepResearch Bench 使用 100 个任务和 22 个领域，并采用 adaptive criteria 评估 report quality，同时单独评估 effective citations 和 citation accuracy。[DeepResearch Bench](https://arxiv.org/abs/2506.11763)

ReportBench 把重点放在：

- cited literature 的质量与相关性
- cited statement 的 faithfulness
- uncited statement 的 veracity

它也明确将 writing quality 留作未来工作，说明内容真实性和文风不能被一个总分替代。[ReportBench](https://arxiv.org/abs/2508.15804)

对 CiteMine 的启示是，离线评估不能只有：

- 22/22 checks
- Reviewer 总分
- citation count
- word count

必须拆成独立指标。

## 11. 根因分析

### 11.1 第一根因：一次 E2E 同时承担发现、设计和回归

当前循环接近：

```text
跑一道昂贵临床题
  -> 人工发现具体失败
  -> 直接加 Prompt 或正则
  -> 给该规则写字符串测试
  -> 再跑相近题
```

这个循环能快速修复一题，但会把最近失败放大成系统核心。

### 11.2 第二根因：没有稳定 error taxonomy

同一个“问题”可能属于完全不同层：

- 引用 ID 不存在
- source role 错误
- claim 超出 evidence
- temporal claim 过期
- 句子用了分号
- section 重复
- outline job 重叠

当前它们可能都变成：

- stop flag
- MAJOR
- D score 下降
- forced Revision

没有统一分类，执行器就会错配。

### 11.3 第三根因：source policy 和 core writing policy 混在一起

领域数据库接入后，来源知识不断追加到全局 `EVIDENCE_SOURCE_POLICY`。这会产生：

- 不相关题目的 prompt 噪声
- 规则竞争
- 角色 salience 漂移
- 未来每接一个数据库，所有角色 Prompt 都增长

这是一个可预见的架构补丁螺旋。

### 11.4 第四根因：测试验证文本存在，不验证行为

`scripts/test-dr-report-architecture.ts` 对防止 accidental deletion 很有用，但多数检查是：

- Prompt 是否包含某句话
- schema 是否接受某个 fixture
- 某个 helper 是否匹配字符串

这不能证明：

- 非临床题不会调用 FDA tool
- Agent 会对未知证据类型自主选择来源
- Revision 真正修复 D5
- 一个新 topic 不会被临床语言污染

### 11.5 第五根因：Reviewer 的输出没有成为控制数据

当前系统解析总分，却不解析具体 issue。这相当于：

- 用总成绩决定是否动手术
- 把诊断位置留在一封长邮件
- 让 Revision 再猜应该改哪里

结构化 issue ledger 解决的是 transport 和 authorization，不是把学术判断硬编码。

### 11.6 第六根因：Revision 没有独立价值验证

当前只检查 Revision 是否：

- 返回完整 section
- H2 匹配
- 引用 ID 存在

没有检查：

- Reviewer issue 是否关闭
- 正确段落是否改变
- 未授权段落是否改变
- citation claim 是否仍匹配
- 文风是否改善
- 重复是否真的减少

## 12. 候选目标架构

以下是调研后最值得讨论的候选，不是已批准方案。

### 12.1 Core Review Constitution

保留一个短、稳定、跨题型的核心规则集：

1. 明确回答用户问题，说明 scope 和 target system
2. 结构围绕 claim、tension、causal question 或 decision problem
3. 来源与 claim 所需 evidence form 匹配
4. 数值、因果和外推保持原始边界
5. 有冲突时比较方法与适用范围，证据不足时允许 Unknown
6. 每个主要论证有清晰 owner，报告只有一个 terminal close
7. factual claims 可溯源，citation 与 claim 邻接
8. 语言平实、紧凑、可读，遵守产品文风规则

Core 不包含任何数据库名称，也不枚举问题类型。

### 12.2 Source Policy Adapters

每种来源提供自己的：

- capability
- canonical identity
- citation semantics
- prohibited inference
- freshness rule
- tool instructions
- Reviewer checks

例如：

```text
Paper adapter
Registry adapter
Regulatory label adapter
Spontaneous report adapter
Dataset / benchmark adapter
Future source adapters
```

激活依据不是题型分类器，而是可观察状态：

- 用户明确点名来源
- handoff 已含该 kind
- Agent 调用了该工具并冻结了 snapshot
- 当前 claim 选择了该 source role

这样既不枚举所有题型，也不会让所有角色一直携带所有数据库规则。

### 12.3 Living Argument and Evidence Map

需要一个比自由文本 summary 稳定、又不回到 evidence preallocation 的中间产物。

候选字段：

```text
claim / question
target system
evidence form needed
supporting source IDs
contradicting source IDs
source-role caveats
unknowns
confidence
candidate argumentative owner
```

它不是正文计划，也不锁定 section evidence。Writer 仍可搜索并改变判断。它的作用是：

- 防止重要 contradiction 在 handoff 中丢失
- 让 outline 知道哪些 tension 有真实 evidence
- 让 Reviewer 比较“计划要回答什么”和“报告实际回答了什么”

原始 evidence 和完整 handoff 必须继续保留，不能用该 map 替代原始数据。

### 12.4 Writer 的 active context

当前把所有历史前文放进 Prompt，随后在 75% context 时做有损 compaction。候选方向是：

- 完整 section 和 evidence 永久存储
- 当前 Writer 默认获得 outline、argument map、上一节结尾和与当前 section 相关的 prior claims
- 提供 `read_draft_section` 或等价能力，按需读取任何完整前文
- 保留当前 evidence tools
- 不在工具层删除被判断为“不重要”的原文

这符合“数据先全收，Agent 按需用”，也比不可逆 summary 更安全。

### 12.5 Deterministic Diagnostics

代码层分成两类：

**真正不变量**

- citation ID 存在
- section 完整
- exact heading
- terminal marker
- typed reference 可 assembly
- explicitly requested source role 有 cite-ready evidence

**局部文风诊断**

- semicolon
- em dash
- banned words
- parentheses scope
- colon scope
- contraction
- known editorial artifact

文风诊断应输出：

```text
ruleId
exact range
matched text
mustFix
suggested local rewrite
scope
```

它应区分正文、表格、引用题名和 References metadata，避免把文献标题中的标点误报为 Writer 违规。

### 12.6 Semantic Reviewer Issue Ledger

Reviewer 仍可输出自然语言分析，但每个可执行问题同时有结构化控制字段：

```typescript
interface ReviewIssue {
  id: string;
  dimension: "coverage" | "synthesis" | "balance" | "accuracy" | "citation" | "organization" | "style";
  ruleId: string;
  severity: "critical" | "major" | "minor";
  mustFix: boolean;
  confidence: "high" | "medium" | "low";
  sectionId: string;
  paragraphId?: string;
  claim?: string;
  evidenceIds?: string[];
  relatedLocations?: string[];
  editScope: "character" | "sentence" | "paragraph" | "section" | "outline";
  problem: string;
  suggestedAction: string;
}
```

这里必须分开：

- `severity`：问题影响
- `mustFix`：是否阻止交付
- `editScope`：允许修改多少

一个 semicolon 可以是 `mustFix=true`、`severity=minor`、`editScope=character`。这正是当前 `MAJOR` 单轴无法表达的情况。

### 12.7 Revision Planner

Revision 不应该直接阅读所有 Reviewer 自由文本后自己决定范围。

Planner 应：

1. 合并同一根因的 issues
2. 先处理 code invariant 和局部 style diagnostics
3. 对语义 issue 选择最小 edit scope
4. 若超过四节，明确分批
5. 若 issue 是 outline-level conflict，只重构相关 section thesis，不重写全报告
6. 保留 before / after

### 12.8 Post-Revision Verifier

验证器至少检查：

- 每个 must-fix issue 是否 closed
- citation hygiene 是否仍通过
- factual claim 是否仍由同一 evidence 支持
- 未授权 section 是否保持不变
- style diagnostic 数量是否下降到零
- 新重复、新 overclaim 或新 source mismatch 是否出现

对语义 issue，Verifier 可只看：

- changed section
- 邻接 section
- Abstract
- terminal close
- 原 issue evidence

不必再次运行完整 26-step Reviewer。

### 12.9 Preserve-or-Revert at Section Level

OpenScholar 的结果表明，多轮 refinement 约 20% 时会因 over-editing 或 redundancy 变差。CiteMine 应保留：

- original section
- revised section
- issue closure result
- collateral damage result

若 Revision 没关闭问题或引入更严重问题，选择原 section。这里的 revert 是运行时选择原文本，不是 Git 回滚。

### 12.10 Research Method / Provenance Artifact

SANRA 要求描述检索。对 CiteMine 来说，不必强迫每份用户报告出现一个固定 Methods section。

更合适的形式是从 trace 自动生成独立 artifact：

- 检索日期
- 数据源
- query
- 筛选和 ingestion
- acquisition failures
- source limitations
- corpus summary

正文只在用户需要时引用该 artifact。这能提高透明度，又不污染每一种叙事结构。

## 13. 能力矩阵

| 方案                                                  | 事实与引用 | 综合与结构 | 精确文风   | 修订定位      | 旁损检测   | 跨题型        | 成本   |
| ----------------------------------------------------- | ---------- | ---------- | ---------- | ------------- | ---------- | ------------- | ------ |
| 当前单 Reviewer + 总分 + 自由文本                     | 中         | 中         | 弱         | 弱            | 无         | 中            | 高     |
| 继续追加 Prompt 和正则                                | 局部强     | 不稳定     | 局部中     | 弱            | 无         | 低            | 中     |
| 只做结构化 Reviewer                                   | 中至强     | 中至强     | 中         | 强            | 弱         | 取决于 rubric | 中至高 |
| 只做文风 scanner                                      | 无         | 无         | 强         | 强            | 可机械检查 | 高            | 低     |
| core policy + source adapters                         | 强         | 中至强     | 不直接处理 | 中            | 不直接处理 | 强            | 中     |
| scanner + issue ledger + targeted revision + verifier | 强         | 强         | 强         | 强            | 强         | 强            | 中至高 |
| 多 Reviewer jury                                      | 不保证     | 可能强     | 中         | 取决于 schema | 中         | 可能强        | 很高   |

当前证据最支持的不是多模型 jury，而是：

> core policy + source adapters + deterministic diagnostics + structured issue transport + post-revision verifier

它占据的独特能力格是，在保留开放语义判断的同时，稳定定位局部文风问题和修订旁损。

## 14. 跨题型评估设计

### 14.1 不能继续只跑相近临床题

下一组评估至少应覆盖：

1. 分子或细胞机制
2. 材料或工程 tradeoff
3. 计算方法与 benchmark
4. 临床比较，并显式要求 CT.gov / FDA / FAERS
5. 社科或理论框架竞争
6. 定性研究或政策问题
7. 稀疏、快速演化领域
8. 不属于 Prompt 已列举示例的新题

其中至少一半应是 held-out，不在 Prompt 示例和设计文档中出现。

### 14.2 先离线，再跑昂贵 E2E

现有报告和事件足以构建第一版离线集：

- CRISPR delivery
- mRNA / LNP
- self-cognition
- gender cognition
- tirzepatide / semaglutide
- 当前 semaglutide multi-source report

离线阶段可以测试：

- Prompt ablation
- Reviewer issue localization
- style scanner
- Revision closure
- before / after pairwise
- source policy activation

只有离线结果显示跨题型无明显回归，才需要新 full E2E。

### 14.3 人工植入错误

为了验证 Reviewer，不应只等自然错误出现。可以对真实报告复制本注入：

- 一条不存在 citation ID
- 一条 citation 支持相反结论
- 一个 target-system overreach
- 一个单来源 class-wide claim
- 一个 stale temporal claim
- 一个重复 endpoint tuple
- 一个合理但 unresolved contradiction
- 一组 semicolon、em dash、parenthetical aside
- 一个 source inventory section
- 一个故意缺少的 major perspective

每项错误有已知 location 和 expected disposition，才能测 Reviewer precision 和 recall。

### 14.4 指标必须分层

**Research / retrieval**

- major perspective recall
- primary-source recall
- source diversity by role
- irrelevant ingestion rate
- acquisition failure visibility

**Outline**

- section job overlap
- evidence-supported section ratio
- source-axis section count
- reader journey
- scope match

**Draft**

- claim coverage
- synthesis depth
- contradiction calibration
- citation precision / recall
- target-system fit
- redundancy
- style diagnostics

**Reviewer**

- issue precision
- issue recall
- location accuracy
- severity calibration
- must-fix calibration
- false positive rewrite pressure

**Revision**

- issue closure rate
- collateral damage rate
- unchanged-section preservation
- citation regression
- style regression
- word-count inflation

**End-to-end**

- blind human pairwise preference
- factuality
- usefulness for a smart newcomer
- cost
- latency
- failure-to-deliver rate

### 14.5 不用单一总分决定方向

建议保留至少三种视图：

1. hard invariant pass / fail
2. per-dimension quality scores
3. issue-level trace

总分可以用于趋势图，不能替代错误分析。

## 15. 建议的讨论顺序

本次报告不请求立即批准整套架构。下一轮讨论建议依次回答：

1. 是否同意将当前领域证据基础设施全部保留。
2. 是否同意将两个 topic-specific semantic regex 从全局 fatal gate 移出。
3. 是否同意文风规则保留，但改成独立 `mustFix + local scope` 诊断。
4. 是否同意将 `EVIDENCE_SOURCE_POLICY` 拆成 core 和按需 source adapter。
5. 是否先只实施 issue ledger 和 post-revision verifier 的最小版本。
6. 是否以当前六份历史报告构建离线 regression bank，再决定新 E2E。

## 16. 若批准后的最小实施顺序

这只是候选次序，不代表已经授权。

### Phase A：清理明显前提漂移

- 手工移除 topic-specific fatal gate
- 修复 D5=1 强制 Revision 的控制流矛盾
- 统一括号规则
- 统一 evidence block 与段落闭环规则
- 统一 callback 与 section independence 规则

### Phase B：稳定问题传输

- Reviewer 输出 issue ledger
- 自由文本保留为 rationale
- Revision 按 issue ID 和 edit scope 工作
- 事件持久化 issue status

### Phase C：可靠执行文风规则

- 小型 deterministic scanner
- 精确位置
- 正文 scope
- 引用和 metadata 例外
- 最小局部修复

### Phase D：修订后验证

- must-fix closure
- citation regression
- unauthorized changes
- before / after section selection

### Phase E：Prompt 与来源模块化

- core review constitution
- source policy adapters
- active constraint injection
- 删除重复和冲突指令

### Phase F：跨题型验证

- offline regression bank
- held-out topics
- 人工植入错误
- 最后才运行新的 expensive E2E

## 17. 本次审计的明确边界

本报告没有：

- 修改 `Prompts.ts`
- 修改 `Writer.ts`
- 修改 Reviewer 或 Revision
- 修改任何模型配置
- 修改 max token
- 改动 DeepSeek 官方 V4、SiliconFlow embedding 或 reranker
- 安装 Vale、textlint 或其他库
- 使用 Git 回滚
- 发起新的付费 E2E

如果后续实施，所有需要撤销的修改都应按具体函数和规则手工编辑，避免覆盖领域数据库、S2 provider、前端和恢复机制等其他未提交工作。

## 18. 参考资料

### 本地设计与评估

- [DR quality master plan](../plans/2026-03-28-dr-quality-master-plan.md)
- [Writer pipeline redesign](../plans/2026-04-28-writer-pipeline-redesign.md)
- [DR evaluation report](../plans/2026-04-27-dr-evaluation-report.md)
- [Writer context bloat analysis](../plans/2026-05-07-writer-context-bloat-analysis.md)
- [Writing quality pipeline design](../plans/2026-05-11-dr-writing-quality-pipeline-design.md)
- [Self-cognition E2E](../plans/2026-06-22-dr-evaluation-self-cognition.md)
- [Gender cognition E2E](../plans/2026-06-23-dr-evaluation-mimo-gender.md)
- [DR information architecture and provenance](../plans/2026-07-23-dr-report-information-architecture-and-provenance.md)
- [Reviewer / validation / revision architecture note](./2026-07-24-llm-review-validation-revision-architecture.md)

### 外部综述质量与编辑实践

- [SANRA scale](https://link.springer.com/article/10.1186/s41073-019-0064-8)
- [How to write an excellent Review article](https://www.nature.com/articles/s44222-024-00256-4)
- [Reviewing a review](https://www.nature.com/articles/s44159-023-00263-z)
- [How to write a superb literature review](https://www.nature.com/articles/d41586-020-03422-x)

### 科学检索与综合系统

- [STORM](https://aclanthology.org/2024.naacl-long.347/)
- [OpenScholar](https://www.nature.com/articles/s41586-025-10072-4)
- [PaperQA2](https://arxiv.org/abs/2409.13740)
- [TTD-DR](https://research.google/blog/deep-researcher-with-test-time-diffusion/)
- [LongWriter / AgentWrite](https://arxiv.org/abs/2408.07055)

### Deep Research 评估

- [DeepResearch Bench](https://arxiv.org/abs/2506.11763)
- [ReportBench](https://arxiv.org/abs/2508.15804)
- [LiveResearchBench](https://livedeepresearch.github.io/)

### Reviewer 与 Revision

- [Self-bias in self-refinement](https://arxiv.org/abs/2402.11436)
- [CRITIC](https://arxiv.org/abs/2305.11738)
- [A Critical Survey on Self-Correction](https://aclanthology.org/2024.tacl-1.78/)
- [LLMs cannot find reasoning errors, but can correct them given the error location](https://aclanthology.org/2024.findings-acl.826/)
- [Anthropic: Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- [OpenAI: How evals drive the next chapter in AI](https://openai.com/index/evals-drive-next-chapter-of-ai/)
- [Hamel Husain: Using LLM-as-a-Judge for Evaluation](https://hamel.dev/blog/posts/llm-judge/index.html)
