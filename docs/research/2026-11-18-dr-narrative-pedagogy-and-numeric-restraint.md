# DR 叙事教学法、散文数字节制与首尾沙漏结构的 Research-Based Design

> 日期：2026-11-18
>
> 状态：调研与设计完成，待用户审阅确认后落地至 `WriterPrompts.ts`、`Writer.ts`、`ReviewPrompts.ts` 与 `CalloutBoxes.ts` 并做写作回放对照
>
> 起因：`W-25` BNCT 写作回放（`dr-w25-replay-bnct`）在标点、引用准确率和审稿闭环上达标，但人工通读暴露出四处影响可读性的结构性问题：(1) 全文散文充斥细碎实验数字；(2) 引言第一句直接空降 1951 年局部试验细节，缺少由浅入深的背景漏斗；(3) `专栏 1` 写成无主谓语的数字残片，非细分读者看不懂；(4) 终章变成局部模拟计算 + 二手文献免责清单，缺少全文总结收束与未来研究展望。用户明确提醒：脑肿瘤只是举例，设计必须跨学科通用，严禁过拟合。

---

## 1. 调研方法与四条证据线

为避免拍脑袋改规则或重蹈 `W-24`“把单语料中位数写成硬性铁律”的覆辙（见 `docs/reports/2026-11-14-discourse-integration-audit.md` §10），本轮采用四条互补证据线交叉验证：

1. **学术体裁分析（Genre Analysis / ESP）**：Swales CARS 模型在综述体裁中的修正、Noguchi（2006）科学综述体裁分类、Pautasso（2013）综述写作十则、Greenhalgh 等（2018）叙事综合方法论、Torraco（2005, 2016）与 Post 等（2020）跨学科整合综述（Integrative Review）的“综合 vs 摘要（Synthesis vs Summary）”与未来研究议程理论。
2. **科学写作认知机制与认知负荷理论**：Gopen & Swan（1990, *American Scientist*）的读者预期与 `Context-before-Detail / Old-before-New` 理论、Mensh & Kording（2017, *PLOS Comput Biol*）的分形 `Context–Content–Conclusion (C-C-C)` 沙漏结构、Daryl Bem（1995, *Psychological Bulletin*）跨学科非专精读者教学法与“散文优先于统计报数”原则、Mayer & Moreno（2003）认知负荷中的 **Pre-training（预训练）** 与 **Segmenting（分段）** 原则。
3. **跨学科顶刊官方作者指南与 AI 综述评测基准**：对照 *Nature Reviews* 系列、Cell Press *Trends* 系列、*ACM Computing Surveys (CSUR)*、*Chemical Reviews* 与 *Annual Reviews* 的官方体例要求，以及 2024–2026 年 AI 综述基准（*SurveyBench*、*ScholarQA*、*DeepResearch Bench*、*ReportBench*）归纳的 LLM 综述典型失效模式。
4. **本地语料实证测量**：对 `docs/research/refs/` 三篇高被引 *Nature Reviews* 全文与本地库内 5 份近期 DR 报告做**按章节分层（引言 / 正文 / 终章）**的精确读数密度、表文重复率、大纲预填数字量及专栏句法测量。

---

## 2. 外部文献与出版规范的核心结论

### 2.1 为什么散文里塞满数字反而削弱说服力（Bem 1995；Gopen & Swan 1990；SurveyBench）

- **Daryl Bem（1995, *Writing a Review Article for Psychological Bulletin*）**：即使是偏重元分析与统计证据的心理学顶刊综述，Bem 也明确指出首要退稿原因是视野狭窄与把综述写成流水账（chronicle）或统计报数单（statistical readouts）。综述的本质是用**自然散文构建概念论证（conceptual story / argument）**，文献与数据是支撑论点的证据，而不是被逐条汇报的对象——只要方向性或因果结论已由引用支撑，就不应在散文主干里堆砌样本量、均值±标准差和次要统计量。
- **Gopen & Swan（1990, *The Science of Scientific Writing*）**：科学文本难读的首要原因不是思想复杂，而是违背读者的结构预期。读者在句首（Topic position）寻找已知语境（Old information），在句尾（Stress position）接收核心新判断（New information）。当一句话同时塞进三四个实验参数（剂量、人数、前后均值、区间）时，读者的工作记忆被迫在句中做“数值解码”，反而丢失作者真正想表达的因果重点。
- **AI 综述基准（*SurveyBench* / *ScholarQA* / *ReportBench*）**：自动化综述系统的头号通病被归纳为 **Unsynthesized Data Dumping（未综合的数据倾倒）**——检索越强（尤其全文段落级检索能直接拿到原文 Results 段落的精确小数），模型越容易退化为高精度的“数字摘抄员”，用精确数值的堆叠替代跨文献的概念抽象。

