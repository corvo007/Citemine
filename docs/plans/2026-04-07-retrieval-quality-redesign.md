# 检索质量重设计：实体感知检索 + 分数混合 + 跨语言扩展

> 日期：2026-04-07
> 状态：设计完成，待实施
> 前置依赖：无（可独立实施，不依赖前端）

## 1. 问题定义

英文查询包含特定实体（如 "apoferritin drug delivery in cancer"）时，检索管线无法召回该实体的论文。实测：英文 local 模式 **0/10** 命中 apoferritin 论文，中文查询 **6/10** 命中。根因是检索管线三层（FTS OR / ANN embedding / Reranker cross-encoder）全部按词频/语义覆盖度打分，**稀有核心实体被高频通用词淹没**。学术查询几乎全是"核心实体 + 上下文限定"结构（apoferritin + drug delivery, CRISPR + off-target, metformin + nephropathy），这是产品核心场景的结构性缺陷。

**成功标准**：英文查询 "apoferritin drug delivery mechanisms in cancer therapy" 在 test-final 库 local 模式下，top-10 中至少 3 篇 apoferritin 论文。

## 2. 调研发现

### 2.1 检索管线代码分析

**调研深度**：Deep — 完整追踪 query → planner → FTS/ANN → RRF → reranker 代码路径。

**关键发现**：

1. **FTS 查询构造**（`LocalRetrieval.ts:145-153`）：将查询拆词后全部用 OR 连接。"apoferritin" OR "drug" OR "delivery" OR "cancer" OR "therapy"。BM25 内部有 IDF 加权，但 OR 查询下匹配 "cancer" 的几千个 chunk 在排名上淹没匹配 "apoferritin" 的几十个 chunk，LIMIT 截断后丢失。

2. **ANN embedding**（`LocalRetrieval.ts:201-259`）：将完整查询编码为单一向量。"drug delivery cancer therapy" 占 6/7 语义权重 → 向量主要代表"癌症药物递送"这个大领域 → 和 apoferritin 特定 chunk 距离远。

3. **Reranker 完全覆盖**（`Reranker.ts:23`, `Evidence.ts:16-18`）：`effectiveScore` 返回 `rerankScore ?? rrfScore`。RRF 的 BM25 IDF 信号在最终排序中完全丢失。

4. **Planner 单语言约束**（`PlannerPrompt.ts:21`）："If the input is in English, omit sourceLanguage, nativeRewrites, and nativeKeyphrases entirely." → 英文查询不生成中文 rewrites → FTS 和 ANN 只搜英文 → 中文 chunk 完全忽略。

5. **FTS5 tokenizer**（`Seed.ts:316`）：`tokenize='unicode61'`，对英文有效，但 FTS 跨语言 ≈ 0% recall（英文词无法匹配中文文本）。

**设计含义**：问题分布在三个独立层级——召回（FTS 查询构造）、排序（reranker 覆盖 RRF）、语言（单语言 planner）。需要分层修复。

### 2.2 跨语言检索 SOTA

**调研深度**：Standard — web search + 学术论文 + 模型文档。

**关键发现**：

1. **FTS/BM25 跨语言彻底失败**：BGE-M3 论文实测 EN→ZH BM25 无翻译 ≈ 0% Recall@100。FTS 对跨语言天然无能为力。
   — *BGE-M3 paper, MKQA benchmark*

2. **多语言 embedding 可用**：Qwen3-Embedding-8B MTEB 多语言 #1（70.58），bitext mining 80.89。Nomic multilingual EN→ZH 91.3% Recall@100。dense retrieval 是跨语言的主力。
   — *Qwen3-Embedding blog, Nov 2025 CLIRMatrix paper*

3. **当前 Qwen3-VL-Embedding-2B 是视觉语言变体**，不是专门的文本检索模型。纯文本 Qwen3-Embedding（0.6B/4B/8B）有更多跨语言对比学习训练数据。
   — *Qwen3-Embedding documentation*

4. **Qwen3-Reranker-0.6B 理论支持跨语言**（MMTEB-R 多语言 66.36 vs BGE-reranker-v2-m3 的 58.36），但可能有 same-language bias。
   — *Qwen3-Reranker benchmark*

5. **Embedding instruction prefix 可改善跨语言 1-5%**（Qwen3 文档推荐），当前未使用。
   — *Qwen3-Embedding usage guide*

**设计含义**：跨语言主要靠 ANN（multilingual embedding），FTS 必须通过翻译查询才能参与。Planner 生成多语言 rewrites 是最低成本方案。

### 2.3 qmd 检索架构

**调研深度**：Deep — 完整分析 qmd（Tobi Lütke）源码和架构。

**关键发现**：

1. **Position-aware score blending**：不让 reranker 完全覆盖 RRF，按 RRF 排名位置混合两个分数。Top-3 信任 retrieval 75%，4-10 信任 60%，11+ 信任 reranker 60%。保护 BM25 强信号不被 reranker 冲掉。
   — *qmd `store.ts`, reciprocalRankFusion + blending logic*

2. **Top-rank bonus**：RRF 融合后，任一列表中排第一的候选 +0.05，第二第三 +0.02。防止精确匹配被扩展查询稀释。
   — *qmd `store.ts`*

3. **Strong signal bypass**：BM25 top-1 分数 ≥ 0.85 且和第二名差距 ≥ 0.15 → 跳过 LLM 扩展。精确查询减少延迟。
   — *qmd `store.ts`*

4. **Typed query expansion**（lex/vec/hyde 分路）：不同查询类型走不同后端，比全部走 FTS+ANN 更精准。
   — *qmd query expansion model*

5. **BM25 分数归一化**：`|x|/(1+|x|)`，简单、无参数、query-independent。
   — *qmd `store.ts`*

**设计含义**：Position-aware blending 直接对标我们的 reranker 覆盖问题。Top-rank bonus 实现简单（3 行代码）。两者可直接借鉴。

### 2.4 生产 RAG 系统对比

**调研深度**：Deep — 调研 LlamaIndex、LangChain、PaperQA2、Elasticsearch、Vespa、ColBERT、SPLADE。

