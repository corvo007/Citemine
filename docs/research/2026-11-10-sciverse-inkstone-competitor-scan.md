# Sciverse / 点石 / Paper Schema / 书生·端砚 竞品快扫

> 日期：2026-11-10
> 目的：用户发现上海人工智能实验室（OpenDataLab，MinerU 团队）一组新产品，判断是不是竞品、有没有值得接或借鉴的
> 方法：内置浏览器读官方页面与接口文档；同一道 BNCT 题（「BPA 的肿瘤摄取是否依赖 LAT1，BNCT 报告的肿瘤/血硼比是多少」）在 Sciverse 首页检索、端砚论文检索（快速 / 深度）、端砚对话（快速 / 深度）和 CiteMine 本地库各跑一次。只跑一题，结论是定性的
> 状态：快扫完成；是否把 Sciverse 作为在线召回源评估，待用户决定（§5）

## 1. 是什么

四个产品同属上海人工智能实验室，共用一套账号与 API Key（Sciverse 页脚联系人 OpenDataLab@pjlab.org.cn）。分两层：**Sciverse 是给 Agent 用的数据层**（接口 + MCP，不生成回答）；**书生·端砚是面向研究者的工作台**（对话、论文工具、工具市场），文献部分大概率用的是 Sciverse 的数据（Paper Schema 页把端砚列为接入方）。

| 产品 | 形态 | 规模与覆盖 | 接入 |
| --- | --- | --- | --- |
| **Sciverse / SciBase**（sciverse.space） | 「科研 Agent 的可信科学证据数据层」。接口：`agentic-search`（自然语言 → 正文片段 + doc_id + 页码 / 偏移，不生成回答）、`meta-search`（元数据筛选）、`content`（按 doc_id 分段读全文 Markdown）、`resource`（图表文件）、`meta-paper-relations`（引用 / 被引 / 相关） | 5.46 亿条记录（论文 3.74 亿、图书 8,233 万、专利 9,000 万）；**3,071 万篇 MinerU 解析的开放获取全文**；中文记录 4,893 万；arXiv / bioRxiv / PubMed 等 100+ 源 T+1 更新 | REST、MCP（`sciverse-mcp-server`，6 个工具）、Python / TS SDK、Claude Code 插件；免费试用额度，额度按账号动态配置，默认每接口 30 次/分 |
| **Paper Schema**（Sciverse 生态，Beta） | 把论文拆成 Paper / Entity（Problem、Component、Finding、Measure、Resource）/ Relation / Evidence / Provenance 五类对象，「渐进式披露」：先卡片、再结构、再证据、最后少量原文 | **只覆盖 100 万+ 篇 AI 会议论文** | 9 个 Agent 意图工具、18 个 API 操作 |
| **点石 DianShi**（dianshi.opendatalab.org.cn） | 化学物质 / 反应 / 文献检索，子结构与相似度检索，Morgan 指纹 RAG 逆合成与多步路线规划；每条数据锚定原文段落 | 600 万+ 物质、1,000 万+ 反应，来自 1976–2025 年 USPTO / EPO 100 万+ 篇有机合成专利 | MCP（14 个工具）；**申请制**（飞书表单，1–2 个工作日开通） |
| **书生·端砚 Intern InkStone**（discovery.intern-ai.org.cn） | 通用 AI4S 工作台：对话（快速 / 深度 / Auto，可选模型）、论文工具（论文检索快速 / 深度、精读、引文核验）、课题空间、科研应用（VenusPod、EarthLink、Migo-Chem 等）、科学工具广场（58 个 SCP 工具 + 1,372 个 Skills，多为社区贡献）、科学数据、科学计算、macOS 客户端 | 论文检索显示「共找到 1.5 亿篇」，卡片带 OpenAlex 式概念标签与「开放获取 / 仅摘要」 | 需登录（微信 / 手机 / GitHub / CARSI） |
| **Sci-Base 数据集**（HF `opendatalab/Sci-Base`） | 公开子集：360 万篇开放获取论文 + 2.27 万本教材，MinerU `content_list`（bbox、页码、表格、公式） | CC-BY-4.0 | Parquet 直接下载 |

数据使用条款（Sciverse「数据使用」页）：元数据可自由使用与商用；全文与片段按每条记录的 `access_license` 判定；**送进模型当上下文属瞬时使用，任何能取到的记录都允许；写进向量库 / 缓存 / 数据库接近再分发，需要许可支持，建索引时按许可过滤**。

端砚工具广场里已有 ClinicalTrials.gov 检索、FDA 说明书（禁忌症 / 妊娠 / 老年用药）、精准肿瘤用药等技能，部分标注来自 Claude Science 或 synthetic-sciences/openscience，调用量多为个位数到几百次。

## 2. 同题试用（n = 1，BNCT 题）

