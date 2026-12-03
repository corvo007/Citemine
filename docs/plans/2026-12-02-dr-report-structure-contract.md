# DR 报告结构契约：从五角色平铺到规划器自定部分

> 日期：2026-12-02
>
> 状态：设计完成，待实施
>
> 研究类型：Directional（含对「两层结构」假设的 Validatory 检验）
>
> 前置：`docs/plans/2026-11-18-dr-narrative-pedagogy-and-numeric-restraint.md`（W-26/W-27）、`docs/plans/2026-11-18-dr-callout-box-design.md`（W-25）、`docs/research/2026-10-24-dr-writing-quality-vs-human-reviews.md`、`docs/plans/2026-04-28-writer-pipeline-redesign.md` §2
>
> 追踪：`docs/plans/2026-10-24-dr-fix-tracker.md` W-28

---

## 1. 问题定义

用户读完多份 DR 报告后的判断（2026-12-02，原话）：「现在一直在纠结数字，数字是最细枝末节的东西，review 应该是一个全局视角，所以我感觉我们一直都走歪了」。举的例子是铜死亡综述——想看的不是百分比和细胞毒性数据，而是「在出现之前领域是什么样的，有什么问题，出现之后解决了什么问题，给什么问题带来了解决方案，有什么局限性，后面的研究是如何解决的、是如何改进的，现在最新的进展是什么，未来可能有什么发展方向」。

同一天用户叫停了「再加一条 prompt 规则」的提法：「不能我说什么你就加什么，我现在觉得我们改了这么久 dr 就是不断打补丁，所以效果才一直不行」。

**本设计要解决的是结构层的缺陷，不是写作规则层的缺陷。** 判据有三条：

1. 从库里取出的 22 份历史大纲（2026-05 至 2026-11）全部是同一个形状 `intro → [foundation] → analysis × 4–10 → [application] → discussion`，9–10 节平铺，与问题形状无关。窄 PICO（司美格鲁肽对 CKD 肾脏结局）和实验备忘（PG–B₄C 细胞分布）各自也是 9 节。prompt 明写「窄问题用 4–5 节」，一次都没发生。
2. 「按演进谱系组织」这条规则 prompt 里早就有（`WriterPrompts.ts` 大纲提示词第 254 行的 Constructive Lineage 段落），04-28 定下的 12 条可编码规则里 R5 就是「识别跨时间/方法/规模的趋势」。规则存在而输出不变，说明杠杆不在措辞。
3. `WriterPrompts.ts` 已达 11052 词，近三个月 47 次提交。按第一原则 #14，追溯第一个决策：写作期的输入是一份证据核查审计（Evaluator 的覆盖度/缺口/冲突/未核实声明），报告结构由它推导；后续大量规则都在给这个输入形状做减法（「不要照抄评估者的审计结构」「源角色不是章节轴」「主题才是论点」「测量要从属于主题」）。

**成功标准：** 同一冻结检查点下的写作回放中，(a) 报告的顶层部分数、深度与篇幅分布随问题形状变化，不再是单一模板；(b) 全文有一条显式的统领命题与恒定比较轴，且章节顺序有写明的理由；(c) 用户举的七拍叙事出现在引言段落序列、结尾部分与（需要时）一张时间线图/带年份的表中，而不是被摊成平级章节；(d) 删除的规则数多于新增的规则数。

---

## 2. 调研发现

### 2.1 决策上下文

**硬约束**

- 前端大纲目录按 `^(#{1,3})` 匹配（`frontend/src/Lib/Outline.ts:30`），正文无 `###` 禁令 → **两层/三层不需要前端改动**
- 76ch 单栏阅读栏；Word（`docx/html`）导出；无新依赖；包管理器 yarn
- prompt 与代码的分工按第一原则 #12：二值/可数不变量进代码，语义判断留 prompt
- 后端不写单元测试，以端到端为准；判官是度量工具不是闸门
- 每题至少两次回放才能区分改动与波动（11-21 教训）；prompt 示例不得取自回放题目（避免过拟合）

**假设（含被挑战的）**

| 假设 | 状态 | 证据 |
|---|---|---|
| 「DR 该照 Nature Reviews 改成两层结构」（本会话早期由我提出） | **部分推翻** | 结构由目的决定，没有唯一正确结构；且无任何研究把节数或标题深度与综述质量/引用数联系起来（D4）。两层的理由只剩「我们的节被错误地定成了别人的子节」这一条尺寸论据 |
| 「全文该按领域演进链组织」（我提出，部分呼应用户的七问） | **推翻** | 三份独立普查 0/37 例以时序作顶层骨架；Pardi 2018 顶层顺序反时序（传染病在肿瘤之前），并在结论里自述「早期工作绝大多数集中在肿瘤应用」 |
| 「问题出在大纲规划器的 prompt」 | **推翻** | 22/22 的形状一致性来自 schema 的必填角色序列，规划器只是填表 |
| 「窄问题需要统一更小的结构」 | **推翻** | 二甲双胍 AMPK 综述六个平铺节、零子节、89 篇引用，走完全部七拍；淀粉样蛋白假说综述 10 节 130 篇引用。分叉按「哪一种窄」，不按「窄」 |
| 「专栏（callout box）该改成讲机制的难点解读」（本会话早期提出） | **未检验，暂缓** | 本轮调研范围是结构，未覆盖专栏体裁。W-25 现状保持 |

**观察证据（本仓库）**

- 22 份大纲的形状统计（见 §2.3 表）
- 篇幅分布实测：Hou 2021 顶层 6 节、最小 623 词 / 最大 4245 词（**6.8 倍**）；固态电池 DR 10 节 575–1361 词（2.4 倍）；PROTAC DR 8 节 602–1420 词（2.4 倍）。后两者的近似等重是 `SECTION_WORD_BUDGETS` 按 role 分配（分析节 600–850）直接算出来的
- PROTAC 报告顶层正是「第一代/第二代/第三代/第四代」四个平级节 —— 恰好是 §2.6 所列「代际标签偷运『后来的更好』」的结构
- 章节 role 的真实足迹只有三处：`WriterSections.ts:203` 查字数预算、`WriterMaterials.ts:29` 按角色 switch 注入写作指令、`WriterSections.ts:271/333` 引言禁专栏。`AgentLoop.ts` 与 `ContextCompression.ts` 里的 `role` 是 agent 角色与消息角色，与本设计无关

**用户决定（2026-12-02，Session 1 & Session 2 `/grill-me` 定稿）**

