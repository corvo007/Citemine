# Query Routing 与 Library Analysis 设计文档

> 日期：2026-03-24（2026-07-01 更新：见 §7.4）
> 状态：查询路由（§4、§8）**已放弃（2026-11-08，用户）**，原因见 `docs/plans/abandoned.md`；库级分析（§5–§7）2026-12-05 由用户改为**搁置**，重启条件与需要重新核对的前提见 `docs/plans/shelved.md`。以下为原搁置时的说明。
> 原状态：搁置中——设计已完整，待解冻。本文档是 **Claude Science 竞品响应的正身形态**（见 [`docs/research/2026-07-01-claude-science-competitive-analysis.md`](../research/2026-07-01-claude-science-competitive-analysis.md) §6–7）
> 前置依赖：~~Phase 8 Deep Research 端到端测试完成~~（已完成）→ 解冻条件更新为"核心证据引擎稳定 + 前端 MVP 完成 + DR provenance 缺陷修复"，见 §7.4

## 1. 设计讨论过程

> 本节记录从问题发现到方案收敛的完整讨论过程，保留推理链条和关键洞察。

### 1.1 问题发现

起因：用户提出"如果用户问的是很大的问题，比如这几篇文章有什么共同点、怎么分类分组、缺口在哪里，怎么办？现在只能针对精确的原文搜索"。

检查了现有系统的能力边界：
- Phase 8 Deep Research 的 Evaluator 有缺口检测能力，Writer 有跨文献综合能力，但整条管线是面向"搜新论文做研究"设计的，不是分析已有库
- `get_corpus_overview` 工具只提供统计摘要（论文数、期刊分布、年份分布），不是语义分析
- 没有论文聚类、分组、分类功能
- 没有跨论文对比功能

### 1.2 四个方向的探讨

提出了 4 个可能的方向：

| 方向 | 思路 | 实现成本 | 分析深度 |
|------|------|---------|---------|
| **A: Library Analysis** | 拉全库 metadata+abstract → 一次 LLM 调用分析 | 低 | 浅（只看摘要） |
| **B: Embedding 聚类** | 利用已有 embedding 做 k-means/HDBSCAN → LLM 打标签 | 中 | 中（数据驱动的结构） |
| **C: DR 库分析变体** | 复用 DR 多 Agent 架构，跳过 online search，只分析已有库 | 高 | 深（全文多轮） |
| **D: Map-Reduce** | Stage 1 每篇提取结构化摘要 → Stage 2 LLM 聚合 | 中 | 中-深（可触及全文） |

### 1.3 关键洞察：B 是 A 和 C 的共用基建

用户提问："A+B 本质是快速回答，而 C 是深度回答，是这样吗？或者说其实 B 是 A 和 C 的基建？"

这个问题揭示了更深层的关系——**B（聚类）不是一个独立的方案，而是 A 和 C 都需要的"语义地图"**：

```
没有 B 的 A = 把 200 篇摘要盲扔给 LLM，靠它自己发现结构
有 B 的 A   = 先告诉 LLM "这个库有 5 个主题簇"，在结构化基础上分析

没有 B 的 C = Coordinator 盲目分解任务，Researcher 不知道库的拓扑
有 B 的 C   = Coordinator 按实际簇分配 agent，Researcher 知道负责哪个区域
```

B 提供的"语义地图"让 A 从"盲猜"变成"按图索骥"，让 C 从"漫游"变成"定向深潜"。

因此实施顺序应该是：B（基建）→ A+B（快速分析）→ C+B（深度分析）。

### 1.4 验证 chunk embedding 能关联到 paper

检查了 `src/Types/Retrieval.ts` 中的 `embeddingRecordSchema`，确认每条 LanceDB 记录包含：
- `workId: z.string()` — 直接关联论文
- `libraryId: z.string()` — 关联库
- `viewType: z.string()` — 区分不同类型的 chunk

这意味着可以从已有数据直接计算 paper-level embedding，不需要额外 API 调用：

```
LanceDB chunks (已有)
  → GROUP BY workId → 每篇论文的所有 chunk vectors
    → mean pooling → paper-level embedding
      → 聚类
```

### 1.5 Mean Pooling 的含义

澄清：mean pooling 不是对文字取平均，是对**向量**取平均。每个 chunk 在入库时已经被 embedding 模型（Qwen3-VL-Embedding-2B）转成了数字向量（1536 维浮点数组），存在 LanceDB 里。

```
论文 A 有 3 个 chunk，每个已经是 1536 维向量：
chunk1.vector = [0.12, -0.45, 0.78, ..., 0.33]
chunk2.vector = [0.08, -0.51, 0.82, ..., 0.29]
chunk3.vector = [0.15, -0.39, 0.71, ..., 0.41]

Mean pooling = 每个维度取平均：
paper_A.vector = [0.117, -0.45, 0.77, ..., 0.343]
```

这个平均向量代表论文在语义空间中的"重心"。SPECTER2（Allen AI, ACL 2023）验证了这是学术论文 embedding 聚合的最佳默认策略。

原文段落的 mean pooling vs 摘要的单独 embedding：前者包含方法、实验、结论的全部信息更全面，后者更聚焦但需要额外 API 调用。

### 1.6 发现 dense_summary 从未实现

审查 `src/Services/Ingestion/ObjectProjection.ts` 后发现：`dense_summary` 在 viewType 枚举中定义了，但 `ObjectProjection.ts` 中从未生成这个 viewType。实际产出的 view 只有 `lexical_text`、`caption_text`、`structure_summary`、`table_row`、`keywords`、`visual_embedding`。

