# DR Reviewer、校验与 Revision 架构调研

> 日期：2026-07-24
> 阶段：Research，尚未批准实施
> 范围：Reviewer、写作文风规则、代码校验、Revision handoff、修订后验证
> 不在本轮范围：改变生产模型、max token、provider 配置、删除既有写作规则

## 1. 结论先行

当前问题不是“写作规则太严格”，也不是“禁词、禁分号、禁破折号、括号限制不重要”。这些规则来自用户对真实 RP 文本的多轮修改，是 CiteMine 写作质量的产品标准。它们应当保留，并且应当能够要求 Writer 修复。

真正的问题是三个不同概念被压进了同一个 `MAJOR/MINOR` 轴：

1. 规则是否必须遵守
2. 问题对报告质量的影响有多大
3. Revision 被授权修改多大的范围

例如，分号违规可以是 `MUST_FIX`，但通常只需要修改一个字符或一句话。它不等于“报告存在 MAJOR 语义缺陷”，更不应自动授权重写四个 section。把这三个概念拆开，才能同时保住可读性规则和局部、保守的 Revision。

外部调研与本地证据共同支持一个分层方向：

1. 代码只强制真正可判定的结构不变量
2. 确定性文风规则输出精确到字符或句子的诊断
3. LLM Reviewer 负责事实、证据、综合、平衡等语义判断，并输出结构化 issue ledger
4. Revision 只接收获准修复的问题和明确位置
5. 修订后由独立 verifier 检查“问题是否修好”和“是否引入旁损”

这只是当前证据最支持的候选架构，不是已经批准的实施方案。新增 Vale、textlint、多模型 jury 或任何新依赖都需要先过能力矩阵和真实需求检查。

## 2. 研究问题与约束框

本轮不是抽象讨论“怎样让 LLM 写得更好”，而是回答以下具体问题：

1. 怎样保留并可靠执行 Writer 的关键可读性规则
2. 怎样防止 Reviewer 把局部文风问题升级为无关的大范围重写
3. 怎样让 Reviewer 的判断真正进入 Revision，而不是在自由文本 handoff 中丢失位置和范围
4. 怎样验证 Revision 确实修复了问题，没有制造新的引用、事实或结构错误
5. 怎样避免针对单一药物安全问题过拟合，使方案可迁移到机制、方法学、工程、政策等题型
6. 怎样在当前 Reviewer 已经较慢、较贵的条件下控制新增成本

硬约束如下：

- 保留禁词、禁分号、禁破折号、括号限制及其真实语义例外
- 不用 Git 回滚覆盖现有工作
- 不把 topic-specific 正则继续扩展成通用语义门禁
- 不改变用户指定的 DeepSeek 官方 V4、SiliconFlow embedding 和 reranker 配置
- 不通过偷偷缩短 max token、减少步骤或降级模型来掩盖成本
- 先调研、讨论方案，再实施
- 任何新依赖先证明它占据现有方案没有覆盖的能力格

## 3. 本地审计证据

### 3.1 写作规则的来源不是任意审美

`docs/plans/2026-05-11-dr-writing-quality-pipeline-design.md` 记录了这些规则的来源。它们来自用户对 RP 实际修改的总结，并经过“哪些规则适用于 DR”的逐项讨论。该文档明确认为以下规则与文体类型无关，适用于 DR：

- 词汇和 AI 高频套话
- 标点
- 句式
- 修饰语
- 引用密度和引用匹配

历史任务也反复确认，目标是降低阅读难度、改善节奏和论证可读性，不是为了追求一个抽象的“AI 检测器分数”。因此，本轮不能把这些规则简单降级为可忽略的偏好。

### 3.2 当前控制流存在直接矛盾

当前 Reviewer rubric 的基本设计是：

- D5=0 表示 pervasive AI-style patterns，并被定义为 MAJOR
- D5=1 表示 scattered issues
- D5=2 表示自然、专业

