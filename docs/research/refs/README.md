# 参考仓库索引

> 37 个 shallow clone，按使用场景分类。详细调研见 `docs/research/INDEX.md`。
> 知识蒸馏见 `docs/research/2026-04-05-domain-knowledge-distillation.md`（使用前请查阅原始文件确认）。
>
> **注意**：本文件只索引参考仓库。同目录下的 `hou-2021-*.md`、`pardi-2018-*.md`、`mitchell-2021-*.md`、`lazebnik-2002-*.md` 是 4 篇综述写作参考范文，不在本索引内，说明见 `docs/research/INDEX.md` 的「综述写作参考范文」一节。它们是 PDF 转换稿，标题层级不可信（已知：Mitchell 的参考文献被挂成 `###`、同一标题出现两次；Hou 的结论节混入参考文献），要判断层级须回到 PMC JATS 或出版商 PDF，见 `docs/plans/2026-12-02-dr-report-structure-contract.md` §2.2。

---

## 📝 论文写作

| Repo | 内容 | 最值得看的文件 |
|------|------|-------------|
| **DeepScientist/** | 最高质量科研 prompt（8905 行/13 skills）：evidence-first 写作、outline-as-evidence-contract、图表美学（3 Morandi 色板）、Review≠Write≠Rebuttal 三分离 | `src/skills/write/SKILL.md` (1315行), `src/skills/review/SKILL.md`, `src/skills/idea/SKILL.md` (1286行) |
| **Research-Paper-Writing-Skills/** | 彭思达论文写作方法论：Introduction 4 变体、Pipeline 4 变体、Abstract 3 模板、paragraph 清晰度自检 | `research-paper-writing/references/introduction.md`, `references/abstract.md`, `references/related-work.md` |
| **awesome-ai-research-writing/** | 学术写作综合：Gopen & Swan 7 原则、AI 去味词汇黑名单（中英文）、实验可视化 19 种图表分类 | `README.md` L390-480（去AI味）, L549-615（图表分类） |
| **lit-review/** | 文献综述专项：argument-driven 核心理念、parenthetical citation 技法、journal tiering、section 结构模板 | `lit-review/skill.md`（全文 301 行，都值得读） |
| **AI-Researcher/** | per-section LaTeX 写作（CS/AI 方向）、writing template style transfer（用真实论文片段做 few-shot） | `paper_agent/` 下各 section composer |

## 🔬 研究方法论

| Repo | 内容 | 最值得看的文件 |
|------|------|-------------|
| **AutoResearchClaw/** | 23 阶段完整科研管线（文献→假设→实验→分析→决策→写作→评审→修改→发表）、Gate/Rollback、citation verification cascade（0.80/0.50 阈值） | `researchclaw/pipeline/stages.py`, `literature/verify.py` |
| **ScienceClaw-beita/** | 学术方法论百科（203 skills）：搜索策略 fallback 链、PICO 框架、MeSH 技巧、ScholarEval 8 维评分、meta-analysis 解读、PRISMA 7 步、fact verification | `SCIENCE.md`（630行，核心），`skills/meta-analysis/SKILL.md`, `skills/systematic-review/SKILL.md`, `skills/pubmed-database/SKILL.md` |
| **research-idea-explorer/** | 选题方法论：idea 7 字段强制结构、6 种创意 persona（Anomaly Hunter/Assumption Breaker...）、Gap 5 类别识别 | 主 README 或 skill 定义文件 |
| **ResearchClaw-syr/** | DNL 7-section 论文阅读框架（Metadata/Why-read/CRGP/Figures/Experiments/Insights/Next-steps）、论文评分（质量 0-2 + 相关性 0-2） | Paper Reader skill 文件 |
| **RD-Agent/** | R&D 自动化循环（propose→implement→evaluate）、MCTS 假设空间搜索、Trace DAG 分支实验历史、CoSTEER 进化循环 | `rdagent/components/workflow/rd_loop.py`, `rdagent/components/proposal/` |
| **PaperQA2/** | 假设驱动检索（Patience）、RCS 上下文摘要+评分双输出、citation traversal 自动触发 | `paperqa/` 核心模块 |

## 💊 药学 / 生物医学

| Repo | 内容 | 最值得看的文件 |
|------|------|-------------|
| **DrugClaw/** | 药学全领域知识（57 skills/15 子领域）：DTI 证据 3 级、ADR 5 源、DDI PK/PD 分类、CPIC PGx、drug repurposing 分层、毒理 4 源、药物本体（ATC/ChEBI/NDF-RT/RxNorm）、evidence confidence scoring | `drugclaw/evidence.py`, `drugclaw/task_evidence_policy.py`, `skills/` 下各子目录 SKILL.md |
| **OrigeneMCP/** | 生物医学 API 百科（470+ MCP tools）：ClinicalTrials.gov v2（AREA 语法）、ChEMBL（27 resources）、PubChem（async polling）、Open Targets（71 GraphQL）、FDA label（155 tools 双向查询）、NCBI Datasets v2 | `tools/clinicaltrials/`, `tools/chembl/`, `tools/pubchem/`, `tools/tooluniverse/data/` |
| **ClawBio/** | 生信方法论：PGx 12 基因管线（31 SNPs → star allele → CPIC 推荐）、靶点验证 5 维评分（GO/NO_GO）、联邦基因组查询跨 9 DB、GWAS 证据加权 | `skills/pharmgx-reporter/SKILL.md`, `skills/target-validation-scorer/SKILL.md`, `skills/gwas-lookup/SKILL.md` |
| **OpenClaw-Medical-Skills/** | 临床指南查询（41 tools 跨 NICE/WHO/ADA/AHA/NCCN/CPIC）、Safety Signal Score 0-100、药物警戒 PRR/ROR、Network Pharmacology Score | `skills/tooluniverse-clinical-guidelines/SKILL.md`, `skills/tooluniverse-pharmacovigilance/SKILL.md` |
| **AIAgents4Pharma/** | 知识图谱药物发现：PrimeKG + PCST 子图提取 + Milvus 向量检索 + SBML 模拟 | `aiagents4pharma/talk2knowledgegraphs/`, `talk2scholars/` |
| **OriGene/** | deep research 管线 + embedding-based 工具选择（23 种生物实体类型 → KG → 工具匹配） | `src/local_deep_research/` |
| **CRISPR-GPT/** | CRISPR 实验设计（knockout/base editing/prime editing/off-target/sgRNA 选择） | `crisprgpt/` |

## 📊 实验与数据分析

| Repo | 内容 | 最值得看的文件 |
|------|------|-------------|
| **LabClaw/** | 实验方法论百科：证据层级 I-VII、统计检验决策树+效应量 benchmark、GRADE/RoB2/ROBINS-I、报告指南 10 个、临床试验可行性 6 维、同行评审流程、可重复性 checklist | `skills/general/statistical-analysis/SKILL.md`, `skills/general/peer-review/SKILL.md`, `skills/general/scientific-writing/SKILL.md` |
| **AI-Scientist-v2/** | 自动化 ML 实验设计：4 阶段树搜索（BFTS）、VLM 审稿、structured output 决策、20 轮引文收集 | 主代码 + `AgentManager` |
| **OpenLens-AI/** | 端到端研究自动化：文献综述→数据分析→实验代码→LaTeX 论文，OpenHands 沙箱执行 + VLM 图表评估 | `src/` 各 agent 模块 |
| **Virtual-Lab/** | 多 agent 协作科研讨论（Nature 2025 nanobody design），team meeting 模式 | Jupyter notebooks |
| **DATAGEN/** | 多 agent 数据分析：PheroPath 信息素通信（agents 留"信息素"在文件上协调）、8 specialized agents | `src/` |

## 🏗️ Agent 架构参考（仅工程价值）

| Repo | 内容 | 最值得看的文件 |
|------|------|-------------|
| **hermes-agent/** | context compaction 最佳实践：cheap pre-pass + tail token budget + proportional summary + iterative update | `ContextCompressor` 相关代码 |
| **InnoClaw/** | TS+Drizzle 架构最像 CiteMine：evidence honesty 5 检查、6 不变量系统、claim 强度 4 级 | `src/lib/deep-research/evidence-cards.ts`, `orchestrator.ts` |
| **ResearchClaw-ymx/** | claim/evidence graph 数据模型（11 种证据类型 + 双向链接 + artifact lineage）| `src/researchclaw/research/models.py` |
| **BioAgents/** | discovery-evidence 分离模型、3 种研究模式（steering/semi-auto/fully-auto）| `src/routes/deep-research/` |

## 📦 其他已 clone（参考价值有限）

| Repo | 一句话 |
|------|--------|
| DeepTutor/ | 可组合 RAG 教学系统（标准 RAG） |
| Dr-Claw/ | 研究 IDE（100+ skills），grant 评审模拟有参考价值 |
| EurekaClaw/ | research 5 维评估、clean BaseTool 架构 |
| Idea2Paper/ | anchored review scoring（相对比较而非任意打分） |
| MedgeClaw/ | 临床研究方法论（与 LabClaw 互补） |
| Paper2Any/ | 论文→图表/PPT/海报自动分解 |
| ScienceClaw-TaichuAI/ | 285 skills（数据库查询百科）——API 细节已蒸馏 |
| OpenMAIC/ | 多 Agent 课堂模拟 |
| Biomni/ | 20+ 生物学子领域工具 |
| BioDiscoveryAgent/ | bioRxiv 爬虫 + 文献→实验闭环 |