1. **动 schema**，不停留在只改引言与结尾的契约。理由：只改契约解决不了「全是细枝末节」，那来自 8 个等重块各自找素材。
2. **不能有固定的结构，甚至不能用预定义的几种类别来做。** D2 的「顶层轴」分类只是调研者事后读出来的标签（Medium），不提供类别或轴候选清单。
3. **开头与结尾按位置保留**（只有 `sections[0]` 与 `sections[last]` 两个位置标志，中间全部无标签），但内容契约随问题形状自适应，不把 Pardi 新概念七拍硬编码给药物横评或方法学争议。
4. **大纲阶段采用「代码预铺全库目录与重点摘要 + 按需 0–4 步只读 AgentLoop」**：复用 `drLlm.writer`（不新增配置角色、不强制调工具），解决纯代码按引用数挑错背景综述与纯盲搜浪费步数两端的问题，并在节/子节指派真实 `anchorPaperIds`；同步剥离 Evaluator 的章节编排越界指令，将 Coordinator 五块侦查并四块去偏。
5. **含 `subsections` 的重头大章采用「轻量只读 `AgentLoop`（上限 3 步）先写带 `[E#]` 支撑的章首导语（承接前章 + 统一首次中英缩写 + 预热同构前缀缓存）→ `pMap` 并发写各子节 → 偶发重叠交由现有全文审稿兜底」**。
6. **专栏（Callout Box）从大纲与章节写手中剥离，改为「全文正文写完后、进 Reviewer 审稿前一次性通读补框」**（`0–3` 个，放开疑问句标题与「机制正反推演/难点解读」体裁，盒内挂 `[E#]`，物理保证正文跳过框 100% 自足，并随正文一起过 Reviewer 事实核查）。
7. **管线步骤与规则减法**：（a）砍掉审稿前的草稿版 Abstract 与草稿版 Availability，定稿后并行一次生成，且 `Availability` 仅在「存在未获取文献缺口或使用了临床/监管数据库」时按需生成；（b）砍掉每节末尾额外一轮 `SECTION_HANDOFF` LLM 调用，改为在同一次输出末尾（`SECTION_PROSE_END` 后）顺手附 `HANDOFF_START...HANDOFF_END`（保留章节抽屉里写了什么、留白了什么、为什么这样取舍与后文计划）；（c）删掉 `teaches` 字段与 Reviewer 强制核销，恢复分号（`;`/`；`）、范围连接号（`100–200`）、方法名所有格与正常学术词，仅保留破折号（`—`/`——`）与空洞 AI 套话限制，且不为单处标点单独触发整章重生成。

**Session 2 代码补充审计证据（本仓库）**

- `generateOutline`（`WriterSections.ts:54-85`）现为单次无工具 `chatComplete`，既读不到库内奠基论文与权威综述全文，也收不到被 `RoundPlanning.ts:120-150` 丢弃的 `coordinatorHandoff`，仅凭并行工蚁摘要与核查账本盲排全文。
- `WRITER_SEARCH_LIBRARY_POLICY`（`WriterSections.ts:120`）强制 `minTopK: 10, maxChunksPerPaper: 1`，配合第 258 行 `"The reviewer receives the list of papers you were shown but did not cite"` 的审查警告，直接逼写手把 10–20 篇论文各自摘半句微观测值塞进同一自然段（见 `data/dr-full-ssb.md:56-65` 一段连扫 6 类晶体占位，以及第 13 行用「三百七十二毫安时每克」汉字报数规避数字检查）。
- `dr_writing_outline` 事件在 `frontend/src/Pages/Dr/Timeline.tsx:324-343`、`SectionNotesModel.ts:36-68`、`src/Types/DrCheckpoints.ts:151-159` 与 `scripts/resume-dr.ts:339-473` 均按 `sections` 与 `direction` 读取；`TimelineModel.ts:131` 按 `agentId` 聚合写手步骤，`ShortTagRegistry` 与 `TodoState` 已按调用实例隔离。

**剩余不确定**

- 规划器在没有枚举可选时，是否会自发收敛到另一种隐性模板。只能靠跨形状回放观察。
- 「每个部分的篇幅均衡度」没有任何来源给出数值阈值（D4 明确：任何阈值都是设计选择）。而 Hou 的 6.8 倍极差说明**上限型均衡规则是错的**。

### 2.2 证据账本（合并去重，全部 2026-12-02 访问）

| 主张 | 来源 + 类型 | 实际支持 | 反证 | 适用性 | 质量 | 复查触发 |
|---|---|---|---|---|---|---|
| 新概念综述 0/7 以时序作顶层骨架，领域演进压进引言头 1–3 段与最后一节 | 7 篇 PMC JATS XML 全文解析 + 60 篇机器扫描 | 直接：逐篇读顶层标题 | R1/R4 在下一层部分追溯 | 直接 | High | 出现有明确年代节的体裁 |
| 跨学科 0/14（含补充 0/23）以时序作顶层骨架 | 14 篇 ar5iv HTML / PMC JATS / NBER PDF 大纲解析 | 直接，程序化计数 | AIGC 演进调研（arXiv 2412.01948）确有年代节，但仅 ~21 引用 | 仅限所抽样本 | High（计数）/ Medium（外推） | 出现 >1k 引用的时序骨架综述 |
| Pardi 2018 顶层反时序，并在结论自述 | `docs/research/refs/pardi-2018…md` L294 | 直接引文 | 无 | 直接，对时序骨架是决定性反证 | High | 无 |
| 顶层正文节中位数 7（生医 n=60）/ 7（跨学科 n=14，正文 5） | 两份独立普查 | 计算值 | Fortunato 18 节、Bengio 12 节为离群 | 长篇综述 9–45k 词 | High | 扩到人文学科 |
| 期刊明文允许三级标题，引言与结尾不设子标题 | Nature Reviews 格式规范 PDF；Annual Reviews 作者手册 | 两者都写明三级 | 手册为 2018 版 | 直接 | High | Annual Reviews 出新版手册 |
| **没有任何期刊规定节数；找不到任何研究把节数/深度与综述质量或引用数联系起来** | 四份期刊规范的缺失 + 文献检索 | 未找到 | Trends 与 Chemical Reviews 规范未能打开 | 直接 | Medium | Trends 规范可打开时复查 |
| 目录式/清单式散文是被期刊点名的失败模式 | Nature Reviews Drug Discovery 投稿页；Nature Reviews Chemistry 2017；Cell Chem Biol 2016；Trends 编辑 Pavlovich | 原文直引 | 以「参考查阅」为职能的综合性综述合法（书章、Technical Review） | 直接 | High | Chemical Reviews 规范可打开时复查 |
| 统领命题的三个命名装置：guiding theory / competing models / point of view | Webster & Watson 2002 引 Bem 1995 | PDF 内逐字 | Bem 原文未打开 | 直接（信息系统领域） | Medium-High | 找到 Bem 原文 |
| concept matrix：表格「不能只是文章清单」，必须按方案归类 | Webster & Watson 2002 | 直接 | 无 | 直接 | High | 无 |
| 「代际」标签可以是伪类别，偷运「后来的更好」 | Tyrer & Kendall 2009 Lancet 评论；Leucht 2009 荟萃（150 试验 / 21533 人，「不是同质类别」） | 直接 | 抗组胺药的代际是真实药理区分（弱来源） | 直接，针对代际分节 | High | 无 |
| 历史对照比较系统性偏向新疗法：79%（44/56）对 20%（10/50） | Sacks, Chalmers & Smith 1982 | 直接（针对历史对照试验） | — | 外推到综述结构是调研者的推理 | Medium | 无 |
| **结构无法用判官可靠打分** | Baethge 2019 SANRA 验证（ICC 0.77，CI 0.57–0.88；**六项中无结构项**；因评分者一致性差删除了「写作与可读性」项）；AutoSurvey（LLM 结构评分与人工 rho 0.5429，人类综述该项仅 4.16–4.66） | 直接 | 无 | 直接，决定验收方式 | High（SANRA）/ Medium（AutoSurvey，n=20） | 出现生医领域的判官一致性研究 |
| 现状清单系统性放在表格而非散文：Hou 2 / Pardi 4 / Mitchell 2 张 | 三份参考综述全文 | 直接 | 无 | 直接 | High | 无 |
| Hou 印刷版只有一级独立标题（9 个「二级标题」是句号结尾的段首粗体引导标签） | 本仓库 refs 文件逐条 grep 9/9 + PMC8353930 JATS | 直接 | JATS 标注为 sec level 2 —— 印刷层级与 XML 层级是两个变量 | 高：决定「深度 2」对生成器意味着什么 | High | Hou 印刷版 PDF 可读时确认 |
| **更正**：Mitchell 的子级标题多于 Pardi（Pardi 11+5=16，Mitchell 9+12=21） | 本仓库 refs 逐条计数 + PMC JATS 核对 | 直接 | 11-21 会话记录的「Pardi 二十来个二三级标题」有误，系 OCR 把页边术语注释提升为标题 | 直接，更正本项目既有笔记 | High | 无 |
| Hou 在 8312 词正文中显式分歧标记为 0（Pardi 3、Mitchell 3、Lazebnik 3429 词中 10） | 本仓库 refs 七类标记 grep | 直接计数 | 词法代理，漏掉 although/whereas 类软性让步 | Medium-High：以独立于 10-24 句子层对比的指标复核「偏目录式」判断 | Medium-High | 若要把裁决要求工程化，需扩大标记集 |
| 窄问题按种类分叉：机制/假说之争走完整七拍，药物对药物砍掉两端，方法学争议连「出现前」都没有 | PMC3737434 / PMC4888851 / PMC7163232 / PMC3731071 | 逐篇读顶层树与七项落点 | 淀粉样蛋白假说「窄」的定性有张力（25 年、组织整个领域） | 直接，定义分叉 | Medium-High | 收紧「窄问题」定义后重新归类 |
| 铜死亡的「后续研究如何解决」一格 2023 年为空、2025 年已部分填上 | PMC9990368（2023）+ PMC12062509（2025，本文档作者自取 NCBI efetch 原文） | 2023 篇：四个开放问题且无人解决，作者自述下游文献「生物学证据与实验验证都不充分」。2025 篇：形态学已描述（「mitochondrial shrinkage, cell membrane rupture, endoplasmic reticulum damage, and chromatin fragmentation」）、FDX1 不再列为未解、DLAT 寡聚到死亡的因果环节仍未通、且不再否定生信文献 | 无 | 直接，正是原型问题 | High | 无 |
| 2025 铜死亡综述的发现史（1928→2022）挂在「抑瘤功能」节下的子节，配 Fig. 5 时间线 | 同上，JATS 节树 | 直接 | 无 | 直接，新文献印证 0/7 结论 | High | 无 |

