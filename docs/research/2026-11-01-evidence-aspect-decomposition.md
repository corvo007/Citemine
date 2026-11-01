# 证据「为什么相关」的问题拆解：检索词、检索概念与方面

> 日期：2026-11-01。类型：方向性调研（research-driven-design）。状态：用户 11-01 采纳 §7 的 1–3、同意 4 暂缓；已实现并验证，实施中的三处修正与结果见 §10。
> 起因：用户 11-01 看 `docs/reports/2026-10-31-evidence-rationale-experiment.md` 发现 1 时指出问题拆解仍有问题，要求参考其他开源与商业项目（可用浏览器实地看），对检索词、概念和用于标记相关的方面提出改进。
> 前置：`docs/plans/2026-10-31-list-only-quick-search.md` §3（已实现的两层相关性说明）；`docs/research/2026-10-21-query-understanding-best-practices.md`（检索式实践，本文不重复）；`docs/research/2026-10-21-asta-search-insights-positioning.md`（Asta 定位，本文只补条件生成与判断的代码细节）。
> 复现：`CITEMINE_DATA_DIR=<数据目录> npx tsx scripts/experiment-question-aspects.ts --out <report.json> --top 30 --samples 3 <queryId>...`（本文用的 12 个运行 ID 见 §3）。

## 1. 问题定义

只列证据模式下，每条证据要告诉研究者「它回答了问题的哪一部分」。现在问题被拆成三样东西，各有用途：

| 层 | 现在的来源 | 用途 |
| --- | --- | --- |
| 检索词 | 规划器 `rewrites` / `keyphrases` / `keywords` | 向量与全文检索的召回、排序 |
| 检索概念 | 规划器 `retrievalConcepts`（组内 OR、组间 AND，结局不入组） | 词法召回的硬约束；第 1 层在卡片上高亮命中词、写「未提及：X」 |
| 方面 | `EvidenceRationale.ts` 的 `ASPECTS_SYSTEM`，与规划并行单独调用一次 | 第 2 层：每条证据贴上它涉及的方面 + 原文摘句 |

问题出在方面：它常常只是复述实体，贴满每张卡片，没有区分度。成功标准：方面标签能把证据分开（不会条条都贴），不复述检索概念，乱码问题不产出方面，延迟与成本不增加。

## 2. 决策上下文

- **硬约束**：快搜 SLO（首条证据 < 5 s，证据展示不被生成阻塞）；只显示原文摘句、不让模型改写（用户 10-31）；不显示「直接 / 部分」分级（用户 10-31）；代码管不变量、prompt 管质量（第一原则 #12）；排序打分不交给 LLM（#11）。
- **假设与检验**：
  - 「方面可由规划器顺带输出，不增加延迟」（10-31 报告发现 1）——**部分受挑战**：规划器的 `questionAnalysis.required` 确实接近方面，但混有「BNCT 情境」「72 weeks」这类条件（§3.2）；把方面并进规划 prompt 会扰动已验收的规划（89–93% 通过率）。方面只在证据出来后才用到，排在规划之后单独调用同样不增加可感知延迟（§6.1）。
  - 「方面标签偏宽是 prompt 质量问题」（列表计划 §3）——**成立**，根因是 prompt 没有定义方面是什么，也没告诉它哪些已由概念层覆盖（§5）。
- **用户决定（既有）**：两层方案、前 100 条、每 5 条一批、总结角色、无关弱化、表格附表头（10-31）。
- **剩余不确定**：样本 12 题、偏 BNCT 与 GLP-1；前 30 条的标注没有人工逐条核对，只抽查了判「无关」变化的 11 条（§5.3）。

## 3. 现状数据

### 3.1 方面标签的区分度（正式库 8 次只列证据运行，前 100 条，`contexts.rationale`）

