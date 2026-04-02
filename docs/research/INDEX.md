# 产品调研索引

竞品分析、技术选型、外部 API 评估、产品战略等调研报告存放于此目录。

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
| ReadPaper | 待调研 | 待调研 | 待调研 | 待调研 | 待调研 | 待调研 | 待调研 |

调研时关注：UI/UX 设计、交互流程、结果展示、引用溯源体验、进度反馈机制。

## 竞品深度调研

| 文档 | 内容 | 日期 |
|------|------|------|
| [AMiner 竞品分析](./2026-03-24-aminer-competitive-analysis.md) | 智谱旗下 AMiner，1.3亿论文库 + GLM-4.6，"沉思"与 Phase 8 直接竞争，溯源树引用可视化有创意，安全极差（D级） | 2026-03-24 |
| [Noah AI 竞品深度分析](./2026-03-30-noah-ai-competitive-analysis.md) | 生物医药 AI 平台，Search 模式（PubMed 单源 3分钟）+ Agent 模式（多源 14 步 45 分钟）。专有药物管线 DB 是护城河。Plan-Sequence 参数化设计 + Self-Reflection fallback 值得借鉴。CiteMine 在全文段落级检索和证据溯源上有代际优势。 | 2026-03-30 |
| [ScholarAIO 竞品分析](./2026-04-02-scholaraio-competitive-analysis.md) | Python 开源学术工具（258 ★），定位"coding agent 知识基础设施"。26 个 agent skills + BERTopic + 引用图谱。检索仅 title+abstract 级——persistent notes / L1-L4 分层阅读都是弱检索补偿方案。不同赛道，威胁低。验证了 CiteMine 段落级检索的产品判断。 | 2026-04-02 |
| [开源学术 AI 工具全景调研](./2026-03-30-open-source-landscape-survey.md) | **30 个 GitHub 项目代码级审查**：4 个有真东西（AI-Scientist-v2/hermes-agent/AI-Researcher/AutoResearchClaw）、12 个不可燃垃圾（prompt 集合/空壳）。可迁移改进：P1 compaction 4 项细节优化（hermes-agent）、P2 DR Gate/Rollback 机制（AutoResearchClaw）、P3 bioRxiv/SSRN 搜索源扩展。行业趋势：LangChain 生态过时、prompt engineering 被 harness engineering 吸收、垂直 App 是唯一可持续路径。 | 2026-03-30 |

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
| [EPO OPS API 评估](./2026-03-30-epo-ops-api-evaluation.md) | EPO Open Patent Services v3.2 API 完整评估：OAuth2 认证、26 个 CQL 搜索字段、7 大服务端点、药学专利分类（A61K/A61P/C07D）、3.5GB/周免费额度、专利全文/家族/法律状态数据 | 2026-03-30 |
| [专利数据库接入调研](./2026-03-30-patent-database-survey.md) | **综合报告**：Lens.org（论文-专利双向桥梁，P0）、FDA Orange Book（药物→专利映射，P0）、EPO OPS（通用专利 API，P1）、USPTO PatentsView（美国专利，P2）、WIPO PATENTSCOPE（跳过）。含跨库关联架构和 Provider 设计 | 2026-03-30 |
| [专利-药学交叉关联调研](./2026-03-30-patent-pharma-linkage-survey.md) | 子报告：Orange Book 数据结构、NPL 引用解析策略（Lens vs PatCit vs Reliance on Science）、PTE/Para IV 数据源、CPC/IPC 药学分类体系 | 2026-03-30 |

## Agent 架构调研

| 文档 | 内容 | 日期 |
|------|------|------|
| [Claude Code 架构调研](./2026-04-01-claude-code-architecture-survey.md) | **Anthropic 官方 coding agent 源码级分析**：三层 compaction（micro/auto/snip，micro 因破坏 cache 不可借鉴）、streaming tool execution、fork cache sharing、coordinator mode、session memory。改进建议：P1 streaming tool exec + compaction 熔断器、P2 累积性 ID 注册表分离 + 摘要结构优化、P3 reactive compaction + 并行 Research Agent。 | 2026-04-01 |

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
| [文档后处理算法深度调研](./2026-04-01-document-post-processing-algorithms.md) | **跨库算法提取**：MinerU/Marker/Docling/GROBID/MuPDF/Poppler 的段落合并、阅读顺序、去连字符、跨页续接算法。含 XY-Cut++ 论文解析、Docstrum 启发式、Freiburg 去连字符三层算法。Rust 生态评估（napi-rs + pdf_oxide + xycut-plus-plus + oar-ocr）。结论：TypeScript 后处理优先（段落合并 5 信号 + 去连字符 3 层 + 跨页续接），Rust addon 作为 Phase 4 统一方案。 | 2026-04-01 |
| [RAG Chunk Quality & Provenance 调研](./2026-04-01-rag-chunk-quality-survey.md) | paper-qa/LlamaIndex/LangChain/Docling/Unstructured/Chonkie/RAGFlow 的短文本过滤、跨 view 去重、分块策略、页码追踪。结论：无库有完美段落合并，CiteMine 多 view 架构已是业界做法，需加最小 chunk 长度（text:50/table:20） | 2026-04-01 |
| [BabelDOC 架构分析](./2026-04-01-babeldoc-architecture-analysis.md) | **BabelDOC 源码级分析**：ParagraphFinder（R-tree 字符分组→行→段落）、DetectScannedFile（SSIM 比较）、IL 数据模型。**Node.js 生态无等价实现**（pdf2json/unpdf/LibPDF 均无段落检测）。CiteMine MuPDF+ParaSplit 在 Node.js 中独一无二。结论：born-digital 用 MuPDF 直接提取，scanned 扔在线 OCR。 | 2026-04-01 |

## 产品战略

| 文档 | 内容 | 日期 |
|------|------|------|
| [产品路线图](../plans/2026-03-21-product-roadmap.md) | 商业模式（Open Core + ML API）、定价策略、两条产品线、基础设施演进、获客渠道。**部分内容已被下文修正** | 2026-03-21 |
| [Cloud-First 战略转向](../plans/2026-03-29-cloud-first-strategy-pivot.md) | 从桌面端主力转向 Cloud-first，三仓库架构（core/providers-pro/cloud），provider 闭源保护，转化漏斗设计 | 2026-03-29 |
| [MioSub 验证的 GTM 方法论](./2026-03-31-miosub-gtm-methodology.md) | **MioSub 实战经验沉淀**：需求识别（领域浸泡 vs 信息检索）、造词品牌策略、GitHub Topic 矩阵 SEO、Landing Page 痛点叙事、开源先行 GTM、真需求 vs 伪需求流量特征、人与 AI 分工模型。含 CiteMine GTM Checklist。 | 2026-03-31 |
| [工程哲学与开源竞争壁垒](./2026-04-02-engineering-philosophy-and-competitive-moat.md) | **综合战略讨论沉淀**：TS 约束交集分析（为什么只有 TS）、eslint/tsc 严格度 vs Rust 对比、AI 开发工作流方法论（知识萃取循环 + research-driven-design）、文档体系作为竞争壁垒（Kerckhoffs 原则）、Claude Code 泄露事件分析、OCR 管线约束驱动决策、第一原则普适性验证 | 2026-04-02 |
