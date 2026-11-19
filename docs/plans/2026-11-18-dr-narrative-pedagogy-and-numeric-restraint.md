# DR 叙事漏斗、散文数字节制、自包含专栏与尾章综合展望：设计文档

> 日期：2026-11-18
> 状态：已实施并完成冻结检查点回放验证（`5a55a984`）
> 调研类型：方向型（Directional — 问题与目标明确，跨学科与管线双向求证可行机制）
> 前置：[2026-07-23-dr-report-information-architecture-and-provenance.md](./2026-07-23-dr-report-information-architecture-and-provenance.md)、[2026-10-24-dr-writing-quality-vs-human-reviews.md](../research/2026-10-24-dr-writing-quality-vs-human-reviews.md)、[2026-11-18-dr-introduction-and-prompt-generalization.md](../reports/2026-11-18-dr-introduction-and-prompt-generalization.md)、[2026-11-18-dr-callout-box-design.md](./2026-11-18-dr-callout-box-design.md)

## 1. 问题定义

在完成 `W-25` 可折叠专栏（Callout Box）与引言中层修改后的 BNCT 写作回放（`dr-w25-replay-bnct`）人工通读中，暴露出四类相互耦合的综述可读性与结构缺陷：（1）**引言漏斗过陡且数字轰炸**，首句直接切入 1951 年硼砂注射个案与 1991 年基底节毛细血管内皮 `~10 Gy-Eq` 剂量学重读，非细分方向读者缺乏母问题与机制坐标系；（2）**正文沦为数字密集型说明书**，散文句均精度数字高达 `0.74–1.05` 个/句（带表章节 `38%–57%` 的小数直接复读本节表格单元格），掩盖了因果推理主线；（3）**专栏电报化且难以独立理解**，谜语式标题配合无主谓语的数字残句，外加专栏字数挤占了章节主体散文预算；（4）**尾章缺失全文综合与未来展望**，收尾章 `41%` 篇幅被大纲塞入的微观蒙特卡洛计算占据、`26%` 被细碎未核实声明免责占据，仅剩两句收束。本设计的目标是重塑 DR 写作阶段（`Outline → Section Writer → CalloutBoxes → Reviewer`）的跨智能体契约，在**零领域过拟合**的前提下同时解决上述四项缺陷。**成功标准：** 在同一冻结研究检查点（及跨学科/窄问题对照）的写作回放中，（a）引言首段在零实验小数、`±` 与 `CI` 的前提下建立不高于一层母问题的背景与核心机制锚点；（b）带结果对比表的章节实现正文对表内单元格小数的零复读，散文句均精度数字降至人类综述区间（`≤ 0.25` 个/句）且不违反 SWiM 第 8 条退化为“投票计数”；（c）专栏（`0–2` 个，无必要时为 `0`）具备直白标题、引导语与完整语法句，且不挤占主体散文字数预算；（d）单一收尾章（`role = "discussion"`）稳定产出跨章核心权衡总结与锚定实证瓶颈的具体未来研究/工程/评价展望。

## 2. 调研发现

### 2.1 决策上下文

**硬约束（Hard constraints）**

- **严禁领域过拟合：** 规则必须同时适配生物医药、计算机/AI、经济学、化学/材料、心理学/公共政策，以及窄临床 PICO 问答与具体实验设计备忘录，严禁把“疾病背景→旧疗法不足→新疗法问题”硬编码进通用写作指令。
- **事实溯源不变量（第一原则 #12）：** 所有经验事实与研究结果必须可溯源至 `[E#]`；未来展望不得激励模型为未发表推论伪造引用标签。
- **报告信息架构不变量（2026-07-23 确立）：** 维持单一收尾章节（`role = "discussion"`）与文末独立的数据与证据可用性声明（`Availability`），不设 Executive Summary，不新增独立 `## Conclusion` 章节，不在尾章逐节复述正文结果。
- **Prompt 卫生与前缀缓存（教训 #69）：** 模型可见提示词与校验反馈严禁出现半角/全角分号与破折号（`BAD` 反例除外）；共享系统提示词净词数不膨胀，角色专属规则必须置于前缀缓存边界之后的 `inferredRole` 代码分支内。

**假设及其验证状态（Assumptions & challenged status）**

- _假设 1：“优秀人类综述总是先用几段宏观漏斗铺垫母领域，再引出核心研究对象。”_ —— **被推翻（部分修正）**：打开 7 篇非生医顶刊综述全文核查，Dell 2025（_JEL_）与 Brooks 2020（_Lancet_）在**第 1 句**即定义核心概念，Gao 2024（CS）与 Dütting 2024（合同理论）在**第 2 句**定义。真正跨学科成立的不变量不是“推迟核心概念”，而是**首段（第 1–7 句内）在至多往上一层母问题语境下平实交代“对象是什么、为何重要、既有基线卡在哪”，且引言全程零实验小数、`±` 与 `CI` 轰炸**。
- _假设 2：“把 `Outline.direction` 瘦身成一句话主题口号，就能无损消除正文报数。”_ —— **被推翻**：代码审计证实 `writeSectionWithAgentLoop`（`Writer.ts:1179-1357`）**完全不接收** `handoff.evaluatorAssessment`（25K–34K 字符）与 `handoff.researchSummaries`（69K–149K 字符），且 `SectionInventory.ts:24-33` 依赖 `section.direction` 做段落向量召回。若删掉具名研究、队列、模型与机制线索，Evaluator 识别出的跨研究矛盾与建表对象会直接断流；因此必须**只禁具体数值/统计元组，强制保留具名实体锚点与比较轴**。
- _假设 3：“只要把正文数字一律赶进表格或删成定性描述，文章就会更像人类专家综述。”_ —— **被部分推翻（存在条件性失效）**：Cochrane Handbook 第 12 章与 SWiM 指南（`BMJ` 2020）证明，当某节在**无结果对比表**承载的情况下对比 2–3 项定量研究时，删去效应量、样本量与置信区间会退化为方法学上不可接受的“方向/显著性投票计数（vote counting）”。正文去数字必须**以同节是否已有结构化结果表为前提分流**。
- _假设 4：“尾章缺少总结与展望，是因为 Section Writer 违背了 `discussion` 指令。”_ —— **被推翻**：数据库与轨迹取证锁定三处结构性根因：（a）倒数第二章 `role = "application"`（§8「前沿的脱耦」）提前消耗了全部前沿与临床走向；（b）`WriterPrompts.ts:269` 要求尾章 `"Make NEW cross-cutting connections... Do NOT summarize"`，迫使大纲把无处安放的蒙特卡洛/PHITS 区室计算塞进 §9 `direction`；（c）`Writer.ts:1340` 无条件命令尾章写一段未核实证据缺口权衡，即便该次运行全部 13 条 `unresolvedSourceClaims` 均为局部 `section_only`（`main_conclusion` 为 `0`）。
- _假设 5：“Nature Reviews 式的 `200–500` 词专栏是所有学科综述的通用组件。”_ —— **被推翻**：实测 4 篇 CS、经济学、化学综述（Gao / Minaee / Dell / Liu & Corma）的专栏数均为 `0`；且单栏网页（`76ch`）可折叠卡片面临显著的“横幅/侧栏盲视”，必须将专栏设为**跨学科可选（默认 `0`）、单栏网页适度收短（`200–380` 字）并严格满足可跳过不变量**。

**已观察到的实测证据（Observed evidence）**

- **跨学科 10 篇人类标杆综述全文测量（3 篇生医 _Nature Reviews_ + 7 篇非生医顶刊/高被引综述）：**
  - 生医 _Nature Reviews_（Hou 2021 / Pardi 2018 / Mitchell 2021）：引言与尾章精度数字（小数、`±`、`CI`、`HR`）密度均为 **`0.00`/句**，主体正文为 **`0.00–0.05`/句**。
  - 非生医 7 篇全文（共 `7,439` 词 / `276` 句引言）：6/7 篇引言小数密度为 **`0.00`/千词**（仅 Brooks 2020 扩展背景出现 1 处 `8·3%`），7/7 篇引言 **`±` 与 `95% CI` 全为 `0`**；带定量对比表的综述中，表内小数密度是主体散文的 **137–610 倍**（Minaee 2024：`142.78` vs `0.88`/千词，`162×`；Dell 2025：`237.76` vs `0.39`/千词，`610×`；Liu & Corma 2018：`217.95` vs `1.59`/千词，`137×`）。
