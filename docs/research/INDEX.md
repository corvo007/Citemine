# 产品调研索引

竞品分析、技术选型、外部 API 评估、产品战略等调研报告存放于此目录。

## 竞品对比矩阵

| 产品 | 文献真实性 | 文献质量 | 检索数量 | 回答时间 | 详细度 | 使用额度 |
|------|-----------|---------|---------|---------|-------|---------|
| **Undermind** | 真实 | 高 | 高（含付费全文） | 几十至100+ | 5-8分钟 | 非常详细 | 免费 5次/月 |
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
| ReadPaper | 待调研 | 待调研 | 待调研 | 待调研 | 待调研 | 待调研 | 待调研 |

调研时关注：UI/UX 设计、交互流程、结果展示、引用溯源体验、进度反馈机制。

## 竞品深度调研

| 文档 | 内容 | 日期 |
|------|------|------|
| [AMiner 竞品分析](./2026-03-24-aminer-competitive-analysis.md) | 智谱旗下 AMiner，1.3亿论文库 + GLM-4.6，"沉思"与 Phase 8 直接竞争，溯源树引用可视化有创意，安全极差（D级） | 2026-03-24 |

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
| [Web of Science API 评估](./2026-03-25-wos-api-evaluation.md) | 不集成主力搜索源（50 req/day 免费额度不足，核心引用计数需付费，S2 已覆盖），API Key 备用 | 2026-03-25 |
| [领域数据库接入调研](./2026-03-30-domain-database-survey.md) | **综合报告**：监管（FDA/EMA/NMPA/Health Canada）+ 临床试验（ClinicalTrials.gov/ICTRP/EUCTR）+ 药理学（PubChem/ChEMBL/DrugBank/RxNorm/MeSH）共 20+ 数据源 API 评估，含跨库关联架构和分阶段接入建议 | 2026-03-30 |
| [生物医药数据库调研](./2026-03-29-biomedical-pharma-database-survey.md) | 子报告：10 个药学领域数据库 API 详细评估（DrugBank/ChEMBL/UniProt/KEGG/PubChem/RxNorm/MeSH/Cochrane/FAERS/Patents） | 2026-03-29 |

## 技术选型

| 文档 | 结论 | 日期 |
|------|------|------|
| [前端技术选型](../plans/2026-03-18-frontend-preliminary.md) | React 19 + Vite + shadcn/ui + Tailwind v4 + Zustand，布局在 `frontend/`，待功能/版面/样式设计 | 2026-03-18 |
| [Embedding/Reranker Provider 调研](../plans/2026-03-18-embedding-reranker-provider-research.md) | connection + model 注册表模式，VLLMMessagesEmbedding + VLLMScoreReranker + OpenAICompatible 三实现 | 2026-03-18 |
| [Agent Context Management](./2026-03-25-agent-context-management.md) | 业界方案对比（Anthropic/OpenAI/Vercel/LangChain/Factory），分层压缩方案：tool-aware 压缩 → sliding window → Gemini cache → LLM 摘要 | 2026-03-25 |
| [DR Agent 行为优化](./2026-03-25-dr-agent-behavior-optimization.md) | Agent 行为模式分析 + Anthropic/LangChain/Step-DR 搜索策略调研，P0-P5 改进方案（prompt 重写、search 上限、重复检测） | 2026-03-25 |
| [Agent Todo/Planning 系统调研](./2026-03-27-agent-todo-planning-systems.md) | 8 个产品（Claude Code/OpenHands/LangChain/Cursor/Windsurf/Magentic-One/SWE-Agent/Aider）+ 6 篇论文的 todo/plan 机制对比，含 DR P3 设计修订建议 | 2026-03-27 |
| [RAG 文本分割策略调研](./2026-03-29-chunking-strategy-survey.md) | Vectara NAACL 证明 semantic chunking ROI 不值得；最高 ROI 方案：Contextual Chunk Headers（+27.9%）+ 句子边界对齐 + HTML 段落级分割 | 2026-03-29 |
| [学术 Agent 系统与 Benchmark 调研](./2026-03-29-academic-agent-benchmark-survey.md) | PaperQA/PaperQA2/Patience/Aviary 技术路线对比 + LitQA2/LAB-Bench/PubMedQA benchmark 评测计划 | 2026-03-29 |

## 产品战略

| 文档 | 内容 | 日期 |
|------|------|------|
| [产品路线图](../plans/2026-03-21-product-roadmap.md) | 商业模式（Open Core + ML API）、定价策略、两条产品线、基础设施演进、获客渠道。**部分内容已被下文修正** | 2026-03-21 |
| [Cloud-First 战略转向](../plans/2026-03-29-cloud-first-strategy-pivot.md) | 从桌面端主力转向 Cloud-first，三仓库架构（core/providers-pro/cloud），provider 闭源保护，转化漏斗设计 | 2026-03-29 |
