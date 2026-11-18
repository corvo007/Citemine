# 产品调研索引

竞品分析、技术选型、外部 API 评估、产品战略等调研报告存放于此目录。

## 调研与落地核对

| 文档 | 内容 | 日期 |
|------|------|------|
| [既有调研与实现状态核对](./2026-10-29-research-implementation-audit.md) | 领域数据库、商业竞品、开源方案与方法论的调研回溯；区分已实现、部分接通、待验收、仅调研、暂缓与放弃，记录过期状态和未吸收的借鉴点。后续逐项落地追踪见 CLAUDE.md「进行中」。 | 2026-10-29 |

## 竞品对比矩阵

| 产品 | 文献真实性 | 文献质量 | 检索数量 | 回答时间 | 详细度 | 使用额度 |
|------|-----------|---------|---------|---------|-------|---------|
| **ScholarAIO** | 真实 | 较高 | 一般（仅本地库） | 本地库量 | 即时 | 论文级（无段落检索） | 开源 MIT |
| **Undermind** | 真实 | 高 | 高（含付费全文） | 几十至100+ | 5-8分钟 | 非常详细 | 免费 5次/月 |
| **Noah AI** | 真实 | 较高 | 高（专有药物DB+PubMed） | Search 20 / Agent 100+ | Search 3分钟 / Agent 45分钟 | Search 一般 / Agent 非常详细 | 需登录，定价未知 |
| ChatGPT Deep Research | 偶尔编造 | 较高 | 较高 | 几十至100+ | 10-20分钟 | 较详细 | 免费0 / Plus 10次/月 / Pro 120次/月 |
| Gemini 2.0 Deep Research | 真实 | 较高 | 一般 | 几十至100+ | 5分钟 | 较详细 | 免费 几次/月 |
| Grok 3 Deep Search | 偶尔编造 | 较高 | 较高 | ≤10 | 2分钟内 | 一般 | 免费 5次/天 |
| Perplexity Deep Search | 真实 | 较高 | 一般 | 几十 | 3分钟 | 一般 | 免费 5次/天 |
| DeepSeek-R1 | 偶尔编造 | 较高 | 一般 | ≤10 | 不稳定 | 一般 | 免费无限量 |
| ScienceDirect AI | 真实 | 一般 | 高（含付费全文） | ≤5 | 0.5分钟内 | 一般 | 免费无限量 |
| Elicit | 真实 | 较高 | 较高 | 免费4/付费8 | 5-8分钟 | 一般 | 免费无限量 |
| Consensus | 真实 | 较高 | 较高 | 几十至100+ | 0.5分钟内 | 一般 | 免费无限量 |
| 秘塔AI | 真实 | 较高 | 一般 | 几十至100+ | 3分钟 | 较详细 | 免费无限量 |
| Storm AI | 真实 | 较高 | 一般 | ≤15 | 3分钟 | 较详细 | 免费无限量 |
| AMiner（智谱） | 真实 | 较高 | 高（1.3亿论文库） | 几十至100+ | 3-5分钟 | 较详细 | 免费 2次/天智能搜索 + 10次/天沉思 / ¥48月 / ¥268年 |
| **氢离子 (Ali-Doctor)** | 真实 | 较高（指南+论文+药品） | 较高（4000万文献） | ≤10 | 5-8秒 | 一般（快速问答，非 DR） | VIP 订阅（价格未知） |
| **Acadwrite** | 真实 | 较高（CAS/JCR分区+预警） | 较高（99 unfiltered→60 filtered） | 60-100 | ~60s 检索 / ~5min 综述 | 较详细（13K chars 综述） | ¥1.5/次 或 ¥99/月 VIP |
| ReadPaper | 待调研 | 待调研 | 待调研 | 待调研 | 待调研 | 待调研 | 待调研 |

调研时关注：UI/UX 设计、交互流程、结果展示、引用溯源体验、进度反馈机制。

## 竞品深度调研

| 文档 | 内容 | 日期 |
|------|------|------|
| [Agentero 与 Cool Papers 竞品分析](./2026-11-18-agentero-coolpapers-competitor-scan.md) | 源码（`c159bd2d`）+ Issue/PR（至 `#1158`）+ 线上实测。**Cool Papers**（苏剑林）是 CS/AI 的 arXiv+23 顶会每日刷选器（`title+summary` BM25 + Kimi 单篇 6 问 FAQ，2025-06 因 CF 反爬下架 bioRxiv），零交集。**Agentero**（浙大团队，2.6K★，Tauri+Rust）是「Zotero + Obsidian + LaTeX + ACP 本地 Agent 宿主」工作台：**无检索引擎**（`vault_search` 无索引扫 `.md` 且跳过 TeX `source/` 前提漂移、`context_search` 截前 64 KB、本地 `liteparse` 无表格结构），机构代理重写 WebVPN URL 陷入 C9 缺口（`#848`）与误下附件/Wiley 失败（`#1147`）的连锁修补，反证 CiteMine 不造阅读壳与采用浏览器扩展借用 session 的决策。两者与 CiteMine 互补而非替代；仅留档其 S2 反向引用去均值 SPECTER2 `max-sim` 自校准公式作备查。 | 2026-11-18 |
| [语篇句子分类器重训：调研与设计](../plans/2026-11-14-discourse-classifier-retrain.md) | **现有模型不可用**（训练标签 100% 是正则兜底，见 `docs/reports/2026-11-14-discourse-classifier-audit.md`）。调研三维：标签体系（Sci-Sentence / MuLMS-AZ / CoreSC 的按类一致性，细类人也标不齐）、LLM 教师打标（先考卷后放量、投票不等于验证、银标早见顶）、学生模型（上下文 +3–8 分、位置捷径、量化）。定：章节由标题给、模型判 9 类功能、徽章保精确率 | 2026-11-14 |
| [学术文献 AI 工具篇章修辞与结构化信息呈现 UX 调研](./2026-11-12-scientific-discourse-ui-ux-research.md) | 对标 Elicit（表格/Drawer/Quote）、Consensus（Snapshot/Meter/Pills）、Scite（Smart Citations 三元分类/章节感知）与 Semantic Reader（Scim 四切面/密度滑块/淡色洗）。梳理学术社区对「徽章浓汤（Badge Soup）」、假阳性过度自信与去语境化断章取义的核心反弹。为 CiteMine 规划 15 类篇章修辞收敛映射为 5 大语义徽章组（实验数据、未解空白、实验协议、科学局限、未来展望）、快搜卡单主徽章约束、悬停工具提示、句级微高亮与三句上下文窗口规范。 | 2026-11-12 |
| [Sciverse / 点石 / Paper Schema / 书生·端砚 快扫](./2026-11-10-sciverse-inkstone-competitor-scan.md) | 上海 AI Lab（MinerU 团队）一组产品。Sciverse 是给 Agent 用的数据层（3,071 万篇 MinerU 解析开放获取全文的片段检索 + MCP），BNCT 同题试用片段多为引言背景、增刊摘要归属错；端砚是通用 AI4S 工作台，深度对话几分钟出带表格的回答，但引用只到 DOI / 网页。护城河判断不变；「MCP 接入」「试验 + FDA 工具」本身不再是差异。点石（专利反应 / 逆合成）不接；Paper Schema 不借鉴，理由是改写有损且拿卡片当闸门（教训 #81），原则是「给模型原文：可以少给，不能改写」；Sciverse 作召回源与 S2 snippet 同格，等有召回漏检证据再评估。 | 2026-11-10 |
| [CiteMine 与 OpenScholar 组件接入核查](./2026-10-20-openscholar-component-integration.md) | 召回、嵌入、重排、回答、自反馈、引用逐项对照 OpenScholar（固定提交）。重排最易试接（兼容 /rerank 或 /score 即可复用 provider，阈值需重校）；嵌入需匹配 pooling/距离契约并全库重建；S2 snippet/search 远程片段召回需单独的片段身份与快照适配。仅调研，未实施。 | 2026-10-20 |
| [快搜问题理解与检索式生成：外部实践](./2026-10-21-query-understanding-best-practices.md) | Cochrane 检索式结构、LLM Boolean 查询复现/AutoBool、ReDI 拆解、LLM 扩展失败条件、Scholar QA、PaSa。发现本地 FTS 未用概念组（同义词与跨语言实体被 AND）、结局被当必需概念、零结果无放宽；仅调研，未实施。 | 2026-10-21 |
| [DR 报告出图：Mermaid / 结构化图说明 / SVG](./2026-10-25-dr-figures-mermaid-evaluation.md) | 人类综述的图分概念结构图与生物化学示意，前者是 DR 的地图价值所在。LLM 写 Mermaid 的两个 benchmark（能渲染≠正确，执行反馈修复消除大部分差距）；Node 端 `mermaid.parse` 实测；竞品无一做可溯源概念图。三路线矩阵，建议 Phase 1 Mermaid 三图型 + 验证纠错 + 图注引用，Phase 2 视结果转自绘。 | 2026-10-25 |
| [DR Cache 第 8 轮：trace 逐步归因](./2026-10-24-dr-cache-round-8.md) | E2E 命中率 92–94% 已是结构上限，问题是未命中单价 10 倍。trace 归因出四个结构性来源：共享上下文放在私有任务后、并行 agent 同毫秒起跑、评估者新台账插在旧报告前、同一 agent 内证据块反复全文重发。四项已修，待下次 E2E trace 验证；顺带验证第 7 轮写作者重排。 | 2026-10-24 |
| [DR 引用广度：历史回溯、当前瓶颈与增强方案](./2026-10-24-dr-citation-breadth-review.md) | 14 次运行数据：库 ≥138 篇时引用停在 66–84，瓶颈已从研究阶段挪到写作侧（每位点 1.16 篇引文对 Hou 2.25，topK 5 无每篇上限，写作者看不到库清单）。外部：引文扩展召回 <20% → >80%、人类引用列表一半不相关、Undermind 发现率停止规则。三个杠杆 A 并引 / B 每节清单 / C 共引扩展，待决定。 | 2026-10-24 |
| [证据「为什么相关」的问题拆解：检索词、检索概念与方面](./2026-11-01-evidence-aspect-decomposition.md) | 方面复述实体（「BPA」83/83）的根因是没定义、看不到概念。方法学（Cochrane 检索概念 / 纳入标准 / 提取项三分、TREC nugget、分级不稳定）、开源（Asta 条件 prompt 明列实体名为失败、ScholarQA 维度与对比表）、商业（Elicit 筛选条件、Google Scholar Labs 实测、Undermind、Consensus）。冻结证据实验：改为「信息需求」+ 给出概念后复述 0/72（现行 39/72），乱码题返回空；单一需求题需显示规则兜底。另记剂量成组、列举截到 4 个。11-01 用户采纳并实现，实施中补了「部分 / 无关」界线与标签语言（§10）。 | 2026-11-01 |
| [Asta 搜索流程与 Insights：定位差异与选择性借鉴](./2026-10-21-asta-search-insights-positioning.md) | Safari BNCT 页面与固定源码核查：条件提取、引用扩展、逐篇相关性依据和结果分类。保留 CiteMine 跨源证据检索定位，明确预建语料差异与接入条件；仅调研归档，未立项或实施。 | 2026-10-21 |
| [AMiner 竞品分析](./2026-03-24-aminer-competitive-analysis.md) | 智谱旗下 AMiner，1.3亿论文库 + GLM-4.6，"沉思"与 Phase 8 直接竞争，溯源树引用可视化有创意，安全极差（D级） | 2026-03-24 |
| [Noah AI 竞品深度分析](./2026-03-30-noah-ai-competitive-analysis.md) | 生物医药 AI 平台，Search 模式（PubMed 单源 3分钟）+ Agent 模式（多源 14 步 45 分钟）。专有药物管线 DB 是护城河。Plan-Sequence 参数化设计 + Self-Reflection fallback 值得借鉴。CiteMine 在全文段落级检索和证据溯源上有代际优势。 | 2026-03-30 |
| [ScholarAIO 竞品分析](./2026-04-02-scholaraio-competitive-analysis.md) | Python 开源学术工具（258 ★），定位"coding agent 知识基础设施"。26 个 agent skills + BERTopic + 引用图谱。检索仅 title+abstract 级——persistent notes / L1-L4 分层阅读都是弱检索补偿方案。不同赛道，威胁低。验证了 CiteMine 段落级检索的产品判断。 | 2026-04-02 |
| [氢离子（Ali-Doctor）竞品分析](./2026-04-09-ali-doctor-competitive-analysis.md) | 阿里健康医学垂直 AI 助手。4000万文献 + 3万+ 指南 + 6万+ 药品说明书。中文自然语言→英文文献 + 段落级引用溯源 + PICO 提取 + JCR/中科院分区。定位：中国版 UpToDate with AI（临床决策），**不是学术 DR 工具**。验证了领域数据库策略和跨语言检索方向。借鉴点：引用溯源浮层 UI、JCR/中科院分区标签、研究类型 tag。 | 2026-04-09 |
| [Acadwrite (acadwrite.cn) 竞品分析](./2026-05-16-acadwrite-competitive-analysis.md) | **全外包架构的典型案例**。清屿科技（北京），2-3 人合伙人团队。14 个 LangGraph assistant（全部暴露）+ Gemini 3 Flash + MinerU PDF 解析。核心发现：(1) 14 功能中**仅 1 个有真 RAG**（工作区对话），其余 8 个搜索类全是 abstract 级（`full_text: null`），5 个是纯 LLM 改写；(2) **CRITICAL 安全漏洞**——LangGraph thread state 无鉴权 + sitemap 公开 810 个 UUID = 任何人可读取所有用户的完整综述/论文数据，付费墙形同虚设；(3) MinerU CDN 公开存储用户上传 PDF 原件；(4) 商业模型：先跑管线再收钱 + 临时邮箱无限注册 = 白嫖成本由平台承担。估算 ARPU ¥15，累计收入 ¥5-10 万，合伙人模式下毛利 80%+ 可持续。**对 CiteMine 启示**：不需要等完美再发布，BYOK + 开源 + aff 返佣 + 学术增值服务是最合理商业模型。另附 [前端 bundle 详细分析](./acadwrite-frontend-analysis.md)。 | 2026-05-16 |
| [开源学术 AI 工具全景调研](./2026-03-30-open-source-landscape-survey.md) | **30 个 GitHub 项目代码级审查**：4 个有真东西（AI-Scientist-v2/hermes-agent/AI-Researcher/AutoResearchClaw）、12 个不可燃垃圾（prompt 集合/空壳）。可迁移改进：P1 compaction 4 项细节优化（hermes-agent）、P2 DR Gate/Rollback 机制（AutoResearchClaw）、P3 bioRxiv/SSRN 搜索源扩展。行业趋势：LangChain 生态过时、prompt engineering 被 harness engineering 吸收、垂直 App 是唯一可持续路径。 | 2026-03-30 |
| [OpenClaw 生态系统调研](./2026-04-04-openclaw-ecosystem-survey.md) | **OpenClaw 生态 + 前 OpenClaw 独立项目 10 个代码级审查**。Tier S: DrugClaw（57 pharma skills，evidence scoring，RetrievalResult 通用契约）。Tier A: OrigeneMCP（470+ MCP tools，ClinicalTrials.gov v2 生产级 wrapper，OpenTargets 71 GraphQL tools）、InnoClaw（TS+Drizzle 最像 CiteMine，evidence honesty 检测，但 JS cosine O(n)）。核心发现：**无项目做全文段落级检索**（CiteMine 护城河确认），FAERS 无人实现（差异化机会），prompt-only 约束普遍但无效（教训 #12 验证）。P0 改进：DomainDbResult 通用接口 + evidence kind taxonomy + ClinicalTrials.gov/OpenFDA/ChEMBL 集成参考。 | 2026-04-04 |
| [**竞品复核（2026-10）**](./2026-10-20-competitor-recheck.md) | README 对比表依据。**更正 04-06 结论**：Elicit 已接入 CT.gov；竞品普遍「能读全文」但仍以论文/摘要为检索单位（例外：Consensus 全文已进检索，按论文排序、引用定位原句，但不用机构订阅全文）——全文段落级检索仍是护城河，口径改为强调「检索单位」。差异化叠加跨源（试验+监管）+ 开源本地 + MCP。§4 补充：**开源 OpenScholar / Ai2 Scholar QA 已在开放获取论文上做段落级检索**，Edison PaperQA3 读 1.5 亿全文图表——护城河改为「段落级 × 用户自有权限付费全文 × 本地表格解析 × 监管库」组合；另收录 Claude Science / GPT-Rosalind / Gemini for Science 现状。新增 OpenEvidence、PaperQA2 对比 | 2026-10-20 |
| [商业竞品全景调研](./2026-04-06-commercial-competitive-landscape.md) | **49 个商业/SaaS 学术 AI 工具全面梳理**，按用户量排序。Critical：Undermind（$500K YC，最直接竞品，abstract 级检索）+ ChatGPT/Gemini DR（通用型）+ Elicit（$33M/$100M val，结构化提取）。核心发现：**无商业工具做全文段落级检索**（护城河再确认）、中文学术 DR 市场空白、DR 市场正分裂为通用型 vs 学术型。含融资对比、市场分层、定位建议。 | 2026-04-06 |
| [Claude Science 竞品分析](./2026-07-01-claude-science-competitive-analysis.md) | **Anthropic 2026-06-30 发布的科研 workbench**，实地考察 localhost:8000（web 检索 + CRISPR 综述 v1/v2/CiteMine DR 三方文本对比 + Playwright 实测 5 example session + 用户 apoferritin project）。核心发现：(1) 它是 **dry-lab 计算生物学全流程 workstation**（4/5 example 真跑 scanpy/Harmony/系统发育代码，16 artifacts 可复现），文献综述只是 60+ skill 挂 MCP 连接器的一小块；(2) 文献路径**为速度只拉摘要/metadata 不取全文**（轨迹白纸黑字"pull abstracts to ground numbers"）→ 快 20×、但给不出 Results 表格级数据、v1+v2 全无 2026 临床事件（NTLA 三期死亡/FDA hold、VERVE-102、CTX310），**再证 CiteMine 全文段落级 + 时效护城河**；(3) 两次因 OpenAlex 503 退化单源 PubMed → CiteMine 7 源 RRF robustness 优势；(4) 三格能力矩阵——计算生物学全流程（它独占跨域）/ bibliometric map（commodity + metadata 高度，护城河半浪费）/ 全文深度证据（CiteMine 独占可防御）。**战略**：不追 workstation 与 standalone map，独占格 = "证据支撑的领域地图 + 全文个性化定位"（shelved Query Routing+Library Analysis 正身）+ MCP 抢窗口。附 CiteMine DR 三缺陷（[1] 被引 34 次 / 掉引用 / 11 篇 Unknown 期刊）发布前须修。 | 2026-07-01 |