Revision prompt 又规定：

- 只修 CRITICAL 和 MAJOR
- 忽略 MINOR
- 最多修改四个 section
- 未发现 CRITICAL 或 MAJOR 时允许 `NO_REVISIONS`

但 `Writer.ts` 当前把任意维度 `score <= 1` 都变成强制 Revision。这意味着 D5=1 虽然只是 scattered issues，代码仍禁止 `NO_REVISIONS`。代码使用“维度总分”代替“具体问题的 severity”来授权修改，造成了规则含义漂移。

更关键的是，当前代码只机器解析 D1 至 D5 分数和 CRITICAL 数量。Reviewer 在自由文本中输出的 `Section`、`Paragraph`、`Severity`、`Problem`、`Suggestion` 并未成为可靠的结构化控制数据。因此 prompt 虽然要求“只修改被指出的位置”，代码无法确认 Revision 是否真的遵守。

### 3.3 最新 E2E 暴露了 handoff 定位漂移

最新运行的 Reviewer 给出：

- D1=1
- D2=2
- D3=1
- D4=1
- D5=1
- CRITICAL count=0

其中 D5 issue 被标为 MAJOR，标题位置写 `Sections 1, 3, 7, 8`，问题正文又提到 Section 4。随后 Revision 的 TODO 却声称“D5 fixes applied across sections 6, 7, 8”。

这不是某个形容词该不该删的争议，而是 Reviewer 到 Revision 之间的问题身份和位置没有稳定传输。自由文本同时承载诊断、排序、授权和执行计划，模型在复述时改变了 section 集合。

对应材料：

- `data/dr-resume-report-2026-07-24-07-08.md`
- `data/dr-resume-events-2026-07-24-07-08.json`

### 3.4 Revision 缺少语义 re-review

历史任务中已经出现过 Reviewer 指出问题后，Revision 引入新的虚构 ctx ID，并保留或制造关键事实问题的案例。当前 Revision 后主要运行 H2、引用 ID、终止标记等确定性检查，没有再次检查事实支持、问题闭环和旁损。

这说明“Reviewer 指出了正确问题”与“Revision 正确修复了它”是两个不同任务。只验证格式完整，不能证明语义修订成功。

### 3.5 代码和 prompt 的职责已经前提漂移

项目在 `docs/plans/2026-07-23-dr-report-information-architecture-and-provenance.md` 中明确设定：

- 代码强制二值结构不变量
- Prompt 和 Reviewer 判断语义质量
- 不增加 semantic regex fatal gate

但当前 `Writer.ts` 已出现以 suicidality、self-harm、depression、监管状态和 label class scope 为中心的英文语义正则，并可触发 fatal failure。它们来自真实失败，但已把一次题目的语义修复固化为跨题型硬门禁。

这正是用户担心的过拟合。问题不是正则技术本身，而是题目相关的语义判断被放到了通用代码层。

### 3.6 prompt 体积和重复增加了规则失守风险

本轮静态测量显示，多个角色都携带很大的 instruction block。Writer 和 Reviewer 尤其明显。`EVIDENCE_SOURCE_POLICY` 约 11K 字符，并在多个角色中重复。Writer prompt 中出现大量 `must`、`never`、`critical`、`major` 等命令和严重度词。

这不证明“prompt 越长一定越差”，但说明简单再加一轮警告不是低风险方案。模型需要同时记住来源层级、引用映射、section ownership、矛盾裁决、文风、结构、修订范围和多类领域数据库规则。规则之间也可能发生冲突，例如“总要给出 2 至 3 个解释”与“证据不足时保持未决”。

## 4. 外部实践与访谈观点

### 4.1 Anthropic 的实践

Anthropic 在 [Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) 中给出的组合原则是：