### 2.2 引言为什么必须是“认知漏斗”而非“空降转折点”（Mensh & Kording 2017；Swales / Noguchi 2006）

- **Mensh & Kording（2017, *Ten Simple Rules for Structuring Papers*）**：整篇论文与引言本身同构于 `Context → Content → Conclusion` 的分形结构。引言承担全篇的 `Context`，必须回答读者的隐含追问 *“Why am I being told this?”*——先从更宽的领域背景与既有方案无法解决的问题出发，建立共同语境，再收窄到本文主角及其核心知识缺口。
- **跨学科顶刊共识（*Nature Reviews* / *Trends* / *ACM CSUR* / *Chemical Reviews* / *Annual Reviews*）**：五类跨学科顶刊指南一致要求引言面向**具备科学素养但非本细分方向专精的读者（intelligent non-specialists / researchers in neighboring subfields）**。
- **认知顺序不变量（Pre-training before Critique）**：结合 Gopen & Swan 的 `Context-before-Detail` 与 Mayer 的 `Pre-training`，读者只有在先理解**(1) 面对什么外部问题及既有手段为何受限**、**(2) 核心方法/体系本身是什么、靠什么基本原理应对该问题**之后，才能理解**(3) 为什么它在某个具体环节（如血管耐受、长上下文检索头、异质任务协调）陷入瓶颈或争议**。跳过前两步直接抛局部反例，就会造成认知断崖（“太陡”）。

### 2.3 专栏（Box）的认知负荷机制（Mayer & Moreno 2003；*Nature Reviews* & *Trends* 指南）

- **理论机制**：在认知负荷理论中，复杂科学文本同时要求读者掌握“组件/术语定义”与“系统动态因果”，极易造成固有认知负荷过载（essential overload）。*Nature Reviews* 与 *Trends* 设置 `Box` 的核心作用正是 **Pre-training（预建概念图式）** 与 **Segmenting（用户自控节奏的分段阅读）**：专家读者可跳过或折叠以保持主线阅读速度，非专精读者可随时展开补齐背景概念或口径定义。
- **体例参数与反例**：
  - Cell Press *Trends* 作者指南明确规定：每个 Text Box 用于解释基本概念、底层理论或复杂机制，**上限为 400 英文词**（折合中文约 600–650 字），引用并入正文参考文献表。
  - 若 Box 内写成电报式数字残片或谜语式标题，既无法给非专精读者建立图式（违反 Pre-training），又对已知该数据的专家毫无增量，完全丧失 Box 存在的意义。

### 2.4 终章的沙漏外扩：从综合收束到未来研究议程（Torraco 2016；Pautasso 2013；Post et al. 2020）

- **沙漏几何（Hourglass Structure）**：如果说引言是从宽到窄（Zoom in），终章（*Nature Reviews* 称 `Conclusions and future directions` / `Perspectives`，*Trends* 称 `Concluding Remarks` + `Outstanding Questions`，*ACM CSUR* 称 `Open Challenges and Future Directions`）则是**从窄回到宽（Zoom out）**。
- **Synthesis vs. Summary（Torraco 2005, 2016；Post et al. 2020）**：
  - **劣质收尾（Mechanical Summary）**：按第 1、2、3 节顺序把前文汇报过的实验数字再复述一遍；或者反过来完全不收束前文，在终章突然开辟一个新的窄技术分支堆砌新数据。
  - **优质收尾（Integrative Synthesis + Future Research Agenda）**：先站在全文高度把各章线索编织成一个统一的整体判断（该领域真正确立了什么、核心权衡或分歧的根源是什么），指明决定性的证据/方法边界，随后顺理成章地从这些结构性空白推导出**具体、可操作的未来研究方向与破局路径（Actionable Research Agenda）**（Pautasso 2013：从回顾过去转向指引未来）。

---

## 3. 本地语料实证测量：被“全篇均值”掩盖的结构倒置

