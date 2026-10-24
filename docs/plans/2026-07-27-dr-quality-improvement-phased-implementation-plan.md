# DR 综述质量改进分阶段实施计划

> 日期：2026-07-27
>
> 状态：实施方案完成，尚未开始修改生产代码
>
> 2026-10-24 进展：Phase 4 已实施（`d02ee98`、`c4bf372`、`d0411d9`），按用户要求 disposition 只读不强制，四节预算推迟的已接受 issue 走第二轮修订；Phase 2 以简化形式实施（`b8c6ac1`：核心证据规则常驻 + 登记库、监管库、数据库层在问题点名或本轮已有记录时注入，未做逐来源 adapter）。Phase 1、3 未做。见 [修复追踪](2026-10-24-dr-fix-tracker.md)
>
> 上游决策：[DR 综述质量综合调研与讨论稿](../research/2026-07-25-dr-quality-consolidated-discussion.md)
>
> 适用范围：Deep Research 的 Writer 证据读取、证据来源 Prompt、Evaluator 充分性表达、Reviewer 到 Revision 接口

## 1. 计划结论

保留当前已经通过真实 E2E 验证的 staged workflow：

1. Coordinator 分解问题
2. 多个 Researcher 并行收集证据
3. Evaluator 复核覆盖、冲突和来源缺口
4. Outline Planner 生成固定 Outline
5. Writer 顺序写作
6. 独立 Reviewer 审查
7. Revision 定向修改
8. 代码完成 citation、section 和输出格式校验

本轮不重建整套 Harness。生产改动拆为四个彼此可独立验收的 Phase：

1. Writer 先浏览检索索引，再按需精读原文
2. 证据来源规则拆成 Core 与按可观察状态激活的 Source Adapter
3. Evaluator 用三个诊断维度说明“充分”，但不新增分数、阈值或 stopping gate
4. Reviewer issue 使用三轴语义，Revision 在修改前核对高风险问题

评价资产不是独立 Phase。每个 Phase 只随手保留最小 regression case，不建设大型人工标注集。

```mermaid
flowchart LR
    P0["Phase 0<br/>冻结边界与零网络基线"] --> P1["Phase 1<br/>Writer 浏览后精读"]
    P1 --> P2["Phase 2<br/>Core 与 Source Adapter"]
    P2 --> P3["Phase 3<br/>三个充分性诊断维度"]
    P3 --> P4["Phase 4<br/>Typed Review 与修改前核对"]
    P4 --> P5["Phase 5<br/>全量零网络集成验收"]
    P5 -. "仅经用户单独批准" .-> E2E["可选真实 E2E"]
```

## 2. 约束框

### 2.1 必须保持的条件

- 主要开发者只有一人。任何方案都必须能按小步独立完成和回退。
- 不更改 DeepSeek、SiliconFlow、max token 或其他模型配置。
- DeepSeek 官方 V4 继续承担生成与推理。SiliconFlow 继续承担 embedding 和 rerank。
- 不删除 Writer 或 Reviewer 的禁词、禁分号、禁破折号、冒号和括号限制。
- 不使用 Git rollback。需要撤销时按 Phase 的文件边界手工反向修改。
- 不自动提交。每个 Phase 完成后先由用户检查，再决定是否提交或进入下一 Phase。
- 不引入新的第三方依赖。
- 不以药学、ClinicalTrials.gov、FDA 或某个测试问题为默认题型。
- 不把语义质量判断硬编码成字符数、diff 大小、论文篇数或固定分数。
- 代码继续负责二值不变量。Prompt 和 LLM 负责语义判断。

### 2.2 本计划明确不做

- 不做 Dynamic Outline。
- 不做 Living Argument Map、Ledger 或通用 Agent 框架。
- 不做题型预分类 Agent、关键词题型路由或 claim-level Prompt 动态注入。
- 不做新的 post-revision verifier。
- 不做代码级 maximum edit scope diff。
- 不做不可逆证据摘要或原文替换。
- 不统一降低 `search_library` 的 `topK`。
- 不降低 Writer 已写 sections、Outline 或 handoff 的可见性。
- 不集中收集和人工标注大量完整报告。
- 不在每个 Phase 后运行付费完整 E2E。

### 2.3 停止条件

实施中出现以下任一情况时，停止当前 Phase 并重新讨论，不通过补丁扩大范围：