待调研（优先级排序）：

1. **Undermind**（头号竞品）— 文献真实性+质量+详细度三项最强，付费全文是壁垒，重点学习报告结构和引用溯源
2. **Elicit** — 学术专用工具，文献管理+筛选+提取流程成熟，Synthesis 聚类功能值得参考
3. **Consensus** — 学术搜索引擎，文献量大、速度快，Consensus Meter 共识度量有创意
4. **秘塔AI** — 中文学术搜索标杆，报告详细度高，中文用户体验参考
5. **ChatGPT Deep Research** — 报告最详细但速度最慢，通用型 deep research 标杆
6. **Gemini 2.0 Deep Research** — 速度/质量平衡好，免费额度极少
7. **ReadPaper** (https://readpaper.com) — 待调研，学术论文阅读+搜索平台

## 外部 API 评估

| 文档 | 结论 | 日期 |
|------|------|------|
| [领域数据库复核与接入方案](./2026-10-19-domain-database-revalidation-and-integration.md) | 当前 CT.gov/FDA/FAERS 验证、7 个生物化学库样本、日本来源及接入契约；jRCT HTML 可访问，FAERS 漏检已修复 | 2026-10-19 |
| [数据库查询 skill 与开源实现复核](./2026-10-19-domain-query-skills-and-open-source-review.md) | OpenAI/Anthropic/Gemini 官方设计与 K-Dense/BioMCP/ToolUniverse 固定版本；按组件蒸馏、jRCT 请求头对照、FAERS 修复及 MCP 黑盒验收 | 2026-10-19 |
| [Web of Science API 评估](./2026-03-25-wos-api-evaluation.md) | 不集成主力搜索源（50 req/day 免费额度不足，核心引用计数需付费，S2 已覆盖），API Key 备用 | 2026-03-25 |
| [领域数据库接入调研](./2026-03-30-domain-database-survey.md) | **综合报告**：监管（FDA/EMA/NMPA/Health Canada）+ 临床试验（ClinicalTrials.gov/ICTRP/EUCTR）+ 药理学（PubChem/ChEMBL/DrugBank/RxNorm/MeSH）共 20+ 数据源 API 评估，含跨库关联架构和分阶段接入建议 | 2026-03-30 |
| [生物医药数据库调研](./2026-03-29-biomedical-pharma-database-survey.md) | 子报告：10 个药学领域数据库 API 详细评估（DrugBank/ChEMBL/UniProt/KEGG/PubChem/RxNorm/MeSH/Cochrane/FAERS/Patents） | 2026-03-29 |
| [EPO OPS API 评估](./2026-03-30-epo-ops-api-evaluation.md) | EPO Open Patent Services v3.2 API 完整评估：OAuth2 认证、26 个 CQL 搜索字段、7 大服务端点、药学专利分类（A61K/A61P/C07D）、3.5GB/周免费额度、专利全文/家族/法律状态数据 | 2026-03-30 |
| [专利数据库接入调研](./2026-03-30-patent-database-survey.md) | **综合报告**：Lens.org（论文-专利双向桥梁，P0）、FDA Orange Book（药物→专利映射，P0）、EPO OPS（通用专利 API，P1）、USPTO PatentsView（美国专利，P2）、WIPO PATENTSCOPE（跳过）。含跨库关联架构和 Provider 设计 | 2026-03-30 |
| [专利-药学交叉关联调研](./2026-03-30-patent-pharma-linkage-survey.md) | 子报告：Orange Book 数据结构、NPL 引用解析策略（Lens vs PatCit vs Reliance on Science）、PTE/Para IV 数据源、CPC/IPC 药学分类体系 | 2026-03-30 |
| [Cochrane & Campbell 生态系统调研](./2026-04-06-cochrane-campbell-ecosystem-survey.md) | **修正前次调研**：Cochrane 有 ReviewDB API（65+ REST 端点，JSON/XML/CSV，OAuth2，published reviews 可公开读取）+ Review Document API（JATS XML）。CDSR ~9,000 reviews 含结构化 meta-analysis/RoB/PICO 数据。CENTRAL（2M+ trials）无独立 API。Campbell（社科 SR ~638 篇）与 CiteMine 药学方向不相关。P1：Cochrane ReviewDB Provider（Domain DB 阶段）。 | 2026-04-06 |

## Deep Research / Agent

| 文档 | 内容 | 日期 |
|------|------|------|
| [**DR 叙事教学法、散文数字节制与首尾沙漏结构的 Research-Based Design**](./2026-11-18-dr-narrative-pedagogy-and-numeric-restraint.md) | 针对 `W-25` BNCT 回放暴露的散文数字堆砌、引言漏斗过陡、专栏电报化与终章缺总结展望四类问题做跨学科体裁与认知负荷调研（Bem 1995、Gopen & Swan 1990、Mensh & Kording 2017、Mayer & Moreno 2003、Torraco 2016、*Nature Reviews*/*Trends*/*CSUR*）。分层测量揭示辛普森悖论：三篇 *Nature Reviews* 引言/终章精确小数密度为 `0.00`、正文仅 `0.00–0.05`/句，而 DR 正文高达 `0.74–1.05`/句、回放引言飙至 `0.87`/句，主因是大纲 `direction` 预填 `5.7–9.9` 个数字/节且表文重复率达 `38%–57%`。给出四项零领域过拟合设计及五题型反例检验矩阵。 | 2026-11-18 |
| [DR 报告生成调研](./2026-03-26-dr-report-generation-research.md) | DR 报告质量优化方向 | 2026-03-26 |
| [研究员的记账步骤](./2026-11-02-researcher-bookkeeping-steps.md) | 45 个研究员 833 步里 39.5% 是一步只勾一项，35/45 在结尾连续单勾；步数上限很少触及（10-26 起 1/37）。探针：提示词改为"勾选与下一个调用同一次回复"后单勾 −58%、输入 token −28%、工作量不变，LLM 耗时只 −12%（三分之一不照做，全有或全无）；写进工具描述、改成即时反馈都没提高。已采用（`fb7f3641`） | 2026-11-02 |
| [**工具调用标记泄漏进正文**](./2026-11-02-tool-call-markup-leak.md) | **工具调用标记不通用**：每个模型家族自有格式，DeepSeek 三代三种，闭源 API 不暴露。W-21 的 DSML 交接即 DeepSeek-V3 #1678（官方 API 省略 tools 而历史有调用时泄漏，未修）。实测官方 `deepseek-flash`：无工具步骤只命中系统提示词的缓存（60K 上下文 4.5%），照发工具 99.6%；`tool_choice: "none"` 等同省略；泄漏 27 次未复现。无工具步骤改为照发工具（已实施，节正文 6/6 照常写出），结构化调用不执行，DSML 检测兜底 | 2026-11-02 |
| [**模型厂商与聚合平台的并发 / 速率限制**](./2026-11-09-llm-provider-concurrency.md) | 判读判完整个列表要多大并发：DeepSeek 只限并发（flash 2,500），Kimi Tier1 并发 50，OpenAI / Anthropic / 百炼 RPM 与 TPM 宽裕；默认一键配置 SiliconFlow 按等级限 TPM（L0 4 万 / 分钟），判一题 100 段约 11 万输入，实测 20 个请求不报 429 但排队到 98 s。结论：瓶颈是低档 TPM 不是并发数，并发应随服务商配置、按排名发批、限流退避重试 | 2026-11-09 |
| [**最终选段从重排器移到语义判断**](./2026-11-07-retrieval-second-stage-selection.md) | 对 Antigravity B1–B4 提案的独立审查（`docs/reports/2026-11-07-antigravity-retrieval-proposal-audit.md`）之后的调研：11 月 11 题标注按每题一次算，Top-10 直接率 51.8%，logit 截断 57%、去摘要槽 + 综述配额 54.8%，按标签 oracle 82.7%；饱和带内结构信号无单调关系，引用密度反而与 direct 正相关（标签定义把陈述答案的综述算 direct）。提议重排器只给前 30 候选带，由现有 `EvidenceRationale` 决定最终集合，返回条数自然自适应；回答模式约 +11 s、listOnly 约 −22 s。待定：是否接受时延、是否跑 42 题冻结池重放验证 | 2026-11-07 |
| [**DR 最新运行复盘、发展回溯与改进方向**](./2026-10-24-dr-semaglutide-run-review-and-next-steps.md) | 10-19/20 司美格鲁肽 DR 逐条根因：摘要照抄修订前审稿意见、显式来源义务停在 07-27 的三源、参数清洗把 CID 转成数字、openFDA 缺原研注射剂标签（DailyMed 有）、化合物表格行错配。10-24 已修 4 项（参数按 schema、来源活动台账、只读工具并发、LLM 故障等待）；建议 07-27 计划改为 Phase 4 先行，待用户决定 | 2026-10-24 |
| [**DR 文风与人类综述对比、7 月规则清理与写作 Prompt 翻新**](./2026-10-24-dr-writing-quality-vs-human-reviews.md) | 司美格鲁肽报告与 4 篇参考综述 + 同领域 Müller 2019（Mol Metab）逐项对比：句长、引用密度接近人类，偏差在过程叙述、模板收尾、主线讲来源类型；根因是 7 月来源规则绕开 4 月写作章法。删单题门禁、规则拆层、写作 Prompt 翻新、可用性一章、Phase 4；四轮写作回放的指标 | 2026-10-24 |
| [DR 综述质量调研综合讨论稿](./2026-07-25-dr-quality-consolidated-discussion.md) | **当前 DR 综述质量研究的唯一讨论入口，2026-07-27 首轮设计讨论已收敛**。综合五份专项报告、历史决策、实现审计、跨领域 E2E 与外部研究，保留候选框架从提出、质疑到降级的推理链。D1–D8 结论包括三个充分性维度、三轴 issue 语义、增量 regression cases、Revision 内风险核对、紧凑检索加按需精读、固定 Outline，以及不经预分类的 Core 加 Source Adapters。动态 Outline、大型人工 benchmark、代码 scope diff 和 post-revision verifier 暂缓。本文不批准实施，不改 Prompt、代码、模型配置或运行参数。 | 2026-07-27 |
| [DR 综述质量调研汇总、覆盖审计与补充研究](./2026-07-25-dr-quality-research-coverage-and-gap-analysis.md) | **汇总 3 月至 7 月的本地决策、E2E、四份专项调研和补充外部证据，并审计哪些主线已研究充分、哪些仍浅**。沿固定五条主线补强研究问题演化、检索与综合充分性、真实综述作者访谈、异质性与因果综合、Writer active context、Reviewer 可靠性、Revision 保真和防过拟合评价。核心增量是把充分性拆成检索、覆盖、综合三层，把综合方法归纳为操作而非章节模板，并明确下一轮价值在冻结评价资产和单因素验证，不在继续增加中心 Harness。仅调研，不改 Prompt、实现或模型配置。 | 2026-07-25 |
| [DR 综述质量系统全景审计](./2026-07-24-dr-literature-review-quality-system-audit.md) | **从历史决策、当前实现、领域数据库后变更和最新 E2E 轨迹重审完整 DR 质量系统**。区分通用综述能力、按需来源协议和单题过拟合修补，逐项给出保留、缩小作用域、移层、诊断化和手工撤销候选。提出 core review constitution、source policy adapters、structured issue ledger、局部文风诊断、post-revision verifier 和跨题型 held-out 评估方案。仅调研，不改实现或模型配置。 | 2026-07-24 |
| [DR 综述工作流、Agent Harness 与修订审计扩展调研](./2026-07-24-dr-review-workflow-harness-and-audit-survey.md) | **沿既定五条主线扩大到真实作者/编辑工作流、研究者访谈、agent harness、内容修订审计和系统变更审计**。核心增量是 Inquiry Ledger 与 Progress Ledger 分离、概念充分性向量、Living Argument Map、issue-scoped Revision、impact cone、protected text、Change Manifest 和 Harness Change Record。明确不引入通用框架解决领域状态缺口，不恢复 evidence preallocation，不删除文风关键规则。仅调研，等待讨论。 | 2026-07-24 |
| [DR 综述生成架构证据审查与替代方案报告](./2026-07-24-dr-architecture-evidence-and-alternatives-review.md) | **把上一轮 Ledger 与 Living Map 候选退回架构证据审查**。重建 3 月至 7 月的历史失败、明确决策和跨领域 E2E，映射当前 Todo、Evaluator、WriterHandoff、evidence registry、handoff、Reviewer 与版本产物，比较 staged workflow、context engineering、dynamic outline、writing-research interleaving、LiRA、Magentic-One、双图和人机协作八类架构。给出五轴矩阵、能力矩阵、爆炸半径、证据迁移边界和 shadow experiment 方案。结论是不批准完整 Ledger 中心 harness，保留当前拓扑为待挑战基线。仅调研，不改实现或配置。 | 2026-07-24 |
| [Coding Agent Plan Mode 调研](./2026-03-29-coding-agent-plan-mode-survey.md) | Claude Code/Cursor/Windsurf 等 plan mode 对比 | 2026-03-29 |
| [Agent 自我进化调研与 Akari 复盘](./2026-04-16-agent-self-evolution-landscape-and-akari-retrospective.md) | Agent 自进化方向 + Akari 系统复盘 | 2026-04-16 |
| [审稿人评估标准调研](./2026-04-28-peer-review-criteria-for-review-articles.md) | **SANRA/AMSTAR 2 量表 + Nature Reviews/Chemical Reviews 审稿标准 + 8 维度合成 rubric + 6 项一票否决标志**。"descriptive rather than analytical"导致 21% 综述退稿。AI 内容红旗清单。为 DR 独立 Reviewer agent 设计提供评估框架 | 2026-04-28 |
| [DR 报告质量全面评估与发展脉络调查](./2026-05-14-dr-report-quality-comprehensive-evaluation.md) | **逐份评估 16 份 DR 产出报告 + 38 commits 代码变更关联 + 讨论因果链追溯** | 2026-05-14 |
| [DR 逐份报告深度分析](./2026-05-14-dr-per-report-deep-analysis.md) | **每份报告交叉溯源：git commit→prompt 状态→events trace（token/cache/cost/agent 分解）→讨论 session→产出→因果关联**。含 9 份 crash 记录分析 + 综合 trace 对比表 | 2026-05-14 |
| [DR 发展简述与后续改进方向](./2026-05-14-dr-development-summary-and-roadmap.md) | **三次质变两次回退总结 + trace 揭示的 5 个结构性规律 + 14 项分批改进建议**。核心结论：写作能力已触顶 4/5，杠杆在工程可靠性（revision/handoff bug）+ 搜索覆盖率（evaluator 阈值 + R15 修正）+ 成本控制（分角色模型 + topK）| 2026-05-14 |

## Agent 架构调研

| 文档 | 内容 | 日期 |
|------|------|------|
| [Claude Code 架构调研](./2026-04-01-claude-code-architecture-survey.md) | **Anthropic 官方 coding agent 源码级分析**：三层 compaction（micro/auto/snip，micro 因破坏 cache 不可借鉴）、streaming tool execution、fork cache sharing、coordinator mode、session memory。改进建议：P1 streaming tool exec + compaction 熔断器、P2 累积性 ID 注册表分离 + 摘要结构优化、P3 reactive compaction + 并行 Research Agent。 | 2026-04-01 |

## 领域知识蒸馏

| 文档 | 内容 | 日期 |
|------|------|------|
| [蒸馏知识 vs 实现差距分析](./2026-04-05-distillation-gap-analysis.md) | **5 agent 并行对比**：发现 1 个 bug（OpenAlex select 排除 pmid/pmcid 字段）。P0 bug fix + P1 四条 prompt 改动（AI去味/argument-driven/parenthetical citation/PICO）= 最高 ROI（30min 零架构改动）。P2 GRADE/PRISMA/拒稿checklist 融入 Writer/Evaluator。P3 代码改动（evidence honesty/MeSH/rate limiting/citation verification）。Domain DB 0/18 实现（符合预期）。 | 2026-04-05 |
| [开源项目领域知识蒸馏](./2026-04-05-domain-knowledge-distillation.md) | **15+ 开源项目 SKILL.md 领域知识提取**，按 CiteMine 组件分类：Writer（综述理念/引用技法/去AI味词汇黑名单/section模板/Abstract公式）、Evaluator（证据层级/GRADE/RoB2/统计决策树/效应量benchmark/拒稿原因）、Researcher（搜索优先级/fallback链/rate limits/PubMed MeSH技巧/雪球协议/任务阈值表）、Domain DB（ClinicalTrials.gov v2字段路径/Open Targets 7证据类型/ChEMBL pchembl_value/PubChem async polling/跨库ID bridge map/DTI证据三级制/ADR四源/CPIC levels/drug-likeness rules） | 2026-04-05 |
| [opendataloader-pdf 评估](./2026-04-06-opendataloader-pdf-evaluation.md) | **不建议集成**。Fast mode 有词合并 bug（FTS 致命），Hybrid mode = Docling 封装多一层 Java 无增值。当前管线（MuPDF+YOLO+SLANet）读序 402 篇验证 0 interleaving，无引入必要。 | 2026-04-06 |
| [Docling 补充评估](./2026-04-06-docling-evaluation.md) | 与 3/25 横评交叉验证，结论一致。新增 GPU 基准（RTX 5070 0.24s/页）。TableFormer 表格质量仍优于 SLANet+，但社区 ONNX 模型仍是占位（`[1,10] int64` dummy）。ONNX 世界无更好选择，SLANet+（7MB/105ms/0.846 TEDS）仍是约束下帕累托最优。 | 2026-04-06 |

## 综述写作参考范文

> 4 篇高被引综述的完整 Markdown 文本，用于对比 DR 产出质量、提取写作手法、确定差距。存放于 `docs/research/refs/`。

| 文档 | 说明 | 可学习的 | 局限 |
|------|------|---------|------|
| [Hou 2021](./refs/hou-2021-lnp-mRNA-NatRevMat.md) | Lipid nanoparticles for mRNA delivery. *Nature Reviews Materials*, 4800+ 引用。DR 测试题目的直接对标 | **图表丰富**（Timeline、化学结构图、barrier 示意图、clinical trial 表）、**引用密度极高**（200+） | 偏目录式（按 lipid 类型逐个介绍），缺少矛盾裁决和跨研究综合 |
| [Pardi 2018](./refs/pardi-2018-mRNA-vaccines-NatRevDrugDiscov.md) | mRNA vaccines — a new era in vaccinology. *Nature Reviews Drug Discovery*, 6000+ 引用 | **漏斗 Introduction 精准**、**矛盾呈现+裁决**（"In contrast... discrepancies may have arisen from..."）、**长短句交替**、**平实语言无夸张修饰** | — |
| [Mitchell 2021](./refs/mitchell-2021-precision-NPs-NatRevDrugDiscov.md) | Engineering precision nanoparticles for drug delivery. *Nature Reviews Drug Discovery* | **单一主线贯穿全文**（precision vs one-size-fits-all）、**丰富的整合表格**（FDA-approved + precision medicine NPs）、**术语 margin notes 定义** | 前半部分仍偏目录式 |
| [Lazebnik 2002](./refs/lazebnik-2002-radio-CancerCell.md) | Can a biologist fix a radio? *Cancer Cell*, 2000+ 引用。用修收音机的比喻论证系统生物学方法论 | **类比构建认知框架**、**叙事节奏完美**、**幽默和人味**、**勇于表达观点** | 非传统综述格式，AI 难以模仿其叙事风格 |

## 写作方法论

| 文档 | 内容 | 日期 |
|------|------|------|
| [AI 学术写作方法论 × 叙事结构理论](./discussion_summary_2026-05-13.md) | **RP 审核实战 + 写作方法论沉淀**。三层支持模型（方向/工具/标准）、去 AI 味正确方法（精确定义 40+ 模式逐条禁止 > "写得像人类"）、漏斗结构 = 模拟读者认知路径、契诃夫的枪/不剧透/伏笔/禁止机械降神、IMRaD = 经典叙事四幕。对比 AI 报告 vs 打磨后 RP 的结构性差距（剧透/无漏斗/无叙事构建）。写作规则来源：正例（高被引综述）定义上限 + 反例（AI 生成）封堵下限 | 2026-05-13 |

## AI 产品设计反面教材

| 文档 | 内容 | 日期 |
|------|------|------|
| [**豆包幻觉问题案例研究**](./2026-05-24-doubao-hallucination-case-study.md) | **对齐目标如何决定产品可信度**。五个实测案例（学术论文综述编造 / 寿司郎虚假预约 20+ 轮完整链路含百度地图打脸 / 声优口味编造 / 坠机→美食昆特牌式转折 / 伪造法律协议含真实工商地址+假员工+假订单号，完整复现退票案新闻场景）+ 医疗误导公开报道（肺结核延误 8 个月）。根因 8 项：RLHF 奖励讨好 / 无 `I_CANNOT` 分支 / echo-back 伪装 / 递归幻觉 / 无上下文一致性 / 伪造法律文书 / 训练出来的无知 / 用户认知错配。DeepSeek 对照组验证。4.68 亿 MAU × 系统性无法说"不" = 规模化伤害 | 2026-05-24 |

## 工程哲学 / 跨领域

| 文档 | 内容 | 日期 |
|------|------|------|
| [**MioSub 架构教训案例分析**](./2026-05-21-miosub-architecture-lessons-case-study.md) | **CiteMine 规矩的来源教材**。MioSub（600 用户字幕工具）全面架构分析：54,500 行 / 296 interface 零 Zod / 78 IPC handler `any` / MIOSUB-3A 单点修复 3 月回归 / MIOSUB-A 三次修复两次回归（whisper.cpp CP936 四层编码）/ 142 个 Sentry 调查 20,574 行 / 自定义 `local-video://` 流媒体协议 / Web→Electron 管线困在 renderer（6 次 IPC round-trip）/ 2,000 行 LLMService 零消费者 / 「一键生成」产品设计锁死架构 / 三件大重构互相锁死估 200h。12 项 MioSub 经验 → CiteMine 规矩映射表。 | 2026-05-21 |
| [**前提漂移跨领域案例研究**](./2026-05-15-premise-drift-cross-domain-case-study.md) | **CLAUDE.md #20 的理论根基和跨领域验证**。8 个案例覆盖前提漂移 5 个维度：跨时间（CVE-2025-0927, 9 年）/ 跨组织（Shai-Hulud, 4 产品）/ 跨执行阶段（CVE-2026-42945 NGINX, 18 年 heap overflow → RCE, `is_args` 两遍引擎状态分歧）/ 跨文化（乌伯林根空难, TCAS vs 空管）/ 跨抽象层（Akari 数据丢失, 13 分钟）。CVE-2026-42945 完整利用链分析（两通道互补：POST body 种 payload + URI overflow 改指针 + fork 架构允许暴力搜索）。航空安全方法论对标：特内里费→通话用语改革 / 法航 447→失速警报正反馈死循环 / 737 MAX→商业压力扭曲工程决策。铁路指差確認=多通道自验证=代码 assert。理论归纳："局部正确性不能组合出全局正确性"在 6 个学科独立发现（compositionality problem / 合成谬误 / Normal Accident Theory / 涌现 / FLP / 亚里士多德）。不是局部最优 vs 全局最优（优化理论，搜索问题），是组合本身的涌现属性。行业成熟度对比：代价不可逆性决定认知深度（航空 70 年系统化 vs 软件补丁文化）。 | 2026-05-15 |

## MCP 工具质量

| 文档 | 内容 | 日期 |
|------|------|------|
| [MCP 工具反馈根因分析](./2026-05-11-mcp-tool-feedback-investigation.md) | **5 个 issue 根因追踪**：(1) ingest 静默失败（5 层链路断裂，`onFallback=undefined` + 硬编码 `failed:[]`）(2) search_library per-paper 搜索结构性 bug（`paperIds` post-hoc 过滤在全局 limit 之后，违反教训 #58）(3) search_online 噪音（预期行为，无 Planner）(4) 批量 search_online 返回空（只用 `queries[0]` + PubMed 3-way AND + `minCitationCount` 永不放松）(5) table chunk 霸占结果（view 数量 22:1 不对称 + BM25 短文档偏好）。原始反馈: `citemine_feedback.md` | 2026-05-11 |

## 性能 / 质量优化

| 文档 | 内容 | 日期 |
|------|------|------|
| [**7 月后提交审查**](./2026-10-21-post-july-commit-review.md) | 141 个提交（10-16～10-21 为主）逐模块审查 + 隔离实测。P0：本地 PDF 提取升级 25/50 整篇失败、1000 词门槛对中文系统性偏差（纯中文 8,534 字计 288 词）；P1：DR 每次 search_library 重排、10K 字符数据库指南进全部 DR 角色；P2：旧向量库重建前新入库论文被整篇回滚（重建要求本身正确：7 月默认配置向量 21/24 挂错段落）、ES 实验残留与未启用功能。向量错配修复与证据资格过滤实测为净改进。 | 2026-10-21 |
| [检索反馈学习与 ASReview 主动学习调研](./2026-10-20-feedback-learning-asreview.md) | 11-08 用户放弃该方向（见 `docs/plans/abandoned.md`）；原：用户已确认后续开发方向。固定源码分析 TF-IDF/SVM、类别权重、主动选样和神经表示；公开数据机制复现；CiteMine 课题标签、快搜/DR/MCP 排序与缓存接入、无 Python 生产方案及评价边界。附[开发追踪](../plans/2026-10-20-feedback-learning-roadmap.md)。 | 2026-10-20 |
| [重排模型官方资料汇编](./2026-10-18-reranker-model-source-survey.md) | Qwen、Voyage 3、Cohere 4、Jina v3.5 等；长度、费用、许可证、Mac/ES 接入资料和 9 篇论文入口。仅收集资料，未测试或切换模型。 | 2026-10-18 |
| [性能审计发现](./2026-04-01-performance-audit-findings.md) | Claude + Codex 双审计原始发现 | 2026-04-01 |
| [统一性能排名](./2026-04-01-unified-performance-ranking.md) | 42 条发现合并排序，25 条已实施 | 2026-04-01 |
| [Codex 性能审查](./2026-04-01-codex-performance-review.md) | Codex CLI 审查 11 条发现 | 2026-04-01 |
| [Online 搜索竞品速度分析](./2026-04-15-online-search-competitive-analysis.md) | Online 搜索 60-276s，SLO 目标 ≤60s，竞品速度对比，Browser Download 方案 | 2026-04-15 |
| [Pipeline 性能分析](./2026-04-22-pipeline-performance-analysis.md) | Pipeline Tracing 实测数据：5 PID 瀑布图分析，Local/Online/Hybrid 各阶段耗时 | 2026-04-22 |
| [SciHub DDoS-Guard 与 Acquisition 优化](./2026-04-23-scihub-ddos-guard-and-acquisition-optimization.md) | SciHub 镜像轮转 + 并发优化 + timeout 调优 | 2026-04-23 |
| [**Reranker 分数区分度问题**](./2026-04-23-reranker-score-discrimination.md) | Qwen3-Reranker-0.6B→8B 切换，`minRerankScore` 阈值，Local 58s→7s 全链路优化 | 2026-04-23 |
| [**DR 质量回归调查**](./2026-05-12-dr-quality-regression-investigation.md) | 05-12 E2E 测试 27 refs（历史 60-84）根因分析：library 48→历史 138-323 / R15 引文集中度 40% / revision all-or-nothing fallback / handoff 泄漏 / 空 section。13 次历史 run 对比 + 6 项修法建议 | 2026-05-12 |
| [**DR Cache 优化编年史**](./2026-06-01-cache-optimization-chronicle.md) | **从"20万 token 没缓存"到"600 token 放错了位置"——7 轮调查跨 66 天的完整回顾**。认知层→机制层→策略层→机制层→数据层→管线层→排列层。成本 ¥7→¥1.2（-83%），cache hit 40%→82%。含全部 session/文档/commit 索引 | 2026-06-01 |
| [**Writer Prefix Cache 排列优化**](./2026-05-30-writer-prefix-cache-reorder.md) | 性能审计 P1-1 修复。Writer 跨 section O(n²) prose 重发 + `[done]` 标记每节翻转截断缓存 + previousSectionText 排序错误。去 `[done]` + 重排字段顺序 → cache-cold 从 ~25K 降到 ~600 token/section。同时 topK 10→5。Cache 优化链第 7 轮（03-25→05-30） | 2026-05-30 |
| [**injectTodoReminder Mutation 修复**](./2026-04-28-inject-todo-reminder-cache-fix.md) | 一行修复，成本 -83%。`injectTodoReminder` 在 messages 中间原地修改破坏 DeepSeek prefix cache（注释写 "for prefix cache stability"，效果完全相反）。cache hit 40%→81.5%，¥7→¥1.2。产出教训 #50-54。含修复前后代码对比 + 同 session handoff 泄露修复 | 2026-04-28 |
| [**DR Cache Hit Rate 排查**](./2026-04-30-cache-hit-rate-investigation.md) | 从 80% 到发现 Chunk 切分 Bug（前置：injectTodoReminder 修复）。Anthropic vs DeepSeek prefix cache 机制对比。~80% 中 5-8% 是架构性上限（tool result 体积），7-10% 来自 HTML 管线巨型 chunk（最大 148K tokens）。修复计划写入 pipeline-post-processing-unification | 2026-04-30 |
| [**LanceDB 存储压缩调研**](./2026-04-30-lancedb-storage-compression.md) | data/lancedb/ ~1.7GB（~1800 篇）。核心发现：**量化只压缩索引不压缩存储**（Lance 格式始终保留 float32 原始向量）。IVF_HNSW_SQ 当前方案已是合理选择。1.5GB 来自 Lance 版本碎片（append-only），`table.optimize()` compaction 可回收。**10-31 复核（Session 2）**：4096 维下大头是原始向量（1.94 / 2.5 GB），碎片已不是问题；float16 实测无损、可减半；截断降维等价于 API 低维输出，但 1024 维前 50 名变 16%；`optimize()` 每次追加永不合并的增量索引段并挡住碎片合并；升级 0.40 实测会丢弃旧向量索引（启动时自动重建可自愈），打包要排除新增的可选依赖；全部暂缓到 Lance 15 | 2026-04-30 / 10-31 |

## PDF 提取 / OCR

| 文档 | 内容 | 日期 |
|------|------|------|
| [PDF 提取 Benchmark](./2026-03-25-pdf-extraction-benchmark.md) | MuPDF/PyMuPDF/Marker/Docling/MinerU 横评 | 2026-03-25 |
| [本地 vs 在线 OCR 评估](./2026-03-25-local-vs-online-ocr-evaluation.md) | 本地 OCR 方案对比 | 2026-03-25 |
| [最终 PDF 提取评估](./2026-03-26-final-pdf-extraction-evaluation.md) | MuPDF + DocLayout-YOLO 方案确定 | 2026-03-26 |
| [本地 OCR 模型调研](./2026-03-28-local-ocr-model-survey.md) | DocLayout-YOLO / SLANet / TATR 等模型 | 2026-03-28 |
| [Phase 1 验证结果](./2026-03-25-phase1-validation-results.md) | 402 篇 PDF 提取验证 | 2026-03-25 |
| [PDF 提取管线性能审查](./2026-05-07-pdf-extraction-performance-review.md) | native addon 性能审计：PNG round trip 是最大瓶颈（8-20ms/page），建议 raw RGB API 直传。11 页论文预计节省 100-250ms | 2026-05-07 |
| [PDF 提取管线性能复审](./2026-05-07-pdf-extraction-performance-rereview.md) | raw RGB + NCNN resize 优化后复审。PNG round trip 已修复。新问题：pageCache 保留全页 RGB buffer（5-9MB/page），20 页论文峰值 100-180MB。建议逐页释放 | 2026-05-07 |
| [liteparse 评估 + docext 定位校准](./2026-06-06-liteparse-evaluation.md) | **不跟进**。liteparse（LlamaParse 云引擎开源版，Rust+PDFium+grid projection）同赛道非独占，壁垒维度（表格/语义布局/图）主动做减法。四条判断：(1) Lightpanda 模式不跟进；(2) 约束框对称——其 ❌ 是"主动不做"非"做不到"，docext 占的是它故意不进的格子；(3) **叙事校准——docext 是"约束框内帕累托最优"不是"绝对最全面"**（MinerU/Docling 做公式更全，别吹"没人比我细"）；(4) 商业镜像——liteparse 开地板卖天花板（闸门=算法秘密，脆弱），CiteMine 开天花板卖运营（闸门=运营服务，耐久）。附：PPV3 有 Global Pointer 阅读顺序输出但 docext 用 MuPDF 行级排序更优 | 2026-06-06 |
| [非证据段落识别：版面信号 + 轻量分类器](./2026-11-10-evidence-classifier-research.md) | **已实施（11-10），见 §9 末与归档「检索与查询」**：版面标签直接删、规则只留二值不变量、分类器入库 0.95 / 检索 0.828 两道。调研时：gold-1 共 780 段（用户 205 段，其余由 Haiku 盲标，与用户一致率 98%）：能进检索的段落约 15% 不是证据，PDF 第 1 页 54%、末尾 81%、其余页 22%、HTML 4%；被过滤掉的段落里 24% 是真证据。大头是 PPV3 已认出、但被映射成 Text 的 `reference_content` / `aside_text` / 第 1 页脚注（05-07 前提漂移）。剩余的作者单位、版权、声明类交给纯 TS n-gram + 结构特征的线性分类器，阈值用 Neyman-Pearson 定。GROBID / I-VILA / 零样本 / 查询时编码器不采用。金标集 gold-1 共 780 段，工具 `scripts/label-evidence.ts` | 2026-11-10 |
| [OCR、文档解析与表格结构模型复查（2026-11）](./2026-11-10-ocr-and-table-models.md) | **调研完成，待讨论**。用户纠正：数字版 PDF 文字层并不都无损。实测无文字层只占 0.1%，但 21% 的论文有缺字（多为负号、μ、± 等符号），另有少量带劣质隐藏 OCR 层的老论文。推荐先做文字层质量检测，只对坏区域做 OCR 兜底（SiliconFlow 上免费的 PaddleOCR-VL-1.5 用的正是 PPV3 版面，或本地 PP-OCRv6 tiny），替换必须记录文字来源。表格方面没有模型被证明在换行单元格上胜过 TATR，先查清多出的行从何而来，再试 PubTables-v2 微调或单元格检测器做第二意见 | 2026-11-10 |
| [PP-OCRv6 评估 + 扫描件本地化可行性实测](./2026-06-17-ppocrv6-evaluation.md) | **维持现有方案不变（不集成 v6）**。PP-OCRv6（百度 2026-06-11，纯 det+rec，medium 34.5M 为最大档，印刷 91-94%，无版面/表格/公式，内部 benchmark）。**数字版**：MuPDF 直读无损 100%+零推理，OCR 无价值。**扫描版**：实测把 v6 接进 docext pipeline（PPV3+read_order+v6+TATR）**与 MinerU 同量级**——纯文本 OHR-Bench GT 96.3% vs 87.0%（学术 prose 96.7 vs 82.6，PPV3 版面过滤增值），含表格 81.6% vs 80.5%；GPU 1.55s/页。技术可行但扫描件低频(~5%)+真实工程投入(C++ rec+暴露 read_order 第7列+表格 cell 调优+134MB+重编译)+密集表格未超 MinerU+前端优先 → 成本/收益不成立。**集成路线图已记录**（§5），待"扫描件成痛点/建 docext OCR API 服务/硬离线约束"再启动。关键发现：addon.cpp 丢弃了 PPV3 输出的 read_order 第 7 列（扫描件排序只需多读一列）| 2026-06-17 |

## 技术选型

| 文档 | 结论 | 日期 |
|------|------|------|
| [前端技术选型](../plans/2026-03-18-frontend-preliminary.md) | React 19 + Vite + shadcn/ui + Tailwind v4 + Zustand，布局在 `frontend/`，待功能/版面/样式设计 | 2026-03-18 |
| [Embedding/Reranker Provider 调研](../plans/2026-03-18-embedding-reranker-provider-research.md) | connection + model 注册表模式，VLLMMessagesEmbedding + VLLMScoreReranker + OpenAICompatible 三实现 | 2026-03-18 |
| [Agent Context Management](./2026-03-25-agent-context-management.md) | 业界方案对比（Anthropic/OpenAI/Vercel/LangChain/Factory），分层压缩方案：tool-aware 压缩 → sliding window → Gemini cache → LLM 摘要 | 2026-03-25 |
| [DR Agent 行为优化](./2026-03-25-dr-agent-behavior-optimization.md) | Agent 行为模式分析 + Anthropic/LangChain/Step-DR 搜索策略调研，P0-P5 改进方案（prompt 重写、search 上限、重复检测） | 2026-03-25 |
| [Agent Todo/Planning 系统调研](./2026-03-27-agent-todo-planning-systems.md) | 8 个产品（Claude Code/OpenHands/LangChain/Cursor/Windsurf/Magentic-One/SWE-Agent/Aider）+ 6 篇论文的 todo/plan 机制对比，含 DR P3 设计修订建议 | 2026-03-27 |
| [RAG 文本分割策略调研](./2026-03-29-chunking-strategy-survey.md) | Vectara NAACL 证明 semantic chunking ROI 不值得；最高 ROI 方案：Contextual Chunk Headers（+27.9%）+ 句子边界对齐 + HTML 段落级分割 | 2026-03-29 |
| [PageIndex 无向量 RAG 技术分析](./2026-04-03-pageindex-vectorless-rag-analysis.md) | VectifyAI 开源框架（23.7k ★），层次化树索引 + LLM 推理替代向量检索。Mafin 2.5 在 FinanceBench 达 98.7%，但**仅限单篇长文档**——多文档退化为 FAISS。不适用 CiteMine 核心管线（多文档段落级检索），但验证了 structure-aware 分割 + reranker 推理检索方向的正确性。CCH 是待实施的低成本桥接方案。 | 2026-04-03 |
| [学术 Agent 系统与 Benchmark 调研](./2026-03-29-academic-agent-benchmark-survey.md) | PaperQA/PaperQA2/Patience/Aviary 技术路线对比 + LitQA2/LAB-Bench/PubMedQA benchmark 评测计划 | 2026-03-29 |
| [单文件打包方案调研](./2026-04-01-single-executable-packaging.md) | Node.js SEA（25.5 `--build-sea`）可嵌入 native addon 作为 assets，**技术可行**。Deno/Bun 不可用。推荐路径：esbuild bundle → Docker（云）→ SEA（桌面）。7 个 native 依赖可瘦身到 2-3 个（lancedb + impit + patchright 可选）。 | 2026-04-01 |
| [**Bun 1.3.12 运行时兼容性实测**](./2026-04-17-bun-runtime-compatibility.md) | **修正 04-01 结论**：Bun 不再是硬性阻断。5/7 native addon 通过（lancedb/impit/mupdf/sharp/bun:sqlite），bun:sqlite + Drizzle 9/9 测试通过。Bun.WebView 通过 `--remote-debugging-port` 绕过 Windows 弹窗。`backend.path` + `BUN_CHROME_PATH` 有 Windows bug。**当前决策：不迁移**（前端优先 + 收益有限），结论存档待未来评估。 | 2026-04-17 |
| [文档后处理算法深度调研](./2026-04-01-document-post-processing-algorithms.md) | **跨库算法提取**：MinerU/Marker/Docling/GROBID/MuPDF/Poppler 的段落合并、阅读顺序、去连字符、跨页续接算法。含 XY-Cut++ 论文解析、Docstrum 启发式、Freiburg 去连字符三层算法。Rust 生态评估（napi-rs + pdf_oxide + xycut-plus-plus + oar-ocr）。结论：TypeScript 后处理优先（段落合并 5 信号 + 去连字符 3 层 + 跨页续接），Rust addon 作为 Phase 4 统一方案。 | 2026-04-01 |
| [RAG Chunk Quality & Provenance 调研](./2026-04-01-rag-chunk-quality-survey.md) | paper-qa/LlamaIndex/LangChain/Docling/Unstructured/Chonkie/RAGFlow 的短文本过滤、跨 view 去重、分块策略、页码追踪。结论：无库有完美段落合并，CiteMine 多 view 架构已是业界做法，需加最小 chunk 长度（text:50/table:20） | 2026-04-01 |
| [BabelDOC 架构分析](./2026-04-01-babeldoc-architecture-analysis.md) | **BabelDOC 源码级分析**：ParagraphFinder（R-tree 字符分组→行→段落）、DetectScannedFile（SSIM 比较）、IL 数据模型。**Node.js 生态无等价实现**（pdf2json/unpdf/LibPDF 均无段落检测）。CiteMine MuPDF+ParaSplit 在 Node.js 中独一无二。结论：born-digital 用 MuPDF 直接提取，scanned 扔在线 OCR。 | 2026-04-01 |
| [答案复制与导出（PDF / Word）](./2026-10-26-answer-copy-and-export.md) | 竞品主流一键导出 Word/PDF 含参考文献；复制应双写 text/plain(Markdown)+text/html（claude.ai 同做法），图另给"复制 PNG"；约束内 PDF 只有打印视图零体积矢量中文（需对话框，Electron printToPDF 后一键），一键 PDF 要带 8MB+ CJK 字体；Word 用 `docx` + `docx/html` 一键、与 PDF 共用一份导出 HTML。待讨论 | 2026-10-26 |

## 用户调研

| 文档 | 内容 | 日期 |
|------|------|------|
| [社媒痛点调研](./2026-04-14-social-media-pain-point-research.md) | 小红书/知乎/Reddit 学术 AI 痛点，引用幻觉三层模型 | 2026-04-14 |

## 搜索源评估

| 文档 | 内容 | 日期 |
|------|------|------|
| [Google Scholar 自动化调查](./2026-04-15-google-scholar-investigation.md) | 所有方案不可靠（JS 渲染 + reCAPTCHA），边际价值低，代码保留但禁用 | 2026-04-15 |
| [Provider 插件化架构](./2026-04-01-provider-plugin-architecture.md) | 高级 provider 独立包/仓库（法律隔离），核心代码单仓库 | 2026-04-01 |

## 全文获取与浏览器下载

| 文档 | 内容 | 日期 |
|------|------|------|
| [**浏览器下载机构认证比较分析**](./2026-04-24-browser-download-comparative-analysis.md) | **10 个工具比较分析**：Zotero/EndNote Click/Mendeley/Paperpile/LibKey/Lean Library/Unpaywall/Google Scholar/Sci-Hub/OpenClaw。4 种架构模式：EZProxy URL 重写、DOI→Holdings API、浏览器 Session Piggybacking、CDP Relay。推荐：Phase 1 EZProxy 集成 → Phase 2 CDP Relay 扩展 → Phase 3 完整 Connector。Chrome Web Store 政策分析（机构授权访问 = 合规）。 | 2026-04-24 |
| [**浏览器下载技术方案对比**](./2026-04-24-browser-download-technical-options.md) | **6 种技术方案深度对比**：Chrome Extension + HTTP / CDP / Native Messaging / Local Proxy / Cookie 提取 / Browser Profile 复制。Chrome 136+ breaking change 导致 CDP 方案失效。Cookie 提取等同于 malware 技术禁用。**推荐 Extension + HTTP（Zotero 模式）**，MV3 完全兼容，跨浏览器。 | 2026-04-24 |
| [**Browser Download 设计文档 ↗**](../plans/2026-04-24-browser-download-design.md) | **架构设计 + PoC 验证完成**。核心抽象：Extension = session-agnostic 浏览器借用通道。PoC 5 轮迭代，7 出版商 PDF 测试覆盖 5/7（Nature/Springer/Wiley 经 WebVPN + ACS/RSC 直连 OA）。技术栈：MV3 Extension + WebSocket + DNR 注入 Referer + 指数退避重试。速率控制 opt-in。~~Elsevier/T&F 因 Akamai/CF bot detection 短期搁置。~~ Elsevier 已突破，见下。| 2026-04-24 |
| [**Elsevier ScienceDirect 浏览器扩展 PDF 下载**](./2026-05-17-browser-extension-elsevier-handoff.md) | **已解决（2026-05-17）**。8 种方法失败后找到根因：裸 PDF URL 触发 Akamai IP 封禁，必须从页面 DOM 提取带 `md5+pid` session token 的 authenticated URL。最终方案：Zotero Connector 代码直接移植（content script 提取 URL → SW fetch + cookie 注入 → popup DNR 拦截）。冷启动 28s 完成。含完整 Zotero 源码链路分析 + 9 次失败记录。 | 2026-05-17 |
| [**scansci-pdf 可借鉴清单**](./2026-05-05-scansci-pdf-borrowing-list.md) | Python MCP server（13+ 数据源并行竞速下载 PDF）。不引入依赖，移植设计思路：**并行竞速 > 串行 fallback**、19 域名轮换、DOI prefix→publisher 映射表（25 条可合并）、LibGen/Z-Library/Anna's Archive 源。Apache 2.0 | 2026-05-05 |

## 产品反思

| 文档 | 内容 | 日期 |
|------|------|------|
| [深度 vs 广度反思](./2026-04-06-depth-vs-breadth-reflections.md) | 调研首要价值是确认方向，深度优于广度 | 2026-04-06 |
| [**论文结构化拆解需求分析**](./2026-05-01-structured-paper-parsing-analysis.md) | 结构化拆解（ReadPaper/Elicit 模式）不做——1M LLM 已商品化单篇理解，schema-first 覆盖面窄（仅 systematic review）。CiteMine 做叙事综述（query-first），表格对比已由 prompt 驱动实现。实测验证：CRISPR 递送对比查询 Local 23s / Online 49s | 2026-05-01 |

## 产品战略

| 文档 | 内容 | 日期 |
|------|------|------|
| [产品路线图](../plans/2026-03-21-product-roadmap.md) | ~~商业模式（Open Core + ML API）、定价策略~~ — **废弃**，成本估算和用户画像仍可参考 | 2026-03-21 |
| [Cloud-First 战略转向](../plans/2026-03-29-cloud-first-strategy-pivot.md) | ~~摩擦转化漏斗~~ — **废弃**；技术架构 + 部署方案 **2026-04-10 恢复参考** | 2026-03-29 |
| [**战略转向：纯开源 + 自用驱动**](./2026-04-09-strategic-pivot-open-source.md) | 推翻 Cloud/Open Core/商业化全部策略。纯开源，药学垂直，自用驱动。含完整推理链和商业可行性调研数据。**→ 2026-04-10 部分修正** | 2026-04-09 |
| [**商业模式修正：代码开源、服务分层**](./2026-04-10-commercial-model-revision.md) | 修正 4/9 纯开源决策。核心代码仍开源，高级 provider + 期刊数据闭源（法律隔离 + 维护成本 + 策展数据）。全文获取对批量流程有真实价值（非伪需求）。开源版含 OA provider（arXiv/PMC）。托管服务 = 未来商业路径。AI 产品经济学分析（边际成本不趋零）。触发：Poke vs OpenClaw 对比。 | 2026-04-10 |
| [**代码保护与分发策略**](./2026-04-24-code-protection-and-distribution-strategy.md) | **TS 骨架 + Rust 核心模块架构**。检索管线（RRF/ChunkFilter/blending ~400 行纯函数）+ OCR 管线（ort/mupdf-rs/image）+ 文本处理迁移 Rust napi-rs .node。三层保护：L1 Rust strip+LTO（核心算法）、L2 V8 bytecode + JS 标准混淆（Provider）、L3 AES 加密（prompts/数据）。VMProtect 对 CiteMine 不必要（无激活逻辑）。初期零成本。本地优先 + 服务端卖 API。调研含 JS 混淆/V8 bytecode/Electron 防护/VMProtect/Rust ONNX 生态全景。 | 2026-04-24 |
| [MioSub 验证的 GTM 方法论](./2026-03-31-miosub-gtm-methodology.md) | **MioSub 实战经验沉淀**：需求识别（领域浸泡 vs 信息检索）、造词品牌策略、GitHub Topic 矩阵 SEO、Landing Page 痛点叙事、开源先行 GTM、真需求 vs 伪需求流量特征、人与 AI 分工模型。含 CiteMine GTM Checklist。 | 2026-03-31 |
| [工程哲学与开源竞争壁垒](./2026-04-02-engineering-philosophy-and-competitive-moat.md) | **综合战略讨论沉淀**：TS 约束交集分析（为什么只有 TS）、eslint/tsc 严格度 vs Rust 对比、AI 开发工作流方法论（知识萃取循环 + research-driven-design）、文档体系作为竞争壁垒（Kerckhoffs 原则）、Claude Code 泄露事件分析、OCR 管线约束驱动决策、第一原则普适性验证 | 2026-04-02 |
| [**反检测浏览器评测：Obscura/Lightpanda/Camoufox**](./2026-04-25-anti-detect-browser-evaluation.md) | **3 个反检测浏览器 × 14 站点 × 5 客户端实测矩阵**。学术站（T&F/Wiley/SD）+ 新闻站（NYT/WSJ/Verge）+ 高难通用站（Amazon/Booking/Airbnb/LinkedIn/Zillow/G2）。Camofox 独占 DataDome+CF Bot Mgmt 中等档（Booking/NYT/WSJ/G2），Patchright 等也过不去；T&F/Wiley CF Turnstile + PerimeterX 全员阵亡。Obscura/Lightpanda 纯造轮子（fetch 能拿的它能拿，fetch 不能拿的它也不能拿）。三个项目全部不入 CiteMine（学术主战场是 CF Turnstile+机构鉴权，浏览器内核解决不了）。**提炼"能力矩阵判断法"作为通用流程**：列已有方案 × 场景维度，候选项目放进矩阵看是否独占某格——独占则有理由存在，非独占即造轮子。 | 2026-04-25 |
| [**CloakBrowser 评测：Chromium C++ 级反指纹**](./2026-05-11-cloakbrowser-evaluation.md) | **修正 04-25 结论**：CloakBrowser（Chromium 146, 57 个 C++ 源码级补丁）**首次突破 T&F + Wiley CF Turnstile**——04-25 全员阵亡的两个痛点出版商。T&F ~3s 即过，Wiley ~15s CF 自动解。ScienceDirect 仍不过（Interactive Challenge）。能力矩阵独占两格（T&F+Wiley 自动化 bypass），通过伪需求三问。535MB 闭源二进制 + 单维护者是风险。建议定位：Browser Extension 之前的增强型 fallback，不替代 Extension 路线图。 | 2026-05-11 |

---

## 已调研项目完整清单

> 后续调研新项目前先查此表，避免重复。截至 2026-05-12 共调研 **90+ 项目**。

### 代码级深研（21 个）

> 📌 **一句话结论**分两部分：CiteMine 参考价值 + **🔬 个人科研参考**（实验设计/写作/方法论等）

| 项目 | GitHub | ★ | 调研文档 | 一句话结论 |
|------|--------|---|---------|-----------|
| Asta PaperFinder | allenai/asta-paper-finder | — | [搜索与 Insights 调研](./2026-10-21-asta-search-insights-positioning.md) | 按条件筛选、相关段落引用扩展、逐篇依据与分类导航可借鉴；大规模预建索引是数据依赖。🔬 区分明确要求、推测偏好、材料不足和研究空白；保持 CiteMine 定位 |
| AI-Scientist-v2 | SakanaAI/AI-Scientist-v2 | 4K | [全景调研](./2026-03-30-open-source-landscape-survey.md) | Journal 树 + BFTS 实验搜索。🔬 自动化 ML 实验设计（4 阶段树搜索）、VLM 审稿、structured output 决策 |
| hermes-agent | NousResearch/hermes-agent | 18K | [全景调研](./2026-03-30-open-source-landscape-survey.md) | compaction 4 项改进可迁移。🔬 agent context 管理最佳实践（cheap pre-pass + iterative summary） |
| AI-Researcher | HKUDS/AI-Researcher | 5K | [全景调研](./2026-03-30-open-source-landscape-survey.md) | fn_call_converter 降级适配。🔬 per-section LaTeX 论文写作模板（Introduction/Methodology/Related Work）、writing template style transfer |
| AutoResearchClaw | aiming-lab/AutoResearchClaw | 9.6K | [全景调研](./2026-03-30-open-source-landscape-survey.md) | 23 阶段状态机 + Gate/Rollback。🔬 **完整科研管线**（文献→假设→实验→分析→写作→同行评审→修改）、citation verification cascade（0.80/0.50 阈值）、diagnostic signal injection |
| ScholarAIO | scholAIO/ScholarAIO | 258 | [ScholarAIO 分析](./2026-04-02-scholaraio-competitive-analysis.md) | coding agent 知识基础设施，不同赛道 |
| PageIndex | VectifyAI/PageIndex | 23.7K | [PageIndex 分析](./2026-04-03-pageindex-vectorless-rag-analysis.md) | 层次化树索引，仅限单篇长文档 |
| DrugClaw | QSong-github/DrugClaw | 130 | [OpenClaw 调研](./2026-04-04-openclaw-ecosystem-survey.md) | **Tier S** — 57 pharma skills + evidence scoring。🔬 **药学全领域知识**：DTI 证据分级、ADR 五源（FAERS/SIDER/nSIDES/ADReCS/VigiAccess）、DDI PK/PD 机制分类、CPIC PGx 级别、drug repurposing 证据分层、毒理 4 源、药物本体（ATC/ChEBI/NDF-RT/RxNorm） |
| OriGene | GENTEL-lab/OriGene | 201 | [OpenClaw 调研](./2026-04-04-openclaw-ecosystem-survey.md) | deep research 管线 + tool selector。🔬 embedding-based 工具选择（23 种生物实体类型 → KG → 工具匹配） |
| OrigeneMCP | GENTEL-lab/OrigeneMCP | 35 | [OpenClaw 调研](./2026-04-04-openclaw-ecosystem-survey.md) | 470+ MCP tools。🔬 **生物医学 API 百科**：ClinicalTrials.gov v2（AREA 语法/嵌套路径）、ChEMBL（27 resource types）、PubChem（async polling/CAS 提取）、Open Targets（71 GraphQL tools/7 证据类型）、FDA label（155 tools 双向查询） |
| InnoClaw | SpectrAI-Initiative/InnoClaw | 369 | [OpenClaw 调研](./2026-04-04-openclaw-ecosystem-survey.md) | TS+Drizzle 架构最像 CiteMine。🔬 evidence honesty 5 检查、synthesizer claim 强度 4 级（Strong/Moderate/Weak/Unsupported）、6 不变量系统 |
| ResearchClaw | ymx10086/ResearchClaw | 238 | [OpenClaw 调研](./2026-04-04-openclaw-ecosystem-survey.md) | claim/evidence graph 数据模型。🔬 9 阶段研究工作流（文献→阅读→综合→假设→实验→分析→写作→评审→跟进）、11 种证据类型分类 |
| BioAgents | bio-xyz/BioAgents | 119 | [OpenClaw 调研](./2026-04-04-openclaw-ecosystem-survey.md) | discovery-evidence 分离。🔬 3 种研究模式（steering/semi-auto/fully-auto）、论文生成管线（discoveries→LaTeX+BibTeX） |
| AIAgents4Pharma | VirtualPatientEngine/AIAgents4Pharma | 75 | [OpenClaw 调研](./2026-04-04-openclaw-ecosystem-survey.md) | PrimeKG + PCST 子图提取。🔬 **知识图谱驱动药物发现**：PrimeKG 生物医学 KG + PCST 算法子图提取 + Milvus 向量检索 + SBML 生物模型模拟 |
| RD-Agent | microsoft/RD-Agent | 12.2K | [OpenClaw 调研](./2026-04-04-openclaw-ecosystem-survey.md) | MCTS 假设调度 + Trace DAG。🔬 **R&D 自动化循环**：propose→implement→evaluate、MCTS 假设空间搜索（把科研当搜索树问题）、CoSTEER 进化循环（知识库复用成功实现） |
| OpenLens AI | jarrycyx/openlens-ai | 258 | [OpenClaw 调研](./2026-04-04-openclaw-ecosystem-survey.md) | 文献综述浅。🔬 OpenHands 集成做代码沙箱执行 + VLM 图表评估循环 + 多节 LaTeX 论文自动生成 |
| ScienceClaw (beita) | beita6969/ScienceClaw | 558 | [OpenClaw 调研](./2026-04-04-openclaw-ecosystem-survey.md) | 100% prompt-based。🔬 **学术方法论百科**：搜索 fallback 链、rate limits、PICO 框架、MeSH 搜索技巧、ScholarEval 8 维评分、meta-analysis 解读（I² 异质性）、systematic review PRISMA 7 步、fact verification 6 级判定、203 个学科 skills |
| ScienceClaw (TaichuAI) | AgentTeam-TaichuAI/ScienceClaw | 398 | [OpenClaw 调研](./2026-04-04-openclaw-ecosystem-survey.md) | OpenClaw fork + 285 SKILL.md。🔬 **数据库查询百科**：ClinicalTrials.gov 字段路径、Open Targets 7 证据类型、ChEMBL pchembl_value、PubMed MeSH 子标题、KEGG 跨库转换、UniProt 双级质量 |
| Claude Code | anthropics/claude-code | — | [Claude Code 架构](./2026-04-01-claude-code-architecture-survey.md) | 三层 compaction + streaming tool exec |
| PaperQA2 | Future-House/paper-qa | — | [Benchmark 调研](./2026-03-29-academic-agent-benchmark-survey.md) | RCS 双输出 + citation traversal。🔬 假设驱动检索（Patience 系统）、RCS 上下文摘要+评分双输出、citation traversal 自动触发 |
| ASReview | asreview/asreview | — | [反馈学习调研](./2026-10-20-feedback-learning-asreview.md) | 课题内显式反馈驱动轻量排序；源码与公开数据复现完成，已列入后续开发方向，产品尚未接入 |
| BabelDOC | funstory-ai/BabelDOC | — | [BabelDOC 分析](./2026-04-01-babeldoc-architecture-analysis.md) | ParagraphFinder R-tree，Node.js 无等价实现 |
| DeepScientist | ResearAI/DeepScientist | 1.4K | [DeepScientist 分析](./2026-04-06-deepscientist-analysis.md) | ICLR 2026，Codex CLI harness。🔬 **最高质量科研 prompt**（8905 行/13 skills）：evidence-first 写作、outline-as-evidence-contract、3 Morandi 色板图表美学、Review≠Write≠Rebuttal 三分离、idea 评估（novelty+feasibility+defensibility）、experiment 设计、rebuttal 写作、finalization gate |
| Agentero | poco-ai/Agentero | 2.6K | [Agentero 与 Cool Papers 分析](./2026-11-18-agentero-coolpapers-competitor-scan.md) | Tauri+Rust 本地科研工作台（阅读/翻译/双链/LaTeX/ACP Agent 宿主），无检索引擎（无索引扫 `.md` 跳过 TeX、截 64KB），不同赛道且可挂 CiteMine MCP。🔬 S2 反向引用去均值 SPECTER2 单篇 `max-sim` + LOO p10 自校准；注意其内置 Yuyu Luo 的 `deep-research`/`idea-evaluator` 为 CC BY-NC-SA 4.0，禁拷文本 |

### 快扫 / 竞品矩阵（30 个）

| 项目 | 调研文档 | 一句话结论 |
|------|---------|-----------|
| AMiner | [AMiner 分析](./2026-03-24-aminer-competitive-analysis.md) | 1.3 亿论文库，安全极差 |
| Noah AI | [Noah AI 分析](./2026-03-30-noah-ai-competitive-analysis.md) | 药物管线 DB 是护城河 |
| Undermind | 竞品矩阵（待深研） | 头号竞品，付费全文 |
| Elicit | 竞品矩阵（待深研） | Synthesis 聚类功能 |
| Consensus | 竞品矩阵（待深研） | Consensus Meter 共识度量 |
| Google Scholar Labs | [方面拆解调研](./2026-11-01-evidence-aspect-decomposition.md) §4.3 | 每篇两条「标签: 一句话」，标签是信息需求但措辞每篇不同、无原文摘句；双主题题丢掉一个主题 |
| 秘塔AI | 竞品矩阵（待深研） | 中文学术搜索标杆 |
| ChatGPT Deep Research | 竞品矩阵 | 通用 DR 标杆，速度最慢 |
| Gemini Deep Research | 竞品矩阵 | 速度/质量平衡好 |
| Grok 3 Deep Search | 竞品矩阵 | 偶尔编造 |
| Perplexity Deep Search | 竞品矩阵 | 一般 |
| DeepSeek-R1 | 竞品矩阵 | 不稳定 |
| ScienceDirect AI | 竞品矩阵 | 含付费全文，一般 |
| Storm AI | 竞品矩阵 | 较详细 |
| 氢离子 (Ali-Doctor) | [氢离子分析](./2026-04-09-ali-doctor-competitive-analysis.md) | 阿里健康医学 AI，面向临床医生不面向研究者，中国版 UpToDate with AI |
| ReadPaper | 竞品矩阵（待调研） | 学术论文阅读+搜索 |
| Paper2Any | [全景调研](./2026-03-30-open-source-landscape-survey.md) | SAM3 + MinerU，赛道不同 |
| gstack | [全景调研](./2026-03-30-open-source-landscape-survey.md) | YC 总裁光环，SKILL.md |
| DeepTutor | [全景调研](./2026-03-30-open-source-landscape-survey.md) | 可组合 RAG，标准 |
| Idea2Paper | [全景调研](./2026-03-30-open-source-landscape-survey.md) | 三路召回 + 粗精排 |
| edict | [全景调研](./2026-03-30-open-source-landscape-survey.md) | Redis Streams 事件总线 |
| papersgpt-for-zotero | [全景调研](./2026-03-30-open-source-landscape-survey.md) | Zotero AI 插件 |
| OpenMAIC | [全景调研](./2026-03-30-open-source-landscape-survey.md) | 多 Agent 课堂模拟 |
| research-idea-explorer | [全景调研](./2026-03-30-open-source-landscape-survey.md) | 13 Provider（bioRxiv/SSRN 可参考）。🔬 **idea 评估框架**：7 字段强制结构（Object/Puzzle/Claim/Contrast/Evidence/Scope/Stakes）、6 种创意 persona、Gap 识别 5 类别、anchored review scoring |
| Idea2Paper | [全景调研](./2026-03-30-open-source-landscape-survey.md) | 三路召回 + 粗精排。🔬 anchored review scoring（相对比较而非任意 1-10 打分） |
| Paper2Any | [全景调研](./2026-03-30-open-source-landscape-survey.md) | SAM3 + MinerU。🔬 论文 → 图表/PPT/海报自动分解 |
| EvoScientist | [全景调研](./2026-03-30-open-source-landscape-survey.md) | 平庸 |
| scientify / ClawPhD / PaperFlow / claude-scientific-writer / research-superpower | [全景调研](./2026-03-30-open-source-landscape-survey.md) | 平庸 |
| Patience | [Benchmark 调研](./2026-03-29-academic-agent-benchmark-survey.md) | 🔬 **假设驱动检索**：生成 3 个竞争性答案假设→每个独立生成检索词→验证+多样化二次检索，LitQA2 精度 90.3%（超 PaperQA2 的 85.2%） |
| Aviary | [Benchmark 调研](./2026-03-29-academic-agent-benchmark-survey.md) | 5 环境 agent 评测框架 |
| Sciverse / SciBase | [Sciverse 快扫](./2026-11-10-sciverse-inkstone-competitor-scan.md) | Agent 数据层，3,071 万篇开放获取全文片段检索 + MCP；与 S2 snippet 同格，片段质量一般 |
| 书生·端砚 Intern InkStone | [Sciverse 快扫](./2026-11-10-sciverse-inkstone-competitor-scan.md) | 通用 AI4S 工作台；深度对话是快搜竞品，输在溯源只到 DOI / 网页 |
| 点石 DianShi | [Sciverse 快扫](./2026-11-10-sciverse-inkstone-competitor-scan.md) | 专利反应 / 逆合成 MCP，不在 CiteMine 定位内 |
| Paper Schema | [Sciverse 快扫](./2026-11-10-sciverse-inkstone-competitor-scan.md) | 论文预先结构化（仅 AI 会议论文）；改写有损、卡片当闸门，原理上不借鉴 |
| Cool Papers (`papers.cool`) | [Agentero 与 Cool Papers 分析](./2026-11-18-agentero-coolpapers-competitor-scan.md) | 苏剑林维护的 arXiv + 23 个 CS 顶会每日刷选站（标题摘要 BM25 + Kimi 单篇 6 问 FAQ，已下架 bioRxiv）；服务端闭源，非证据检索工具，不接 |

### 代码无价值但 prompt/领域知识已蒸馏的（6 个）

> 以下项目代码价值为零（纯 SKILL.md / prompt 集合），但领域知识已提取到 [蒸馏文档](./2026-04-05-domain-knowledge-distillation.md)。

| 项目 | GitHub | ★ | 🔬 个人科研参考价值 |
|------|--------|---|------------------|
| awesome-ai-research-writing | Leey21/awesome-ai-research-writing | 14.8K | **学术写作方法论**：Gopen & Swan 7 原则、AI 去味词汇黑名单（中英文）、Farquhar abstract 公式、reviewer 阅读优先级、图表美学 |
| LabClaw | wu-yc/LabClaw | 897 | **实验方法论百科**：证据层级 I-VII、RoB 2/ROBINS-I/GRADE 评估框架、统计检验决策树+效应量 benchmark、报告指南选择（CONSORT/STROBE/PRISMA 等 10 个）、拒稿 Top 8 原因、临床试验设计可行性 6 维评分、同行评审结构化流程 |
| MedgeClaw | xjtulyc/MedgeClaw | 927 | 临床研究方法论（与 LabClaw 互补） |
| Research-Paper-Writing-Skills | Master-cai/Research-Paper-Writing-Skills | 947 | **彭思达论文写作方法论**：Introduction 4 变体 + Pipeline 4 变体、Abstract 3 模板、paragraph 清晰度自检、claim-evidence 对齐、5 维拒稿标准 |
| lit-review (Bethww) | Bethww/lit-review | 7 | **文献综述写作**：argument-driven 核心理念、parenthetical citation 技法、journal tiering、过渡即论证、section 结构模板 |
| ClawBio | ClawBio/ClawBio | 580 | **生信方法论**：PGx 12 基因管线（CYP2D6/CYP2C19 等 × 51 药物 × 4 级推荐）、靶点验证 5 维评分（GO/NO_GO）、联邦基因组查询跨 9 DB、GWAS 证据加权 |

### 快扫后排除（1 个）

| 项目 | GitHub | ★ | 一句话结论 |
|------|--------|---|-----------|
| Deep-Research-skills | Weizhena/deep-research-skills | 684 | Claude Code/OpenCode/Codex 结构化调研 skill。item×field YAML 矩阵式填表 + Python 验证/报告生成。零代码零领域知识（纯 SKILL.md + 150 行 Python）。独占格子（batch resume + 字段覆盖率校验）是实现细节非核心能力；调研产出是扁平数据不是判断和推理链；Python 依赖违反约束。不安装不参考 |

### 已排除：不可燃垃圾（10 个，来自全景调研）

dzhng/deep-research (18K★, 230 行), Auto-research-in-sleep (4.8K★), awesome-prompt (1.2K★), Telos (1.3K★, danielmiessler 品牌), 及其他 6 个 — 零代码零领域知识

### 已排除：OpenClaw 生态不相关项目（~50 个，来自 OpenClaw 调研）

**Runtime 重写**（与 CiteMine 无关）：FastClaw, IronClaw, NemoClaw, PicoClaw, NanoBot (34.6K★), MicroClaw, EdgeClaw, PythonClaw, NullClaw, NanoClaw, ZeroClaw

**编排框架**：MetaClaw (3.5K★), ClawTeam (592★), OpenSpace (1.5K★), Clawith (2.5K★), TinyClaw (3.1K★), HiClaw (Alibaba), ClawX, ArgusBot

**湿实验/计算工具**（零文献检索，但部分有科研参考价值）：
- CRISPR-GPT (151★) — 🔬 CRISPR 实验设计（knockout/base editing/prime editing/sgRNA 选择）
- Virtual Lab (Stanford Zou group, 655★) — 🔬 多 agent 协作科研讨论（Nature 2025 nanobody design）
- Biomni (Stanford SNAP, 2.9K★) — 🔬 20+ 生物学子领域工具（pharmacology/genomics/cell biology）
- BioDiscoveryAgent (Stanford SNAP, 102★) — 🔬 bioRxiv 爬虫 + 文献综述→实验设计闭环
- AutoBA (224★), CellVoyager (191★), SpatialAgent (Genentech, 157★), MDCrow (234★), ChemGraph (Argonne, 89★), BioMaster (89★) — 纯计算工具

**太早期/太薄**：BioClaw (未确认), OmicsClaw (113★), MedClaw (57★), MolClaw (15★), DrugClaw-Rust (54★)

**CiteMine 参考有限但有科研价值**：
- OpenClaw-Medical-Skills (1.8K★) — **临床指南查询**（41 tools 跨 NICE/WHO/ADA/AHA/NCCN/CPIC——属于 Domain DB 路线图，论文+试验+指南三角验证）+ 🔬 Safety Signal Score 0-100、药物警戒 PRR/ROR
- EurekaClaw (648★) — 🔬 research 5 维评估（formal correctness 35%/novelty 25%/experimental 15%/depth 15%/citation 10%）、clean BaseTool 架构
- Dr. Claw (786★) — 🔬 100+ skills 研究工作区（Survey→Publication pipeline）、NIH/NSF/NSFC grant 评审模拟、Abstraction Ladder 构思法、differential-evidence reviewer persona
- ResearchClaw-syr (108★) — 🔬 **DNL 7-section 论文阅读框架**（Metadata/Why-read/CRGP/Figures/Experiments/Insights/Next-steps）、论文评分系统（质量 0-2 + 相关性 0-2）
- DATAGEN (1.6K★) — 🔬 PheroPath 信息素通信协议（agents 留"信息素"在文件上协调）
- CitationClaw (246★), DrClaw (154★, 微内核), OpenAGS (50★), SR-Scientist (36★, Symbolic Regression), STELLA (仅论文无代码), Prismer (946★, LaTeX + arXiv reader) — 参考有限

### 反爬 / 数据获取

- **S2 内部 API 逆向** — [`2026-04-27-s2-internal-api-reverse-engineering.md`](./2026-04-27-s2-internal-api-reverse-engineering.md)：S2 网页版 `/api/1/search` 完整逆向（29 字段/result + 聚合统计）。AWS WAF bandwidth challenge 纯 TS 求解（impit + Node.js crypto，~150ms）。根因：WAF 端点 `/inputs` 和 `/mp_verify` 缺浏览器 headers（`sec-ch-ua`/`sec-fetch-*`），非 TLS 指纹问题。参考 solver：xKiian/awswaf (310★) + jonathanyly/awswaf-solver-api (50★)
- **S2 内部 API 回归实验（恢复与复验）** — [`2026-07-23-s2-internal-api-revalidation-recovered.md`](./2026-07-23-s2-internal-api-revalidation-recovered.md)：从本地 Codex transport 日志恢复 07-23 丢失实验的脚本、三方库与原始输出。确认 `pytr` solver + `curl_cffi`/Go `tls-client` 无浏览器路径可行：直连异出口 `403`，切到浏览器代理出口后 `200`；07-24 持久化脚本顺序/fresh process `10/10`、小并发 `5/5` 成功
- **S2 Internal 正式 Provider** — [`../plans/2026-07-24-s2-internal-provider.md`](../plans/2026-07-24-s2-internal-provider.md)：第三个 S2 search provider `semantic_scholar_internal`。固定 `pytr` 算法适配为纯 TS，复用现有 `impit` + Node crypto，支持独立 HTTP/SOCKS proxy，零新增依赖且保持 SEA 单 exe；正式 registry adapter live `5/5`
- **反检测浏览器评测** — [`2026-04-25-anti-detect-browser-evaluation.md`](./2026-04-25-anti-detect-browser-evaluation.md)
- **CloakBrowser 评测** — [`2026-05-11-cloakbrowser-evaluation.md`](./2026-05-11-cloakbrowser-evaluation.md)：Chromium 146 + 57 C++ patch，**首次突破 T&F + Wiley CF Turnstile**。4750★，npm 包 drop-in Playwright。闭源二进制 535MB
- **scansci-pdf 借鉴** — [`2026-05-05-scansci-pdf-borrowing-list.md`](./2026-05-05-scansci-pdf-borrowing-list.md)：13+ 数据源并行竞速下载，19 域名轮换，DOI prefix 映射表。设计思路可移植，不引入依赖
- **scansci-pdf 二次调研** — [`2026-06-21-scansci-pdf-architecture-comparison.md`](./2026-06-21-scansci-pdf-architecture-comparison.md)：v1.6.1 完整架构对比，EMA 评分已实施，6 项待移植（Suspicious PDF / Sci-Hub 并行 / EuropePMC / S2 OA / 域名探测 / SciBban）