前次调研（`2026-10-24-dr-writing-quality-vs-human-reviews.md` §2）只统计了“全篇每句数字均值”（如 BNCT 1.02 对 Hou 1.35），得出“数字密度已接近人类综述”的结论。本轮将脚本拆细为**(a) 按章节位置分层（引言 / 正文 / 终章）**，且剥离年份、引用标号与化学/基因代号（如 IUPAC 位次、`10B`、`CD4`、`SM-102`），单独统计**精确实验读数（小数、`±` 标准差、`CI`、`HR`、`p` 值）**，立刻暴露出显著的**辛普森悖论**：

### 3.1 人类顶刊综述 vs CiteMine DR 的分层数值密度

| 语料与章节分层 | 散文句数 | 含实验数值的句占比 | 每句实验数值数 | 含 ≥3 个数值的句占比 | **每句精确读数（小数 / `±` / `CI`）** |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Hou 2021** — Intro | 13 | 23% | 0.31 | 0% | **0.00** |
| **Hou 2021** — Body | 301 | 29% | 1.93 | 12% | **0.05** |
| **Hou 2021** — Conclusions & Future | 31 | 13% | 0.26 | 3% | **0.00** |
| **Pardi 2018** — Intro | 23 | 0% | 0.00 | 0% | **0.00** |
| **Pardi 2018** — Body | 375 | 25% | 0.86 | 6% | **0.01** |
| **Pardi 2018** — Conclusions & Future | 23 | 30% | 0.35 | 0% | **0.00** |
| **Mitchell 2021** — Intro | 31 | 0% | 0.00 | 0% | **0.00** |
| **Mitchell 2021** — Body | 515 | 12% | 0.65 | 3% | **0.00** |
| **Mitchell 2021** — Conclusions | 33 | 0% | 0.00 | 0% | **0.00** |
| **`dr-w25-replay-bnct`** — Intro（本次回放） | 15 | **53%** | **1.53** | 13% | **0.87** |
| **`dr-w25-replay-bnct`** — Body | 148 | **49%** | 1.94 | **30%** | **0.93** |
| **`dr-w25-replay-bnct`** — Terminal | 26 | 23% | **0.73** | **15%** | **0.42** |
| **`q-1793967777626`**（11-06 BNCT）— Body | 178 | **52%** | **2.28** | **33%** | **1.05** |
| **`q-1793461179384`**（司美格鲁肽 CKD）— Intro / Body | 11 / 162 | 45% / 51% | 1.36 / 1.73 | 9% / 26% | **0.45 / 0.74** |

**三项关键发现：**

1. **精确小数与误差项密度相差 20–90 倍**：三篇 *Nature Reviews* 的引言与终章里**精确小数/`±`/`CI` 密度全部是 `0.00`**；即使在正文里，Hou 2021 也只有 `0.05`（每 20 句才出现 1 次精确小数，平时用的是整数、倍数或数量级，如 `up to 1,000-fold`、`~54 °C`、`14 out of 16 patients`），Pardi 2018 为 `0.01`，Mitchell 2021 为 `0.00`。而 CiteMine DR 正文高达 **`0.74–1.05` / 句**——几乎每一句都在播报原始论文的 `26.8 ± 5.5`、`71.5 ± 17.0%`、`0.134 vs 0.0125`。
2. **本次回放引言的精确小数暴涨 10 倍（`0.08 → 0.87`）直接定位到 Prompt 诱导**：11-18 早些时候在引言规则里写了 `"anchor ... in a concrete, citable fact (an empirical outcome, a physical or quantitative limit...)"`，模型把“定量上限/实证结果”执行成了在引言里连抛 13 个精确小数与正负标准差。
3. **大纲预填数字 + 表文重复双重放大**：
   - 统计近三次 DR 运行的 `dr_writing_outline` 事件，大纲在 9–10 个章节的 `direction` 字段里预填了 **51–99 个数字（平均每节 `direction` 塞入 `5.7–9.9` 个具体数值）**，迫使分节写作者把 `direction` 里的数字悉数抄进散文；
   - 在 `dr-w25-replay-bnct` 带表格的 5 个章节中，正文散文出现的精确小数有 **`38%–57%`（如第 3 节 13/26、第 5 节 12/21）与同节下方 Markdown 表格完全重复**。

### 3.2 专栏（Box）篇幅对比