- 能用确定性 grader 就用确定性 grader
- 需要语义理解时使用 LLM grader
- 用人类专家校准主观 grader
- 多组件任务使用清晰的分维度 rubric，并优先让不同 judge 隔离评估不同维度
- 给 judge `Unknown` 出口，避免证据不足时强行裁决
- 同时保留质量能力集和回归集
- 不能只看总分，需要阅读轨迹和失败样例

Descript 的经验尤其贴近本项目。他们把成功拆成“不破坏现有内容”“完成用户要求”“质量足够好”，最初人工评审，后来引入 LLM grader，但继续定期用人类校准，并将质量 benchmark 与 regression suite 分开。

对 CiteMine 的启示是，Revision 的“不引入旁损”应成为独立维度，而不是默认相信修订模型。

### 4.2 OpenAI 的实践

OpenAI 在 [How evals drive the next chapter in AI for businesses](https://openai.com/index/evals-drive-next-chapter-of-ai/) 中建议先人工查看约 50 至 100 个真实输出，形成错误分类，再建立持续更新的 golden set。文章还提醒，rubric 可能过度奖励表面要求，反而损害真正目标。

[GDPval](https://openai.com/index/gdpval/) 使用详细 rubric 和行业专家盲评，同时明确说明自动 grader 仍不足以替代专家。

对本项目的启示是，不能先设计一个看起来完整的 schema，再假设它代表用户品味。错误分类应从现有 E2E、用户实际修改和跨题型样例中长出来。

### 4.3 Hamel Husain 与 Shreya Shankar 的从业经验

Hamel Husain 在 [Using LLM-as-a-Judge For Evaluation](https://hamel.dev/blog/posts/llm-judge/index.html) 中总结了 30 多个实施案例，强调：

- 先找到真正负责产品质量的 domain expert
- 先做真实样例的 pass/fail 判断和 critique
- 再逐步让 judge 与专家判断收敛
- 通用的“相关性、连贯性、帮助性”指标通常不够
- 必要时为不同失败类型建立更窄的 judge

Hamel 与 Shreya 的[访谈式 masterclass](https://www.aakashg.com/hamel-shreya-ai-evals-step-by-step/)反复强调，最初的 error analysis 不能外包给 LLM。模型能发现通用问题，却不知道某个产品真正不能接受什么。领域专家必须阅读真实 trace，再让模型协助扩展和自动化。

这与本项目历史非常一致。用户已经通过 RP 修订和 DR E2E 承担了 principal domain expert 的角色。我们的任务不是用通用写作 rubric 覆盖这些判断，而是把它们转成可校准、可回归的产品标准。

### 4.4 Chip Huyen 与 Eugene Yan 的补充

Chip Huyen 在对 AI engineering 常见失误的总结中主张，AI judge 不能成为唯一证据，需要持续抽样人工复核，并检查 judge 与人工判断是否相关。

Eugene Yan 对 LLM evaluator 的综述指出：

- 客观任务适合直接或二值判断
- 主观偏好中 pairwise 有时比绝对打分稳定
- position、verbosity 和 self-enhancement bias 会影响判断

这里不能直接推出“生产中应改成 pairwise”。Pairwise 也有自身偏差和双倍生成成本。更稳妥的用途是离线比较两个候选版本，或在 prompt ablation 中辅助人工判断，而不是让它成为每次 DR 的必要步骤。

## 5. 学术证据

### 5.1 单一 LLM judge 并不等于可靠裁判

- [G-Eval](https://aclanthology.org/2023.emnlp-main.153/) 显示，分步骤推理和 form-filling 能提高与人工判断的相关性，但并未消除模型偏差。
- [MT-Bench and Chatbot Arena](https://arxiv.org/abs/2306.05685) 在特定开放问答设置中得到较高的人类一致性，同时也观察到 position、verbosity 和 self-enhancement bias。
- [Who Validates the Validators?](https://arxiv.org/abs/2404.12272) 提出用一部分人工标签选择和校准 evaluator，并指出 criteria drift 风险。
- [Finding Blind Spots in Evaluator LLMs](https://aclanthology.org/2024.emnlp-main.911/) 对 22 类、2400 个扰动进行测试，发现 evaluator 平均漏掉超过一半的质量下降，reference-based evaluation 更可靠。
- [Justice or Prejudice?](https://proceedings.iclr.cc/paper_files/paper/2025/hash/fdca08d371e4b6c031397909e20043bd-Abstract-Conference.html) 系统整理了 12 类 judge bias。

因此，结构化输出能提高可解析性，却不能自动提高判断正确性。它解决的是 transport，不是 truth。

### 5.2 风格和事实必须分维度

[Style Over Substance](https://aclanthology.org/2025.coling-main.21/) 发现，LLM evaluator 会因语言流畅度、长度和风格特征而对有事实错误的答案给出偏高偏好。作者建议把多个质量维度独立评估，而不是压成一个总体偏好。

这对当前 D5 问题有直接意义。风格规则必须保留，但 Reviewer 不应把风格印象混入 D1 事实支持、D3 谨慎性或 D4 引用完整性。反过来，也不能因为事实正确就允许报告持续违反可读性规则。两者都重要，但需要不同诊断和不同修复范围。

### 5.3 Revision 的难点首先是找对位置

[LLMs cannot find reasoning errors, but can correct them given the error location](https://aclanthology.org/2024.findings-acl.826/) 发现，模型定位错误的能力显著弱于在已知位置后进行修正的能力。

[GEE! Grammar Error Explanation](https://aclanthology.org/2024.findings-naacl.49/) 也发现，直接要求 GPT-4 解释所有语法错误时遗漏严重。将任务拆成“原子编辑提取”再“解释编辑”后，检测和解释效果明显改善。

这两项证据都支持一个低风险原则：Reviewer 应先产生稳定、原子的 issue 和位置，Revision 不应再次从长篇自由文本中猜测问题在哪里。

### 5.4 自我修订的证据是分裂的

- [Self-Refine](https://papers.neurips.cc/paper_files/paper/2023/hash/91edff07232fb1b55a505a9e9f6c0ff3-Abstract-Conference.html) 在七类任务中报告同模型反馈和迭代修订的平均提升，说明 feedback-revision 循环有价值。
- [Large Language Models Cannot Self-Correct Reasoning Yet](https://proceedings.iclr.cc/paper_files/paper/2024/hash/8b4add8b0aa8749d80a34ca5d941c355-Abstract-Conference.html) 发现，在没有外部反馈的情况下，自我修正可能降低推理质量。
- [CRITIC](https://arxiv.org/abs/2305.11738) 强调工具和外部证据对可靠修订的重要性。
- [A Critical Survey on Self-Correction](https://aclanthology.org/2024.tacl-1.78/) 的总体判断是，纯 prompted self-feedback 的可靠性有限，外部、可验证反馈更有效。

合理综合不是“Revision 无用”，而是 Revision 必须收到外部定位、证据和明确授权，并在完成后再次验证。

### 5.5 指令数量和位置会影响遵循

- [Lost in the Middle](https://aclanthology.org/2024.tacl-1.9/) 说明模型对长上下文中部信息的利用显著下降。
- [ManyIFEval](https://arxiv.org/abs/2509.21051) 观察到同时指令数量增加时遵循率下降。
- [MMMT-IF](https://research.google/pubs/mmmt-if-a-challenging-multi-modal-multi-turn-instruction-following-foundation-model-benchmark/) 报告在末尾重新呈现当前适用指令可显著提高遵循率。
- [MultiChallenge](https://arxiv.org/abs/2501.17399) 表明现实多轮环境中的约束保持仍是前沿模型的明显弱点。

这些结果不支持“把 prompt 全砍短”。它们支持按阶段只提供当前角色和当前动作所需的 active constraints，并用消融实验确认哪些重复是必要提醒，哪些只是噪声。

## 6. 诊断工具和标准能提供什么

### 6.1 SARIF

[SARIF 2.1](https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html) 为静态分析结果定义了成熟的诊断模型，包括：

- 稳定 `ruleId`
- `level`
- 精确 location
- related locations
- fix
- fingerprint 和跨版本 baseline

它的价值不在于让 CiteMine 输出完整 SARIF，而在于证明“规则身份、严重度、位置、修复建议和跨版本关联”应是不同字段。

### 6.2 Language Server Protocol

[LSP Diagnostic](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.18/specification/) 使用 `range`、`severity`、`code`、`source`、`message`、`relatedInformation` 和可传给 code action 的 `data`。它同样把“发现问题”和“如何修”分开。

### 6.3 Vale 与 textlint

[Vale](https://vale.sh/docs/styles) 支持 existence、substitution、occurrence、repetition、consistency、conditional、metric 和 script 等规则类型，也支持 suggestion、warning、error、scope 和 fix。

[textlint](https://textlint.org/docs/rule-fixable.html) 能在 Node 生态中报告精确 range，并强调 fix 应尽可能小，一个 message 对应一个 fix。

但它们不是自动答案：

- Vale 引入独立二进制、配置语言和分发成本
- textlint 更贴近现有 TypeScript/Node 栈，但复杂括号例外和学术语义仍可能需要自定义规则
- 当前项目只有一组有限、明确的核心风格规则，自写小型 scanner 可能更简单
- 若未来规则集、语言和编辑器集成迅速扩张，成熟工具的独占能力才会显现

因此，本轮只借鉴诊断模型，不决定安装哪一个库。

## 7. 能力矩阵

| 方案 | 精确风格违规 | 事实与证据 | 跨节综合 | 修订定位 | 可复现性 | 生产成本 | 校准负担 | 跨题型 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A. 当前单一 Reviewer、总分加自由文本 | 弱 | 中 | 中 | 弱 | 低 | 高 | 隐性且高 | 中 |
| B. 仅确定性文风 scanner | 强 | 无 | 无 | 强 | 高 | 低 | 低 | 风格规则内高 |
| C. 单一结构化 LLM issue ledger | 中 | 中至强 | 中至强 | 中至强 | 中 | 中至高 | 高 | 取决于 rubric |
| D. scanner + 分维度语义 judge + verifier | 强 | 强 | 强 | 强 | 中至高 | 中至高 | 中至高 | 高 |
| E. 多模型 jury | 中 | 强但非保证 | 强但非保证 | 取决于 schema | 中 | 很高 | 很高 | 高 |
| F. 全人工专家审核 | 强 | 强 | 强 | 强 | 取决于标注纪律 | 很高且慢 | 人工训练 | 高 |

当前能力矩阵显示，D 的独占格是同时覆盖：

- 确定性风格规则
- 开放语义判断
- 精确修订范围
- 修订后旁损检查

这使它成为最值得实验的候选，但不等于应一次性完整实施。最小验证可以只做 issue transport 和局部 verifier，再决定是否拆分 Reviewer。

多模型 jury 没有明显的生产独占格。它更适合离线校准、争议样例或模型选择，而不是每次 DR 默认执行。当前单次 Reviewer 已约 221 秒、约 184 万 input tokens、估算成本约 0.81 美元，再并行增加 judge 需要明确收益证据。

## 8. 候选策略

### 8.1 方案一：只修当前分数门槛

做法：

- 让 D5=1 不再自动强制 Revision
- 仅 D5=0 触发 report-level MAJOR
- 保持 Reviewer 自由文本和现有 Revision

优点：

- 改动小
- 能消除最直接的 D5=1 控制流矛盾

缺点：

- 分号、破折号等必须修的局部问题可能被漏过
- issue 位置仍会在 Reviewer 到 Revision 之间漂移
- 没有修订后语义验证
- 仍以维度总分代替具体问题

判断：适合止血，不解决根因。

### 8.2 方案二：单一 Reviewer 改成结构化 issue ledger

做法：

- 保留一个 Reviewer
- 每个 issue 输出稳定 ID、rule、dimension、severity、mustFix、location、editScope、evidence、suggestion、confidence
- Revision 只接收筛选后的 issue

优点：

- 直接修复 handoff 丢失
- 不需要新增一次 judge 调用
- 容易记录问题闭环

缺点：

- 一个 Reviewer 仍同时做风格、事实、引用、综合、结构等任务
- 结构化输出不能消除误判
- prompt 仍大，维度之间仍会互相污染

判断：是有价值的最小架构改进，也可能是分层方案的第一步。

### 8.3 方案三：分层混合 cascade

候选流程：

1. `Invariant Gate` 检查 H2、引用 ID、终止标记等二值事实
2. `Style Diagnostics` 检查禁词、分号、破折号、括号等规则，并给出精确位置
3. `Semantic Review` 分维度检查事实支持、来源角色、综合、平衡和矛盾裁决
4. `Revision Planner` 根据 `mustFix`、severity、confidence 和 editScope 选择最小修改
5. `Revision` 只收到问题、证据和获准位置
6. `Post-Revision Verifier` 检查 issue closure、引用卫生和未授权范围是否改变

优点：

- 最符合外部实践和当前失败证据
- 能保留严格风格规则，同时限制修改范围
- 能测量每一层的误报、漏报和成本
- 可按跨题型 regression bank 独立演进

缺点：

- 架构和测试工作量最大
- 如果一次性铺开，容易形成新一轮复杂度
- semantic judge 和 verifier 仍需人工校准

判断：最有前景，但应分阶段验证，不应一次大重构。

### 8.4 方案四：多模型 jury

[Replacing Judges with Juries](https://arxiv.org/abs/2404.18796) 报告在其测试中，多样化的小模型 panel 可以超过单一大 judge，并降低成本。

但该结论不能直接搬到 CiteMine。这里的 Reviewer 有大量项目专属来源语义、引用映射和 section ownership 规则。多个未校准 judge 可能只是把多个偏差投票平均。

候选用途：

- 离线比较 DeepSeek V4 与其他 judge 对同一 golden set 的一致性
- 对人工争议样例做辅助分析
- 评估 rubric 是否诱发共同偏差

判断：暂不作为生产默认路径。

## 9. 推荐讨论的诊断数据模型

以下字段用于表达概念拆分，不代表最终 TypeScript schema：

```text
issueId
ruleId
dimension
impactSeverity       # critical / major / minor
obligation           # must_fix / should_fix / observe
confidence           # high / medium / low / unknown
location             # sectionId + paragraph + exact span
relatedLocations
editScope            # span / sentence / paragraph / section / outline
evidenceRefs
problem
suggestedAction
verificationMethod
```

其中最关键的是：

- `obligation` 表示是否必须修
- `impactSeverity` 表示问题对内容质量的影响
- `editScope` 表示允许修改多大范围

示例：

```text
ruleId: STYLE.NO_SEMICOLON
impactSeverity: minor
obligation: must_fix
editScope: sentence
```

这不会降低禁分号规则的重要性。它明确要求修复，同时阻止它被误解为整篇报告的 MAJOR 语义故障。

另一个例子：

```text
ruleId: EVIDENCE.FABRICATED_CITATION
impactSeverity: critical
obligation: must_fix
editScope: paragraph
verificationMethod: citation-registry + source entailment
```

即使影响是 CRITICAL，也不必默认重写整篇。修订范围应由问题位置决定，而不是由 severity 自动放大。

## 10. 不过拟合的实验设计

### 10.1 从真实失败建立错误分类

先从现有 E2E、历史任务和用户修改中抽取真实错误，不先发明完整 taxonomy。初始类别至少包括：

- 禁词、分号、破折号、括号误用
- 正确使用技术词或缩写括号，不应触发
- 引用 ID 不存在
- 引用存在但不能支持 claim
- 单一权威来源已经足够，不应强行要求“多来源”
- 证据不足时正确保持未决，不应强迫 2 至 3 个猜测
- 合法 callback 与 same-job replay
- registry status 与 published outcome 角色混淆
- Reviewer 定位正确但 Revision 修改了错误 section
- Revision 修好原问题但引入新事实或引用错误
- 完全合格报告，应允许零修改

### 10.2 题型分层

测试集不能只来自当前药物安全题。至少覆盖：

- 药物安全与监管
- 分子机制和递送系统
- 临床疗效比较
- 方法学或 benchmark
- 工程系统与架构
- 新兴领域、证据稀疏问题
- 用户明确要求 trial 或 FDA 的问题
- 用户未要求任何领域数据库的问题

每类都要同时有 should-trigger 和 should-not-trigger 样例，避免只测错误注入。

### 10.3 评价指标

对每类 issue 分开测：

- precision
- recall
- false rewrite rate
- `NO_REVISIONS` 的正确率
- location accuracy
- issue closure rate
- collateral regression rate
- 修改字符数、句子数和 section 数
- 新增或丢失的引用数量
- factual support 前后变化
- 运行时间、input/output token 和成本

总分只能作为展示，不作为唯一发布门槛。尤其要单独关注两类代价不对称的错误：

- 漏掉虚构事实或引用
- 对合格文本做无关重写

### 10.4 prompt 消融

不要凭感觉删 prompt。使用固定测试集，每次只改变一组指令：

1. 当前完整 prompt
2. 去除重复 source policy，只保留当前角色所需部分
3. 把 active constraints 放在 Revision 输入末尾
4. 风格诊断从 semantic Reviewer 中拆出
5. 给 semantic Reviewer `Unknown` 出口
6. 将 D1 至 D5 分开评估

每个条件运行多次，比较稳定性、误报、漏报和成本。若某组精简只降低 token，却增加关键错误，则不能合并。

### 10.5 人工校准

用户是当前 principal domain expert。建议先人工裁决一批真实样例，再逐步扩展到约 50 至 100 个输出，形成 living golden set。对每个 judge 至少测：

- 与人工标签的一致性
- 各问题类型的 precision 和 recall
- `Unknown` 使用是否合理
- 模型或 prompt 更换后的 criteria drift

自动 judge 只能在这些数据上证明足够可靠后进入强制控制流。

## 11. 仍需讨论的关键问题

1. 文风规则是否全部进入确定性 diagnostics，还是只有禁词、分号、破折号进入，括号和形容词堆叠仍交给语义 Reviewer
2. `must_fix` 是否足以表达用户的关键规则，还是需要单独的产品 policy tier
3. Revision 最小原子应是 span、sentence、paragraph 还是沿用 section-atomic 输出
4. 修订后 verifier 应只核对被修改区域，还是也抽查引用和主要结论
5. D1 至 D5 是否继续保留为观测指标，而不再直接驱动 Revision
6. “出现矛盾时总要给出 2 至 3 个解释”是否应改为 evidence-contingent，在证据不足时允许明确未决
7. 是否先做结构化 issue ledger 的最小实验，再决定要不要拆分 Reviewer
8. Vale、textlint 和自写 scanner 哪一个真正占据独占能力格

## 12. 当前推荐的最小研究序列

在进入实施前，建议按以下顺序讨论和验证：

1. 先确认三轴模型，即 `obligation`、`impactSeverity`、`editScope`
2. 从最新 E2E 手工标注 10 至 20 个 issue，验证结构化 ledger 能否无损表达
3. 用当前 Reviewer 输出和人工标签做一次离线 replay，不跑新的完整 DR
4. 比较当前自由文本 handoff 与结构化 handoff 的定位准确率
5. 只在结果支持后，讨论生产 schema 和 Revision planner
6. 最后才讨论是否拆分 Reviewer、增加 verifier 或引入第三方 lint 库

这个序列先验证最关键的根因，也避免一次性引入完整 cascade 后无法判断是哪一层产生收益。

## 13. 信息来源

### 项目材料

- `docs/plans/2026-05-11-dr-writing-quality-pipeline-design.md`
- `docs/plans/2026-07-23-dr-report-information-architecture-and-provenance.md`
- `data/dr-resume-report-2026-07-24-07-08.md`
- `data/dr-resume-events-2026-07-24-07-08.json`
- `src/Services/Query/DeepResearch/Prompts.ts`
- `src/Services/Query/DeepResearch/Writer.ts`

### 官方和从业实践

- [Anthropic, Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- [OpenAI, How evals drive the next chapter in AI for businesses](https://openai.com/index/evals-drive-next-chapter-of-ai/)
- [OpenAI, GDPval](https://openai.com/index/gdpval/)
- [Hamel Husain, Using LLM-as-a-Judge For Evaluation](https://hamel.dev/blog/posts/llm-judge/index.html)
- [Hamel Husain and Shreya Shankar, AI Evals Step-by-Step](https://www.aakashg.com/hamel-shreya-ai-evals-step-by-step/)
- [Chip Huyen, Common Pitfalls When Building Generative AI Applications](https://huyenchip.com/2025/01/16/ai-engineering-pitfalls.html)
- [Eugene Yan, Evaluating the Effectiveness of LLM-Evaluators](https://eugeneyan.com/writing/llm-evaluators/)

### 论文

- [G-Eval](https://aclanthology.org/2023.emnlp-main.153/)
- [MT-Bench and Chatbot Arena](https://arxiv.org/abs/2306.05685)
- [Who Validates the Validators?](https://arxiv.org/abs/2404.12272)
- [Finding Blind Spots in Evaluator LLMs](https://aclanthology.org/2024.emnlp-main.911/)
- [Style Over Substance](https://aclanthology.org/2025.coling-main.21/)
- [Justice or Prejudice?](https://proceedings.iclr.cc/paper_files/paper/2025/hash/fdca08d371e4b6c031397909e20043bd-Abstract-Conference.html)
- [Replacing Judges with Juries](https://arxiv.org/abs/2404.18796)
- [Self-Refine](https://papers.neurips.cc/paper_files/paper/2023/hash/91edff07232fb1b55a505a9e9f6c0ff3-Abstract-Conference.html)
- [Large Language Models Cannot Self-Correct Reasoning Yet](https://proceedings.iclr.cc/paper_files/paper/2024/hash/8b4add8b0aa8749d80a34ca5d941c355-Abstract-Conference.html)
- [CRITIC](https://arxiv.org/abs/2305.11738)
- [LLMs cannot find reasoning errors, but can correct them given the error location](https://aclanthology.org/2024.findings-acl.826/)
- [A Critical Survey on Self-Correction](https://aclanthology.org/2024.tacl-1.78/)
- [GEE! Grammar Error Explanation](https://aclanthology.org/2024.findings-naacl.49/)
- [Lost in the Middle](https://aclanthology.org/2024.tacl-1.9/)
- [ManyIFEval](https://arxiv.org/abs/2509.21051)
- [MMMT-IF](https://research.google/pubs/mmmt-if-a-challenging-multi-modal-multi-turn-instruction-following-foundation-model-benchmark/)
- [MultiChallenge](https://arxiv.org/abs/2501.17399)

### 诊断标准与工具

- [OASIS SARIF 2.1](https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html)
- [Language Server Protocol 3.18](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.18/specification/)
- [Vale styles](https://vale.sh/docs/styles)
- [textlint fixable rules](https://textlint.org/docs/rule-fixable.html)