### 2.3 维度一：真实综述的结构普查（三份独立普查收敛）

| | 顶层正文节 | 标题深度 | 每顶层节词数 | 时序作顶层骨架 |
|---|---|---|---|---|
| 生医新概念 n=60（7 篇全文精读） | 中位数 7（范围 2–17） | 2–3（深度 3 只用于罗列同族对象，从不承载叙事） | — | **0 / 7** |
| 跨学科 n=14（+9 补充） | 中位数 7，正文 5（范围 3–8） | 中位数 3（12/14 达三级） | 约 2800（化学 3400 / CS 1900 / 经济 2700） | **0 / 14** |
| 四篇参考综述 | 5–6 | Hou 1 级，Pardi/Mitchell 2 级 + 引导标签 | — | **0 / 3**，Pardi 反排 |
| **CiteMine DR（22 份大纲）** | **8–10** | **1** | **600–1400** | 问题里写了才有 |

**典型骨架（D2）**：引言 → 一个基础部分 → 3–6 个主题部分 → 展望/结论。12/14 有独立于引言的基础部分，每个正文部分中位数 3 个子节，19% 没有子节。

**节内时序是弱倾向而非规则（D2 量化）**：对 197 个子节做 Kendall tau（子节内首次引用顺序 vs 被引论文年份），中位数 **+0.24**，45% 的子节 ≥0.3，而同样引用随机打乱只有 9%，仅 2% 为反序。连 Schmidhuber 明写成时间线的那一节也只有 +0.47。

### 2.4 维度二：演进叙事的落点

用户七问在真实综述里的位置（D1 的 7 篇位置图 + D3 的参考综述位置图，收敛）：

| 七问之一 | 落点 |
|---|---|
| 出现前的领域 | 引言第 1 段（+ 可选时间线图） |
| 未解问题 | 引言第 1 段后半 |
| 焦点技术出现、解决了什么 | 引言第 2 段 |
| **它自己的局限** | **引言第 2 段，与出现写在同一段**（Pardi：1990/1992 的早期结果「did not lead to substantial investment… owing to concerns associated with mRNA instability, high innate immunogenicity and inefficient in vivo delivery」）；正文中则就近挂在它所限定的那条论断旁 |
| 后续如何改进 | 引言第 3 段（段内 First/Second/Third）；正文中作为引导标签层的具名谱系（Hou：DLin-DMA → KC2 → MC3 → L319） |
| 现在最新进展 | 引言第 4 段 + **表格**（Hou 2 / Pardi 4 / Mitchell 2 张） |
| 未来方向 | **最后一个部分，唯一有保底席位的一项**（7/7，60 篇样本中 60%） |

两个补充事实：

- **0/7 有顶层「局限」或「争议」节**；「焦点事物的局限」却是所考察八篇中唯一人人都有的一项。即：这一拍必须存在，但不能成为一个部分。
- **要让弧线看得见时用图或带年份的表，从不用标题。** 2/7 把编年史交给 Figure 1；Selkoe 的 Table 2 是 1995→2015 的模型系统时间线并带一列 Critique。
- **叙事弧线与标题层级是两个独立变量。** 二甲双胍综述六个平铺节、零子节、零脚手架，照样走完七拍。

### 2.5 维度三：问题形状的分叉

| 窄问题的种类 | 结构 | 七拍 |
|---|---|---|
| 机制/假说之争（二甲双胍 AMPK，PMC3737434） | 6 个平铺节，一级标题，无子节无表，89 篇引用 | **7/7** |
| 单一因果假说被裁决（淀粉样蛋白 25 年，PMC4888851） | 10 节、二级、130 篇引用、一张「反对意见/反驳」两列表、一个 Pending issues 框 | **7/7** |
| 药物对药物（TDF vs TAF，PMC7163232） | 8 节、二级 | 4/7，**无「后续改进」、无「未来方向」**，收在处方建议 |
| 方法学争议（Hernán ITT 之外，PMC3731071） | 7 个平铺编号节、23 篇引用 | 3/7，**无「出现前」**，从第一性原理论证 |

另有一条跨体裁事实：**概念年龄决定「后续研究如何解决」能否填。** 并且它会随时间变化（铜死亡 2023 空 → 2025 部分填上，见 §2.2 账本末两行）。所以这一格只能从证据判断，既不能硬凑，也不能按概念年龄一刀切跳过。