| 样本 | 词数 / 字数 | 句法形态 |
| --- | --- | --- |
| Pardi 2018 Box 1–4 | 132 / 249 / 321 / 639 英文词（中位 285 词，约合 450 汉字） | 直白主题标题 + 1–2 句总起背景句 + 完整主谓宾陈述句 |
| Hou 2021 Box 1–2 | 797 / 307 英文词 | 直白主题标题 + 结构元素总起定义 + 完整因果句 |
| *Trends* 官方指南 | ≤ 400 英文词（约合 600–650 汉字） | 自包含概念/机制解释模块 |
| `dr-w25-replay-bnct` 专栏 1 / 2 | **84 / 133 汉字**（约合 77 / 101 英文词） | 谜语标题（`阈值不是一条线`）+ 无总起句 + 4 条无主谓数字残片 |

过窄的字数指示（`at most 260 Chinese characters`）叠加缺少“完整句与自包含解释”约束，直接把专栏挤压成了电报式速记。

---

## 4. Research-Based Design 方案

严格遵守第一原则 #12（代码管二值不变量，Prompt 管语义质量）与 `W-24` 防过拟合准则（**讲清认知功能与取舍条件，不写固定句数/百分比铁律，不绑死疾病/医学术语**）。

### 4.1 设计一：散文数字节制与大纲 `direction` 去数值化（Evidence Supports Claims, Numbers Only Where Magnitude Matters）

- **大纲层（`WriterPrompts.ts` `buildOutlineUserPrompt`）**：
  - 明确规定 `direction` 用**概念、机制因果、学派分歧或设计权衡**界定本节任务，**不在 `direction` 中罗列精确实验数值、`均值 ± SD` 或样本量清单**；同步清理 `GOOD directions` 示例里的示范性百分比/阈值数字（防教训 #69 样本复制）。
- **写作层（`WriterPrompts.ts` `WRITING_STYLE` + 段落角色 1 + 规则 11 + `SECTION_PROSE_PROMPT`）**：
  - **数字出场判据**：大多数机制推演、历史转折、失败原因与定性对比直接用**清晰的因果/方向性陈述 + 引用**表达（如说明血管内皮辐射耐受低导致早期临床探索受阻 `[E1]`，或两阶段输注在照射期维持住血药稳态 `[E4]`），无需在散文里背诵样本量、`均值 ± SD`、次要时点或参数全集。
  - **保留数字的三种正当情形**：(1) **数量级或跨度本身就是论点**（如“提升达三个数量级”“反冲射程短于单个细胞直径”）；(2) **界定设计窗口的关键物理/工程/生理阈值**；(3) **当问题本身聚焦定量疗效或基准评测时，核心枢轴研究的主要终点估计值**。
  - **严格表文分工**：凡已收入本节对比表的多项参数与精确小数，散文只提炼跨行规律、分组差异与例外机制，不再逐数复述表中单元格。
  - **引言与终章的数值克制**：引言与终章承担全局语境构建与综合展望，默认用定性概念与关键机制演进说话，不铺陈具体实验小数、`±` 误差或区间元组。
- **审稿层（`ReviewPrompts.ts` D5）**：
  - 将“散文充斥大量本应留在表格或原文献中的 `均值 ± SD`、次要参数及与同节表格重复的精确小数”纳入 `Description outweighing interpretation` 的明确检查项。

### 4.2 设计二：引言渐进认知漏斗（`Context → Principle → Tension → Scope`，按问题粒度自适应缩放）

- **改动位置**：`WriterPrompts.ts`（`buildOutlineUserPrompt` 引言条 + `GOOD directions` 引言示例）与 `Writer.ts`（`inferredRole === "introduction"` 任务提示）。
- **跨学科四步认知梯度**（禁用“近年来备受关注”式空洞寒暄，直接陈述实质事实）：
  1. **问题背景与既有手段边界（Broader context & incumbent limits）**：先交代该主题所面对的现实需求、研究对象或核心问题，以及常规/早期路径在什么条件下受限，让邻近领域读者立刻明白“为什么要关心这件事”；
  2. **核心对象的原理与已确立基线（Focal mechanism & established baseline）**：用平实自足的语言说明本文讨论的方法、体系、机制或理论框架靠什么基本原理应对上述问题，以及目前已确立了什么代表性进展或基线；
  3. **核心张力、瓶颈或分歧（Central constraint or controversy）**：在读者建立基本图式后，点出阻碍进一步推进或引发文献分歧的关键结构性矛盾与僵局成因（用定性因果或单一关键边界说明，不倾倒正文实验数组）；
  4. **本综述范围与组织主线（Scope & organizing lens）**：自然收束到全文围绕什么分析主线展开。