- 需要修改模型配置或增加 token 才能让设计工作。
- 需要新增 Agent 阶段才能完成当前目标。
- 需要删除或弱化既有可读性规则。
- 需要依赖问题关键词猜测来源类型。
- 需要用 page number 冒充可稳定读取的 chunk locator。
- 需要丢弃原始证据来控制 context。
- 改动开始影响固定 Outline、前端、快搜或领域数据库 API。
- 一个 Phase 无法在不同时改变第二个主要变量的情况下验收。

## 3. 当前实现基线

### 3.1 Writer context 的真实根因

当前 `search_library` 在 `Tools.ts` 中直接调用 `formatEvidenceBlocks`，把每条命中的完整 `content` 放入 Agent context。历史 trace 已记录：

- 单个 Writer step 最高 265K input tokens
- 一次 `batch_execute` 后增加约 183K tokens
- Writer 阶段约 9.3M input tokens，占当次 DR 总 input 的约 58%

当前 `search_library` 同时承担发现、阅读和 cite-ready evidence 注册三个职责。这使 Writer 尚未选择证据时，所有候选原文已经进入工作记忆。

还有一个必须在两阶段读取前解决的接口前提：

- `read_paper` 使用每篇论文内部的 0-based dense chunk ordinal
- `search_library` 当前显示的 `chunk N` 实际来自 `pageNumber`
- `RetrieveResult.chunkIndex` 在搜索路径中当前是搜索结果序号，不是论文内部 dense ordinal

因此，Phase 1 不能继续依赖当前显示的 `chunk N`。应使用搜索结果已有的稳定 `objectId` 作为精读锚点。

### 3.2 Source policy 的真实状态

当前 `EVIDENCE_SOURCE_POLICY` 约 11,345 个字符，混合了：

- 跨领域证据原则
- target-system 边界
- ClinicalTrials.gov
- primary publication 与 registry 的来源角色
- FDA label 与产品范围
- FAERS 语义边界和 query unit
- citation adjacency
- limitations 的写作位置

它被静态注入 Researcher、Evaluator、Writer、Revision 和 Reviewer。工具本身已经有详细 source-specific description，Writer user message 也已根据 `handoff.domainEvidence` 条件注入领域证据，但 system prompt 仍然总是携带完整来源规则。

### 3.3 Evaluator 的真实状态

当前 Evaluator 每个稳定子问题输出一个 `covered` 布尔值。代码再计算：

```text
sufficient = all sub-questions covered AND no blocking source gap
```

这一结果同时被用来描述语料是否充分和控制是否进入下一轮研究。检索过程、语料覆盖和综合能力仍被压成一个值。

### 3.4 Reviewer 到 Revision 的真实状态

当前 Reviewer 输出自由文本。代码只用正则提取：

- D1 至 D5 分数
- `CRITICAL count`

Revision 收到整段 reviewer feedback。当前是否强制修改由以下条件触发：

- 存在 code-level issues
- `criticalCount > 0`
- 任一 D1 至 D5 分数小于或等于 1

这使“是否必须修”“问题影响多大”“可以改多大”继续混在一起。一个低影响但必须修的分号和一个会改变结论的事实错误，无法获得不同的修改授权。

## 4. 决策到 Phase 的映射

| 决策 | 实施位置 | 本计划处理方式 |
|---|---|---|
| D1 三个充分性维度 | Phase 3 | 只增加诊断表达和 handoff，不新增 gate |
| D2 固定 Outline | 全程不变量 | 不修改 Outline 生命周期 |
| D3 Writer active context | Phase 1 | 紧凑索引加 `objectId` 锚点精读 |
| D4 issue validation | Phase 4 | 由现有 Revision 在修改前核对 |
| D5 三轴 issue | Phase 4 | 与第一次 Reviewer 接口修改一起落地 |
| D6 评价资产 | 所有 Phase | 每次只保留最小 regression case |
| D7 Source policy | Phase 2 | Core 加 observable-state adapters |
| D8 Revision 后验证 | 不实施 | 保留现有二值不变量，不新增 verifier |

## 5. Phase 0：冻结边界与零网络基线

### 5.1 目标

在不改变生产行为的前提下，建立每个后续 Phase 都必须通过的低成本检查入口。

### 5.2 工作项