### 2.6 维度四：失败模式与可判定性

**目录式的批评有期刊政策明文背书：**

- Nature Reviews Drug Discovery 投稿页：「authors should not list or describe every paper within the field; we expect authors to select, discuss and interpret the papers they feel are most important」
- Nature Reviews Chemistry 2017：未经规划的综述会变成「a rambling list of facts rather than a critical analysis」；要求拆成 cohesive sections 并**逐节给出字数估计**
- Cell Chemical Biology 2016：「a laundry list of facts」是有用综述的反面
- Trends 编辑 Pavlovich：只罗列实验结果而无综合、连接或批判的综述，提供的只是「an up-to-date bibliography」

**反时序骨架的证据明显弱于反目录**（必须如实记录）：没有任何编辑政策直接反对按时序组织。反对它的依据是 (a) 本轮 0/37 的普查，(b) 代际标签的具体危害（Tyrer & Kendall / Leucht：「第二代抗精神病药」是伪类别，150 试验荟萃显示「不是同质类别」；Sacks 1982：历史对照偏向新疗法 79% 对 20%），(c) 图书馆指南的条件式表述（「只有当顺序本身展示了一个更重要的趋势时才按时间排」）。

**统领命题本身的代价**：Greenhalgh 2018 明言「narrative review 的一个正当批评是它们可能 cherry pick 证据」；Greenberg 2009（BMJ，242 篇引用网络）实证了引用偏倚、放大与「发明」（一个假说仅靠引用就变成事实）。因此任何「必须有统领命题」的要求，都要配一个「必须呈现反面证据」的要求。

**可判定性划分（直接决定第一原则 #12 的落点）：**

| 进代码（可数/二值） | 留 prompt（需要阅读判断） |
|---|---|
| 标题深度 ≤ 3 | 统领命题是否真实存在并贯穿各部分 |
| 第一个与最后一个部分不设子标题 | 章节顺序的理由是否成立（Trends 的「B 为什么在 A 之后」检验） |
| 每个部分的字数下限（见 §4.3 的说明：不设上限） | 某个分类维度是否 informative（Fok 2025：受访者称其维度「correct but meaningless」） |
| 字数总量对齐用户给定篇幅 | 时序是否「展示了一个更重要的趋势」 |
| 每部分至少一处引用 | 对竞争观点是否平衡（Nature Reviews Chemistry：undue bias「inexcusable」） |
| 表/图/专栏配额，引言禁专栏 | 哪些论文是「最重要的」 |
| 最后一个部分存在且含前瞻半段 | |
| 显式分歧标记计数（作为度量，不作闸门） | |

---

## 3. 设计讨论

### 3.1 决策一：为什么不是再加一条写作规则

本会话作者最初提出的是「给大纲规划器加一条硬要求：深度分析各节要串成一条可追的演进链」。用户否掉了这个提法。否掉的理由随后被证据坐实：**这条规则已经在 prompt 里**（大纲提示词第 254 行的 Constructive Lineage 段落说明「按演进谱系组织平台，说明 A 代的哪个具体缺陷催生了 B 代的结构改动」；04-28 的 R5 是「识别跨时间趋势」）。规则在而输出不变，等于直接证明了杠杆不在措辞层。

按第一原则 #14 追溯第一个决策：DR 是作为「分解 → 按子问题取证 → 评估覆盖度 → 写作」的问答管线建起来的，报告结构由 Evaluator 的审计简报推导。于是「一个子问题 = 一个证据桶 = 一个章节 = 一个论断」被整条继承下来，而综述结构是事后用 prompt 规则贴上去的。去掉这个决策，后面大量「不许复读表格小数」「不许开计量章」「源角色不是章节轴」就失去了存在必要。

### 3.2 决策二：为什么用户的七问不能当骨架

用户的七问是本设计的目标，但**不是实现手段**。三份独立普查 0/37 例以时序作顶层骨架，而 Pardi 2018 的顶层顺序是**主动反时序**的——传染病疫苗排在肿瘤疫苗之前，然后在结论里自述「早期工作绝大多数集中在肿瘤应用」。一个按时序排章节的生成器，会产出一种没有任何已发表综述长的样子。

更具体的危害落在我们自己的输出上：PROTAC 报告的顶层是「第一代/第二代/第三代/第四代」四个平级节，正是 Tyrer & Kendall 所批评的那种会偷运「后来的更好」的结构。

因此七问的正确落点是 §2.4 那张表：引言的段落序列承载五拍，表格承载「现状」，最后一个部分承载「未来」，而「局限」就近挂在它所限定的论断旁、绝不单设部分。需要让弧线看得见时，出一张时间线图或带年份的表。

### 3.3 决策三：不预定义类别（用户决定）

用户原话：「不能有固定的结构，甚至不能用预定义的几种类别来做」。

这比本文档作者的原提案更强。原提案是「用显式的组织轴换掉 role 枚举」，但若随后给出一份轴的候选清单，等于把同一个陷阱往上挪一层。两条证据支持用户的判断：

1. D2 的「顶层组织轴」分类（技术族/问题屏障/理论立场/材料类别/过程阶段/物理主题）被调研者自己标注为**他自己的分类**，质量仅 Medium。它是事后读出来的，不是真实存在的类别体系。
2. Fok 2025 对 11 位综述作者的访谈里，有人说初始分类维度「correct but meaningless… not informative」，也有人说分类「worked well for categorization」却「too rigid for discussing future trends」。分类本身就是一种失败模式。

**有一处差点把枚举偷运回来，记录在案：** D2 实测 12/14 的综述有一个独立于引言的「基础/背景」部分，这个比例高到足以诱使人给它留一个槽位。但这不构成反证——它说明的是「规划者在领域需要时会建这么一个部分」，不是「应当预留一格」；Mitchell 与 Dual Catalysis 就把它并进了引言。正确的编码是规划器可以建这样一个部分、并在它自己的任务描述里写明为什么，而 schema 里不存在 `foundation` 这个值。

### 3.4 决策四：开头与结尾按位置保留（用户决定）

「不能有固定结构」若取字面最强义，连「必须有第一个部分做漏斗、最后一个部分讲未来」也是固定结构。本文档作者把这个边界交给用户，用户选择**按位置保留**。

支持这个折中的证据：全部材料里只有两样接近普遍——一个会收窄的开头，和一个收在未来方向上的结尾（7/7，60 篇样本 60%）；而且 Nature Reviews 与 Annual Reviews 都明文要求引言与结尾不设子标题，这是可以进代码的二值不变量。

关键区分：**位置不是类别。** `parts[0]` 和 `parts[last]` 是「报告是一个有序序列」这件事本身带来的属性，不是对内容的预先归类。中间的部分一律无标签。

### 3.5 被否决的方案

