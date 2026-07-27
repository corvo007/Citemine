# DR 报告信息架构与 Research Provenance 调研设计

> 日期：2026-07-23
> 状态：**两项信息架构决策已实施，并通过专项回归与受控 Writer-stage E2E；Research provenance 仍暂缓，待后续讨论**
> 触发：2026-07-22 最新 DR E2E 报告仍存在定量锚点跨章节重复、引用集中度指标失真、终端章节重复，以及 Search Strategy / Selection Criteria 缺失
> 对照基线：`data/dr-resume-report-2026-07-22-15-39.md`
> 实施验证报告：`data/dr-resume-report-2026-07-22-18-26.md`
> 实施验证事件：`data/dr-resume-events-2026-07-22-18-26.json`

## 1. 问题定义

最新报告已经解决 Unknown 作者/期刊、参考文献重复、无效引用、相邻重复 citation cluster、独立 Source limitation 块等问题。剩余质量问题集中在六个方面：

1. 同一 trial endpoint 在多个正文 section 重复完整报告。
2. Raw Top-10 citation share 偏高，但该指标受 bibliography size 强烈影响。
3. 多个 section 超过软篇幅预算。
4. Discussion 与 Conclusion 重复同一 trial map、限制和 future questions。
5. 报告没有公开 Search Strategy / Selection Criteria。
6. Secondary-synthesis citation-mention share 下降，需要判断是否矫枉过正。

本轮要回答的核心问题是：

> 如何在不恢复 evidence preallocation、不做硬截断、不用弱来源替换强来源、也不增加语义代码门禁的前提下，让每个正文定量锚点有清晰的论证所有者，同时保留 registry 状态、跨研究综合、关键限制和方法透明度？

## 2. 历史决策回溯

### 2.1 仍然有效的核心决策

`docs/plans/2026-04-28-writer-pipeline-redesign.md` 已确认：

- 使用 light outline，只包含 section title、argument direction 和必要的稳定 role。
- 不给 section 预分配论文或 evidence chunks，避免 evidence dump。
- Writer 使用 `search_library` / `read_paper` search-as-you-write。
- Evaluator handoff 提供全局证据地图，但不锁死 section evidence。
- 串行写作，后节看到已写前文。
- 独立 Reviewer 做全局诊断，Revision 只修改被指出的 section。
- 代码管二值不变量，Prompt/Reviewer 管语义质量。

这些决策构成本轮设计边界，不能因为出现重复就退回详细 evidence allocation。

### 2.2 项目实证证伪与本轮否决的做法

`docs/research/2026-05-12-dr-quality-regression-investigation.md` 和 `docs/research/2026-05-14-dr-report-quality-comprehensive-evaluation.md` 直接实证证伪了 `each ctx once`：它诱发同一论文内 chunk hopping，89 个 chunk 最终只对应 27 篇论文，Top-5 citation concentration 反而升至 40%。

Global per-paper cap、无条件 cited-paper rerank penalty 和 evaluator-to-section evidence preallocation 没有在项目中逐项做 A/B；本轮否决它们的依据是上述回归、人类高质量综述的 repeated-citation 行为、source-role fit，以及既有 light-outline 架构边界。它们容易把表面计数变成优化目标，或为了“多样性”把最直接的 primary result 换成 review、registry 或间接来源。

这修正了 `docs/plans/2026-05-11-dr-writing-quality-pipeline-design.md` 中“一篇一引作为默认”的旧操作规则，但保留其原始目标：防止 LLM 偷懒并扩大真实证据基础。在 claim relevance、source role、质量和独立性近似等价的候选之间，可以把未使用来源作为 soft tie-breaker；否决的是覆盖 relevance 的全局强制降权。

## 3. 最新 E2E 的本地因果审计

### 3.1 报告基线

最新报告：

- 10 个正文 section。
- 正文约 6,713 词，Abstract 约 284 词。
- 34 条 references，138 个 citation mentions。
- 所有 references 均被正文使用。
- Unknown 作者/期刊、bibliography duplicate、unmatched/out-of-range citation 均为 0。
- Primary empirical citation-mention share 约 60.1%，registry 约 30.4%，secondary synthesis 约 9.4%。

相较 2026-07-22 08:18 版本，正文缩短约 44.2%，独立 limitation blocks 已清零，说明当前问题不是简单的“报告仍然太长”，而是篇幅使用的局部效率仍不足。

### 3.2 Citation concentration 的真实形态

Ref `[1]` SURMOUNT-5 registry 共出现 20 次，横跨 Abstract 和 7 个正文 section。真正负责 weight-loss efficacy 的 §3 只有 5 次，其余引用分散在 Introduction、Foundation、hard outcomes、registry map、Discussion 和 Conclusion。

Ref `[2]` SELECT primary paper 共出现 12 次，横跨 Abstract 和 6 个正文 section。SURMOUNT-MMO 和 SUMMIT 也有类似跨章节扩散。

典型 exact-anchor replay：

- SELECT `569/8803 vs 701/8801, HR 0.80` 的完整出现范围包括 Abstract、§4、§7 和 Conclusion；Abstract 属于独立可读性的合理重复，病理性 replay 是 §4、§7 与 Conclusion 三个正文 job 对同一 endpoint 的重复占有。
- SURMOUNT-5 `-20.2% vs -13.7%`：Abstract 合理重复，但 §3 内又完整出现两次。
- STEP 4 `-7.9% vs +6.9%`：§7 registry map 与 §8 implementation 各完整出现一次。

这说明当前最直接、证据最明确的剩余缺陷不是“没有换论文”，而是同一 `study–outcome–timepoint–estimate` 被多个 argumentative jobs 重复占有。它不等于 broader evidence coverage 或 study-unit diversity 已经完全解决。

### 3.3 Outline 的上游冲突

最新 outline 同时创建了：

- §3：SURMOUNT-5 weight-loss efficacy。
- §4：SELECT、SUMMIT、SURMOUNT-MMO hard outcomes。
- §7：ClinicalTrials.gov evidence map，再次要求写 SURMOUNT-5、SELECT、SUMMIT、SURMOUNT-MMO、STEP 4。
- §8：implementation，再次需要 STEP 4 / SURMOUNT-4 withdrawal evidence。
- §9：potency / proof / persistence 综合。
- §10：再次总结 weight-loss、SELECT、SUMMIT、SURMOUNT-MMO 和 limitations。

