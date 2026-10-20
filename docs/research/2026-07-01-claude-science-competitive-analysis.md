# Claude Science 竞品调研：workstation 定位、摘要 vs 全文架构分界、与 CiteMine 的能力矩阵

> 日期：2026-07-01
> 状态：调研沉淀
> 关联：CLAUDE.md 第一原则 #0（先问该不该做）/ #15（约束框内评估）/ #16（领域知识 vs 工具知识）/ #18（能力矩阵）/ #19（伪需求三问）；DR 产品定位（`project_dr_product_positioning`）；shelved 计划 `docs/plans/2026-03-24-query-routing-and-library-analysis.md`
> 方法：① 官方公告 + 三方报道 web 检索；② CRISPR 综述 v1 / v2 / CiteMine DR 三方文本对比；③ 本地 workbench（localhost:8000）Playwright 实地考察——Example project 5 个 session + 用户自己的 apoferritin project
> 测试者：用户（药学本硕，CiteMine 主力测试者，apoferritin 纳米笼递送为其真实研究方向）

---

> ⚠️ **2026-10-20 更正**：§6 能力矩阵「③ 全文深度证据 CiteMine 独占」在开放获取范围内已不成立——OpenScholar / Ai2 Scholar QA（开源）与 Edison / Consensus（商业）均做全文段落级检索。仍独占的是「段落级 × 用户自有权限的付费全文 × 本地表格解析 × 监管库」组合，见 [2026-10-20 竞品复核 §4](./2026-10-20-competitor-recheck.md)。

## 0. TL;DR

**Claude Science 不是"综述生成器"，是 dry-lab 计算生物学的全流程 workstation。** 实地看 Example project 的 5 个 session，4 个在真跑代码（scanpy / Harmony / 系统发育 / guide 筛选 / 蛋白工程），产出十几个可复现 artifact；文献综述只是 60+ skill 里挂载 MCP 连接器的一小块。

拿它这一小块和 CiteMine DR 正面比 CRISPR 综述，结论分三层：

1. **文本对比**：它的综述文笔更好（有"courier"论点脊椎）、快 20×、几乎零边际成本；CiteMine 赢在**深度 + 定量证据 + 最新临床情报 + 可溯源**。
2. **架构分界（核心发现）**：它为了快**只拉摘要/metadata，不获取全文**——这是它 3 分钟的秘密，也是它给不出 Results 表格级数据（"89% at day 28 / 43% 延迟性 ALT"）、漏掉全部 2026 临床安全事件的根因。CiteMine 的全文 + 段落级溯源占据它结构上进不去的格子。执行轨迹实证：它自己写"pull abstracts ... to ground specific numbers"。
3. **能力矩阵**：三个格子——① 计算生物学全流程（它独占，CiteMine 跨域）② bibliometric 领域制图（它 + Elicit/ResearchRabbit 等，commodity，metadata 高度）③ 全文深度证据综合 + 溯源 + 时效（CiteMine 独占，需 OCR 管线，真护城河）。

**战略结论**：别追 workstation（跨域 + 违反深度优先），也别做 standalone bibliometric map（commodity 格 + map 是 metadata 高度，全文护城河一半浪费）。真正独占且可防御的是**"证据支撑的领域地图 + 全文个性化研究定位"**——地图是钩子，钩子上挂着的全文深度那一跳才是差异化。MCP 集成有紧迫性：它的文献能力是 skill+connector 挂件，一个 CiteMine 深度证据 MCP 连接器完全可以挂进它的 workstation；要么你成为大家钻深时调用的证据层，要么等第一方深度 skill 出现。窗口有限。

---

## 1. 背景与动机

Anthropic 于 **2026-06-30** 发布 Claude Science，定位科研 AI workbench，重心生医。发布次日用户实测其综述能力，与 CiteMine DR 产生直接对照。因产品域高度重叠（文献分析 + 跨源科学数据库 + 制药生医垂直 + 引用核查独立于生成 + 本地跑不传数据），需按 CLAUDE.md 调研纪律做一轮完整竞品分析，确认差异化壁垒是否成立、是否被 commoditize、以及应对策略。

