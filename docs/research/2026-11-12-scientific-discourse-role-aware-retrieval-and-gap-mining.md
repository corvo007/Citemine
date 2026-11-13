# 科学文献篇章修辞分类、角色感知多阶段检索与自动化科研空白/争议挖掘调研报告

> **调研日期**：2026-11-12  
> **研究主题**：Scientific Discourse / Rhetorical Role Modeling in Multi-Stage Search, Reranking, and Deep Research Synthesis  
> **所属项目**：CiteMine（面向药学/生医研究者的跨源证据检索引擎）  
> **对应规划**：`docs/plans/2026-11-11-background-discourse-gap-mining.md`、`docs/research/2026-11-10-evidence-classifier-research.md`  

---

## 1. 调研执行摘要与问题定义 (Executive Summary)

在学术文献智能检索（Scientific Information Retrieval）与自主文献综合（Deep Research Synthesis）中，传统的密集检索（Dense Retrieval）与交叉编码器重排（Cross-Encoder Reranking）普遍将文献视为**扁平、非结构化的文本块序列（Flat Token Chunks）**。这种扁平化建模在生物医药与生命科学领域暴露出严重的系统性缺陷：

1. **功能语义漂移与错位（Functional Mismatch）**：  
   用户检索特定实验方案（如“如何测定激酶 IC50”或“Western blot 细胞裂解条件”）时，模型常因主题语义重合，错误召回引言（Introduction）中提及该靶点的背景句子，而非材料方法（Methods）中的具体操作步骤；
2. **证据权威性与引言归属混淆（Attribution & Stance Blindness）**：  
   在引言与讨论章节中，作者大量引用他人历史文献（Background Citations，带括号引用如 `[12-14]`），或提出推测性假说（Speculative Hedges，如 *“may suggest potential efficacy”*）。传统检索将这些语句与本论文的直接实证数据（Direct Empirical Results，带确切数值如 $IC_{50} = 14.2 \text{ nM}$、$P < 0.01$）赋予相同权重，导致 RAG 生成阶段产生严重幻觉与断链；
3. **高价值科研空白与争议难以凝练（Unmet Needs & Controversy Blindness）**：  
   真正的科研洞察（Scientific Insight）往往隐藏于文献修辞的转折处——即引言中的 **Move 2（Establishing a Niche / Gap）** 与讨论中的局限性（Limitations），或是不同实验团队由于实验条件（细胞系、试剂纯度、给药方案）差异而产生的跨文献结论冲突（Cross-Document Contradictions）。扁平化 RAG 只能罗列“某某做了什么”，无法形成高阶的领域争论矩阵（Controversy Matrix）。

本报告系统梳理了从经典篇章语言学（Argumentative Zoning, Swales CARS）、序列句级分类（PubMed 200k RCT, SciFact/MultiVerS）到 2023–2026 年最新结构化检索前沿（DISRetrieval, Disco-RAG, UniFAR, GAPMAP）的完整演进路径，并针对 CiteMine 的现有架构（Planner $\to$ FTS5 + LanceDB ANN $\to$ RRF $\to$ Qwen3-Reranker-8B $\to$ Top 100 $\to$ Top 30 + EvidenceRationale 判读）给出了严谨的数学形式化定义与落地方案。

---

## 2. 篇章修辞结构理论与句级标注基石 (Foundations of Scientific Discourse)

### 2.1 Argumentative Zoning (AZ) 与 CoreSC

* **Argumentative Zoning (AZ)**（Teufel & Moens, 1999, 2002）：  
  Simone Teufel 首次系统提出将科技论文中的每一句话赋予其学术修辞功能与知识归属（Intellectual Attribution）的 7 类体系：
  - `AIM`（研究目的）：明确陈述本研究的目标与核心问题（如 *"In this paper, we propose..."*）；
  - `BAS`（理论与方法基石）：陈述作者直接沿用、继承自前人工作的方法（如 *"Our approach is based on..."*）；
  - `BKG`（背景知识）：领域内公认的常识与已被普遍接受的事实（无争议，常无具体作者指向）；
  - `CTR`（对比与矛盾）：对前人工作的局限性、不足或直接冲突进行批判性对比（**核心 Research Gap 信号**，如 *"However, previous methods fail to..."*）；
  - `OTH`（前人成果）：中立陈述或客观总结前人研究（通常带有具体引文标注，如 *"Smith et al. [15] observed..."*）；
  - `OWN`（自身工作与实证）：本研究自身的方法描述、实证发现、数据与论证（如 *"We measured a 3-fold increase..."*）；
  - `TXT`（篇章组织导航）：文章结构的元描述（如 *"Section 3 outlines the assay..."*）。
* **CoreSC (Core Scientific Concepts)**（Liakata et al., 2010）：  
  针对化学与生物医学文献，将 AZ 进一步细化为 11 类语义标签（*Hypothesis, Goal, Object, Method, Experiment, Observation, Result, Conclusion, Model, Background, FutureWork*），强化了实验操作与数据观察的区分。

### 2.2 Swales CARS (Creating a Research Space) 模型

John Swales (1990, 2004) 提出的 CARS 模型揭示了学术论文引言（Introduction）的行文修辞流态（Rhetorical Moves）：
- **Move 1: Establishing a Territory**（确立学术疆界）：强调研究主题的重要性，概述已有共识与前人文献；
- **Move 2: Establishing a Niche**（开辟学术生态位/提出研究空白）：  
  通过 **Counter-claiming**（反驳）、**Indicating a Gap**（指认空白，如 *"remains poorly understood"*, *"the molecular target is unknown"*）、**Question-raising**（提出未解问题）打破现有平衡；
- **Move 3: Occupying the Niche**（占领生态位）：宣告本篇论文的研究目的（Objective）、研究设计与主要发现（Main Findings）。