**关键发现**：

1. **LlamaIndex / LangChain 无实体感知检索**——纯 orchestration 层，hybrid search 只是 alpha 参数控制 FTS/ANN 权重，无 per-term 重要性区分。
   — *LlamaIndex docs, LangChain docs*

2. **PaperQA2**（Future House）：不修 retrieval，过度召回 top-20+ 然后用 **LLM 逐条打分**（RCS: Re-ranking and Contextual Summarization）。LLM reranking "saturates around depth 5"。成本高但准确。
   — *PaperQA2 engineering blog, arxiv 2409.13740*

3. **Elasticsearch**：最成熟的 per-term boosting。`bool` query 的 `must` + `should` + `boost` 参数。LLM query rewriting demo（2025）用 LLM 提取关键实体 → 构造 boosted query → +1-3pt recall。
   — *Elastic Labs blog: BM25 Multiplicative Boosting, Query Rewriting with LLMs*

4. **ColBERT-Att**（2026）：per-token attention-weighted scoring，解决 MaxSim 等权问题。隐式区分重要 token。
   — *arxiv 2603.25248*

5. **SPLADE**（Elicit、Consensus 使用）：learned sparse retrieval，transformer 学习每个词的上下文权重 + 自动 term expansion。需要训练数据和额外模型部署。
   — *Elicit blog: From grep to SPLADE*

**设计含义**：没有生产系统使用"显式实体提取 + 手动 boost"——但原因不是方案不好，而是它们各自有替代方案（见 §3.1 讨论）。

### 2.5 学术搜索引擎实体处理

**调研深度**：Deep — 调研 Semantic Scholar、PubMed、Elicit、Consensus、SemRank。

**关键发现**：

1. **Semantic Scholar**：使用 **KenLM log-probability scoring**。每个匹配词用语言模型算"多意外"——稀有词高分。比 IDF 更平滑（n-gram 概率 vs unigram 频率）。190M 论文规模验证。
   — *AI2 blog: Building a Better Search Engine for Semantic Scholar; s2search GitHub*

2. **PubMed**：**MeSH 字典映射**（Automatic Term Mapping）。60 年积累的医学术语表 + 同义词扩展。确定性、快速、零错误率，但只覆盖已知术语。
   — *NLM ATM documentation*

3. **SemRank**（EMNLP 2025）：LLM 提取 "core concepts"，约束为语料库中存在的概念。多粒度概念索引。R@100 从 0.7362 → 0.7746。
   — *ACL Anthology: 2025.findings-emnlp.108*

4. **关键结论**："没有生产系统使用显式 'this term is an entity, boost it 5x' 逻辑。它们用隐式机制（IDF, 学习型词权重, log-prob, query expansion）或多查询策略。"

**设计含义**：各系统的替代方案（KenLM、SPLADE、MeSH、LLM reranking）我们都不具备。LLM planner 显式实体提取在我们的约束下是最优解。

### 2.6 分数融合方法

**调研深度**：Deep — 调研 RRF 变体、CC、DBSF、position-aware blending、BM25 分数注入。

**关键发现**：

1. **Convex Combination > RRF**（Bruch et al., 2023, ACM TOIS）：CC 保留实际分数大小，在 in-domain 和 out-of-domain 都优于 RRF。RRF 只看排名丢弃分数信息。
   — *ACM TOIS: An Analysis of Fusion Functions for Hybrid Retrieval*

2. **BM25 分数注入 reranker**（Askari et al., ECIR 2023）：在文档前拼接 "BM25=12.4" 文本后喂给 cross-encoder，+7.3% MRR@10，零额外开销。BERT 系模型能处理数字 token。
   — *arxiv 2301.09728*

3. **Cross-encoder 内部学了 BM25**（Lu et al., EMNLP 2025）：cross-encoder 内部会学到类似 IDF + TF saturation 的模式，但只在 reranking 阶段生效——retrieval 阶段已经丢了的 chunk 无法挽救。
   — *arxiv 2502.04645*

4. **DBSF 归一化**（Qdrant 1.11）：3σ 界归一化，处理异质分布（BM25 unbounded vs cosine [0,1]）。比 min-max 更鲁棒。
   — *Qdrant 1.11 blog*

5. **AutoRAG 发现 TMM（Theoretical Min-Max）最鲁棒**——用理论上下界代替实际 min/max，消除离群值敏感。
   — *AutoRAG blog*

**设计含义**：reranker 完全覆盖 RRF 是最简单但最有损的方案。Position-aware blending 是实用的折中方案——无需调参，基于排名位置自适应。

## 3. 设计讨论过程

### 3.1 核心实体识别：显式提取 vs 隐式机制

**背景**：初始方案是让 Planner 输出 `coreEntities` 字段，用于 FTS AND 约束。调研发现没有生产系统使用显式实体提取。

**转折点**：用户指出——"为什么没有产品使用显式实体提取呢，是因为并没有一个 LLM Planner 吗？"

这个洞察改变了方向。逐个分析后发现，每个系统不用显式提取的原因是它们有替代方案：

- Semantic Scholar 有 KenLM → 隐式稀有词加权
- Elicit/Consensus 有 SPLADE/ELSER → 学习型词权重
- PubMed 有 MeSH → 字典映射
- PaperQA2 用 Claude Opus 做 reranker → LLM 在重排阶段理解实体重要性
- 传统搜索引擎没有 LLM → 做不了 query-time 实体提取

CiteMine 处于独特位置：**有 LLM planner（零边际成本），但没有 SPLADE/KenLM/MeSH，reranker 又是 0.6B 小模型**。显式实体提取对我们是最优解。

**用户进一步追问**：各替代方案的技术本质是什么？与 LLM planner 相比如何？