本调研跨越"文本对比 → 架构推断 → 实地验证"三个阶段，逐步逼近根因，推理链完整存档于 §9（供未来复查前提是否漂移，遵循 `feedback_document_reasoning_chains`）。

---

## 2. Claude Science 是什么（产品事实）

来源：官方公告 + TechCrunch / MIT Tech Review / STAT / NVIDIA blog。

- **定位**：科研"operating layer"，对标自家 Claude Code 在软件领域的打法；明确宣称是 "workflow-level product rather than raw model capability"。
- **架构**：generalist coordinating agent 调度 **60+ 预置 skills/connectors**，按需实例化专家 agent；**独立 reviewer agent** 校验引用与计算。
- **数据源**：数百个专业库——UniProt、PDB、Ensembl、Reactome、ClinVar、**ChEMBL**、GEO 等，自动跨源查询综合。
- **集成**：NVIDIA BioNeMo Agent Toolkit（Evo 2 / Boltz-2 / OpenFold3）；蛋白/结构/分子原生渲染。
- **不是新模型**：跑现有 Claude（含 Opus 4.8），无特殊权限、无 gating。
- **运行形态**：跑在用户自己基础设施（笔记本 / Linux / HPC login node，走本地或 SSH，或 Modal 按需算力）；**大数据集留在本地，只传必要 context**。
- **artifact**：每个附带生成代码 + 运行环境 + 自然语言说明 + 完整消息历史，可复现。
- **可用性**：Beta，开放 Pro/Max/Team/Enterprise，macOS + Linux；50 个博士/博后项目各 $30,000 credits，截至 2026-12。
- **早期客户**：Allen Institute、UCSF Brain Tumor Center、**Novo Nordisk**（制药）。
- **竞品**：OpenAI GPT-Rosalind（2026-04，fine-tune 专用模型，enterprise gating）；Google Gemini for Science（靠 AlphaFold）。

---

## 3. 实测一：CRISPR 综述文本三方对比

提示词："Write a comprehensive review based on the following topic: What are the recent advances in CRISPR-Cas9 delivery methods for in vivo gene therapy?"

### 3.1 量化

| 维度 | Claude Science v1 | Claude Science v2（要求扩写后） | CiteMine DR |
|---|---|---|---|
| 字数 | 1,801 | 3,148 | 24,766 |
| 唯一引用 | ~26 | 43 | 85 |
| 正文引用标记 | 每句 1 篇（内联 DOI 超链） | 56 处内联链接 | 455 处，常 2–3 篇/句 |
| 引用元数据 | 作者+年+DOI | 作者+年+DOI | 编号 + 期刊 + **分区 Q1/Q2** + DOI |
| 最新文献 | 截至 **2025** | 截至 **2025** | 大量 **2026**，含临床突发事件 |
| 耗时 / 成本 | ~3 min / 订阅内 | ~3 min / 订阅内 | ~60 min / ~$8 |

### 3.2 Claude Science 赢的地方（不回避）

1. **句子级写作 taste 更高**：贯穿全文的论点脊椎——"the courier, not the editor"（编辑器已解决，下一阶段由信使书写），开篇结尾呼应。这是编辑判断力，堆料堆不出来。讽刺的是它 1,800 词短文比 CiteMine 24K 词更有品味——恰好印证 CLAUDE.md"生成的综述永远差一截——缺作者的判断力和品味"。
2. **"测量问题"洞察**：把"如何量化体内递送效率"（TIGER reporter mouse）单列为三大 gate 之一，非显然、有 taste。
3. **v2 扩写补上了结构**：一次 reprompt 就加了 5 平台对比表、"off-target & genotoxicity by delivery route"专节、更宽的载体谱系（EV/CPP/PLANA/ELP）——**"靠更长更全"不是 CiteMine 的护城河**。
4. **快 20×、几乎零边际成本**；内联可点击 DOI。