| 方案 | 否决理由 | 否决者 |
|---|---|---|
| 再加一条「演进链」硬要求 | 规则已存在而输出不变；且是补丁思路 | 用户（2026-12-02） |
| 只改引言与结尾的契约、不动 schema | 解决不了「8 个等重块各自找素材」 | 用户（2026-12-02） |
| 用「显式组织轴 + 轴的候选清单」换掉 role 枚举 | 把同一个陷阱往上挪一层 | 用户（2026-12-02） |
| 给 schema 保留 `foundation` 槽位（12/14 的实测支持） | 高频≠应预留；Mitchell 与 Dual Catalysis 并进引言 | 本设计 §3.3 |
| 连开头与结尾也交给规划器 | 开篇漏斗与收尾综合会失去代码落点 | 用户（2026-12-02，选了按位置保留） |
| 把 `sections[0]` / `sections[last]` 写死成「必走新概念七拍 + 必含未来研究议程」 | 与 D1（cGAS–STING 无出现前）和 D3（TDF vs TAF 无后续改进与未来方向、Hernán ITT 无出现前）直接矛盾，等于把 Pardi 模板偷运进首尾 | Session 2 审查修订 |
| 把 `sections`/`direction` 改名为 `parts`/`job` 且不改前端 | 破坏 `Timeline.tsx`、`SectionNotesModel.ts`、`DrCheckpoints.ts` 与 `resume-dr.ts`；保留原字段名即可零破坏去掉 `role` | Session 2 审查修订 |
| 单次 `chatComplete` 盲排大纲 + 单次 Agent Loop 硬吐 3,500 词带子节大章 | 大纲没读过核心文献只能拼审计碎片；大章单轮生成会稀释 `SectionInventory` 召回并引发长文缩水 | Session 2 审查修订（用户确认改为 Architect 循环 + 子节并发） |
| 章内 `subsections` 串行逐个写，或无导语直接盲并发 | 纯串行慢 3 倍；无导语盲并发会导致演进谱系子节过渡断裂、首次中英缩写重复定义、图表配额竞争 | Session 2 讨论（用户提出子节并发，定为「章首导语先行 + 错峰并发」） |
| 用上限型篇幅均衡规则约束各部分 | Hou 的极差 6.8 倍说明上限规则是错的；且无来源给出阈值 | 本设计 §4.3 |
| 用 LLM 判官给结构打分作闸门 | SANRA 六项无结构项且曾因一致性差删除可读性项；AutoSurvey 结构项 rho 0.54 且几无区分度 | 本设计 §5 |

---

### Session 2 [2026-12-02]：全管线审查与子节并发设计

> 接续上一轮结构调研，对照代码、近期成稿（`dr-full-ssb.md`、`dr-full-protac.md`）与用户参照文（`multi_agent_orchestrator_translation.md`），补齐「大纲怎么看见全局」「大章子节怎么并发写出深度」「写手为什么堆砌细枝末节」三处断层。

#### 3.6 决策五：大纲采用「代码预铺全库目录与重点摘要 + 按需 0–4 步只读 AgentLoop」（`/grill-me` 确认）

Session 1 指出了「写作期输入是 Evaluator 审计简报」，但 §4 仍维持 `generateOutline` 为无工具盲排。进一步核对 `PaperRepository.ts` 与 `PG–B₄C` 真实语料后发现两端极端都有缺陷：纯靠代码按引用数或综述标记挑 2–3 篇预取正文，会把泛纳米医学背景高引综述（Sindhwani / Mitchell）当主角而漏掉低引用的本题核心论文（Wang 2022 / Huang 2026）；纯靠盲 AgentLoop 又会把前两步浪费在摸库内目录上。

最终定为混合机制（复用 `drLlm.writer`，**不新增配置角色**）：代码先用 10ms 将「本库全部论文目录（`paperId | 年份 | 期刊 | 引用 | 类型 | 全文状态 | 标题`）+ Evaluator 重点论文摘要 + 核查账本 + `coordinatorHandoff`」铺入首轮输入，外接上限 `4` 步、**不强制调工具**的只读 `AgentLoop`（窄题摘要够用可 0 步直出，宽题/新概念题用 1–2 步 `batch_execute(read_paper / search_library)` 精读主角论文首尾段），产出大纲并在节/子节指派本库真实存在的 `anchorPaperIds`。

#### 3.7 决策六：首尾位置契约去模板化 + 专栏改为「全文正文写完后、审稿前一次性补框」（用户提出并确认）

Session 1 原稿把 `sections[0]` 锁成「出现前 → 出现与局限 → 后来改进」、把 `sections[last]` 锁成「必含未来方向」，与 D1/D3 实证冲突。修订为按问题形状自适应：演进拍点仅在对象有演进史且证据支持时展开；尾章必做跨章 `axis` 裁决，后半段随问题类型落在未来议程、临床/工程决策边界或判别实验方案。

针对专栏（Callout Box），用户指出：**「全文写完之后再补不就行了吗」**。这一调整带来两项结构性收益：
1. 从大纲 Schema 与所有章节/子节写手 Prompt 中**彻底删除 `box` 字段与专栏规则**，写正文时框根本不存在，物理上 100% 保证「跳过专栏正文完全自足」的不变量；
2. 在全部正文写完后、进入 Phase 5 Reviewer 审稿前，跑 **1 次**外行读者视角的全文补框调用（挑出全篇最易卡壳的 `0–3` 处插入疑问句标题或口径型专栏，做机制正反推演与直觉拆解并挂 `[E#]`；不卡壳则产 0 个），补入的专栏随即与正文一起接受 Reviewer 的事实与证据核查，防止通俗类比说得比原论文更绝对。

#### 3.8 决策七：章首导语先行（轻量 `AgentLoop`）+ 章内 `subsections` 并发（用户追问后修正定稿）

初版拟用无工具 `chatComplete` 写章首导语以省几秒钟；经用户追问复核，裸 `chatComplete` 有三处隐患：（1）手里没有 `[E#]` 证据时，模型不敢写实质性领域判断（否则会被 Reviewer D4 判无引用事实断言），极易退化成「本章分为以下三节……」的报幕套话；（2）在新概念或小众题目上凭记忆定义首次中英文缩写，可能与子节从原文读出的术语不一致；（3）`chatComplete` 不带 `WRITER_TOOLS` 与写手 `systemPrompt`，无法为紧随其后的并发子节预热前缀缓存，且多出一套并行生成代码（违反第一原则 #5）。

最终定为三步法：
1. **轻量 `AgentLoop`（`maxSteps = 3`，复用同一套 `buildWriterSectionPrompt + WRITER_TOOLS + ShortTagRegistry`）先写章首导语**（100–200 词：1 步查取本章总括或锚点文献拿到真实 `[E#]` 与规范术语缩写，立住本章核心判断并划定各子节接口；同时**顺带把 `System + Tools + 全局上下文 + 前序章` 的 Prefix Cache 完整预热**），期间并行预取各子节的 `SectionInventory`；
2. **`pMap` 并发写各 `subsection`**（因章首导语已把同构前缀预热完毕，全部子节直接命中前缀缓存；图表与 `anchorPaperIds` 在大纲阶段静态归属到子节，零竞争）；
3. **单章原子拼装**：拼接导语与各子节，正则去重并发偶发的重复双语括号定义，跨子节偶发重叠交由现有全文 Reviewer/Revision 兜底，不加额外单章顺稿轮次。

#### 3.9 决策八：全管线冗余步骤与毒药规则一并清理（`/grill-me` 逐条确认）