- **CiteMine 本库 6 次完整 DR 运行 + `dr-w25-replay-bnct` 对照测量：**
  - 主体散文精度数字密度高达 **`0.74–1.05`/句**（人类标杆的 15–25 倍）；
  - 11-18 在引言指令加入 `"quantitative limit, or empirical outcome"` 后，`dr-w25-replay-bnct` 引言精度数字从前 5 次运行均值 `0.08/句` **飙升 10 倍至 `0.87/句`**；
  - `dr-w25-replay-bnct` 大纲在 `section.direction` 中每节预填了 `6–12` 个具体数字，带表章节（§§3–7）正文中有 **`38%–57%` 的精确小数直接重复了同节表格单元格**；
  - 窄问题运行（`7t29dy` 近视联合干预 PICO、`2wojeg` 单抗 PK 变异、`9otlae` 微塑料细胞毒性实验备忘录）因背景文献把 `corpusOverview.totalPapers` 推高至 `60–110+` 篇，**全部膨胀成了 9 章**；
  - `last-dr-report.md` 第 2 节（`foundation`，预算 `560–800` 字）因 `sectionLengthBudget` 未排除专栏字符，84 字的专栏已将主体散文挤压至 `481` 字。

**用户确认的设计决定（User decisions，2026-11-18）**

1. **防过拟合总原则：** 脑肿瘤与毛细血管内皮改写句仅作说明性举例，严禁写死生医或单一学科模板。
2. **引言高度与章节分档：** 首段在至多往上一层母问题语境下（或首句直接给出直观操作定义）立住研究对象与基线局限，引言全程禁具体实验小数、`±` 与 `CI`；大纲章节数改按问题本身口径宽窄（宽综述 `6–9` 章 / 窄问题 `4–6` 章）分档。
3. **表文数字分工：** 大纲 `direction` 禁填具体实验读数但保留具名研究/机制锚点与比较轴；有结果表（`≥ 3` 项对比）时表内承载精确数字、正文零单元格复读；无表承载的 2–3 项定量对比、Meta 汇总效应或相变阈值保留核心效应量与区间以防退化为投票计数。
4. **专栏定位与尺寸：** 全篇 `0–2` 个（无必要时默认 `0`），目标 `200–380` 中文字符（硬上限 `500` 字），强制“直白名词性标题 + 1–2 句引导语 + 主谓宾完整解释句”，与正文字数预算解耦并遵守可跳过不变量。
5. **尾章结构与角色边界：** 保持单一收尾章（`discussion`），强制包含“拉远镜头综合全文主线权衡”与“锚定已引证瓶颈（`[E#]`）的条件式未来方向”两步；无独立落地现状板块时不设倒数第二章 `application` 抢跑前沿，`section_only` 级未核实声明不再倾倒进尾章。

**剩余不确定性（Remaining uncertainty）**

- 窄问题（4–5 章）下将引言四步功能自然压缩进 2 段短文时，不同学科（如纯算法机制 vs 临床单药 PICO）的段落呼吸感需在后续实测运行中继续观察。
- 尾章“引瓶颈前提 `[E#]`、不伪引未来结果”豁免上线后，独立 Reviewer 在 D3（过度外推）与 D4（未引用断言）上的误报率变化需通过修订台账（disposition）跟踪校准。

### 2.2 证据台账（Evidence Ledger）