### 3.3 CiteMine 赢的地方（硬差异）

**杀手锏 = 时效性 + 临床情报密度。** CiteMine 报告（2026-06-03）比 v2（2026-07-01）早一个月，却独有：

- NTLA-2001 三期**患者死亡 + FDA 临床暂停**（2025-10）
- VERVE-101 严重心血管 SAE → VERVE-102 重制剂 + Heart-2 数据（69% LDL-C）
- CTX310（82% TG / 86% LDL-C 下降）、ART001 / ART002、CPS1 n-of-1
- 具体临床数字（89% at day 28，90% at month 12，92–94% dose-escalation）

Claude Science v1 **和** v2 **全无**，43 篇引用无一 2026 年，NTLA-2001 只给"durable, dose-dependent reductions"（无数字）。其余硬优势：证据密度（每论断多篇 + 具体 %/剂量/fold）、跨切面综合（结构变异安全性单列一节）、分区标注来源质量。**按 CiteMine 自己定位"帮你读文献，不是帮你写综述"——这条轴上完胜。**

### 3.4 CiteMine 暴露的三个缺陷（证据 confirmed）

用 grep 量化，全部命中 backlog 已追踪条目：

1. **引用集中度过高**：`[1]` 被引 **34 次 / 455（7.5%）**，远超第二名 `[25]`=17。即"DR 引用多样性不足（top 1 被引 33 次）"。根因：writer 每 section 搜到同批综述。
2. **掉引用**：句尾孤儿 " ."（确认 L202、L350×2、L362 + 表格空 ref 格）——"unmapped citations dropped not repaired"在前端显形，用户直接看到"...without conditioning ."断句。
3. **11 篇参考文献期刊 = "Unknown"**：元数据补全 gap，与"本地 PDF 导入元数据补全 / metadata 管线"同源。分区能标、期刊却 Unknown，不一致。

> 三者都在护城河（"可溯源的最新证据"）上露怯，发布/demo 前须修。优先级：掉引用 + Unknown 期刊（一眼假、低成本）> 引用集中度（writer 架构、稍后）。

---

## 4. 架构分界：摘要-only vs 全文段落级（核心发现）

### 4.1 冒烟的枪

同一现象在临床数据的**语言层级**上暴露：

- **Claude Science v2（摘要级）**："NTLA-2001 produced **durable, dose-dependent reductions** in serum transthyretin" —— 零数字，摘要语言。
- **CiteMine（全文级）**："89% at day 28, sustained at 90% through month 12 ... 92% 患者 NYHA 无恶化 ... 剂量递增组 92–94% at day 28" —— Results/表格语言。

摘要里**永远不可能有**的例子：single-AAV 逐组织 66%/33%/22%（Figure 数据）、最高剂量组延迟性 ALT ~43%（粒度安全数据）。Claude Science 也有数字，但**全是摘要级 headline fold-change**（"65–170 倍"），没有一个是 Results 表格级。

### 4.2 执行轨迹实证（从 workbench 直接读到）

CRISPR review session 的 agent 轨迹白纸黑字写明其做法（§5.3 详），关键句：

> "pull abstracts for the key clinical/platform papers **so I can ground specific numbers and claims accurately**"

即：**明确用摘要来 ground**，全程零全文下载、零 OCR。这一次性解释了：快 20×（摘要 = 1 次 API vs 全文 = 下载+OCR+chunk+embed）、定量证据稀（Results 表格数据够不到）、文笔更"干净"（摘要本身是作者预蒸馏的可引用句）。

### 4.3 摘要-only 的三个隐性代价

