# 竞品复核（README 对比表依据）

> 日期：2026-10-20
> 目的：为 README「和其他工具有什么不同？」对比表核实竞品现状；更正 `2026-04-06-commercial-competitive-landscape.md` 中已失效的结论
> 方法：WebSearch + 官方页面（elicit.com/pricing、elicit.com/blog/clinical-trials）交叉核对；只采用公开可查证的事实

## 1. 已失效的前提（第一原则 #20 前提漂移）

04-06 调研结论「**No academic search tool cross-references papers with clinical trials / FDA**」**不再成立**（Elicit 已接入 CT.gov）。「**No competitor does full-text paragraph-level retrieval**」**基本成立但需加限定**：竞品已普遍能「读」全文，但多数仍以论文（标题/摘要）为检索单位，见 §1.1。

| 产品 | 04-06 描述 | 2026-10 现状 |
| --- | --- | --- |
| Elicit | abstract + 结构化提取，无领域 DB | 免费版即含「full-text access」（chat with papers）；2025-07 起接入 ClinicalTrials.gov（545K 试验，可出表格/报告）。未见 FDA/监管数据库。Pro $49/月起才有 Reports / PDF 上传 / API |
| Consensus | abstract 级，无 DR | 含 Wiley / T&F / Sage / ACS / APA 授权全文；Deep Search（最多 ~1,000 篇）/ Deep Review 报告；Medical Mode（~800 万文档：指南 + 1,000 本医学期刊） |
| Undermind | abstract 级 | 基于 Semantic Scholar 语料；免费版 abstract-only，Pro 解锁全文分析。免费 3 次/月，Pro $16（年付）/ $20（月付） |
| OpenEvidence | 未收录 | 面向美国临床医生：合作期刊（NEJM、JAMA 等）+ FDA / CDC 资料；DeepConsult（2026-09 被 Snow 替代）；临床试验匹配。认证美国医生免费 |
| PaperQA2 | 列为 benchmark 参考 | 开源 Apache-2.0，CalVer（v2026.3.18），对用户提供的本地 PDF 做全文 RAG，已支持表格/图片 |

### 1.1 「能读全文」≠「按全文段落检索」

区分两件事：(a) **检索单位**——什么进索引、参与召回与排序；(b) **选中后的阅读**——对已选论文读全文做提取/对话/分类。

| 产品 | 检索单位 | 全文的用途 |
| --- | --- | --- |
| Elicit | 论文（Semantic Scholar 语料语义检索） | 加列提取时，若开放获取则读全文，否则只读摘要——选中后读 |
| Undermind | 论文（标题/摘要） | Pro 对候选论文读全文做相关性分类——选中后读 |
| Consensus | **全文进入检索**：BM25 + embedding 混合检索匹配标题/摘要/全文，每篇论文一个 relevance score → top 1,500 质量重排 → top 20 大模型精排 → checker 过滤 | 全文来源仅开放获取 + 出版商合作 + 用户上传，**明确不用 LibKey/机构订阅全文**；Citation Grounding 定位到原句；API/MCP 可返回 `full_text_chunks`。排序单位是论文，但已有 passage 级定位 |
| PaperQA2 | 全文分块 | 只对用户自备 PDF，无自动检索/获取 |
| CiteMine | 全文段落 / 表格 / 图片（evidence object） | 自动检索→获取全文（含用户机构权限的 Connector）→本地解析→段落级入索引 |