对比结论：
- vs KenLM：LLM 理解语义（"CRISPR" 是核心实体，"gene editing" 是上下文），KenLM 只看词频
- vs SPLADE：SPLADE 给连续权重（2.8 vs 0.3），LLM 做二值分类（core/non-core），但对 FTS5 AND/OR 来说二值足够
- vs MeSH：LLM 跨领域通用，MeSH 只覆盖已知医学术语
- vs LLM reranking：LLM planner 在召回阶段预防丢失，比重排阶段补救更根本，且成本更低（1 次 vs N 次 LLM 调用）

**结论**：采用 Planner 显式实体提取。QueryPlan 增加 `coreEntities: string[]`（optional），FTS 对 core entities 用 AND 约束。识别错时退化为全 OR（当前行为不退化）。

### 3.2 Reranker 分数处理：完全覆盖 vs 混合

**背景**：当前 `effectiveScore` 返回 `rerankScore ?? rrfScore`，reranker 完全接管最终排序。

实测数据证实了问题：
- 英文 local 模式：77 候选 → reranker top-10 无一篇 apoferritin 论文
- 同一篇 Q3 综述 "Overcoming the stability..." 霸占 #1/#2（rerank=0.884），和 apoferritin 无关
- apoferritin 论文的中文 chunk rerank 分只有 0.475-0.478（刚过 cutoff）

三个候选方案：
- A. Position-aware blending（qmd 验证过的做法）
- B. Convex combination（学术论文 CC > RRF，需调 alpha）
- C. BM25 分数注入 reranker（ECIR 2023，+7.3% MRR，但 Qwen3-Reranker 未验证）

**结论**：采用方案 A（position-aware blending）。理由：
1. 和现有架构最吻合，改动最小
2. 自适应——top-K 信任 retrieval，tail 信任 reranker，无需全局调参
3. qmd 已在生产环境验证
4. 方案 B 需要跨 query 调 alpha，方案 C 需要验证 Qwen3-Reranker 对数字 token 的处理

### 3.3 是否需要显式 IDF 计算

**背景**：早期方案包含"IDF-based keyword boost in RRF"——统计每个查询词的 document frequency，低 DF 的词在 RRF 阶段加分。

**用户提问**："IDF 现在还需要用吗？"

分析后发现 IDF 有三层冗余：
1. BM25 内部已有 IDF——FTS5 排序公式自动给稀有词高权重
2. Planner `coreEntities` 比 IDF 更精准——语义重要性 vs 统计稀有度
3. Position-aware blending 已保护 BM25 信号——不需要额外的 IDF boost

**结论**：不引入显式 IDF 计算。BM25 内置 IDF + Planner 实体识别 + blending 三层已足够。

### 3.4 跨语言查询扩展

两个候选方案：
- A. Planner 感知库语言——查询库的语言分布统计，传给 planner 按需生成多语言 rewrites
- B. 始终双语——planner 总是生成英+中 rewrites

**结论**：采用方案 A。方案 B 在纯英文库里浪费 token，且硬编码中文不支持日/韩/德等语言。方案 A 需要一个轻量的库语言统计（入库时增量更新或查询时采样 retrieval_views）。

### 3.5 RRF 分数归一化

Position-aware blending 需要 RRF 分数和 reranker 分数在同一尺度上。当前 RRF ≈ 0.01-0.10，reranker ≈ 0.4-0.9。

三个候选方案：
- A. 饱和函数 `x/(1+x)`（qmd 使用，简单无参数）
- B. DBSF 3σ 界归一化（Qdrant 使用，处理异质分布更好）
- C. Min-Max（Elasticsearch/OpenSearch 使用，离群值敏感）

**结论**：采用方案 A。RRF 分数本身 bounded（不会到无穷大），`x/(1+x)` 足够。DBSF 更精确但复杂度不值得。

## 4. 设计方案

### 4.1 架构概览

```
用户查询
  │
  ▼
Planner (已有 LLM 调用，增加 coreEntities 输出)
  │
  ├─ coreEntities: ["apoferritin"]
  ├─ keyphrases: ["apoferritin drug delivery", ...]
  ├─ rewrites: ["apoferritin nanocarrier...", ...]
  ├─ nativeKeyphrases: ["去铁铁蛋白药物递送", ...] ← 新增：库语言感知
  └─ nativeRewrites: ["去铁铁蛋白纳米笼靶向...", ...] ← 新增：库语言感知
  │
  ▼
FTS (改造查询构造)                    ANN (不改)
  │                                    │
  ├─ entity AND + context OR           ├─ 原始查询 + rewrites
  │  "apoferritin" AND                 │  + nativeRewrites
  │  ("drug" OR "delivery" OR ...)     │
  │                                    │
  ▼                                    ▼
RRF 融合 (增加 top-rank bonus)
  │
  ├─ 任一列表 rank-1: +0.05
  ├─ rank-2/3: +0.02
  │
  ▼
Reranker (不改调用方式)
  │
  ▼
Position-Aware Blending (新增，替代 effectiveScore)
  │
  ├─ RRF rank 1-5:  70% norm_rrf + 30% rerank
  ├─ RRF rank 6-15: 50% norm_rrf + 50% rerank
  ├─ RRF rank 16+:  30% norm_rrf + 70% rerank
  │
  ▼
最终排序 → Evidence → Answer
```

### 4.2 Planner 改造

**文件**：`src/Services/Query/PlannerPrompt.ts`, `src/Types/Query.ts`

QueryPlan schema 增加：
```typescript
coreEntities: z.array(z.string()).optional()  // LLM 识别的核心实体
```

Planner prompt 增加指令：
```
- Extract coreEntities: the specific compounds, genes, proteins, methods,
  or named concepts that the user is actually searching for. These are the
  "what" of the query, not the "about what". Usually 1-3 terms.
  Example: "apoferritin drug delivery in cancer" → coreEntities: ["apoferritin"]
  Example: "CRISPR off-target effects" → coreEntities: ["CRISPR", "CRISPR-Cas9"]
  Example: "comparing PD-1 and CTLA-4 immunotherapy" → coreEntities: ["PD-1", "CTLA-4"]
```

库语言感知：需要引入语言检测库，在**入库时**检测每篇论文/chunk 的语言，增量更新 library metadata 中的语言分布。