1. **乐观偏差**：摘要系统性夸大阳性、省略 caveat → 摘要综述天然比全文综述报喜不报忧。对照：v2 通篇"trajectory is unambiguous / editors are largely solved"；CiteMine 有整节 Honest Limitations + VERVE SAE + NTLA 死亡 + 结构变异风险（这些 caveat 住在全文，不在摘要）。
2. **定量声明反幻觉失效**：摘要没有的数字，LLM 会从训练记忆补一个（可能张冠李戴）——正中用户调研的第一痛点（引用幻觉 56%）。全文接地让每个数字钉在段落上。
3. **时效性是另一条独立轴**（勿混淆）：它漏 2026 更多是检索偏 landmark / 单源退化（见 §5），非全文与否。两短板叠加，分开讲才准确。

> **判断（伪需求三问，第一原则 #19）**："需要全文"是真需求吗？(1) 摘要级对"感觉一下领域"够用，但对引用具体数字 / 向审稿人监管交代出处 / 系统综述——**直接不合格**（Cochrane 要求全文）；(2) 全文管线成本真实（OCR / 60min / $8）；(3) 资深从业者（药理研究者、系统综述作者）会同意摘要级证据综合不可接受。→ 对 CiteMine 目标用户，需求真实；对 casual 用户，不真实。**这是分段线。**

---

## 5. 实地考察：workbench 是什么样（Playwright @ localhost:8000）

### 5.1 Example project 的 5 个 session

| Session | 类型 |
|---|---|
| CRISPR-Cas9 In Vivo Delivery Methods Review | 文献综述（唯一一个） |
| Phylogenetic Analysis of Extremophile Proteins | dry-lab 系统发育 |
| CRISPR Kinase Screen Guide Selection | dry-lab guide 设计 |
| IS621 Recombinase Activity Engineering | dry-lab 蛋白工程 |
| scRNA-seq Immunotherapy Tumor Response Analysis | dry-lab 单细胞分析 |

**4/5 是跑代码的 dry-lab 生信，文献只占 1/5。** 用户"它啥都能做、文献是一小块"的判断完全成立。

### 5.2 scRNA-seq session 深挖（它的核心能力长什么样）

任务：找 immunotherapy 前后 scRNA-seq 数据集，识别扩张/收缩细胞群、marker、response signature。执行：

- Web Search → Sade-Feldman 2018 (Cell)，GEO **GSE120575**
- 建 scanpy 环境（加载 scanpy skill）→ 下 127MB TPM 矩阵 + metadata
- **真 debug**：编码问题（latin-1）、列错位（trailing tab 导致 pandas 自动索引）→ 构建 AnnData（16,291 细胞 × 55,737 基因，7.3GB checkpoint）
- QC（去 >40% 线粒体）→ 2000 HVG → PCA → **Harmony 按患者批次校正** → Leiden → UMAP（pip 装 harmonypy，handle kernel restart）
- 产出 **16 个 artifacts**：`summary_report.md`、`umap_clusters/celltypes.png`、`marker_dotplot/heatmap.png`、`qc_metrics.png`、`composition_barplots/boxplots.png`（带 p 值）、`signature_auc/scores.png`、`composition_stats.csv`、`cluster_markers.csv`、`responder_DE_CD8/all.csv`、`signature_genes.json`
- 结论有真生物学：Responder-UP（memory/stem-like：IL7R/CCR7/TCF7/LEF1）vs Non-responder-UP（terminal exhaustion：NKG7/PRF1/GZMA-B）；**数据驱动 signature AUC 0.859（留一交叉验证）** vs 已发表 0.843
- **诚实 caveats**：横断面活检、混合方案、n 小（17R/31NR）、CD45-gated、关联性 AUC → 需独立队列验证
- 遵守指令："不要 markdown 链接 >1MB 原始数据文件" → 127MB 矩阵 + 321MB h5ad 只按名引用

**这是研究生几天的活，端到端跑完且可复现。** 这是 CiteMine 完全不碰的领域。

### 5.3 CRISPR review session 轨迹（确认摘要-only）