虽然 Outline Prompt 已要求“每个 quantitative anchor 只能有一个 owner”，但 section directions 自身互相重叠。Writer 同时收到“不得重复”和“本节必须再次使用同一 trial map”两组冲突指令。

因此，当前证据支持以下因果判断，仍需实施后 E2E 做干预性验证：

1. **当前最可信的上游结构性原因：outline argumentative-job overlap。**
2. **次级解释：完整前文虽然可见，但高显著 anchor 在长上下文中的 salience 不足。**
3. **已观察到的终端结构放大器：Abstract、Discussion、Conclusion 三个高显著区都被要求重新总结。**

### 3.4 Revision 不是当前主要架构问题，但证据边界要明确

最新 Revision 按 section 原子合并修改 9 节、保留 1 节；修改后各节与初稿的词集相似度约为 0.89–0.96。这个近似词集重叠审计说明 section-atomic replacement 和文本 preservation 机制按设计工作，没有发生 whole-report 式大范围重写；但由于 9/10 节都被替换，它不能证明 revision scope 已足够 selective，也不能证明 Revision 已改善最终质量或能替代上游 outline 修复。

Reviewer 已抓到重复 source-limit prose，但没有把 SELECT、STEP 4 等 exact-anchor replay 作为一组全局问题输出。因此应提高 Reviewer 的全局诊断精度；若判断重复来自 section job overlap，应升级为受影响 sections 的 merge/reframe/narrow，而不是只删重复句。只有 residual anchor replay 才进入普通局部 Revision，且不退回 whole-report rewrite。

## 4. 外部调研发现

### 4.1 顺序写作和完整前文不是充分条件