1. **砍掉审稿前草稿 Abstract 与草稿 Availability**：正文修订定稿后 `Promise.all` 并行一次性生成终稿；`Availability` 改为仅在「存在未获取文献缺口」或「实际查询/点名了临床注册与监管数据库」时按需生成，纯文献且无缺口时不挂审计尾巴。
2. **省掉每节末尾独立一轮 `SECTION_HANDOFF` 调用，保留同轮内联手记**：取消额外的 Summary LLM 往返（全篇省 6–12 次满上下文调用），改为在同一次输出末尾紧接 `SECTION_PROSE_END` 附带 `HANDOFF_START...HANDOFF_END`（记录写了什么、特意留白了什么、为什么这样取舍、后文衔接与可选 `UNAVAILABLE:` 行；并发子节手记汇总进父章抽屉），完整保留前端 `SectionNotes` 抽屉透明度。
3. **剥离上游越界与去偏**：Coordinator 五块侦查合并为四块（定量与测量降为争议裁决的从属线索）；删掉 Evaluator 里所有替 Writer 排章节弧线的指令。
4. **删 `teaches` 与松绑标点/词汇洁癖**：删掉 `teaches` 字段及 Reviewer MAJOR 核销（消除 `dr-full-protac.md` 每章开头连排 3 段无引用科普与厨房比方的八股现象）；恢复正常分号（`;`/`；`）、范围连接号（`100–200`）、方法名所有格与 `"bottleneck"` 等正常学术词，仅保留破折号（`—`/`——`）与空洞 AI 套话词限制，且不为单处标点单独触发整章重生成；图表与医药监管规则改为按需条件注入。

---

## 4. 设计

> Session 2 `/grill-me` 定稿：保留 `sections` / `direction` 兼容键名；彻底移除大纲中的必填 `role`、`box` 与 `teaches`；大纲采用「代码预铺目录 + 0–4 步可选只读 Loop」并指派 `anchorPaperIds`；含子节大章采用「轻量导语 + 子节错峰并发 + 同轮内联手记」；专栏改为全文写完后审稿前一次性补框；砍掉审稿前草稿摘要与无缺口可用性尾巴。

### 4.1 Schema（`src/Types/DeepResearch.ts`）

```ts
export const outlineSubsectionSchema = z.object({
  title: z.string().trim().min(1),
  /** 这一子节在父章比较轴或演进链上独占的论证任务与边界。 */
  direction: z.string().trim().min(1),
  words: z.number().int().positive(),
  /** 指派本子节用 read_paper 深读展开的 1-3 篇本库真实代表作 paperId。 */
  anchorPaperIds: z.array(z.string().trim().min(1)).max(3).optional(),
  table: z.string().trim().min(1).optional(),
  figure: outlineFigureSchema.optional(),
});

/** 一个顶层部分。无必填 role、无预规划 box、无 teaches：首尾由下标 0 与 last 决定，中间无类别标签。 */
export const outlineSectionSchema = z.object({
  title: z.string().trim().min(1),
  /** 自由文本：这一部分要完成的论证任务（含子节时为整章统领任务与导语方向）。 */
  direction: z.string().trim().min(1),
  /** 仅历史检查点向后兼容读取保留，新大纲生成 schema 不含该字段。 */
  role: z.enum(["introduction", "foundation", "analysis", "application", "discussion"]).optional(),
  /** 规划器分配的主体散文字数（含子节时等于导语 + 各子节之和）。代码只校验下限，不设上限。 */
  words: z.number().int().positive().optional(),
  anchorPaperIds: z.array(z.string().trim().min(1)).max(3).optional(),
  /** 可选子节（至少 2 个才拆子节；实测 19% 正文节无子节）。 */
  subsections: z.array(outlineSubsectionSchema).min(2).max(6).optional(),
  table: z.string().trim().min(1).optional(),
  figure: outlineFigureSchema.optional(),
  /** 仅历史检查点读取兼容保留。 */
  box: z.string().trim().min(1).optional(),
  teaches: z.array(z.string().trim().min(1)).optional(),
});

export const writerOutlineSchema = z
  .object({
    /** 统领命题：全文论证的那一句话。Bem 的 guiding theory / competing models / point of view。 */
    thesis: z.string().trim().min(1),
    /** 恒定比较轴：各部分共用的那一组比较维度。Webster & Watson 的 concept matrix。 */
    axis: z.string().trim().min(1),
    /** 章节顺序的理由。Trends 的检验：说不出 B 为什么在 A 之后就是问题。 */
    orderRationale: z.string().trim().min(1),
    sections: z.array(outlineSectionSchema).min(3).max(9),
  })
  .superRefine(/* 见 §4.2；历史检查点恢复另走 legacy 宽松 schema */);
```

### 4.2 代码不变量（Zod superRefine + 出稿前校验）

- `sections[0]` 与 `sections[sections.length - 1]` 的 `subsections` 必须为空（Nature Reviews / Annual Reviews 明文），且出稿校验禁止首尾章节正文出现 `###`
- 深度上限 3：`##` 顶层部分 → `###` 子节 → 段首粗体引导标签（禁止 `####` 及更深标题）；含 `subsections` 的部分拼装后必须精确包含全部已规划的 `###` 子节标题
- 每个顶层部分 `words >= 400`，每个子节 `words >= 250`（防止把单段拆成独立节/子节）。**不设单节字数上限**
- 所有 `anchorPaperIds` 必须存在于本轮可用语料库 `paperId` 集合中（由代码集合校验）
- 当顶层部分含 `subsections` 时，`table` / `figure` 挂在具体 `subsection` 上（不在父节重复挂），全篇总表数 `≤ 5`、总图数 `≤ 3` 在大纲 `superRefine` 中跨树静态校验；并发子节运行期禁止自创未规划的 `figure`
- 专栏（Callout Box）仅在 Phase 3 全文补框步产出，全篇 `0–3` 个，`sections[0]` 禁止插框，每个框必须带 `[E#]` 引用且符合字数上限

### 4.3 写作管线执行流（去空转、并发化）

1. **Phase 1：大纲规划（代码预铺 + 按需 0–4 步只读 Loop）**
   代码预取本库完整论文目录 + 重点论文摘要 + `coordinatorHandoff` + Evaluator 核查账本；运行上限 4 步、无强制工具门槛的只读 `runAgentLoop`（`drLlm.writer`），输出严格校验的 `WriterOutline`。
2. **Phase 2：正文写作（顶层串行 + 大章子节错峰并发 + 同轮内联手记）**
   - 无 `subsections` 的节：单次 `writeSectionWithAgentLoop`，置顶 `anchorPaperIds`，同一次输出末尾返回 `SECTION_PROSE_START...SECTION_PROSE_END` + `HANDOFF_START...HANDOFF_END`（0 额外收尾轮次）。
   - 含 `subsections` 的大章：① 并行预取各子节 `SectionInventory` 的同时，跑一次轻量 `AgentLoop`（`maxSteps = 3`，复用写手同一套 `systemPrompt + tools`）生成 `## {title}` 下带 `[E#]` 支撑的章首导语（承接前章、用原文核准首次中英缩写、划定子节接口，并直接预热同构前缀缓存）；② `pMap` 并发运行各子节 `AgentLoop`（全部直接命中已预热的前缀缓存，各自带内联 handoff）；③ 按序拼装为单个原子 `WrittenSection`，去重章内重复双语括号，汇总子节手记写入检查点。