- 用 **mcp-literature + mcp-pubmed 连接器 + literature-review skill**（果然是 skill + MCP 挂件）
- OpenAlex **被限流** → 退回**只用 PubMed** → 154 PMID
- 拉 metadata with **abstracts** → 选 24 篇 → **验证 24 DOI + 查撤稿**（这点 CiteMine 可学）
- "pull abstracts ... to ground specific numbers"（§4.2 冒烟枪）→ 写 markdown → style lint（`{'ok': True}`）→ 存 1 artifact

### 5.4 用户自己的 apoferritin project（另一种工作流：bibliometric map）

Project "Map the recent literature of your subfield"，session "Literature Review on Apoferritin Carriers"：

- 读用户上传的 **Sun et al. 2025**"Polymerized apoferritin: efficient compartmentalized and deep-layer delivery" → 锁定子领域（铁蛋白纳米笼肿瘤递送 + 钙超载/离子干扰）
- OpenAlex **持续 503**（重试/backoff/装 requests 都不行）→ 退回 PubMed → **577 PMID**
- 清洗去重 572 → 相关性打分 → **核心语料 424 篇（2020–2025）** → 存 CSV
- **LLM 批量分 12 主题** → OpenAlex 逐个补引用数（限流）→ 算期刊/趋势/各主题 top-cited
- 加载 figure-style skill → 出 4-panel `ferritin_litmap_overview.png`
- **产出 3 artifacts**：`ferritin_literature_map.md`（书面地图）、`ferritin_litmap_overview.png`（年趋势/主题分布/主题×年/top venue）、`core_final.csv`（424 篇全字段）
- 地图内容：34(2020)→111(2025) 约 3×；两大引擎——疫苗/纳米疫苗 96 篇（COVID 浪潮）+ 离子干扰/钙超载 57 篇（2021 前近乎零、最快增长）；脑胶质瘤 31 篇靠 TfR1 过 BBB；**定位了用户自己的论文**："你的邻域 carrier engineering(48) + deep penetration，而 'deep penetration' 很少作为主题出现 → positioning 机会"
- 自称"landscape survey, not systematic review; counts indicative"（诚实）

**两点观察**：
1. **两次文献 session 都因 OpenAlex 503/限流退化成单源 PubMed** → 它的检索在负载下脆弱。CiteMine 7 源 RRF 融合是实打实的 robustness 优势。
2. **"把你的论文放进地图、指出空位"的体验会让人留下（sticky）**，CiteMine 现在不做——本轮最该正视的信号。

---

## 6. 能力矩阵（第一原则 #18）

| 格子 | 谁占 | metadata 还是全文 | 可防御性 |
|---|---|---|---|
| **① dry-lab 计算生物学全流程**（数据→分析→图→报告，可复现） | **Claude Science 独占** | 真跑代码 | 跨域，非 CiteMine 战场 |
| **② bibliometric 领域制图**（主题/趋势/引用/venue/定位） | Claude Science + Elicit / ResearchRabbit / Connected Papers / Litmaps / VOSviewer / CiteSpace | metadata / 摘要级 | **commodity**（PubMed API + LLM 分类谁都能拼；用户见它一个 session 用 pandas 搞定） |
| **③ 全文深度证据综合 + 段落级溯源 + 最新临床** | **CiteMine 独占** | 全文 | **需 OCR 管线，真护城河，别人抄不动** |

关键推论：格子 ① 跨域不追；格子 ② 是 commodity，**且 map 天生是 metadata 高度——CiteMine 的全文护城河在此边际递减（为任务不需要的深度付费）**；只有格子 ③ 独占且可防御。

---

## 7. 反 commodity 分析：bibliometric map 该不该做

用户直觉："文献计量和研究定位理论上 CiteMine 能做得比 Claude 好。" 拆三层：