因此聚类应使用 `lexical_text` chunk 的 mean pooling，不能依赖不存在的 `dense_summary`。聚类时应排除 `caption_text`（噪音大）、`keywords`（维度少）、`table_row`（数据行非语义内容）。

### 1.7 快速模式不只是摘要

讨论"快速模式就是只根据摘要回答吗"时，意识到已有全文数据完全可以利用。快速模式内部也有深浅之分：

- **Level 1**：metadata + abstract（一次调用，≤70K tokens）→ "大致分几类"
- **Level 2**：聚类 + 每个簇的代表性 chunks（一次调用，≤100K tokens）→ "每个方向的核心方法和发现"
- **Level 3**：map-reduce（N次 + 1次合并）→ 每篇用全文提取结构化信息 → "方法论上的矛盾"

**聚类在这里的作用不只是分组，更是信息压缩**。200 篇论文的全文塞不进 context，但聚成 5 个簇、每个簇选 3 篇代表论文的关键 chunks，就从 "200 篇 × 全文" 压缩到 "15 篇 × 关键段落"。

### 1.8 Query Routing 的调研发现

调研发现 OpenAI 2025 年 4 月已在两个产品中部署了 query routing（API 成本 ↓40%，ChatGPT 延迟 ↓35%）。学术界的 Adaptive-RAG（NAACL 2024）验证了"路由到不同检索策略"比一刀切效果更好且更准确——简单问题走多步检索反而引入噪音。

用户联想到："确实可以让一个小模型做路由，动态路由到不同的模式、不同的管线，OpenAI 就用的这项技术来减少成本，只不过我们是用来增强体验。"

这引出了两层正交的路由：
- **检索层路由**：Query → 不同检索管线（增强体验）— 本文档的主题
- **模型层路由**：Prompt → 不同 LLM（降低成本）— 独立优化方向

### 1.9 RL 演进路线

用户提出："是不是还可以 RL，等用户多了拿到足够数据之后就真可以训练一个特化的小模型来路由了，初期可以靠关键词 + 快速通用小模型。"

这与 RouteLLM 验证的路径完全吻合：他们用 Chatbot Arena 的人类偏好数据训练路由器，本质就是 RLHF 应用在路由决策上。

关键反馈信号中，**"用户手动切换到 Deep Research"是最有价值的负样本**——直接说明"这个 query 被路由到了错误的管线"。

RouteLLM 还发现路由器学到的是"query 复杂度"而非"适合哪个具体模型"，切换底层 LLM 不影响路由效果。

### 1.10 产品边界决策

讨论后确认：快速搜索和 Deep Research 保持分离（用户主动选择），原因是计费不同、用户预期不同。路由只在快速搜索内部做子管线分发。

---

## 2. 问题陈述（详见 §1.1）

## 3. 产品边界

### 三种模式保持分离：期刊推荐 / 快速搜索 / Deep Research

三种模式是**用户主动选择的独立入口**，不做自动路由跨越，原因：

1. **计费模型不同**：期刊推荐几乎零 LLM 成本（主要是 embedding），快速搜索消耗中等 token，DR 消耗大量 token（多 Agent × 多轮）
2. **用户预期不同**：期刊推荐期望投稿建议，快速搜索期望秒级文献问答，DR 期望分钟级研究报告
3. **操作模型不同**：三者的交互范式完全不同

**技术上完全可以做成单一聊天框**：动态路由（关键词 + embedding 语义）或 LLM with tools 都能识别用户意图并分发到对应管线，用户说什么都能接住。**但主动选择不这么做**——原因是路由出错的代价不对称：路由正确用户无感，路由错误体验直接崩（等了 2 分钟 DR 发现是个简单问题）。显式选择让用户在点击的瞬间就建立了正确预期，同样的等待时间容忍度完全不同。OpenAI/Google 同样有能力做全自动路由，但依然保留手动模式切换，本质原因相同——显式选择是用户控制感的一部分。

**路由只在快速搜索内部做子管线分发**（Tier 1-4），不跨越三种模式的边界。

## 4. 快速搜索内部的 Query Routing

### 4.1 4 级路由分类

基于学术搜索日志研究（PubMed/IEEE Xplore/ACM DL 的 query 意图分析），4 级分类有实证支持：

```
用户 query（快速搜索入口）
  │
  ├─ Tier 1: Factoid/Lookup
  │   "AlphaFold 是哪年发表的？" "张三有哪些论文？"
  │   → FTS 直接查 metadata，不需要 embedding 检索
  │   → 响应时间目标：< 1s
  │
  ├─ Tier 2: Extractive（现有管线）
  │   "transformer 的 attention 机制是怎么工作的？"
  │   → FTS + ANN + Reranker + Evidence + Answer
  │   → 响应时间目标：< 5s 首条证据，< 30s 完成
  │
  ├─ Tier 3: Analytical（新管线）
  │   "这些论文有什么共同点？" "方法论有什么差异？"
  │   → 聚类 + 全库摘要/chunks → LLM 综合分析
  │   → 响应时间目标：< 15s
  │
  └─ Tier 4: Meta-Analytical（新管线，复杂度最高）
      "这个领域的发展脉络是什么？" "研究缺口在哪里？"
      → 聚类 + map-reduce + 缺口检测 → 结构化分析报告
      → 响应时间目标：< 30s
```

**为什么不自动升级到 Deep Research**：即使 Tier 4 也是基于**已有库内论文**的分析，不触发 online search。用户如果觉得库内分析不够，可以自行选择 DR 入口。