3. **Phase 3：全文外行视角补「难点解读」专栏（1 次调用，0–3 个框）**
   通读完整初稿（映射为短 `[E#]` 标签），挑出跨领域读者最易卡壳的 `0–3` 处机制或口径难点，生成自包含专栏（支持直白疑问句标题与正反情况推演，挂 `[E#]`）并精确插回目标自然段下方；无疑点则不补。
4. **Phase 4–6：代码硬检 → 全文 Reviewer（正文+专栏一起核查）→ 1-Pass 靶向修订**
   不再生成审稿前草稿版 Abstract / Availability；单处破折号等轻微文风项不单独触发无实质问题的整章重生成；单轮修订上限放宽至 `6` 章以保证 1 Pass 收敛。
5. **Phase 6b–7：并行终稿 Abstract + 按需 Availability → 最终拼装**
   `generateAbstract` 与（仅在存在未获取文献缺口或使用了临床/监管数据库时触发的）`generateAvailabilitySection` 通过 `Promise.all` 并行生成，随后统一编号装配。

### 4.4 Prompt 契约（减法与条件注入）

- **Coordinator（`Prompts.ts`）**：五块侦查缩减为四块——母问题背景与核心原理 / 演化脉络与路线分野 / 核心权衡与跨研究争议（测量口径并入此处）/ 实证转化现状与未解死结。
- **Evaluator（`Prompts.ts`）**：只输出核查事实图谱（重点文献、已核实主张、实质冲突、阻塞缺口），删除一切推荐章节结构与全景章的越界指令。
- **大纲与正文的按需规则**：
  - `sections[0]`：至多往上一层母问题切入，零实验小数/`±`/`CI`；有演进史的对象按段落走完「出现前与未解问题 → 首次出现与自身局限同段 → 后续改进 → 现状与路线图」，方法学争议或静态横评直接立核心张力。
  - `sections[last]`：沿 `axis` 跨章综合裁决，后半段随问题形状收束于锚定瓶颈 `[E#]` 的未来方向、临床/工程选型边界或判别实验方案，末段直答问题。
  - 中间章/子节：围绕 `anchorPaperIds` 用 `read_paper` 深读讲透「问题 → 机制因果链 → 具体失效场景 → 权衡」，其余同族文献进恒定 `axis` 表格或句末合引；正常写简洁科学量级（`~300 Wh/kg`），禁汉字报数长串；局限就近挂在论断旁。
  - **条件化隔离**：Mermaid 图表规则仅在分配了 `figure` 的节/子节注入；FDA / ClinicalTrials.gov / FAERS 规则全部收进 `domainSources` 门控内。

### 4.5 删除清单（本设计的收益在这里，不在新增）

| 删除项 | 位置 | 理由 |
|---|---|---|
| `SECTION_WORD_BUDGETS` 按 role 的字数表 | `WriterPrompts.ts:432` | 无期刊规定节数，无研究支持该分配 |
| `buildRoleTaskInstructions` 的五分支 switch | `WriterMaterials.ts:25-64` | 改为首尾两块按位置自适应注入 |
| 大纲提示词的「Structure: Evidence-dependent funnel」§1–5 五槽位模板与「Two Analytical Section Modes」 | `WriterPrompts.ts` | 制造 22/22 填表同构与预定义类别 |
| 必填 `role`、`teaches`、大纲/写手侧 `box` 字段及 Reviewer `teaches` MAJOR 核销 | `Types/DeepResearch.ts`、`WriterSections.ts`、`WriterPrompts.ts`、`ReviewPrompts.ts` | `role` 定死形状；`teaches` 诱发每章开头三段无引用科普八股；`box` 改由成稿后统一补框 |
| 审稿前草稿版 `Abstract` 与草稿版 `Availability` 生成步骤 | `Writer.ts:254-312` | 修订后必重写的纯冗余大上下文调用 |
| 每节末尾独立第 2 轮 `SECTION_HANDOFF_PROMPT` 调用 | `WriterSections.ts:318` | 改为同一次输出末尾内联返回，省 6–12 次满上下文往返 |
| `"The reviewer receives the list of papers you were shown but did not cite"` | `WriterSections.ts:258` | 诱发「一段塞 10 篇论文各半句参数」 |
| Coordinator 独立度量槽位、Evaluator 章节编排指令、大纲防审计负向补丁群 | `Prompts.ts`、`WriterPrompts.ts` | 源头去偏与职责归位后不再需要左右互搏补丁 |
| `WRITING_STYLE` 与 `Writing Rules #1–15` 的 3–4 重同义重复 | `WriterPrompts.ts` | 合并为单一表述，消除指令稀释 |
| 分号（`;`/`；`）、范围号（`100–200`）、所有格、`"bottleneck"` 禁令，以及代码标点/结尾首词强制立案通道 | `WriterPrompts.ts`、`ReviewPrompts.ts`、`WriterReview.ts:133-148` | 违背真实期刊排版习惯、诱发碎短句与无效整章返工（仅留破折号 `—`/`——` 与空洞套话限制） |

### 4.6 前端、断点与导出适配

- **保留 `sections` / `direction` 键名**：`SectionNotesModel.ts`、`DrCheckpoints.ts`、`CLI/DeepResearch.ts`、`resume-dr.ts` 零破坏；并发子节的内联 handoff 按 `### {sub.title}` 聚合进父章抽屉。
- **前端两处轻量增强**：
  1. `frontend/src/Pages/Dr/Timeline.tsx:324`：大纲卡片展示顶层 `thesis` 及每个 section 下的 `subsections` 嵌套列表；
  2. `frontend/src/Pages/Dr/TimelineModel.ts:131`：`dr_writing_section` 优先读取 `data.agentId ?? "writer-section-" + ...`，使并发子节在时间线上各自独立成卡。
- **目录与导出**：`frontend/src/Lib/Outline.ts:30` 已支持 `^(#{1,3})`；装配侧 `SectionProse.ts:38` 只给顶层 `##` 编号，子节输出 `###`；Word/HTML 导出无需改动。

---

## 5. 实施路线

**阶段 1（Schema、不变量与管线执行骨架）**：
- `Types/DeepResearch.ts` 与 `Types/DrCheckpoints.ts`：新严格大纲 schema（无 `role`/`box`/`teaches`，含 `thesis`/`axis`/`orderRationale`/`subsections`/`anchorPaperIds`）+ 历史兼容 schema；
- `SectionProse.ts`、`CalloutBoxes.ts`、`WriterHardChecks.ts`：`###` 层级硬校验、同轮内联 handoff 解析、章内重复双语括号去重；
- `WriterSections.ts`、`WriterAbstract.ts`、`Writer.ts`、`WriterReview.ts`：代码预铺目录 + 0–4 步大纲 Loop；章首导语 + `pMap` 错峰并发子节；成稿后审稿前一次性补「难点解读」专栏；砍掉审稿前草稿摘要/可用性，定稿后并行生成 Abstract 与按需 Availability；移除标点/结尾首词强制整章返工；
- `Timeline.tsx` 与 `TimelineModel.ts` 适配，`scripts/test-dr-report-architecture.ts` 同步更新。验收：零网络架构回归与前端单测全通。