1. 记录本计划开始时的相关代码入口和行为，不冻结整个 dirty worktree。
2. 复用现有零网络或 fixture 测试：

   - `scripts/test-dr-report-architecture.ts`
   - `scripts/test-citation-shorttags.ts`
   - `scripts/test-dr-clinical-trials.ts`
   - `scripts/test-dr-fda.ts`

3. 为后续每个 Phase 使用同一个最小案例格式：

   - 触发本次改动的真实失败
   - 一个相似但原本正确的 control
   - 一个其他领域或无领域数据库的案例
   - 一个历史回归案例

4. 不先建立单独的 fixture 平台。案例能直接放进现有测试时就放进现有测试。
5. 只有同类案例自然积累到现有文件明显难以维护时，才新建 `scripts/fixtures/dr-quality/`。

### 5.3 基线命令

```powershell
yarn -s typecheck
yarn -s tsx scripts/test-dr-report-architecture.ts
yarn -s tsx scripts/test-citation-shorttags.ts
yarn -s tsx scripts/test-dr-clinical-trials.ts
yarn -s tsx scripts/test-dr-fda.ts
```

Phase 0 不运行 `scripts/test-dr-e2e.ts`。

### 5.4 退出标准

- 记录每条基线命令的当前结果。
- 如果基线已有失败，区分既有失败和本计划引入的失败。
- 不为让基线变绿而改生产逻辑。
- 后续 Phase 的验收命令和失败归属明确。

## 6. Phase 1：Writer 先浏览，再精读

### 6.1 目标

让 Writer 的 `search_library` 只承担发现和定位，`read_paper` 承担原文展开与 cite-ready evidence 注册。完整证据仍保留在数据库和 run-scoped registry 中。

### 6.2 核心设计

#### A. 用 `objectId` 建立稳定精读锚点

扩展现有 `read_paper`，不新增平行工具。保留当前 range 模式，同时增加 anchor 模式：

```json
{
  "paperId": "paper-id",
  "anchorObjectId": "ctx-...",
  "before": 2,
  "after": 2
}
```

要求：

- `anchorObjectId` 必须属于给定 `paperId`
- 以论文稳定阅读顺序找到锚点
- 返回锚点前后最多五个 chunks
- 返回结果继续注册到 `evidenceRegistry`
- Writer 只从展开结果获得 `[E#]`

不再把 PDF page number 描述成 chunk ordinal。

#### B. 为 ToolContext 增加显式结果视图

增加一个运行时上下文字段，例如：

```ts
searchLibraryView?: "evidence" | "index";
```

默认值是 `evidence`，保持 Researcher、Evaluator、Reviewer、Revision 和其他调用者的当前行为。

只有 section Writer 设置为 `index`。不根据 `agentId` 字符串猜角色，也不要求 LLM 每次记住一个可选参数。

#### C. 紧凑索引不是摘要

`index` 结果每条只包含：

- rank
- paper title
- first author、year、journal
- paper type 或 chunk type
- `paperId`
- `anchorObjectId`
- page 信息，如果真实存在
- retrieval score
- 一个有硬长度上限的原文 excerpt

excerpt 是原始 chunk 的确定性截取，不由 LLM 生成，不覆盖原始内容，也不能直接引用。

建议初始上限为每条 400 至 600 个字符。具体值通过纯函数测试确定，不根据单个问题调参。

#### D. Discovery 结果不可直接引用

当 `searchLibraryView === "index"` 时：

- 不向 `evidenceRegistry` 注册命中 chunk
- 不分配 `[E#]`
- 输出中明确标记 `discovery only`
- 要求用 `read_paper` 展开后再引用

这条是工具传输不变量，由代码保证，不依赖 Prompt 自觉。

#### E. 缓存不复制

`searchLibraryCache` 继续缓存原始 `RetrieveResult[]`。索引或完整 evidence 只在返回 Agent 前格式化，因此不需要为两种视图复制检索和 rerank，也不需要把 view 放入检索 cache key。

### 6.3 预计影响文件

- `src/Types/DeepResearch.ts`
- `src/Services/Library/PaperRepository.ts`
- `src/Services/Query/DeepResearch/AgentLoop.ts`
- `src/Services/Query/DeepResearch/Tools.ts`
- `src/Lib/LlmHelpers.ts`
- `src/Services/Query/DeepResearch/Writer.ts`
- `src/Services/Query/DeepResearch/Prompts.ts`
- `scripts/test-dr-report-architecture.ts`
- 必要时新增一个只测纯 formatter 和 anchor 读取的零网络脚本