### 4.2 路由决策机制

推荐三阶段混合路由，从快到慢逐级兜底：

**Stage 1：关键词快速预筛（< 1ms）**

```
"综述/review/survey/overview/总结"  → 提示用户可考虑 Deep Research
"共同点/分类/趋势/缺口/比较/异同"  → Analytical
"对比/区别/差异/versus/vs"          → Analytical
含 DOI / arXiv ID / 精确论文标题    → Factoid
含具体作者名 + "论文/paper"          → Factoid
```

Stage 1 能覆盖约 60% 的明确意图 query。

**Stage 2：Embedding 语义路由（~5ms）**

仅对 Stage 1 未命中的 query：

1. 预定义每个路由 5-10 个示例句子（中英双语）
2. 用现有 embedding 服务（vLLM :8080）把示例 embed → 取平均 → 路由质心
3. Query embed → 与 4 个质心算 cosine similarity
4. 最高 similarity > 0.45 → 对应路由
5. 全部 < 0.45 → 默认 Extractive

路由质心在服务启动时一次性计算，运行时只需一次 embedding API 调用。

**Stage 3：语料感知修正**

路由决策后，根据库状态做修正：

| 条件 | 修正 |
|------|------|
| library 论文数 < 5 | 压制 Analytical/Meta-Analytical，降级为 Extractive |
| 预检索命中 < 3 篇 | 建议 "online search 扩充后再分析" |
| library 论文数 > 500 | Analytical 考虑使用 map-reduce 而非 context stuffing |

### 4.3 学术支撑

| 论文 | 核心贡献 | 与本设计的关系 |
|------|---------|---------------|
| **Adaptive-RAG** (NAACL 2024, arXiv:2403.14403) | 小模型分类器路由到 3 级检索复杂度（无检索/单步/多步） | 直接验证了"路由到不同检索策略"比一刀切效果更好 |
| **RAG-Router** (2025, arXiv:2501.09136) | 按 query 类型路由到不同知识源（向量库/SQL/知识图谱） | 多源路由的统一框架 |
| **RouteLLM** (LMSYS 2024, arXiv:2407.00066) | 4 种路由器架构，85% 成本节省 | 模型级路由，可用于 answer 生成阶段 |
| **FrugalGPT** (Stanford 2023, arXiv:2305.05176) | LLM 级联：先试便宜模型，质量不够再升级 | answer 生成的成本优化 |
| **GraphRAG** (Microsoft 2024, arXiv:2404.16130) | 证明标准 RAG 对全局理解类问题系统性失败 | 验证了 Analytical 管线的必要性 |

**Adaptive-RAG 的关键发现**：简单问题走多步检索反而引入噪音，降低准确率。路由不只是省成本，是真的提升质量。

### 4.4 OpenAI 的路由实践（2025 年 4 月确认）

OpenAI 在两个产品中部署了路由：

- **API Model Routing**（4月16日）：o4-mini ↔ GPT-4.1，**成本 ↓40%**
- **ChatGPT Model Routing**（4月24日）：同上，**延迟 ↓35%**，80% 响应更快

反直觉的路由方向：简单问题 → GPT-4.1（指令跟随强），复杂推理 → o4-mini（推理强）。不是"简单用小模型"，而是"各模型用在擅长的场景"。

