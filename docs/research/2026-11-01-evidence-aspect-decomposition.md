# 证据「为什么相关」的问题拆解：检索词、检索概念与方面

> 日期：2026-11-01。类型：方向性调研（research-driven-design）。状态：**中间稿**，因用量上限中断。现状数据与方法学调研已完成；商业产品浏览器实测（Elicit / Undermind / Google Scholar Labs / Consensus）与开源代码调研（Asta PaperFinder 条件 prompt、Ai2 ScholarQA 聚类、PaSa、STORM、PaperQA2）未交回结果，冻结证据上的新旧 prompt 对比实验未跑。以下建议均未经用户确认。
> 起因：用户 11-01 看实验报告 `docs/reports/2026-10-31-evidence-rationale-experiment.md` 发现 1 后指出问题拆解仍有问题，要求参考其他项目，对检索词、概念和判相关的方面提出改进。

## 1. 现状：实测数据

### 1.1 方面标签的区分度（正式库 8 次只列证据运行，`contexts.rationale`）

| 问题 | 方面（被标注的相关证据数 / 相关证据总数） |
| --- | --- |
| BNCT 中 BPA 的常用输注剂量 | 常用输注剂量 40/83；**BPA 83/83** |
| BSH 与 BPA 的肿瘤/血液浓度比，哪种更适合胶质瘤 | BSH 比 33/77；BPA 比 37/77；更适合胶质瘤 29/77 |
| What boron concentrations in tumor are required… | **boron concentration 95/99；tumor 96/99**；effective BNCT 79/99 |
| 司美格鲁肽 MACE 风险降低多少 | MACE 风险降低幅度 57/64；**司美格鲁肽 59/64** |
| 司美格鲁肽与利拉鲁肽减重差多少 | 减重效果 67/72；**司美格鲁肽 65/72；利拉鲁肽 56/72**；效果差异 30/72 |
| tirzepatide 5/10/15 mg 体重变化 | 体重变化 23/31；各剂量 20–27/31 |
| 司美格鲁肽多适应症综述 | 适应症证据 67/90；剂量 45/90；终点与效应量 59/90；不良事件 40/90 |
| 乱码问题 zqxv blorptange… | 方面就是乱码词本身（zqxv、blorptange、frimbulator） |

结论：**实体型方面几乎贴满全部相关证据，没有信息量**（检索本来就要求这些实体，第 1 层概念高亮已显示）；**信息需求型方面才能把证据分开**（剂量、浓度比、适用性、效应量、不良事件）。单个信息需求型方面也有区分度（「常用输注剂量」40/83）。可把「方面覆盖率」作为后续改 prompt 的验收指标。

### 1.2 规划器对同 11 题的输出（11-01 重跑，deepseek_flash，脚本在本任务临时目录）

- `questionAnalysis.required` 已接近方面，但混有实体 / 情境条件：如 `["BNCT 情境", "BPA 的输注剂量"]`、`["BSH 的肿瘤/血液浓度比", "BPA 的肿瘤/血液浓度比", "BSH 与 BPA 在胶质瘤适用性上的比较"]`、`["tirzepatide at doses…", "mean percent body weight change", "72 weeks", "SURMOUNT-1 trial"]`。
- 检索概念的问题：
  1. **剂量成组**：`[["tirzepatide"], ["SURMOUNT-1"], ["5 mg", "10 mg", "15 mg"]]`，剂量作为 AND 组几乎不能区分文献，子串高亮还会命中「15 mg」「25 mg」。
  2. **「各自」类双主题被 AND**：`semaglutide 与 BNCT 各自…` → `[["semaglutide"], ["BNCT", …]]`，严格层要求两者同现，放宽时先丢掉 BNCT，词法路线基本召回不到 BNCT 文献（10-31 实验中该题「全部概念命中」为 0/20）。
  3. **列举被截断**：综述题列了 7 个适应症，概念组只保留 4 个（prompt 写「每组最多 4 个」，`Types/Query.ts:102` 与 `QueryPlanner.ts:137` 也各截一次），MASH、心衰、睡眠呼吸暂停没进概念组。
  4. **结局仍会进组**：4/11（weight loss ×2、liver fibrosis、boron concentration），与 10-21 记录的 3/12 一致。
- 方面由 `EvidenceRationale.ts` 的 `ASPECTS_SYSTEM` 单独生成：只给问题，没有给它规划器的概念；定义只有一句「each naming one thing the question asks about」，也没有代码检查方面是否只是复述实体。

## 2. 方法学调研（已完成）