### 6.4 测试矩阵

| 案例 | 预期 |
|---|---|
| Writer `search_library` 命中 10 条长 chunks | context 只收到有界索引，不收到完整 chunks |
| Writer 索引结果 | 不包含 `[E#]`，registry 不新增记录 |
| Writer 用 `anchorObjectId` 调 `read_paper` | 返回锚点及邻近原文，生成 `[E#]`，registry 新增记录 |
| `anchorObjectId` 不属于 `paperId` | 明确报错，不回退到任意 chunk |
| Researcher 或 Evaluator 搜索 | 保持当前完整 evidence 结果 |
| `batch_execute` 包含多个 Writer 搜索 | 每个子结果仍为 compact index |
| 表格、摘要、无 page number 的命中 | 仍可由 `objectId` 定位，不依赖 page number |
| 相同查询先 index 后 evidence | 复用同一检索 cache |

### 6.5 验收指标

- Writer 搜索结果大小受 `topK × 单条索引上限` 约束。
- `read_paper` 展开的原文不被截断。
- `search_library` 的召回数量不因 Phase 1 降低。
- 非 Writer 角色行为保持兼容。
- citation short-tag 测试、CT.gov fixture 和 FDA fixture 保持通过。
- 不新增 context compaction 规则。

### 6.6 手工撤销边界

如果 Phase 1 失败，只手工恢复：

- `ToolContext.searchLibraryView`
- compact formatter
- `read_paper` anchor 分支
- Writer 的 index 模式设置和说明

不回滚其他用户修改，不触碰模型配置。

## 7. Phase 2：Core policy 与 Source Adapter

### 7.1 目标

保留所有来源规则，但只让与当前角色、当前 run 和当前 source obligation 相关的长规则进入 Prompt。

### 7.2 核心设计

#### A. 建立一份逐条迁移清单

在移动任何 Prompt 文本前，把当前 `EVIDENCE_SOURCE_POLICY` 每条规则映射到以下一个位置：

- Universal Core
- Clinical trial adapter
- FDA label adapter
- FAERS adapter
- role-specific instruction
- tool description

一条规则可以在工具 description 和 adapter 中分别承担局部安全说明与完整推理说明，但不能无记录地删除。

#### B. Universal Core

Core 始终存在，只保留跨领域原则：

- claim 与 study design 匹配
- target-system 边界
- source role 与 claim role 匹配
- sourceUnit 与 studyUnit 独立性
- citation adjacency
- 对缺失证据和限制进行准确表述
- 不为了引用多样性换成更弱来源

Core 不出现与当前问题无关的 NCT、SPL、FAERS query unit 等长说明。

#### C. Source Adapter

完整 adapter 只能由可观察状态激活：

- 用户显式请求该来源
- Coordinator 已给出明确 `preferredDatabases`
- 当前 run 已有对应 frozen evidence kind
- 当前 handoff 有对应 source target 或 unresolved source obligation

不使用“药物”“安全性”“临床”等关键词推断来源。

#### D. Role 作用域

- Coordinator 始终获得简短工具能力地图，只在用户显式要求来源时获得对应 obligation。
- Researcher 始终获得简短工具能力地图。完整 adapter 由原问题显式请求、task 的 `preferredDatabases` 或已有 source target 激活。
- Evaluator 根据原问题、run snapshot 和 unresolved target 组合 adapter。
- Writer 根据 `handoff.domainEvidence`、显式请求和 unresolved target 组合 adapter。
- Reviewer 与 Revision 根据实际 frozen evidence kinds、引用种类和 unresolved target 组合 adapter。

Prompt 在一个 Agent loop 内不动态重写。某个 Agent 意外选择领域工具时，工具 description 和返回结果中的安全语义继续提供局部约束。下一个角色再根据已冻结的 evidence kind 获得完整 adapter。

#### E. Prompt 组装接口

新增一个职责单一的 Prompt policy 模块，例如：

```text
src/Services/Query/DeepResearch/PromptEvidencePolicy.ts
```

它接收代码已经知道的事实并返回文本，不判断问题属于哪个题型。

建议输入只包含：

- role
- explicit source requests
- preferred databases
- available evidence kinds
- unresolved source targets

不把 D1 至 D8 的概念名称直接复制成生产 schema。

