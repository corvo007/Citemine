# 学术 Agent 系统与 Benchmark 调研

> 日期：2026-03-29
> 目的：梳理学术文献检索 Agent 系统的技术路线 + 可用于 CiteMine 评测的 Benchmark

---

## 一、Agent 系统对比

### 1.1 PaperQA（原版）

- **论文**：[Retrieval-Augmented Generative Agent for Scientific Research](https://arxiv.org/abs/2312.07559)（2023-12）
- **团队**：Future-House（Andrew White 组）
- **架构**：3 工具 Agent Loop
  - **Search**：查 ArXiv/PubMed → 4000 字符重叠分块 → text-embedding-ada-002
  - **Gather Evidence**：MMR 向量检索 → LLM 相关性评分（1-10）+ 摘要
  - **Answer Question**：top 证据 + 模型自身知识（ask LLM）→ 综合回答
- **关键设计**：
  - Map-reduce 摘要：多源先摘要再合成，不是直接拼 chunk
  - 混合知识：检索证据 + 模型参数知识双通道
  - LLM 评分替代纯向量距离做相关性判断
- **性能**：LitQA 69.5%（匹配人类 66.8%），PubMedQA 86.3%（GPT-4 单独 57.9%）
- **成本**：~$0.18/题

### 1.2 PaperQA2

- **论文**：[Language agents achieve superhuman synthesis of scientific knowledge](https://arxiv.org/abs/2409.13740)（2024-09）
- **团队**：Future-House
- **架构升级**：
  - **Citation Traversal 工具**（新增）：高分证据（≥8）→ 自动爬取引用/被引 → 重叠度过滤
  - **RCS（Reranking and Contextual Summarization）**：LLM 对每个 chunk 生成摘要 + 0-10 相关性分 → token 从 ~2250/chunk 降到 200-400
  - **深度排序**：默认 RCS 深度 30（远超典型 RAG 的 3-5）
  - **Grobid 解析**：处理 section、citation、table 结构
- **LitQA2 Benchmark**（自建）：
  - 248 题多选，答案在论文正文（非摘要），可拒答
  - 评测指标：precision（回答了的准确率）、accuracy（总准确率）、recall（DOI 归因）
- **性能**：
  - LitQA2 精度 85.2%±1.1%（博士生 73.8%±9.6%），统计显著超越人类（t=3.49, p=0.0036）
  - 平均每题解析 14.5 篇论文，1.26 次搜索，0.46 次引用遍历
- **WikiCrow**（综述生成）：86.1% 引用精度（人类 Wikipedia 71.2%），仅 3.5% 无引用陈述（人类 13.6%）
- **ContraCrow**（矛盾检测）：每篇论文发现 2.34 个矛盾，70% 经人类验证
- **成本**：WikiCrow $4.48/篇，~491s

### 1.3 "Patience is All You Need"

- **论文**：[LLM-based agentic system for scientific literature review](https://arxiv.org/abs/2504.08752)（2025-04）
- **团队**：Recursion Pharmaceutical
- **核心亮点：纯 sparse retrieval，不用 dense embedding**
  - Elasticsearch BM25L 索引 PubMed（37M 条）+ PMC OA（5M 全文）
  - NER（HunFlair + TrendyGenes）提取基因/疾病实体
  - LLM 生成 must/should 关键词 + boost 权重
- **检索策略**：
  - **假设驱动检索**：生成 3 个竞争性假设答案 → 每个假设独立生成检索关键词
  - **Re-ranking**：~10K 字分块 + 250 字重叠 → BM25L + RRF（跨 3 个假设）
  - **验证与多样化**：Extended Chain-of-Verification — 提取 ~10 个关键陈述 → 转为验证问题 → 扩展检索
- **信息提取**：三阶段 — 逐篇摘要关键事实 → 跨篇去重 → CoT 生成最终答案
- **性能**：
  - LitQA2 精度 **90.3%**（PaperQA2 85.2%），准确率 60.4%（PaperQA2 66%）
  - 源论文召回率 61.7%（top 200），关键段落 83%（top 30 re-ranked chunks）
- **权衡**：精度更高但召回更保守（Claude 倾向拒答），耗时 10-30 分钟

### 1.4 Aviary

- **论文**：[Training language agents on challenging scientific tasks](https://arxiv.org/abs/2412.21154)（2024-12）
- **团队**：Future-House
- **核心贡献：把 agent 任务形式化为 Language Decision Processes（LDPs）**
  - LDP = POMDP 的语言空间变体：(𝒱, 𝒮, 𝒜, 𝒪, T, Z, R, γ)
  - Agent 实现为 Stochastic Computation Graphs（SCGs）
- **训练方法**：
  - **Behavior Cloning**：用 frontier LLM 生成高质量轨迹做监督学习
  - **Expert Iteration**：迭代式——采样 → 过滤成功轨迹 → fine-tune → 重复，额外 +14%（绝对值）
  - **Curriculum Learning**：按失败率加权采样任务
  - **推理时扩展**：majority voting（consensus@k）~+20 个百分点
- **5 个环境**：GSM8K、HotpotQA、PaperQA/LitQA2、SeqQA（分子克隆）、Protein Stability
- **关键结果**：
  - Llama-3.1-8B 经 EI 训练后在 SeqQA 上匹配 Claude 3.5 Sonnet，**推理成本 1/100**
  - LitQA2 上 Llama-3.1-8B + consensus@3 即超越此前最佳报告分数
- **对 CiteMine 的远期价值**：证明可以用小模型替代部分 frontier LLM 调用

---

## 二、Benchmark 汇总

### 2.1 LitQA2（推荐首选）

- **来源**：PaperQA2 论文，LAB-Bench 框架的子任务
- **规模**：248 题多选（公开 ~199 题，20% 私有测试集）
- **特点**：
  - 答案在论文**正文**而非摘要，需要全文检索
  - 含"Insufficient information"选项，允许拒答
  - 问题设计为"obscure intermediate findings from very recent papers"
  - 排除了能从其他来源回答的问题
- **评测指标**：precision、accuracy、recall（DOI 归因正确率）
- **竞品基线**：PaperQA2 精度 85.2%、Patience 精度 90.3%、人类博士生 73.8%
- **数据获取**：`pip install -e labbench` 或 HuggingFace `futurehouse/lab-bench`
- **适用性**：★★★★★ — 直接测试 CiteMine DR 的文献检索+回答能力

### 2.2 LAB-Bench（Language Agent Biology Benchmark）

- **来源**：[Future-House](https://github.com/Future-House/lab-bench)，[论文](https://arxiv.org/abs/2407.10362)
- **规模**：8 大类 30 子任务
- **子任务**：
  | 子任务 | 内容 | CiteMine 适用性 |
  |--------|------|----------------|
  | LitQA2 | 文献问答 | ★★★★★ |
  | DbQA | 数据库查询 | ★★☆ |
  | SuppQA | 补充材料查询 | ★★★ |
  | FigQA | 科学图表理解 | ★☆（需 VLM） |
  | TableQA | 科学表格理解 | ★★☆（需 VLM） |
  | ProtocolQA | 实验方案排错 | ☆ |
  | SeqQA | 生物序列操作 | ☆ |
  | Cloning | 分子克隆流程 | ☆ |
- **数据获取**：`pip install -e labbench`，Python 3.10+
- **Agent 接口**：实现 `agent_fn(input: AgentInput) -> str`，返回选项字母
- **适用性**：★★★☆ — LitQA2 + SuppQA 直接可用，其他需要专用工具

### 2.3 PubMedQA

- **来源**：独立 benchmark，[pubmedqa.github.io](https://pubmedqa.github.io/)
- **规模**：~1000 题（PQA-labeled 211 + PQA-artificial 更多）
- **特点**：
  - 生物医学 yes/no/maybe 三分类
  - 基于 PubMed 摘要回答
  - 相对简单，多数系统已能达 85%+
- **竞品基线**：PaperQA 86.3%，GPT-4 单独 57.9%
- **适用性**：★★☆ — 可作为 sanity check，但对 CiteMine 差异化价值不大（太简单，只需摘要）

### 2.4 OHR-Bench（已在计划中）

- **状态**：Phase 7 搁置中（`docs/plans/phase-7-ohr-bench.md`）
- **侧重**：OCR + 检索质量评测
- **适用性**：★★★ — 测试 CiteMine 的 OCR + chunk 检索管线

---

## 三、关键技术细节深挖

### 3.0.1 Patience 系统——假设驱动检索的完整流程

**查询扩展**：
1. NER Agent 用 HunFlair + TrendyGenes 从用户问题提取基因/疾病实体
2. LLM 生成结构化检索词：must（必须匹配）+ should（可选，带 boost 权重 LOW/MEDIUM/HIGH）
3. LLM 为每个非标识符 term 生成同义词（如 "knockdown" → "silencing", "gene silencing"）

**假设驱动检索（核心创新）**：
1. LLM 生成 3 个竞争性假设答案（即使可能不正确），每个附带关键词同义词扩展
2. 例：Kif9 问题 → 假设 A "shorter cilia"（同义词：reduced-length, truncated, diminished）→ 假设 B "increased beat frequency" → 假设 C "wider cilia"
3. 每个假设独立生成检索查询，克服 sparse retrieval 的语义限制
4. 三组检索结果用 RRF 融合：Score = Σ(1/(k + rank))

**验证与多样化（Extended Chain-of-Verification）**：
1. 从初始答案提取 ~10 个关键陈述
2. 每个陈述转化为验证问题
3. 每个验证问题跑完整检索管线
4. 效果：Nature 综述文章引用召回率从 2-22% 提升到 6-56%

**信息提取三阶段**：
1. **逐篇摘要**：LLM 提取与问题相关的关键事实，CoT 推理
2. **跨篇去重**（可选）：每 3 篇一组，LLM 去除重复事实
3. **最终生成**：Claude 3.5 200K 窗口，从去重后的摘要合成答案

**分块策略**：~10K 词 + 250 词重叠。大分块是为了保留段落间的术语关联（如方法段和结果段对同一基因的讨论），BM25L 需要这种上下文。

### 3.0.2 PaperQA2——Agent Loop 与工具的完整设计

**Agent 指令**：
```
"Answer question: {question}. Search for papers, gather evidence, collect
papers cited in evidence then re-gather evidence, and answer."
```
优先行为：先搜更多论文 → 遍历引用 → 换短语搜证据 → 有 5+ 条多源证据后生成答案

**RCS 的具体 prompt**：
```
"Provide a summary of relevant information to answer the question based on
the excerpt. Do not directly answer—only summarize. Respond with JSON:
{'summary': '…', 'relevance_score': '…'} where relevance_score is 0-10."
```
- 输入：chunk 文本 + 用户问题
- 输出：200-400 token 摘要 + 0-10 相关性分
- 关键：GPT-4-Turbo 做 RCS 显著优于小模型（p=0.003），GPT-3.5/Llama3-70B 反而降低性能——存在**理解力阈值**

**Citation Traversal 算法**：
1. 触发条件：RCS 分数 ≥ 8
2. 调 S2 + CrossRef API 获取引用/被引（4 次 API 调用/论文）
3. 标题+DOI 去重
4. 按引用频次分 bin：被多篇源论文共同引用的排前面
5. 重叠阈值：θₒ = ⌈α × |D_prev|⌉（默认 α = 1/3）
6. 上限 12 篇，同 bin 内按被引次数排序

**关键消融实验结果**：
| 移除组件 | 影响 |
|---------|------|
| 移除 Agent（固定流程） | 准确率显著下降（p=0.015） |
| 移除 RCS | 准确率**急剧**下降（p<0.001）— RCS 是最关键组件 |
| 移除 Citation Traversal | 准确率微降，但 DOI 召回**显著**提升（p=0.022） |
| RCS 深度 1→10 | 准确率显著提升（p=0.014） |
| 不同解析器/分块大小 | 无显著影响 |

**答案生成**：默认注入 15 条 RCS 摘要，temperature=0，Wikipedia 风格，内联引用含页码范围

---

## 四、对 CiteMine 的技术借鉴

### 4.1 可直接借鉴的思路

| 来源 | 技术思路 | CiteMine 现状 | 改进方向 |
|------|----------|--------------|----------|
| Patience | **假设驱动检索**：生成 3 个竞争性答案假设 → 每个假设独立生成检索词 | 多查询扩展已有 | DR Coordinator 生成研究假设时可指导检索词生成 |
| Patience | **验证与多样化**：从初始答案提取关键陈述 → 转为验证问题 → 二次检索 | Evaluator 角色已有类似设计 | 可强化 Evaluator 的"证据验证"行为 |
| PaperQA2 | **RCS（上下文摘要+评分双输出）**：chunk → LLM 生成摘要+相关性分 → 用摘要替代原文进 context | Reranker 打分 + 原文进 context | 考虑在 DR 中对 evidence 做 LLM 摘要，减少 context 消耗 |
| PaperQA2 | **Citation Traversal 自动触发**：高分证据（≥8）→ 自动爬引用网络 | `get_references` 工具手动触发 | DR Agent 可在 evidence 分数高时自动触发引用遍历 |
| PaperQA2 | **深度排序（RCS depth=30）** | Reranker 默认 top candidates 较少 | 增加 reranker 候选数量，尤其在 DR 模式 |
| Aviary | **推理时 majority voting** | 无 | DR 的关键判断（如相关性）可多次采样取共识 |
| PaperQA2 | **RCS 存在理解力阈值**：GPT-3.5/Llama-70B 做 RCS 反而降性能 | 当前用 reranker（专用模型） | 如果引入 RCS，必须用 frontier LLM，不能降级到小模型 |
| Patience | **三阶段信息提取**：逐篇摘要→跨篇去重→最终合成 | Writer 一次性生成 | Stage 4 Writer 重构时可借鉴：先提取各论文关键发现，去重后再合成报告 |
| PaperQA2 | **Agent 状态可见性**：实时显示 evidence/papers/cost 数量 | DR events 已有 | 可增强 Agent 决策信息的可观测性 |

### 4.1.1 高优先级：已融入 DR 质量优化 Stage 3-4 的改进（2026-03-29 更新计划）

**A. Evaluator 增强（对应 Stage 3 Todo 工具）**

Patience 的 Extended CoVe 思路可以直接强化 Evaluator：
1. Evaluator 审查 Research Agent 的发现时，提取关键 claim
2. **用 `search_library` 在库内交叉验证**每个 claim（有独立来源佐证？）
3. 已验证的 claim 记录佐证论文 ID；库内无法验证的 claim 生成验证检索词
4. 只有库内验证不了的 claim 才传给 Orchestrator → 下一轮 Research Agent 用新论文验证
5. sufficiency 判定新增维度：>50% 的 claim 未验证 → 即使覆盖足够也标记 insufficient

**B. Writer 重构（对应 Stage 4）**

Patience 的三阶段信息提取 + PaperQA2 的 RCS 摘要可指导 Writer：
1. Writer 先从各 evidence block 提取结构化事实（逐条），而非直接读原文
2. 跨来源去重（同一发现被多篇论文报道时只保留最佳来源）
3. 从去重后的事实列表生成报告大纲
4. 逐 section 生成，每个 section 只注入相关事实（而非全部 evidence）

**C. 引用遍历自动化（当前架构可增强）**

PaperQA2 证据 ≥8 分自动触发引用遍历的思路：
1. 当 search_library 返回的 evidence 中有高相关性条目时
2. Research Agent 的 prompt 可引导它自动调用 `get_references`
3. 这在当前架构内只需 prompt 调整，不需要代码改动

### 4.2 CiteMine 已有优势

| 方面 | CiteMine 现状 | 对比竞品 |
|------|--------------|---------|
| **双路召回** | FTS5 + LanceDB ANN + RRF 融合 | Patience 只用 BM25，PaperQA2 只用 dense |
| **多源聚合** | S2 + CrossRef + OpenAlex + Unpaywall + 出版商 | PaperQA2 主要用 S2 |
| **全文获取** | PDF + HTML + API 多路径 + 降级链 | PaperQA2 依赖 Grobid 解析 PDF |
| **可定制性** | 用户选 LLM/preset/语言/深度 | PaperQA2 固定 GPT-4/Claude |
| **段落级溯源** | Evidence → 原文段落定位 | PaperQA2 用 chunk 引用 |

### 4.3 不建议借鉴的

- **Patience 的 10-30 分钟耗时**：CiteMine SLO 是 Online ≤ 60s，DR 允许更长但也不应超过 5 分钟
- **PaperQA2 的 Grobid 依赖**：额外 Java 服务，CiteMine 已有 API 提取 + OCR 管线
- **Aviary 的 fine-tune 训练**：需要 A100 GPU + 大量轨迹数据，当前阶段不适合

---

## 五、Benchmark 实施建议

### Phase 1：LitQA2（优先）

1. Clone `Future-House/lab-bench`，理解数据格式和 `Evaluator` 接口
2. 写 CiteMine agent adapter：`agent_fn` → 调用 DR 的检索+回答 API
3. 跑 LitQA2 公开集（~199 题），对比 PaperQA2（85.2%）和 Patience（90.3%）
4. 分析失败案例 → 指导检索管线优化

### Phase 2：PubMedQA（补充）

- 作为 sanity check，验证基础 QA 能力
- 预期 CiteMine 应能达 85%+

### Phase 3：LAB-Bench 扩展

- SuppQA：测试补充材料检索能力
- DbQA：测试结构化数据查询（未来功能）

---

## 六、Deep Research 专用 Benchmark（2025-2026 新增）

> 2025 年出现了一批专门评估 DR report 质量的 benchmark，和之前的 QA 型 benchmark（LitQA2/PubMedQA）不同——这些测的是**长文报告生成的综合质量**。

### 6.1 DRACO（Perplexity, 2026-02）

- **论文**：[DRACO: a Cross-Domain Benchmark for Deep Research Accuracy, Completeness, and Objectivity](https://arxiv.org/abs/2602.11685)
- **数据集**：[HuggingFace](https://huggingface.co/datasets/perplexity-ai/draco)
- **规模**：100 个复杂任务，10 个领域（Academic, Finance, Law, Medicine, Technology 等），40 国信息源
- **来源**：Perplexity 真实用户的高难度查询（2025 秋季用户不满意的请求中采样）
- **评估维度**：
  1. **Factual accuracy** — 事实正确性
  2. **Breadth & depth of analysis** — 覆盖面 + 深度（含 completeness）
  3. **Presentation quality** — 呈现质量（含 objectivity）
  4. **Citation quality** — 引用质量
- **评分方式**：每个任务配有 expert-crafted rubric（平均 ~40 条评估标准），LLM-as-judge 评分
- **参评系统**：OpenAI Deep Research, Gemini DR, Claude Opus, Perplexity DR
- **结果**：Perplexity DR 通过率最高，Law 89.4%, Academic 82.4%
- **CiteMine 适用性**：★★★★★ — 最接近我们的使用场景。100 个任务跨领域，rubric 公开。可以直接用来测 CiteMine DR。
- **注意**：Perplexity 自己出的 benchmark，可能有 bias（自家系统跑出来最好）

### 6.2 ReportBench（ByteDance, 2025-08）

- **论文**：[ReportBench: Evaluating Deep Research Agents via Academic Survey Tasks](https://arxiv.org/abs/2508.15804)
- **GitHub**：[ByteDance-BandAI/ReportBench](https://github.com/ByteDance-BandAI/ReportBench)
- **方法论**：
  - 用 arXiv 已发表的高质量 survey papers 作为 gold-standard
  - **Reverse prompt engineering**：从 survey 反推 prompt → 让 DR agent 生成报告 → 和原 survey 对比
  - Agent-based 自动化框架：提取 citations + statements → 检查 faithfulness → web 验证 non-cited claims
- **评估维度**：
  1. **Literature quality & relevance** — 引用的论文质量和相关性
  2. **Statement faithfulness & veracity** — 陈述的忠实度和真实性
- **关键发现**：商业 DR agent（OpenAI/Google）优于 standalone LLM + search tools，但 coverage 和 factual consistency 仍有很大提升空间
- **CiteMine 适用性**：★★★★★ — 学术综述场景完全匹配 CiteMine 定位。gold-standard 对比法特别适合评估报告质量。

### 6.3 DR.BENCH（2025-10）

- **论文**：[Dr. Bench: A Multidimensional Evaluation for Deep Research Agents](https://arxiv.org/abs/2510.02190)
- **规模**：214 个 expert-curated 任务，10 个领域
- **评估指标**：
  1. **Semantic quality** — 语义质量
  2. **Topical focus** — 主题聚焦度
  3. **Retrieval trustworthiness** — 检索可信度
  4. **Contribution/Token** — 效率（token 产出比）
  5. **RetrievalIndex** — 检索利用率（最终引用数 / 总检索链接数）
- **参评系统**：13 个模型（含 o3-deep-research, qwen-deep-research, sonar-deep-research, grok-4 等）
- **关键发现**：主流 DRA 优于 web-search-augmented reasoning models，但仍有很大改进空间
- **CiteMine 适用性**：★★★★ — RetrievalIndex 直接对应我们的 paper 覆盖率问题；Contribution/Token 对应成本优化

### 6.4 DeepResearch Bench（2025-06）

- **网站**：[deepresearch-bench.github.io](https://deepresearch-bench.github.io/)
- **论文**：[arXiv:2506.11763](https://arxiv.org/abs/2506.11763)
- **规模**：100 个 PhD-level 研究任务，22 个领域
- **评估方法**：
  - **RACE** (Reference-based Adaptive Criteria-driven Evaluation) — 基于参考答案的自适应标准评估
  - **FACT** (Framework for Factual Abundance and Citation Trustworthiness) — 事实丰度 + 引用可信度
- **CiteMine 适用性**：★★★★ — PhD-level 任务测试报告深度

### 6.5 ResearcherBench（SII-GAIR, 2025-07）

- **论文**：[ResearcherBench: Evaluating Deep AI Research Systems](https://arxiv.org/pdf/2507.16280)
- **评估框架**：双轨评估
  1. **Rubric assessment** — expert-designed 标准评估
  2. **Factual assessment** — 自动化事实验证
- **CiteMine 适用性**：★★★ — 偏 AI 研究领域

### 6.6 IDRBench（Interactive Deep Research, 2026-01）

- **论文**：[IDRBench: Interactive Deep Research Benchmark](https://arxiv.org/pdf/2601.06676)
- **特点**：测试**交互式** DR（用户中途修改方向、追问、提供反馈）
- **CiteMine 适用性**：★★★ — 我们有 ask_user checkpoint 机制，可以测试交互质量

### 6.7 ALCE（Princeton, EMNLP 2023）

- **论文**：[Enabling Large Language Models to Generate Text with Citations](https://arxiv.org/abs/2305.14627)
- **GitHub**：[princeton-nlp/ALCE](https://github.com/princeton-nlp/ALCE)
- **数据集**：ASQA, QAMPARI, ELI5
- **评估维度**：fluency, correctness, **citation quality**
- **方法**：自动化 citation quality 评估，和人类评判强相关
- **CiteMine 适用性**：★★★★ — citation faithfulness 评估可以直接集成到我们的 evidence audit
- **集成方案**：抽取报告中的 (claim, objectId) 对 → 用 reranker 验证 claim vs cited chunk 的语义相关性 → 自动化 citation faithfulness score

### 6.8 综合对比

| Benchmark | 出品方 | 年份 | 任务数 | 核心侧重 | CiteMine 适用 |
|-----------|--------|------|--------|---------|--------------|
| **DRACO** | Perplexity | 2026-02 | 100 | 准确性+完整性+客观性+引用 | ★★★★★ |
| **ReportBench** | ByteDance | 2025-08 | survey-based | 文献质量+陈述忠实度 | ★★★★★ |
| **DR.BENCH** | 学术 | 2025-10 | 214 | 语义+检索利用率+效率 | ★★★★ |
| **DeepResearch Bench** | 学术 | 2025-06 | 100 | 事实丰度+引用可信度 | ★★★★ |
| **ALCE** | Princeton | 2023 | 3 datasets | Citation faithfulness | ★★★★ |
| ResearcherBench | SII-GAIR | 2025-07 | — | Rubric + factual | ★★★ |
| IDRBench | 学术 | 2026-01 | — | 交互式 DR | ★★★ |
| LitQA2 | Future-House | 2024 | ~250 | QA 检索 | ★★★★★（检索，非 DR） |

### 6.9 CiteMine 评测策略建议

**阶段 1（当前）：** 用 ALCE 的 citation faithfulness 方法集成到 E2E test — 自动化验证每条引用是否真的支持对应 claim。不需要外部 benchmark 数据，只需要 reranker 打分。

**阶段 2（DR 稳定后）：** 跑 DRACO 100 题 — 最全面的 cross-domain 评估，rubric 公开，可以对标 Perplexity/OpenAI/Gemini。

**阶段 3（学术评测）：** 跑 ReportBench — 和 arXiv survey 对比，特别适合评估学术综述质量。这是 CiteMine 的核心场景。

---

## 七、参考链接

- PaperQA 代码：https://github.com/Future-House/paper-qa
- LAB-Bench 代码：https://github.com/Future-House/lab-bench
- LAB-Bench 数据：https://huggingface.co/datasets/futurehouse/lab-bench
- Aviary 代码：https://github.com/Future-House/aviary
- LDP 训练框架：https://github.com/Future-House/ldp
- PubMedQA：https://pubmedqa.github.io/
- DRACO：https://huggingface.co/datasets/perplexity-ai/draco
- ReportBench：https://github.com/ByteDance-BandAI/ReportBench
- DR.BENCH：https://arxiv.org/abs/2510.02190
- DeepResearch Bench：https://deepresearch-bench.github.io/
- ALCE：https://github.com/princeton-nlp/ALCE
- IDRBench：https://arxiv.org/pdf/2601.06676