- **粒度弹性（防窄题膨胀）**：明确区分问题宽窄——**广义领域综述**用完整篇幅逐层铺开前两步；**窄专深技术子问题或实验备忘录**用寥寥数句简明立住直接前提后迅速切入核心矛盾，不强行编造宏大教科书背景。

### 4.3 设计三：专栏卡片（Box）的 Pre-training 自包含契约

- **代码层（`src/Lib/CalloutBoxes.ts`）**：
  - 将专栏字数硬上限从 `MAX_BOX_CJK_CHARS = 380` / `MAX_BOX_WORDS = 240` 上调至 **`MAX_BOX_CJK_CHARS = 650` / `MAX_BOX_WORDS = 400`**（对齐 Cell Press *Trends* `≤ 400 words` 与 *Pardi 2018* Box 篇幅，配合前端可折叠卡片设计，收起不占屏、展开能讲透）。
- **写作与审稿层（`WriterPrompts.ts`、`Writer.ts`、`ReviewPrompts.ts`）**：
  - **直白主题标题**：标题直接点明框内解释的概念、度量口径或判据集合（如 `**专栏 1. 硼浓度与选择性比值的评价口径**` / `**Box 1. Evaluation Metrics for Context Faithfulness**`），禁用谜语式或口号式标题；
  - **新人独立可读结构**：框内开头先写 **1–2 句总起背景句**交代该框解释什么及为何需要区分；后续无论是连贯短段还是 3–5 条要点，每条都必须是**主谓完整的解释句**（如 `**口径或概念名**：衡量对象、适用条件及与其他口径的差异 [E#]`），严禁裸列数字串或电报式短语；目标篇幅调为 `250–500` 汉字（`160–320` 英文词）；
  - **Reviewer D1 检查**：若专栏使用谜语标题或电报式残片导致非细分读者无法独立读懂，记为 `required` 修订项要求补足为完整解释句。

### 4.4 设计四：终章沙漏外扩——全局收束综合与未来研究展望（Conclusions, Synthesis, and Future Outlook）

- **改动位置**：`WriterPrompts.ts`（`buildOutlineUserPrompt` 第 5 条终章定义）与 `Writer.ts`（`inferredRole === "discussion"` 任务提示）及 `ReviewPrompts.ts`（D1 终章条）。
- **明确区分“禁止逐节复读数据”与“必须提炼全局综合”**：
  - 修正此前 `"Do NOT summarize"` 造成的矫枉过正，明确终章是全篇唯一的**全局收束与未来展望章节**（章节标题可自然体现收束与展望，而不必伪装成又一个局部技术分论点），承担三项有机衔接的功能：
    1. **全局综合收束（Integrative synthesis）**：跳出单篇文献与局部实验细账，把前文各章确立的核心结论、深层机制关联与关键权衡整合成清晰的全局图景（不引入本该归属前文的新局部实验数组，也不按章节顺序机械重播数字）；
    2. **核心证据与方法边界（Key boundaries）**：简明点出真正限定当前领域结论的共性方法学或证据盲区（自然融入论述，严禁罗列单篇二手引用的免责声明清单）；
    3. **未来研究展望与破局议程（Future directions & research agenda）**：用充实篇幅（广义综述或含“进展/展望”类问题中约占终章近半篇幅；窄核查题则聚焦关键待解验证）提出从上述空白逻辑生长出的具体未来方向——包括新设计范式、跨学科结合点、方法学革新或能够裁决悬案的关键实验/研究设计——并在末段正面回应用户的核心问题。

---

## 5. 跨学科防过拟合检验矩阵

将上述四项设计代入五个截然不同的真实提问场景检验，确认无任何单学科假设泄漏：