### 7.3 预计影响文件

- 新增 `src/Services/Query/DeepResearch/PromptEvidencePolicy.ts`
- `src/Services/Query/DeepResearch/Prompts.ts`
- `src/Services/Query/DeepResearch/Orchestrator.ts`
- `src/Services/Query/DeepResearch/ResearchAgent.ts`
- `src/Services/Query/DeepResearch/Evaluator.ts`
- `src/Services/Query/DeepResearch/Writer.ts`
- 复用 `src/Lib/RequestedDomainEvidence.ts`
- `scripts/test-dr-report-architecture.ts`
- `scripts/test-dr-clinical-trials.ts`
- `scripts/test-dr-fda.ts`

### 7.4 测试矩阵

| 输入状态 | 应出现 | 不应出现 |
|---|---|---|
| 非临床基础研究问题，无领域 evidence | Core | CT.gov、SPL、FAERS 长规则 |
| 用户显式要求 ClinicalTrials.gov | Core、clinical trial adapter、明确来源 obligation | FDA 与 FAERS adapter |
| 用户显式要求 FDA label | Core、label adapter、明确来源 obligation | CT.gov 与 FAERS adapter |
| 用户显式要求 FAERS | Core、FAERS adapter、明确来源 obligation | CT.gov 与 label adapter |
| 问题未显式要求，但 run 已冻结 FDA label | 下游角色获得 label adapter | 未使用来源的 adapter |
| 存在 missing primary publication target | primary publication 与 registry role 规则 | 无关 FDA 规则 |
| 普通 efficacy and safety 问题 | Core 和简短能力地图 | 仅因关键词自动激活 FAERS |

### 7.5 退出标准

- 旧 `EVIDENCE_SOURCE_POLICY` 的每条规则都能在迁移表中找到新归属。
- 无领域来源的问题不再携带三个领域数据库的完整 policy。
- 显式来源请求仍是二值 coverage obligation。
- 工具 description 的安全边界未被削弱。
- Writer 和 Reviewer 的可读性规则完全保留。
- 不新增预分类 Agent 或题型关键词路由。

### 7.6 手工撤销边界

Phase 2 只撤销 Prompt 组装和调用参数，不撤销 Phase 1 的工具协议，不用 Git rollback。

## 8. Phase 3：三个充分性诊断维度

### 8.1 目标

让 Evaluator 分别说明检索过程、语料覆盖和综合能力，不再把这些理由混写成一个含义不清的 `covered` 解释。

本 Phase 不改变研究轮次控制，不新增分数、阈值或 stopping gate。

### 8.2 输出语义

三个诊断维度都必须包含：

- 判断对象
- 观察到的依据
- 本题下采用的标准
- 状态：充分、不充分或不确定
- 后续动作

具体含义：

| 维度 | 判断对象 | 典型后续动作 |
|---|---|---|
| retrieval | 搜索路径与新增信息收益 | 换检索路径、补来源、停止重复搜索 |
| coverage | 当前语料相对问题的必要证据面 | 补人群、反例、设计、来源或明确无证据 |
| synthesis | 当前证据能否形成有边界的判断 | 正常综合、降低结论强度或明确不能确定 |

质量、时效性、独立性、方法多样性和 target-system fit 是判断依据，不新增第四个维度。

### 8.3 实施边界

1. 在 Evaluator 的结构化输出和 `EvaluationResult` 中增加诊断对象。
2. 诊断由 LLM 填写，Zod 只验证字段存在和枚举合法，不计算语义分数。
3. `WriterHandoff` 接收简洁诊断摘要，帮助 Outline 和 Writer知道：

   - 哪些证据面已经覆盖
   - 哪些结论只能有条件成立
   - 哪些“不确定”本身是可支持的综合结论

4. 现有 round-control 行为在本 Phase 保持不变，避免把“改表达”和“改研究成本”合成一个变量。
5. 当前 `sufficient` 字段明确标注为 legacy round-control，不把它描述成三个诊断维度的总分。
6. 是否以后用 LLM 的独立行动建议替换 legacy control，需要真实运行证据和单独讨论，不属于本 Phase。

### 8.4 预计影响文件

- `src/Types/DeepResearch.ts`
- `src/Services/Query/DeepResearch/Evaluator.ts`
- `src/Services/Query/DeepResearch/Prompts.ts`
- `src/Services/Query/DeepResearch/Orchestrator.ts`
- 必要时 `src/Services/Query/DeepResearch/Writer.ts`
- `scripts/test-dr-report-architecture.ts`