| 发现 | 来源（均已打开） | 来源质量 |
| --- | --- | --- |
| 系统综述把三样东西分开：检索概念（ch.4）、纳入标准（review PICO，结局通常不作纳入标准，ch.3 §3.1/§3.2.4.1）、数据提取项（ch.5 表 5.3.a；PRISMA 2020 第 5 项与第 10a/10b 项分列） | [Cochrane ch.3](https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-03)、[ch.5](https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-05)、[PRISMA 2020](https://pmc.ncbi.nlm.nih.gov/articles/PMC8005924/) | High |
| 剂量、时间点默认用于亚组划分，事先规定时也可作纳入标准；不是检索概念 | Cochrane ch.3 表 3.2.b、MECIR C7 | Medium |
| 信息需求（nugget）：原子化、可二值判定；分 vital / okay；TREC 2024 RAG 的 nugget 由已判相关文档生成 | [AutoNuggetizer](https://arxiv.org/html/2411.09607v1) | Medium |
| 只凭问题生成的需求与依据检索结果生成的各有取舍：前者无语料偏差但受模型知识限制，后者覆盖更全但有循环风险 | [Arabzadeh & Clarke 2025](https://arxiv.org/html/2504.12558v1)、[EXAM](https://arxiv.org/html/2402.00309v1)、[Dietz 2026](https://arxiv.org/html/2601.13227v1) | High |
| 「部分支持」是最不稳定的标签：LLM 判部分 17.6%、人 3.5%；四级 κ 0.26–0.29，合并为相关 / 不相关后 0.42；人与人在三级逐方面判断上也只有 64% 一致 | [Great Nugget Recall](https://arxiv.org/html/2504.15068v1)、[Judging the Judges](https://arxiv.org/html/2502.13908v1)、[DORIS-MAE](https://ar5iv.labs.arxiv.org/html/2310.04678) | High |
| LLM 判相关易受「段落含问题原词」影响（误判为相关的段落中问题词占比 0.81，真阴性 0.71）；「不相关」判断比「相关」可靠 | [Alaofi et al. 2025](https://arxiv.org/html/2501.17969v1) | Medium |
| 先逐方面评再给总评可提高一致性（κ 0.38→0.60），作者归因于分步而非方面本身 | [Thomas et al.](https://arxiv.org/html/2309.10621) | Medium |
| 查询方面（facet）平均 2–3 个、最多 5 个；只凭问题零样本生成易泛化成相关概念，重复问题原词是已知失败，需编辑步骤去掉 | [Ni et al. 2023](https://ar5iv.labs.arxiv.org/html/2310.00703)、[Lee & Kim 2024](https://arxiv.org/html/2403.16345v1) | High |
| 分解子问题检索要保留原问题并配重排才划算；问题本身已具体时分解适得其反 | [Ammann et al. 2025](https://arxiv.org/html/2507.00355v1) | Medium |

## 3. 初步建议（待补完商业产品与开源实现调研、待实验验证、待用户决定）

1. **检索词（rewrites / keyphrases / keywords）**：维持现状；10-21 调研已说明改写条数不是瓶颈。「各自」类多主题问题需要每个主题有自己的路线（见下条）。
2. **检索概念**：
   - 剂量、时间点、试验臂等限定词不进概念组，留在改写与排序词里（Cochrane：剂量默认作亚组）；prompt 加 tirzepatide 类反例。
   - 「X 与 Y 各自」类独立主题不能组间 AND：需要概念组之上再分「主题」（每个主题一套概念、各自严格检索后合并），属于 schema 与本地 / 在线检索的完整迁移，先量召回损失再定。
   - 用户列举的备选不截到 4 个（教训：不 `.slice()` 用户内容），上限按 FTS 实测定。
3. **方面**：
   - 定义改为**信息需求**：段落要陈述什么，问题的某一部分才算被回答（量、结局、性质、比较、判断），对应 Cochrane 的数据提取项 / TREC nugget；实体、人群、情境属于概念层，不做方面。
   - 生成时把规划器的概念一并给模型，说明这些已单独核对；比较题按对象拆（「BSH 的比」「BPA 的比」）再加比较项；独立多部分各给一项；无法识别请求时返回空。
   - 代码兜底（第一原则 #12）：方面去掉概念词后为空的作废。
   - 生成位置：在规划器之后单独调用（输入问题 + 概念），而不是并进规划器 prompt。方面只在证据出来后才用，规划约 2.7 s 就完成，链式调用不增加可感知延迟，也不扰动已验收的规划 prompt（与原报告「由规划器顺带输出」的设想不同，待讨论）。
   - 维持只显示「涉及 / 未涉及」+ 弱化「可能无关」，不显示分级（方法学证据一致支持）。

## 4. 剩余工作

1. 商业产品实测：Elicit（筛选条件、提取列）、Undermind、Google Scholar Labs、Consensus 怎样展示拆解与逐篇相关性，用同 3 道题。
2. 开源实现：Asta PaperFinder 条件生成 prompt 与 `relevance.py` 的逐条件输出、Ai2 ScholarQA 依据摘句聚类出维度、PaSa selector、STORM 视角、PaperQA2 RCS。
3. 对比实验（冻结证据，前 30 条，方面各采样 3 次）：现行 prompt vs 信息需求 prompt，指标为方面覆盖率、复述实体率、全标签卡片比例、乱码题是否返回空。
4. 各项的反向检查与证据台账补齐后，进入与用户的讨论。