| 产品 / 模式 | 返回 | 观察 |
| --- | --- | --- |
| Sciverse 首页检索（未登录，即 `agentic-search` 演示） | 27 个正文片段 | 直接回答 LAT1 依赖的原始研究只有 Wongthai 2015 一项工作（论文正文 + 同一工作的会议摘要各一段；Watanabe 2023 也在，但给的是摘要开头的背景句）；给出肿瘤/血比数字的只有 2 段（Anticancer Res 2019 综述、Cells 2020 PET 入选阈值 3:1）。**大半是引言背景句**（「BNCT is a binary therapy…BPA is taken up via LAT1」）。**同一段话出现在 Neuro-Oncology Advances 2022 增刊的 5 个摘要 DOI 下，其中 4 个题目与内容无关**（iPSC 基因治疗、podoplanin 光免疫、Cu-ATSM PET、TK 自杀基因）；另一条标题是 COBRA 研究、正文却是 TAE Life Sciences 的 LAT1 化合物摘要——增刊 PDF 切分后归属错了。片段里混有 Elsevier 页眉。看不出有重排或每篇限额 |
| 端砚论文检索 · 快速 | 论文卡片（题名 + 摘要） | 前 3 篇切题（Watanabe 2023、Järvinen 2023 综述、**Fukuda 2020 综述：黑色素瘤 T/B 3.40 ± 0.83、胶质母细胞瘤 1.4–4.7**），之后混入无关论文（胶原摄取、液体活检、FDG PET 的肿瘤/肝比、血脑屏障综述）——像是关键词匹配 |
| 端砚论文检索 · 深度 | 20 篇论文卡片，「深度思考 · 4 条路线」（查询改写） | 全部切题，但**同一篇 PEG-BPA 论文出现 4 次**（多版本未去重）；仍是论文级，没有段落 |
| 端砚对话 · 快速（约 20 s） | 一段回答 + 4 个 DOI | 结论方向对（LAT1 为主，另有 LAT2 / ATB⁰,⁺，引 Wongthai 2015）。**核心数字「T/B 一般 3:1–5:1、T/N 2:1–4:1」没有引用**，自己引的 Zhang 2025 小鼠数据（T/B 约 2.2–2.4）与之不符，自家论文检索找到的 Fukuda 2020 没用上。引用只到 DOI，不到段落 |
| 端砚对话 · 深度（几分钟内完成） | 分节回答 + T/B 对照表 + 32 个来源 | 明显好于快速模式，见 §2.1 |
| CiteMine 本地库 `search_library`（前 15 段） | 15 段，每篇最多两段 | 至少 7 段带具体比值（Wittig 2009 EORTC 11001：T/B 4.0 ± 1.7，并列胶质母细胞瘤 1.8–3.4、黑色素瘤 1.5–4.5；Zhang 2025 小鼠组织浓度；BTS 最高 26:1；BBCIP T/B 28 / 493 等）；LAT1 依赖的原始证据 4 段（Watanabe 2023 CRISPR 敲除 / 过表达、Wongthai 2015、Detta 2009、Tamari 2026）。无重复 |

**这次对比不对等**：CiteMine 本地库是用户按 BNCT 课题攒的（含付费全文），且有重排；Sciverse 面对 3,000 万篇全学科开放获取。所以它说明的是「Sciverse 作为通用开放获取片段源，返回的多是背景句，且有归属错误」，不说明 CiteMine 在线检索在任意题上都更好。这与 04-15 对 S2 snippet search 的 BNCT 实测（10 条中 5 条只命中标题）同向。

补查（同日）：
- **Sciverse 漏在排序，不在覆盖**：Wittig 2009（EORTC 11001）在它库里有全文，按题名搜排第一（但返回的是题名作者块），原题 27 条里却没有它。按题名搜时，一本书的参考文献列表也被当作证据返回
- **CiteMine 也漏了**：Fukuda 2020 综述在本地库里，它的 Table 2 列出 9 组病人的 T/B（正是后半问的最佳证据），但原题 `search/library` 的前 30 段里没有它。限定这篇论文时重排分 0.706，够排到第 27 名左右，说明是召回阶段没捞上来，不是重排压下去的。端砚的论文检索把这篇排在第 3。追查结果：`search_library` 路径确实是召回没进池；快搜路径召回到了，是重排对两部分问题整体打分把它压到第 43，见 `docs/reports/2026-11-10-compound-question-rerank.md`
- **CiteMine 找到了反证**：前 30 段里有 2011 年的「BPA uptake does not correlate with LAT1 and Ki67 expressions in tumor samples」（第 25、27 段）。端砚两种对话都写「strongly dependent」，没提反证

### 2.1 端砚对话 · 深度