> **CiteMine 实证支撑（2026-11-11，263 篇生科论文，6,046 句分析）**：  
> 生命科学引言修辞具有严格的段落等分位空间分布规律：  
> - **Move 2（Prior evidence & gaps）在 Q2（19.7%）和 Q3（20.1%）形成高度集中的双峰**；  
> - **Q5（16.2%）和 Q4（12.0%）集中公布研究目的（Objective）**；  
> - 借助 32B 参数大语言模型（如 `Qwen2.5-32B-Instruct`），基于 Prompt 的句级修辞解析准确率极高，可精准抓取转折介词与未竟态动词（*However, remain elusive, despite, poorly understood, is not known*）。

### 2.3 序列句级分类基准：PubMed 200k RCT

* **Dernoncourt & Lee (2017)** (*PubMed 200k RCT: a Dataset for Sequential Sentence Classification in Medical Abstracts*, arXiv:1710.06071, IJCNLP 2017)：  
  基于 MEDLINE 随机对照试验（RCT）摘要构建的 20 万篇金标数据集（230 万句），规范了生物医药摘要的 5 类标准修辞标签：
  $$\mathcal{R}_{\text{RCT}} = \{\text{BACKGROUND}, \text{OBJECTIVE}, \text{METHODS}, \text{RESULTS}, \text{CONCLUSIONS}\}$$
* **技术演进**：  
  从最初的双向 LSTM + CRF，演变为基于预训练生物医药语言模型（BioBERT, PubMedBERT）以及现代分块长序列编码器。序列上下文（前序句与后序句的修辞转移概率矩阵 $P(r_t \mid r_{t-1})$）对于消歧极为关键（例如：紧跟在 `OBJECTIVE` 之后的带有被动语态的句子大概率为 `METHODS`；紧随 `METHODS` 且出现数值统计量的句子为 `RESULTS`）。

### 2.4 科学主张验证与证据引证提取：SciFact 与 MultiVerS

* **SciFact**（Wadden et al., EMNLP 2020, *Fact or Fiction: Verifying Scientific Claims*）：  
  定义了科学主张验证（Scientific Claim Verification）的三段式范式：
  1. 检索相关文献候选集；
  2. 提取摘要中支持或反驳主张的最小证据句子集合（**Rationale Extraction**）；
  3. 预测事实真伪标签：$\{\text{SUPPORT}, \text{REFUTES}, \text{NOT\_ENOUGH\_INFO}\}$。
* **MultiVerS**（Wadden et al., NAACL 2022, *MultiVerS: Improving Scientific Claim Verification with Weak Supervision and Full-Document Context*）：  
  揭示了孤立句子抽取式推理的根本缺陷：单凭一句话（例如 *“Treatment reduced tumor volume by 30%”*）无法确定其有效性，必须依赖**全文上下文（Full-Document Context）**提供的主语消歧、给药浓度与对照组设置。MultiVerS 采用多任务联合训练，同时预测文档级主张支持度与句子级 Rationale 概率，奠定了现代科学事实核查与证据链提取的框架。

---

## 3. 角色感知与篇章结构化检索前沿 (2023–2026 SOTA)

传统 RAG 与稠密检索（Dense Retrieval）依赖定长滑窗分块（Fixed-size Token Chunking，如 512 tokens + 128 overlap），这会直接割裂逻辑论证单元（如将前提取自前一个 chunk，结论留在后一个 chunk）。2023–2026 年的顶会与预印本研究展现了向**篇章结构感知检索（Discourse-Aware / Facet-Aware Retrieval）**的范式转移：