### 8.5 最小 regression cases

- 文献很多，但缺少能回答核心因果问题的设计。
- 检索仍有明显遗漏路径，但现有证据足以形成一个暂时判断。
- 证据稀少，但足以可靠地得出“当前不能确定”。
- 强共识问题没有人为制造反方阵营。
- 当前来源和人群都覆盖，但证据只支持特定 target system。

这些是短结构化 fixtures，不要求人工写整篇好报告和坏报告。

### 8.6 退出标准

- 三个维度都能表达“充分、不充分、不确定”。
- 每个维度都有理由和后续动作，不只有标签。
- 不出现总分、固定篇数阈值或三段顺序 gate。
- Writer handoff 能区分“缺证据”和“证据足以说明不确定”。
- 研究轮数与 Phase 3 前保持一致。

## 9. Phase 4：Typed Reviewer issue 与修改前核对

### 9.1 目标

让 Reviewer 的发现以结构化 issue 进入 Revision。Revision 在修改前判断高风险问题是否成立，同时保留严格文风规则并限制无关重写。

本 Phase 是 D4 与 D5 的共同落点。D5 不单独启动重构，只有在本次真实接口修改中落地。

### 9.2 Reviewer issue 最小结构

建议定义通用 issue schema：

```ts
{
  id: string;
  dimension: "D1" | "D2" | "D3" | "D4" | "D5";
  obligation: "required" | "advisory";
  impact: "critical" | "major" | "minor";
  maxEditScope: "character" | "sentence" | "paragraph" | "section" | "multi_section";
  validationMode: "direct" | "validate_before_edit";
  section: string;
  paragraphAnchor?: string;
  affectedSections?: string[];
  evidenceIds?: string[];
  problem: string;
  rationale: string;
  suggestedAction: string;
}
```

三个核心轴彼此独立：

- `obligation` 决定是否必须处理
- `impact` 描述不处理对报告的影响
- `maxEditScope` 限定 LLM 获得的修改授权

`validationMode` 属于 D4，不是第四个严重性轴。

示例：

| 问题 | obligation | impact | maxEditScope | validationMode |
|---|---|---|---|---|
| 分号或禁词 | required | minor | character 或 sentence | direct |
| 核心数字引用不匹配 | required | critical | paragraph 或 section | validate_before_edit |
| target-system 过度外推 | required | major | paragraph | validate_before_edit |
| 可选过渡句改善 | advisory | minor | sentence | direct |
| 两节承担同一论证任务 | required | major | multi_section | validate_before_edit |

文风规则没有被降级。它们可以是 `required + minor + sentence`。

### 9.3 复用现有 TodoState

不新增 Reviewer Agent 或通用 Harness。

Reviewer 继续是现有 Agent，但使用固定 D1 至 D5 todo：

- 每个维度提交一个结构化结果
- 结果包含该维度分数和 `issues[]`
- `todoOutputValidator` 使用 Zod 验证
- 自由文本只保留 strengths 和总体说明，不再作为 Revision 的机器接口

这样可移除对 `SCORES` 和 `CRITICAL count` 的正则依赖。

Reviewer Prompt 同时需要消除两处旧冲突：

- “No nitpicking”改为“不报告没有明确规则或质量影响的可选 cosmetic preference”。用户已经确定的禁词和标点基线不是可忽略的 nitpick。
- 删除“D5=0 自动构成 MAJOR report-level issue”的授权。D5 分数只能概括现象，实际修改必须来自带三轴信息的具体 issue。

同类文风违规可以按 section 和规则分组为一个 issue，并列出多个 paragraph anchors。无需为每个分号或禁词分别消耗一个 issue。

### 9.4 Revision 修改前核对

Revision 在写 prose 前先提交一次结构化 disposition：

```ts
{
  issueId: string;
  status: "accepted" | "rejected" | "unresolved";
  rationale: string;
  requiresEdit: boolean;
  targetSections: string[];
}
```

Revision 使用一个固定 todo item 一次提交全部 dispositions，不为每个 issue 单独占用一个 Agent step。代码验证数组是否覆盖所有 required issue。

处理原则：