来源：[OpenAI API Model Routing](https://openai.com/index/api-model-routing/), [OpenAI ChatGPT Routing](https://openai.com/index/introducing-model-routing/), [System Card](https://openai.com/index/api-model-routing-system-card/)

## 5. Library Analysis 管线（Tier 3/4 的后端）

### 5.1 信息源层级

现有数据中已经包含丰富的信息，关键是按 token 预算选择合适的层级：

| 信息源 | 已有？ | 200 篇 token 量 | 适合的问题类型 |
|--------|--------|----------------|---------------|
| metadata（标题/年份/期刊/引用数） | ✓ SQLite works 表 | ~15K | 趋势、分布、高被引 |
| abstract | ✓ SQLite works 表 | ~40-70K | 主题分类、共同点、概览 |
| lexical_text chunks | ✓ SQLite contexts 表 | ~200-400K | 方法对比、结论对比 |
| 全文 chunks | ✓ SQLite contexts 表 | 1.6M-8M | 细粒度矛盾、证据链 |

### 5.2 Tier 3: Analytical — Context Stuffing 模式

200 篇论文 × 摘要 ≈ 40-70K tokens，**直接塞进一次 LLM 调用**，不需要 map-reduce。

**流程**：

```
1. 拉取当前 library 所有论文的 metadata + abstract
2. 如果有聚类结果（Layer 2 基建），附上簇标签和结构
3. 根据问题类型选择 prompt 模板
4. 单次 LLM 调用，SSE 流式输出
```

**按问题类型的 prompt 策略**：

| 问题类型 | 给 LLM 的输入 | 期望输出 |
|---------|-------------|---------|
| 共同点/差异 | 所有摘要 + "分析这些论文的共性和差异" | 结构化对比报告 |
| 分类/分组 | 所有摘要 + 聚类标签 | 带标签的分组 + 每组摘要 |
| 趋势 | 摘要按年份排序 + "分析研究演进" | 时间线叙述 |
| 缺口 | 所有摘要 + 聚类标签 + "什么相关主题缺失？" | 缺口列表 + 建议搜索方向 |

**聚类增强**（有 Layer 2 基建时）：

Context stuffing 从"盲分析 200 篇摘要"变成"这里有 N 个主题簇，每个簇的代表论文是 ..."。**聚类不只是分组，更是信息压缩**——200 篇论文的全文塞不进 context，但如果聚成 5 个簇，每个簇选 3 篇代表论文的关键 chunks，就从 200 篇 × 全文 压缩到 15 篇 × 关键段落，既用到了全文信息，又控制了 token 量。

### 5.3 Tier 4: Meta-Analytical — Map-Reduce 模式

当问题需要全文级深度分析（不只是摘要），或库超过 500 篇时：

**Map 阶段（并行）**：

```
每篇论文提取结构化信息 →
{
  "main_contribution": "1-2 sentences",
  "methods_used": ["method1", "method2"],
  "problem_domain": "specific area",
  "key_findings": ["finding1", "finding2"],
  "limitations_acknowledged": ["limitation1"],
  "datasets_benchmarks": ["dataset1"],
  "future_work_mentioned": ["direction1"]
}
```

**Reduce 阶段（单次调用）**：

收集所有 map 输出（200 篇 × ~300 tokens = ~60K tokens），单次 LLM 调用做综合分析。

**何时用 map-reduce vs context stuffing**：

| 条件 | 策略 |
|------|------|
| 论文数 ≤ 200 且只需摘要级分析 | Context stuffing（一次调用） |
| 论文数 ≤ 200 但需全文级分析 | Map-reduce（全文 → 结构化提取 → 合并） |
| 论文数 > 500 | Map-reduce 必需 |
| 论文数 > 1000 | 分层 map-reduce（RAPTOR 风格递归摘要） |

### 5.4 学术支撑

| 论文/系统 | 核心方法 | 与本设计的关系 |
|----------|---------|---------------|
| **AutoSurvey** (2024, arXiv:2406.10252) | 摘要做大纲，body 前 1500 tokens 做细节，chunk-then-merge 缩放 | 最成熟的学术语料分析管线参考 |
| **RAPTOR** (Stanford 2024, arXiv:2401.18059) | 递归层级摘要：embed→聚类→摘要→再 embed→再聚类→... | 1000+ 论文场景的缩放方案 |
| **ResearchAgent** (2024, arXiv:2404.07738) | 实体中心知识图谱：提取 (概念, 方法, 任务) 三元组 → 未探索组合 = 缺口 | 最有原则的缺口分析方法 |
| **ScholarQA** (AllenAI 2025, arXiv:2504.10322) | 10K 语料级问题 × 10 领域，900K 论文评测 | 最相关的语料分析 benchmark |

## 6. 聚类基建

### 6.1 为什么需要聚类

聚类是 Analytical 管线和 Meta-Analytical 管线的共用基建：

- **对 Tier 3（快速分析）**：信息压缩器 — 把全文信息浓缩为"N 个簇 × 代表论文"
- **对 Tier 4（深度分析）**：任务分配器 — 按簇结构化分解分析任务
- **对缺口分析**：簇间空白 = 潜在研究缺口
- **对未来 DR 库分析模式**：Coordinator 按簇分配 Research Agent

### 6.2 Paper-Level Embedding 聚合

> 2026-12-05 更正：SPECTER2 的做法是标题加摘要取首个 token，不是段落向量取平均，下文的引用不成立；`embeddingRecordSchema` 现已没有 `libraryId`。实测后的表示方法见 `docs/plans/2026-12-05-library-analysis-clustering.md` §3.2。

LanceDB 中已有 chunk-level embedding（`embeddingRecordSchema`），每条记录包含 `workId` 和 `libraryId` 字段。

**聚合策略**：Mean pooling

```
论文 A 的所有 lexical_text chunk embeddings
  → 按维度取平均 → 一个向量代表论文 A
```

SPECTER2（Allen AI, ACL 2023, arXiv:2305.06566）验证了 mean pooling 是学术论文 embedding 聚合的最佳默认策略。

**viewType 选择**：

当前实际生成的 viewType 及其用途：

| viewType | 来源 | 适合聚类？ | 原因 |
|----------|------|-----------|------|
| `lexical_text` | 每个 text/table chunk 的原文 | ✓ 主要信号 | 论文核心内容 |
| `caption_text` | 图表标题 | ✗ 排除 | 噪音大，语义信息少 |
| `structure_summary` | 表格摘要 | ✗ 排除 | 仅表格有，覆盖不均 |
| `table_row` | 表格每行 | ✗ 排除 | 数据行，非语义内容 |
| `keywords` | 图表关键词 | ✗ 排除 | 维度太少 |
| `visual_embedding` | 图片+标题 | ✗ 排除 | 多模态，不可混用 |

注意：`dense_summary` viewType 在枚举中定义了但**从未被生成**（ObjectProjection.ts 中没有产出逻辑）。如果需要更精准的 paper-level 表示，后续可以考虑实现 dense_summary 生成。

### 6.3 聚类算法选型

> 2026-12-05 更正：「必须先降维」只对密度聚类成立；HDBSCAN 在这一规模下噪声比例过高，不采用 Python 服务。实测选用 Ward，见 `docs/plans/2026-12-05-library-analysis-clustering.md` §2.2–§2.3。

**核心约束**：1536-2048 维 embedding 不能直接聚类（curse of dimensionality），密度算法在 >50 维时失效（HDBSCAN 文档明确警告）。必须先降维。

#### 方案 A：PCA + k-means（纯 Node.js）

```
paper embeddings (2048D)
  → ml-pca 降维 → 50D
    → ml-kmeans 聚类，K=2..√N 跑 silhouette score 选最优 K
```

| 优点 | 缺点 |
|------|------|
| 纯 TypeScript，零 native dep | k-means 需要预设 K（用 silhouette 自动选） |
| ml-pca + ml-kmeans 成熟稳定 | 假设球形簇，不适合不规则形状 |
| 无额外基建 | 不能输出"噪音点"（强制分配所有论文） |

#### 方案 B：Python 微服务 UMAP + HDBSCAN（最佳质量）

```
POST /cluster { vectors: [...], min_cluster_size: 5 }
→ Python: umap-learn 降维 → hdbscan 聚类
→ 返回 { labels: [...], centroids: [...] }
```

| 优点 | 缺点 |
|------|------|
| 学术标准做法（UMAP+HDBSCAN 是最佳实践） | 多一个 Python 服务 |
| 自动发现 K | 增加部署复杂度 |
| 能输出噪音点（不属于任何簇的离群论文） | 但复用 vLLM 服务器主机即可 |
| HDBSCAN 处理不等大小簇表现优秀 | |

**推荐**：方案 B。理由：

1. Python 的 umap-learn + hdbscan 是该领域的标准工具，JS 实现（umap-js 4 年未更新，ml-hdbscan v0.1.2）质量不可靠
2. 项目已有 vLLM 服务器（Python），加一个 ~50 行的 FastAPI endpoint 成本极低
3. HDBSCAN 能自动发现簇数量且输出噪音点，比 k-means 更适合学术论文的不规则分布
4. 符合项目已有的"ML 推理通过 API 调用"模式（embedding/reranker/OCR 都是 API）

#### JS 生态现状

| 包 | 最新发布 | 状态 |
|----|---------|------|
| `umap-js` (PAIR-code) | 4 年前 v1.3.3 | 废弃 |
| `ml-hdbscan` (mljs) | ~2 年前 v0.1.2 | 预发布，低成熟度 |
| `ml-kmeans` (mljs) | ~3 年前 v6.0.0 | 稳定，81 dependents |
| `ml-pca` (mljs) | ~2 年前 v4.1.1 | 稳定，~30K 周下载 |

### 6.4 聚类结果存储与更新

**存储**：SQLite `works` 表新增 `clusterId` 和 `clusterLabel` 字段（或独立 `paper_clusters` 表）。

**更新策略**：

| 库规模 | 策略 |
|--------|------|
| ≤ 200 篇 | 按需计算（用户触发分析时实时聚类，~2-5s） |
| 200-1000 篇 | 预计算 + 增量：ingestion 完成后触发重新聚类，存入 DB |
| > 1000 篇 | 增量分配：新论文计算与现有质心的 cosine similarity → 分入最近簇 → 质量下降时全量重聚类 |

### 6.5 簇标签生成

聚类产出的是数字 label（0, 1, 2, ...），需要 LLM 翻译为人类可读的主题名。

**方法**：每个簇取 top-3 代表论文的标题 + 摘要 → 提交 LLM → 输出簇标签（10 字以内）+ 簇描述（1-2 句话）。

```
Cluster 0 (15 papers):
  - "Attention Is All You Need" (2017)
  - "BERT: Pre-training of Deep Bidirectional..." (2019)
  - "Language Models are Few-Shot Learners" (2020)

→ LLM: { label: "Transformer 架构与预训练", description: "基于 self-attention 的模型架构演进..." }
```

### 6.6 缺口检测

**基于聚类的缺口分析**：

1. **簇间空白**：embedding 空间中两个簇之间的低密度区域 → 缺少桥接研究
2. **小簇信号**：1-3 篇论文的簇 → 新兴方向或覆盖不足
3. **噪音点**：HDBSCAN 输出的 cluster=-1 论文 → 主题孤立，可能是跨学科或新方向
4. **LLM 补充**：给出已有簇标签 → 问 "在一个成熟领域中，什么相关主题明显缺失？"

更有原则的方法（ResearchAgent, arXiv:2404.07738）：

```
每篇论文提取 → (概念, 方法, 任务) 三元组
构建知识图谱 → 哪些 (概念, 方法) 组合已被研究
未探索的组合 = 研究缺口
```

## 7. 竞品分析：库级分析能力对比

### 7.1 对比矩阵

> 2026-12-05 更正：Elicit 当前帮助中心找不到自动主题聚类，它的库只有手工标签与集合，主题只出现在报告正文里；最接近的商业实现是 Litmaps Semantic map。见 `docs/plans/2026-12-05-library-analysis-clustering.md` §2.2。

| 工具 | 用户自有集合 | NL 问答 | 主题聚类 | 缺口分析 | 引用/时序可视化 | 趋势检测 |
|------|------------|--------|---------|---------|--------------|---------|
| **Elicit Synthesis** | ✓ | 结构化提取 | ✓ (自动) | ✓ | ✗ | ✗ |
| **Undermind** | ✗ (自建) | ✓ (深度) | ✓ (报告内) | ✓ (显式) | ✗ | ✗ |
| **VOSviewer** | ✓ | ✗ | ✓ | ✗ | ✓ | ✗ |
| **CiteSpace** | ✓ | ✗ | ✓ | ✗ | ✓ | ✓ (burst) |
| **Connected Papers** | ✗ (单篇种子) | ✗ | 视觉隐式 | ✗ | ✓ | ✗ |
| **Litmaps** | ✓ | ✗ | 视觉隐式 | ✗ | ✓ | ✓ (timeline) |
| **Research Rabbit** | ✓ | ✗ | 视觉隐式 | ✗ | ✓ | ✗ |
| **Consensus** | ✗ | ✓ | ✗ | ✗ | ✗ | ✗ |
| **Semantic Scholar** | 部分 | ✗ | ✗ | ✗ | ✗ | ✗ |
| **Claude Science**（2026-06-30） | ✓ | ✓ | ✓ (LLM 分类) | ✓ | 部分 (引用数+趋势图) | ✓ |
| **CiteMine（目标）** | **✓** | **✓** | **✓** | **✓** | **待做** | **待做** |

> Claude Science 2026-07-01 实测已现场覆盖 (a 用户自有库 + b NL 问答 + c 聚类 + d 缺口/定位)，看似把 §7.2 空白填满——**但它是摘要/metadata 级、单源 PubMed、无全文深度、无"定位我的工作"的全文版**。它填的是浅的一半，深的一半仍是 CiteMine 独占。详见 §7.4。

### 7.2 没人填好的空白

**没有工具同时做到**：(a) 用户自己的论文集 + (b) 自然语言问答 + (c) 研究缺口识别 + (d) 引用网络可视化。

- Elicit Synthesis 最接近（a+c），但 NL 问答能力有限（只能做结构化提取，不能自由问答）
- Undermind 做到了 (b+c)，但不接受用户自有集合——它自己去搜论文
- VOSviewer/CiteSpace 做到了 (a+d)，但没有 NL 接口

CiteMine 的差异化：**用户自有库 + 自然语言问答 + 全文级分析 + 缺口检测**，后续叠加可视化。

### 7.3 值得借鉴的竞品特性

| 特性 | 来源 | 价值 |
|------|------|------|
| Consensus Meter（科学共识度量表） | Consensus | 视觉化展示"84% 的论文支持此观点" |
| 时序叠加着色（节点按发表年份着色） | VOSviewer | 一张图看出领域往哪走 |
| Citation burst 检测（突然被大量引用的论文） | CiteSpace | 发现新兴研究前沿 |
| 过程透明度侧边栏（已读/略读/排除） | Undermind | 建立用户对 AI 分析的信任 |
| Discover Alerts（库变化提醒） | Litmaps | 把静态库变成活系统 |
| 逐 claim 证据强度指示 | Undermind | "12 篇论文支持" vs "1 篇有方法论局限" |

### 7.4 2026-07-01 更新：Claude Science 实测验证与 map-as-funnel 形态

> 完整分析见 [`docs/research/2026-07-01-claude-science-competitive-analysis.md`](../research/2026-07-01-claude-science-competitive-analysis.md)。本节把该调研结论回灌到本计划，明确差异化形态、新增功能与解冻条件。

**竞品变化**：Anthropic 2026-06-30 发布的 Claude Science 现场演示了本文档 §5–6 设想的库级分析能力。2026-07-01 实测用它 map 用户自己的子领域（apoferritin 纳米笼递送）：读上传论文锁定领域 → PubMed 577 篇 → 核心 424 篇 → LLM 分 12 主题 → 引用加权 + 4-panel 趋势图 → **定位了用户自己的论文**（"你的邻域 carrier engineering + deep penetration，'deep penetration' 很少作为主题 → positioning 机会"）。即 §7.2 那个"没人填好的空白"，被填了一半。

**但填的是浅的一半**。它的路径是**摘要/metadata 级、单源 PubMed（OpenAlex 503 退化）、LLM 分类**——正对应本文档 §5.2 Tier 3 Context Stuffing（摘要级），没有 §5.3 Tier 4 的全文 map-reduce，也没有用全文内容做"定位我的工作"。

**由此收敛出三点，修正本计划的战略排序：**

1. **bibliometric map 本身是 commodity，不做 standalone。** Claude Science + Elicit + ResearchRabbit + Connected Papers + VOSviewer 都做（§7.1）。且 map 是 **metadata 高度**的活——数主题/趋势不需要全文，在 map 上 CiteMine 的全文护城河**边际递减**（为任务不需要的深度付费）。**§6 聚类 + §5.2 Tier 3 是导航层（钩子），不是差异化本身。**

2. **独占且可防御的是"证据支撑的 map + 全文深度那一跳 + 定位我的工作"。** 别人的 map 点不进全文证据综合（§5.3 Tier 4），也没有用户全文库。CiteMine 的差异化 = map 每个节点/热点**可一键钻进 Tier 4 全文证据综合** + 用**用户库全文段落级内容**定位其贡献。这是 §7.2 空白里"深的那一半"，只有 CiteMine 能占。**map 是钩子，全文深度那一跳是肉。**

3. **架构分层落地（修正 §5、§9 的资源分配）：**
   - **landscape 层用 metadata**（§5.2 Tier 3 + §6 聚类）——便宜、广、跟 Claude Science 一样快，负责"领域啥样"
   - **全文深度（§5.3 Tier 4）只花在两处**：(a) 用户自己工作的**研究定位**（新增，见下）；(b) 用户点进去的那个热点 cluster
   - 不为整张 map 付全文 OCR 的钱

**新增功能：研究定位（Position My Work）** —— §5/§6 原本只有面向全库的"缺口检测"，缺"定位用户自己的贡献"。这是最强楔子：(1) 天生个性化（需用户库 = CiteMine 独占）；(2) 恰是全文深度真正兑现价值处（按论文**全文内容**定位，非摘要）；(3) 通向 backlog 的 future 写作产品（定位贡献 → 写 intro/related work）。实现草图：用户指定"我的论文"→ 全文抽取其 (贡献/方法/结论) → 投影到库的语义 map（§6 聚类空间）→ 输出"你在哪个簇、最近邻是谁、空位在哪、与谁竞争/互补"。

**解冻条件**：本计划前置依赖（Phase 8 DR E2E）已完成，但**不立即启动**。新解冻条件 = **核心证据引擎稳定 + 前端 MVP 完成 + DR provenance 三缺陷修复**（见竞品分析 §3.4：`[1]` 被引 34 次 / 掉引用 / 11 篇 Unknown 期刊——否则 map-as-funnel 点进去的全文证据本身有掉引用/Unknown 期刊，护城河露洞）。位于短期优先级"前端 → 开源"之后。

**MCP 分发**：本能力应同时以 MCP 工具暴露（`map_library` / `position_paper` / `analyze_cluster`），使 Claude Science 等 workstation 在需要深度库分析时**调用 CiteMine**，而非各自实现浅版。呼应 thin-client 架构不变量与竞品分析 §8 的"MCP 抢窗口"结论。

## 8. 路由器演进路线（数据飞轮）

### 8.1 四阶段演进

```
Phase 1（冷启动，零数据）
│  关键词规则 + embedding 语义路由
│  → 开始积累 query log
│
Phase 2（百级数据）
│  用积累的 query 做路由质心优化
│  → 开始收集隐式反馈信号
│
Phase 3（千级数据）
│  Fine-tune 小分类器（BERT-scale ~110M）
│  训练数据 = query log + 自动标签
│  → 用户量增长
│
Phase 4（万级数据 + 显式反馈）
   RL 优化路由策略
   reward signal = 用户满意度指标
```

### 8.2 自动标签生成（无需人工标注）

Adaptive-RAG 的做法：不需要人工标注训练数据。用"哪条管线实际产出了好结果"作为自动标签。

对 CiteMine：跑所有 4 条管线，比较输出质量（通过 LLM-as-judge 评分），最佳管线 = 正确标签。成本高但只需跑一次构建训练集。

### 8.3 反馈信号采集（从 Phase 1 开始埋点）

**隐式信号（零 UI 改动）**：

| 信号 | 含义 | 路由反馈 |
|------|------|---------|
| 用户读完回答（停留时间长） | 回答有用 | 路由正确 |
| 用户点击引用的论文 | 证据被信任 | 路由正确 |
| 用户重新提问相同话题 | 第一次不满意 | 路由可能错误 |
| **用户手动切换到 Deep Research** | 快速模式不够深 | **路由应该升级**（关键负样本） |
| 回答后立刻新建 query | 可能不满意 | 路由可能错误 |

**显式信号（需要 UI）**：

| 信号 | 含义 |
|------|------|
| 点击"有用/没用" | 直接质量反馈 |
| 点击"回答太浅" | 应该用更深的管线 |
| 点击"我想要的是 ..." | 路由意图纠正 |

### 8.4 RouteLLM 的关键发现（迁移学习）

RouteLLM (LMSYS 2024) 发现：在 GPT-4/Mixtral 上训练的路由器，直接迁移到 Claude/Llama 对上也能用，不需要重新训练。这说明路由器学到的是"query 的复杂度"而非"适合哪个具体模型"——一种与模型无关的通用能力。

对 CiteMine 的意义：训练出的路由器在切换底层 LLM provider 时不会失效。

### 8.5 模型级路由（正交于检索路由）

检索路由决定 query 走哪条管线，模型路由决定 answer 生成用哪个 LLM。两层可以叠加：

| 层 | 路由什么 | 目的 |
|----|---------|------|
| 检索层路由 | Query → 不同检索管线 | 增强体验 |
| 模型层路由 | Prompt → 不同 LLM | 降低成本 |

模型级路由的实现（FrugalGPT 级联模式）：

```
Answer prompt → Haiku/Flash（便宜快速）→ 质量检查
  OK → 返回
  不够 → Sonnet/GPT-4o（中等）→ 质量检查
    OK → 返回
    不够 → Opus/GPT-4（最强）→ 返回
```

此为独立优化方向，不在本文档实施范围内。

## 9. 实施优先级

### 建议顺序

1. **Query Router（Phase 1 冷启动版）**
   - 关键词预筛 + embedding 语义路由
   - ~80 行 TypeScript，复用现有 embedding 服务
   - 前置条件：无

2. **Tier 3 Analytical 管线**
   - 拉全库 metadata + abstract → context stuffing → LLM 分析 → SSE 流式输出
   - 复用现有 answer 生成的 SSE 管线
   - 前置条件：Query Router

3. **聚类基建（Python 微服务）**
   - ~50 行 FastAPI：POST vectors → UMAP + HDBSCAN → 返回 labels
   - 部署在 vLLM 服务器同一主机
   - 前置条件：无（可与 1、2 并行）

4. **聚类增强 Tier 3**
   - 聚类结果注入 Analytical prompt
   - 代表论文 chunks 替代全量摘要
   - 前置条件：2 + 3

5. **Tier 4 Meta-Analytical 管线**
   - Map-reduce 全文结构化提取 + 合并分析
   - 前置条件：2

6. **反馈埋点**
   - query log 记录 + 隐式信号采集
   - 前置条件：无（越早越好）

## 10. 开放问题

1. **聚类粒度**：用户能否控制聚类的精细程度？（HDBSCAN 的 `min_cluster_size` 参数）
2. **多语言 query 路由**：中英混合 query 的路由准确性需要双语路由质心
3. **跨库分析**：用户是否需要跨多个 library 做分析？（当前设计是 per-library）
4. **可视化**：聚类结果的前端展示（bubble chart? network graph? timeline?）待前端设计时决定
5. **Tier 3 vs Tier 4 的边界**：需要实际运行后根据效果调整分界线
6. **Python 微服务的生命周期管理**：是常驻服务还是按需启动？
7. **dense_summary viewType**：是否值得实现？可以提供更精准的 paper-level embedding
8. **LLM with tools 替代显式路由（待实测验证）**：用户提出一种替代架构——不做显式路由和多管线分发，而是给单个 LLM 提供一组工具（`search_library`、`get_paper_details`、`get_library_overview`、`get_all_abstracts` 等），让 LLM 自行决定调用哪些工具来回答问题。

   **架构对比**：
   ```
   方案 A（显式路由 + 多管线）：
     Router → Factoid 管线
            → Extractive 管线
            → Analytical 管线
            → Meta-Analytical 管线
     需要：路由器 + 4 条管线 + 各自的 prompt

   方案 B（LLM with tools，无路由）：
     LLM 看到 query + 工具列表 → 自己决定调哪些工具 → 生成回答
     需要：一组工具 + 一个 prompt
   ```

   **方案 B 的优势**：
   - 消解路由问题——LLM 本身就是路由器
   - 天然处理混合型 query（如"transformer 和 mamba 的区别，各有几篇"——既要精确检索又要统计，固定管线选哪条都不对）
   - 工程复杂度低
   - 可并行调多个工具

   **主要 tradeoff**：

   | 维度 | 固定管线 | LLM with tools |
   |------|---------|---------------|
   | 首条证据延迟 | 可控（< 5s） | 不可控（取决于 LLM 选了几个工具） |
   | SSE 流式体验 | 检索完立刻推 evidence | 工具全部返回后才开始生成 |
   | 成本 | 可预测 | 取决于 LLM 选了多少工具 |
   | 混合型 query | 只能选一条管线 | 自然处理 |
   | 可预测性 | 高（固定步骤） | 低（LLM 可能做出意外选择） |
   | 工程复杂度 | 高（路由器 + 4 管线） | 低（一组工具 + 一个 prompt） |

   **流式体验问题可缓解**：工具调用时推 SSE progress 事件（"正在检索..."、"找到 15 篇相关论文"），本质上就是现有 DR 管线的 progress 事件机制。

   **潜在混合方案**：简单 query（关键词预筛命中，< 10 tokens 且无分析类关键词）走固定管线保持秒级响应，复杂/混合 query 走 LLM with tools。

   纸面分析无法定论，**需要实现后用实际查询测试体验再决定**是走固定管线、LLM with tools、还是混合方案。

## 11. 参考文献

### Query Routing
- [Adaptive-RAG (NAACL 2024)](https://arxiv.org/abs/2403.14403)
- [RAG-Router (2025)](https://arxiv.org/abs/2501.09136)
- [RouteLLM (LMSYS 2024)](https://arxiv.org/abs/2407.00066) | [GitHub](https://github.com/lm-sys/RouteLLM) | [Blog](https://lmsys.org/blog/2024-07-01-routellm/)
- [FrugalGPT (Stanford 2023)](https://arxiv.org/abs/2305.05176)
- [AutoMix (EMNLP 2024)](https://arxiv.org/abs/2310.12963) | [ACL Anthology](https://aclanthology.org/2024.findings-emnlp.144)
- [Hybrid LLM (2024)](https://arxiv.org/abs/2406.18665)
- [OpenAI API Model Routing (2025-04)](https://openai.com/index/api-model-routing/)
- [OpenAI ChatGPT Model Routing (2025-04)](https://openai.com/index/introducing-model-routing/)
- [Semantic Router (Aurelio Labs)](https://github.com/aurelio-labs/semantic-router)

### Library Analysis & Corpus Synthesis
- [GraphRAG (Microsoft 2024)](https://arxiv.org/abs/2404.16130)
- [AutoSurvey (2024)](https://arxiv.org/abs/2406.10252) | [GitHub](https://github.com/AutoSurvey-968/AutoSurvey)
- [RAPTOR (Stanford 2024)](https://arxiv.org/abs/2401.18059)
- [ResearchAgent (2024)](https://arxiv.org/abs/2404.07738)
- [ScholarQA (AllenAI 2025)](https://arxiv.org/abs/2504.10322)

### Embedding & Clustering
- [SPECTER2 (Allen AI, ACL 2023)](https://arxiv.org/abs/2305.06566)
- [HDBSCAN high-dimensional FAQ](https://hdbscan.readthedocs.io/en/latest/faq.html)
- [UMAP + HDBSCAN for clustering](https://umap-learn.readthedocs.io/en/latest/clustering.html)
- [LLM-Guided Semantic-Aware Clustering (ACL 2025)](https://aclanthology.org/2025.acl-long.902.pdf)

### 竞品
- [Elicit](https://elicit.com) — 结构化提取 + Synthesis 聚类
- [Undermind](https://undermind.ai) — 深度研究报告 + 缺口标注
- [VOSviewer](https://www.vosviewer.com) — 书目计量网络可视化（学术标准）
- [CiteSpace](https://citespace.podia.com) — 知识域映射 + Citation burst 检测
- [Litmaps](https://www.litmaps.com) — 引用网络 + 时间线 + Discover Alerts
- [Research Rabbit](https://www.researchrabbit.ai) — 集合级推荐 + 作者网络
- [Consensus](https://consensus.app) — Consensus Meter 共识度量