**语言检测方案**：只需区分中/英/日/韩四种语言（覆盖学术论文 95%+ 场景），使用 **Unicode script 检测**，无需第三方库。

调研结论（排除的方案）：
- franc（4.2K★）：CJK 区分有 bug（中文误判为日语，PR 未合并），74% 精度，不推荐
- cld3-asm：Node 18+ 兼容性问题，停更
- fasttext-lid：需要 native C++ 编译，排除
- tinyld（98.5%）、eld（99.3%）：可用，但对我们的需求（中/英/日/韩四分类）是 overkill

**Script 检测对 CJK 是 100% 准确的**，因为日语独有假名（平假名 + 片假名），韩语独有谚文，中文 = CJK 汉字无假名无谚文。不需要 n-gram/ML 模型：

```typescript
function detectLanguage(text: string): "zh" | "ja" | "ko" | "en" | "other" {
  let kana = 0, hangul = 0, cjk = 0, latin = 0;
  for (const char of text) {
    const cp = char.codePointAt(0)!;
    if (cp >= 0x3040 && cp <= 0x30FF) kana++;
    else if (cp >= 0xAC00 && cp <= 0xD7AF) hangul++;
    else if (cp >= 0x4E00 && cp <= 0x9FFF) cjk++;
    else if ((cp >= 0x41 && cp <= 0x5A) || (cp >= 0x61 && cp <= 0x7A)) latin++;
  }
  if (kana > 0) return "ja";
  if (hangul > 0) return "ko";
  if (cjk > text.length * 0.1) return "zh";
  if (latin > text.length * 0.3) return "en";
  return "other";
}
```

不覆盖法/德/西等拉丁语系——这些语言的论文少且和英文词汇重叠度高，ANN multilingual embedding 能处理。未来如需扩展，可引入 tinyld（68KB，纯 JS，零依赖，98.5%）。

**实现方式**：
1. 入库时（`IngestionPipeline` 或 `ObjectProjection`）对每篇论文的 chunk 采样检测语言
2. 存入 library metadata：`{ languages: { "zh": 0.45, "en": 0.50, "ja": 0.05 } }`
3. 查询时读取 library metadata，传给 planner prompt

Planner prompt 中注入语言信息：
```
- This library contains content in: English (50%), Chinese (45%), Japanese (5%).
  Even for English input, also produce nativeRewrites and nativeKeyphrases
  in Chinese and Japanese to ensure cross-language recall.
```

### 4.3 FTS 查询改造

**文件**：`src/Services/Query/LocalRetrieval.ts`

当前：
```typescript
const ftsQuery = words.join(" OR ");
```