- 精确格式、citation ID 和明确文风违规可直接接受并修改。
- 事实、引用、因果、target-system 和大范围结构问题先使用已有 evidence 工具或报告上下文核对。
- `accepted` 后按最小 scope 修改。
- `rejected` 不为了迎合 Reviewer 而重写。
- `unresolved` 由 Revision 判断是否需要限定、删除或保留原文。不能伪装成已验证。

代码只验证：

- 每个 required issue 是否有 disposition
- issue ID 是否来自 Reviewer 或 code-level finding
- 声称要修改时是否返回了完整 section
- heading、citation tag、section end marker 和数量上限

代码不判断 disposition 是否正确，也不计算实际 diff 是否超过 scope。

### 9.5 Revision 触发规则

修改授权不再来自总分。

- D1 至 D5 分数只用于诊断和展示，不触发重写。
- `impact` 不自动授权更大 scope。
- `required` issue 才进入必须核对队列。
- `advisory` issue 不单独触发 Revision。
- code-level blocking issue 继续优先。
- `validate_before_edit` issue 在核对前不强制产生改稿。
- disposition 中存在 `requiresEdit: true` 或存在直接 code-level blocker 时，Revision 必须返回完整修改 section。
- 全部问题被拒绝且没有直接 blocker 时，允许 `NO_REVISIONS`。

这解决当前“Reviewer 可能误报，但 `requireChanges` 已提前禁止 `NO_REVISIONS`”的冲突。

### 9.6 预计影响文件

- `src/Types/DeepResearch.ts`
- `src/Services/Query/DeepResearch/Writer.ts`
- `src/Services/Query/DeepResearch/Prompts.ts`
- 复用 `src/Services/Query/DeepResearch/TodoState.ts`
- `scripts/test-dr-report-architecture.ts`
- 必要时新增只测 reviewer/revision contract 的零网络脚本

### 9.7 测试矩阵

| 案例 | 预期 |
|---|---|
| 报告中出现分号 | required、minor、sentence，直接修复，不授权整节改写 |
| Reviewer 声称某数字与来源矛盾，但原文证据支持 | Revision 标记 rejected，不改该节 |
| 引用确实不支持核心结论 | accepted、critical，按 paragraph 或 section scope 修改 |
| Reviewer 给 D5=0 但没有结构化 required issue | 分数本身不触发 Revision |
| Reviewer 给 D5=2，但列出一个 required 标点 issue | 仍处理该 issue |
| 两节重复同一完整 endpoint tuple | 明确 owner、affected sections 和 multi-section scope |
| Advisory 过渡句建议 | 不单独触发 Revision |
| 全部高风险 allegation 被拒绝且无 code issue | 允许 `NO_REVISIONS` |
| Revision 声称修改但缺完整 section | 现有 atomic output contract 拒绝 |

### 9.8 不在本 Phase 做的事情

- 不运行第二个独立 Reviewer。
- 不新增 post-revision verifier。
- 不比较字符 diff 判定是否越权。
- 不让代码判断事实 allegation 是否成立。
- 不把所有 Reviewer feedback 都升级为 required。
- 不为每个 issue 增加一个独立 Agent step。

### 9.9 手工撤销边界

如果 Phase 4 需要撤销，只手工恢复 Reviewer 输出解析、ReviewFeedback 结构和 Revision 输入组装。Phase 1、Phase 2、Phase 3 不随之撤销。

## 10. Phase 5：全量零网络集成验收

### 10.1 目标

确认四个生产 Phase 组合后没有前提漂移，并更新文档状态。

### 10.2 全局审计

使用 `rg` 检查：

- 旧 `EVIDENCE_SOURCE_POLICY` 是否仍有未迁移引用
- 是否仍通过正则解析 Reviewer 分数或 CRITICAL count 来授权修改
- Writer 的 compact search 是否有绕过 `read_paper` 直接注册 evidence 的路径
- 是否仍把 page number 描述成 dense chunk ordinal
- Prompt builder 的所有调用点是否传入正确的可观察状态
- 新旧 Reviewer issue 接口是否出现并行实现
- `sufficient` 是否只保留为明确标注的 legacy round-control

### 10.3 必跑检查

```powershell
yarn -s typecheck
yarn -s lint
yarn -s build
yarn -s tsx scripts/test-dr-report-architecture.ts
yarn -s tsx scripts/test-citation-shorttags.ts
yarn -s tsx scripts/test-dr-clinical-trials.ts
yarn -s tsx scripts/test-dr-fda.ts
```