**阶段 2（Coordinator / Evaluator / Writer / Reviewer 提示词大瘦身）**：
- 按 §4.4–§4.5 执行合并、条件化门控与删除清单。验收：`WriterPrompts.ts` 及写作期总词数**大幅下降**（基线 11,052 词），且无示例取自回放题目。

**阶段 3（跨形状验证）**：四道题，每题两次，全部避开 BNCT 与 KV cache：
1. 新概念/机制题（铜死亡或同类，含端到端运行验证 Coordinator 去偏 + 冻结检查点回放）
2. 机制/假说之争（窄，期望平铺、演进弧线自然完整）
3. 药物对药物比较（期望无硬凑的「后续改进」与「未来方向」，收在临床/选型边界）
4. 方法学争议（期望无硬编的「出现前」历史）

**度量（客观、不作闸门）**：顶层部分数、标题深度、每部分词数与极差比、并发子节耗时与缓存命中、难点专栏插入数与位置、显式分歧标记密度、`thesis`/`axis`/`orderRationale` 是否通过「B 为什么在 A 之后」检验。

**验收方式**：用户整篇通读。**不使用判官作闸门**（依据见 §2.2 SANRA 与 AutoSurvey）。

---

## 6. 开放问题

1. **篇幅下限（顶层 400 词 / 子节 250 词）是工程初值，没有文献阈值支撑。** 需在阶段 3 回放后按实际字数分布微调。
2. **成稿补框在窄题与宽题上的自然触发率。** 上限设为 3 个、允许 0 个，阶段 3 通读观察其选点是否精准落在外行真正卡壳的机制处。

---

## 7. 来源

**期刊规范与编辑政策**
- Nature Reviews 文章格式规范：https://www.nature.com/reviews/pdf/reviews-cs.pdf
- Nature Reviews Drug Discovery 投稿准备：https://www.nature.com/nrd/for-authors/preparing-your-submission
- Nature Reviews Chemistry 2017（如何规划一篇综述）：https://www.nature.com/articles/s41570-017-0094
- Nature Reviews Chemistry 2019（审稿标准与偏倚）：https://www.nature.com/articles/s41570-019-0135-x
- Annual Reviews 作者手册（2018 镜像）：https://crossfield.ku.edu/8901_2019A/readings/AnnRev_AuthorHandbook.pdf
- Cell Chemical Biology 2016（综述写作）：https://shokatlab.ucsf.edu/pdfs/27541190.pdf
- Trends 编辑 Pavlovich 三篇：https://crosstalk.cell.com/blog/reviewing-review-articles-part-2-the-how 、https://crosstalk.cell.com/blog/how-to-get-started-writing-a-review-article 、https://crosstalk.cell.com/blog/your-questions-about-writing-review-articles-answered

**方法学文献**
- Webster & Watson 2002（concept matrix；引 Bem 1995）：https://ntnu.no/wiki/download/attachments/98080959/Webster%20%20Watson%20-%20Writing%20a%20literature%20review.pdf?api=v2
- Greenhalgh, Thorne & Malterud 2018（narrative review 的类型与 cherry-pick 代价）：https://pmc.ncbi.nlm.nih.gov/articles/PMC6001568/
- Greenberg 2009 BMJ（引用偏倚、放大与「发明」）：https://pubmed.ncbi.nlm.nih.gov/19622839/
- Baethge, Goldbeck-Wood & Mertens 2019（SANRA 验证）：https://pmc.ncbi.nlm.nih.gov/articles/PMC6434870/
- Grant & Booth 2009（14 类综述分类，按方法学而非叙事结构）：https://cs.uwaterloo.ca/~jhoey/teaching/cs886-affect/papers/GrantBooth-Survey2009.pdf
- Khoo, Na & Jaidka 2011（整合型 vs 描述型综述的结构差异）：https://doi.org/10.1108/14684521111128032
- Fok et al. 2025（11 位综述作者访谈，分类维度的失败）：https://arxiv.org/pdf/2502.00881
- AutoSurvey（LLM 结构评分的人机相关性）：https://arxiv.org/pdf/2406.10252
- Wilson 2017 Isis（引 Kuhn：引言综述是制造「想象的过去」之处）：https://eprints.whiterose.ac.uk/122235/8/695603.pdf
- Efron & Ravid 2019 第 7 章：https://fenix.iseg.ulisboa.pt/downloadFile/1688983004260700/Efron_Ravid_2019_Chpt-7.pdf

**代际标签与历史对照的危害**
- Leucht et al. 2009（150 试验荟萃，「不是同质类别」）：https://pubmed.ncbi.nlm.nih.gov/19058842/
- Tyrer & Kendall 2009 Lancet 评论（第三方 OCR 副本）：https://psychrights.org/research/digest/NLPs/SpuriousAdvanceofNeurolepticsLancetTurner2008.pdf
- Sacks, Chalmers & Smith 1982（历史对照偏向新疗法）：https://pubmed.ncbi.nlm.nih.gov/7058834/

**写作指南（质量 Low-Medium，仅作条件式表述的来源）**
- Newcastle、Stony Brook、McMaster、UVM、UNC、UQ、Harvard aphorisms：见 §2.6 正文内链接

**被解剖的综述**
- 新概念/机制：PMC9990368（铜死亡 2023）、PMC12062509（铜死亡 2025）、PMC10864558（铜死亡 2024）、PMC8142022（铁死亡）、PMC8005494（焦亡）、PMC7186935（训练免疫）、PMC8029610（cGAS–STING）、PMC7811275（PANoptosis）
- 窄问题：PMC3737434（二甲双胍）、PMC4888851（淀粉样蛋白假说 25 年）、PMC7163232（TDF vs TAF）、PMC3731071（Hernán ITT）
- 跨学科：arXiv 1901.00596、1404.7828、1905.05055、1905.11075、2201.01194；Chem Rev（PMC7453401、PMC6418875 等）；Annu. Rev. Econ.、J. Econometrics、J. Econ. Lit.、Rev. Mod. Phys.、Physics Reports 各若干，完整清单见本轮调研的跨学科普查表

**本仓库**
- `docs/research/refs/`（Hou 2021、Pardi 2018、Mitchell 2021、Lazebnik 2002 全文）
- `src/Services/Query/DeepResearch/`（`WriterPrompts.ts`、`WriterSections.ts`、`WriterMaterials.ts`、`Prompts.ts`）、`src/Types/DeepResearch.ts`、`src/Lib/Report/`
- `data/app.db` 的 `dr_events`（22 份历史大纲）、`data/dr-full-ssb.md`、`data/dr-full-protac.md`

**用户领域知识**
- 2026-12-02：综述应是全局视角；七问的叙事需求；叫停补丁式改法；动 schema；不预定义类别；开头与结尾按位置保留
- 2026-11-21：报告要能从头读到尾（`dr-readability-goal` 记忆）；详略得当