改为：
```typescript
function buildFtsQuery(phrase: string, coreEntities?: string[]): string {
  const words = phrase.split(/\s+/).filter(w => w.length > 0)
    .map(w => `"${w.replace(/"/g, '""')}"`);
  if (words.length === 0) return "";

  if (coreEntities == null || coreEntities.length === 0) {
    return words.join(" OR ");  // fallback：当前行为不退化
  }

  const entitySet = new Set(coreEntities.map(e => e.toLowerCase()));
  const entityWords = words.filter(w => {
    const clean = w.replace(/"/g, "").toLowerCase();
    return entitySet.has(clean);
  });
  const contextWords = words.filter(w => {
    const clean = w.replace(/"/g, "").toLowerCase();
    return !entitySet.has(clean);
  });

  if (entityWords.length === 0) return words.join(" OR ");
  if (contextWords.length === 0) return entityWords.join(" AND ");

  return `(${entityWords.join(" AND ")}) AND (${contextWords.join(" OR ")})`;
}
```

**AND fallback**：仅当 AND 查询返回 **0 条**结果时退化为纯 OR 重试（说明核心实体不存在于库中，或 LLM 识别错误）。AND 返回少量结果（如 1-3 条）是正常的——这些恰恰是最精准的命中，且 ANN 那路提供了充足的候选量，RRF 融合后总候选不会少。质量优先于数量。

### 4.4 RRF Top-Rank Bonus

**文件**：`src/Lib/RRF.ts`

在 `rrfFuse` 返回前，对结果追加 bonus：
```typescript
for (const entry of results) {
  if (entry.topRank === 0) entry.rrfScore += 0.05;
  else if (entry.topRank <= 2) entry.rrfScore += 0.02;
}
```

`topRank` 已在现有 RRF 逻辑中追踪（incumbent 的 rank 字段）。

### 4.5 Position-Aware Blending

**文件**：`src/Services/Query/Reranker.ts` 或 `src/Lib/Evidence.ts`

替换当前的 `effectiveScore`：

```typescript
function blendedScore(candidate: CandidateEvidence, rrfRank: number): number {
  const rerank = candidate.rerankScore ?? 0;
  const normRrf = candidate.rrfScore / (1 + candidate.rrfScore); // saturation

  let rrfWeight: number;
  if (rrfRank <= 5) rrfWeight = 0.70;
  else if (rrfRank <= 15) rrfWeight = 0.50;
  else rrfWeight = 0.30;

  return rrfWeight * normRrf + (1 - rrfWeight) * rerank;
}
```

`rrfRank` 来自 RRF 融合后的排序位置（在 `fuseCandidates` 之后、`rerank` 之前记录）。

**实现位置**：在 `QueryExecutor.ts` 中 `rerank()` 返回后，用 `blendedScore` 重新排序，替代当前的纯 rerankScore 排序。

### 4.6 不改动的部分

- **ANN 检索**：不改。multilingual embedding 已提供跨语言语义召回。
- **Reranker 调用**：不改。仍然调用 Qwen3-Reranker，只是结果不再完全覆盖排序。
- **ChunkFilter**：不改。heading/reference/keyword 过滤逻辑独立于本次改造。
- **per-work 多样性**（`CandidateFusion.ts`）：不改。MAX_PER_WORK=2 在 blending 前已生效。

## 5. 实施路线图

### Stage 1：Planner + FTS 改造（召回层）

**范围**：
- `Types/Query.ts`：QueryPlan schema 增加 `coreEntities`
- `PlannerPrompt.ts`：prompt 增加 coreEntities 指令
- `QueryPlanner.ts`：validation 增加 coreEntities 解析
- `LocalRetrieval.ts`：`buildFtsQuery` 实现 AND/OR 混合

**改动量**：~80 行

**验证**：运行 `cli search "apoferritin drug delivery mechanisms in cancer therapy" --mode local --verbose`，确认 FTS 候选中包含 apoferritin 论文。

### Stage 2：RRF + Blending（排序层）

**范围**：
- `RRF.ts`：增加 top-rank bonus（3 行）
- `QueryExecutor.ts`：记录 RRF rank，rerank 后用 blendedScore 重排
- `Evidence.ts`：更新 `effectiveScore` 或新增 `blendedScore`

**改动量**：~40 行

**验证**：同一查询 top-10 中 apoferritin 论文 ≥ 3 篇。对比 rerank-only vs blended 的排序差异。

### Stage 3：跨语言扩展

**范围**：
- `Lib/LanguageDetect.ts`：20 行 Unicode script 检测函数（中/英/日/韩，零依赖）
- `IngestionPipeline.ts` 或 `ObjectProjection.ts`：入库时对 chunk 采样检测语言
- `DB/Schema.ts`：library metadata 增加 `languageDistribution` 字段
- `PlannerPrompt.ts`：增加库语言感知指令
- `QueryPlanner.ts`：查询前读取库语言分布，注入 planner prompt

**改动量**：~50 行，零新依赖

**验证**：英文查询 "apoferritin drug delivery" 在 test-final 库（含中文 chunk）中 top-10 包含中文 apoferritin 论文。

### Stage 4：回归验证

对以下查询确认效果不退化：
- 纯概念查询（无特定实体）："recent advances in cancer immunotherapy"
- 中文查询："自噬在癌症中的作用机制"
- 多实体查询："comparing PD-1 and CTLA-4"
- DR 工具的 `search_library` 调用

## 6. 开放问题

1. ~~**AND fallback 阈值**~~（已解决）：仅当 AND 返回 0 条时 fallback。少量精准结果优于大量泛匹配——FTS 只是 RRF 的一路输入，ANN 提供候选量。

2. **Blending 权重参数**：qmd 用 75/60/40，我们用 70/50/30。需要在 test-final 库上调参确认。是否应该放入 Settings 让用户可调？

3. ~~**语言检测库选型**~~（已解决）：使用 Unicode script 检测（零依赖），只覆盖中/英/日/韩四种语言。调研了 franc（CJK bug）、tinyld（98.5%）、eld（99.3%）、cld3-asm（Node 18+ 兼容问题）、fasttext-lid（native C++），结论是对 CJK 四分类场景 script 检测 100% 准确，无需第三方库。未来如需拉丁语系区分，可引入 tinyld（68KB）。

4. **SPLADE 未来路径**：SPLADE（SParse Lexical AnD Expansion）是用 transformer 替代 BM25 做词汇匹配的技术。它同时解决我们方案中 planner coreEntities 和多语言 rewrites 在做的两件事：
   - **上下文感知词权重**：transformer 理解 "apoferritin" 在查询中是核心实体（输出权重 2.8），而 "cancer" 是通用上下文（输出权重 0.2）——不需要 planner 做二值 coreEntities 分类
   - **自动 term expansion**：查询 "apoferritin" 会自动激活 "ferritin"、"nanocage"、"protein cage" 等同义/近义词——不需要 MeSH 词表或 LLM rewrites
   
   Elicit 和 Consensus 在生产环境使用 SPLADE/ELSER。我们现在不用的原因：(1) 需要"查询→文档→相关性标签"训练数据（我们没有），(2) 需要部署额外 transformer 推理服务，(3) 跨语言支持有限（30K 词表对 CJK 覆盖不足）。
   
   **未来触发条件**：CiteMine 上线后积累了足够的用户查询+点击数据 → 训练领域 SPLADE → 替代 FTS5 BM25 + planner coreEntities，检索管线简化为 SPLADE sparse + ANN dense + RRF → reranker。列入长期路线图，不影响当前方案实施。

5. **Embedding 模型切换**：Qwen3-Embedding-0.6B（纯文本）vs 当前 Qwen3-VL-Embedding-2B（视觉语言）。纯文本模型跨语言对齐可能更好，但需要 benchmark。

6. **三语场景：nativeRewrites 只支持双语（英语+一种其他语言）**：当前 `nativeRewrites`/`nativeKeyphrases` 绑定单一 `sourceLanguage`，无法同时生成多种非英语语言的 rewrites。场景：中文查询 + 库里有日语论文 → 日语 rewrites 无生成通道。修复方案：扩展 QueryPlan 为 `additionalRewrites: Record<string, string[]>`（如 `{ ja: [...], ko: [...] }`），同步修改 QueryPlanner 验证、LocalRetrieval 查询构造、QueryExecutor 查询组装。当前实现覆盖最常见场景（英+中），三语场景优先级低于前端开发。

## 7. 信息来源

**论文：**
- Bruch, Gai & Ingber (2023). "An Analysis of Fusion Functions for Hybrid Retrieval." ACM TOIS. — CC > RRF
- Askari et al. (2023). "Injecting BM25 Score as Text Improves BERT-Based Re-rankers." ECIR. — arxiv 2301.09728
- Lu et al. (2025). "Cross-Encoder Rediscovers a Semantic Variant of BM25." EMNLP. — arxiv 2502.04645
- ColBERT-Att (2026). arxiv 2603.25248. — attention-weighted per-token scoring
- SemRank (2025). EMNLP Findings. ACL Anthology 2025.findings-emnlp.108. — LLM core concept extraction
- Nov 2025 CLIRMatrix paper — EN→ZH BM25 ≈ 0% recall without translation
- BGE-M3 paper — sparse retrieval 45.3 vs dense 75.3 on MKQA cross-lingual
- Hsu et al. (2025). "DAT: Dynamic Alpha Tuning." arxiv 2503.23013

**竞品/产品：**
- qmd (Tobi Lütke) — position-aware blending, top-rank bonus, strong signal bypass. GitHub: tobi/qmd
- PaperQA2 (Future House) — LLM reranking (RCS), over-retrieval strategy. arxiv 2409.13740
- Semantic Scholar — KenLM log-probability scoring. GitHub: allenai/s2search
- PubMed — MeSH Automatic Term Mapping. NLM documentation
- Elicit — SPLADE learned sparse retrieval. Blog: "From grep to SPLADE"
- Consensus — ELSER + GPT-4 synthesis. Elastic customer case study

**技术文档：**
- Qwen3-Embedding documentation — multilingual bitext mining 80.89, instruction prefix
- Qwen3-Reranker documentation — MMTEB-R multilingual 66.36
- Qdrant 1.11 — DBSF normalization
- Elasticsearch — weighted RRF, BM25 multiplicative boosting, LLM query rewriting
- OpenSearch — min-max/L2/z-score normalization
- Anthropic Contextual Retrieval — 49% retrieval failure reduction
- AutoRAG — TMM normalization

**代码库：**
- `src/Services/Query/PlannerPrompt.ts` — 当前 planner prompt（英文查询不生成多语言 rewrites）
- `src/Services/Query/LocalRetrieval.ts` — FTS OR 查询构造、ANN 检索、RRF 融合
- `src/Services/Query/QueryExecutor.ts` — 查询编排、reranker 调用
- `src/Lib/RRF.ts` — weighted RRF 实现
- `src/Services/Query/Reranker.ts` — reranker 调用，完全覆盖排序
- `src/Lib/Evidence.ts` — effectiveScore 返回 rerankScore ?? rrfScore
- `src/Lib/CandidateFusion.ts` — per-work 多样性 MAX_PER_WORK=2
- `src/DB/Seed.ts` — FTS5 unicode61 tokenizer

**用户领域知识：**
- "学术搜索肯定是核心术语+修饰或限定词的结构，所以确实很关键" — 用户确认这是核心场景，不是边缘情况
- "中文效果好是因为库中同一篇英文论文的翻译版，那要是没有翻译版，纯英文召回效果很差" — 用户发现问题本质不在跨语言而在英文检索本身
- "为什么没有产品使用显式实体提取呢，是因为并没有一个 LLM Planner 吗" — 用户洞察驱动了对替代方案的深入分析，确认 LLM planner 方案的合理性

---

### Session 2 [2026-04-08]

> 延续上次设计，本次为实施 + 端到端验证 + 架构修正 + 经验沉淀。实施过程中发现设计文档的三个关键盲点，导致三项架构级修正（非 patch）。

## S2.1 实施过程中的根因发现链

设计文档（Session 1）的方案是：coreEntities + FTS AND/OR + top-rank bonus + position-aware blending + 跨语言 planner。实施后端到端测试，英文查询 "apoferritin drug delivery in cancer therapy" 仍然 **0/10** 命中。

以下是逐层排查的完整链条：

### S2.1.1 第一层：Language 回填缺失

**现象**：`getLanguageDistribution` 返回 `{ unknown: 177 }`，跨语言 planner 指令不生效。

**根因**：test-final 库的 177 篇论文在新代码之前导入，`works.language` 列全为 null。`buildLanguageSection` 过滤掉 "unknown" 后返回空字符串，planner 收不到跨语言指令。

**修复**：编写 `scripts/backfill-language.ts`，对已有论文的 chunks 采样检测语言并回填。test-final：145 en + 32 zh。全库：447 en + 57 zh。

**教训**：**新特性依赖的数据字段在旧数据上为空是常见盲点。** 需要同时提供回填脚本和新数据入库逻辑。设计文档只写了"入库时检测"，忽略了存量数据。

### S2.1.2 第二层：FTS AND 跨语言失败

回填后重测，planner 正确生成 `coreEntities: ["apoferritin"]` 和中文 nativeRewrites，但英文查询仍然 0/10。

**Debug 脚本确认**：594 条 FTS 记录包含 "apoferritin"（来自英文 title prefix），但 FTS AND 查询返回 0 条 apoferritin 结果。

**根因**：AND 查询 `("apoferritin") AND ("drug" OR "delivery" OR "cancer")` 要求文档同时包含 entity 和 context words。apoferritin 论文的 content 是中文，title prefix 有 "apoferritin" 匹配，但 "drug"/"delivery"/"cancer" 在中文正文中不存在 → AND 失败。

**修复**：新增 `ftsEntitySearch` 函数——仅搜索 coreEntities，不附加 context words，作为**独立的 RRF 列表**进入融合。这不是 patch——FTS AND 解决英文内英文实体场景，entity-only FTS 解决跨语言实体场景，两者互补。

**教训**：**FTS AND/OR 是单语言工具，不能跨语言。** 设计文档假设 "apoferritin" 出现在 content 中就能 AND 匹配，没考虑到 title prefix 和 content body 可能不同语言。跨语言检索必须绕过 FTS 的词级匹配限制。

### S2.1.3 第三层：Reranker 硬截断（设计盲点 #1）

entity-only FTS 加入后，apoferritin chunks 在 RRF 阶段占据 #1-#4（score 0.16），但最终结果仍然 0/10。

**编写 `scripts/debug-pipeline.ts` 逐层追踪**，发现：

```
Stage 2 (RRF):     49 apo chunks, 占 top-4 位置 ✓
Stage 3 (Dedup):   6 apo chunks 存活
Stage 3 (Rerank):  0 apo chunks ← 全部被淘汰
Stage 4 (Blend):   无 apo chunks 可操作
```

**根因**：`Reranker.ts` 在 L36 执行 `sorted.slice(0, reranker.topN)`。Reranker 用英文 query 对中文 content 打分，apoferritin chunks 得分低（~0.3-0.4），全部低于 topN cutoff。**Position-aware blending 永远看不到这些候选——它们在到达 blending 之前就被截断了。**

这是设计文档没有预见的关键错误：设计了 blending 来保护 RRF 信号，但在 blending 之前 reranker 已经把需要保护的候选丢掉了。

**修复**：Reranker 只打分不截断（移除 `.slice(0, topN)`），截断责任移到 `blendAndSort`。Reranker 的职责从"评分 + 筛选"变为纯"评分"。

**教训 → CLAUDE.md 教训 #43**：**截断必须在最终排序之后，不能在中间步骤。** 中间步骤的截断等于在信息不完整时做最终决策——后续步骤（如 blending）的设计再精巧也无法挽救已经丢失的候选。类比：数据库查询不应该在 JOIN 之前 LIMIT，因为 LIMIT 可能丢弃 JOIN 需要的行。

### S2.1.4 第四层：RRF 归一化公式（设计盲点 #2）

移除 reranker 截断后，blending 能看到所有候选，但英文 apoferritin 查询仍然 0/10。

**数值分析**：设计文档选择了 `x/(1+x)` saturation normalization（§3.5 方案 A，理由"RRF 分数 bounded，足够"）。实测：

```
apoferritin chunk: rrfScore=0.16 → normRrf=0.16/1.16=0.14
                   rrfWeight=0.60（rank 1-5 bracket）
                   rerankScore=0.35（跨语言低分）
                   blended = 0.60×0.14 + 0.40×0.35 = 0.084 + 0.14 = 0.224

English chunk:     rrfScore=0.01 → normRrf=0.01/1.01=0.01
                   rrfWeight=0.20（rank 16+ bracket）
                   rerankScore=0.92
                   blended = 0.20×0.01 + 0.80×0.92 = 0.002 + 0.736 = 0.738
```

**0.224 vs 0.738**——RRF rank-1 的 apoferritin chunk 输给 RRF rank-44 的无关英文 chunk。原因：`x/(1+x)` 把 RRF 0.16 映射到 0.14，和 reranker 0.92 不在同一 scale。即使 60% 权重也只有 0.084，远低于 reranker 40% × 0.35 = 0.14。

**设计文档的错误**：§3.5 评估归一化方案时，只比较了"简单度"和"理论性质"，没有**代入实际数值验证**。saturation 函数对 [0,1] 范围的输入近似恒等映射（x/(1+x) ≈ x when x<<1），但 RRF 分数恰好在 0.01-0.16 这个范围——归一化后几乎没变。

**修复**：改为 min-max 归一化，RRF 分数在候选集内线性映射到 [0,1]。

**教训 → CLAUDE.md 教训 #44**：**归一化方案必须代入实际数值验证，不能只看理论性质。** 数学上"正确"的归一化在实际数据的 scale 下可能完全无效。特别是当两个信号的原始 scale 差一个量级时（RRF ~0.01-0.16 vs reranker ~0.3-0.95），归一化方法的选择直接决定哪个信号有话语权。

### S2.1.5 发现链总结

```
Language null → 跨语言 planner 不生效 → 回填
                                         ↓
FTS AND 跨语言失败 → entity-only FTS 独立召回
                                         ↓
Reranker 截断在 blending 前 → 移除截断，scores only
                                         ↓
saturation 归一化 scale 不匹配 → min-max 归一化
                                         ↓
                                   英文查询 3/3 命中 ✓
```

四层问题，每一层独立看都"正确"，合在一起完全失效。**只有端到端测试 + 逐层 debug 才能发现。** 任何单元测试、代码审查、理论分析都无法捕捉这种跨层交互故障。

## S2.2 Chunk 噪声过滤

端到端测试验证通过后，审查 15 组查询结果（9 个查询 × 不同库），发现以下噪声模式通过了现有 ChunkFilter：

**新增过滤模式（ChunkFilter.ts NON_EVIDENCE_RE）：**
- 利益冲突：`Conflicts? of interest`、`Competing interests?`、`利益冲突`、`声明`、`Disclosure statement`
- 数据声明：`Data Availability`、`Data Sharing`、`数据可用性`
- 元数据：`Abbreviations?`、`缩略词`、`Accepted Manuscript`、`About the authors?`、`Explore related subjects`、`Address`、`Funding Information`

**新增结构化检测：**
- PubMed 作者机构块：`Name: NInstitution` 正则 + `"Find articles by"` 子串检测
- 期刊模板：`Submit your article`、`Find articles by`

**新增最小 body 长度（LocalRetrieval.ts）：**
- `MIN_TEXT_BODY_CHARS = 30`：对 lexical_text view 在 stripContextPrefix 后检查 body 长度
- 解决表格碎片问题："TABLE 1.: 21"（prefix 80 chars + body 12 chars）通过了 heading 检测（`:` 被误判为句子标点），但 body 太短无证据价值

## S2.3 pino-pretty 时间戳 Bug

**现象**：所有日志时间戳显示 `13:04:xx`——"分钟"永远是 04。

**根因**：`dateformat` 库的约定和 `strftime`/`moment` 相反——**小写 `mm` = 月份，大写 `MM` = 分钟**。`SYS:HH:mm:ss.l` 显示的是 `小时:月份:秒.毫秒`。4 月 → `:04:`。

**隐蔽性**：日志系统 4 月 6 日上线，到 4 月 8 日才发现——因为 `04` 看起来像合理的分钟数。到 5 月会变成 `:05:`，更明显。

**修复**：`SYS:HH:mm:ss.l` → `SYS:HH:MM:ss.l`。

**教训**：时间格式化库的 `m`/`M` 约定不统一（dateformat vs moment vs strftime），使用前必须实测验证。

## S2.4 架构教训提炼

以下教训应追加到 CLAUDE.md：

**教训 #43：中间步骤不做最终截断——截断必须在所有信号融合之后**

Reranker topN 截断在 position-aware blending 之前执行，导致 blending 永远看不到跨语言候选。设计了精巧的 blending 公式来保护 RRF 信号，但需要保护的候选在 blending 之前就被丢弃了。

规则：多信号融合管线中，每个中间步骤只做评分/标注，不做淘汰。最终截断在所有信号合并后执行一次。如果中间步骤需要减少候选量（性能原因），截断阈值必须远大于最终输出量（如 3× topN），且必须端到端验证截断不丢失目标候选。

**教训 #44：归一化公式必须代入实际数据验证——理论性质不等于实际效果**

`x/(1+x)` saturation 在理论上是"simple, parameter-free, query-independent"的好选择，但在实际 RRF 分数范围（0.01-0.16）下近似恒等映射，归一化后仍然和 reranker 分数（0.3-0.95）差一个量级。60% 权重 × 0.14 = 0.084，无法对抗 40% × 0.92 = 0.368。

规则：选择归一化方案后，代入实际数据的 min/max/median 计算，验证两个信号归一化后的数值范围重叠度。如果 signal_A 归一化后 max < signal_B 归一化后 median，说明 A 永远没有话语权。

**教训 #45：每个组件"正确"不等于系统正确——通用方案的交互效应只有领域数据能验证**

本次修复的四个问题——language null、FTS AND 跨语言、reranker 截断、saturation 归一化——每一个单独看都是"教科书正确"的工程决策：

- null 字段不影响查询（查询不 crash）✓
- FTS AND 提高精度（信息检索标准做法）✓
- Reranker topN 减少下游计算（性能优化）✓
- `x/(1+x)` 无参数归一化（数学简洁）✓

但四个"正确"叠在一起 = 英文查询对中文论文的召回率为零。**这种跨层交互故障无法通过代码审查、类型检查、或单组件测试发现——只有在真实领域数据上端到端运行才暴露。**

推论：检索管线的质量验证不能依赖组件级正确性，必须建立端到端回归测试（固定查询集 + 预期结果 + 自动化比对）。这也是为什么这套引擎的调参经验本身就是竞争壁垒——代码可以 fork，但"知道 saturation 归一化在这个 scale 下是坏的"这个判断来自 debug 过程，不来自代码。

## S2.5 产品策略洞察

### S2.5.1 检索引擎作为竞争壁垒

用户在验证完 15 组查询后表示"不太想开源这套引擎了"。原因：

- coreEntities + entity-only FTS 是学术检索特有的（通用 RAG 不需要实体锚定）
- RRF/reranker 信号平衡是从具体跨语言失败案例逆向推导的（不是理论推演）
- ChunkFilter 的 20+ 模式是从 OCR 学术 PDF 逐条发现的（非学术场景不会有）
- 跨语言 planner 动态感知库内语言分布——竞品都是固定单语言

单独看每条都不难，但**知道该做哪些、做到什么程度**是打磨出来的。

### S2.5.2 三仓库边界重新思考

原设计：provider = 私有壁垒，检索引擎 = 公开框架。实际：**检索引擎的质量壁垒可能高于 provider。** Provider 是脏活（反爬、API 对接），检索引擎是判断力。

建议边界调整：
- 公开：框架 + 前端 + 基础检索（简单 FTS+ANN+基础 RRF，无 entity-aware、无 blending、基础 ChunkFilter）
- 私有：高级检索引擎 + DR Agent + 商业 Provider + Cloud

连接方式：`RetrievalEngine` 接口 + `@citemine/engine` 私有 npm 包（optionalDependencies）。

### S2.5.3 DR 降级策略

完整 DR 不直接开源。基础版只需砍两样：
1. **todo 工具**：从 tool 列表移除 `manage_todo`，agent 从"按清单执行"变"凭感觉做"
2. **Writer 单阶段**：从 outline → per-section → abstract 变成一次性生成

代码 diff ~20 行，架构完全相同，四个角色都在，看代码觉得是完整版。但跑出来覆盖度靠运气、引用不精确、结构散。

**最致命的单一阉割**：RRF 归一化公式。把 `min-max` 换回 `x/(1+x)`（一行改动），entity-aware FTS、跨语言召回、blending 权重——所有功能静默失效。代码都在，功能都跑，就是没用。而且 `x/(1+x)` 是教科书标准做法，看代码不会觉得有问题。

## S2.6 验证结果

15 组查询（跨 4 个库、中英双语、6 个领域）全部验证通过。

| 查询 | 库 | 论文数 | 改动前 | 改动后 |
|------|---|---:|------|------|
| apoferritin drug delivery (EN) | test-final | 177 | **0/3** 命中 | **3/3** 命中 (#2,#5,#7) |
| 去铁铁蛋白药物递送 (ZH) | test-final | 177 | 4/3 散布 | **6/3** top-6 集中 |
| CRISPR delivery (EN) | test-final | 177 | — | 精准，#1 apoferritin CRISPR |
| 铁死亡肿瘤治疗 (ZH) | test-final | 177 | — | 精准，top-4 核心论文 |
| ferritin nanocage (EN) | test-final | 177 | — | 跨语言命中 (#3 中文 apoferritin) |
| nanodiamond poly glycerol (EN) | test-final | 177 | — | 8/10 精准命中 |
| cancer nanomedicine (EN, 宽泛) | test-final | 177 | — | 综述论文，合理 |
| encapsulin protein cage (EN) | test-final | 177 | — | #1-#2 目标论文 |
| calcium overload (EN) | test-final | 177 | — | top-6 核心论文 |
| CRISPR off-target (EN) | CRISPR库 | 39 | — | top-10 全部 CRISPR |
| GLP-1 cardiovascular (EN) | GLP-1库 | 51 | — | top-10 全 Q1 期刊 |
| 去铁铁蛋白靶向递送 (ZH) | apoferritin库 | 28 | — | 核心论文 + ferritin review |
| PROTAC degradation (EN) | PROTAC库 | 15 | — | top-10 全 PROTAC |
| taste masking pediatric (EN) | test-final | 177 | — | top-10 全 taste masking |
| GLP-1 肾脏保护 (ZH) | GLP-1库 | 51 | — | FLOW 试验 + 肾脏机制 |

噪声审查：利益冲突声明、作者信息块、表格碎片、缩略词表——全部过滤。残余噪声仅 1-2 个 reranker 语义误判（taste masking 出现在 BBB 结果中），属于 reranker 能力局限而非过滤缺失。