**✅ 对的部分（结构性优势真的有）**：
1. 全文分类 vs 摘要分类——按真实方法/发现/实体聚类，主题更准；
2. 多源完整语料 vs 单源退化——PubMed-only 漏大量 ACS/RSC/工程刊 + 预印本；
3. 拥有用户的库 + 全文证据——"定位我的工作"能用全文段落级内容，非论文首页。

**⚠️ 要踩的一脚（"能做 ≠ 该做"，第一原则 #0）**：
1. **map 是 metadata 高度的活**——数主题/趋势/venue 不需要全文，花 10× 时间 OCR 424 篇是为任务不需要的深度付费，护城河一半浪费；
2. **bibliometric mapping 是拥挤 commodity 格**——按能力矩阵，进这个格不独占任何一格，"主题准 20%"是增量非独占 = 造轮子；
3. **顺序**——核心证据引擎没做完、前端没上、掉引用 bug 未修，现在做 map = breadth 抢 depth 注意力，违反深度优先。

**🎯 直觉真正指向的独占格子 = ②③ 的融合，不是单独的 ②**：

| 玩家 | map | 能钻进全文深度? | 定位依据 |
|---|---|---|---|
| Claude Science | 摘要级 | **不能** | 论文首页 |
| Connected Papers / Elicit 等 | 引用图/metadata | **不能** | 无 |
| **CiteMine 该做的** | 每节点/主题/趋势**有全文证据背书，可点进去做深度综合** | **能** | **用户库全文段落级** |

- **单独的 map = commodity，别做。**
- **"map 作为导航层 + 每个热点一键钻进深度证据综合 + 用全文库做个性化定位" = 独占且可防御**（需底下全文+溯源引擎，别人抄不动）。map 是钩子，全文深度那一跳是肉。
- **"定位我的工作"是最强楔子**：天生个性化（要用户库 = CiteMine 独占），且恰好是全文深度真正兑现价值处（按内容定位非摘要），并通向 backlog 的 future 写作产品（定位贡献 → 写 intro/related work）。

**架构分层（关键）**：landscape 层用 metadata（便宜广、跟 Claude 一样快）；全文深度**只花在两处**——(a) 用户自己工作的定位，(b) 用户点进去的那个热点 cluster。既不为 map 广度付全文的钱，又把护城河用在真兑现的两跳上。

---

## 8. 战略结论与建议

1. **对外定位锁死"检索时效性 + 全文可溯源"**，用具体案例而非 benchmark："同一 query，通用旗舰产品扩写两版、2026-07 生成，仍漏掉本领域旗舰试验的 FDA 临床暂停和三个最新临床读数；CiteMine 一个月前全抓到，且每个数字段落可点开。"正中引用幻觉 56% 痛点。
2. **不追 workstation，不做 standalone bibliometric map**（理由见 §6–7）。守死格子 ③。
3. **map-as-funnel + 全文定位楔子**：按 §7 分层架构做，作为 shelved `Query Routing + Library Analysis` 计划的正身形态，解冻条件 = 核心证据引擎 + 前端做完。
4. **MCP 集成有紧迫性**：它的文献能力是 skill+connector 挂件 → 一个 "CiteMine 深度证据" MCP 连接器可挂进它（及所有 agent 工作流）的 workstation。要么成为大家钻深时调用的证据层，要么等第一方深度 skill 出现。它的 OCR/全文管线是**领先量（6–18 月），非专利级壁垒**，窗口有限——呼应短期优先级"前端 → 开源 → npm 发布"的紧迫性。
5. **发布前修 §3.4 三缺陷**：掉引用 + Unknown 期刊（一眼假、低成本、杀伤大）优先；引用集中度稍后。它们在唯一卖点上凿洞。
6. **可借鉴 Claude Science 的两点**：① 引用 **DOI 验证 + 撤稿检查**（低成本质量信号）；② artifact 的**可复现性叙述**（代码 + 环境 + 消息历史）——CiteMine DR 若未来接 workflow/写作产品可参考。
7. **robustness 是隐性优势**：观察到它两次因 OpenAlex 503 退化单源 PubMed；CiteMine 多源 RRF 不塌缩，值得写进话术。