形状接近 CiteMine 快搜的回答：先答 LAT1 依赖（引 Wongthai 2015、Watanabe 2023、2025 年两篇 LAT1 综述），再给 T/B 对照表（¹⁸F-BPA PET 剂量规划研究中位 3.75、范围 2.54–4.59；皮肤黑色素瘤 2.1–3.8；先导临床研究 2.7–2.9；Barth 2024 综述里的 BSH 数值），总结「BPA 的 T/B 通常约 2.0–4.5」。来源 32 个，混合 DOI 与网页。看到的问题：

- **引用只到论文 / 网页，不到段落**；表里的数字无法在页面内核对原文
- 黑色素瘤 2.1–3.8 引的是一家 BNCT 公司官网文章（neuboron.com），不是原始研究
- Watanabe 2023 是体外摄取 + TCGA 表达分析，回答写成「更高 LAT1 → 更多摄取 → 更好疗效，已证实」，后一环超出原文
- 经典人体数据缺席：Wittig 2009（EORTC 11001，T/B 4.0 ± 1.7）未出现；自家论文检索排第 3 的 Fukuda 2020 综述（胶质母细胞瘤 1.4–4.7）没用上，于是总结的下限 2.0 偏高

## 3. 能力矩阵（第一原则 #18）

| 场景 | CiteMine 现有 | Sciverse / 端砚 | 谁独占 |
| --- | --- | --- | --- |
| 下载前就按正文段落召回开放获取论文 | 无（先下载、解析再检索）；S2 snippet search 可做但要 key，只有约 1,600 万篇有正文，小众领域退化（04-15） | `agentic-search`：3,071 万篇正文，要 key（有免费试用） | 与 S2 snippet 同格，Sciverse 覆盖更大、中文更多；两者都未接入 |
| 付费全文的段落级证据 | 浏览器 Connector 用用户自己的机构权限 | 全文只有开放获取 | CiteMine |
| 用户自己的 PDF / 文献库 | 本地库 + docext | 无（端砚有「课题空间」，未登录前看不到细节） | CiteMine |
| 试验登记 + 监管库交叉核对 | CT.gov、FDA 说明书 / FAERS / Drugs@FDA、EMA、PMDA 等，进同一份报告 | 端砚工具广场有 CT.gov、FDA 说明书技能，由 Agent 自行调用 | 都有，CiteMine 是成体系的交叉核对，端砚是零散技能 |
| 段落级可溯源回答 | 回答引用到段落 | 端砚快速与深度对话的引用都只到 DOI / 网页；快速模式关键数字未引 | CiteMine |
| 化学反应 / 逆合成 | 无（PubChem / ChEMBL 只到物质与活性） | 点石 | 点石；但不在 CiteMine 定位内（§4） |
| 结构化单篇对象（问题 / 方法 / 结论） | 不做（「不做单篇阅读」） | Paper Schema，仅 AI 会议论文 | 不相关 |
| Agent 接入（MCP） | 有，背后是本地库 + 领域库 | 有，背后是 3,000 万篇开放获取 + 元数据 | 都有，差别在背后的数据 |

## 4. 结论

**是竞品，但不改变 10-20 复查的护城河判断**。10-20 §4.3 已经认定「开放获取上的段落级全文检索不独占」，Sciverse 是同一结论的又一个、规模更大的例证（国内团队、MinerU 解析、T+1 更新、中文覆盖好）。四条可防御的组合都没被它占掉：付费全文（用户自己的权限）、本地 PDF 的表格结构解析、监管层、开源本地 + BYOK。

需要更新的口径：
1. **「MCP 接入」本身不再是差异**。Sciverse 一行 `npx` 就给 Agent 3,000 万篇开放获取片段，零部署。CiteMine MCP 对外要讲背后的东西：用户自己的库与付费全文、领域数据库、证据过滤与重排。
2. **「论文 + 试验 + 监管」作为工具已不稀缺**（端砚、Claude Science 都有 CT.gov / FDA 技能）。CiteMine 的差异在于把它们放进同一份报告交叉核对，并且每个事实能回到原文段落——端砚快速对话的数字没引用，正好是反例。