| 问题 | 方面（贴上该方面的相关证据 / 相关证据总数） |
| --- | --- |
| BNCT 中 BPA 的常用输注剂量 | 常用输注剂量 40/83；**BPA 83/83** |
| BSH 与 BPA 的肿瘤/血液浓度比，哪种更适合胶质瘤 | BSH 比 33/77；BPA 比 37/77；更适合胶质瘤 29/77 |
| What boron concentrations in tumor are required… | **boron concentration 95/99；tumor 96/99**；effective BNCT 79/99 |
| 司美格鲁肽 MACE 风险降低多少 | MACE 风险降低幅度 57/64；**司美格鲁肽 59/64** |
| 司美格鲁肽与利拉鲁肽减重差多少 | 减重效果 67/72；**司美格鲁肽 65/72；利拉鲁肽 56/72**；效果差异 30/72 |
| tirzepatide 5/10/15 mg 体重变化 | 体重变化 23/31；各剂量 20–27/31 |
| 司美格鲁肽多适应症综述 | 适应症证据 67/90；剂量 45/90；终点与效应量 59/90；不良事件 40/90 |
| 乱码问题 zqxv blorptange… | 方面就是乱码词本身 |

实体型方面几乎贴满全部相关证据，因为检索本来就要求这些实体，第 1 层也已经标出它们；信息需求型方面（剂量、浓度比、适用性、效应量、不良事件）才能把证据分开。

### 3.2 规划器对 11 道真实问题的输出（11-01 重跑，deepseek_flash）

- `questionAnalysis.required` 接近方面，但混着实体与情境条件：`["BNCT 情境", "BPA 的输注剂量"]`、`["tirzepatide at doses…", "mean percent body weight change", "72 weeks", "SURMOUNT-1 trial"]`；比较题则正好是三项需求（BSH 的比、BPA 的比、胶质瘤适用性）。
- 检索概念的四个问题：
  1. **剂量成组**：`[["tirzepatide"], ["SURMOUNT-1"], ["5 mg", "10 mg", "15 mg"]]`。剂量做 AND 组几乎不筛文献，子串高亮还会命中「15 mg」「25 mg」。
  2. **列举被截断**：综述题列了 7 个适应症，概念组只留 4 个。prompt 写「每组最多 4 个备选」，`Types/Query.ts:102` 的 schema 和 `QueryPlanner.ts:137` 又各截一次，于是 MASH、心衰、睡眠呼吸暂停没进概念组，第 1 层也标不出来。
  3. **「各自」类双主题被 AND**：`semaglutide 与 BNCT 各自…` 拆成两个组。严格层要求两者同现；放宽时先丢掉 BNCT 组。好在向量路线仍能召回 BNCT 文献：前 30 条中 14–16 条是 BNCT 的。
  4. **结局仍会进组**：4/11 题（weight loss 两题、liver fibrosis、boron concentration），与 10-21 记录的 3/12 一致，靠末组放宽兜底。
- 方面调用只拿到问题本身，看不到规划器的概念；prompt 只有一句「each naming one thing the question asks about」；也没有代码检查方面是否只是复述概念。

## 4. 外部做法

### 4.1 方法学