---

## 9. 完整推理链存档（供未来复查前提漂移）

> 遵循 `feedback_document_reasoning_chains` + `feedback_raw_storage_over_summary`：记录如何一步步逼近根因，而非只留结论。

1. **表层对比**（v1 vs DR）：观察到 CiteMine 更全更深更新、Claude 更短更漂亮 → 初判"深度 vs 广度"。
2. **扩写实验**（v2）：要求 Claude 详细扩写 → 它一次 reprompt 补上平台表 + 基因毒性节，追平"全面性/结构" → **修正**："靠长/全不是护城河，可被 reprompt 追平"。但 v2 仍全无 2026 临床 → 差异是架构性非努力度。
3. **用户关键输入**："它为效率只拉摘要不取全文" → **根因浮现**：摘要-only 一次性解释速度 + 定量稀 + 文笔干净 + 漏临床。
4. **用户 reframe**："它是 workstation，文献只是一小块" → 从"综述之争"升维到"feature vs product / 能力矩阵"。
5. **实地验证**（Playwright）：5 example session 证实 4/5 dry-lab 跑代码；CRISPR session 轨迹白纸黑字"pull abstracts to ground numbers"证实摘要-only；用户 apoferritin session 揭示第二种工作流（bibliometric map，metadata 级，单源退化，但个性化定位 sticky）。
6. **收敛**：三格能力矩阵 + "map 是 commodity 且 metadata 高度、护城河半浪费" + "独占格子 = 证据支撑的 map + 全文定位" + "MCP 集成抢窗口"。

**易被 lossy summary 破坏的关键前提**（勿丢）：① 差异是**架构性**的（摘要 vs 全文管线），非"Claude 综述能力弱"——它综述能力其实很强，是**故意的速度/深度权衡**；② bibliometric map 本身是 commodity，CiteMine 的机会**不在 map 而在 map→全文深度的那一跳 + 个性化定位**；③ 这些结论基于 2026-07-01 快照，Claude Science 是 Beta，未来可能加深度检索 skill——须复验。

---

## 10. 待验证 / 开放问题

- Claude Science 是否可通过 prompt 或 connector 逼出**全文级**检索？本次仅测"快速综述"路径（摘要）。若能，格子 ③ 的独占性需重估。
- 它的独立 reviewer agent 校验引用的机制细节（能否抓到 CiteMine 那种掉引用）未考察。
- 其 60+ skill 中是否已有/将有"深度全文文献"skill——第一方一旦出，直接冲击格子 ③，是 MCP 抢窗口的主要威胁来源。
- CiteMine 若做 map-as-funnel，metadata landscape 层用哪套数据源（S2 citation graph 最顺）、全文深度触发的 cost gate 阈值——待设计。

---

## 11. 参考

- 官方：https://www.anthropic.com/news/claude-science-ai-workbench ；https://www.anthropic.com/news/claude-for-life-sciences
- 报道：TechCrunch / MIT Tech Review / STAT News / NVIDIA blog（2026-06-30）
- 实测语料（Claude Science 原始输出，已归档）：[`2026-07-01-claude-science-crispr-review-v1.md`](./2026-07-01-claude-science-crispr-review-v1.md)（v1，1,801 词）、[`2026-07-01-claude-science-crispr-review-v2.md`](./2026-07-01-claude-science-crispr-review-v2.md)（v2 扩写，3,148 词）；CiteMine DR 对照：`data/dr-report-2026-06-03-18-09.md`（24,766 词）
- workbench 快照：localhost:8000 Example project（proj_example）+ 用户 project（proj_513ab54a3623），2026-07-01
- 关联内部文档：`docs/plans/2026-03-24-query-routing-and-library-analysis.md`（shelved，本调研为其正身形态）；`project_dr_product_positioning`、`project_future_writing_product`、`project_thin_client_architecture_invariant`（memory）