| 模型 / 架构 | 发表会议 / 年份 | 核心机制 | 解决痛点 | 论文链接 / 代码 |
| :--- | :--- | :--- | :--- | :--- |
| **UniFAR** | arXiv:2602.23766 (2026) | **自适应多粒度聚合 + 可学习 Facet Anchors + 统一联合对比学习** | 解决 doc-doc（引文网络）与 q-doc（问答检索）在输入粒度、语义焦点与监督信号上的系统性错位 | [arXiv:2602.23766](https://arxiv.org/abs/2602.23766) |
| **DISRetrieval** | arXiv:2506.06313 (2025) | **修辞结构理论（RST）分层树 + LLM 增强节点表征 + 结构引导自适应检索** | 终结任意切块破坏局部连贯性；通过篇章关系树精准锚定证据路径 | [arXiv:2506.06313](https://arxiv.org/abs/2506.06313) |
| **Disco-RAG** | ACL 2026 / arXiv:2601.04377 | **Intra-Chunk RST 树 + Inter-Chunk 篇章图 + 统一规划蓝图（Planning Blueprint）** | 捕捉跨文档、跨段落的论述流向与因果/对比关系，提升多跳推理与长文问答上限 | [arXiv:2601.04377](https://arxiv.org/abs/2601.04377) |
| **Rhetorical-RAG** | arXiv:2608.06828 (2026) | **基于功能修辞角色的分块 + 查询意图映射角色先验 + 混合密集/稀疏检索** | 消除固定窗口切断论点造成的向量污染；按意图限定或加权目标角色分块 | [arXiv:2608.06828](https://arxiv.org/abs/2608.06828) |
| **GAPMAP** | arXiv:2510.25055 (2025) | **显式与隐式空白分类 + TABI（图尔敏演绎-溯因分桶推理）+ 跨文献证据图** | 首次以严格论证逻辑提取生物医药中未言明的假说与知识盲区 | [arXiv:2510.25055](https://arxiv.org/abs/2510.25055) |

### 3.1 句级功能标签如何汇聚至段落/检索单元

在落地到检索工程时，存在三种将句子级修辞标签整合到检索单元（Passage）的主流方案：

1. **硬修辞边界切分（Rhetorically-Aligned Chunking）**：  
   摒弃基于固定字符数的机械切分，改在篇章修辞大类跃迁处（如从 Introduction 转入 Methods，或从 Methods 转入 Results）实施天然切断。每一块（Chunk）在物理上只属于单一主体修辞功能。
2. **多项式角色分布向量（Soft Multinomial Role Distribution）**：  
   对于一个包含 $L$ 个句子的自然段落 $p = (s_1, s_2, \dots, s_L)$，每个句子预测得到修辞类别概率分布 $\mathbf{p}(r \mid s_i) \in \Delta^{K}$。段落的角色向量 $\mathbf{r}_p \in \Delta^K$ 可通过长度加权或最大置信度汇聚：
   $$r_{p, k} = \frac{1}{\sum_{i=1}^L |s_i|} \sum_{i=1}^L |s_i| \cdot P(r(s_i) = k)$$
   其中 $|s_i|$ 为句子字符数。该向量作为结构化元数据常驻 SQLite，检索时作为数值特征参与重排运算。
3. **可学习 Facet Anchors（UniFAR 范式）**：  
   在 Embedding 模型中引入 $K$ 个可学习的虚拟 Facet Token 向量 $\{\mathbf{a}_1, \dots, \mathbf{a}_K\}$，编码器通过注意力机制将文档表征解耦为若干面向不同学术维度的子向量空间，检索时依据查询意图直接对齐相应的 Facet 向量。

---

## 4. 角色感知重排的数学形式化与调优机制 (Mathematical Formulations & Scoring)

在多阶段检索引擎中，排序流水线通常分为：
1. **初筛阶段（Stage 1 Recall）**：FTS5（BM25 词法）+ ANN（Dense 向量）$\to$ RRF（Reciprocal Rank Fusion）召回 Top $N_1$（例如 100~200 个候选）；
2. **神经重排阶段（Stage 2 Reranking）**：Cross-Encoder（如 `Qwen3-Reranker-8B`）计算文本对交互得分 $S_{\text{rerank}}(q, p)$；
3. **修辞先验与意图路由阶段（Stage 3 Intent-Role Posterior Calibration）**：结合查询意图先验与段落修辞分布，校准最终相关性得分 $S_{\text{final}}(q, p)$。

### 4.1 符号体系定义

- 设用户查询为 $q$，其意图经由查询解析模块（Planner Intent Classifier）预测为意图分布：
  $$\boldsymbol{\tau}_q = \left[ P(\tau = t \mid q) \right]_{t \in \mathcal{T}} \in \Delta^{|\mathcal{T}|}$$
  其中意图集合 $\mathcal{T} = \{\text{PROTOCOL}, \text{EMPIRICAL\_DATA}, \text{GAP\_LIMITATION}, \text{MECHANISM\_BKG}, \text{GENERAL}\}$。
- 设候选段落为 $p$，其预计算的篇章修辞分布为：
  $$\mathbf{r}_p = \left[ P(r = k \mid p) \right]_{k \in \mathcal{K}} \in \Delta^{|\mathcal{K}|}$$
  其中修辞集合 $\mathcal{K} = \{\text{METHOD}, \text{RESULT}, \text{GAP\_CTR}, \text{BACKGROUND}, \text{OBJECTIVE}\}$。
- 设交叉编码器重排原始打分为 $S_{\text{rerank}}(q, p)$。在现代基于 Transformer 的 Cross-Encoder（如 Qwen3-Reranker、BGE-Reranker）中，输出层通常为单神经元 logits，其数值即对应样本相关的对数几率（Log-Odds）：
  $$S_{\text{rerank}}(q, p) = \text{logit}(P(\text{Rel} = 1 \mid q, p)) = \log \frac{P(\text{Rel} = 1 \mid q, p)}{1 - P(\text{Rel} = 1 \mid q, p)}$$

---

### 4.2 评分机制推导

#### 形式化方案一：贝叶斯对数几率修正（Log-Odds Bayesian Prior Update）——最严谨推荐

假设在给定查询与文档文本匹配的基础上，段落的篇章修辞角色 $r_p$ 与查询意图 $\tau_q$ 提供了条件独立的额外先验证据。依据贝叶斯法则展开后验对数几率：

$$\log \frac{P(\text{Rel} = 1 \mid q, p, \tau_q, r_p)}{P(\text{Rel} = 0 \mid q, p, \tau_q, r_p)} = \log \frac{P(\text{Rel} = 1 \mid q, p)}{P(\text{Rel} = 0 \mid q, p)} + \log \frac{P(r_p \mid \text{Rel} = 1, \tau_q)}{P(r_p \mid \text{Rel} = 0, \tau_q)}$$

令第一项直接等于重排器 Logit $S_{\text{rerank}}(q, p)$，第二项为修辞适配度对数似然比（Log-Likelihood Ratio）。引入平滑兼容性矩阵 $\mathbf{W}_{\text{compat}} \in \mathbb{R}^{|\mathcal{T}| \times |\mathcal{K}|}$，其中：
$$W_{t, k} = \log \frac{P(r = k \mid \text{Rel} = 1, \tau = t)}{P(r = k \mid \text{Rel} = 0, \tau = t)}$$

对查询意图和段落角色进行全期望加权，并引入收缩超参数 $\beta \in [0, 1]$：
$$\Delta_{\text{role}}(q, p) = \beta \cdot \sum_{t \in \mathcal{T}} \sum_{k \in \mathcal{K}} P(\tau = t \mid q) \cdot W_{t, k} \cdot P(r = k \mid p) = \beta \cdot \boldsymbol{\tau}_q^\top \mathbf{W}_{\text{compat}} \mathbf{r}_p$$

最终打分公式为：
$$\boxed{S_{\text{final}}(q, p) = S_{\text{rerank}}(q, p) + \text{clamp}\left( \Delta_{\text{role}}(q, p), -\delta_{\max}, +\delta_{\max} \right)}$$

> **优势**：直接在 Logit 空间进行线性加加运算，数学意义明确（单位为对数几率/nats），无量纲冲突，与 Cross-Encoder 原生打分无缝衔接。

---

#### 形式化方案二：归一化线性插值（Linear Score Interpolation）

若重排器输出经过 Sigmoid 归一化为概率分值 $\tilde{S}_{\text{rerank}}(q, p) = \sigma(S_{\text{rerank}}(q, p) / T) \in [0, 1]$，则可采用经典线性组合：

$$S_{\text{final}}(q, p) = (1 - \alpha_q) \cdot \tilde{S}_{\text{rerank}}(q, p) + \alpha_q \cdot \left( \boldsymbol{\tau}_q^\top \mathbf{M} \mathbf{r}_p \right)$$

其中：
- $\mathbf{M} \in [0, 1]^{|\mathcal{T}| \times |\mathcal{K}|}$ 为归一化的先验兼容性权重矩阵；
- $\alpha_q = \alpha_0 \cdot \left(1 - \frac{H(\boldsymbol{\tau}_q)}{\log |\mathcal{T}|}\right)$，即意图混合权重由查询意图预测的确定性动态决定。若意图预测熵 $H(\boldsymbol{\tau}_q)$ 极高（模糊查询），$\alpha_q \to 0$，系统自动退化为纯文本语义重排。

---

#### 形式化方案三：非对称 Sigmoid 软门控惩罚（Soft Gating Penalty）

在某些高精度严谨场景下（例如 bench scientist 明确查找操作配方，严禁将 Discussion 当作 Protocol 呈现），角色不匹配应当触发惩罚，而非简单线性加分：

$$S_{\text{final}}(q, p) = S_{\text{rerank}}(q, p) - \mu \cdot \text{ReLU}\left( \theta_{\text{margin}} - \boldsymbol{\tau}_q^\top \mathbf{W}_{\text{compat}} \mathbf{r}_p \right)$$

若段落的角色向量与意图期望的内积低于阈值 $\theta_{\text{margin}}$，则扣除惩罚分，从而压低不合格段落的排名。

---

### 4.3 检索坍塌与语义漂移的防范机制 (Preventing Semantic Drift)

在引入元数据或篇章修辞先验增强检索时，最危险的工程隐患是**检索坍塌（Retrieval Collapse / Semantic Drift）**：  
> **典型故障模式**：用户检索“*Crispr-Cas9 off-target cleavage rate in HEK293*”（意图为 `EMPIRICAL_DATA`），如果修辞加权权重过大，系统会将所有含有百分比数字的无关生物学段落（例如完全不同的靶点或无关细胞系的存活率结果）大肆提权至前排，破坏原有的实体与主题语义约束。

为彻底杜绝此问题，系统必须构筑四道防御工事：

```mermaid
flowchart LR
    A[Cross-Encoder Logit] --> B{语义强相关性门槛<br/>S_rerank >= S_thresh?}
    B -- No --> C[保持原分 / 拒绝修辞提权]
    B -- Yes --> D[计算意图熵 H_tau]
    D --> E[动态收缩系数 beta_eff]
    E --> F[边界截断 Clamp +/- delta_max]
    F --> G[最终校准得分 S_final]
```

1. **绝对幅度截断（Margin Clamping）**：  
   强制约束 $|\Delta_{\text{role}}(q, p)| \le \delta_{\max}$。在经验标定中，令 $\delta_{\max} \approx 0.5 \sim 1.2$（以 Qwen3-Reranker 为例，其 Logit 分布的有效区分区间跨度约为 $6.0$）。将修辞带来的最大打分位移限制在总动态范围的 15% 以内，确保修辞信号**只能在同层级的相关候选之间重排（微调名次），绝不能将毫无语义相关的噪音提权至首页**；
2. **两阶段激活门限（Relevance-Gated Boosting）**：  
   仅对 $S_{\text{rerank}}(q, p) \ge \theta_{\text{base}}$ 的候选段落激活修辞加权；对于底部分数较低的段落，直接置 $\Delta_{\text{role}} = 0$；
3. **意图熵感知自适应阻尼（Entropy-Aware Damping）**：  
   $$\beta_{\text{eff}} = \beta_0 \cdot \max\left(0, 1 - \frac{H(\boldsymbol{\tau}_q)}{\log_2 |\mathcal{T}|}\right)$$
   只有在查询意图具有极高置信度（如明确包含 *"how to prepare"*, *"IC50 value"*, *"limitations of"*, *"why controversial"*）时才全功率注入先验；
4. **Neyman-Pearson 约束优化标定**：  
   在离线验证集（如 42 题回放集）上调优 $\beta$ 与 $\mathbf{W}_{\text{compat}}$ 时，不得采用无约束的 grid search，必须遵循约束优化问题：
   $$\max_{\beta, \mathbf{W}} \text{NDCG@10}_{\text{role-specific}} \quad \text{s.t.} \quad \Delta \text{NDCG@10}_{\text{general-queries}} \ge -0.01$$
   保证通用问题的检索质量零回退。

---

## 5. 自动化科研空白与争议挖掘前沿 (GAPMAP / SOTA Deep Dive)

### 5.1 GAPMAP 架构剖析 (Salem et al., arXiv:2510.25055)

**GAPMAP** (*Mapping Scientific Knowledge Gaps in Biomedical Literature Using Large Language Models*) 是 2025 年末由科罗拉多大学医学院（Lawrence Hunter 团队）提出的开创性框架，专门研究如何利用大模型自动化发掘生物医药领域中的“已知未知（Known Unknowns）”。

#### GAPMAP 的双重空白分类学（Gap Taxonomy）

```
                  ┌───────────────────────────────────────────────┐
                  │        Scientific Research Knowledge Gaps     │
                  └───────────────────────┬───────────────────────┘
                                          │
            ┌─────────────────────────────┴─────────────────────────────┐
            ▼                                                           ▼
┌───────────────────────────────┐               ┌───────────────────────────────┐
│       Explicit Gaps           │               │       Implicit Gaps           │
│  (单篇文献中直接指认的空白)    │               │  (跨文献隐式推断/矛盾冲突空白)│
└───────────────┬───────────────┘               └───────────────┬───────────────┘
                │                                               │
      ┌─────────┴─────────┐                           ┌─────────┴─────────┐
      ▼                   ▼                           ▼                   ▼
┌───────────┐       ┌───────────┐               ┌───────────┐       ┌───────────┐
│ Introduction│      │Discussion │               │Incomplete │       │Empirical  │
│  CARS M2  │       │Limitations│               │ Argument  │       │Discrepancy│
│ (前人局限)│       │ (自身未竟)│               │(未证前提) │       │(跨篇冲突) │
└───────────┘       └───────────┘               └───────────┘       └───────────┘
```

1. **显式空白（Explicit Gaps）**：  
   作者在正文中有明确语言学标记的未解声明：
   - *引言中的 Move 2 空白*：指出过去工作留下的未知盲区（如 *"Although target X is validated in vitro, its in vivo toxicity remains unexplored."*）；
   - *讨论中的 Limitations / Future Directions*：本研究未能涵盖的条件或技术局限（如 *"A limitation of this study is the small cohort size (n=12), necessitating future multi-center trials."*）。
2. **隐式空白（Implicit Gaps）**：  
   单篇文献内未曾直接明言，但通过严密的逻辑推论或跨文献对比发现的知识缺口。例如：文献 A 证明了药物 X 在常氧状态下有效，文献 B 证明肿瘤微环境在体内普遍缺氧，由此隐式衍生出“药物 X 在缺氧微环境下的药效”这一未经测试的研究空白。

#### TABI 框架：图尔敏论证与溯因分桶推理 (Toulmin-Abductive Bucketed Inference)

GAPMAP 针对复杂的隐式空白挖掘提出了 **TABI** 范式：
- **引入 Toulmin 论证模型（1958）**：将科学声明解构为六个核心构件：
  $$\text{Argument} = \langle \text{Claim}, \text{Data/Grounds}, \text{Warrant}, \text{Backing}, \text{Qualifier}, \text{Rebuttal} \rangle$$
  - `Data`（事实依据）：实验测得的具体观测指标；
  - `Claim`（结论）：作者提炼出的科学主张；
  - `Warrant`（论证契约/逻辑桥梁）：将实验数据连接到科学结论的基础生化原理或推理桥梁；
  - `Rebuttal`（反驳/例外边界）：该结论失效的边界条件（如特定突变体中不成立）。
- **溯因推理（Abductive Reasoning）**：  
  模型主动探测论证中的**不完全性（Incomplete Warrants）**：为了使 $\text{Data} \to \text{Claim}$ 成立，背后依赖但论文未予证明的潜在假设（Assumptions）是什么？这些未经直接验证的必要前置条件即构成高价值的隐式空白。
- **分桶汇聚（Bucketed Inference）**：  
  利用大模型对分散抽取出的空白候选，按生物实体三元组 $\langle \text{Subject}, \text{Relation}, \text{Object} \rangle$ 进行语义归一化与分桶，过滤掉冗余与无意义的低信度推论。

---

### 5.2 跨文献科研空白与争议挖掘落地管线 (End-to-End Pipeline)

综合 GAPMAP、SciFact、MultiVerS 以及跨文献矛盾挖掘技术，面向生产环境构建的自动化争议与空白分析管线分为四个阶段：

```mermaid
flowchart TD
    A[相关文献集合 Top K Works] --> B[句级修辞抽取与修辞过滤<br/>rhetorical_role = prior_evidence_gap / limitation / finding]
    B --> C[生物实体与实验条件抽取 PICO / Assays]
    C --> D[实体链接与稠密嵌入规范化<br/>Qwen3-Embedding + UMLS/ChEMBL]
    D --> E[密度聚类分组<br/>HDBSCAN / Agglomerative Clustering]
    E --> F[跨篇立场分析与矛盾仲裁 LLM Synthesizer]
    F --> G[输出结构化争议矩阵与未满足需求全景图]
```

1. **阶段 1：修辞导向的高价值语句抽取**：  
   利用后台解析库直接提取打有 `prior_evidence_gap`、`limitation`、`counter_claim` 标签的句子及其上下文（前后各 1 句），避免通篇全文暴力扫描；
2. **阶段 2：PICO 与实验条件三元组抽取**：  
   从目标语句及相关实证句中提取结构化元数据：
   - $\text{Population/Target}$：细胞系（如 MCF-7）、动物模型（BALB/c 小鼠）、患者队列；
   - $\text{Intervention/Compound}$：化合物名称、ChEMBL ID、给药剂量与时间；
   - $\text{Assay/Method}$：检测方法（如 Surface Plasmon Resonance、MTT assay）；
   - $\text{Outcome/Finding}$：核心定量指标（$IC_{50}$、存活率、结合常数 $K_D$、上调/下调倍数）。
3. **阶段 3：语义嵌入与密度聚类（Entity-Constrained Clustering）**：  
   使用高质量科学嵌入（`Qwen3-Embedding-8B`）对提取出的 Blank/Controversy 语句进行向量化，结合实体硬过滤（必须涉及相同靶点或相同疾病），采用 **HDBSCAN** 或余弦距离阈值约束的层次聚类（Agglomerative Clustering，截断阈值 $\theta_{\text{dist}} \approx 0.28$），将讨论同一科学焦点的跨文献论断汇聚成簇。
4. **阶段 4：立场图构建与争议仲裁（Stance & Controversy Synthesis）**：  
   对每个聚类簇，LLM 判定文献间的立场关系：
   - **完全一致（Consensus）**：多篇文献在相同或相似条件下独立重复验证；
   - **直接矛盾（Direct Contradiction）**：相同靶点、相同实验系统，但得出相反结论（如一者报告强抑制活性，另一者报告无活性或毒性假阳性）；
   - **假性矛盾/条件差异（Contextual Discrepancy）**：表面结论相反，但根因在于实验条件不同（例如：体外酶学活性 $IC_{50} = 10 \text{ nM}$，但在全细胞实验中由于外排泵 P-gp 过表达导致表观无活性）；
   - **未竟之空缺（True Unmet Need）**：多篇文献一致指出某一机制“仍未阐明”或“缺乏体内药代数据”。

---

## 6. 生物医药与药学领域的领域特殊性 (Biomedical & Pharmacological Nuances)

生物医药文献对事实的严肃性要求极高。在工程实践中，必须解决两大特异性痛点：

### 6.1 实证发现（`RESULTS_DATA`）与背景引用/推测讨论的鉴别

在生物医药论文中，引言和讨论中充斥着对既往文献的转述以及作者对未来的展望。若将这些句子当作当前论文的实证结论入库，会产生极大的事实污染。鉴别必须依托三维特征融合：

| 鉴别维度 | 真实实证发现（`RESULTS_DATA` / `OWN_FINDING`） | 背景引用（`BACKGROUND_CITATION` / `OTH`） | 推测性讨论（`SPECULATIVE_HEDGE`） |
| :--- | :--- | :--- | :--- |
| **指示代词与语法所有权 (Deixis & Ownership)** | *“Here, we demonstrate...”*, *“In our assay, compound 3a exhibited...”*, *“Figure 4B shows...”* | 含有外源引用标记：*“[12, 13]”*, *“Smith et al. (2020) demonstrated...”*, *“Prior studies indicated...”* | 无直接引文，常使用宽泛代词：*“These observations imply that...”*, *“It is conceivable that...”* |
| **认识情态与语气 (Epistemic Modality)** | **断言语气（Assertoric / Factive）**：*showed, confirmed, measured, synthesized, induced, inhibited* | **中立转述语气**：*reported, noted, proposed* | **推测语气（Epistemic Hedges / BioScope）**：*may, might, could, suggest, hypothesize, presumably, putatively* |
| **定量数据锚点 (Numerical Anchors)** | **高度密集**：精确数值、物理单位（$\text{nM}, \mu\text{M}, \text{mg/kg}$）、统计学置信区间（$P < 0.05$, $95\% \text{ CI } [1.2, 3.4]$）、样本量（$n=6$） | 通常为概括性定性叙述，极少携带详尽的原始统计误差区间 | 极少包含具体数据，多为概念级、通路级推论 |
| **排版位置先验 (Section Topology)** | 主体分布在 JATS `<sec sec-type="results">`、图表注（Captions/Tables） | 分布在 `<sec sec-type="intro">` 第一至第三段 | 分布在 `<sec sec-type="discussion">` 尾部及 `<sec sec-type="conclusions">` |

> **实现策略**：在入库与检索判读中，构建轻量规则特征（正则匹配引用方括号、化学单位、情态动词）与 32B 修辞判读模型的级联；在 EvidenceRationale 判读阶段，若检索到的段落被标记为 `OTH`（转述他人），强制在 UI 上打上“转述背景”角标，严禁作为独创性发现呈递。

### 6.2 面向实验台科研人员（Bench Scientists）的实验方案检索

实验台科学家（Wet-lab Bench Scientists）在检索方法学时，其需求与机制调研截然不同。他们关心的是：**具体的缓冲液配方（Buffer recipe）、抗体货号与克隆号（Clone #）、孵育温度与时长、离心转速（g vs rpm）、细胞代数（Passage number）**。

- **传统检索的痛点**：  
  搜索“*immunoprecipitation protocol for Flag-tagged protein*”，通用密集检索由于 Flag、Protein 等词的高频出现，极易返回大量在 Results 中利用该方法验证蛋白相互作用的段落，而真正包含“*lysis in 1% NP-40, 150 mM NaCl, 4°C for 2h with anti-Flag M2 magnetic beads (Sigma M8823)*”的操作段落反而由于缺乏高大上的机制词汇被压制。
- **解决对策（Protocol-Specialized Retrieval Engine）**：
  1. **查询意图强路由**：一旦 Planner 识别到查询含有实验操作意图（`PROTOCOL`）：
     - 强制提升 FTS5 中方法学同义词的权重；
     - 启用版面过滤：将初筛候选集优先限定在 JATS `<sec sec-type="materials|methods">` 或 docext 版面标签属于 `Methods` 的区块；
  2. **实验室实体词典（Wet-Lab NER & Regex）特征加权**：  
     检查候选段落中是否命中规程特征正则：
     - 浓度与体积：`\d+(\.\d+)?\s*(nM|μM|uM|mM|M|mg/mL|μg/mL|% (v/v)|% (w/v))`
     - 反应时间与温度：`\d+\s*(min|mins|minutes|h|hr|hours|overnight)\s+at\s+[-+]?\d+\s*°C`
     - 试剂与耗材：`catalog\s*(no|number|#)|clone\s+[A-Za-z0-9-]+|dilution\s*1:\d+`
  3. 命中上述实体密集型的段落，赋予可观的先验偏置，确保“干货配方”精准上浮。

---

## 7. CiteMine 架构落地：可落地的技术方案 (Actionable Technical Formulation for CiteMine)

结合 CiteMine 现有的技术栈约束（Node.js/tsx + SQLite + LanceDB + Qwen3-Embedding-8B + Qwen3-Reranker-8B + SiliconFlow LLM），给出以下生产级落地方案。

### 7.1 子系统 A：快搜意图路由与角色感知重排 (Fast Search Intent-Role Calibration)

```mermaid
sequenceDiagram
    participant User as 用户查询
    participant Planner as QueryPlanner
    participant Stage1 as FTS5 + LanceDB ANN
    participant Rerank as Qwen3-Reranker-8B
    participant Calib as Role Calibration
    participant Out as Top 30 回答与判读

    User->>Planner: "How to measure p-EGFR by ELISA?"
    Planner->>Planner: 预测意图分布 tau_q (PROTOCOL: 0.92, RESULT: 0.05...)
    Planner->>Stage1: 生成 FTS/ANN 查询条件
    Stage1->>Rerank: 召回 Top 100 混合候选 (Passages)
    Rerank->>Calib: 计算原始 Logits S_rerank(q, p)
    Calib->>Calib: 读取 SQLite precomputed r_p
    Calib->>Calib: 计算 S_final = S_rerank + clamp(beta * tau_q^T W r_p)
    Calib->>Out: 重新排序，前 30 段流入 Answer LLM 与 EvidenceRationale
```

#### 算法执行步骤

1. **查询规划层（Planner）扩展**：  
   在 `src/Services/Query/QueryPlanner.ts` 中，轻量 prompt 输出除了包含实体与多语言重写外，输出 5 维意图概率分布：
   $$\boldsymbol{\tau}_q = \left[ P(\text{PROTOCOL}), P(\text{EMPIRICAL\_DATA}), P(\text{GAP\_LIMITATION}), P(\text{MECHANISM}), P(\text{GENERAL}) \right]$$
2. **段落元数据准备（Ingestion Hook）**：  
   段落入库时，由后台修辞模型（复用 `paper_discourse_annotations` 的结果）汇总生成段落级 5 维分布 $\mathbf{r}_p$，保存在 SQLite `passage_views` 表的 `rhetorical_vector` 字段（5 个 float，共 20 字节）；
3. **重排层校准（Reranker Score Calibration）**：  
   在 `src/Lib/Retrieval/CrossEncoderReranker.ts` 拿到 `Qwen3-Reranker-8B` 的原始 Logits 之后，执行下述无锁向量计算：

```typescript
// 角色兼容性对数几率矩阵 W_compat (5 x 5)
// 行: 查询意图 [PROTOCOL, EMPIRICAL_DATA, GAP_LIMITATION, MECHANISM, GENERAL]
// 列: 段落角色 [METHOD, RESULT, GAP_CTR, BACKGROUND, OBJECTIVE]
const W_COMPAT: number[][] = [
  // METHOD, RESULT, GAP_CTR, BKG, OBJECTIVE
  [ +1.5,  -0.5,   -1.0,   -1.0,   -0.5 ], // PROTOCOL
  [ -0.2,  +1.4,   -0.4,   -0.8,   -0.2 ], // EMPIRICAL_DATA
  [ -0.8,  -0.3,   +1.8,   -0.5,   +0.6 ], // GAP_LIMITATION
  [ -0.5,  +0.3,   -0.2,   +1.2,   +0.4 ], // MECHANISM
  [  0.0,   0.0,    0.0,    0.0,    0.0 ], // GENERAL
];

export function calibrateScoreWithRhetoric(
  sRerank: number,
  tauQ: number[], // 5-dim
  rP: number[],   // 5-dim
  options: { beta?: number; maxDelta?: number; baseThreshold?: number } = {}
): number {
  const beta = options.beta ?? 0.6;
  const maxDelta = options.maxDelta ?? 1.2;
  const baseThreshold = options.baseThreshold ?? -4.0; // 过滤极端无关候选

  // 1. 低分保护：语义极其无关的候选绝不提权
  if (sRerank < baseThreshold) {
    return sRerank;
  }

  // 2. 双线性加权: tau_q^T * W * r_p
  let logOddsShift = 0.0;
  for (let i = 0; i < 5; i++) {
    if (tauQ[i] <= 0) continue;
    for (let j = 0; j < 5; j++) {
      logOddsShift += tauQ[i] * W_COMPAT[i][j] * rP[j];
    }
  }

  // 3. 截断保护：防止语义漂移
  const clampedDelta = Math.max(-maxDelta, Math.min(maxDelta, beta * logOddsShift));

  return sRerank + clampedDelta;
}
```

---

### 7.2 子系统 B：Deep Research 科研空白聚类与争议矩阵综合 (Gap Clustering & Controversy Synthesis)

针对 Deep Research 运行，在现状综述与矛盾分析阶段，启动专用的 **Controversy & Gap Mining Worker**：

#### 阶段 1：高置信度空白语句收割 (Harvesting)
在相关文献池（Top 30~50 篇 works）确定后，直接执行 SQLite 快速索引检索：
```sql
SELECT 
    pda.work_id,
    pda.sentence_index,
    pda.quintile,
    pda.rhetorical_role,
    pda.content,
    w.title,
    w.publication_year
FROM paper_discourse_annotations pda
JOIN works w ON pda.work_id = w.id
WHERE pda.work_id IN (:workIds)
  AND pda.rhetorical_role IN ('prior_evidence_gap', 'limitation', 'counter_claim')
ORDER BY pda.work_id, pda.sentence_index;
```

#### 阶段 2：向量化与语义聚类 (Semantic Clustering)
- 调用 `Qwen3-Embedding-8B` 对提取出的 Gap 语句内容进行向量化；
- 执行基于余弦距离的单链接/层次聚类（Agglomerative Clustering with distance threshold $= 0.28$），聚合得到 $M$ 个核心议题簇（Topic Clusters）。每个簇代表领域内一个具体的争议点或未解决问题。

#### 阶段 3：LLM 结构化争议矩阵生成
对每个聚类簇，组装包含论文年份、第一作者、实验对象与原句的 Prompt，调用 `Qwen2.5-32B` 或核心 LLM，生成符合如下 JSON Schema 的结构化知识对象：

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "CiteMineControversyCluster",
  "type": "object",
  "properties": {
    "cluster_id": { "type": "string" },
    "core_scientific_question": { "type": "string", "description": "争议或空白的核心学术表述" },
    "status": { 
      "type": "string", 
      "enum": ["CONSENSUS_GAP", "DIRECT_CONTRADICTION", "CONTEXTUAL_DISCREPANCY", "RESOLVED_RECENTLY"] 
    },
    "key_discrepancy_factor": { 
      "type": "string", 
      "description": "导致结论冲突的核心变量（如：给药剂量、细胞系选择、体外酶学 vs 细胞模型、评价终点差异）" 
    },
    "competing_camps": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "stance": { "type": "string", "description": "支持/反对/发现无活性" },
          "claims": { "type": "string" },
          "evidence_sentences": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "work_id": { "type": "string" },
                "citation_label": { "type": "string" },
                "exact_quote": { "type": "string" },
                "experimental_context": { "type": "string" }
              },
              "required": ["work_id", "exact_quote"]
            }
          }
        },
        "required": ["stance", "claims", "evidence_sentences"]
      }
    },
    "unmet_needs_statement": { 
      "type": "string", 
      "description": "当前领域公认下一步亟待解决的瓶颈" 
    }
  },
  "required": ["cluster_id", "core_scientific_question", "status", "competing_camps"]
}
```

#### 阶段 4：Markdown 综述章节渲染 (DR Report Artifact)
在最终输出的 Deep Research 综述中，自动渲染出专业的学术争议对比表格与溯源脚注，对标高水平综述（如 Nature Reviews Drug Discovery）的写作质感：

| 争议主题 / 未解瓶颈 | 阵营 A：支持/有效发现 | 阵营 B：冲突/无效/局限性发现 | 争议根因诊断 (Contextual Factor) | 溯源依据 |
| :--- | :--- | :--- | :--- | :--- |
| **化合物 8c 对耐药突变株 T790M 的靶向效能** | 报道在纯酶体系中具有皮摩尔级抑制活性 ($IC_{50} = 0.8 \text{ nM}$) | 在 H1975 细胞模型中活性骤降 ($IC_{50} > 10 \mu\text{M}$)，未观察到下游抑癌表型 | 存在细胞膜通透性障碍或血清蛋白高结合率导致的有效游离药物浓度不足 | [Tanaka 2023] vs [Miller 2024] |
| **线粒体通路在细胞凋亡诱导中的必要性** | siRNA 敲降证实依赖 Bax/Bak 介导的细胞色素 C 释放 | Bax/Bak 双敲细胞系中依然观察到同等强度的细胞死亡 | 替代性激活了非凋亡性的铁死亡（Ferroptosis）通路 | [Liu 2022] vs [Chen 2025] |

---

## 8. 调研结论与下一步实施建议 (Actionable Next Steps)

1. **第一优先级（落地子系统 A）**：  
   在 `src/Lib/Retrieval/` 下实现 `RoleScoreCalibrator.ts`，引入对数几率修正公式与 $\pm 1.2$ 的防漂移截断保护。在 42 题回放评测集上盲测协议中验证检索相关率提升，确保检索坍塌率为 0；
2. **第二优先级（落实 Phase 1~4 规划）**：  
   按照 `docs/plans/2026-11-11-background-discourse-gap-mining.md` 既定步骤，上线 Drizzle ORM 的 `paper_discourse_annotations` 表，利用后台闲置算力，异步执行 32B 引言与讨论修辞分析；
3. **第三优先级（拓展 Deep Research 争议综合）**：  
   在 DR 的 Synthesis 模块中挂载争议矩阵组装器，为用户自动输出高质量的“领域卡脖子问题与争议综合图谱”。

---

## 参考文献与关键资源库 (References)

1. **Teufel, S., & Moens, M.** (2002). *Summarizing scientific articles: experiments with argumentative zoning.* Computational Linguistics, 28(4), 409-445. [DOI: 10.1162/089120102762671936](https://doi.org/10.1162/089120102762671936)
2. **Dernoncourt, F., & Lee, J. Y.** (2017). *PubMed 200k RCT: a Dataset for Sequential Sentence Classification in Medical Abstracts.* arXiv:1710.06071. [arXiv:1710.06071](https://arxiv.org/abs/1710.06071)
3. **Wadden, D., Lo, K., Wang, L. L., Cohan, A., & Hajishirzi, H.** (2020). *Fact or Fiction: Verifying Scientific Claims.* EMNLP 2020. [arXiv:2004.14974](https://arxiv.org/abs/2004.14974)
4. **Wadden, D., et al.** (2022). *MultiVerS: Improving scientific claim verification with weak supervision and full-document context.* Findings of NAACL 2022. [arXiv:2112.01640](https://arxiv.org/abs/2112.01640)
5. **Dou, Z., Zhang, Z., Wang, D., Ban, Y., & Zhuang, F.** (2026). *UniFAR: A Unified Facet-Aware Retrieval Framework for Scientific Documents.* arXiv:2602.23766. [arXiv:2602.23766](https://arxiv.org/abs/2602.23766)
6. **Chen, H., Yang, Y., Li, Y., Zhang, M., Hu, B., & Zhang, M.** (2025). *Beyond Chunking: Discourse-Aware Hierarchical Retrieval for Long Document Question Answering (DISRetrieval).* arXiv:2506.06313. [arXiv:2506.06313](https://arxiv.org/abs/2506.06313)
7. **Liu, D., Ding, H., Feng, Q., et al.** (2026). *Disco-RAG: Discourse-Aware Retrieval-Augmented Generation.* ACL 2026 / arXiv:2601.04377. [arXiv:2601.04377](https://arxiv.org/abs/2601.04377)
8. **Sha, et al.** (2026). *Rhetorical-Role-Aware Retrieval-Augmented Generation for Legal Question Answering.* arXiv:2608.06828. [arXiv:2608.06828](https://arxiv.org/abs/2608.06828)
9. **Salem, N. M., White, E. K., Bada, M., & Hunter, L.** (2025). *GAPMAP: Mapping Scientific Knowledge Gaps in Biomedical Literature Using Large Language Models.* arXiv:2510.25055. [arXiv:2510.25055](https://arxiv.org/abs/2510.25055)
10. **Swales, J. M.** (1990). *Genre Analysis: English in academic and research settings.* Cambridge University Press.
11. **Toulmin, S. E.** (1958). *The Uses of Argument.* Cambridge University Press.
12. **Vincze, V., Szarvas, G., Farkas, R., Móra, G., & Csirik, J.** (2008). *The BioScope corpus: biomedical texts annotated for uncertainty, negation and their scopes.* BMC Bioinformatics, 9(Suppl 11), S9. [DOI: 10.1186/1471-2105-9-S11-S9](https://doi.org/10.1186/1471-2105-9-S11-S9)