如果某个新增测试被拆入独立零网络脚本，也加入本清单。

### 10.4 文档更新

只在实际实现和验收完成后更新：

- 本计划每个 Phase 的状态
- 综合调研报告的“下一阶段边界”
- `docs/research/INDEX.md` 的 canonical 状态
- `CLAUDE.md` 的进行中计划表
- 被替代的旧方案说明

旧文档不删除。明确标记以下旧建议已被本轮决策替代：

- Writer 统一降低 topK
- Writer 激进 compaction
- 搜索结果用截断摘要直接充当 evidence
- Reviewer severity 同时决定 obligation 和 edit scope
- 每个 Phase 后跑付费完整 E2E

### 10.5 退出标准

- 所有必跑检查通过。
- 每个 Phase 都有自己的最小 regression case。
- 没有新增模型配置、第三方依赖或 Agent 阶段。
- 没有删除严格文风规则。
- 没有 Dynamic Outline、post-revision verifier 或代码 scope diff。
- 用户检查实际 diff 后再决定是否提交。

## 11. 可选真实 E2E

真实 E2E 不属于当前默认实施授权。只有用户单独批准后才运行。

批准后也不改变配置来省钱：

- DeepSeek 官方 V4 保持生成与推理角色
- SiliconFlow 保持 embedding 与 rerank
- max token 恢复并保持既定值
- 额度不足时停止并提醒用户充值

优先只运行一次能够观察通用行为的完整 E2E，并与已有药学、认知神经科学和性别研究报告对照。不能因为一条新 run 表现良好就继续追加题型特调。

应观察：

- Writer `search_library` 与 `read_paper` 调用比例
- 每个 Writer step 的输入 tokens 和 tool-result KB
- 使用过的来源与实际注入 adapter 是否一致
- 三个充分性诊断是否给出不同且可操作的理由
- Reviewer issue 的三轴是否彼此独立
- Revision 是否拒绝错误 allegation
- 文风 required issue 是否只产生窄修改
- 最终 citation、section 和 evidence reference 是否保持完整

## 12. 分阶段交付节奏

每个 Phase 都按同一节奏执行：

1. 开始前检查当前 diff 和重叠文件。
2. 只实现该 Phase 的一个主要变量。
3. 运行该 Phase 的定向零网络测试。
4. 运行 typecheck。
5. `rg` 全局检查旧路径和遗漏调用点。
6. 汇报实际改动、测试结果、遗留风险和下一 Phase 依赖。
7. 停下来让用户检查。
8. 未经用户确认，不进入下一 Phase，不自动 commit。

建议执行顺序不并行。四个生产 Phase 会依次触碰 `Prompts.ts`、`Writer.ts` 或 `Types/DeepResearch.ts`，并行修改会提高合并和前提漂移风险。

## 13. 建议优先级

| 顺序 | Phase | 原因 |
|---|---|---|
| 1 | Phase 0 | 先区分既有失败与新失败 |
| 2 | Phase 1 | 根因明确，收益可测，主要改变工具传输而非语义判断 |
| 3 | Phase 2 | 将来源规则限域，为后续 Prompt 修改减少噪声和爆炸半径 |
| 4 | Phase 3 | 澄清充分性，但不改变研究成本和停止行为 |
| 5 | Phase 4 | Reviewer 到 Revision 接口最侵入，放在前面协议稳定之后 |
| 6 | Phase 5 | 检查组合前提和旧路径残留 |

## 14. 最终成功条件

完成本计划后，系统应满足：

- Writer 可以高召回地浏览候选证据，但只有主动精读的原文进入 cite-ready context。
- 来源规则仍然完整，但无关领域规则不再静态污染所有角色。
- Evaluator 能解释“哪里充分、哪里不充分、哪里不确定”，而不是只给一个含义混杂的布尔值。
- Reviewer 能把“必须修”“影响大”和“允许改多大”分开。
- Revision 会在修改高风险问题前核对，不会为了错误 allegation 强制重写。
- 严格可读性规则仍是必须遵守的基线，但只授权字符、句子或必要的局部修改。
- 代码继续守住 citation、section、格式和传输不变量，不冒充语义审稿人。
- 单人开发者可以在任意 Phase 后停止，而不会留下两套并行实现或半成品重构。