| 结论 / 命题                                                                                                                                               | 来源与类型（均已打开核实）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 访问日期   | 实际支持内容                                                                                                                                                                                     | 反面证据 / 适用边界                                                                    | 对本设计的适用性                                                                             | 质量评级                                               | 复查触发条件                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------- |
| 跨学科人类综述引言几乎零精度统计值，且在首段第 1–7 句内给出核心概念与紧邻母问题语境                                                                       | 7 篇非生医全文实测：Gao 2024 (`arXiv:2312.10997v5`)、Minaee 2024 (`arXiv:2402.06196v2`)、Dell 2025 (`arXiv:2407.15339v1`)、Dütting 2024 (`arXiv:2412.16384v1`)、Lövdén 2020 (`PMC7425377`)、Brooks 2020 (`PMC7158942`)、Liu & Corma 2018 (`PMC6061779`) + 本库 `docs/research/refs/` 3 篇 _Nature Reviews_                                                                                                                                                                                                                                                        | 2026-11-18 | 6/7 篇非生医引言（`6,041` 词）小数为 `0`，7/7 篇 `±` 与 `CI` 全为 `0`；生医 3 篇引言精度数字全为 `0.00/句`；核心概念在 S1–S7 内明确定义                                                          | 临床系统评价偶见宏观患病率整数百分比，但仍不出现单研究 `mean ± SD` 或多参数阈值清单    | 直接约束 `introduction` 分支规则：禁实验小数/`±`/`CI`，首段立概念与 1 层语境                 | **High**                                               | 用户显式要求写监管简报而非文献综述时         |
| 综述面向高年级本科生及邻近领域读者，重在阐释含义而非罗列结果；但退回两层写教科书背景会导致读者流失                                                        | _Nature Reviews Materials_ 投稿指南 (`nature.com/natrevmats/for-authors/preparing-your-submission`)、Mensh & Kording 2017 (`PMC5619683`)、Pautasso 2013 (`PMC3715443`)、_J Cell Biol_ (`PMC2172395`)                                                                                                                                                                                                                                                                                                                                                              | 2026-11-18 | 官方指南明确“accessible to readers working in related disciplines”与“discuss the implication... rather than simply describe a study's findings”；Mensh & Kording Rule 6 警示教科书式宽泛导言陷阱 | 跨学科方法教程（如 Dell 2025 _JEL_）会花更多篇幅解释基础机制，但首句仍直接锚定核心方法 | 为引言设立“至多往上一层母问题”的上限护栏，防回退到 6–7 月宇宙起源式开头                      | **High**                                               | 稳定修辞学规律，无需重查                     |
| 有定量对比表时，表内小数密度是正文的 `137×–610×`；正文数字仅承担跃升差值、数量级锚点、无表汇总效应与相变边界四类职能                                      | Minaee 2024、Dell 2025、Liu & Corma 2018、Lövdén 2020、Brooks 2020 全文表文分离统计                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 2026-11-18 | 表 vs 文小数/千词：Minaee `142.78` vs `0.88` (`162×`)；Dell `237.76` vs `0.39` (`610×`)；Liu & Corma `217.95` vs `1.59` (`137×`，`±` 表内 8 处 vs 4 万词正文 2 处）                              | 纯分类学综述（Gao 2024）正文与表格均为 `0.00` 小数/千词                                | 直接支撑“表内放明细、正文零单元格复读 + 四类合法留数场景”                                    | **High**                                               | 未来引入数值图表渲染（`W-13`）分流表格数据时 |
| 无表承载的 2–3 项定量研究对比若删去效应量、样本量与置信区间，会退化为方法学禁止的“投票计数”                                                               | Campbell et al. 2020 SWiM (`PMC7190266`)、McKenzie & Brennan _Cochrane Handbook_ v6.5 Ch. 12 (`cochrane.org/.../chapter-12`)                                                                                                                                                                                                                                                                                                                                                                                                                                      | 2026-11-18 | Cochrane §12.2.2 将显著性投票计数列为 unacceptable；SWiM 第 7–8 条要求叙述综合明确交代研究数、样本量、标准化指标与效应幅度/范围（及 CI）                                                         | 纯定性机制或理论推演不适用效应量报告要求                                               | 作为正文去数字的硬安全阀：区分“有表分流”与“无表小样本对比”                                   | **High**                                               | Cochrane / EQUATOR 更新 SWiM 标准时          |
| Section Writer 不接收 `evaluatorAssessment` 与 `researchSummaries`，且 `SectionInventory` 用 `direction` 做向量召回；6 个主流自动综述系统大纲均零原始数值 | 本地源码审计 [Writer.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/Writer.ts#L1056-L1357)、[SectionInventory.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/SectionInventory.ts#L24-L33)；STORM (`2402.14207`)、SurveyX (`2502.14776`)、SurveyForge (`2503.04629`)、Scholar QA (`2504.10861`)、OpenScholar (`2411.14199`)、AutoSurvey (`2406.10252`) | 2026-11-18 | `evaluatorAssessment` 仅在 `Writer.ts:1071` 传入大纲；6 个外部系统大纲全部只传概念边界与子轴，SurveyX 用原始全文替代结构树会使结构分 `4.91→4.08`、引用 F1 `81.52→58.23`                          | CiteMine 的 Evaluator 报告含跨研究裁决线索，若连具名研究锚点一起删掉会造成下游失忆     | 决定 `Outline.direction` 契约：禁原始数值元组，强制保留具名研究/模型与比较轴                 | **High**                                               | 重构 Writer 上下文传递架构时                 |
| _Nature Reviews_ 与 _Trends_ 严控展示元素总数与表格列宽，Box 为教学型可选脚手架；单栏网页折叠卡片受横幅盲视与分心效应约束，必须满足可跳过不变量           | _Nature Reviews_ Format Guide PDF (`nature.com/documents/natrev-articleformatguide-review.pdf`)、_Trends_ Author Guide (`cell.com/trends/cognitive-sciences/authors`)、Google Style Notices (`developers.google.com/style/notices`)、MS Learn、NNGroup、Castro-Alonso 2021 (`PMC7940870`)                                                                                                                                                                                                                                                                         | 2026-11-18 | _NR_ 图表 Box 合计 `≤7`、表格文字列 `≤7`、印刷 Box `200–500` 词；_Trends_ Box `≤400` 词；CS/经济/化学 4 篇综述 Box 全为 `0`；Google 明确要求跳过 Box 仍须完全读懂主线                            | 印刷双栏排版可容纳 `400–500` 词大专栏，但 `76ch` 单栏网页过长会打断阅读节奏            | 支撑 `0–2`（默认 `0`）上限、`200–380` 字单栏网页尺寸、正文字数预算解耦与可跳过不变量         | **High**（规范与盲视机制）/ **Medium**（网页字数切点） | 上线双栏 PDF 排版或收集真实展开率数据后      |
| 尾章综合与展望的配比随体裁在 `16%:84%` 至 `63%:37%` 间变化；自由脑洞与严苛引用审查共同造成“过度外推 vs 万金油空话”钳制                                    | 6 篇非生医尾章全文测量；Si et al. 2024 (`arXiv:2409.04109`)、AutoSurvey (`2406.10252`)、SurveyForge (`2503.04629`)、FutureGen (`2503.16561`)；本库 `data/app.db` 轨迹取证                                                                                                                                                                                                                                                                                                                                                                                         | 2026-11-18 | 人类尾章均从正文已暴露的机制/测量盲区演绎未来方向；LLM 无锚构思同质化严重，且把旧文献挂在未来预测上占引用失真大头                                                                                | 教程型综述（Dell 2025）尾章可短至 158 词，不宜强锁生医试验方案句式                     | 支撑单一 `discussion` 的“跨章综合 + 引前提 `[E#]` 的条件式展望”及 Reviewer D1/D3/D4 对称豁免 | **Medium**                                             | 下一次非生医完整 DR E2E 运行后复核           |
| 单次提示词叠加过多全局条件规则会导致显著的指令遵循率衰减与跨角色串扰                                                                                      | IFScale (`arXiv:2507.11538`)、ComplexBench (`arXiv:2407.03978`) + `Writer.ts` 提示词长度审计                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 2026-11-18 | 随指令数与嵌套条件深度增加，前沿模型遵循率显著下降且出现首尾偏好偏差                                                                                                                             | 代码分支按 `inferredRole` 投递仅暴露当前章节所需规则，不增加单次条件嵌套               | 共享提示词原位收紧不增重，角色规则严格隔离在 `Writer.ts:1327-1344` 角色槽位                  | **Medium**                                             | 切换主力写作模型家族时                       |

### 2.3 维度一：跨学科引言高度与问题粒度自适应

**Recommendation:** 引言采用领域无关的 **“至多往上一层母问题语境（At-Most-One-Ring-Up）+ 首段立核心概念 + 零实验小数/误差项”** 渐进漏斗；大纲章节数改按**用户问题本身口径宽窄**而非检索库论文总数分档。 `[Source quality: High]`

**Adversarial check（反方检验）：** 放宽引言背景极易滑向 2026 年 6–7 月曾出现过的“宇宙起源/教科书陈词滥调”（Mensh & Kording Rule 6 指出宽泛教科书导言会直接劝退专业读者），而方法学或经济/CS 综述（如 Dell 2025、Gao 2024）往往首句或次句即定义核心对象。通过设定**上界（至多紧邻母问题层，禁退回两层写常识）**与**下界（首段内必须用平实语言点明核心研究对象及其基线瓶颈，禁首句直接抛孤立历史个案或实验参数表）**，同时兼容宽综述与窄专题。

**关键发现与设计含义：**

- 跨 10 篇人类综述（3 篇生医 + 7 篇 CS/经济/社科/化学），引言无一例外避开了 `mean ± SD`、`95% CI` 与实验亚组小数，仅使用数量级或整数物理尺度（如 `< 1 nm`、`millions to billions`）。因此必须撤回 11-18 在引言指令中诱导报数的 `"quantitative limit"` 字眼，明确**引言用定性因果或数量级锚定核心张力，精确实验数据留给正文与表格**。
- 本库 3 个窄问题运行（`7t29dy`、`2wojeg`、`9otlae`）全部因背景论文推高 `totalPapers` 而被拆成 9 章。`WriterPrompts.ts:302` 必须明确：章节数由**问题的概念跨度与独立分论点数**决定（窄机制/单干预 PICO/具体实验方案 `4–6` 章，宽领域全景综述 `6–9` 章），不得因检索池文献多而拆碎分论点。

### 2.4 维度二：全管线数字节制、不对称交接与表文分工

**Recommendation:** 在 `Outline`、`Section Writer` 与 `Reviewer` 三处同步实施**“具名锚点留大纲、多维明细进表格、无表对比保效应、正文散文讲因果”**的守恒契约。 `[Source quality: High]`

**Adversarial check（反方检验）：** 两项反方风险均已坐实并建立对策：（1）由于 `writeSectionWithAgentLoop` 看不到 `evaluatorAssessment`，若将 `Outline.direction` 过度删减为抽象口号，Evaluator 提炼的关键队列/模型名与矛盾归因会断流——因此 `direction` 必须保留**具名研究/系统/机制标识与比较轴**，仅剥离具体实验数值；（2）若某节无结果表却一刀切删光 2–3 项定量研究的效应量与区间，会违反 SWiM 第 8 条并沦为 Cochrane 第 12 章禁止的“投票计数”——因此去数字规则必须按“同节是否有结果对比表”条件化执行。

**关键发现与设计含义：**

- **大纲层去数值化：** 与 STORM、SurveyX、SurveyForge、Ai2 Scholar QA、OpenScholar、AutoSurvey 一致，`section.direction` 与 `section.table` 严禁预填具体结果读数（`%`、`p`、`HR`、`±`、中位生存期、分数明细），彻底切断 Section Writer 把大纲数字当必背核对单逐条塞进散文的根源。
- **表文分工与四类合法正文数字：** 当同节存在对比表（`≥ 3` 个平台/队列/模型，文字表建议 `≤ 7` 列）时，精确小数、`±`、样本量与次要指标全部归表，**正文严禁复读表格单元格小数**，只允许提炼 `1` 个跨度/跃升幅度来支撑机制判断；当无表承载时，正文仅在四类高杠杆位置保留数字：① 反直觉性能/疗效跃升差值；② 算力/剂量/规模数量级锚点；③ Meta 汇总效应量或无表 2–3 项定量对比的标准化效应量 + 区间/样本量（防投票计数）；④ 决定机制切换的物理/生理阈值边界。

### 2.5 维度三：教学型专栏（Callout Box）自包含规范与预算解耦

**Recommendation:** 专栏维持全篇 `0–2` 个（无术语/口径混淆时默认 `0`），单栏网页目标长度设为 **`200–380` 中文字符 / `130–240` 英文词**（代码硬上限放宽至 `500` 中文字符 / `320` 英文词），强制“直白名词性标题 + 1–2 句语境引导 + 主谓宾完整句子”，并与章节主体散文字数预算完全解耦。 `[Source quality: High / Medium]`

**Adversarial check（反方检验）：** 针对单栏网页（`max-w-[76ch]`）折叠卡片的横幅盲视（Google / MS / NNGroup）与认知负荷中的分心/冗余效应（Castro-Alonso et al. `PMC7940870`），若专栏过长（如印刷刊 `500` 词）会打断纵向阅读流，若把核心前提藏进默认可折叠的专栏则会导致跳过专栏的读者看不懂正文。通过控制单栏网页适中体量（`200–380` 字）并强制执行**可跳过不变量（Skippability Invariant）**化解。

**关键发现与设计含义：**

- 原 `120–260` 字目标（硬上限 `380` 字）过窄，直接诱发了 `专栏 1. 阈值不是一条线` 的谜语式标题与无谓语数字残句；放宽至 `200–380` 字（硬上限 `500` 字）后，足以容纳 1–2 句引导语（交代为何该概念/口径易混淆）+ 3–4 句完整解释。
- 必须在 `Writer.ts:1310` 明确声明 `Length budget` **仅计算主体散文（不含 Markdown 表格、专栏引用块与 Mermaid 代码块）**，修复 `foundation` 节主体散文被专栏挤短的缺陷；同时在 `ReviewIssues.ts:214-218` 的 `formatAntithesisCounts` 中过滤 `^>\s?` 行，防止专栏文本计入正文二元对立句式配额。

### 2.6 维度四：尾章跨章综合、前提锚定式展望与指令负载隔离

**Recommendation:** 收紧倒数第二章 `application` 的触发条件以防掏空尾章；将单一收尾章（`discussion`）重构为 **“拉远镜头的跨章核心权衡综合 + 锚定已引证瓶颈（`[E#]`）的条件式未来展望”**，对 `main_conclusion` 级未核实缺口按需门控，并在 Reviewer D1/D3/D4 同步对齐引用审校标准。 `[Source quality: High / Medium]`

**Adversarial check（反方检验）：** 针对 LLM 自由构思同质化（Si et al. 2024）与严苛引用审查导致的“过度外推 vs 万金油套话”双面钳制（AutoSurvey / SurveyForge），禁止无锚脑洞，确立**“引瓶颈前提、不伪引未来结果”**的条件式推演契约；针对长提示词多分支衰减（IFScale / ComplexBench），所有角色专属规则仅在代码判定 `inferredRole` 命中时注入末尾槽位。

**关键发现与设计含义：**

- **消除 `application` 对尾章的抢位：** 在 `WriterPrompts.ts:260, 268` 明确：`role = "application"` 仅在问题存在独立的“已落地工程部署 / 现行临床方案 / 已实施政策实践”板块时才可选设立，严禁用它提前消费“开放挑战与未来研究方向”（后者归属唯一的尾章 `discussion`）。
- **尾章双动作与体裁自适应：** 撤回容易引发误解的泛化禁令 `"Do NOT summarize"`，改为明确区分**禁止逐节复述结果明细（no section-by-section replay）**与**必须拉远镜头提炼贯穿全文的 2–3 条核心权衡或机制结论（integrative synthesis）**；随后基于正文中带 `[E#]` 的实证瓶颈、测量盲区或矛盾根源，推演具区分力的未来实验、架构改进、表征手段或评价标准，体裁随学科自适应，不强套临床试验模板。
- **未核实声明门控：** `Writer.ts:1340` 改为由代码检查 `handoff.unresolvedSourceClaims.some((c) => c.materiality === "main_conclusion")`：仅当存在影响全文主结论的实质性证据缺口时才注入置信度校准提示，杜绝把 `section_only` 细枝末节倾倒进尾章。

---

## 3. 设计讨论

> 记录从用户通读反馈、初步方案、补充调研纠偏到最终拍板的完整推理链。

### 3.1 决策一：引言如何做到“平滑漏斗”且绝不在跨学科问题上过拟合？

讨论起点来自用户对 BNCT 回放引言的直接批评：_“1951 年 Brookhaven 的首位患者只接受了静脉注射的硼砂……这个让人看不懂……不够漏斗，太陡了，既然是脑肿瘤，是不是第一句话应该是脑肿瘤是什么，为什么险恶，在bnct出现之前有哪些手段，哪些不足，然后bnct出现之后又是怎么样的，然后有什么问题，引入到本文的论述核心”_，紧接着用户给出了一条决定全局边界的关键约束：_“提醒你一下 我这个只是举例，不要过拟合了”_。

如果机械照搬例子字面结构，把引言规则写成“先介绍疾病与危害、再评述既有疗法不足、最后引出新技术”，一旦遇到计算机科学（如稀疏注意力机制）、经济学（如合同理论或深度学习计量）或窄机制/实验设计问题，就会制造出荒谬的生医八股或“从宇宙大爆炸讲起”的教科书废话（Mensh & Kording Rule 6 警告的读者流失陷阱）。补充调研进一步推翻了“好综述都靠多段铺垫推迟核心概念”的直觉：在打开全文测量的 7 篇非生医顶刊综述中，Dell 2025（_JEL_）与 Brooks 2020（_Lancet_）在第 1 句就直接定义核心研究对象，Gao 2024 与 Dütting 2024 在第 2 句定义。真正让 BNCT 回放显得突兀的根源有两处：一是首句跳过了“紧邻母问题与核心机制原理”直接掉进 1951/1991 年的局部剂量复盘；二是 11-18 前一轮提示词加入 `"quantitative limit, or empirical outcome"` 后，引言精确数字密度暴涨 10 倍至 `0.87`/句，而 10 篇跨学科人类标杆综述的引言几乎是**零实验小数、零 `±`、零 `CI`**。同时，本库审计还发现窄问题因背景文献数量多被一律拆成了 9 章。

据此收敛并经用户确认的方案是：不规定任何学科专属题材，只规定**认知高度与信息密度边界**——（1）首段从**至多往上一层的紧邻母问题语境**（或首句对核心研究对象的平实功能定义）切入，在第 1 段内向邻近领域读者交代清楚“核心对象是什么、母问题为何棘手、既有基线卡在哪”，随后再引出核心证据张力与本文组织线索；（2）**引言全程禁填单研究实验小数、`±` 误差项与置信区间**（仅允许数量级或整数物理尺度边界）；（3）大纲章节数改按**用户问题的概念口径宽窄**（窄问题 `4–6` 章、引言 `2–3` 短段；宽领域综述 `6–9` 章、引言 `3–4` 段）而非 `corpusOverview.totalPapers` 分档。

### 3.2 决策二：正文如何消除“数字说明书感”，同时不丢失关键证据与不退化为投票计数？

用户在通读时指出了第二个核心痛点：_“而且写的有点太详细了，全是数字，实际上很多数字是没必要引用的，或者说，只用于支持你的观点，比如举个例子（因果关系和事实并不一定正确，只用于说明）：xxx等人指出【1】，毛细血管内皮对于射线的耐受很弱，因此这可能促使美国的 BNCT 临床研究长期中止”_。

围绕“怎么把散文里的数字减下来”，调研经历了两次重要的反方纠偏：

1. **为什么不能简单把 `Outline.direction` 砍成抽象标题口号？** 管线取证发现，大纲阶段每节 `direction` 塞入 `6–12` 个具体数值确实是下游 Section Writer 逐条报数的直接推手（6 个主流开源/学术综述系统大纲均为零原始数值）；但 CiteMine 的 `writeSectionWithAgentLoop` 并不接收 `evaluatorAssessment` 和 `researchSummaries`，且 `SectionInventory` 依赖 `direction` 做向量召回。如果连同具名研究、队列、模型标识与比较维度一起砍掉，Evaluator 辛苦归并的跨研究矛盾就会在交接时丢失。因此，**被否决的替代方案**是“将 `direction` 简化为纯概念一句话”；**采纳方案**是“在 `direction` 与 `table` 描述中严禁出现具体结果数值与统计元组，但强制保留具名研究/队列/平台锚点与比较维度”。
2. **为什么不能一刀切禁止正文出现效应数字？** 跨学科全文测量显示，在有对比表的章节中，人类综述表内小数密度是正文的 `137×–610×`，而 CiteMine 带表章节正文中竟有 `38%–57%` 的小数在重复本节表格单元格；然而，Cochrane Handbook 第 12 章与 SWiM 指南（`PMC7190266`）以及 Lövdén 2020、Brooks 2020 的正文实例证明，当某处比较 2–3 项定量研究且**没有结果对比表承载**时，删光效应量、样本量与置信区间会退化为方法学严禁的“投票计数”，本库 10-24 Replay B 也曾验证过丢失定量锚点的代价。

最终经用户拍板的分流规则为：**以“同节是否有结构化结果对比表”为分界线**——（1）有对比表（`≥ 3` 个比较对象，文字表列数建议 `≤ 7`）时，精确小数、`±`、CI 与次要终点全部进表，**正文对表内单元格小数零复读**，只用定性因果句或至多 `1` 个跨度/倍数锚点阐述规律；（2）无表承载处，默认采用用户示例式的“定性因果判断 + `[E#]`”，仅在四类高价值位置保留单个代表性数字（反直觉跃升幅度、规模/成本数量级、无表 2–3 项对比或 Meta 汇总的标准化效应量+区间、决定机制切换的阈值边界），严禁在同一句连串堆砌 `mean ± SD`、样本量与次要指标。

### 3.3 决策三：专栏（Callout Box）如何从“电报体天书”变为自包含且可跳过的教学卡片？

用户直接贴出了回放生成的 `专栏 1. 阈值不是一条线` 全文并指出：_“这个让人看不懂”_。代码与期刊规范双向核查揭示了三个叠加原因：（1）`CalloutBoxes.ts` 此前设定的 `120–260` 字目标（硬上限 `380` 字）远低于 _Nature Reviews_（`200–500` 词）与 _Trends_（`≤ 400` 词）的教学专栏容量，迫使模型砍掉主谓语和背景句，只剩电报式数字残片，还起了谜语式反讽标题；（2）`Writer.ts:1310` 的章节字数预算没有排除专栏字符，导致专栏直接吃掉 `foundation` 节主体散文配额；（3）跨学科实测发现 CS、经济学、化学 4 篇综述专栏数全为 `0`，且网页 UX 与认知负荷文献证明单栏折叠卡片极易被读者跳过。

在权衡专栏字数时，**被否决的两个极端方案**分别是：维持 `120–260` 字上限（无法写出完整引导句与语法句），或照搬印刷双栏期刊放开到 `500` 英文词 / `800` 中文字（在 `max-w-[76ch]` 单栏网页中会形成喧宾夺主的长墙卡片）。最终经用户确认：全篇维持 `0–2` 个（无术语、测量口径或判别标准混淆时**默认 `0`**），目标长度定为单栏网页最舒适的 **`200–380` 中文字符 / `130–240` 英文词**（代码校验硬上限 `500` 中文字符 / `320` 英文词），强制“直白名词性标题 + 1–2 句语境引导语 + 主谓宾完整解释句”，**完全不计入章节主体散文字数预算**，并严格执行**可跳过不变量**（主线结论必须在正文中写明，读者即使不展开专栏也绝不断链）。

### 3.4 决策四：尾章如何稳定产出“总结前文 + 未来展望”，同时避开角色抢位与引用钳制？

用户在阅读末尾时连续追问：_“而且综述的未来展望呢”_、_“是不是要总结一下前文的内容，然后展望之后的研究呢”_。

根因排查推翻了“再加一节 `## Conclusion`”的简单念头（那会直接违背 2026-07-23 确立的单一收尾章节架构并造成跨章重复）。真正的病灶在于三处制度冲突：

1. **章节抢位：** 倒数第二章 `role = "application"`（§8）把“前沿进展与临床脱耦”全写完了，留给第 9 章 `discussion` 的只剩边角料；
2. **“不准总结”指令过枉：** 大纲提示词写着 `"Make NEW cross-cutting connections... Do NOT summarize"`，模型为了证明自己在做“全新连接”，把正文没处放的蒙特卡洛微观计算硬塞进了尾章大纲；
3. **无条件免责倾倒与“引用钳制（Citation Pincer）”：** `Writer.ts:1340` 不分青红皂白要求写未核实缺口段落（把 13 条 `section_only` 局部备注逼成尾章大段免责）；同时如果 Reviewer 对未来展望句机械执行与历史结果相同的 D4“无 `[E#]` 即违规”或 D3“引旧文献推未来即过度外推”，模型就只能退回两句万金油空话。此外，跨学科测量表明尾章“综合 : 展望”比例在 `16%:84%` 到 `63%:37%` 间随体裁合理浮动，CS 谈扩展律与架构瓶颈，化学谈原位表征与统一理论，政策谈证据局限与实施护栏。

因此，**被否决的替代方案**包括：新增独立 `## Conclusion` 节、锁死 `50% : 50%` 固定篇幅比例、或强制要求写出临床/湿实验样本量方案。**最终经用户确认的方案**是：保持单一 `discussion` 收尾章，（1）收紧 `application` 角色边界（无独立已落地工程/临床/政策现状板块时不设该节，严禁抢跑前沿展望）；（2）将 `discussion` 明确定义为两步动作——**先拉远镜头提炼贯穿全文主线的核心权衡与总体结论（禁逐节报结果流水账），再基于正文中带 `[E#]` 的具体实证卡点/测量盲区，条件式推演具有区分力的未来研究、工程或评价方向（引前提 `[E#]`、不为未发生结果挂伪引用，体裁随学科自适应）**；（3）仅当存在 `materiality === "main_conclusion"` 的未核实核心缺口时才注入置信度校准要求，并在 Reviewer D1/D3/D4 中同步写入未来展望的条件式审校豁免。同时，遵循 IFScale / ComplexBench 指令干扰研究，上述角色规则全部隔离在代码 `inferredRole` 分支槽位中，不污染其他章节的上下文。

---

## 4. 设计方案

### 4.1 跨组件数据流与职责总览

| 模块 / 文件                                                                                                                                                                               | 改动职责                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [CalloutBoxes.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/CalloutBoxes.ts)                               | 放宽单栏网页专栏硬上限常量（`MAX_BOX_CJK_CHARS = 500`，`MAX_BOX_WORDS = 320`），更新超长校验提示词（禁分号与破折号）。                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| [WriterPrompts.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/WriterPrompts.ts)     | （1）大纲提示词：章节数改按问题广度分档；`direction` 与 `table` 契约禁原始数值但保具名研究/机制锚点；收紧 `application` 与 `discussion` 分工；更新 `box` 默认 `0` 与可跳过要求；（2）共享写作风格：原位收紧“表文数字分工 + 四类无表留数边界”（文字表建议 `≤ 7` 列）与“自包含教学专栏规范”，保持共享系统提示词净词数不膨胀。                                                                                                                                                                                                                                      |
| [Writer.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/Writer.ts)                   | （1）`Length budget` 显式声明仅计主体散文（排除表格、专栏与 Mermaid 图块）；（2）专栏按需槽位更新为 `200–380` 字目标、直白标题+引导句+完整句与可跳过不变量；（3）`inferredRole === "introduction"` 改为“至多 1 层母问题语境 + 首段点明核心对象 + 零实验小数/`±`/`CI`”；（4）`inferredRole === "application"` 明确只承载已落地的工程/临床/政策现状与现实约束，不抢跑未来展望；（5）`inferredRole === "discussion"` 改为“拉远镜头跨章权衡总结 + 引前提 `[E#]` 的条件式未来展望”，且仅在存在 `materiality === "main_conclusion"` 未核实缺口时注入置信度校准句要求。 |
| [ReviewIssues.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/ReviewIssues.ts)       | `formatAntithesisCounts` 在剥离代码块与表格行的基础上同步剥离 `^>\s?` 专栏行，防止专栏对比句污染正文二元对立计数。                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| [ReviewPrompts.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/ReviewPrompts.ts)     | （1）D1：核查专栏直白标题、完整语法句与可跳过性（谜语式标题或无谓语数字碎片判 `required minor`）；核查尾章是否兼具跨章权衡综合与具体未来展望；（2）D3/D4：对齐尾章未来展望“引瓶颈前提 `[E#]`、条件式推演未来方向不判 D4 缺引用、不为未来预测强挂旧文献”规则；（3）D5：有对比表章节若正文大面积复读表内单元格精确小数，判 `required minor/major` 压缩为规律阐述（同时保护无表 2–3 项定量对比的效应量不被误删）。                                                                                                                                                  |
| [test-dr-report-architecture.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/scripts/test-dr-report-architecture.ts) | 同步更新专栏字数阈值单测，新增 `formatAntithesisCounts` 排除专栏行、`main_conclusion` 门控与新增 Prompt 卫生（零分号/零破折号）断言。                                                                                                                                                                                                                                                                                                                                                                                                                            |

### 4.2 大纲生成契约（`buildOutlineUserPrompt`）

1. **按问题广度而非检索池篇数决定章节数：**
   - 窄机制问题、单干预/双干预 PICO 问题或具体实验方案备忘录：`4–6` 章（通常 1 章精炼引言 + 2–4 章核心分析 + 1 章综合与展望，通常省略 `Foundations` 与 `Application`）。
   - 宽领域全景综述或跨路线演进问题：`6–9` 章（硬上限 `12` 章）。明确提示检索池论文数可能包含背景文献，严禁因论文总数高而把窄问题拆成 8–9 章。
2. **`direction` 与 `table` 的“留锚点、禁读数”契约：**
   - **保留：** 具名核心试验/队列/基准数据集/代表模型/化学或物理机制标识，以及本节要裁决的比较维度或因果张力（确保不看 `evaluatorAssessment` 的 Section Writer 仍拿到精确检索线索与建表行集合）。
   - **禁止：** 在 `direction`、`table`、`box` 描述中写入具体实验结果小数、`mean ± SD`、`95% CI`、`p` 值、`HR/OR` 或多参数数字清单。将现有 `GOOD directions` 示例中的 `"sub-2%"`、`">=50%"` 同步替换为纯机制/终点名表述（遵循第一原则 #11 示例与规则一致）。
3. **`application` 与 `discussion` 边界去重：**
   - `role = "application"` 仅在问题与证据支持独立的**已落地实践、工程部署约束、现行临床给药/指南路径或政策执行现状**时设立；开放瓶颈与未来研究方向一律归入唯一的收尾章 `role = "discussion"`。
   - `role = "discussion"` 的大纲 `direction` 必须同时指明：（a）贯穿全文各章的核心权衡或总体裁决结论；（b）由前文具体瓶颈推导出的未来关键研究/工程/方法学方向。严禁把正文中未写完的单篇微观计算或局部方法细节塞进尾章充当“新内容”。

### 4.3 正文数字节制与表文分工规则（`WRITING_STYLE` + `SECTION_PROSE_PROMPT` + `Writer.ts`）

- **有结果对比表（`≥ 3` 个对象横向对比）时：**
  - 表格（文字对比表建议 `≤ 7` 列）承载各研究/系统的具体读数、误差范围、样本量与次要参数；
  - **主体散文零单元格复读：** 正文严禁逐行把表格里的精确小数、`mean ± SD` 或置信区间再抄一遍，只用定性比较句或至多 `1` 个总体跨度/倍数锚点点明表格揭示的构效规律、方法学分野或失配原因。
- **无结果对比表承载时：**
  - 默认以“定性方向/数量级 + 因果机制解释 + `[E#]`”推进论证；
  - 仅在以下 **4 类高信息量场景**保留精炼数字：（1）反直觉的跃升或反转幅度；（2）决定可行性的剂量/算力/规模数量级锚点；（3）无表承载的 2–3 项定量研究直接对比或 Meta 汇总效应（保留标准化效应量与不确定性区间/样本量，防止退化为方向性投票计数）；（4）触发机制切换的物理、生理或工程阈值边界。单句一般不超过 1–2 个关键数值，次要终点留在被引文献中。

### 4.4 自包含教学型专栏规范与预算解耦（`CalloutBoxes.ts` + `Writer.ts` + `ReviewIssues.ts`）

- **尺寸与配额：** 全篇 `0–2` 个（无跨口径术语、测量单位或判别准则混淆时默认 `0`，引言禁用）；单栏网页目标长度 **`200–380` 中文字符（`130–240` 英文词）**；`CalloutBoxes.ts` 硬上限常量设为 `MAX_BOX_CJK_CHARS = 500`、`MAX_BOX_WORDS = 320`。
- **内部三段式自包含结构：**
  1. **直白描述性标题：** `> **专栏 1. 常用选择性指标与剂量学口径辨析**`（严禁“阈值不是一条线”式谜语或反讽短语）；
  2. **1–2 句语境引导语：** 先向首次接触该领域的读者交代为何这组术语、指标或判别边界容易混淆；
  3. **主谓宾完整的解释句或列表项：** 若使用要点列表，每一条都必须是主谓完整的陈述句并附 `[E#]`，严禁出现无主语、无谓语的裸数字残片。
- **可跳过不变量与预算解耦：**
  - 正文必须用一句话直接写出主线结论，确保读者即使折叠跳过专栏也能无障碍理解全文因果链；
  - `Writer.ts` 中 `Length budget` 明确标注 `applies to main-body prose excluding Markdown tables, callout boxes, and Mermaid code blocks`；
  - `ReviewIssues.ts` 中 `formatAntithesisCounts` 过滤 `^>\s?` 开头的引用块行。

### 4.5 引言与尾章角色隔离分支（`Writer.ts` 末尾按需槽位 + `ReviewPrompts.ts`）

```ts
// 仅当存在影响主结论的未核实证据缺口时，才要求尾章做置信度折减说明
const hasMainConclusionGap = handoff.unresolvedSourceClaims.some((c) => c.materiality === "main_conclusion");
```

- **`inferredRole === "introduction"` 槽位：**
  - 首段从紧邻的母问题语境（至多往上一层，禁教科书式空泛常识）或核心对象的直观功能定义切入，在首段内阐明核心研究对象、问题重要性及既有基线方法为何受限；
  - 中段以定性因果事实或数量级边界点出本综述聚焦的核心张力、瓶颈或证据分歧，**全程禁写单研究实验小数、`±` 误差项与置信区间**；
  - 末段收束至本文的分析范围与章节组织逻辑（窄问题可自然压缩为 `2–3` 短段，宽综述 `3–4` 段）。
- **`inferredRole === "discussion"` 槽位：**
  - **前半部分（Integrative Synthesis）：** 拉远镜头综合前文各章共同指向的 `2–3` 条核心权衡、限制机制或证据裁决结论，直接回应用户研究问题（严禁逐节复述各章具体数据）；若 `hasMainConclusionGap === true`，用精炼一两句说明核心未核实缺口对主结论置信度的影响（不列未获取文献清单，且不展开 `section_only` 细枝末节）；
  - **后半部分（Premise-Cited Future Outlook）：** 紧扣前文已由 `[E#]` 证实的具体实证瓶颈、测量盲区、模型失配或新兴技术前提，条件式提出具有区分力的未来方向（随问题体裁自适应为判别性实验、头对头基准设计、跨尺度表征手段、架构演进或评价/政策护栏，并点明其实操权衡；在瓶颈前提处标 `[E#]`，不为尚未验证的未来预测强挂旧引用）。
- **`ReviewPrompts.ts` 对称审校：**
  - D1 增补尾章“跨章综合 + 具体未来方向”完整性检查与专栏“直白标题 + 完整语法句 + 可跳过性”检查；
  - D3/D4 明确：尾章中以已引证瓶颈（`[E#]`）为前提、采用条件式语气推演的未来研究设计或开放问题，属于合法前瞻综合，既不判 D4 未引用断言，也不强求附挂无关历史引用导致 D3 过度外推；
  - D5 增补“带对比表章节的正文若成片复读表内单元格小数，要求精简为规律总结，但无表承载的 2–3 项定量对比须保留效应量与区间”。

---

## 5. 实施路线图

### 阶段 1：代码常量、Prompt 分支契约与单测更新

- **范围：** 修改 `src/Lib/CalloutBoxes.ts`、`src/Services/Query/DeepResearch/WriterPrompts.ts`、`src/Services/Query/DeepResearch/Writer.ts`、`src/Services/Query/DeepResearch/ReviewIssues.ts`、`src/Services/Query/DeepResearch/ReviewPrompts.ts` 及 `scripts/test-dr-report-architecture.ts`。
- **预估改动量：** 约 `120–160` 行净增删（以原位替换收紧为主，共享系统提示词净词数变化控制在 `±3%` 以内）。
- **验收标准：**
  1. `npx tsx scripts/test-dr-report-architecture.ts` 全量通过（含专栏新阈值、`formatAntithesisCounts` 忽略 `>` 行、`hasMainConclusionGap` 门控与 Prompt 零分号/零破折号检查）；
  2. `yarn typecheck`、`yarn lint`、`yarn format:check`、前端单测与 `yarn build` 零报错。

### 阶段 2：冻结检查点配对写作回放与实证验收（已完成，`dr-rdd-replay-bnct` & `dr-rdd-replay-bnct-v3`）

- **范围：** 在冻结检查点 `q-1793967777626-ka6voz` 上运行 `scripts/resume-dr.ts --mode write` 配对回放（对比基线 `dr-w25-replay-bnct`、首轮 `dr-rdd-replay-bnct` 与二次收紧后的 `dr-rdd-replay-bnct-v3`），并对齐全链路角色。
- **配对回放实测对比（`dr-w25-replay-bnct` → `dr-rdd-replay-bnct` → `dr-rdd-replay-bnct-v3`）：**
  1. **大纲去数值化、反计量泛滥与具名锚点保留：** 大纲 `direction + table + box` 中的精度数字（小数、`%`、`±`）从 **`46` 处降至 `0` 处**（8 节全部为 `0`），同时完整保留了 `Takeno`、`Pöller`、`Nomoto`、`Fukuda`、`Goodman`、`Kageji`、`Linko`、`Ceberg`、`Sumitani`、`Kanno` 等全部具名研究与比较维度；在 `dr-rdd-replay-bnct-v3` 中，原本被评估者拆开的独立计量章（`测量误差包络`）自动并入第 2 节 `foundation`（`BNCT的物理-生物约束与递送判据`），全篇章节弧线完全围绕递送机制与临床证据由浅入深展开。
  2. **主体散文数字密度与表文分工：** 主体散文总小数从基线 `123` 处（`0.48`/句）降至首轮 `44` 处（`0.22`/句），并在二次回放 `dr-rdd-replay-bnct-v3` 中进一步降至 **`21` 处（`0.10`/句，总降幅 `83%`）**；全篇散文中的 `±` 误差元组从 **`18` 处降至 `0` 处**；在 `dr-rdd-replay-bnct-v3` 中，第 1 节（引言）、第 3 节（BPA 与 BSH）、第 4 节（二代小分子）、第 5 节（纳米载体）、第 6 节（人体证据）、第 8 节（讨论）散文小数密度分别降至 **`0.00`、`0.03`、`0.00`、`0.04`、`0.11`、`0.03`/句**，精确数值全部归入对应对比表（表 1–4）。
  3. **由浅入深叙事漏斗：** 引言第 1 段从难治性复发肿瘤在既往照射野内紧邻关键结构、外科切缘与再照射耐受耗尽切入，第 2 段以通俗语言定义 BNCT 二元核俘获反应与单细胞尺度杀伤原理，第 3 段收束至递送体系的四维瓶颈，第 4 段给出全文路线图（引言全程 `0` 处小数、`0` 处 `±`）；各主体分析章先交代每一代/每一类载体的结构设计与旨在解决的上一代缺陷，再评判其体内折中与失效模式。
  4. **专栏自包含性与字数预算解耦：** 第 2 节（`foundation`）主体散文字数恢复至预算区间内，专栏以直白名词短语标题 + 背景引导句 + 完整主谓句解释 `T/N` 与 `T/B` 分母差异及治疗窗两端受制机制。
  5. **收尾章综合与前提锚定展望：** 大纲自动省略倒数第二章 `application`（全篇 8 章）；收尾章 `§8`（散文仅 `0.03` 个小数/句、`0` 处 `±`）先拉远镜头提炼贯穿三代递送体系的核心约束迁移，再以 `[E#]` 锚定微分布盲区、阈值均匀假设、单臂试验归因与同位素/中子源瓶颈推演具体验证议程，并在末段直接回答用户问题。
  6. **全链路（Coordinator / Researcher / Evaluator / Writer / Reviewer / Abstract）对齐（`f1fe6a66`）：**
     - **Coordinator / Researcher / Evaluator 上游扫盲语料保障：** `PromptRules.ts`（`CORE_EVIDENCE_POLICY`）明确允许直接引用权威综述支撑基础问题背景、主流基线局限与基本工作原理（具体试验/实验数值仍归属原始研究）；`Prompts.ts` 要求 Coordinator 第 1 个子问题必须包含接地气的问题背景与主流基线局限，Researcher 主动检索并入库建立基础问题背景与工作原理的综述/奠基论文并在 handoff `(1)` 中汇报，Evaluator 检查 `Pedagogical onboarding coverage` 并避免在 `verifiedClaims` 中堆砌多参数原始 `mean ± SD` 串。
     - **Reviewer 审稿门控与 Abstract 接地气开篇：** `ReviewPrompts.ts` 在 D1 新增 `Progressive easy-to-deep onboarding` 检查（拦截引言冷启动直接抛狭义入组标签/微米常数、或分析章未解释机制即直接挑刺误差），在 D5 新增 `Introduction number leaks` 检查；`WriterPrompts.ts`（`buildAbstractUserPrompt`）要求摘要首句先简明交代核心技术/现象是什么、解决什么未满足需求，再亮出核心论点，避免摘要首句直接冷启动抛微观常数。
  7. **两次跨学科非生医完整端到端运行实测（11-19，从零检索至终稿，零过拟合验证）：**
     - **材料电化学（`dr-test-1795062345879`，固态锂金属电池固体电解质与界面稳定化体系的发展路径与展望）：** 入库 `171` 篇、终稿引用 `95` 篇、花费 `\$1.06`；Coordinator 第 1 子问题自动生成液态锂电瓶颈与固态电解质原理扫盲议题；Evaluator `81` 条 `verifiedClaims` 仅 `1` 条带 `±`；大纲 `10` 节预填精度数字 `0` 处；终稿主体散文小数密度 **`0.23`/句**、`±` / 分号 / 破折号均 **`0` 处**、**5 表 / 2 专栏 / 1 象限图**、**0 处**生物医药或临床库泄漏；并在中途 DeepSeek 402 中断后通过 `resumeDeepResearch`（`dr_checkpoint`）从第 5/10 节无缝续跑完稿。
     - **计算机系统（`dr-test-1795070243873`，大语言模型长上下文推理的 KV-cache 压缩与稀疏注意力演进路径与展望）：** 零存量冷启动入库 `106` 篇、终稿引用 `82` 篇（`0` 未匹配）、花费 `\$0.71`；大纲 `9` 节预填精度数字 `0` 处；终稿主体散文小数密度仅 **`0.04`/句**（268 句共 11 处小数，摘要、引言、讨论及全部 5 个带表章均为 `0.00`/句）、`±` / 分号 / 破折号均 **`0` 处**、**5 表 / 1 自包含专栏 / 1 合规 6 列时间线**、**0 处**生物医药泄漏；审稿人有效拦截 FlashAttention 归属原著、`KV-Kaizen` 范围夸大、跨节重播以及“检索 vs 推理”被输出长度混杂等实质问题。

---

## 6. 开放问题

1. **Web 端专栏默认展开 vs 默认折叠的阅读漏看率：** 当前桌面端默认展开、窄屏移动端默认折叠（遵循可跳过不变量后即使跳过不伤主线），但是否应在窄屏端对首屏第一个短专栏也默认展开，只能通过后续真实阅读体验决定，文献无法替具体 UI 定夺。
2. **跨模型家族对“表文零复读 + 无表保效应”条件规则的执行精度差异：** 当前主力写作模型（DeepSeek / Kimi / Claude / GPT 系列）在同一提示词下对“有表去小数、无表留主效应”边界的拿捏可能存在松紧差异，需在后续跨学科完整 DR 运行中按实测产出微调表述。

---

## 7. 来源清单

**Research papers（学术论文与方法学指南）**

- Gao, Y. et al. (2024). Retrieval-Augmented Generation for Large Language Models: A Survey. https://arxiv.org/html/2312.10997v5
- Minaee, S. et al. (2024). Large Language Models: A Survey. https://arxiv.org/html/2402.06196v2
- Dell, M. (2025). Deep Learning for Economists. _Journal of Economic Literature_. https://arxiv.org/html/2407.15339v1
- Dütting, P., Feldman, M., & Talgam-Cohen, I. (2024). Algorithmic Contract Theory: A Survey. https://arxiv.org/html/2412.16384v1
- Lövdén, M. et al. (2020). Education and Cognitive Functioning Across the Life Span. _Psychological Science in the Public Interest_, 21(1), 6–41. https://pmc.ncbi.nlm.nih.gov/articles/PMC7425377/
- Brooks, S. K. et al. (2020). The psychological impact of quarantine and how to reduce it: rapid review of the evidence. _The Lancet_, 395(10227), 912–920. https://pmc.ncbi.nlm.nih.gov/articles/PMC7158942/
- Liu, L., & Corma, A. (2018). Metal Catalysts for Heterogeneous Catalysis: From Single Atoms to Nanoclusters and Nanoparticles. _Chemical Reviews_, 118(10), 4981–5079. https://pmc.ncbi.nlm.nih.gov/articles/PMC6061779/
- Campbell, M. et al. (2020). Synthesis without meta-analysis (SWiM) in systematic reviews: reporting guideline. _BMJ_, 368, l6890. https://pmc.ncbi.nlm.nih.gov/articles/PMC7190266/
- McKenzie, J. E., & Brennan, S. E. (2024). Chapter 12: Synthesizing and presenting findings using other methods. _Cochrane Handbook for Systematic Reviews of Interventions_ v6.5. https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-12
- Mensh, B., & Kording, K. (2017). Ten simple rules for structuring papers. _PLOS Computational Biology_, 13(9), e1005619. https://pmc.ncbi.nlm.nih.gov/articles/PMC5619683/
- Pautasso, M. (2013). Ten Simple Rules for Writing a Literature Review. _PLOS Computational Biology_, 9(7), e1003149. https://pmc.ncbi.nlm.nih.gov/articles/PMC3715443/
- Castro-Alonso, J. C. et al. (2021). Five Strategies for Optimizing Instructional Materials: Instructor- and Learner-Managed Cognitive Load. _Educational Psychology Review_, 33, 1379–1407. https://pmc.ncbi.nlm.nih.gov/articles/PMC7940870/
- Shao, Y. et al. (2024). Assisting in Writing Wikipedia-like Articles From Scratch with Large Language Models (STORM). https://arxiv.org/abs/2402.14207
- Wang, Y. et al. (2024). AutoSurvey: Large Language Models Can Automatically Write Surveys. https://arxiv.org/abs/2406.10252
- Asai, A. et al. (2024). OpenScholar: Synthesizing Scientific Literature with Retrieval-Augmented LMs. https://arxiv.org/abs/2411.14199
- Liang, X. et al. (2025). SurveyX: Academic Survey Automation via Large Language Models. https://arxiv.org/abs/2502.14776
- Yan, X. et al. (2025). SurveyForge: On the Outline Heuristics, Memory-Driven Generation, and Multi-dimensional Evaluation for Automated Survey Writing. https://arxiv.org/abs/2503.04629
- Singh, S. et al. (2025). Ai2 Scholar QA: Organized Literature Synthesis with Attribution. https://arxiv.org/abs/2504.10861
- Si, C., Yang, D., & Hashimoto, T. (2024). Can LLMs Generate Novel Research Ideas? A Large-Scale Human Study with 100+ NLP Researchers. https://arxiv.org/abs/2409.04109
- Jaroslawicz, D. et al. (2025). How Many Instructions Can LLMs Follow at Once? (IFScale). https://arxiv.org/abs/2507.11538
- Wen, B. et al. (2024). Benchmarking Complex Instruction-Following with Multiple Constraints Composition (ComplexBench). https://arxiv.org/abs/2407.03978

**Competitors/products（自动综述系统与开源实现）**

- Stanford STORM (`stanford-oval/storm`)、Ai2 Scholar QA (`allenai/asta-paper-finder` / ScholarQA)、OpenScholar、SurveyForge、SurveyX、AutoSurvey。

**Technical documentation（期刊与技术写作官方规范）**

- Springer Nature: _Nature Reviews_ Article Format Guide — Reviews (`https://www.nature.com/documents/natrev-articleformatguide-review.pdf`) & _Nature Reviews Materials_ / _Physics_ Preparing Your Submission (`https://www.nature.com/natrevmats/for-authors/preparing-your-submission`, `https://www.nature.com/natrevphys/for-authors/preparing-your-submission`).
- Cell Press: _Trends in Cognitive Sciences_ / _Trends in Pharmacological Sciences_ Information for Authors (`https://www.cell.com/trends/cognitive-sciences/authors`).
- Google Developer Documentation Style Guide — Notices (`https://developers.google.com/style/notices`).
- Microsoft Learn Contributor Guide — Alerts (`https://learn.microsoft.com/en-us/contribute/content/markdown-reference`).
- Nielsen Norman Group — Fight Against Right-Rail Blindness (`https://www.nngroup.com/articles/fight-right-rail-blindness/`).

**Codebases & Local Corpus（本地代码与语料基线）**

- 本库标杆综述全文：`docs/research/refs/hou-2021-lnp-mrna-review.md`、`docs/research/refs/pardi-2018-mrna-vaccines-review.md`、`docs/research/refs/mitchell-2021-nanoparticle-delivery-review.md`。
- 本库 DR 管线源码：`src/Services/Query/DeepResearch/Writer.ts`、`WriterPrompts.ts`、`ReviewPrompts.ts`、`ReviewIssues.ts`、`SectionInventory.ts`、`src/Lib/CalloutBoxes.ts`。
- 本库 SQLite 运行记录（`data/app.db`）：`q-1793967777626-ka6voz`、`dr-w25-replay-bnct`、`q-1793069247638-7t29dy`、`q-1793112000000-2wojeg`、`q-1793155000000-9otlae`。

**User domain knowledge（用户领域与产品洞察）**

- 用户在通读 BNCT 回放报告时识别出的四项真实读者体感缺陷（专栏谜语化与残句、引言缺乏一层背景铺垫、散文数字过密喧宾夺主、结尾缺失全文总结与未来展望），以及“脑肿瘤与毛细血管内皮仅为说明性举例，严禁领域过拟合”的泛化原则。