**为什么重要**：不良事件、次要终点、亚组、剂量等数据常只在 Results/表格中，摘要不提——以摘要为检索单位的工具在召回阶段就丢了这些论文，读全文也补不回来。文献支持（[Lin 2009, BMC Bioinformatics 10:46](https://doi.org/10.1186/1471-2105-10-46)，TREC 2007 Genomics，162,259 篇全文）：段落（span）级检索 vs 仅摘要，BM25 下 MAP +47%、IP@R50 +93%（均显著），P@20 +11%（不显著）；**整篇全文作为检索单位则提升不稳定**——支持「检索单位是段落」而非「有全文」是关键。注意指标是排序效果（MAP），不是召回率。

**结论（用户 2026-10-20 修正）**：全文段落级检索**仍是护城河**，对外口径应强调「检索单位」而非「能读全文」。**Consensus 是真正的例外（2026-10-20 用 Edge 读官方文档核实）**：全文已进入召回阶段，引用可定位原句，API/MCP 返回全文片段。剩余差异：
1. **排序单位**：Consensus 按论文打分排序（top 20 进综合；Deep Review 50–100 篇），CiteMine 按段落/表格 evidence object 排序（Lin 2009：整篇全文作检索单位提升不稳定，段落级稳定提升）——但其内部实现细节未公开，**README 不对 Consensus 做此推断**
2. **全文覆盖**：Consensus 不用机构订阅全文；CiteMine Connector 用用户自己的机构访问权限 → 付费全文覆盖面取决于用户而非平台授权（README 已加此条）
3. **表格作为一等检索单位**、跨源监管库、开源本地、BYOK
**口径调整**：不再说「多数工具不检索全文」时把 Consensus 包括在内；对外重点讲「检索单位 = 段落/表格」+「用你自己的机构权限」+ 跨源。

## 2. 仍然成立的差异（README 采用的口径）

不宣称「唯一」，只陈述组合差异：

1. **论文 + 试验登记 + 监管记录（FDA 说明书 / FAERS / EMA / EU 上市登记 / PMDA）在同一份报告中交叉核对**——Elicit 有 CT.gov 无监管库；OpenEvidence 有 FDA 资料但定位临床床旁、仅美国医生
2. **开源 + 本地运行 + BYOK**——商业竞品均为闭源 SaaS；开源侧 PaperQA2 是 Python 库，不自动检索/获取全文，无领域数据库
3. **MCP 接入**——向 Agent 暴露文献库与领域数据库

## 3. 对 CiteMine 的启示

- 「全文段落级检索」**仍是护城河，但口径要精确**：竞品已普遍「能读全文」，对外应讲「检索单位是段落/表格，不是论文摘要」，并举摘要缺失型证据（AE、次要终点）为例。叠加跨源（试验 + 监管）+ 本地/开源 + 药学领域深度
- Elicit 的 CT.gov 集成说明领域数据库方向正确，但竞争会来；监管层（FDA label / FAERS / EMA / PMDA）目前仍是空白格
- 对比表需定期复核（建议每次对外发版前），信息时效写进 README 脚注

## 4. 官方科研产品与开源段落级方案（2026-10-20 补充）

### 4.1 开源：段落级全文检索已有开源实现（开放获取范围内）

| 项目 | 事实 | 与 CiteMine 的边界 |
| --- | --- | --- |
| **OpenScholar**（UW + Ai2，Nature 2026-02，[AkariAsai/OpenScholar](https://github.com/AkariAsai/OpenScholar)，Apache-2.0，1.7K★，最后 push 2025-08） | 4,500 万篇开放获取论文的全文段落索引（经 Semantic Scholar API 提供）+ 专门训练的检索器/重排器/8B LM，权重与数据全开源 | 研究原型；仅开放获取；无领域数据库；非本地文献库 |
| **Ai2 Scholar QA**（[allenai/ai2-scholarqa-lib](https://github.com/allenai/ai2-scholarqa-lib)，Apache-2.0，活跃） | S2 snippet search（11M+ 全文 + 100M+ 摘要）→ 按论文聚合 → mxbai 交叉编码器重排 → 引文抽取→规划→分节生成 | 需 S2 API Key；**不能接本地 PDF / 自定义语料**；仅 S2 可索引的全文；无监管/试验库 |
| **Edison Literature / PaperQA3**（FutureHouse 商业 spinout） | 1.5 亿篇全文的图表 + 专利 + 临床试验；Kosmos AI Scientist。付费墙论文访问有限（第三方评测：其引文 91% 为开放获取） | 闭源 SaaS（PaperQA2 开源）；以开放获取为主 |

### 4.2 官方科研工作台

| 产品 | 事实 | 文献能力 |
| --- | --- | --- |
| Claude Science（Anthropic，2026-06-30 beta） | 60+ skills/connectors，计算生物学 workbench | PubMed / bioRxiv / ClinicalTrials.gov 连接器；07-01 实测只拉摘要/metadata |
| GPT-Rosalind（OpenAI，2026-09-11 对合格机构 GA，trusted-access） | 生命科学专用推理模型，50+ 多组学库 + 文献源 + 工具 | 文献是工作流之一，检索粒度未公开 |
| Prism（OpenAI，2026-01） | 免费科研写作工作区（GPT-5.2），可在 arXiv 内检索 | 写作工具，非证据检索 |
| Gemini for Science（Google，I/O 2026） | Hypothesis Generation（Co-Scientist）/ Computational Discovery / Literature Insights（NotebookLM） | Literature Insights 基于用户策展语料出表格与报告 |

### 4.3 结论修正（护城河再定位）

「全文段落级检索」在**开放获取论文上已不独占**（OpenScholar / Scholar QA / Edison / Consensus）。07-01 能力矩阵中「③ CiteMine 独占」需改写。仍成立且可防御的是组合：
1. **段落级 × 用户自有访问权限的付费全文**（浏览器 Connector）——所有竞品均限于开放获取或平台授权
2. **段落级 × 本地 PDF 的原生表格结构解析**（docext）——Scholar QA 不能接本地 PDF；PaperQA2 可但无自动获取
3. **监管层**（FDA label / FAERS / Drugs@FDA / EMA / EU Union / PMDA）——Edison / Claude Science 有临床试验，未见监管库
4. 开源 + 本地 + BYOK + MCP

**可借鉴**：Semantic Scholar 的 snippet search 端点（OpenScholar 索引）可作为 CiteMine 的一个补充召回源——开放获取论文在入库前即可做段落级召回，减少「先下载再检索」的延迟。未立项，是否评估待用户决定（立项则加入 CLAUDE.md 计划追踪）。

## 5. 2026-11-10 补充：上海 AI Lab 的 Sciverse 与书生·端砚

详见 [`2026-11-10-sciverse-inkstone-competitor-scan.md`](./2026-11-10-sciverse-inkstone-competitor-scan.md)。对本文的影响：
- §4.3 第 3 条「未见监管库」需加限定：端砚工具广场已有 FDA 说明书（禁忌症 / 妊娠 / 老年用药）与 ClinicalTrials.gov 技能，是零散工具、由 Agent 自行调用，不进同一份报告交叉核对
- §4.3 第 4 条中的「MCP」不再单独构成差异：Sciverse 一行 `npx` 给 Agent 3,071 万篇开放获取片段
- §4.3「可借鉴」的补充召回源多了一个候选（Sciverse `agentic-search`），与 S2 snippet 合并成一件待决定的事，前提是先有召回漏检的证据

## 6. 2026-11-18 补充：Agentero 与 Cool Papers

详见 [`2026-11-18-agentero-coolpapers-competitor-scan.md`](./2026-11-18-agentero-coolpapers-competitor-scan.md)。对本文 §4.3 护城河结论**无削弱**：
- **Cool Papers**（`papers.cool`）：仅索引 arXiv + 23 个 CS 会议的标题与摘要（BM25）并提供单篇 Kimi FAQ，2025-06 已下架 bioRxiv，属 CS 每日刷选工具。
- **Agentero**（`poco-ai/Agentero`，Tauri 桌面端）：定位阅读/翻译/双链笔记/LaTeX/ACP 本地 Agent 宿主；源码核实无 FTS5、无正文向量库、无重排器（`vault_search` 磁盘扫 `.md` 且跳过 TeX `source/`，本地默认 `liteparse` 无表格结构），其应用内重写高校 WebVPN URL 的付费文献下载链正陷于 C9 缺口（`#848`）与误抓附件/Wiley 失败（`#1147`），与 CiteMine 属上下游互补（其挂载的 Coding Agent 可直接接入 CiteMine MCP）。

## 7. 2026-11-25 补充：Elicit Research Agent 接入 FDA / EMA / NICE 与生物库（前提漂移预警）

第三轮社媒调研在小红书 10 月工具盘点轮播图（`6ae...`）截获 Elicit 新版 `Research Agent` 落地页，并经 `elicit.com` 官方定价与数据源页交叉核实：
- **已失效的前提**：§1 表中「Elicit 未见 FDA/监管数据库」及 README / `website/` 对比表中「论文、临床试验、FDA 说明书、FAERS、EMA 交叉核对 → Elicit `false`」**需要收紧措辞**。Elicit Research Agent 现已整合：
  - **Regulatory databases**：FDA（药品批准、说明书与指南）、EMA、NICE；
  - **Structured bio databases**：Open Targets、ChEMBL、DepMap；
  - **Clinical trials**：ClinicalTrials.gov（54.5 万+）；
  - **BYOData**：支持上传 PDF / BibTeX / Zotero 及企业级订阅接入。
- **仍成立的硬边界（修改对比表时的准确口径）**：
  1. **付费与隐私门槛**：Elicit Pro 为 **\$49–\$75/月**；**「默认不将用户数据用于模型训练」仅在 Enterprise（企业定制报价）承诺**；个人版/Pro 版不具备本地离线索引与自选模型。
  2. **付费墙全文获取方式**：个人研究者无浏览器会话借用通道（企业订阅整合属 Enterprise B2B 能力），非 OA 论文仍需手动上传 PDF。
  3. **药物警戒与多国注册覆盖**：Elicit 未见 **FAERS 不良事件自发呈报库**、**PMDA / jRCT** 等数据源。对比表若列「论文 + 临床试验 + FDA / EMA 监管记录」，应给 Elicit 标部分支持或明确写出「含 FAERS 药物警戒」，避免失实。

## 8. 2026-11-25 补充：Consensus 图表与空白矩阵更新、第三轮社媒新竞品与 `nature-skills`

详见 [`2026-11-25-round3-social-competitor-scan.md`](./2026-11-25-round3-social-competitor-scan.md)：
- **Consensus（2026-09 更新）**：新增 **Research Gap Matrix**（按人群/暴露/干预/结局组合展示证据空白）并在检索结果内直接展示合作出版商/开放获取论文的原始图表，另与 ACS 达成全文索引合作；仍不支持用户自有高校订阅会话、本地建库与自选模型。
- **开源与平台新玩家（`Yuan1z0825/nature-skills` 54.9K★、`Rimagination/scansci-harness`、`yilewang/llm-for-zotero` 3.6K★、`ZotSeek`、`zoteus`、`玻尔+SciMaster`、`深度原理 Mira`、`WisPaper`、`AnswerThis`）**：对 §4.3 护城河组合无削弱；其中 `scansci-harness` 的 5 数据集公开实测显示 `OpenScholar_Reranker` 单题耗时 2.3–12.5s 且在 SciFact/NFCorpus/SciDocs 上弱于轻量重排器，可关闭 §4.3 / `2026-10-20-openscholar-component-integration.md` 中「默认替换 OpenScholar 重排器」的待测假设。

## 9. 2026-12-02 补充：ClawsGO Science 与单 agent 基线

详见 [`2026-12-02-clawsgo-science-and-single-agent-baseline.md`](./2026-12-02-clawsgo-science-and-single-agent-baseline.md)。对本文 §4.3 护城河组合**无削弱**：
- **ClawsGO Science**（BitMiracle AI，2026-11-01 上线）是 Claude Science 的云端、多模型、国内可用版：每队一台云主机、单次最长 24 小时、可切 Claude / GPT / 自研 ClawsGO 1.5。壁垒在环境与渠道，不在检索深度，也不在模型；属 07-01 能力矩阵第 ① 格，非 CiteMine 战场。
- **同题对比（单题单次）**：「PG–B₄C 在肿瘤组织中的细胞与亚细胞分布」。ClawsGO（10 分钟，52 篇）与干净环境的 Codex 基线（8 分钟，16 篇）引用全部真实；Codex 比 ClawsGO 更克制，ClawsGO 把溶酶体写成「默认归宿」、依据是 DOX 衍生物。两者都没有我们 10-28 稿（69 篇）里的细胞摄取量（28 ± 1 pg/cell）、「颗粒聚在瘤周基质」与反例。
- **口径**：不能再说「竞品写不出像样的综述」；该说单 agent 能写出可用综述，CiteMine 的差异在原文正文级数字、同批实验里的矛盾发现、广度与可回溯到原文段落。
- 用户判断：中文期刊对 STEM 意义不大，不为单篇漏引加中文源（与放弃清单「跨语言论文搜索」「中文注册 / 监管源」一致）。

## 来源

- [Elicit Pricing](https://elicit.com/pricing) · [Introducing Clinical Trials – Elicit](https://elicit.com/blog/clinical-trials)
- [Consensus docs – How search works](https://docs.consensus.app/get-started/how-search-works) · [Full text access](https://docs.consensus.app/get-started/full-text-access)（2026-10-20 经 Edge 有界面浏览器读取原文）
- [Consensus AI review 2026 – Effortless Academic](https://effortlessacademic.com/consensus-ai-review-for-literature-reviews/) · [Consensus – AI Agent Index](https://theaiagentindex.com/agents/consensus)
- [Undermind review 2026 – Build Fast with AI](https://www.buildfastwithai.com/ai-tools/undermind) · [Aaron Tay on Undermind](https://aarontay.substack.com/p/undermindai-different-type-of-ai-agent?open=false)
- [OpenEvidence – Wikipedia](https://en.wikipedia.org/wiki/OpenEvidence) · [OpenEvidence Clinical Trial Matching](https://www.openevidence.com/announcements/new-feature-clinical-trials-matching-in-openevidence) · [Open Evidence AI Review 2026 – fast.io](https://fast.io/resources/open-evidence-ai-review-2026/)
- [Lin J. Is searching full text more effective than searching abstracts? BMC Bioinformatics 2009](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC2695361/)
- [OpenScholar – Nature 2026](https://www.nature.com/articles/s41586-025-10072-4) · [Ai2 Scholar QA paper](https://arxiv.org/abs/2504.10861) · [Ai2 Scholar QA blog](https://allenai.org/blog/ai2-scholarqa)
- [Introducing GPT-Rosalind](https://openai.com/index/introducing-gpt-rosalind/) · [Introducing Prism](https://openai.com/index/introducing-prism/) · [Gemini for Science – Google Research I/O 2026](https://research.google/blog/a-new-era-of-innovation-google-research-at-io-2026) · [Claude Science changelog](https://claude.com/docs/claude-science/changelog)
- [Edison docs](https://docs.edisonscientific.com/) · [PaperQA3 announcement](https://x.com/SGRodriques/status/2024176407405089274)
- [PaperQA2 docs – Edison Scientific](https://docs.edisonscientific.com/paperqa) · [Future-House/paper-qa](https://github.com/Future-House/paper-qa)