逐项判断（第 0 关）：
- **点石**：不接。逆合成与专利反应是化学信息检索（Reaxys / SciFinder 一类），不是「论文 + 临床 + 监管」的证据问题；用户真要用，在 Claude Code 里和 CiteMine MCP 并排装点石的 MCP 即可，CiteMine 包一层没有独占价值（#18）。
- **Paper Schema**：不借鉴。**理由在原理上，不在覆盖面**：即使它覆盖到药学，也不该借鉴（用户 11-10 提出，讨论后定）。
  1. 损失来自改写：另一个模型按固定本体重写论文，丢了什么下游看不见，抽错的内容看起来和事实一样。`Finding` / `supports` 正是教训 #81 说的「用中性字段名包装别的模型的判断」
  2. 渐进式披露把有损的卡片当闸门：卡片没写的，agent 不会去打开。这和「以摘要为检索单位，召回阶段就丢了，读全文也补不回来」（10-20 复查 §1.1，Lin 2009）同构
  3. 本体照 ML 论文设计，药学证据的价值在条件（剂量、浓度、时间点、物种、细胞系）。例：Wongthai 2015 的「100 μM 时 LAT1 是主要决定因素，1000 μM 时 ATB⁰,⁺ 占 20–25%」，压成 `BPA –transported_by→ LAT1` 就丢了临床剂量下另一个转运体也重要的那半句
  4. 它要解决的「上下文贵」这个约束在变弱（窗口变大、前缀缓存降价）

  对应的原则是**给模型的是原文：可以少给，不能改写；别的模型的判断要标出处、不当闸门**，而不是「必须读全文」。快搜本身就是挑段落（重排前 30 段、每篇最多两段），DR 一次几十上百篇也不可能全读。挑选的损失可以补回（`read_paper`、追问），送进模型的每个字都能核对；改写的损失看不见。结构化提取只在「按问题设计、读完全文后做、每格带原句」时成立：系统综述的提取表、Elicit 的按列提取、我们的证据判读都属于这类（11-09 起回答不看判读，就是不让它变成闸门）。Paper Schema 用在同质的 ML 论文上当索引（「哪些论文在 X 数据集上报告了 Y」）可能合理，当阅读的替代品不行。

  可取的只有它的「能力边界」写法：返回 `returned / total / truncated`、定位不精确时明说是近似而不冒充原文——与我们的溯源原则一致，已经在做。
- **端砚**：通用 AI4S 平台，文献只是其中一块，体量与生态（1,372 个 Skills）不是 CiteMine 该对标的维度。**深度对话是值得盯的快搜竞品**：几分钟出带表格的回答、登录即用（付费档未查）、中文界面，对实验室同学这类用户很顺手。它输在溯源（引用只到 DOI / 网页、会引公司官网、因果链会说过头）和关键原始数据的覆盖，这正是 CiteMine 对外该演示的点——同一道题并排放两边的回答，让人点开引用看原文。论文深度检索的 4 路查询改写与 Planner 同思路，但结果是论文级、有重复。
- **Sci-Base 数据集**：不下载。360 万篇 MinerU 解析结果可以拿来做提取质量对照或分类器训练材料，但现在两边都没有缺数据的问题（分类器剩下的是「按新出版社错例重训」，由错例驱动）。
- **Sciverse 作为在线召回源**：见 §5。

## 5. 待决定：要不要评估 Sciverse 作为在线召回源

它占的格子与 04-15 的「S2 snippet search 作为可选快速路径」、10-20 §4.3 的「S2 snippet 补充召回」相同（两次都未立项）。合并成一件事看：

- **能带来的**：正文才相关的开放获取论文（不良事件、次要终点只在 Results）在下载前就能进候选池；中文开放获取覆盖比 S2 好。
- **代价与风险**：要用户申请 key（04-15 的 key 摩擦结论同样适用，只能做可选路径）；额度按账号动态、不承诺；片段质量本次所见不高（背景句多、增刊归属错），片段不能直接当证据，只能当候选信号，正文仍走我们自己的获取与解析（这样也绕开了持久化的许可问题）；在线 SLO 本来就紧（11-10 共引改动后 3/10 超 60 s），多一路要并行且有超时。
- **该不该做的前提**：先证明在线召回真的漏了「只有正文相关」的论文。11-09 的追查结论是回答靠摘要补结果的原因在选段、不在召回，目前没有召回漏检的证据。

建议：**现在不立项**；等出现召回漏检的证据（例如 42 题重放里判为直接相关、但题名摘要不含关键概念的论文占比可观），再把 S2 snippet 与 Sciverse 一起做同题对照。

## 来源

- [Sciverse 首页](https://sciverse.space/) · [SciBase](https://sciverse.space/scibase) · [Paper Schema](https://sciverse.space/ecosystem/paper-schema) · [生态](https://sciverse.space/ecosystem) · [接入指南](https://sciverse.space/docs)（agentic-search、调用限制、数据使用、Skills 各节）
- [点石 DianShi](https://dianshi.opendatalab.org.cn)
- [书生·端砚](https://discovery.intern-ai.org.cn/chat)（论文工具、科研应用、科学工具广场；登录后试用）
- [opendatalab/Sci-Base（Hugging Face）](https://huggingface.co/datasets/opendatalab/Sci-Base)
- 相关旧调研：`2026-04-15-online-search-competitive-analysis.md`（S2 snippet search 实测与 key 摩擦）、`2026-10-20-competitor-recheck.md` §4（开放获取段落级检索已不独占）