| 发现 | 来源（均已打开） | 来源质量 |
| --- | --- | --- |
| 系统综述把三样东西分开：检索概念（ch.4）、纳入标准（review PICO；结局通常不作纳入标准，ch.3 §3.1、§3.2.4.1）、数据提取项（ch.5 表 5.3.a；PRISMA 2020 第 5 项与第 10a/10b 项分列）。ch.3 还区分「每项综合的 PICO」，即要回答的具体问题 | [Cochrane ch.3](https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-03)、[ch.5](https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-05)、[PRISMA 2020](https://pmc.ncbi.nlm.nih.gov/articles/PMC8005924/) | High |
| 剂量、时间点默认用于划分亚组，事先规定时也可作纳入标准；它们不是检索概念 | Cochrane ch.3 表 3.2.b、MECIR C7 | Medium |
| 信息需求（nugget）要原子化，要能二值判定，分 vital / okay；TREC 2024 RAG 的 nugget 由已判相关的文档生成 | [AutoNuggetizer](https://arxiv.org/html/2411.09607v1) | Medium |
| 只凭问题生成需求，不带语料偏差，但受模型知识所限；依据检索结果生成，覆盖更全，但有循环风险 | [Arabzadeh & Clarke 2025](https://arxiv.org/html/2504.12558v1)、[EXAM](https://arxiv.org/html/2402.00309v1)、[Dietz 2026](https://arxiv.org/html/2601.13227v1) | High |
| 「部分支持」最不稳定：LLM 判部分 17.6%，人只判 3.5%；四级 κ 0.26–0.29，合并成二值后 0.42；人与人在三级逐方面判断上也只有 64% 一致 | [Great Nugget Recall](https://arxiv.org/html/2504.15068v1)、[Judging the Judges](https://arxiv.org/html/2502.13908v1)、[DORIS-MAE](https://ar5iv.labs.arxiv.org/html/2310.04678) | High |
| LLM 判相关容易被「段落含问题原词」带偏：误判为相关的段落中问题词占比 0.81，真阴性为 0.71；「不相关」的判断比「相关」可靠 | [Alaofi et al. 2025](https://arxiv.org/html/2501.17969v1) | Medium |
| 查询方面平均 2–3 个、最多 5 个；只凭问题零样本生成，容易泛化成相关概念或重复问题原词，这是已知失败，需要一步编辑去掉 | [Ni et al. 2023](https://ar5iv.labs.arxiv.org/html/2310.00703)、[Lee & Kim 2024](https://arxiv.org/html/2403.16345v1) | High |
| 拆子问题检索要保留原问题、配重排才划算；问题本身已经具体时，拆解适得其反 | [Ammann et al. 2025](https://arxiv.org/html/2507.00355v1) | Medium |

### 4.2 开源实现（本地读源码，固定提交）

| 项目 | 做法 | 对 CiteMine 的含义 |
| --- | --- | --- |
| Asta PaperFinder | 每个条件含 `name`、`description`、`weight`；必需条件的权重加起来为 1，加分条件单列且不参与判断。prompt 明确把只写实体当失败：「for the query 'LLMs for NLP' the criteria 'LLMs' and 'NLP' are identified, but the relation between them is lost」，要求把关系写进描述（[query_analyzer_prompts.py#L486-L506](https://github.com/allenai/asta-paper-finder/blob/6eb513837c5049b2d264ee92b412705f327ecf44/agents/mabool/api/mabool/agents/query_analyzer/query_analyzer_prompts.py#L486-L506)）。逐条件判三级，并附 ≤20 词的逐字摘句（[relevance.py#L51-L71](https://github.com/allenai/asta-paper-finder/blob/6eb513837c5049b2d264ee92b412705f327ecf44/agents/mabool/api/mabool/agents/common/computed_fields/relevance.py#L51-L71)）。条件只用于重排与判断，不进检索词。多主题刻意不拆：「Assume that all the content … is expected to appear in all desired papers. Do not split it.」 | 方面要带上关系；方面与检索词、概念分开 |
| Ai2 ScholarQA | 先逐篇摘出回答问题的原文，再把摘句归入「维度」。维度示例都是答案层面的方面（「discrimination approaches」「discrimination performance」），且「simpler queries only need one dimension」（[prompts.py#L55-L110](https://github.com/allenai/ai2-scholarqa-lib/blob/19e6827ba9e7fe05068624d0851f38cd74ff5efc/api/scholarqa/llms/prompts.py#L55-L110)）。对比表把每一列写成「{列名}, defined as {定义}」的问题，每篇论文给出 ≤10 词的取值或 N/A，并附逐字依据（[table_generation/prompts.py](https://github.com/allenai/ai2-scholarqa-lib/blob/19e6827ba9e7fe05068624d0851f38cd74ff5efc/api/scholarqa/table_generation/prompts.py#L7-L27)） | 判别标准：好的方面是段落能给出「取值」的东西，实体没有取值 |
| open_deep_research | 「Comparisons … a sub-agent for each element of the comparison」；「Simple fact-finding … a single sub-agent」；没说清的维度保持开放，「do not invent one」（[prompts.py#L44-L136](https://github.com/langchain-ai/open_deep_research/blob/1b7d2e80db9faa586165c60e09096dbbfd483a64/src/open_deep_research/prompts.py#L44-L136)） | 比较题：每个对象一项，再加一个比较项 |
| PaperQA2 | 每条证据记下它是针对哪个问题打分的（`Context.question`），不对外展示；没有方面拆解（[types.py#L261-L267](https://github.com/Future-House/paper-qa/blob/c692d0dfeac4a0296599f7fe21a253a58b7ac12a/src/paperqa/types.py#L261-L267)） | — |
| PaSa / STORM / gpt-researcher | PaSa 整体判 True/False，不拆条件；STORM 的视角和子问题只用来生成检索式，片段按嵌入相似度归入大纲；gpt-researcher 的子查询标签在合并时丢弃 | 拆解用于检索，不用于逐条标注 |

来源质量：Asta、ScholarQA、PaSa、STORM、PaperQA2 为 High（源码与论文或页面一致）；open_deep_research、gpt-researcher 为 Medium（只读了源码）。

### 4.3 商业产品（浏览器实测与官方文档）

| 产品 | 拆解与逐篇标注 | 来源质量 |
| --- | --- | --- |
| Elicit | 「筛选条件」按维度命名（Population Type、Study Design、Outcome Measures、Administration Route…），每条附一个「是 / 否 / 待定」问题，可编辑、增删，并可先在最多 100 篇的试点集上试跑；每篇论文都显示全部条件，但每个条件带取值与一句理由，点开可见原文依据。另有「提取列」，即报告所说的「key aspects」。Elicit 自己的评估承认，一半的误排除出在自动生成的条件上（[帮助文档](https://support.elicit.com/en/articles/14759154)、[评估博文](https://elicit.com/blog/how-we-evaluated-elicit-systematic-review)） | 条件形式 High；严格排除与整体打分 Medium（文档与样例不一致） |
| Google Scholar Labs | 实测 3 道题：拆解过程不展示。每篇论文给一句总述，外加两条「标签: 一句话」，标签按论文现写。比较题的标签对上了问题的两项需求（「BSH Tumor-to-Blood Ratio」「Suitability for Glioma Treatment」），但同一需求在几乎每篇上的措辞都不同；单事实题把答案本身拆开了（「Infusion Method and Duration」「Escalated BPA Doses」）；双主题题前 10 条全是司美格鲁肽，**BNCT 整个丢了**。没有原文摘句，还有一处摘要丢了数字（[官方博文](https://blog.google/outreach-initiatives/education/google-scholar-labs)） | 形式 High；拆解方式 Medium（仅博文） |
| Undermind | 先用对话澄清问题；每篇论文给「Topic Match %」和一段「提供了… / 缺少…」的说明，没有摘句；分类是检索之后归出来的；拆解不可编辑。图书馆评测称其检索策略不可复现（[JCHLA 评测](https://journals.library.ualberta.ca/jchla/index.php/jchla/article/view/29854/22212)） | Medium |
| Consensus | Deep 模式把问题拆成子问题，最多跑 20 次检索，侧栏列出检索式；没有逐篇方面标签。是非题有立场计量，悬停引用可见原句（[帮助文档](https://help.consensus.app/en/articles/11740827)） | Medium |

### 4.4 共同模式

1. 检索用的拆解与判断用的拆解分开（Asta、ScholarQA、Elicit、Consensus 无一例外）；用户看到的是问题和判断依据，不是检索词。
2. 判断用的单元是信息需求或维度，不是实体名（Asta 把实体名列为失败，ScholarQA 与 Elicit 都按维度命名）。实体型条件之所以在 Elicit 里还有信息量，是因为每个条件都带取值与理由；CiteMine 的标签只表示涉及与否，实体型标签就成了噪声。
3. 简单问题只给一个维度（ScholarQA、open_deep_research）。
4. 多主题问题是普遍弱点：Asta 刻意不拆，Scholar Labs 实测丢掉了一个主题。

## 5. 对比实验：现行 prompt 与信息需求 prompt

**方法**：12 个真实运行（8 个有证据，各取前 30 条冻结证据；乱码题、长笛题、NASH 题只比方面本身）。每个变体每题采样 3 次，第一次采样的方面交给生产版标注 prompt（总结角色 deepseek_flash，每 5 条一批并行）。共两轮：第二轮在新 prompt 里加了一句「各标签共有的试验、时间点、情境不写进标签」。运行 ID：`q-1793422357987-izokax q-1793422490226-8s9dmy q-1793422668343-cd6asx q-1793461181128-z9eq07 q-1793461259792-xosym9 q-1793461428837-f0e0b1 q-1793461574455-uvb6oz q-1793463136048-d913cc q-1792930019294-1hxego q-1793461539206-u0m6tq q-1793461551091-fm5xqs q-1793463123399-k0kcge`。

新 prompt（「needs」）：只给它问题和检索概念，要求列出问题要查明的信息，即「段落必须陈述什么，问题的某一部分才算被回答」（量、结局、性质、效应、比较、判断）。规则：说明检索词已在每条证据上单独核对；同一件事分别问几个对象时，每个对象一项，比较或选择单列一项；独立的几部分各自列项；只问一件事就给一项，最多 4 项，看不出问什么时返回空。示例刻意用测试集之外的药理学例子（半衰期、AUC 比）。代码再去掉剔除概念词后什么也不剩的标签。

### 5.1 结果

| 指标 | 现行 | 信息需求 |
| --- | --- | --- |
| 复述检索概念的采样（两轮合计，含乱码题） | **39/72** | **0/72** |
| 乱码题 | 6/6 次输出乱码词 | 6/6 次返回空 |
| 采样间一致 | 综述题时而列适应症，时而列剂量、终点 | 除综述题外基本逐字一致 |

各题第二轮（前 30 条，「方面 覆盖数」，括号内为相关证据数）：

| 问题类型 | 现行 | 信息需求 |
| --- | --- | --- |
| 比较（司美 vs 利拉） | 减重效果 28、司美格鲁肽 26、利拉鲁肽 26、效果差异 22（28） | 司美的减重效果 20、利拉的减重效果 21、两者差异 16（27） |
| 比较（BSH vs BPA） | 17 / 13 / 9（26） | 16 / 13 / 8（29），两者相当 |
| 多剂量（tirzepatide） | 体重变化 22、各剂量 22、72 weeks 25、SURMOUNT-1 22（28） | 5 mg 15、10 mg 16、15 mg 19（21），但标签长 53 字符 |
| 双主题 | semaglutide 12、BNCT 14（26） | 12 / 16（28），两者相当 |
| 单一需求（BPA 剂量、MACE、硼浓度、SCALE 减重） | 需求项 20–30，另含实体项 24–30 | 只有一项，覆盖 24/24、27/27、30/30、30/30 |
| 多适应症综述 | 列适应症：肥胖 12、T2D 18、心血管 22、不良事件 15（27） | 4 个长复合标签（15–35 字，如「司美格鲁肽在肥胖/超重中的剂量、终点、效应量与不良事件」），一次采样输出了英文 |

### 5.2 发现

1. **复述实体的根因是定义缺失，不是模型能力。** 告诉模型「方面 = 段落要陈述的信息」并给出已核对的概念后，同一个 deepseek_flash 在 72 次采样里一次也没复述；乱码题也学会了返回空。这与 Alaofi 的机制一致：标签里带问题原词，判断就跟着原词走。
2. **单一需求的问题只有一项，在列表前段几乎条条都贴。** 前 30 条覆盖 24/24–30/30（现行 prompt 的「常用输注剂量」在前 30 条是 27/30，此前前 100 条的 40/83 来自列表后半段）。逐条贴同一个标签不提供信息，靠 prompt 解决不了（硬拆就是替用户发明要求），应由显示规则处理（§6.1）。
3. **标签长度只能部分靠 prompt 控制。** 加上「共有条件不写进标签」后，利拉鲁肽题从 24 字缩到「减重效果」，tirzepatide 题仍有 53 字符。
4. **多适应症综述是二维问题（7 个适应症 × 4 类信息），4 项上限装不下。** 「涉及哪个适应症」本是概念组里的 OR 备选，交给第 1 层的代码匹配更合适；第 2 层只管「讲了什么信息」（§6.2）。
5. **判「无关」变多（第一轮 tirzepatide 6→10、SCALE 0→7；第二轮 2→9、1→6）。** 抽查第一轮多出来的 11 条：参考文献列表、基线特征表、只顺带提到「SCALE」的段落，约 6 条判对；SCALE 的腰围数据、睡眠呼吸暂停、体脂组成 3 条算相关背景，会被弱化；2 条看片段无法判断。

## 6. 建议（均待用户决定）

### 6.1 方面

1. **定义改为信息需求**：段落要陈述什么，问题的某一部分才算被回答。对应 Cochrane 的提取项、TREC 的 nugget、ScholarQA 的维度。实体、人群、情境属于概念层，不做方面。prompt 用 §5 第二轮的写法，示例不取自测试题。
2. **生成位置：排在规划器之后单独调用，输入为问题 + 检索概念**，不并进规划 prompt。现在方面与规划并行；改成接在规划之后，约 2.7 s 后开始、约 0.7 s 完成，而标注要等证据出来才开始（10-31 本地只列证据的真实运行中，证据约在 9–13 s 出现），不增加可感知延迟，也不碰已验收的规划 prompt。这与 10-31 报告「由规划器顺带输出」的设想不同，理由见 §2。
3. **代码兜底（#12）**：剔除概念词（含原语言词）后只剩标点或空白的方面作废（实验脚本 `restatesConcept`，移到 `Lib/`）。
4. **显示规则：贴在 ≥90% 相关证据上的方面，不逐条显示**，只在列表顶部的方面行里出现一次；卡片上反过来标出例外，即相关但未涉及该方面的证据（与第 1 层「未提及：X」对称）。单一需求的题因此不再条条贴同一个标签，「BPA 常用输注剂量」这类题的区分仍然保留：给出剂量的证据显示摘句，只提到 BPA 的证据被标成例外。阈值由代码按实际分布判定，不靠模型。
5. 维持不显示分级（方法学证据一致支持）；摘句仍是区分「这条说了什么」的主要信息。

### 6.2 检索概念

1. **剂量、时间点、试验臂等限定词不进概念组**，留在改写和排序词里（Cochrane：剂量默认用于亚组）。规划 prompt 加一个反例，`scripts/evaluate-query-planning.ts` 加一项二值检查，按惯例每题采样 3 次比较通过率。
2. **用户列举的备选不截到 4 个**：prompt 的「up to 4 alternatives」、`Types/Query.ts:102`、`QueryPlanner.ts:137/174`、`LexicalConcepts.ts` 的 `MAX_ALTERNATIVES` 一起改（改完 grep），上限按 FTS 实测耗时定。依据：教训「用户内容不 `.slice()`」；综述题因此丢了 3 个适应症。
3. **可选**：第 1 层在卡片上标出命中的是组内哪一个备选（如「心衰」），让「涉及哪个适应症」由代码回答。前提是区分同义词组（BSH / borocaptate sodium，不该显示）与用户列举的备选（肥胖 / 心衰，该显示），这需要规划器在 schema 里标注组的性质，改动面较大，先做 2。
4. **「X 与 Y 各自」类双主题暂不处理**：向量路线仍能召回第二个主题（前 30 条中 14–16 条是 BNCT 的），真实使用中这类问题多半会分两次问（伪需求三问）。若要做，应由规划器输出结构化的 `topics[]`，每个主题一套概念组、主题之间 OR，属于完整迁移，不用正则识别「各自 / 分别」。
5. 结局漏进概念组（4/11）维持 10-21 的处理：末组放宽兜底，固定候选集显示召回受损再改代码。

### 6.3 检索词

维持现状。10-21 调研已说明改写条数不是瓶颈；Asta 的稠密检索 prompt 同样要求「NOT looking for simple synonym paraphrases」，与现行规则一致。

### 6.4 不建议做

| 方案 | 不做的原因 |
| --- | --- |
| 显示「直接 / 部分」分级 | 部分支持是最不稳定的标签（§4.1） |
| 每条证据按方面写出模型生成的取值（ScholarQA 对比表、Scholar Labs 的标签句） | 与「只显示原文摘句、不让模型改写」冲突；Scholar Labs 实测出现丢数字 |
| 依据检索结果归纳方面（ScholarQA 维度、Undermind 分类） | 要多一次调用，且排在证据之后；有循环风险；综述题的「按适应症」由 6.2-3 的代码匹配更可靠 |
| 方面并进规划 prompt | 见 6.1-2 |
| 给方面加描述（Asta 的 name + description） | 可能让标注更一致，但未测；先做 6.1，若标注仍不稳定再单独实验 |

## 7. 待讨论的决定

1. 方面定义、生成位置与代码兜底（6.1-1 至 6.1-3）：建议采纳。改动在 `EvidenceRationale.ts`，并新增一个 `Lib/` 纯函数。
2. 近乎全覆盖的方面只在顶部显示一次、卡片标例外（6.1-4）：建议采纳，前端改动。
3. 检索概念的限定词与列举上限（6.2-1、6.2-2）：建议采纳，需跑规划评估脚本。
4. 第 1 层显示命中备选（6.2-3）、双主题结构（6.2-4）：建议暂缓。

**用户决定（11-01）：** 「第 1、2 条采纳，第 4 条同意暂缓，开始」，即 1–3 实施、4 暂缓。

## 8. 证据台账

| 主张 | 来源与类型 | 访问 | 实际支持 | 反证 | 适用性 | 质量 | 重查条件 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 实体型方面没有区分度 | 正式库 8 次运行、本文实验；直接测量 | 11-01 | 实体项覆盖 83/83、96/99、59/64、65/72 | 无 | 本产品，样本偏 BNCT / GLP-1 | High | 换领域或模型后复查 |
| 定义信息需求后不再复述实体 | §5 实验，72 次采样；直接测量 | 11-01 | 0/72（现行 39/72） | 标签变长；综述题变差 | deepseek_flash，12 题 | Medium（单模型、样本小） | 换总结角色模型 |
| 方面应是信息需求而非实体 | Cochrane ch.3/ch.5、PRISMA、TREC nugget；一手文献 | 11-01 | 纳入标准、提取项与检索概念分列；nugget 是可二值判定的需求 | 无 | 系统综述与评测，迁移到逐条标签属推论 | High | — |
| 判断用的拆解与检索用的拆解分开 | Asta、ScholarQA 源码；Elicit、Consensus 文档 | 11-01 | 条件只用于判断、重排，不进检索词 | 无 | 同类产品 | High | — |
| 单维度问题只给一个方面 | ScholarQA prompt、open_deep_research prompt | 11-01 | 「simpler queries only need one dimension」 | Scholar Labs 把单事实答案拆成多个标签 | 只适用于问题层面 | Medium | — |
| 分级标签不稳定 | Great Nugget Recall、Judging the Judges、DORIS-MAE | 11-01 | 部分支持分歧最大，二值 κ 高于分级 | 无 | 评测场景 | High | — |
| 多主题问题是普遍弱点 | Asta 源码、Scholar Labs 实测 | 11-01 | Asta 刻意不拆，Scholar Labs 丢失 BNCT | 本产品向量路线仍召回第二主题 | 影响有限 | Medium | 自用中出现此类问题时 |
| 自动生成的条件是筛选的薄弱环节 | Elicit 评估博文；厂商自评 | 11-01 | 一半误排除来自条件生成 | — | 支持代码兜底与可见性 | Medium | — |

## 9. 来源

- **方法学**：Cochrane Handbook ch.3、ch.5；PRISMA 2020；AutoNuggetizer（arXiv 2411.09607）；The Great Nugget Recall（2504.15068）；Arabzadeh & Clarke（2504.12558）；EXAM（2402.00309）；Dietz et al.（2601.13227）；Judging the Judges（2502.13908）；DORIS-MAE（2310.04678）；Alaofi et al.（2501.17969）；Thomas et al.（2309.10621）；Ni et al.（2310.00703）；Lee & Kim（2403.16345）；Ammann et al.（2507.00355）。
- **开源**：allenai/asta-paper-finder `6eb5138`；allenai/ai2-scholarqa-lib `19e6827`；langchain-ai/open_deep_research `1b7d2e8`；Future-House/paper-qa `c692d0d`；bytedance/pasa `2aaa6a9`；stanford-oval/storm `fb951af`；assafelovic/gpt-researcher `3582a68`。
- **商业**：Elicit 帮助文档与公开样例报告；Google Scholar Labs（实测 3 题 + 官方博文 + Aaron Tay 评测）；Undermind 公开样例报告与 JCHLA 评测；Consensus 帮助文档。
- **本项目**：`scripts/experiment-question-aspects.ts`；`docs/reports/2026-10-31-evidence-rationale-experiment.md`；`docs/plans/2026-10-31-list-only-quick-search.md`。

## 10. 实施与验证（11-01）

提交（按主题）：`feat(list-only): question aspects name the information asked for…`（方面定义与生成位置）、`feat(list-only): an aspect nearly every passage gives…`（显示规则）、`fix(planner): doses and time points stay out of concept groups…`（检索概念）、`fix(list-only): "unrelated" means about something else…`（标注边界与方面 prompt 修订）。

**按建议实施的：** 方面改为信息需求，在规划之后单独调用并带上概念组；`Lib/LexicalConcepts.onlyConceptTerms` 去掉只复述概念的标签（折叠方式与前端第 1 层一致：NFKC、大小写、各种连字符、软连字符与零宽字符）；≥90% 覆盖的方面只在顶部显示一次、卡片标「未给出：X」（`frontend/src/Pages/Search/Aspects.ts`）；剂量、时间点、试验臂不进概念组；`Types/Query.ts` 的 `MAX_CONCEPT_ALTERNATIVES = 8` 统一 prompt、schema、规划器与 `LexicalConcepts` 的上限（每组 8 个词加翻译后本地 FTS 中位 8.0 ms，4 个时 6.7 ms）。

**规划评估**（`scripts/evaluate-query-planning.ts`，16 题 × 3 次，新增剂量限定与列举适应症两道开发题；prompt 示例取自评估题之外的领域）：85.9% → 95.5%（156 项检查），两道新题 3/3，除列举那题外没有组超过 4 个词，中位耗时仍为 2.8 s。结果在 `docs/reports/assets/2026-10-21-query-planning/aspects-{baseline,after}.json`。

**实施中的三处修正**（真实运行暴露，§5 的冻结实验没有覆盖到）：

1. **「部分 / 无关」的界线。** 方面变成信息需求后，标注 prompt 里一句「partial when it gives related context」不够用，未回答方面的段落大量落到「无关」（BPA 剂量题 48/100，包括一篇大鼠 BPA 剂量与输注时间研究），而界面把「无关」弱化成「可能无关」。改为：「部分」= 不回答任何方面但给出相关信息（同一指标在别的人群 / 模型 / 情境，背后的条件与原因）；「无关」= 讲别的或只是顺带提到。同一批冻结证据上四题的无关数 48 / 38 / 37 / 31 → 24 / 19 / 23 / 19。
2. **无关条目的回复形状。** 改长的 prompt 让模型偶尔在无关条目写出 `"quote":"",""`，jsonrepair 修不了（约 1/14 批次，靠重试恢复，单题耗时翻倍）。无关条目改为只回 `n` 与 `relevance`，用同一 prompt 直接重放 60 批为 0 次解析失败（教训 #73 的重放方法）。
3. **标签语言与边缘情况。** 英文为主的检索词会把中文题的标签带成英文（30 次中文题采样中 4 次），只在 system prompt 强调不够；改由代码用 `Lib/LanguageDetect` 按问题文字判断，在用户消息末尾写「Label language: Chinese」。「对象开头」的规则被乱码题过度套用（「ytterbium: quantity」），在规则首条加「问不出东西就返回空」后 6/6 为空。另加「主题 / 范围不做标签」与「同组备选不逐项拆」。

**最终采样**（12 题 × 3 次）：没有复述概念，标签语言全部正确，乱码题为空。**已知局限**：宽泛的多适应症综述题约 1/7 次仍按适应症拆方面（prompt 迭代两版后按教训 #70 停止）；按对象逐项的英文标签偏长；单方面题在完整列表上的覆盖率为 57–85%，90% 显示规则在这几次真实运行中都没触发，是兜底而非常态。三项局限的严重程度、可接受的理由、修法与观察指标（与用户讨论后）见 `docs/plans/2026-10-31-list-only-quick-search.md` §3「已知不足与评估」。

**端到端**（worktree 守护进程 + 克隆数据，CLI 与 Chrome 浏览器）：数字见 `docs/plans/2026-10-31-list-only-quick-search.md` §3「11-01 方面改版后的真实运行」。