[LongWriter / AgentWrite](https://arxiv.org/abs/2408.07055) 让第 n 个段落看到全部前 n-1 段，并明确要求避免重复。串行生成显著改善 coherence，但论文仍报告 occasional minor repetitions，包括重述前文和频繁总结。

这与 CiteMine 当前行为一致：完整前文解决 section 失联，但不能修复上游两个 section 本来就在承担同一个 job。

### 4.2 Light ownership 不等于 evidence preallocation

[AgentCPM-Report / WARP](https://arxiv.org/abs/2602.06540) 的初始 outline 刻意保持稀疏，只包含高层 section title 和 brief writing intent。检索同时参考 section intent 与 accumulating narrative，而不是预先给 section 分配固定 evidence。

[RaPID](https://aclanthology.org/2025.findings-acl.859/) 在检索后、写作前允许 bounded `add / delete / do nothing` outline reconciliation，并用依赖关系改善 section organization。其 DAG 解决“谁需要看到谁”，但不直接提供 claim ownership。

对 CiteMine 的含义是：

- 可以明确一个 section 的 argumentative job、边界和依赖。
- 不应在 outline 中预填 paper ID、trial number、effect estimate 或必引 evidence。
- 若检索后发现两个 section 没有独立论证空间，可做一次有边界的 merge/delete/narrow reconciliation。
- 不需要采用持续 expansion 的完整 WARP；WARP 主要解决深度不足，误用可能重新拉长报告。

### 4.3 不应构建代码层 semantic claim gate

[RARR](https://aclanthology.org/2023.acl-long.910/) 指出语言学上不存在公认的 claim 边界，因此为可复现性退回 sentence-level 单元。由此得到的项目推论是：更细的 `study–outcome–timepoint–population–estimand` 身份同样不适合由正则或未验证的 semantic fingerprint 充当硬门禁；它既可能错误合并不同 estimand，也可能漏掉同一事实的改写。

因此：

- 不从 prose 用正则抽取 semantic anchor。
- 不把模型推测的 anchor fingerprint 作为 fatal gate。
- Reviewer 可做语义判断；代码最多提供非阻断候选信息。
- 主要 LLM-to-LLM handoff 保持自由文本，结构字段只服务稳定控制流。

### 4.4 Discussion 不应成为第二个 Results

[ICMJE manuscript recommendations](https://www.icmje.org/recommendations/browse/manuscript-preparation/preparing-for-submission.html) 允许 Discussion 开头简短总结主发现，但明确要求不要详细重复其他部分的数据。

[PRISMA 2020](https://pmc.ncbi.nlm.nih.gov/articles/PMC8005924/) 把总体解释、included-evidence limitations、review-process limitations、实践和未来研究意义都放在 Discussion 中，没有单独要求一个再次报告结果的 Conclusion。[RAMESES meta-narrative standards](https://pmc.ncbi.nlm.nih.gov/articles/PMC3558334/) 也把 conclusion/recommendations 作为 Discussion 的收束职责。它们分别是 systematic review 与 meta-narrative review 的相邻结构规范，不是当前 narrative DR 的强制模板；共同说明“解释—限制—意义—结论”可以在一个终端综合区内完成。

项目现有质量基线同样只有一个终端区：

- `docs/research/refs/hou-2021-lnp-mRNA-NatRevMat.md`：`Conclusions and future directions`
- `docs/research/refs/pardi-2018-mRNA-vaccines-NatRevDrugDiscov.md`：`Conclusions and future directions`
- `docs/research/refs/mitchell-2021-precision-NPs-NatRevDrugDiscov.md`：`Conclusions`
- Lazebnik 2002 为评论式文章，没有固定 Discussion + Conclusion。

因此“必须同时有两个长终端 H2”不是既有调研基线，而是早期为修复“没有独立综合”而采用的一种实现。本地报告审计显示固定双终端区正在放大重复；外部规范证明合并是合规且合理的选择，但不构成“合并必然提升 CiteMine 质量”的直接实证。

### 4.5 Raw Top-k share 不是可靠的跨报告 diversity 指标

对最新报告和三篇参考综述的近似审计：

| 报告          | Unique refs | Citation mentions | Top 10 | Normalized Shannon entropy |  Gini |
| ------------- | ----------: | ----------------: | -----: | -------------------------: | ----: |
| 最新 DR       |          34 |               138 |  62.3% |                      0.901 | 0.448 |
| Pardi 2018    |         203 |               359 |  20.1% |                      0.954 | 0.335 |
| Hou 2021      |         248 |               720 |  29.6% |                      0.900 | 0.496 |
| Mitchell 2021 |         291 |               621 |  16.6% |                      0.952 | 0.364 |

近似审计口径：包含 Abstract、正文和表格中的引用，排除 front matter 与 bibliography；citation cluster 内每个 reference 分别计一次，数字 range 展开；normalized Shannon entropy 使用 `H / ln(N)`，Gini 按每条 reference 的 mention count 计算。该口径用于比较趋势，不是已产品化的 evaluator metric。

34 篇来源即使完全均匀，Top 10 理论占比也约为 29.4%；248 篇来源完全均匀时仅约 4.0%。因此 raw Top-10 share 会被 bibliography size 机械放大，不能直接跨报告比较。

人类高质量综述也会反复引用中心性文献：Pardi 的核心 reference 约 12 次，Hou 最高单篇约 43 次，Mitchell 最高单篇约 19 次。[Zhu et al.](https://doi.org/10.1002/asi.23179) 发现正文中对同一 reference 的重复 mention 是预测作者所标记核心学术影响力的强特征，说明 repeated citation 可以包含 centrality 信号，而不必然表示偷懒。[Bornmann & Daniel 2008](https://doi.org/10.1108/00220410810844150)、[Teufel et al. 2006](https://doi.org/10.3115/1610075.1610091)、[Cohan et al. 2019](https://aclanthology.org/N19-1361/) 则支持另一点：引用承担背景、方法、结果、比较、批评和限制等不同功能，纯 occurrence count 无法区分。

更合理的候选诊断维度是：

- unique study units；
- independent units per major claim；
- source-role coverage；
- quantitative-anchor recurrence；
- same-job reuse vs distinct-job reuse；
- section spread per study unit；
- entropy/Gini/HHI 仅作为全局辅助指标。

这些维度尚未全部操作化：study-unit linkage、source-role taxonomy、major-claim denominator、允许重复规则和 same-job rubric 都需要先定义。初期应由人工或 Reviewer 做语义审计，不作为已实现自动指标或硬门禁；验证标注质量后，再评估是否生成非阻断候选。

[Cochrane Handbook Chapter 4](https://training.cochrane.org/handbook/current/chapter-04#section-4-6-1) 在系统综述语境中明确采用 study 作为主要分析单元，为 CiteMine 的 study-unit counting 和“不把 registry + paper 当作独立确认”提供方法学依据；这不是把当前 DR 重新定义为 systematic review。

### 4.6 Secondary-synthesis mention share 本身不能证明矫枉过正

最新报告 citation-mention share 中 secondary synthesis 约 9.4%，但 denominator 被重复出现的 pivotal trial 和 registry 放大。34 篇来源中仍有约六至七个明确的 synthesis 角色，包括 network meta-analysis、indirect treatment comparison、pooled analysis、discontinuation review、sarcopenia scoping review，以及 GIP paradox / triagonist reviews。

这些来源也被用于其适当角色：

- Primary paper：自身 trial/experiment result。
- Systematic review/meta-analysis：cross-study synthesis 和 heterogeneity。
- Registry：status、protocol、posted-only fallback、paper-registry discrepancy。
- RWE：persistence、access、external validity。
- Narrative/scoping review：orientation、mechanism context、evidence-gap framing。

  9.4% mention share 本身不足以证明 secondary synthesis 已被压得过低。当前至少存在约六至七个明确的 synthesis-role sources，但它们是否充分覆盖每个重要 cross-study claim，仍应按具体 source role 审计，而不是设置最低比例。删除重复 primary/registry mentions 后，其相对占比会机械回升，但这也不替代 adequacy 判断。

### 4.7 Narrative review 需要搜索透明度，但不需要伪装成 systematic review

[SANRA](https://pmc.ncbi.nlm.nih.gov/articles/PMC6434870/) Item 3 是 `Description of the literature search`。官方说明明确指出：达到最高评分不需要像系统综述那样详细，但必须说明 search terms 和纳入的 literature types。

[Sukhera 2022, Narrative Reviews: Flexible, Rigorous, and Practical](https://pmc.ncbi.nlm.nih.gov/articles/PMC9380636/) 建议 narrative review 公开：

- topic boundaries、scope 和关键定义；
- search terms、databases 和选择理由；
- 迭代过程中 scope 如何变化；
- 为什么选择这些文献；
- 如何判断 thematic sufficiency / saturation。

[ICMJE](https://www.icmje.org/recommendations/browse/manuscript-preparation/preparing-for-submission.html) 鼓励所有 review 说明 locating、selecting、extracting 和 synthesizing data 的方法，并明确指出这种方法报告对 systematic reviews 是 mandatory；narrative reviews 仍需透明，但报告深度不等同于 PRISMA 级完整复现。

[PRISMA-S](https://pmc.ncbi.nlm.nih.gov/articles/PMC7839230/) 面向 systematic reviews 和 method-driven evidence synthesis，要求报告逐数据库完整搜索式、filters/limits、日期、返回数和 deduplication；若进行了 search-strategy peer review，还应说明其过程。CiteMine 当前 DR 是动态、迭代、非穷尽的 narrative synthesis，不能直接套用 PRISMA-S 身份。

## 5. 设计讨论与用户决策

### 5.1 决策一：ClinicalTrials.gov 是否默认成为正文 section

讨论选项：

1. 保留当前完整 CT.gov landscape section。
2. 保留独立 section，但只写 pending/unpublished evidence status，不重复 published outcomes。
3. 默认不生成 source-oriented registry section；把 CT.gov 作为跨章节 source role，只有用户明确询问 trial landscape/status，或 pending trials 本身形成独立论证时例外。

本地 outline 审计、source-role 原则、外部长文信息架构经验和用户产品判断共同支持选项 3。Source-oriented research sub-question 对发现证据有价值，但 research dimension 不等于 writing section，否则它会天然重述 efficacy、outcomes 和 implementation sections。没有外部研究直接比较“CT.gov 独立 section”与“跨章节 source role”。

用户确认：**“好”**。

最终决策：

> ClinicalTrials.gov 默认是跨章节 evidence source role，不是正文组织轴。只有用户明确询问 trial landscape/status，或 pending/unpublished trials 本身构成独立论证时，才允许独立 registry section。

应用到最新报告：

- Weight-loss section 拥有 SURMOUNT-5 完整 endpoint。
- Hard-outcomes section 拥有 SELECT/SUMMIT interpretation，并把 SURMOUNT-MMO 作为真实 evidence gap。
- Implementation section 拥有 STEP 4/SURMOUNT-4 maintenance/withdrawal evidence。
- Adolescent、CKD、frailty 等 pending trials 进入紧凑 future-evidence map。
- CT.gov citation 仍用于 status、protocol、posted-only fallback 和 discrepancy，不降低其证据价值。

### 5.2 决策二：是否固定同时生成 Discussion 与 Conclusion

讨论选项：

1. 单一终端综合区，例如 `Discussion, limitations, and future directions`。
2. 保留两个 H2，但 Conclusion 缩至约 150–220 词，不重报数字、trial map 或完整 limitations。

由于报告已经有独立 Abstract，固定 Discussion 550–750 词加 Conclusion 300–450 词会制造三个高显著总结区。外部规范和项目基线均不要求固定双终端结构，说明合并是合理且合规的选择；是否实际降低重复和篇幅仍需实施后的 E2E 验证。

用户确认：**“没问题”**。

最终决策：

> 合并 Discussion 与 Conclusion，形成一个终端综合区。该区负责 cross-cutting interpretation、evidence limitations、实践/决策意义和 future questions；最后一段直接回答用户问题。原则上不重新报告完整 endpoint tuple。

用户确认的是“只保留一个终端综合区”的报告行为；终端 role 继续使用 `discussion`、改为 `conclusion`，还是新增 `synthesis`，仍属于实施设计。当前双终端前提同时存在于：

- `src/Types/DeepResearch.ts` 的 role enum、outline validator 和 mandatory-disclosure section schema；
- `src/Services/Query/DeepResearch/Prompts.ts` 的 outline schema、Evaluator/Reviewer disclosure instructions；
- `src/Services/Query/DeepResearch/Writer.ts` 的 role inference、length budget 和 blocking main-conclusion propagation；
- 相关测试与报告装配假设。

实施时必须完整迁移这些下游假设，不能只改 Prompt，否则会形成新的前提漂移。

### 5.3 决策三：Research provenance / Run Manifest

讨论选项：

1. 独立完整 Methods section。
2. 报告内 compact `Research provenance` + 报告外完整 Run Manifest。
3. 只在前端展示 provenance，导出报告不包含。

调研推荐选项 2：SANRA 要求方法信息对读者可见，但不要求独立 H2；完整搜索式和运行明细适合折叠面板或 appendix。

用户决定：**“我们先搁置这一个修改，后续讨论，记入待办，写详细文档并引用。”**

当前状态：

> **暂缓。只记录问题、证据、候选方向和前置依赖；不进入实现。**

## 6. 决策边界与后续设计约束

### 6.1 用户已确认的两项决策

1. CT.gov 默认是跨章节 evidence source role，不是正文组织轴；只有用户明确询问 trial landscape/status，或 pending/unpublished trials 本身构成独立论证时，才生成 registry section。
2. 报告使用一个终端综合区，不再固定生成长 Discussion + 长 Conclusion。

### 6.2 既有决策与研究导出的设计约束

以下条目用于约束未来实施方案，不表示本轮已经批准具体 prompt、schema 或代码机制：

1. Research sub-question 可以按 source/database 搜索，但正文默认按 claim、tradeoff、causal question 或 decision problem 组织；只有用户明确要求 source/database landscape，或该 landscape 本身构成独立 decision problem 时例外。
2. 同一个完整 endpoint tuple 默认只有一个主要详细 owner。这是 Prompt/Reviewer 的软编辑原则，不是代码 fatal invariant。
3. Abstract 可为独立可读性选择性重复极少量、足以支撑 headline conclusion 的 effect estimates；数量是软预算，不设固定 gate。
4. 非 owner 不得做 same-job replay。若真正不同的 quantitative inference 必须依赖其中某个数值，可以重复最小必要字段并明确新推论，但不得整组重播 `n/N + estimate + CI`。
5. CT.gov status/protocol 继续在相关 claim section 内引用；不因取消 source-oriented section 而削弱 registry 使用。
6. Reviewer 对重复问题应指出 anchor、涉及 sections、owner 和非 owner 的处理方式；若根因是 section job overlap，应输出 `outline-level conflict` 并只对受影响 sections 做 merge/reframe/narrow。
7. Revision 保持局部、原子、保守；不回到整篇重写。
8. 不增加 per-paper cap、硬篇幅截断、semantic regex gate 或 evidence preallocation。近似等价候选间的 diversity soft tie-breaker 不在否决范围内。

## 7. 暂缓待办：Research Provenance + Run Manifest

### 7.1 目标

让每份 DR 报告诚实说明检索和选择过程，同时保持 narrative synthesis 身份，不伪装成 systematic review。

候选的两层产物：

#### A. 报告内 compact Research provenance

建议未来讨论的字段：

- 产品身份：automated narrative synthesis / Deep Research report，非 systematic review。
- 用户问题、scope、主要边界和截止日期。
- 实际使用的 databases、registries 和 evidence types。
- 主要 search concepts/terms。
- 选择原则：claim relevance、study design、source-role fit、cite-readiness、independent study unit。
- 说明 query expansion 和 selection 是迭代、非穷尽的。
- 最终 evidence records 按 source role 的分布，以及 unique study units 与其 linked records；避免把 secondary synthesis 与 paper、registry 与 linked publication 当作互斥计数。
- 主要检索和全文获取限制。

#### B. 完整 Run Manifest（候选承载形式）

建议未来讨论的结构化字段：

- queryId、question、scope、startedAt/completedAt、cutoffDate。
- 每次 search：agent/phase、query、provider/source、filters、timestamp、returned count、degradation/failure。
- 每次 acquisition/ingest：candidate/work identity、provider attempts、success/failure、failure category。
- dedup/identity：DOI、PMID、NCT、title normalization、merged work/study units。
- selection：ingested、evaluator-selected、writer-searched、cited/uncited。
- evaluation：coverage gaps、sufficiency decision、supplementary rounds、unresolved source claims。
- domain evidence：NCT snapshot access date、registry status、linked publications、studyUnit mapping。
- final output：references、source-role distribution、study-unit counts、known limitations。

### 7.2 当前前提漂移

旧计划多次写道“DR 的 provider、query、返回数量、过滤结果都在 events 中，可以直接生成 Methods”。当前实现不满足这个前提：

- `src/Services/Query/DeepResearch/Tools.ts:317` 只把 tool arguments 的前 200 字符写入 `dr_agent_tool.detail`。
- Tool result count 和完整筛选路径没有稳定写入 persisted DR events。
- Tracer 是可选诊断设施，不能作为报告功能的必需数据源。
- CandidateCache 是 run-scoped 内存状态，查询结束或 resume 后不能充当持久化 manifest。
- `queries.candidateTrace` 只描述最终 retrieval candidates，不覆盖多轮 DR 搜索、Evaluator 选择和 domain-tool provenance。

当前稳定配置和最终产物至少可能支持一份有限但诚实的方法说明，例如 question/scope、narrative/iterative/non-exhaustive 身份、最终 evidence-role composition 和已知 acquisition limitations。当前无法可靠生成的是每轮 exact query、provider、returned count、failure、selection path 与跨-resume 连续性。

因此，如果未来采用“compact provenance + audit-grade run history”的两层候选方案，完整层必须先确定谁负责采集、保存、版本化和跨 resume 合并；不能只增加一个 Methods Prompt。

### 7.3 能力矩阵

| 现有能力                          |     完整 tool args |  返回数/失败 | 跨 resume | 支持有限 provenance note | 支持完整 run history |
| --------------------------------- | -----------------: | -----------: | --------: | -----------------------: | -------------------: |
| DR persisted events               | 部分，200 字符截断 |       不完整 |        是 |                     部分 |                   否 |
| Tracer / trace files              |             较丰富 |       较丰富 |    文件级 |       仅诊断性，且可关闭 | 否，不能作为必需依赖 |
| CandidateCache                    |     运行时完整候选 |         部分 |        否 |                       否 |                   否 |
| Final references / evidence audit |       只含最终引用 | 不含搜索过程 |        是 |         是，限结果级说明 |                   否 |
| 候选持久化 provenance layer       |         目标为完整 |   目标为完整 |    应支持 |                       是 |                   是 |

当前方案均未覆盖“持久、完整、跨 resume、面向用户的 run provenance”这一能力格。`Run Manifest` 只是候选承载形式之一；也可以扩展 persisted events 并生成 projection，或建立 versioned research-run record。能力矩阵只确认缺口，不决定具体架构，更不等于已证明完整 manifest 的用户价值高于存储、隐私和维护复杂度。

### 7.4 明确不做

- 不让 LLM 根据不完整日志猜测 provider、return count 或 exclusion reasons。
- 不把 narrative DR 写成“预先注册、穷尽筛选”的 systematic review。
- 不把完整 raw tool transcript 直接塞入报告正文。
- 不依赖 optional tracing 才能生成核心报告字段。
- 不从 agent prose 正则反向解析 search history。

### 7.5 后续讨论问题

1. 产品标签使用 `Deep Research report`、`narrative synthesis` 还是 `evidence briefing`？
2. Compact note 放在 Abstract 后、References 前，还是只在前端折叠面板？
3. 完整 provenance 默认持久化多久？是否包含用户 query 和失败 provider 细节？
4. 应新建独立 manifest、扩展 persisted events + projection，还是建立 versioned research-run record？
5. Resume、多轮 evaluator、跨 library retrieval 如何合并为一个连续 run？
6. 哪些字段属于代码事实，哪些 selection rationale 只能由 agent 以自由文本补充？
7. 是否未来另设真正的 systematic-review mode，并在该模式采用 PRISMA-S？

## 8. 后续实施前的验证建议

本节记录实施前定义的验证标准；2026-07-23 的实际实施与受控 E2E 结果见 §10。

### 8.1 信息架构

- 一般临床比较 query 不因使用 ClinicalTrials.gov 而自动生成 registry section。
- 同一完整 endpoint tuple 在正文 claim sections 中默认只有一个详细 owner；Abstract 是独立可读性例外。真正不同的 quantitative inference 可重复最小必要字段，但不得 same-job 整组重播。
- Discussion/terminal synthesis 可 qualitative callback，但原则上不完整重报同一 `n/N + estimate + CI`。
- Source-role correctness 不下降，registry status 和 posted-only fallback 仍正确引用。
- 软预算超限应先通过删除重复和缩窄 job 自然下降，不做硬截断。

### 8.2 Citation diagnostics

- Raw Top-5/Top-10 只在同 query、近似报告长度/section 数、近似 unique refs 与 citation mentions 的固定回归中作为辅助值。
- 候选主诊断维度包括 unique study units、source-role coverage、anchor recurrence 和 same-job reuse；实施前须定义 rubric/计算口径，初期由人工或 Reviewer 语义审计。
- 不设置 global per-paper fatal threshold。

### 8.3 Research provenance（恢复讨论后）

- 有限 Method note 只陈述稳定配置和最终产物可证明的事实；完整 query/provider/result/selection history 只有在结构化持久化 provenance 可用后才生成。
- 明确声明 narrative/iterative/non-exhaustive 身份。
- 不声称系统未实际执行的 duplicate screening、pre-registration 或 exhaustive inclusion。
- Resume 后的完整 provenance record 连续且不丢失此前 round/search。

## 9. 信息来源

### 9.1 论文与规范

- Baethge C, Goldbeck-Wood S, Mertens S. [SANRA—a scale for the quality assessment of narrative review articles](https://pmc.ncbi.nlm.nih.gov/articles/PMC6434870/). Research Integrity and Peer Review, 2019.
- Sukhera J. [Narrative Reviews: Flexible, Rigorous, and Practical](https://pmc.ncbi.nlm.nih.gov/articles/PMC9380636/). Journal of Graduate Medical Education, 2022.
- [ICMJE Recommendations: Preparing a Manuscript for Submission](https://www.icmje.org/recommendations/browse/manuscript-preparation/preparing-for-submission.html).
- Page MJ et al. [The PRISMA 2020 statement](https://pmc.ncbi.nlm.nih.gov/articles/PMC8005924/). BMJ, 2021.
- Rethlefsen ML et al. [PRISMA-S: an extension to the PRISMA Statement for Reporting Literature Searches in Systematic Reviews](https://pmc.ncbi.nlm.nih.gov/articles/PMC7839230/). Systematic Reviews, 2021.
- Wong G et al. [RAMESES publication standards: meta-narrative reviews](https://pmc.ncbi.nlm.nih.gov/articles/PMC3558334/). BMC Medicine, 2013.
- Pautasso M. [Ten Simple Rules for Writing a Literature Review](https://pmc.ncbi.nlm.nih.gov/articles/PMC3715443/). PLOS Computational Biology, 2013.
- Bai Y et al. [LongWriter: Unleashing 10,000+ Word Generation from Long Context LLMs](https://arxiv.org/abs/2408.07055). 2024.
- Li Y et al. [AgentCPM-Report: Interleaving Drafting and Deepening for Open-Ended Deep Research](https://arxiv.org/abs/2602.06540). 2026.
- Gu H et al. [RAPID: Efficient Retrieval-Augmented Long Text Generation with Writing Planning and Information Discovery](https://aclanthology.org/2025.findings-acl.859/). ACL Findings, 2025.
- Gao L et al. [RARR: Researching and Revising What Language Models Say, Using Language Models](https://aclanthology.org/2023.acl-long.910/). ACL, 2023.
- Bornmann L, Daniel H-D. [What do citation counts measure? A review of studies on citing behavior](https://doi.org/10.1108/00220410810844150). Journal of Documentation, 2008.
- Teufel S et al. [Automatic Classification of Citation Function](https://doi.org/10.3115/1610075.1610091). EMNLP, 2006.
- Cohan A et al. [Structural Scaffolds for Citation Intent Classification in Scientific Publications](https://aclanthology.org/N19-1361/). NAACL, 2019.
- Zhu X et al. [Measuring academic influence: Not all citations are equal](https://doi.org/10.1002/asi.23179). Journal of the Association for Information Science and Technology, 2015.
- Greenberg SA. [How citation distortions create unfounded authority](https://pmc.ncbi.nlm.nih.gov/articles/PMC2714656/). BMJ, 2009.
- [Cochrane Handbook, Chapter 4: Searching for and selecting studies](https://training.cochrane.org/handbook/current/chapter-04#section-4-6-1).

### 9.2 项目内部依据

- `docs/plans/2026-04-28-writer-pipeline-redesign.md`
- `docs/plans/2026-05-11-dr-writing-quality-pipeline-design.md`
- `docs/plans/2026-06-22-dr-evaluation-self-cognition.md`
- `docs/plans/2026-06-30-backlog-design-notes.md`
- `docs/research/2026-03-26-dr-report-generation-research.md`
- `docs/research/2026-04-28-peer-review-criteria-for-review-articles.md`
- `docs/research/2026-05-12-dr-quality-regression-investigation.md`
- `docs/research/2026-05-14-dr-report-quality-comprehensive-evaluation.md`
- `docs/research/refs/hou-2021-lnp-mRNA-NatRevMat.md`
- `docs/research/refs/pardi-2018-mRNA-vaccines-NatRevDrugDiscov.md`
- `docs/research/refs/mitchell-2021-precision-NPs-NatRevDrugDiscov.md`
- `data/dr-resume-report-2026-07-22-15-39.md`
- `data/dr-resume-events-2026-07-22-15-39.json`
- `data/dr-resume-report-2026-07-22-18-26.md`
- `data/dr-resume-events-2026-07-22-18-26.json`
- `data/app.db` 中 query `dr-resume-ia-20260723-02` 与对应 `dr_events`

### 9.3 用户领域判断

- “先给他把框架限死了，所以才会出现只引不论的问题。”——确立 light outline、反对 evidence preallocation。
- “LLM 天生就会偷懒。”——要求多样性规则必须观察真实 agent behavior，而不是只看表面指标。
- “先搁置这一个修改，后续讨论，记入待办，写详细文档并引用。”——Research provenance 暂缓，不进入实施。

---

## 10. Session 2：实施与受控 E2E（2026-07-23）

> 本节延续前述调研与讨论，只实施已确认的信息架构决策。Research Provenance / Run Manifest 没有进入代码范围。

### 10.1 实施边界

本轮保持“代码管二值不变量，prompt 管语义质量”的边界：

- **代码层**只强制可判定的结构事实：outline 数量与 role、唯一终端 Discussion、单节唯一 canonical H2、引用映射与最终 References 卫生。
- **Prompt / Reviewer 层**负责语义职责：argumentative job、定量锚点 owner、CT.gov source role、same-job replay、source maturity、non-owner 的 `reframe/narrow`。
- 没有新增 per-paper citation cap、全局已引论文降权、evidence preallocation、语义正则 fatal gate 或篇幅硬截断。
- Revision 仍是原 heading 下的 section-atomic 修改；没有虚构当前实现支持真正的 merge/delete/rename。

主要实现如下：

1. 复用现有 `discussion` 作为唯一 terminal role，不新增同义 `synthesis` role；删除新 outline 中的 `conclusion` role。
2. Outline schema 硬范围为 7–12 节，prompt 目标为 7–9 节；首节必须是 `introduction`，末节必须且只能有一个 `discussion`。
3. CT.gov 默认是跨章节 source role。只有用户明确询问 trial landscape/status，或 pending/unpublished trials 本身形成无法压缩进一个 focused paragraph 的独立决策论证时，才允许独立 section。
4. Reviewer 继续输出自由文本，但重复问题必须写明 Anchor、Sections、same/distinct job、Owner、Non-owner action，并显式标注 `OUTLINE-LEVEL CONFLICT`。
5. Revision 根据 reviewer 诊断对受影响 section 做 `reframe/narrow`，并要求 terminal Discussion 只做 qualitative callback 或新推论所需的 minimum field。
6. 新增共享 Markdown H2 scanner，生产写作、revision、assembly 与 E2E 使用同一实现。它识别 CommonMark ATX/Setext H2、前导空格、Tab 和 closing hashes，并忽略 fenced/缩进代码中的伪标题。
7. 标题身份归一化允许装饰性单双引号与 Unicode 横线差异，但每节仍必须只有一个与 outline 等价的 canonical `##` 标题；额外 Conclusion/Summary H2 会被生产门禁拒绝。
8. Legacy `mandatorySections` 分两条兼容通道：structured recovery 只保留 `abstract|discussion`；historical free-text 保留旧 `methods/results` 等未知位置，只把 `conclusion` 折叠为 `discussion`，避免恢复旧 E2E 时丢失 target、affectedClaims 或未知字段。
9. E2E 新增 hard/soft checks。Hard gate 包括完整 `Abstract + outline + References` H2 顺序、唯一 terminal Discussion、无 conclusion role、全部 section 完成、连续 References、无 Unknown、无重复 entry/DOI、无内部 `[E#]`/`ctx-*`/`nct-*` tag；hard failure 以非零退出码结束。

涉及的主要文件：

- `src/Types/DeepResearch.ts`
- `src/Services/Query/DeepResearch/Prompts.ts`
- `src/Services/Query/DeepResearch/Writer.ts`
- `src/Services/Query/DeepResearch/Orchestrator.ts`
- `src/Lib/MarkdownHeadings.ts`
- `scripts/resume-dr.ts`
- `scripts/test-dr-e2e.ts`
- `scripts/test-dr-report-architecture.ts`

### 10.2 回归验证

实施后重新执行：

- `yarn build:check`：通过。
- `scripts/test-dr-report-architecture.ts`：30/30。
- `scripts/test-dr-clinical-trials.ts`：27/27。
- `scripts/test-reference-metadata.ts`：20/20。
- `scripts/test-citation-shorttags.ts`：13/13。

共 90 项专项检查通过。全项目 `yarn lint` 仍有 101 个既有错误，本轮没有用 silent fallback 或放宽断言掩盖它们。

真实 legacy fixture 另外确认：

- structured location 为 `abstract|discussion`；
- historical text 为 `abstract|methods|results|discussion`；
- SURMOUNT-5 target 与 3 条 affectedClaims 完整保留；
- 输入对象未被原地修改。

### 10.3 受控 Writer-stage E2E

成功运行：

- Query ID：`dr-resume-ia-20260723-02`
- 状态：SQLite `queries.status = done`，`error_message = null`
- 墙钟耗时：946.340 秒（15 分 46.340 秒）
- 最终报告：53,185 字符，Abstract + 9 个正文 section + References，共 11 个 H2
- 结构 role：`introduction → foundation → analysis ×5 → application → discussion`
- References：21 条，其中 15 篇论文、6 个 ClinicalTrials.gov records
- Evidence audit：211 个 evidence chunks；涉及 43 篇论文；最终引用 15 篇论文和 6 个 trial；coverage 34.88%；unmatched citation 为 0
- Reviewer：D1=1、D2=2、D3=2、D4=1、D5=1，CRITICAL=0
- Reviewer 后实际重写 Section 2、3、4、7、9，而不是只生成建议文本。

第一次受控运行 `dr-resume-ia-20260723-01` 在第 6/8 节失败。根因是 outline 的直单引号与模型输出的弯双引号被标题门禁误判为不同，自动重试又把 completion marker 放错位置。修复采用标题身份 canonicalization，并加入回归测试；没有通过关闭 H2 门禁掩盖问题。

本次是 Writer-stage resume：复用已完成的 researcher summaries 和 crash 文件中的部分 evaluator handoff，用于隔离验证信息架构，不是同条件 full-pipeline A/B。问题文本还明确要求 `current ClinicalTrials.gov evidence`，因此该 run 不能证明普通 query 默认绝不生成 CT.gov section；若要验证这个默认行为，需要未来另做一条不显式要求 registry landscape/status 的 fresh query。

### 10.4 相对基线的改善

| 指标                   |                  旧基线 |          新报告 |                   变化 |
| ---------------------- | ----------------------: | --------------: | ---------------------: |
| 正文 sections          |                      10 |               9 | 删除双终端结构中的一节 |
| Terminal structure     | Discussion + Conclusion | 唯一 Discussion |                   通过 |
| 文件字符数             |                  59,493 |          53,185 |                 −10.6% |
| 正文约计词数           |                约 7,325 |        约 6,742 |                  −8.0% |
| Terminal 词数          |                约 1,235 |          约 789 |                 −36.1% |
| References             |                      34 |              21 |                 −38.2% |
| 论文来源               |                      28 |              15 |                 −46.4% |
| 正文 citation mentions |                     138 |             115 |                 −16.7% |

“变短”主要来自三件事：删除重复 Conclusion、Reviewer 删除 Section 3 的异质证据并列表、把多处完整 endpoint replay 改为定性 callback。没有使用字符上限或截断器。SURMOUNT-5 的完整 endpoint tuple 现在只在 Abstract 和详细 owner Section 3 出现；terminal Discussion 不再重放完整 `n/N + estimate + CI`。旧报告中 STEP 4 的 `−7.9% versus +6.9%` 跨 Section 7/8 重复，新报告只保留 chronic-treatment 的定性结论。

引用与结构卫生全部通过：References `[1]`–`[21]` 连续，正文使用全部 21 条，无悬空编号、Unknown、重复 DOI、重复归一化标题、重复 rendered entry、`[N][N]` 同号 cluster 或内部 tag 泄漏。

### 10.5 残余问题与代价

本轮是明显改善，不是问题清零：

1. **Section 7 仍有 657 词。** 它已从旧的 NCT inventory 转为 source maturity / evidence-gap 论证，重点是 primary-paper availability、SURMOUNT-MMO pending status 和哪些结论仍不能成立。由于当前 query 明确要求 CT.gov evidence，且 pending morbidity trial 构成独立决策论证，该节可落入已确认的例外；但仍带有明显 registry/status 组织轴。
2. **SELECT endpoint tuple 仍在 non-owner Section 7 重放一次。** Section 4 已完整给出 `8.0% → 6.5%, HR 0.80`；Section 7 为说明 primary publication 可直接验证 MACE，定性说明即可，不必再次给完整数字。这是当前最清楚的一处剩余 anchor replay。
3. **引用来源多样性下降。** Top-1 share 从 14.5% 升到 18.3%，Top-5 从 42.8% 升到 47.0%，HHI 从 0.0566 升到 0.0772；15 篇论文承担 73 次 mentions。另一方面 Gini 从 0.448 降到 0.380，是因为大量只出现一两次的长尾被删除。两者不矛盾：尾部更平，但有效来源数从约 17.7 降到约 13.0。该结果再次证明 raw citation concentration 不能单独代表写作质量。
4. **来源减少快于篇幅减少。** 正文约缩短 8%，论文来源减少 46%。其中一部分是删除噪声和重复 evidence map，但仍需人工确认 mechanism、安全、精神风险、停药维持和特殊人群是否被压缩过头；不能因为报告更紧凑就自动判定信息覆盖更好。
5. **成本观测仍不完整。** 11 个 AgentLoop 的事件估算为 $11.8113；按 catalog cache-read 折扣重算同一批 loop 为 $4.5675。Outline 与两次 Abstract 的直接 `chatComplete()` 没有 usage callback，且 `queries.cost/duration/timings` 为空，因此现有数据不能恢复实际完整 Writer-stage 账单。

### 10.6 当前结论

已确认的两项信息架构方向没有被 E2E 推翻：

- 合并 Discussion + Conclusion 是正确的，显著减少 terminal replay，且没有造成报告被硬截断。
- CT.gov 应按 source role 使用；当 pending trial/source maturity 本身形成独立论证时可以例外成节，但 Reviewer 应继续压缩其中已由 claim owner 完整解释的 published endpoint tuple。

下一轮如果继续优化，优先讨论的不是再加更多 hard gate，而是：

1. 是否在 Reviewer prompt 中把“source-maturity section 不重放已发表 primary endpoint tuple”写成更明确的 owner/non-owner 示例；
2. 如何在减少 same-job replay 的同时保住独立论文来源与论证宽度；
3. 是否值得付出一条 fresh non-registry-explicit query 的成本，验证 CT.gov standalone-section 默认策略。

Research Provenance / Run Manifest 仍按用户决定保持在 §7 待办，不因本次信息架构实施而自动恢复。

---

## 11. Session 3：跨题型自适应 Review（2026-07-23）

### 11.1 问题与用户修正

上一轮 full-pipeline E2E 的正文自然形成“疗效、安全、机制、硬终点、持续性、临床应用”结构。这证明临床比较题能够按 claim 组织，但不能据此把该结构当成通用 review 模板。基础机制、早期临床前、方法学、理论、定性研究及未来尚未枚举的题型，可能需要完全不同的证据形态和叙事路径。

用户进一步明确：

> “这些类型都是列举不完的，所以只能说给示例，说包括但不限于这些，给一些示范，让 agent 自主判断，自主决定。”

因此本轮没有建立 research-type classifier、题型枚举、领域路由表或多套固定模板。所有题型与证据类型只作为非穷举示例；Agent 必须根据实际问题、目标系统、证据成熟度、可用来源和论证需要自主决定。

### 11.2 设计边界

继续沿用“代码管不变量，Prompt 管语义判断”的边界：

- **代码硬约束**只保留：4–12 个 section、首节 `introduction`、唯一末节 `discussion`、H2/引用/References 完整性。4 节对应 Introduction + 两个独立正文论证 + terminal Discussion；少于 4 节无法让 Discussion 真正综合多个论证。
- `foundation` 和内部 `application` role 均为可选。`application` 是兼容旧 outline 的内部名称，语义扩展为 question-appropriate implications/frontiers，不等于临床应用。
- role 只描述叙事功能，不是研究领域、问题类型、研究设计或来源类型的分类法。
- Prompt 中出现的机制、临床、方法学、理论、实验、工程、政策等均明确标为 `include, but are not limited to` 的示例，不构成待填满的菜单。
- 不新增代码层题型判断。Outline Agent 直接根据 Evaluator assessment、Researcher summaries 和 corpus density 形成结构。

### 11.3 实施内容

1. **动态章节数**：schema 从 `min(7)` 放宽为 `min(4)`，通常目标为 4–9；窄题/稀疏题使用 4–5，广题/成熟题使用 6–9，12 仍为上限。四节只在两个正文论证已经足够时使用，禁止把一个 claim 拆开凑数。
2. **可选中间结构**：Foundations 为 0–1；Implications/Frontiers 为 0–1。没有独立论证价值时必须省略，不能为满足模板而生成临床转化、患者选择或市场应用章节。
3. **非穷举的 Deep Analysis**：机制、比较、tradeoff、methodological divide、历史转向、模型边界、causal test 等只作为示例。Agent 可根据证据生成其他 argumentative form。
4. **claim/target-system matched evidence**：非人实验不再因“非人”自动降级。对于限定在细胞、组织、动物、材料或模拟系统内的 claim，匹配系统的 controlled experiment 是直接证据；只有外推到人体或其他系统时才要求 translational bridge。
5. **跨来源角色**：方法学 claim 优先 primary method paper + independent benchmark/ablation/replication；理论和定性问题使用能检验其 claim 的证据形式。上述规则同样是示例，不能替代 Agent 的现场判断。
6. **稀疏领域不凑数**：Coordinator 改为 3–8 个 sub-question；Researcher 的固定“8 篇/4 组”改为随成熟度伸缩。稀疏主题可由 3–5 个关键来源和至少两个独立团队支撑，并明确边界，不能塞入弱相关论文。
7. **Abstract 数字条件触发**：只有存在有意义且可比较的定量测量时才要求 quantitative anchor；定性、理论、机制或稀疏 review 不得虚构数字。
8. **表格条件触发**：只有三个以上来源在真正可比较的维度上回答同一 claim，且表格比 prose 更能揭示模式时才使用。列名由问题决定，不再默认临床式固定列。
9. **Writer 临床上下文条件化**：没有 material clinical snapshot 时，不再注入空 trial inventory；明确禁止无依据制造 clinical/regulatory/patient-selection/market-translation frame。
10. **Reviewer 泛化**：新增 target-system overreach、方法/benchmark source-role mismatch，并明确强共识或证据稀疏领域不需要虚构反方阵营。多个真正独立来源存在时应综合；唯一权威记录、primary experiment、formal result、dataset 或 method paper 可以单独承担边界明确的 claim，不能为凑 citation cluster 引入弱来源。

### 11.4 回归矩阵

零网络架构测试新增非穷举示范 fixture：

| 示例            | 验证目的                                                                     |
| --------------- | ---------------------------------------------------------------------------- |
| 基础机制 6 节   | 可有 Foundation，但无 Application；围绕 perturbation、竞争模型和系统边界组织 |
| 方法学 5 节     | Foundation/Application 均可缺失；验证 focused review                         |
| 早期临床前 6 节 | `application` 可表示下一步实验与 development implications，不代表临床疗效    |
| 临床比较 7 节   | 保留既有 clinical source-role 与 terminal Discussion 回归                    |
| 证据稀疏 4 节   | 两个独立正文论证足以支撑 terminal synthesis，不为达到 5 节制造 filler        |
| 边界 fixture    | 3 节拒绝、13 节拒绝，确认只保留最小结构不变量                                |

这些 fixture 不断言固定标题，也不定义完整题型集合；它们只证明系统不会把已知示例误当成唯一模板。`scripts/test-dr-report-architecture.ts` 当前为 45/45 通过。

同步回归结果：

- `scripts/test-dr-report-architecture.ts`：45/45；
- `scripts/test-dr-clinical-trials.ts`：27/27；
- `scripts/test-reference-metadata.ts`：20/20；
- `scripts/test-citation-shorttags.ts`：13/13；
- 合计 105 项专项检查通过；
- `yarn build:check`：通过；
- 针对 `DeepResearch.ts`、`Prompts.ts`、`Writer.ts` 的 ESLint：通过。

### 11.5 当前判断

这次修改不是从“一套临床模板”切换到“多套领域模板”，而是删除模板层面的错误前提：

- Agent 决定内容结构；代码只验证可判定的不变量。
- 来源优先级由 claim 和 target system 决定，不存在全局统一的“人类 > 动物 > 细胞”排序。
- 示例用于展示可行推理路径，不用于封闭可能空间。

后续若做 live regression，应选择至少一条非临床问题，但测试目标应是发现新的结构偏置，而不是证明几个示例已经覆盖所有研究类型。