| 题型场景 | 引言漏斗表现 | 散文数字表现 | 专栏（Box）表现 | 终章展望表现 |
| --- | --- | --- | --- | --- |
| **生医工程广义综述**（BNCT 硼递送发展与展望） | 浸润/复发恶性肿瘤局部治疗困境 → BNCT 二元核俘获原理与已获批基线 → 血管/药代双端瓶颈 → 组织视角 | 机制与失败模式用定性因果句，多维参数归入 5 张表，散文只留射程/窗口等关键量级 | 直白解释四套浓度/比值口径的来源与 `T/N` vs `T/B` 差异，完整句可读 | 收束六十年化学-药代-临床脱耦主线 → 展开微分布成像、响应性连接子、区室剂量与分层试验等未来方向 |
| **计算机系统综述**（RAG 与长上下文减少幻觉） | 大模型参数记忆在动态/长尾事实上的失真风险 → 检索增强与长窗口的基本路线 → 检索噪声与中段注意力衰减张力 → 本文主线 | 散文讲注意力与归因机制，F1/EM 各数据集细数留对比表 | 若设 Box，直白界定事实性幻觉 vs 忠实度幻觉的评测口径 | 综合检索-上下文-解码权衡 → 展望自适应路由、机制级归因与动态评测基准 |
| **经济学/社科综述**（最低工资对就业的影响） | 最低工资的政策初衷与完全竞争基准预测 → 跨州边界配对、堆积与事件研究的方法演进 → 不同群体与长期调整分歧 → 本文框架 | 散文聚焦识别假设与弹性方向，各研究弹性区间与样本留表 | 无需或仅用 1 个 Box 解释准实验识别假设边界 | 综合低薪收入改善与长期自动化/工时调整权衡 → 展望企业级动态均衡与技能替代研究 |
| **窄临床证据核查**（司美格鲁肽 CKD 肾脏结局） | 2–4 句简明交代 DKD 残余肾风险与 GLP-1RA 机制前提后直入三期证据张力（不写冗长教科书） | 保留 FLOW 枢轴主要终点 HR 这一核心量级，次要组分与亚组留表 | 默认 0 个或 1 个 estimand 口径说明框 | 收束肾脏获益确证度与透析独立效力边界 → 简明展望联合 SGLT2i/nsMRA 与真实世界随访问题 |
| **研究者实验备忘录**（PG–B₄C 瘤内亚细胞分布） | 紧扣用户给定的材料体系与实验瓶颈，用数句立住微剂量学前提后直入亚细胞分布证据 | 定性比较表征手段分辨率与伪影，具体粒径/电位留表 | 默认 0 个 Box | 总结现有表征盲区 → 直接给出下一步可执行的验证实验与对照设计 |

---

## 6. 当前状态与下一步

- **当前状态**：调研与方案设计已完成并归档本文件，未改动生产 Prompt。
- **下一步（获用户确认后执行）**：
  1. 按 §4.1–§4.4 修改 `src/Services/Query/DeepResearch/WriterPrompts.ts`、`src/Services/Query/DeepResearch/Writer.ts`、`src/Services/Query/DeepResearch/ReviewPrompts.ts` 与 `src/Lib/CalloutBoxes.ts`，同步更新 `scripts/test-dr-report-architecture.ts`；
  2. 用同一 BNCT 检查点（`q-1793967777626-ka6voz`）重放写作阶段，定量复测引言/正文/终章精确小数密度、表文重复率，并人工对比新旧两版引言漏斗、专栏可读性与终章未来展望质量。

---

## 7. 参考文献与来源

- Bem, D. J. (1995). Writing a review article for *Psychological Bulletin*. *Psychological Bulletin*, 118(2), 172–177.
- Gopen, G. D., & Swan, J. A. (1990). The science of scientific writing. *American Scientist*, 78(6), 550–558.
- Mensh, B., & Kording, K. (2017). Ten simple rules for structuring papers. *PLOS Computational Biology*, 13(9), e1005619.
- Mayer, R. E., & Moreno, R. (2003). Nine ways to reduce cognitive load in multimedia learning. *Educational Psychologist*, 38(1), 43–52.
- Noguchi, J. (2006). *The Science Review Article: An Opportune Genre in the Construction of Science*. Peter Lang.
- Pautasso, M. (2013). Ten simple rules for writing a literature review. *PLOS Computational Biology*, 9(7), e1003149.
- Torraco, R. J. (2016). Writing integrative literature reviews: Using the past and present to explore the future. *Human Resource Development Review*, 15(4), 404–428.
- Post, C., Sarala, R., Gatrell, C., & Prescott, J. E. (2020). Advancing theory with review articles. *Journal of Management Studies*, 57(2), 351–376.
- Greenhalgh, T., Thorne, S., & Malterud, K. (2018). Time to challenge the spurious hierarchy of systematic over narrative reviews? *European Journal of Clinical Investigation*, 48(6), e12931.
- *Nature Reviews* / Cell Press *Trends* / *ACM Computing Surveys* / *Chemical Reviews* Author Guidelines; 仓库对照范文：`docs/research/refs/`（Hou 2021, Pardi 2018, Mitchell 2021）。
